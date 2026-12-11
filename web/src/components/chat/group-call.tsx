import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Maximize2, Mic, MicOff, Minimize2, PhoneOff, Users, Video, VideoOff } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/auth";
import { cn } from "@/lib/utils";
import { conversationName, useChat, useConversations } from "./chat-provider";
import { MediaView, RemoteAudio, RoundButton, Timer, mediaError, useCalls } from "./calls";
import { PresenceAvatar } from "./presence-avatar";
import { startRinging } from "./sounds";
import type { ChatEvent, RoomInfo } from "./types";

/**
 * Llamadas grupales (hasta 6 personas) en grupos y canales. Cada navegador se conecta directo con los demás:
 * quien entra le ofrece la conexión a cada persona que ya estaba; el servidor solo reenvía esos datos.
 */

type Peer = { pc: RTCPeerConnection; stream: MediaStream | null; pendingIce: RTCIceCandidateInit[]; state: RTCPeerConnectionState };
type Current = { conversationId: string; media: "audio" | "video"; joinedAt: number };

type GroupCallContextValue = {
  rooms: Record<string, RoomInfo>;
  current: Current | null;
  join: (conversationId: string, media: "audio" | "video") => void;
  leave: () => void;
};
const GroupCallContext = React.createContext<GroupCallContextValue>({ rooms: {}, current: null, join: () => undefined, leave: () => undefined });
export const useGroupCall = () => React.useContext(GroupCallContext);

const ROOMS_KEY = ["chat", "rooms"];

