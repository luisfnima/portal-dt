import type { IncomingMessage, Server } from "node:http";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { WebSocketServer, WebSocket } from "ws";
import { env } from "../lib/env.js";
import { prisma } from "../lib/prisma.js";
import { assertNetworkAllowed } from "../lib/auth.js";

/**
 * Tiempo real del chat: una conexión WebSocket por pestaña abierta.
 * Los mensajes se envían por la API (REST); por aquí solo viajan los avisos (mensaje nuevo, leído, escribiendo,
 * presencia) y la señalización de las llamadas, que se reenvía entre los dos navegadores sin guardarse.
 * El token viaja como subprotocolo ("portal-chat", <token>) para que no quede en los registros de Nginx.
 */

export const CHAT_WS_PATH = "/api/chat/ws";
const PROTOCOL = "portal-chat";

type Client = WebSocket & { userId: string; alive: boolean };
type Event = { type: string } & Record<string, unknown>;

const sockets = new Map<string, Set<Client>>();

export const isConnected = (userId: string) => (sockets.get(userId)?.size ?? 0) > 0;
export const connectedUserIds = () => [...sockets.keys()];

const send = (ws: WebSocket, event: Event) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event));
};

/** Envía un aviso a todas las pestañas abiertas de esas personas */
export function sendTo(userIds: Iterable<string>, event: Event, opts: { except?: WebSocket } = {}) {
  for (const id of new Set(userIds)) for (const ws of sockets.get(id) ?? []) if (ws !== opts.except) send(ws, event);
}

/** Envía a todas las personas conectadas (presencia: el chat es transversal) */
export const broadcast = (event: Event) => sendTo(sockets.keys(), event);

// ─── Presencia ────────────────────────────────────────────────────────────────

type ProfileRow = { status: string; mood: string; nowPlaying: string; avatarUrl: string | null; lastSeenAt: Date | null } | null | undefined;

/** Presencia a partir del perfil ya leído (para listas: una sola consulta) */
export function presenceFrom(userId: string, p: ProfileRow) {
  const status = p?.status ?? "AVAILABLE";
  const online = isConnected(userId) && status !== "INVISIBLE";
  return {
    userId,
    online,
    status: online ? status : "OFFLINE",
    mood: p?.mood ?? "",
    nowPlaying: p?.nowPlaying ?? "",
    avatarUrl: p?.avatarUrl ?? null,
    lastSeenAt: online ? null : (p?.lastSeenAt?.toISOString() ?? null),
  };
}

/** Lo que otros ven de una persona. Invisible = aparece desconectada */
export async function presenceOf(userId: string) {
  return presenceFrom(userId, await prisma.chatProfile.findUnique({ where: { userId } }));
}

export async function announcePresence(userId: string) {
  broadcast({ type: "presence", presence: await presenceOf(userId) });
}

// ─── Llamadas (voz y video, de uno a uno) ────────────────────────────────────

type Call = {
  id: string;
  conversationId: string;
  media: "audio" | "video";
  callerId: string;
  calleeId: string;
  callerSocket: Client;
  calleeSocket?: Client;
  startedAt: number;
  answeredAt?: number;
  timer?: NodeJS.Timeout;
};
const calls = new Map<string, Call>();
const RING_MS = 45_000;

export type CallLog = { conversationId: string; callerId: string; media: "audio" | "video"; status: "ENDED" | "MISSED" | "DECLINED" | "BUSY"; durationSec: number };
let callLogger: (log: CallLog) => Promise<void> = async () => undefined;
/** La ruta del chat registra cada llamada terminada como un mensaje de la conversación */
export const onCallEnded = (fn: typeof callLogger) => {
  callLogger = fn;
};

const inCall = (userId: string) => [...calls.values()].some((c) => c.callerId === userId || c.calleeId === userId) || !!roomOf(userId);

function endCall(call: Call, status: CallLog["status"], reason: string) {
  if (!calls.delete(call.id)) return;
  clearTimeout(call.timer);
  const durationSec = call.answeredAt ? Math.round((Date.now() - call.answeredAt) / 1000) : 0;
  sendTo([call.callerId, call.calleeId], { type: "call.ended", callId: call.id, reason });
  callLogger({ conversationId: call.conversationId, callerId: call.callerId, media: call.media, status, durationSec }).catch((err) => console.error("No se pudo registrar la llamada", err));
}

