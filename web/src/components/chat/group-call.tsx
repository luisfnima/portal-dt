import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { createPortal } from "react-dom";
import { Maximize2, Mic, MicOff, Minimize2, MonitorUp, MonitorX, PhoneOff, Video, VideoOff } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/auth";
import { cn } from "@/lib/utils";
import { conversationName, useChat, useConversations } from "./chat-provider";
import { MediaView, RemoteAudio, Timer, hasTurn, mediaError, reportRtc, useCalls } from "./calls";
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
  /** La sección Chat ofrece un panel lateral donde se muestra la llamada (en vez de la ventana flotante) */
  setDock: (el: HTMLElement | null) => void;
};
const GroupCallContext = React.createContext<GroupCallContextValue>({ rooms: {}, current: null, join: () => undefined, leave: () => undefined, setDock: () => undefined });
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
  const [sharing, setSharing] = React.useState(false);
  const camTrackRef = React.useRef<MediaStreamTrack | null>(null);
  const screenTrackRef = React.useRef<MediaStreamTrack | null>(null);
  const [dockEl, setDock] = React.useState<HTMLElement | null>(null);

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
    camTrackRef.current?.stop();
    screenTrackRef.current?.stop();
    camTrackRef.current = null;
    screenTrackRef.current = null;
    setSharing(false);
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
      const before = p.state;
      p.state = pc.connectionState;
      commit();
      if ((pc.connectionState === "connected" || pc.connectionState === "failed") && before !== pc.connectionState) {
        reportRtc(pc, send, { scope: "room", media: currentRef.current?.media ?? "audio", state: pc.connectionState, hadTurn: hasTurn(me?.iceServers) });
      }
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
        camTrackRef.current = stream.getVideoTracks()[0] ?? null;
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

  /** Cambia la imagen que se envía (cámara o pantalla) en todas las conexiones, sin renegociar */
  const sendVideo = (track: MediaStreamTrack | null) => {
    const audio = localRef.current?.getAudioTracks() ?? [];
    const stream = new MediaStream([...audio, ...(track ? [track] : [])]);
    localRef.current = stream;
    setLocalStream(stream);
    for (const p of Object.values(peersRef.current)) {
      const sender = p.pc.getSenders().find((s) => s.track?.kind === "video" || (s.track === null && !s.dtmf));
      void sender?.replaceTrack(track);
    }
  };
  const stopShare = () => {
    screenTrackRef.current?.stop();
    screenTrackRef.current = null;
    setSharing(false);
    sendVideo(camTrackRef.current);
  };
  const toggleShare = async () => {
    if (sharing) return stopShare();
    if (!navigator.mediaDevices?.getDisplayMedia) return toast.error("Este navegador no permite compartir pantalla");
    try {
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } }, audio: false });
      const track = screen.getVideoTracks()[0]!;
      screenTrackRef.current = track;
      // Si la persona deja de compartir desde el aviso del navegador, vuelve la cámara
      track.onended = () => screenTrackRef.current === track && stopShare();
      setSharing(true);
      sendVideo(track);
    } catch {
      /* canceló la elección de pantalla */
    }
  };

  const conv = current ? conversations?.find((x) => x.id === current.conversationId) : undefined;
  const value = React.useMemo(() => ({ rooms, current, join, leave, setDock }), [rooms, current, join, leave]);
  const docked = !!dockEl && !!current && dockEl.dataset.conversation === current.conversationId;

  return (
    <GroupCallContext.Provider value={value}>
      {children}
      {current &&
        (() => {
          const screen = (
        <GroupCallScreen
          docked={docked}
          sharing={sharing}
          onShare={() => void toggleShare()}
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
          );
          return docked ? createPortal(screen, dockEl!) : screen;
        })()}
    </GroupCallContext.Provider>
  );
}

