import { Router, type Request, type RequestHandler, type Response } from "express";
import multer from "multer";
import path from "node:path";
import { createHmac, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { z } from "zod";
import { Chess } from "chess.js";
import { prisma } from "../lib/prisma.js";
import { env } from "../lib/env.js";
import { can, currentUser } from "../lib/auth.js";
import { badRequest, forbidden, HttpError, notFound } from "../lib/http.js";
import { activeRooms, announcePresence, onCallEnded, onRoomEvent, presenceFrom, presenceOf, sendTo } from "../chat/hub.js";
import {
  CHAT_AVATARS_DIR,
  CHAT_FILES_DIR,
  REACTIONS,
  announceConversation,
  announceGame,
  announceMessage,
  chessInclude,
  memberIds,
  messageInclude,
  postMessage,
  presentGame,
  presentMessage,
  requireMember,
  type MessageKind,
} from "../chat/service.js";

/**
 * Chat del portal: todos pueden escribirse con todos, de uno a uno o en grupo.
 * Fotos, notas de voz, archivos, encuestas, zumbidos, llamadas y partidas de ajedrez.
 * El Administrador puede revisar cualquier conversación desde la auditoría del chat (routes/chat-audit.ts).
 */
export const chatRouter = Router();

const MAX_FILE_MB = 25;
/** Archivos que podrían ejecutarse al abrirlos: no se aceptan */
const BLOCKED_EXT = new Set([".exe", ".bat", ".cmd", ".com", ".msi", ".ps1", ".vbs", ".js", ".jse", ".scr", ".pif", ".jar", ".hta", ".html", ".htm", ".svg", ".lnk", ".reg", ".sh"]);
const INLINE_IMAGE = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const AVATAR_TYPES = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
]);