async function startCall(ws: Client, conversationId: string, media: "audio" | "video") {
  const conv = await prisma.chatConversation.findFirst({
    where: { id: conversationId, kind: "DIRECT", members: { some: { userId: ws.userId } } },
    include: { members: { select: { userId: true } } },
  });
  const calleeId = conv?.members.find((m) => m.userId !== ws.userId)?.userId;
  if (!conv || !calleeId) return send(ws, { type: "call.error", message: "Las llamadas son solo en chats de uno a uno" });
  if (inCall(ws.userId)) return send(ws, { type: "call.error", message: "Ya estás en una llamada" });
  const caller = await prisma.user.findUnique({ where: { id: ws.userId }, select: { name: true } });
  const callId = randomUUID();
  const base = { conversationId, callerId: ws.userId, media };
  const callee = await presenceOf(calleeId);
  if (!callee.online || callee.status === "BUSY" || inCall(calleeId)) {
    const reason = !callee.online ? "La persona no está conectada" : "La persona está ocupada";
    send(ws, { type: "call.ended", callId, reason });
    await callLogger({ ...base, status: callee.online ? "BUSY" : "MISSED", durationSec: 0 });
    return;
  }
  const call: Call = { id: callId, ...base, calleeId, callerSocket: ws, startedAt: Date.now() };
  call.timer = setTimeout(() => endCall(call, "MISSED", "No contestó"), RING_MS);
  calls.set(callId, call);
  const info = { callId, conversationId, media, callerId: ws.userId, callerName: caller?.name ?? "", calleeId };
  send(ws, { type: "call.ringing", call: info });
  sendTo([calleeId], { type: "call.incoming", call: info });
}

function handleCallEvent(ws: Client, msg: Event) {
  const call = typeof msg.callId === "string" ? calls.get(msg.callId) : undefined;
  if (!call) return send(ws, { type: "call.ended", callId: msg.callId, reason: "La llamada ya terminó" });
  const isCaller = ws === call.callerSocket;
  const isCallee = ws.userId === call.calleeId && (!call.calleeSocket || ws === call.calleeSocket);
  if (!isCaller && !isCallee) return;
  switch (msg.type) {
    case "call.accept":
      if (!isCallee || call.answeredAt) return;
      clearTimeout(call.timer);
      call.calleeSocket = ws;
      call.answeredAt = Date.now();
      send(call.callerSocket, { type: "call.accepted", callId: call.id });
      // Las otras pestañas de quien contestó dejan de sonar
      sendTo([call.calleeId], { type: "call.taken", callId: call.id }, { except: ws });
      return;
    case "call.decline":
      if (isCallee && !call.answeredAt) endCall(call, "DECLINED", "Rechazó la llamada");
      return;
    case "call.hangup":
      endCall(call, call.answeredAt ? "ENDED" : "MISSED", call.answeredAt ? "Llamada finalizada" : isCaller ? "Llamada cancelada" : "Rechazó la llamada");
      return;
    case "call.signal": {
      // Oferta, respuesta y candidatos ICE de WebRTC: se reenvían tal cual al otro navegador
      const target = isCaller ? call.calleeSocket : call.callerSocket;
      if (target) send(target, { type: "call.signal", callId: call.id, data: msg.data });
      return;
    }
  }
}

// ─── Llamadas grupales (hasta 6 personas, en grupos y canales) ───────────────
// Cada navegador se conecta directo con los demás (malla WebRTC). El servidor lleva quién está en la sala
// y reenvía la señalización entre pares; quien entra le ofrece la conexión a cada persona que ya estaba.

const ROOM_MAX = 6;
type Room = { conversationId: string; media: "audio" | "video"; startedAt: number; peers: Map<string, Client>; seen: Set<string>; messageId?: string };
const rooms = new Map<string, Room>();

export type RoomEvent =
  | { status: "STARTED"; conversationId: string; userId: string; media: "audio" | "video" }
  | { status: "ENDED"; conversationId: string; messageId?: string; durationSec: number; participants: number };
/** Al empezar devuelve el id del mensaje "inició una llamada", que al terminar se actualiza con la duración */
let roomLogger: (e: RoomEvent) => Promise<string | void> = async () => undefined;
export const onRoomEvent = (fn: typeof roomLogger) => {
  roomLogger = fn;
};

function roomOf(userId: string) {
  for (const room of rooms.values()) if (room.peers.has(userId)) return room;
  return undefined;
}

const roomInfo = (r: Room) => ({ conversationId: r.conversationId, media: r.media, startedAt: new Date(r.startedAt).toISOString(), participants: [...r.peers.keys()] });

/** Salas activas de esas conversaciones (para quien recién abre el portal) */
export const activeRooms = (conversationIds: string[]) => conversationIds.map((id) => rooms.get(id)).filter((r): r is Room => !!r).map(roomInfo);

