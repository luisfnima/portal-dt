import * as React from "react";
import { toast } from "sonner";
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { useChat } from "./chat-provider";
import { PresenceAvatar, formatDuration } from "./presence-avatar";
import { startRinging } from "./sounds";
import type { CallInfo, ChatEvent } from "./types";

/**
 * Llamadas de voz y video de uno a uno con WebRTC: el audio y el video van directo entre los dos navegadores.
 * El servidor solo hace sonar al otro lado y pasa los datos para conectarse (oferta, respuesta y rutas de red).
 */

type Phase = "outgoing" | "incoming" | "connecting" | "active";
type CallState = { phase: Phase; info: CallInfo | null; media: "audio" | "video"; peerId: string; peerName: string; startedAt?: number };

type CallContextValue = { startCall: (conversationId: string, media: "audio" | "video", peer: { id: string; name: string }) => void; busy: boolean };
const CallContext = React.createContext<CallContextValue>({ startCall: () => undefined, busy: false });
export const useCalls = () => React.useContext(CallContext);

export const mediaError = (err: unknown) => {
  const name = (err as DOMException)?.name;
  if (name === "NotAllowedError") return "El navegador no dio permiso para usar el micrófono o la cámara";
  if (name === "NotFoundError") return "No se encontró micrófono o cámara en este equipo";
  if (!window.isSecureContext) return "Las llamadas necesitan que el portal se abra con HTTPS";
  return "No se pudo acceder al micrófono o la cámara";
};

export const hasTurn = (servers?: RTCIceServer[]) => !!servers?.some((s) => [s.urls].flat().some((u) => /^turns?:/i.test(u)));

/** Avisa al servidor cómo quedó la conexión (directa o por TURN) para saber si hace falta TURN y cuánto se usa */
export async function reportRtc(
  pc: RTCPeerConnection,
  send: (e: Record<string, unknown>) => void,
  info: { scope: "call" | "room"; media: "audio" | "video"; state: "connected" | "failed"; hadTurn: boolean },
) {
  let path = "unknown";
  let protocol = "";
  try {
    if (info.state === "connected") {
      const stats = await pc.getStats();
      const byId = new Map<string, Record<string, unknown>>();
      stats.forEach((s) => byId.set(s.id, s));
      const transport = [...byId.values()].find((s) => s.type === "transport" && s.selectedCandidatePairId);
      const pair = (transport && byId.get(transport.selectedCandidatePairId as string)) ?? [...byId.values()].find((s) => s.type === "candidate-pair" && s.state === "succeeded" && s.nominated);
      const local = pair && byId.get(pair.localCandidateId as string);
      if (local) {
        path = String(local.candidateType ?? "unknown");
        protocol = String(local.protocol ?? "");
      }
    }
  } catch {
    /* el diagnóstico nunca debe afectar la llamada */
  }
  send({ type: "rtc.stats", ...info, path, protocol });
}