/** Habla ahora: nivel de voz de una pista de audio (se mide unas 5 veces por segundo) */
function useSpeaking(stream: MediaStream | null, off?: boolean) {
  const [speaking, setSpeaking] = React.useState(false);
  const track = stream?.getAudioTracks()[0];
  React.useEffect(() => {
    if (!track || off || typeof AudioContext === "undefined") return setSpeaking(false);
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    let last = false;
    let quietSince = 0;
    const id = window.setInterval(() => {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += ((v - 128) / 128) ** 2;
      const loud = Math.sqrt(sum / buf.length) > 0.035;
      // Se mantiene encendido un momento tras dejar de hablar, para que no parpadee
      if (loud) quietSince = 0;
      else if (!quietSince) quietSince = Date.now();
      const now = loud || (quietSince > 0 && Date.now() - quietSince < 600);
      if (now !== last) setSpeaking((last = now));
    }, 180);
    return () => {
      window.clearInterval(id);
      void ctx.close();
    };
  }, [track, off]);
  return speaking;
}

function GroupCallScreen(props: {
  docked: boolean;
  sharing: boolean;
  onShare: () => void;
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
  const { current, peers, minimized, docked } = props;
  const video = current.media === "video";
  const entries = Object.entries(peers);
  const count = entries.length + 1;
  const since = props.startedAt ? new Date(props.startedAt).getTime() : current.joinedAt;
  const canShare = video && typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;

  const controls = (
    <div className="flex items-center justify-center gap-2">
      <div className="flex items-center gap-1 rounded-full bg-white/10 p-1">
        <CtrlButton onClick={props.onMute} label={props.muted ? "Activar micrófono" : "Silenciar micrófono"} on={props.muted} danger={props.muted}>
          {props.muted ? <MicOff /> : <Mic />}
        </CtrlButton>
        {video && (
          <CtrlButton onClick={props.onCamera} label={props.cameraOff ? "Encender cámara" : "Apagar cámara"} on={props.cameraOff} disabled={props.sharing}>
            {props.cameraOff ? <VideoOff /> : <Video />}
          </CtrlButton>
        )}
        {canShare && (
          <CtrlButton onClick={props.onShare} label={props.sharing ? "Dejar de compartir" : "Compartir pantalla"} on={props.sharing}>
            {props.sharing ? <MonitorX /> : <MonitorUp />}
          </CtrlButton>
        )}
      </div>
      <button type="button" onClick={props.onLeave} className="flex h-10 items-center gap-2 rounded-full bg-brand px-4 text-13 font-semibold text-white hover:bg-brand/90" title="Salir de la llamada">
        <PhoneOff className="size-4" /> Salir
      </button>
    </div>
  );

  // El audio de cada persona suena siempre, aunque la pantalla esté minimizada
  const audio = entries.map(([id, p]) => <RemoteAudio key={id} stream={p.stream} />);
  const selfTile = (
    <Tile
      key="self"
      name={props.sharing ? "Tu pantalla" : `${props.selfName} (tú)`}
      avatarUrl={props.selfAvatar}
      stream={props.cameraOff && !props.sharing ? null : props.localStream}
      mirror={!props.sharing}
      muted={props.muted}
      self
      contain={props.sharing}
    />
  );
  const peerTiles = entries.map(([id, p]) => {
    const ct = contactsById.get(id);
    return <Tile key={id} name={ct?.name ?? "Persona"} avatarUrl={ct?.presence.avatarUrl ?? null} stream={p.stream} connecting={p.state !== "connected"} />;
  });
  const header = (
    <div className="flex items-center gap-2">
      <span className="relative flex size-2.5">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
        <span className="relative inline-flex size-2.5 rounded-full bg-success" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{docked ? `${video ? "Videollamada" : "Llamada"} en curso` : props.title}</p>
        <p className="text-xs text-white/60 tabular-nums">
          {count} {count === 1 ? "persona" : "personas"} · <Timer since={since} />
        </p>
      </div>
    </div>
  );

  // Panel lateral de la sección Chat
  if (docked && !minimized) {
    return (
      <div role="region" aria-label="Llamada grupal" className="flex h-full flex-col gap-3 bg-neutral-950 p-3 text-white">
        {audio}
        {header}
        {video ? (
          <div className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto">
            {[selfTile, ...peerTiles].map((t) => (
              <div key={t.key} className="aspect-video">
                {t}
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-1 flex-wrap content-start justify-center gap-3 py-4">
            <Participant name={props.selfName} avatarUrl={props.selfAvatar} muted={props.muted} you stream={props.localStream} />
            {entries.map(([id, p]) => {
              const ct = contactsById.get(id);
              return <Participant key={id} name={ct?.name ?? "Persona"} avatarUrl={ct?.presence.avatarUrl ?? null} connecting={p.state !== "connected"} stream={p.stream} />;
            })}
          </div>
        )}
        {count === 1 && <p className="text-center text-xs text-white/60">Esperando a que alguien más se una…</p>}
        {controls}
      </div>
    );
  }

  if (!video || minimized) {
    return (
      <div role="region" aria-label="Llamada grupal" className="fixed right-4 bottom-24 z-[60] w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-neutral-950 p-4 text-white shadow-2xl ring-1 ring-white/10">
        {audio}
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">{header}</div>
          {video && (
            <button type="button" onClick={props.onMinimize} aria-label="Ver en grande" className="grid size-8 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white">
              <Maximize2 className="size-4" />
            </button>
          )}
        </div>
        <div className="my-4 flex flex-wrap justify-center gap-3">
          <Participant name={props.selfName} avatarUrl={props.selfAvatar} muted={props.muted} you stream={props.localStream} />
          {entries.map(([id, p]) => {
            const ct = contactsById.get(id);
            return <Participant key={id} name={ct?.name ?? "Persona"} avatarUrl={ct?.presence.avatarUrl ?? null} connecting={p.state !== "connected"} stream={p.stream} />;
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
        <div className="min-w-0 flex-1">{header}</div>
        <button type="button" onClick={props.onMinimize} aria-label="Minimizar" className="grid size-9 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white">
          <Minimize2 className="size-4" />
        </button>
      </div>
      <div className={cn("grid min-h-0 flex-1 auto-rows-fr gap-2 px-3", cols)}>
        {selfTile}
        {peerTiles}
      </div>
      <div className="p-5">{controls}</div>
    </div>
  );
}

function CtrlButton({ onClick, label, on, danger, disabled, children }: { onClick: () => void; label: string; on?: boolean; danger?: boolean; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={on}
      title={label}
      disabled={disabled}
      className={cn(
        "grid size-9 place-items-center rounded-full transition-colors disabled:opacity-40 [&_svg]:size-[18px]",
        on ? (danger ? "bg-brand text-white" : "bg-white text-neutral-900") : "text-white hover:bg-white/15",
      )}
    >
      {children}
    </button>
  );
}

function Participant({ name, avatarUrl, muted, you, connecting, stream }: { name: string; avatarUrl: string | null; muted?: boolean; you?: boolean; connecting?: boolean; stream?: MediaStream | null }) {
  const speaking = useSpeaking(stream ?? null, muted);
  return (
    <div className={cn("grid w-16 justify-items-center gap-1 text-center", connecting && "opacity-50")}>
      <span className={cn("relative rounded-full ring-2 ring-offset-2 ring-offset-neutral-950 transition-shadow", speaking ? "ring-brand" : "ring-transparent")}>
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

function Tile({
  name,
  avatarUrl,
  stream,
  mirror,
  muted,
  connecting,
  self,
  contain,
}: {
  name: string;
  avatarUrl: string | null;
  stream: MediaStream | null;
  mirror?: boolean;
  muted?: boolean;
  connecting?: boolean;
  self?: boolean;
  contain?: boolean;
}) {
  const hasVideo = !!stream?.getVideoTracks().some((t) => t.readyState === "live");
  const speaking = useSpeaking(stream, muted);
  return (
    <div className={cn("relative grid size-full min-h-0 place-items-center overflow-hidden rounded-xl bg-neutral-900 ring-1 transition-shadow", speaking ? "ring-2 ring-brand" : "ring-white/10")}>
      {hasVideo ? (
        <MediaView stream={stream} muted mirror={mirror} className={cn("absolute inset-0 size-full", contain ? "object-contain" : "object-cover")} />
      ) : (
        <PresenceAvatar name={name} avatarUrl={avatarUrl} size="xl" />
      )}
      {speaking && !self && <span className="absolute top-2 left-2 rounded-md bg-brand px-1.5 py-0.5 text-[10px] font-semibold">Hablando</span>}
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