const fileUpload = multer({
  dest: path.join(CHAT_FILES_DIR(), "tmp"),
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    BLOCKED_EXT.has(path.extname(file.originalname).toLowerCase()) ? cb(badRequest("Ese tipo de archivo no se puede enviar por seguridad")) : cb(null, true),
});
const avatarUpload = multer({
  dest: path.join(CHAT_AVATARS_DIR(), "tmp"),
  limits: { fileSize: 4 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => (AVATAR_TYPES.has(file.mimetype) ? cb(null, true) : cb(badRequest("La foto debe ser JPG, PNG o WebP"))),
});

/** multer avisa el límite con su propio error: aquí se traduce con el tamaño real del chat */
const withUpload = (mw: RequestHandler, maxMb: number) => (req: Request, res: Response) =>
  new Promise<void>((resolve, reject) =>
    mw(req, res, (err?: unknown) => {
      if ((err as { code?: string })?.code === "LIMIT_FILE_SIZE") reject(new HttpError(413, `El archivo supera el máximo de ${maxMb} MB`));
      else if (err) reject(err);
      else resolve();
    }),
  );
const receiveFile = withUpload(fileUpload.single("file"), MAX_FILE_MB);
const receiveAvatar = withUpload(avatarUpload.single("file"), 4);

const kindOfMime = (mime: string): MessageKind =>
  INLINE_IMAGE.has(mime) ? "IMAGE" : mime.startsWith("audio/") ? "AUDIO" : mime.startsWith("video/") ? "VIDEO" : "FILE";

// Las llamadas terminadas quedan como un mensaje en la conversación
onCallEnded(async (log) => {
  await postMessage(log.conversationId, log.callerId, { kind: "CALL", meta: { media: log.media, status: log.status, durationSec: log.durationSec } });
});

// Llamadas grupales: quién la inició y, al vaciarse, cuánto duró y cuántas personas pasaron
onRoomEvent(async (e) => {
  if (e.status === "STARTED") return (await postMessage(e.conversationId, e.userId, { kind: "CALL", meta: { group: true, media: e.media, status: "STARTED" } })).id;
  if (!e.messageId) return;
  const msg = await prisma.chatMessage.findUnique({ where: { id: e.messageId }, select: { meta: true } });
  if (!msg) return;
  const meta = { ...JSON.parse(msg.meta || "{}"), status: "ENDED", durationSec: e.durationSec, participants: e.participants };
  await prisma.chatMessage.update({ where: { id: e.messageId }, data: { meta: JSON.stringify(meta) } });
  await announceMessage(e.messageId);
});

// ─── Mi perfil ───────────────────────────────────────────────────────────────

const STATUSES = ["AVAILABLE", "BUSY", "AWAY", "INVISIBLE"] as const;

/**
 * STUN siempre; TURN si está configurado. Con CHAT_TURN_SECRET las credenciales son temporales y propias de cada persona
 * (esquema "use-auth-secret" de coturn: usuario = caducidad:persona, clave = HMAC-SHA1 en base64), así no sirven si se filtran.
 */
const iceServers = (userId: string) => {
  const servers: { urls: string | string[]; username?: string; credential?: string }[] = [{ urls: env.chat.stunUrls }];
  const { turnUrls, turnSecret, turnTtlHours, turnUsername, turnCredential } = env.chat;
  if (!turnUrls.length) return servers;
  if (turnSecret) {
    const username = `${Math.floor(Date.now() / 1000) + turnTtlHours * 3600}:${userId}`;
    servers.push({ urls: turnUrls, username, credential: createHmac("sha1", turnSecret).update(username).digest("base64") });
  } else if (turnUsername && turnCredential) {
    servers.push({ urls: turnUrls, username: turnUsername, credential: turnCredential });
  }
  return servers;
};

chatRouter.get("/me", async (req, res) => {
  const user = currentUser(req);
  const profile = await prisma.chatProfile.upsert({ where: { userId: user.id }, update: {}, create: { userId: user.id } });
  res.json({
    profile: { status: profile.status, mood: profile.mood, nowPlaying: profile.nowPlaying, avatarUrl: profile.avatarUrl, sounds: profile.sounds },
    iceServers: iceServers(user.id),
    maxFileMb: MAX_FILE_MB,
  });
});

chatRouter.patch("/me", async (req, res) => {
  const user = currentUser(req);
  const body = z
    .object({
      status: z.enum(STATUSES).optional(),
      mood: z.string().trim().max(120).optional(),
      nowPlaying: z.string().trim().max(120).optional(),
      sounds: z.boolean().optional(),
    })
    .parse(req.body);
  await prisma.chatProfile.upsert({ where: { userId: user.id }, update: body, create: { userId: user.id, ...body } });
  await announcePresence(user.id);
  res.json({ ok: true });
});

chatRouter.post("/me/avatar", async (req, res) => {
  const user = currentUser(req);
  await mkdir(path.join(CHAT_AVATARS_DIR(), "tmp"), { recursive: true });
  await receiveAvatar(req, res);
  if (!req.file) throw badRequest("Adjunta una foto");
  const name = `${randomUUID()}${AVATAR_TYPES.get(req.file.mimetype)}`;
  await rename(req.file.path, path.join(CHAT_AVATARS_DIR(), name));
  const prev = await prisma.chatProfile.findUnique({ where: { userId: user.id }, select: { avatarUrl: true } });
  const avatarUrl = `/api/files/chat-avatars/${name}`;
  await prisma.chatProfile.upsert({ where: { userId: user.id }, update: { avatarUrl }, create: { userId: user.id, avatarUrl } });
  if (prev?.avatarUrl) await rm(path.join(CHAT_AVATARS_DIR(), path.basename(prev.avatarUrl)), { force: true });
  await announcePresence(user.id);
  res.json({ avatarUrl });
});

chatRouter.delete("/me/avatar", async (req, res) => {
  const user = currentUser(req);
  const prev = await prisma.chatProfile.findUnique({ where: { userId: user.id }, select: { avatarUrl: true } });
  if (prev?.avatarUrl) {
    await prisma.chatProfile.update({ where: { userId: user.id }, data: { avatarUrl: null } });
    await rm(path.join(CHAT_AVATARS_DIR(), path.basename(prev.avatarUrl)), { force: true });
    await announcePresence(user.id);
  }
  res.json({ ok: true });
});

// ─── Contactos: toda la empresa ──────────────────────────────────────────────

chatRouter.get("/contacts", async (req, res) => {
  const user = currentUser(req);
  const people = await prisma.user.findMany({
    where: { active: true, id: { not: user.id } },
    select: { id: true, name: true, email: true, area: true, position: true, role: { select: { name: true, color: true } }, chatProfile: true },
    orderBy: { name: "asc" },
  });
  res.json(people.map(({ chatProfile, ...u }) => ({ ...u, presence: presenceFrom(u.id, chatProfile) })));
});

// ─── Conversaciones ──────────────────────────────────────────────────────────

const conversationInclude = () =>
  ({
    members: { include: { user: { select: { id: true, name: true, active: true } } }, orderBy: { joinedAt: "asc" } },
    messages: { orderBy: { createdAt: "desc" }, take: 1, include: messageInclude },
  }) as const;

type ConversationRow = Awaited<ReturnType<typeof loadConversations>>[number];
const loadConversations = (userId: string, where: object = {}) =>
  prisma.chatConversation.findMany({
    where: { members: { some: { userId } }, ...where },
    include: conversationInclude(),
    orderBy: { lastMessageAt: "desc" },
    take: 200,
  });

/** Mensajes sin leer por conversación: lo que escribieron otros después de mi última lectura */
async function unreadCounts(userId: string) {
  const rows = await prisma.$queryRaw<{ conversationId: string; n: bigint }[]>`
    SELECT m."conversationId", COUNT(*) AS n
    FROM "ChatMessage" m
    JOIN "ChatMember" cm ON cm."conversationId" = m."conversationId" AND cm."userId" = ${userId}
    WHERE m."createdAt" > cm."lastReadAt" AND m."deletedAt" IS NULL AND m."kind" <> 'SYSTEM'
      AND (m."senderId" IS NULL OR m."senderId" <> ${userId})
    GROUP BY m."conversationId"`;
  return new Map(rows.map((r) => [r.conversationId, Number(r.n)]));
}

const presentConversation = (c: ConversationRow, userId: string, unread: Map<string, number>) => {
  const me = c.members.find((m) => m.userId === userId);
  return {
    id: c.id,
    kind: c.kind as "DIRECT" | "GROUP",
    title: c.title,
    isPublic: c.isPublic,
    description: c.description,
    createdById: c.createdById,
    lastMessageAt: c.lastMessageAt.toISOString(),
    lastMessage: c.messages[0] ? presentMessage(c.messages[0]) : null,
    unread: unread.get(c.id) ?? 0,
    muted: me?.muted ?? false,
    members: c.members.map((m) => ({ id: m.user.id, name: m.user.name, active: m.user.active, role: m.role, lastReadAt: m.lastReadAt.toISOString() })),
  };
};

chatRouter.get("/conversations", async (req, res) => {
  const user = currentUser(req);
  const [rows, unread] = await Promise.all([loadConversations(user.id), unreadCounts(user.id)]);
  // Un chat de uno a uno recién abierto y sin mensajes no se lista hasta que alguien escriba
  res.json(rows.filter((c) => c.kind === "GROUP" || c.messages.length > 0).map((c) => presentConversation(c, user.id, unread)));
});

chatRouter.get("/conversations/:id", async (req, res) => {
  const user = currentUser(req);
  await requireMember(req.params.id, user.id);
  const [rows, unread] = await Promise.all([loadConversations(user.id, { id: req.params.id }), unreadCounts(user.id)]);
  if (!rows[0]) throw notFound("Conversación no encontrada");
  res.json(presentConversation(rows[0], user.id, unread));
});

/** Abre (o crea) el chat de uno a uno con otra persona */
chatRouter.post("/conversations/direct", async (req, res) => {
  const user = currentUser(req);
  const { userId } = z.object({ userId: z.string().min(1) }).parse(req.body);
  if (userId === user.id) throw badRequest("No puedes abrir un chat contigo");
  const other = await prisma.user.findFirst({ where: { id: userId, active: true }, select: { id: true } });
  if (!other) throw notFound("La persona no existe o está inactiva");
  const directKey = [user.id, userId].sort().join(":");
  const conv = await prisma.chatConversation.upsert({
    where: { directKey },
    update: {},
    create: { kind: "DIRECT", directKey, createdById: user.id, members: { create: [{ userId: user.id }, { userId }] } },
  });
  res.json({ id: conv.id });
});

const memberIdsInput = z.array(z.string().min(1)).max(200);

chatRouter.post("/conversations/group", async (req, res) => {
  const user = currentUser(req);
  const body = z
    .object({ title: z.string().trim().min(2).max(60), memberIds: memberIdsInput.default([]), isPublic: z.boolean().default(false), description: z.string().trim().max(300).default("") })
    .parse(req.body);
  const people = await prisma.user.findMany({ where: { id: { in: body.memberIds.filter((id) => id !== user.id) }, active: true }, select: { id: true } });
  // Un grupo privado necesita integrantes; un canal puede empezar solo (la gente se une)
  if (!people.length && !body.isPublic) throw badRequest("Agrega al menos a una persona activa");
  const conv = await prisma.chatConversation.create({
    data: {
      kind: "GROUP",
      title: body.title,
      isPublic: body.isPublic,
      description: body.description,
      createdById: user.id,
      members: { create: [{ userId: user.id, role: "OWNER" }, ...people.map((p) => ({ userId: p.id }))] },
    },
  });
  // meta.userIds: a quiénes afecta el aviso (la auditoría filtra por persona aunque luego salga del grupo)
  await postMessage(conv.id, user.id, { kind: "SYSTEM", body: `${user.name} creó ${body.isPublic ? "el canal" : "el grupo"} «${body.title}»`, meta: { userIds: [user.id, ...people.map((p) => p.id)] } });
  await announceConversation(conv.id);
  res.json({ id: conv.id });
});

chatRouter.patch("/conversations/:id", async (req, res) => {
  const user = currentUser(req);
  const member = await requireMember(req.params.id, user.id);
  if (member.conversation.kind !== "GROUP") throw badRequest("Solo los grupos tienen nombre");
  const { title, description } = z.object({ title: z.string().trim().min(2).max(60).optional(), description: z.string().trim().max(300).optional() }).parse(req.body);
  await prisma.chatConversation.update({ where: { id: member.conversationId }, data: { title, description } });
  const what = member.conversation.isPublic ? "del canal" : "del grupo";
  if (title && title !== member.conversation.title) await postMessage(member.conversationId, user.id, { kind: "SYSTEM", body: `${user.name} cambió el nombre ${what} a «${title}»` });
  if (description !== undefined && description !== member.conversation.description) await postMessage(member.conversationId, user.id, { kind: "SYSTEM", body: `${user.name} cambió la descripción ${what}` });
  await announceConversation(member.conversationId);
  res.json({ ok: true });
});

chatRouter.post("/conversations/:id/members", async (req, res) => {
  const user = currentUser(req);
  const member = await requireMember(req.params.id, user.id);
  if (member.conversation.kind !== "GROUP") throw badRequest("Solo se agregan personas a un grupo");
  const { userIds } = z.object({ userIds: memberIdsInput.min(1) }).parse(req.body);
  const current = new Set(await memberIds(member.conversationId));
  const people = await prisma.user.findMany({ where: { id: { in: userIds.filter((id) => !current.has(id)) }, active: true }, select: { id: true, name: true } });
  if (!people.length) throw badRequest("Esas personas ya están en el grupo");
  await prisma.chatMember.createMany({ data: people.map((p) => ({ conversationId: member.conversationId, userId: p.id })), skipDuplicates: true });
  await postMessage(member.conversationId, user.id, { kind: "SYSTEM", body: `${user.name} agregó a ${people.map((p) => p.name).join(", ")}`, meta: { userIds: people.map((p) => p.id) } });
  await announceConversation(member.conversationId);
  res.json({ ok: true });
});

/** Salir de un grupo, o (quien lo creó) sacar a alguien */
chatRouter.delete("/conversations/:id/members/:userId", async (req, res) => {
  const user = currentUser(req);
  const member = await requireMember(req.params.id, user.id);
  if (member.conversation.kind !== "GROUP") throw badRequest("De un chat de uno a uno no se sale");
  const targetId = req.params.userId;
  const leaving = targetId === user.id;
  if (!leaving && member.role !== "OWNER") throw forbidden("Solo quien creó el grupo puede sacar a alguien");
  const target = await prisma.chatMember.findUnique({ where: { conversationId_userId: { conversationId: member.conversationId, userId: targetId } }, include: { user: { select: { name: true } } } });
  if (!target) throw notFound("Esa persona no está en el grupo");
  await prisma.chatMember.delete({ where: { conversationId_userId: { conversationId: member.conversationId, userId: targetId } } });
  // Si sale quien lo creó, el grupo pasa a la persona más antigua
  if (target.role === "OWNER") {
    const next = await prisma.chatMember.findFirst({ where: { conversationId: member.conversationId }, orderBy: { joinedAt: "asc" } });
    if (next) await prisma.chatMember.update({ where: { conversationId_userId: { conversationId: next.conversationId, userId: next.userId } }, data: { role: "OWNER" } });
  }
  await postMessage(member.conversationId, user.id, {
    kind: "SYSTEM",
    body: leaving ? `${user.name} salió del grupo` : `${user.name} sacó a ${target.user.name} del grupo`,
    meta: { userIds: [targetId] },
  });
  await announceConversation(member.conversationId, [targetId]);
  res.json({ ok: true });
});

chatRouter.patch("/conversations/:id/mute", async (req, res) => {
  const user = currentUser(req);
  const member = await requireMember(req.params.id, user.id);
  const { muted } = z.object({ muted: z.boolean() }).parse(req.body);
  await prisma.chatMember.update({ where: { conversationId_userId: { conversationId: member.conversationId, userId: user.id } }, data: { muted } });
  res.json({ ok: true });
});

chatRouter.post("/conversations/:id/read", async (req, res) => {
  const user = currentUser(req);
  const member = await requireMember(req.params.id, user.id);
  const lastReadAt = new Date();
  await prisma.chatMember.update({ where: { conversationId_userId: { conversationId: member.conversationId, userId: user.id } }, data: { lastReadAt } });
  sendTo(await memberIds(member.conversationId), { type: "read", conversationId: member.conversationId, userId: user.id, lastReadAt: lastReadAt.toISOString() });
  res.json({ ok: true });
});

// ─── Mensajes ────────────────────────────────────────────────────────────────

chatRouter.get("/conversations/:id/messages", async (req, res) => {
  const user = currentUser(req);
  await requireMember(req.params.id, user.id);
  const q = z.object({ before: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
  const cursor = q.before ? await prisma.chatMessage.findUnique({ where: { id: q.before }, select: { createdAt: true } }) : null;
  const rows = await prisma.chatMessage.findMany({
    where: { conversationId: req.params.id, ...(cursor ? { createdAt: { lt: cursor.createdAt } } : {}) },
    include: messageInclude,
    orderBy: { createdAt: "desc" },
    take: q.limit + 1,
  });
  res.json({ messages: rows.slice(0, q.limit).reverse().map((m) => presentMessage(m)), hasMore: rows.length > q.limit });
});

chatRouter.post("/conversations/:id/messages", async (req, res) => {
  const user = currentUser(req);
  const member = await requireMember(req.params.id, user.id);
  const { body, replyToId } = z.object({ body: z.string().trim().min(1, "Escribe un mensaje").max(4000), replyToId: z.string().optional() }).parse(req.body);
  res.json(await postMessage(member.conversationId, user.id, { kind: "TEXT", body, replyToId: await validReply(member.conversationId, replyToId) }));
});

/** Solo se responde a un mensaje de la misma conversación */
async function validReply(conversationId: string, replyToId?: string) {
  if (!replyToId) return undefined;
  const target = await prisma.chatMessage.findFirst({ where: { id: replyToId, conversationId }, select: { id: true } });
  if (!target) throw badRequest("El mensaje al que respondes ya no existe");
  return target.id;
}

/** Reaccionar con un emoji (o quitar la reacción si ya estaba) */
chatRouter.post("/messages/:id/reactions", async (req, res) => {
  const user = currentUser(req);
  const { emoji } = z.object({ emoji: z.enum(REACTIONS) }).parse(req.body);
  const msg = await prisma.chatMessage.findUnique({ where: { id: req.params.id }, select: { id: true, conversationId: true, kind: true, deletedAt: true } });
  if (!msg) throw notFound("Mensaje no encontrado");
  await requireMember(msg.conversationId, user.id);
  if (msg.deletedAt || msg.kind === "SYSTEM") throw badRequest("A ese mensaje no se puede reaccionar");
  const key = { messageId_userId_emoji: { messageId: msg.id, userId: user.id, emoji } };
  const existing = await prisma.chatReaction.findUnique({ where: key });
  if (existing) await prisma.chatReaction.delete({ where: key });
  else await prisma.chatReaction.create({ data: { messageId: msg.id, userId: user.id, emoji } });
  await announceMessage(msg.id);
  res.json({ ok: true, active: !existing });
});

// ─── Canales: grupos abiertos que cualquiera puede encontrar y unirse ─────────

chatRouter.get("/channels", async (req, res) => {
  const user = currentUser(req);
  const rows = await prisma.chatConversation.findMany({
    where: { kind: "GROUP", isPublic: true },
    select: { id: true, title: true, description: true, lastMessageAt: true, _count: { select: { members: true } }, members: { where: { userId: user.id }, select: { userId: true } } },
    orderBy: { lastMessageAt: "desc" },
  });
  res.json(rows.map((c) => ({ id: c.id, title: c.title ?? "Canal", description: c.description, lastMessageAt: c.lastMessageAt.toISOString(), memberCount: c._count.members, joined: c.members.length > 0 })));
});

chatRouter.post("/channels/:id/join", async (req, res) => {
  const user = currentUser(req);
  const conv = await prisma.chatConversation.findFirst({ where: { id: req.params.id, kind: "GROUP", isPublic: true }, select: { id: true } });
  if (!conv) throw notFound("El canal no existe o es privado");
  const already = await prisma.chatMember.findUnique({ where: { conversationId_userId: { conversationId: conv.id, userId: user.id } } });
  if (!already) {
    await prisma.chatMember.create({ data: { conversationId: conv.id, userId: user.id } });
    await postMessage(conv.id, user.id, { kind: "SYSTEM", body: `${user.name} se unió al canal`, meta: { userIds: [user.id] } });
    await announceConversation(conv.id);
  }
  res.json({ id: conv.id });
});

/** Llamadas grupales en curso en mis conversaciones */
chatRouter.get("/rooms", async (req, res) => {
  const user = currentUser(req);
  const mine = await prisma.chatMember.findMany({ where: { userId: user.id }, select: { conversationId: true } });
  res.json(activeRooms(mine.map((m) => m.conversationId)));
});

chatRouter.post("/conversations/:id/files", async (req, res) => {
  const user = currentUser(req);
  const member = await requireMember(req.params.id, user.id);
  await mkdir(path.join(CHAT_FILES_DIR(), "tmp"), { recursive: true });
  await receiveFile(req, res);
  const file = req.file;
  if (!file) throw badRequest("Adjunta un archivo");
  const extra = z.object({ caption: z.string().trim().max(1000).optional(), durationSec: z.coerce.number().min(0).max(3600).optional(), voice: z.string().optional() }).parse(req.body);
  const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 10);
  const key = `${randomUUID()}${ext}`;
  await rename(file.path, path.join(CHAT_FILES_DIR(), key));
  // El nombre llega en latin1 desde multer: se recupera el UTF-8 (tildes y ñ)
  const name = Buffer.from(file.originalname, "latin1").toString("utf8").slice(0, 200);
  res.json(
    await postMessage(member.conversationId, user.id, {
      kind: kindOfMime(file.mimetype),
      body: extra.caption ?? "",
      file: { key, name, size: file.size, mime: file.mimetype },
      meta: { ...(extra.durationSec !== undefined ? { durationSec: Math.round(extra.durationSec) } : {}), ...(extra.voice === "1" ? { voice: true } : {}) },
    }),
  );
});

/** Archivo de un mensaje: para quienes están en la conversación y para el Administrador (auditoría) */
chatRouter.get("/files/:key", async (req, res) => {
  const user = currentUser(req);
  const key = path.basename(req.params.key);
  const msg = await prisma.chatMessage.findFirst({ where: { fileKey: key }, select: { conversationId: true, fileMime: true, fileName: true, deletedAt: true } });
  if (!msg) throw notFound("Archivo no encontrado");
  const auditor = can(user, "audit.view");
  if (!auditor) {
    await requireMember(msg.conversationId, user.id);
    if (msg.deletedAt) throw notFound("El archivo fue eliminado");
  }
  const full = path.join(CHAT_FILES_DIR(), key);
  if (!existsSync(full)) throw notFound("Archivo no encontrado");
  const mime = msg.fileMime ?? "";
  // Solo fotos, audio y video se muestran en el navegador; lo demás siempre se descarga
  const inline = INLINE_IMAGE.has(mime) || mime.startsWith("audio/") || mime.startsWith("video/");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.type(inline ? mime : "application/octet-stream");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(msg.fileName ?? key)}`);
  res.sendFile(full);
});

/** Eliminar un mensaje propio: desaparece del chat, pero se conserva para la auditoría */
chatRouter.delete("/messages/:id", async (req, res) => {
  const user = currentUser(req);
  const msg = await prisma.chatMessage.findUnique({ where: { id: req.params.id } });
  if (!msg) throw notFound("Mensaje no encontrado");
  if (msg.senderId !== user.id) throw forbidden("Solo puedes eliminar tus mensajes");
  if (["SYSTEM", "CALL", "CHESS"].includes(msg.kind)) throw badRequest("Ese mensaje no se puede eliminar");
  if (!msg.deletedAt) await prisma.chatMessage.update({ where: { id: msg.id }, data: { deletedAt: new Date() } });
  await announceMessage(msg.id);
  res.json({ ok: true });
});

// ─── Zumbido ─────────────────────────────────────────────────────────────────

const BUZZ_COOLDOWN_MS = 15_000;
const lastBuzz = new Map<string, number>();

chatRouter.post("/conversations/:id/buzz", async (req, res) => {
  const user = currentUser(req);
  const member = await requireMember(req.params.id, user.id);
  const key = `${user.id}:${member.conversationId}`;
  const wait = BUZZ_COOLDOWN_MS - (Date.now() - (lastBuzz.get(key) ?? 0));
  if (wait > 0) throw new HttpError(429, `Espera ${Math.ceil(wait / 1000)} s para enviar otro zumbido`);
  lastBuzz.set(key, Date.now());
  res.json(await postMessage(member.conversationId, user.id, { kind: "BUZZ" }));
});

// ─── Encuestas ───────────────────────────────────────────────────────────────

chatRouter.post("/conversations/:id/polls", async (req, res) => {
  const user = currentUser(req);
  const member = await requireMember(req.params.id, user.id);
  const body = z
    .object({
      question: z.string().trim().min(3, "Escribe la pregunta").max(200),
      options: z.array(z.string().trim().min(1).max(100)).min(2, "Agrega al menos dos opciones").max(10),
      multiple: z.boolean().default(false),
    })
    .parse(req.body);
  const options = [...new Set(body.options)];
  if (options.length < 2) throw badRequest("Las opciones deben ser distintas");
  res.json(await postMessage(member.conversationId, user.id, { kind: "POLL", body: body.question, poll: { question: body.question, multiple: body.multiple, options } }));
});

const loadPoll = async (pollId: string, userId: string) => {
  const poll = await prisma.chatPoll.findUnique({ where: { id: pollId }, include: { message: true, options: { select: { id: true } } } });
  if (!poll || poll.message.deletedAt) throw notFound("Encuesta no encontrada");
  await requireMember(poll.message.conversationId, userId);
  return poll;
};

/** Votar: reemplaza mis votos anteriores (lista vacía = quitar el voto) */
chatRouter.post("/polls/:id/vote", async (req, res) => {
  const user = currentUser(req);
  const poll = await loadPoll(req.params.id, user.id);
  if (poll.closedAt) throw badRequest("La encuesta ya está cerrada");
  const { optionIds } = z.object({ optionIds: z.array(z.string()).max(10) }).parse(req.body);
  const valid = new Set(poll.options.map((o) => o.id));
  const chosen = [...new Set(optionIds)].filter((id) => valid.has(id));
  if (!poll.multiple && chosen.length > 1) throw badRequest("Esta encuesta admite una sola respuesta");
  await prisma.$transaction([
    prisma.chatPollVote.deleteMany({ where: { pollId: poll.id, userId: user.id } }),
    prisma.chatPollVote.createMany({ data: chosen.map((optionId) => ({ pollId: poll.id, optionId, userId: user.id })) }),
  ]);
  await announceMessage(poll.messageId);
  res.json({ ok: true });
});

chatRouter.post("/polls/:id/close", async (req, res) => {
  const user = currentUser(req);
  const poll = await loadPoll(req.params.id, user.id);
  if (poll.message.senderId !== user.id) throw forbidden("Solo quien creó la encuesta puede cerrarla");
  if (!poll.closedAt) await prisma.chatPoll.update({ where: { id: poll.id }, data: { closedAt: new Date() } });
  await announceMessage(poll.messageId);
  res.json({ ok: true });
});

// ─── Ajedrez ─────────────────────────────────────────────────────────────────

const OPEN_GAME = ["INVITED", "ACTIVE"];

const loadGame = async (id: string, userId: string, opts: { auditor?: boolean } = {}) => {
  const game = await prisma.chessGame.findUnique({ where: { id }, include: chessInclude });
  if (!game) throw notFound("Partida no encontrada");
  if (!opts.auditor && game.whiteId !== userId && game.blackId !== userId) throw forbidden("No juegas esta partida");
  return game;
};

const nameOf = (g: { white: { id: string; name: string }; black: { id: string; name: string } }, id: string | null) => (g.white.id === id ? g.white.name : g.black.name);

chatRouter.post("/conversations/:id/chess", async (req, res) => {
  const user = currentUser(req);
  const member = await requireMember(req.params.id, user.id);
  if (member.conversation.kind !== "DIRECT") throw badRequest("El ajedrez se juega en un chat de uno a uno");
  const rivalId = (await memberIds(member.conversationId)).find((id) => id !== user.id);
  if (!rivalId) throw badRequest("No hay con quién jugar");
  const open = await prisma.chessGame.findFirst({ where: { conversationId: member.conversationId, status: { in: OPEN_GAME } } });
  if (open) throw badRequest("Ya tienen una partida en curso en este chat");
  const { color } = z.object({ color: z.enum(["white", "black", "random"]).default("random") }).parse(req.body);
  const white = color === "white" || (color === "random" && Math.random() < 0.5);
  const game = await prisma.chessGame.create({
    data: { conversationId: member.conversationId, whiteId: white ? user.id : rivalId, blackId: white ? rivalId : user.id, invitedById: user.id },
    include: chessInclude,
  });
  await postMessage(member.conversationId, user.id, { kind: "CHESS", meta: { gameId: game.id } });
  await announceGame(game);
  res.json(presentGame(game));
});

chatRouter.get("/chess/:id", async (req, res) => {
  const user = currentUser(req);
  res.json(presentGame(await loadGame(req.params.id, user.id, { auditor: can(user, "audit.view") })));
});

const finishGame = async (id: string, data: { status: string; winnerId: string | null; fen?: string; moves?: string }, text: string, conversationId: string) => {
  const game = await prisma.chessGame.update({ where: { id }, data, include: chessInclude });
  await postMessage(conversationId, null, { kind: "SYSTEM", body: text });
  await announceGame(game);
  return game;
};

chatRouter.post("/chess/:id/accept", async (req, res) => {
  const user = currentUser(req);
  const game = await loadGame(req.params.id, user.id);
  if (game.status !== "INVITED") throw badRequest("La invitación ya no está vigente");
  if (game.invitedById === user.id) throw badRequest("Espera a que tu rival acepte");
  const updated = await prisma.chessGame.update({ where: { id: game.id }, data: { status: "ACTIVE" }, include: chessInclude });
  await announceGame(updated);
  res.json(presentGame(updated));
});

chatRouter.post("/chess/:id/decline", async (req, res) => {
  const user = currentUser(req);
  const game = await loadGame(req.params.id, user.id);
  if (game.status !== "INVITED") throw badRequest("La invitación ya no está vigente");
  const text = game.invitedById === user.id ? `${user.name} canceló la invitación a ajedrez` : `${user.name} rechazó la partida de ajedrez`;
  res.json(presentGame(await finishGame(game.id, { status: "DECLINED", winnerId: null }, text, game.conversationId)));
});

chatRouter.post("/chess/:id/move", async (req, res) => {
  const user = currentUser(req);
  const game = await loadGame(req.params.id, user.id);
  if (game.status !== "ACTIVE") throw badRequest("La partida no está en juego");
  const move = z.object({ from: z.string().regex(/^[a-h][1-8]$/), to: z.string().regex(/^[a-h][1-8]$/), promotion: z.enum(["q", "r", "b", "n"]).optional() }).parse(req.body);
  const board = new Chess(game.fen);
  const myColor = game.whiteId === user.id ? "w" : "b";
  if (board.turn() !== myColor) throw badRequest("Es el turno de tu rival");
  let san: string;
  try {
    san = board.move(move).san;
  } catch {
    throw badRequest("Jugada no válida");
  }
  const moves = [game.moves, san].filter(Boolean).join(" ");
  const fen = board.fen();
  if (board.isGameOver()) {
    const mate = board.isCheckmate();
    const status = mate ? "CHECKMATE" : board.isStalemate() ? "STALEMATE" : "DRAW";
    const text = mate ? `♟ Jaque mate: ganó ${user.name}` : status === "STALEMATE" ? "♟ Partida tablas por ahogado" : "♟ La partida terminó en tablas";
    res.json(presentGame(await finishGame(game.id, { status, winnerId: mate ? user.id : null, fen, moves }, text, game.conversationId)));
    return;
  }
  const updated = await prisma.chessGame.update({ where: { id: game.id }, data: { fen, moves }, include: chessInclude });
  await announceGame(updated);
  res.json(presentGame(updated));
});

chatRouter.post("/chess/:id/resign", async (req, res) => {
  const user = currentUser(req);
  const game = await loadGame(req.params.id, user.id);
  if (game.status !== "ACTIVE") throw badRequest("La partida no está en juego");
  const winnerId = game.whiteId === user.id ? game.blackId : game.whiteId;
  res.json(presentGame(await finishGame(game.id, { status: "RESIGNED", winnerId }, `♟ ${user.name} se rindió: ganó ${nameOf(game, winnerId)}`, game.conversationId)));
});

// ─── Presencia puntual (al abrir un chat con alguien que no está en la lista) ──

chatRouter.get("/presence/:userId", async (req, res) => {
  res.json(await presenceOf(req.params.userId));
});