export function CallProvider({ children }: { children: React.ReactNode }) {
  const { send, subscribe, me, userId, contactsById } = useChat();
  const [call, setCall] = React.useState<CallState | null>(null);
  const [muted, setMuted] = React.useState(false);
  const [cameraOff, setCameraOff] = React.useState(false);
  const [remoteStream, setRemoteStream] = React.useState<MediaStream | null>(null);
  const [localStream, setLocalStream] = React.useState<MediaStream | null>(null);

  const callRef = React.useRef(call);
  callRef.current = call;
  const pcRef = React.useRef<RTCPeerConnection | null>(null);
  const localRef = React.useRef<MediaStream | null>(null);
  const pendingIce = React.useRef<RTCIceCandidateInit[]>([]);
  const stopRing = React.useRef<(() => void) | null>(null);

  const ring = (kind: "incoming" | "outgoing" | null) => {
    stopRing.current?.();
    stopRing.current = kind ? startRinging(kind) : null;
  };

  const cleanup = React.useCallback(() => {
    ring(null);
    pcRef.current?.close();
    pcRef.current = null;
    localRef.current?.getTracks().forEach((t) => t.stop());
    localRef.current = null;
    pendingIce.current = [];
    setLocalStream(null);
    setRemoteStream(null);
    setMuted(false);
    setCameraOff(false);
    setCall(null);
  }, []);

  const getMedia = async (media: "audio" | "video") => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: media === "video" ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false });
    localRef.current = stream;
    setLocalStream(stream);
    return stream;
  };

  const createPeer = (callId: string, stream: MediaStream) => {
    const pc = new RTCPeerConnection({ iceServers: me?.iceServers ?? [{ urls: "stun:stun.l.google.com:19302" }] });
    pcRef.current = pc;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.onicecandidate = (e) => e.candidate && send({ type: "call.signal", callId, data: { candidate: e.candidate.toJSON() } });
    // Cada pista (audio, luego video) llega por separado: se crea un stream nuevo para que la pantalla se actualice
    pc.ontrack = (e) => setRemoteStream((prev) => new MediaStream([...(prev?.getTracks() ?? []).filter((t) => t.id !== e.track.id), e.track]));
    pc.onconnectionstatechange = () => {
      const hadTurn = hasTurn(me?.iceServers);
      const media = callRef.current?.media ?? "audio";
      if (pc.connectionState === "connected") {
        setCall((c) => (c ? { ...c, phase: "active", startedAt: c.startedAt ?? Date.now() } : c));
        reportRtc(pc, send, { scope: "call", media, state: "connected", hadTurn });
      }
      if (pc.connectionState === "failed") {
        reportRtc(pc, send, { scope: "call", media, state: "failed", hadTurn });
        toast.error("No se pudo conectar la llamada (la red no lo permite)");
        send({ type: "call.hangup", callId });
        cleanup();
      }
    };
    return pc;
  };

  const flushIce = async (pc: RTCPeerConnection) => {
    for (const c of pendingIce.current.splice(0)) await pc.addIceCandidate(c).catch(() => undefined);
  };

  const startCall = React.useCallback<CallContextValue["startCall"]>(
    async (conversationId, media, peer) => {
      if (callRef.current) return toast.error("Ya estás en una llamada");
      if (!navigator.mediaDevices?.getUserMedia) return toast.error(mediaError(null));
      try {
        // Se pide el permiso antes de llamar, para no hacer sonar al otro lado si no hay micrófono
        await getMedia(media);
      } catch (err) {
        return toast.error(mediaError(err));
      }
      setCall({ phase: "outgoing", info: null, media, peerId: peer.id, peerName: peer.name });
      ring("outgoing");
      send({ type: "call.start", conversationId, media });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [send],
  );

  const accept = async () => {
    const c = callRef.current;
    if (!c?.info) return;
    ring(null);
    try {
      await getMedia(c.media);
    } catch (err) {
      toast.error(mediaError(err));
      send({ type: "call.decline", callId: c.info.callId });
      return cleanup();
    }
    createPeer(c.info.callId, localRef.current!);
    setCall({ ...c, phase: "connecting" });
    send({ type: "call.accept", callId: c.info.callId });
  };

  const hangup = () => {
    const c = callRef.current;
    if (c?.info) send({ type: c.phase === "incoming" ? "call.decline" : "call.hangup", callId: c.info.callId });
    cleanup();
  };

  React.useEffect(
    () =>
      subscribe(async (e: ChatEvent) => {
        const c = callRef.current;
        switch (e.type) {
          case "call.ringing":
            if (c?.phase === "outgoing") setCall({ ...c, info: e.call });
            break;
          case "call.incoming": {
            if (c) {
              send({ type: "call.decline", callId: e.call.callId });
              break;
            }
            const peer = contactsById.get(e.call.callerId);
            setCall({ phase: "incoming", info: e.call, media: e.call.media, peerId: e.call.callerId, peerName: peer?.name ?? e.call.callerName });
            ring("incoming");
            if (document.visibilityState === "hidden" && "Notification" in window && Notification.permission === "granted") {
              new Notification(e.call.media === "video" ? "Videollamada entrante" : "Llamada entrante", { body: e.call.callerName, tag: e.call.callId });
            }
            break;
          }
          case "call.accepted": {
            if (!c?.info || c.info.callId !== e.callId || !localRef.current) break;
            ring(null);
            setCall({ ...c, phase: "connecting" });
            const pc = createPeer(e.callId, localRef.current);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            send({ type: "call.signal", callId: e.callId, data: { sdp: offer } });
            break;
          }
          case "call.signal": {
            const pc = pcRef.current;
            if (!pc || c?.info?.callId !== e.callId) break;
            if (e.data.sdp) {
              await pc.setRemoteDescription(e.data.sdp);
              await flushIce(pc);
              if (e.data.sdp.type === "offer") {
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                send({ type: "call.signal", callId: e.callId, data: { sdp: answer } });
              }
            } else if (e.data.candidate) {
              if (pc.remoteDescription) await pc.addIceCandidate(e.data.candidate).catch(() => undefined);
              else pendingIce.current.push(e.data.candidate);
            }
            break;
          }
          case "call.taken":
            if (c?.info?.callId === e.callId) cleanup();
            break;
          case "call.ended":
            if (c && (!c.info || c.info.callId === e.callId)) {
              if (c.phase !== "active" || e.reason !== "Llamada finalizada") toast(e.reason);
              cleanup();
            }
            break;
          case "call.error":
            toast.error(e.message);
            if (c && !c.info) cleanup();
            break;
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subscribe, send, contactsById, cleanup],
  );

  // Si se cierra la pestaña en plena llamada, se cuelga
  React.useEffect(() => {
    const onUnload = () => {
      const c = callRef.current;
      if (c?.info) send({ type: "call.hangup", callId: c.info.callId });
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [send]);

  const toggleMute = () => {
    localRef.current?.getAudioTracks().forEach((t) => (t.enabled = muted));
    setMuted(!muted);
  };
  const toggleCamera = () => {
    localRef.current?.getVideoTracks().forEach((t) => (t.enabled = cameraOff));
    setCameraOff(!cameraOff);
  };

  const peer = call ? contactsById.get(call.peerId) : undefined;

  return (
    <CallContext.Provider value={{ startCall, busy: !!call }}>
      {children}
      {call && (
        <CallScreen
          call={call}
          avatarUrl={peer?.presence.avatarUrl ?? null}
          localStream={localStream}
          remoteStream={remoteStream}
          muted={muted}
          cameraOff={cameraOff}
          onAccept={accept}
          onHangup={hangup}
          onMute={toggleMute}
          onCamera={toggleCamera}
          selfId={userId}
        />
      )}
    </CallContext.Provider>
  );
}

export function RemoteAudio({ stream }: { stream: MediaStream | null }) {
  const ref = React.useRef<HTMLAudioElement>(null);
  React.useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream;
  }, [stream]);
  return <audio ref={ref} autoPlay className="hidden" />;
}

export function MediaView({ stream, muted, className, mirror }: { stream: MediaStream | null; muted?: boolean; className?: string; mirror?: boolean }) {
  const ref = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted={muted} className={cn(className, mirror && "-scale-x-100")} />;
}

export function Timer({ since }: { since?: number }) {
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  return <>{since ? formatDuration((Date.now() - since) / 1000) : "Conectando…"}</>;
}

export function RoundButton({ onClick, label, danger, success, active, children }: { onClick: () => void; label: string; danger?: boolean; success?: boolean; active?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "grid size-12 place-items-center rounded-full transition-colors [&_svg]:size-5",
        danger ? "bg-brand text-white hover:bg-brand/90" : success ? "bg-success text-white hover:bg-success/90" : active ? "bg-white text-neutral-900" : "bg-white/15 text-white hover:bg-white/25",
      )}
    >
      {children}
    </button>
  );
}