async function announceRoom(conversationId: string) {
  const members = await prisma.chatMember.findMany({ where: { conversationId }, select: { userId: true } });
  const room = rooms.get(conversationId);
  sendTo(
    members.map((m) => m.userId),
    { type: "room.state", conversationId, room: room ? roomInfo(room) : null },
  );
}

async function joinRoom(ws: Client, conversationId: string, media: "audio" | "video") {
  const member = await prisma.chatMember.findUnique({ where: { conversationId_userId: { conversationId, userId: ws.userId } }, include: { conversation: { select: { kind: true } } } });
  if (!member || member.conversation.kind !== "GROUP") return send(ws, { type: "room.error", message: "Las llamadas grupales son en grupos y canales" });
  const current = roomOf(ws.userId);
  if (current && current.conversationId !== conversationId) return send(ws, { type: "room.error", message: "Ya estás en otra llamada grupal" });
  if ([...calls.values()].some((c) => c.callerId === ws.userId || c.calleeId === ws.userId)) return send(ws, { type: "room.error", message: "Ya estás en una llamada" });
  let room = rooms.get(conversationId);
  if (room && !room.peers.has(ws.userId) && room.peers.size >= ROOM_MAX) return send(ws, { type: "room.error", message: `La llamada ya tiene ${ROOM_MAX} personas, el máximo` });
  const starting = !room;
  if (!room) {
    room = { conversationId, media, startedAt: Date.now(), peers: new Map(), seen: new Set() };
    rooms.set(conversationId, room);
  }
  // Si ya estaba (otra pestaña), la conexión anterior sale
  const previous = room.peers.get(ws.userId);
  if (previous && previous !== ws) send(previous, { type: "room.kicked", conversationId, reason: "Entraste a la llamada desde otra pestaña" });
  const others = [...room.peers.keys()].filter((id) => id !== ws.userId);
  room.peers.set(ws.userId, ws);
  room.seen.add(ws.userId);
  send(ws, { type: "room.joined", conversationId, media: room.media, peers: others });
  for (const id of others) send(room.peers.get(id)!, { type: "room.peer", conversationId, userId: ws.userId, joined: true });
  if (starting) {
    const r = room;
    await roomLogger({ status: "STARTED", conversationId, userId: ws.userId, media })
      .then((id) => (r.messageId = id || undefined))
      .catch((err) => console.error("No se pudo registrar la llamada grupal", err));
  }
  await announceRoom(conversationId);
}

function leaveRoom(ws: Client, conversationId: string) {
  const room = rooms.get(conversationId);
  if (!room || room.peers.get(ws.userId) !== ws) return;
  room.peers.delete(ws.userId);
  for (const peer of room.peers.values()) send(peer, { type: "room.peer", conversationId, userId: ws.userId, joined: false });
  if (!room.peers.size) {
    rooms.delete(conversationId);
    roomLogger({ status: "ENDED", conversationId, messageId: room.messageId, durationSec: Math.round((Date.now() - room.startedAt) / 1000), participants: room.seen.size }).catch((err) =>
      console.error("No se pudo registrar la llamada grupal", err),
    );
  }
  announceRoom(conversationId).catch(() => undefined);
}

function relayRoomSignal(ws: Client, msg: Event) {
  const room = typeof msg.conversationId === "string" ? rooms.get(msg.conversationId) : undefined;
  if (!room || room.peers.get(ws.userId) !== ws || typeof msg.to !== "string") return;
  const target = room.peers.get(msg.to);
  if (target) send(target, { type: "room.signal", conversationId: room.conversationId, from: ws.userId, data: msg.data });
}

// ─── Diagnóstico de conexión ─────────────────────────────────────────────────
// Cada navegador avisa cómo quedó conectado (directo o por TURN) o si falló. Se escribe en el log del servicio
// (journalctl -u portal-api | grep rtc-stats) para saber si hace falta TURN y cuánto se usa.

const RTC_STATES = new Set(["connected", "failed"]);
const RTC_PATHS = new Set(["host", "srflx", "prflx", "relay", "unknown"]);
const short = (v: unknown, max = 40) => (typeof v === "string" ? v.replace(/[^\w.:\-/ ]/g, "").slice(0, max) : "");

function logRtcStats(ws: Client, msg: Event) {
  const state = short(msg.state, 12);
  if (!RTC_STATES.has(state)) return;
  const path = RTC_PATHS.has(short(msg.path, 10)) ? short(msg.path, 10) : "unknown";
  const scope = msg.scope === "room" ? "room" : "call";
  const protocol = short(msg.protocol, 8);
  console.log(`[rtc-stats] ${new Date().toISOString()} user=${ws.userId} scope=${scope} media=${msg.media === "video" ? "video" : "audio"} state=${state} path=${path}${protocol ? ` proto=${protocol}` : ""}${msg.hadTurn ? " turn=configured" : " turn=none"}`);
}