export function GroupCallProvider({ children }: { children: React.ReactNode }) {
  const { send, subscribe, me, userId, contactsById, connected } = useChat();
  const { busy: inDirectCall } = useCalls();
  const { user } = useAuth();
  const qc = useQueryClient();
  const { data: conversations } = useConversations();

  // Salas activas: se piden al entrar y luego llegan por el WebSocket
  const { data: roomList } = useQuery({ queryKey: ROOMS_KEY, queryFn: () => api.get<RoomInfo[]>("/chat/rooms"), staleTime: Infinity, enabled: connected });
  const rooms = React.useMemo(() => Object.fromEntries((roomList ?? []).map((r) => [r.conversationId, r])), [roomList]);

  const [current, setCurrent] = React.useState<Current | null>(null);
  const currentRef = React.useRef(current);
  currentRef.current = current;
  const [peers, setPeers] = React.useState<Record<string, Peer>>({});
  const peersRef = React.useRef<Record<string, Peer>>({});
  const localRef = React.useRef<MediaStream | null>(null);
  const [localStream, setLocalStream] = React.useState<MediaStream | null>(null);
  const [muted, setMuted] = React.useState(false);
  const [cameraOff, setCameraOff] = React.useState(false);
  const [minimized, setMinimized] = React.useState(false);

  const commit = () => setPeers({ ...peersRef.current });

  const closePeer = (id: string) => {
    peersRef.current[id]?.pc.close();
    delete peersRef.current[id];
    commit();
  };

  const cleanup = React.useCallback(() => {
    for (const p of Object.values(peersRef.current)) p.pc.close();
    peersRef.current = {};
    setPeers({});
    localRef.current?.getTracks().forEach((t) => t.stop());
    localRef.current = null;
    setLocalStream(null);
    setMuted(false);
    setCameraOff(false);
    setMinimized(false);
    setCurrent(null);
  }, []);

  const createPeer = (conversationId: string, peerId: string) => {
    const pc = new RTCPeerConnection({ iceServers: me?.iceServers ?? [{ urls: "stun:stun.l.google.com:19302" }] });
    const peer: Peer = { pc, stream: null, pendingIce: [], state: "new" };
    peersRef.current[peerId] = peer;
    localRef.current?.getTracks().forEach((t) => pc.addTrack(t, localRef.current!));
    pc.onicecandidate = (e) => e.candidate && send({ type: "room.signal", conversationId, to: peerId, data: { candidate: e.candidate.toJSON() } });
    pc.ontrack = (e) => {
      const p = peersRef.current[peerId];
      if (!p) return;
      p.stream = new MediaStream([...(p.stream?.getTracks() ?? []).filter((t) => t.id !== e.track.id), e.track]);
      commit();
    };
    pc.onconnectionstatechange = () => {
      const p = peersRef.current[peerId];
      if (!p) return;
      p.state = pc.connectionState;
      commit();
    };
    commit();
    return peer;
  };

  const join = React.useCallback<GroupCallContextValue["join"]>(
    async (conversationId, media) => {
      if (currentRef.current) {
        if (currentRef.current.conversationId === conversationId) return setMinimized(false);
        return toast.error("Ya estás en otra llamada grupal");
      }
      if (inDirectCall) return toast.error("Ya estás en una llamada");
      if (!navigator.mediaDevices?.getUserMedia) return toast.error(mediaError(null));
      // Si la sala ya existe se entra con su tipo (voz o video)
      const roomMedia = rooms[conversationId]?.media ?? media;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: roomMedia === "video" ? { width: { ideal: 640 }, height: { ideal: 360 } } : false,
        });
        localRef.current = stream;
        setLocalStream(stream);
      } catch (err) {
        return toast.error(mediaError(err));
      }
      setCurrent({ conversationId, media: roomMedia, joinedAt: Date.now() });
      send({ type: "room.join", conversationId, media: roomMedia });
    },
    [send, rooms, inDirectCall],
  );

  const leave = React.useCallback(() => {
    const c = currentRef.current;
    if (c) send({ type: "room.leave", conversationId: c.conversationId });
    cleanup();
  }, [send, cleanup]);

  const flushIce = async (p: Peer) => {
    for (const c of p.pendingIce.splice(0)) await p.pc.addIceCandidate(c).catch(() => undefined);
  };

  React.useEffect(
    () =>
      subscribe(async (e: ChatEvent) => {
        const c = currentRef.current;
        switch (e.type) {
          case "room.state": {
            const before = qc.getQueryData<RoomInfo[]>(ROOMS_KEY) ?? [];
            const had = before.some((r) => r.conversationId === e.conversationId);
            qc.setQueryData<RoomInfo[]>(ROOMS_KEY, [...before.filter((r) => r.conversationId !== e.conversationId), ...(e.room ? [e.room] : [])]);
            // Alguien inició una llamada en uno de mis grupos: aviso con "Unirme"
            if (!had && e.room && !e.room.participants.includes(userId) && c?.conversationId !== e.conversationId) {
              const conv = qc.getQueryData<{ id: string; title: string | null; muted: boolean }[]>(["chat", "conversations"])?.find((x) => x.id === e.conversationId);
              if (conv?.muted) break;
              const starter = contactsById.get(e.room.participants[0] ?? "")?.name ?? "Alguien";
              const stop = startRinging("incoming");
              window.setTimeout(stop, 2500);
              const media = e.room.media;
              toast(`${starter} inició una ${media === "video" ? "videollamada" : "llamada"} grupal`, {
                description: conv?.title ?? "Grupo",
                duration: 15_000,
                action: { label: "Unirme", onClick: () => join(e.conversationId, media) },
              });
            }
            break;
          }
          case "room.joined": {
            if (c?.conversationId !== e.conversationId) break;
            // Quien entra ofrece la conexión a cada persona que ya estaba
            for (const peerId of e.peers) {
              const p = createPeer(e.conversationId, peerId);
              const offer = await p.pc.createOffer();
              await p.pc.setLocalDescription(offer);
              send({ type: "room.signal", conversationId: e.conversationId, to: peerId, data: { sdp: offer } });
            }
            break;
          }
          case "room.peer":
            if (c?.conversationId === e.conversationId && !e.joined) closePeer(e.userId);
            break;
          case "room.signal": {
            if (c?.conversationId !== e.conversationId) break;
            const p = peersRef.current[e.from] ?? createPeer(e.conversationId, e.from);
            if (e.data.sdp) {
              await p.pc.setRemoteDescription(e.data.sdp);
              await flushIce(p);
              if (e.data.sdp.type === "offer") {
                const answer = await p.pc.createAnswer();
                await p.pc.setLocalDescription(answer);
                send({ type: "room.signal", conversationId: e.conversationId, to: e.from, data: { sdp: answer } });
              }
            } else if (e.data.candidate) {
              if (p.pc.remoteDescription) await p.pc.addIceCandidate(e.data.candidate).catch(() => undefined);
              else p.pendingIce.push(e.data.candidate);
            }
            break;
          }
          case "room.kicked":
            if (c?.conversationId === e.conversationId) {
              toast(e.reason);
              cleanup();
            }
            break;
          case "room.error":
            toast.error(e.message);
            if (c && !Object.keys(peersRef.current).length) cleanup();
            break;
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subscribe, send, qc, userId, contactsById, join, cleanup],
  );

  // Al cerrar la pestaña se sale de la sala; al reconectar, se piden de nuevo las salas
  React.useEffect(() => {
    const onUnload = () => {
      const c = currentRef.current;
      if (c) send({ type: "room.leave", conversationId: c.conversationId });
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [send]);
  React.useEffect(() => {
    if (connected) qc.invalidateQueries({ queryKey: ROOMS_KEY });
    else if (currentRef.current) {
      toast.error("Se perdió la conexión: saliste de la llamada grupal");
      cleanup();
    }
  }, [connected, qc, cleanup]);

  const toggleMute = () => {
    localRef.current?.getAudioTracks().forEach((t) => (t.enabled = muted));
    setMuted(!muted);
  };
  const toggleCamera = () => {
    localRef.current?.getVideoTracks().forEach((t) => (t.enabled = cameraOff));
    setCameraOff(!cameraOff);
  };

  const conv = current ? conversations?.find((x) => x.id === current.conversationId) : undefined;
  const value = React.useMemo(() => ({ rooms, current, join, leave }), [rooms, current, join, leave]);

  return (
    <GroupCallContext.Provider value={value}>
      {children}
      {current && (
        <GroupCallScreen
          title={conversationName(conv, userId) || "Llamada grupal"}
          current={current}
          startedAt={rooms[current.conversationId]?.startedAt}
          peers={peers}
          localStream={localStream}
          selfName={user?.name ?? "Tú"}
          selfAvatar={me?.profile.avatarUrl ?? null}
          muted={muted}
          cameraOff={cameraOff}
          minimized={minimized}
          onMinimize={() => setMinimized(!minimized)}
          onMute={toggleMute}
          onCamera={toggleCamera}
          onLeave={leave}
        />
      )}
    </GroupCallContext.Provider>
  );
}

function GroupCallScreen(props: {
  title: string;
  current: Current;
  startedAt?: string;
  peers: Record<string, Peer>;
  localStream: MediaStream | null;
  selfName: string;
  selfAvatar: string | null;
  muted: boolean;
  cameraOff: boolean;
  minimized: boolean;
  onMinimize: () => void;
  onMute: () => void;
  onCamera: () => void;
  onLeave: () => void;
}) {
  const { contactsById } = useChat();
  const { current, peers, minimized } = props;
  const video = current.media === "video";
  const entries = Object.entries(peers);
  const count = entries.length + 1;
  const since = props.startedAt ? new Date(props.startedAt).getTime() : current.joinedAt;

  const controls = (
    <div className="flex justify-center gap-3">
      <RoundButton onClick={props.onMute} label={props.muted ? "Activar micrófono" : "Silenciar micrófono"} active={props.muted}>
        {props.muted ? <MicOff /> : <Mic />}
      </RoundButton>
      {video && (
        <RoundButton onClick={props.onCamera} label={props.cameraOff ? "Encender cámara" : "Apagar cámara"} active={props.cameraOff}>
          {props.cameraOff ? <VideoOff /> : <Video />}
        </RoundButton>
      )}
      <RoundButton onClick={props.onLeave} label="Salir de la llamada" danger>
        <PhoneOff />
      </RoundButton>
    </div>
  );

  // El audio de cada persona suena siempre, aunque la pantalla esté minimizada
  const audio = entries.map(([id, p]) => <RemoteAudio key={id} stream={p.stream} />);

  if (!video || minimized) {
    return (
      <div role="region" aria-label="Llamada grupal" className="fixed right-4 bottom-24 z-[60] w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-neutral-950 p-4 text-white shadow-2xl ring-1 ring-white/10">
        {audio}
        <div className="flex items-center gap-2">
          <Users className="size-4 text-white/60" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{props.title}</p>
            <p className="text-xs text-white/60 tabular-nums">
              {count} {count === 1 ? "persona" : "personas"} · <Timer since={since} />
            </p>
          </div>
          {video && (
            <button type="button" onClick={props.onMinimize} aria-label="Ver en grande" className="grid size-8 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white">
              <Maximize2 className="size-4" />
            </button>
          )}
        </div>
        <div className="my-4 flex flex-wrap justify-center gap-3">
          <Participant name={props.selfName} avatarUrl={props.selfAvatar} muted={props.muted} you />
          {entries.map(([id, p]) => {
            const ct = contactsById.get(id);
            return <Participant key={id} name={ct?.name ?? "Persona"} avatarUrl={ct?.presence.avatarUrl ?? null} connecting={p.state !== "connected"} />;
          })}
        </div>
        {count === 1 && <p className="mb-3 text-center text-xs text-white/60">Esperando a que alguien más se una…</p>}
        {controls}
      </div>
    );
  }

  const cols = count <= 1 ? "grid-cols-1" : count <= 4 ? "grid-cols-2" : "grid-cols-3";
  return (
    <div role="region" aria-label="Videollamada grupal" className="fixed inset-0 z-[60] flex flex-col bg-neutral-950 text-white sm:inset-6 sm:rounded-2xl sm:shadow-2xl">
      {audio}
      <div className="flex items-center gap-3 px-5 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{props.title}</p>
          <p className="text-xs text-white/60 tabular-nums">
            {count} {count === 1 ? "persona" : "personas"} · <Timer since={since} />
          </p>
        </div>
        <button type="button" onClick={props.onMinimize} aria-label="Minimizar" className="grid size-9 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white">
          <Minimize2 className="size-4" />
        </button>
      </div>
      <div className={cn("grid min-h-0 flex-1 auto-rows-fr gap-2 px-3", cols)}>
        <Tile name={`${props.selfName} (tú)`} avatarUrl={props.selfAvatar} stream={props.cameraOff ? null : props.localStream} mirror muted={props.muted} />
        {entries.map(([id, p]) => {
          const ct = contactsById.get(id);
          return <Tile key={id} name={ct?.name ?? "Persona"} avatarUrl={ct?.presence.avatarUrl ?? null} stream={p.stream} connecting={p.state !== "connected"} />;
        })}
      </div>
      <div className="p-5">{controls}</div>
    </div>
  );
}

function Participant({ name, avatarUrl, muted, you, connecting }: { name: string; avatarUrl: string | null; muted?: boolean; you?: boolean; connecting?: boolean }) {
  return (
    <div className={cn("grid w-16 justify-items-center gap-1 text-center", connecting && "opacity-50")}>
      <span className="relative">
        <PresenceAvatar name={name} avatarUrl={avatarUrl} size="lg" />
        {muted && (
          <span className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full bg-brand">
            <MicOff className="size-3" />
          </span>
        )}
      </span>
      <span className="w-full truncate text-[11px] text-white/80">{you ? "Tú" : name.split(" ")[0]}</span>
    </div>
  );
}

function Tile({ name, avatarUrl, stream, mirror, muted, connecting }: { name: string; avatarUrl: string | null; stream: MediaStream | null; mirror?: boolean; muted?: boolean; connecting?: boolean }) {
  const hasVideo = !!stream?.getVideoTracks().some((t) => t.readyState === "live");
  return (
    <div className="relative grid min-h-0 place-items-center overflow-hidden rounded-xl bg-neutral-900 ring-1 ring-white/10">
      {hasVideo ? <MediaView stream={stream} muted mirror={mirror} className="absolute inset-0 size-full object-cover" /> : <PresenceAvatar name={name} avatarUrl={avatarUrl} size="xl" />}
      <span className="absolute bottom-2 left-2 inline-flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-md bg-black/60 px-2 py-0.5 text-xs">
        {muted && <MicOff className="size-3 text-brand" />}
        <span className="truncate">{connecting ? `${name} · conectando…` : name}</span>
      </span>
    </div>
  );
}

/** Aviso dentro del chat: hay una llamada grupal en curso, con botón para unirse */
export function RoomBanner({ conversationId }: { conversationId: string }) {
  const { rooms, current, join } = useGroupCall();
  const { contactsById, userId } = useChat();
  const room = rooms[conversationId];
  if (!room || current?.conversationId === conversationId) return null;
  const names = room.participants.map((id) => (id === userId ? "Tú" : (contactsById.get(id)?.name.split(" ")[0] ?? "Alguien")));
  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-success/10 px-3 py-2 text-13">
      <span className="relative flex size-2.5">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
        <span className="relative inline-flex size-2.5 rounded-full bg-success" />
      </span>
      <span className="min-w-0 flex-1 truncate">
        {room.media === "video" ? "Videollamada" : "Llamada"} en curso · {names.join(", ")}
      </span>
      <button type="button" onClick={() => join(conversationId, room.media)} className="rounded-full bg-success px-3 py-1 text-xs font-semibold text-white hover:bg-success/90">
        Unirme
      </button>
    </div>
  );
}