function CallScreen({
  call,
  avatarUrl,
  localStream,
  remoteStream,
  muted,
  cameraOff,
  onAccept,
  onHangup,
  onMute,
  onCamera,
}: {
  call: CallState;
  avatarUrl: string | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  onAccept: () => void;
  onHangup: () => void;
  onMute: () => void;
  onCamera: () => void;
  selfId: string;
}) {
  const video = call.media === "video";
  const hasRemoteVideo = !!remoteStream?.getVideoTracks().length;
  const label =
    call.phase === "incoming"
      ? video
        ? "Videollamada entrante"
        : "Llamada entrante"
      : call.phase === "outgoing"
        ? "Llamando…"
        : null;

  // Entrante: tarjeta arriba al centro (los avisos emergentes van a la derecha)
  if (call.phase === "incoming") {
    return (
      <div role="alertdialog" aria-label={label!} className="fixed top-20 left-1/2 z-[60] w-80 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl bg-neutral-950 p-4 text-white shadow-2xl ring-1 ring-white/10">
        <div className="flex items-center gap-3">
          <span className="relative">
            <span className="absolute inset-0 animate-ping rounded-full bg-brand/40" />
            <PresenceAvatar name={call.peerName} avatarUrl={avatarUrl} size="lg" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{call.peerName}</p>
            <p className="text-13 text-white/70">{label}</p>
          </div>
        </div>
        <div className="mt-4 flex justify-center gap-6">
          <RoundButton onClick={onHangup} label="Rechazar" danger>
            <PhoneOff />
          </RoundButton>
          <RoundButton onClick={onAccept} label="Contestar" success>
            {video ? <Video /> : <Phone />}
          </RoundButton>
        </div>
      </div>
    );
  }

  return (
    <div className={cn("fixed z-[60] overflow-hidden bg-neutral-950 text-white shadow-2xl", video ? "inset-0 sm:inset-6 sm:rounded-2xl" : "right-4 bottom-24 w-80 max-w-[calc(100vw-2rem)] rounded-2xl ring-1 ring-white/10")}>
      {/* El audio de la otra persona siempre suena, aunque no haya video */}
      <RemoteAudio stream={remoteStream} />
      {video && (
        <>
          {hasRemoteVideo ? <MediaView stream={remoteStream} muted className="absolute inset-0 size-full object-cover" /> : null}
          <MediaView stream={localStream} muted mirror className={cn("absolute right-4 bottom-28 z-10 aspect-video w-36 rounded-lg object-cover shadow-lg ring-1 ring-white/20 sm:w-56", cameraOff && "invisible")} />
        </>
      )}
      <div className={cn("relative flex flex-col items-center gap-3 p-6", video && !hasRemoteVideo && "h-full justify-center", video && hasRemoteVideo && "bg-gradient-to-b from-black/60 to-transparent")}>
        {(!video || !hasRemoteVideo) && <PresenceAvatar name={call.peerName} avatarUrl={avatarUrl} size="xl" />}
        <p className="text-lg font-semibold">{call.peerName}</p>
        <p className="text-13 text-white/70 tabular-nums">{label ?? <Timer since={call.startedAt} />}</p>
      </div>
      <div className={cn("flex justify-center gap-4 p-5", video && "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent")}>
        <RoundButton onClick={onMute} label={muted ? "Activar micrófono" : "Silenciar micrófono"} active={muted}>
          {muted ? <MicOff /> : <Mic />}
        </RoundButton>
        {video && (
          <RoundButton onClick={onCamera} label={cameraOff ? "Encender cámara" : "Apagar cámara"} active={cameraOff}>
            {cameraOff ? <VideoOff /> : <Video />}
          </RoundButton>
        )}
        <RoundButton onClick={onHangup} label="Colgar" danger>
          <PhoneOff />
        </RoundButton>
      </div>
    </div>
  );
}