// ─── Escribiendo… ─────────────────────────────────────────────────────────────

async function relayTyping(ws: Client, conversationId: string) {
  const members = await prisma.chatMember.findMany({ where: { conversationId }, select: { userId: true } });
  if (!members.some((m) => m.userId === ws.userId)) return;
  sendTo(
    members.map((m) => m.userId).filter((id) => id !== ws.userId),
    { type: "typing", conversationId, userId: ws.userId },
  );
}

// ─── Conexión ────────────────────────────────────────────────────────────────

/** IP real detrás de Nginx (mismo criterio que Express con trust proxy "loopback") */
function wsIp(req: IncomingMessage) {
  let ip = req.socket.remoteAddress ?? "";
  if (ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1") {
    const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim();
    if (fwd) ip = fwd;
  }
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

async function authenticate(req: IncomingMessage) {
  const protocols = String(req.headers["sec-websocket-protocol"] ?? "").split(",").map((s) => s.trim());
  const token = protocols[0] === PROTOCOL ? protocols[1] : undefined;
  if (!token) return null;
  try {
    const { sub } = jwt.verify(token, env.jwtSecret) as { sub: string };
    const user = await prisma.user.findUnique({ where: { id: sub }, include: { role: true } });
    if (!user?.active) return null;
    await assertNetworkAllowed(wsIp(req), user.role);
    return user.id;
  } catch {
    return null;
  }
}

export function attachChatHub(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, handleProtocols: (p) => (p.has(PROTOCOL) ? PROTOCOL : false) });

  server.on("upgrade", async (req, socket, head) => {
    if (!req.url?.startsWith(CHAT_WS_PATH)) return socket.destroy();
    const userId = await authenticate(req);
    if (!userId) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (raw) => {
      const ws = raw as Client;
      ws.userId = userId;
      ws.alive = true;
      const first = !isConnected(userId);
      if (!sockets.has(userId)) sockets.set(userId, new Set());
      sockets.get(userId)!.add(ws);
      if (first) announcePresence(userId).catch(() => undefined);
      send(ws, { type: "hello", online: connectedUserIds() });

      ws.on("pong", () => (ws.alive = true));
      ws.on("message", (data) => {
        let msg: Event;
        try {
          msg = JSON.parse(String(data));
        } catch {
          return;
        }
        if (typeof msg?.type !== "string") return;
        const run = async () => {
          if (msg.type === "typing" && typeof msg.conversationId === "string") await relayTyping(ws, msg.conversationId);
          else if (msg.type === "call.start" && typeof msg.conversationId === "string") await startCall(ws, msg.conversationId, msg.media === "video" ? "video" : "audio");
          else if (msg.type.startsWith("call.")) handleCallEvent(ws, msg);
          else if (msg.type === "room.join" && typeof msg.conversationId === "string") await joinRoom(ws, msg.conversationId, msg.media === "video" ? "video" : "audio");
          else if (msg.type === "room.leave" && typeof msg.conversationId === "string") leaveRoom(ws, msg.conversationId);
          else if (msg.type === "room.signal") relayRoomSignal(ws, msg);
          else if (msg.type === "rtc.stats") logRtcStats(ws, msg);
        };
        run().catch((err) => console.error("Chat: error al procesar un evento", err));
      });
      ws.on("close", async () => {
        sockets.get(userId)?.delete(ws);
        for (const call of calls.values()) {
          if (call.callerSocket === ws || call.calleeSocket === ws) endCall(call, call.answeredAt ? "ENDED" : "MISSED", "Se perdió la conexión");
        }
        for (const room of [...rooms.values()]) if (room.peers.get(userId) === ws) leaveRoom(ws, room.conversationId);
        if (isConnected(userId)) return;
        sockets.delete(userId);
        await prisma.chatProfile
          .upsert({ where: { userId }, update: { lastSeenAt: new Date() }, create: { userId, lastSeenAt: new Date() } })
          .catch(() => undefined);
        announcePresence(userId).catch(() => undefined);
      });
    });
  });

  // Corta las conexiones que dejaron de responder (pestañas cerradas sin aviso, redes caídas)
  const heartbeat = setInterval(() => {
    for (const set of sockets.values())
      for (const ws of set) {
        if (!ws.alive) {
          ws.terminate();
          continue;
        }
        ws.alive = false;
        ws.ping();
      }
  }, 30_000);
  wss.on("close", () => clearInterval(heartbeat));
}
