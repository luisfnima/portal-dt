import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Crown, Download, FileText, Loader2, Pause, Phone, PhoneMissed, PhoneOff, Play, Video, Zap } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";
import { CHAT_KEYS, useChatFile } from "./chat-provider";
import { formatBytes, formatDuration } from "./presence-avatar";
import type { ChatMessage, ChatPoll, ChessGame } from "./types";

/** Texto con enlaces que se pueden abrir */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <span className="break-words whitespace-pre-wrap">
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
            {p}
          </a>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        ),
      )}
    </span>
  );
}

function ImageMessage({ m }: { m: ChatMessage }) {
  const { data: url, isLoading, isError } = useChatFile(m.file?.key);
  const [zoom, setZoom] = React.useState(false);
  if (isError) return <p className="text-xs opacity-70">No se pudo cargar la foto</p>;
  return (
    <>
      <button type="button" onClick={() => setZoom(true)} className="block overflow-hidden rounded-lg" disabled={!url}>
        {url ? <img src={url} alt={m.file?.name} className="max-h-60 w-auto max-w-full object-cover" /> : <span className="grid h-32 w-48 place-items-center">{isLoading && <Loader2 className="size-5 animate-spin" />}</span>}
      </button>
      <Dialog open={zoom} onOpenChange={setZoom}>
        <DialogContent className="max-w-3xl p-3">
          <DialogHeader title={m.file?.name ?? "Foto"} />
          {url && <img src={url} alt={m.file?.name} className="max-h-[75vh] w-full rounded-md object-contain" />}
          <Button variant="outline" size="sm" className="justify-self-end" onClick={() => m.file && api.download(`/chat/files/${m.file.key}`, m.file.name).catch((e) => toast.error(e.message))}>
            <Download /> Descargar
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

function MediaMessage({ m, mine }: { m: ChatMessage; mine: boolean }) {
  const { data: url, isError } = useChatFile(m.file?.key);
  if (isError) return <p className="text-xs opacity-70">No se pudo cargar el archivo</p>;
  if (!url) return <Loader2 className="size-4 animate-spin" />;
  if (m.kind === "VIDEO") return <video src={url} controls className="max-h-60 max-w-full rounded-lg" />;
  return <AudioPlayer src={url} mine={mine} knownDuration={(m.meta as { durationSec?: number }).durationSec} />;
}

/** Reproductor propio (el del navegador no sigue los colores del chat ni el modo oscuro) */
function AudioPlayer({ src, mine, knownDuration }: { src: string; mine: boolean; knownDuration?: number }) {
  const ref = React.useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const [time, setTime] = React.useState(0);
  // Las notas de voz grabadas en el navegador no traen duración en el archivo: se usa la que se guardó al enviarla
  const [duration, setDuration] = React.useState(knownDuration ?? 0);

  const toggle = () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) {
      // Solo un audio a la vez
      document.querySelectorAll("audio[data-chat-audio]").forEach((el) => el !== a && (el as HTMLAudioElement).pause());
      void a.play();
    } else a.pause();
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = ref.current;
    if (!a || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * duration;
  };

  const pct = duration ? Math.min(100, (time / duration) * 100) : 0;
  return (
    <div className="flex w-56 max-w-full items-center gap-2.5">
      <audio
        ref={ref}
        src={src}
        preload="metadata"
        data-chat-audio=""
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setTime(0);
        }}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0 && setDuration(e.currentTarget.duration)}
        className="hidden"
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pausar" : "Reproducir"}
        className={cn("grid size-9 shrink-0 place-items-center rounded-full transition-colors", mine ? "bg-white text-brand hover:bg-white/90" : "bg-brand text-white hover:bg-brand/90")}
      >
        {playing ? <Pause className="size-4 fill-current" /> : <Play className="ml-0.5 size-4 fill-current" />}
      </button>
      <div className="grid min-w-0 flex-1 gap-1">
        <div role="slider" aria-label="Avance" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(time)} onClick={seek} className="relative h-4 cursor-pointer">
          <span className={cn("absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full", mine ? "bg-white/30" : "bg-foreground/15")} />
          <span className={cn("absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full", mine ? "bg-white" : "bg-brand")} style={{ width: `${pct}%` }} />
          <span className={cn("absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full", mine ? "bg-white" : "bg-brand")} style={{ left: `${pct}%` }} />
        </div>
        <span className={cn("text-[11px] tabular-nums", mine ? "text-white/80" : "text-muted-foreground")}>
          {formatDuration(playing || time ? time : duration)}
        </span>
      </div>
    </div>
  );
}

function FileMessage({ m, mine }: { m: ChatMessage; mine: boolean }) {
  const [busy, setBusy] = React.useState(false);
  const file = m.file!;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        api
          .download(`/chat/files/${file.key}`, file.name)
          .catch((e) => toast.error(e.message))
          .finally(() => setBusy(false));
      }}
      className={cn("flex w-60 max-w-full items-center gap-3 rounded-lg p-2 text-left", mine ? "bg-white/15 hover:bg-white/25" : "bg-background/70 hover:bg-background")}
    >
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-md", mine ? "bg-white/20" : "bg-brand/10 text-brand")}>
        <FileText className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-13 font-medium">{file.name}</span>
        <span className="block text-[11px] opacity-70">{formatBytes(file.size)}</span>
      </span>
      {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4 opacity-70" />}
    </button>
  );
}

export function PollCard({ poll, viewerId, readOnly, mine, nameOf, creatorId }: { poll: ChatPoll; viewerId: string; readOnly?: boolean; mine: boolean; nameOf: (id: string) => string; creatorId: string | null }) {
  const voters = new Set(poll.options.flatMap((o) => o.voterIds));
  const myVotes = poll.options.filter((o) => o.voterIds.includes(viewerId)).map((o) => o.id);
  const max = Math.max(1, ...poll.options.map((o) => o.voterIds.length));
  const [busy, setBusy] = React.useState(false);
  const vote = (optionId: string) => {
    if (readOnly || poll.closed || busy) return;
    const next = poll.multiple ? (myVotes.includes(optionId) ? myVotes.filter((x) => x !== optionId) : [...myVotes, optionId]) : myVotes.includes(optionId) ? [] : [optionId];
    setBusy(true);
    api
      .post(`/chat/polls/${poll.id}/vote`, { optionIds: next })
      .catch((e) => toast.error(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="grid w-64 max-w-full gap-2">
      <p className="text-13 font-semibold">📊 {poll.question}</p>
      <p className="text-[11px] opacity-75">
        {poll.multiple ? "Puedes elegir varias" : "Elige una"} · {voters.size} {voters.size === 1 ? "voto" : "votos"}
        {poll.closed && " · Cerrada"}
      </p>
      <div className="grid gap-1.5">
        {poll.options.map((o) => {
          const chosen = myVotes.includes(o.id);
          const pct = voters.size ? Math.round((o.voterIds.length / voters.size) * 100) : 0;
          const leader = poll.closed && o.voterIds.length === max && o.voterIds.length > 0;
          return (
            <button
              key={o.id}
              type="button"
              disabled={readOnly || poll.closed || busy}
              onClick={() => vote(o.id)}
              title={o.voterIds.map(nameOf).join(", ") || "Sin votos"}
              className={cn(
                "relative overflow-hidden rounded-md border px-2.5 py-1.5 text-left text-13 transition-colors disabled:cursor-default",
                mine ? "border-white/30" : "border-border bg-background/60",
                chosen && (mine ? "border-white" : "border-brand"),
              )}
            >
              <span className={cn("absolute inset-y-0 left-0 transition-[width]", mine ? "bg-white/20" : "bg-brand/12")} style={{ width: `${pct}%` }} />
              <span className="relative flex items-center gap-2">
                {chosen ? <Check className="size-3.5 shrink-0" /> : <span className="size-3.5 shrink-0" />}
                <span className="flex-1 truncate">{o.label}</span>
                {leader && <Crown className="size-3.5" />}
                <span className="tabular-nums opacity-80">{o.voterIds.length}</span>
              </span>
            </button>
          );
        })}
      </div>
      {!readOnly && !poll.closed && creatorId === viewerId && (
        <Button
          size="sm"
          variant="ghost"
          className={cn("h-7 justify-self-start px-2 text-xs", mine && "text-white hover:bg-white/15")}
          onClick={() => api.post(`/chat/polls/${poll.id}/close`).catch((e) => toast.error(e.message))}
        >
          Cerrar encuesta
        </Button>
      )}
    </div>
  );
}

const CHESS_STATUS: Record<ChessGame["status"], string> = {
  INVITED: "Invitación pendiente",
  ACTIVE: "Partida en juego",
  CHECKMATE: "Jaque mate",
  STALEMATE: "Tablas por ahogado",
  DRAW: "Tablas",
  RESIGNED: "Terminó por rendición",
  DECLINED: "Invitación rechazada",
};

export function ChessCard({ gameId, viewerId, mine, onOpen }: { gameId: string; viewerId: string; mine: boolean; onOpen?: () => void }) {
  const { data: game } = useQuery({ queryKey: CHAT_KEYS.chess(gameId), queryFn: () => api.get<ChessGame>(`/chat/chess/${gameId}`) });
  const [busy, setBusy] = React.useState(false);
  if (!game) return <Loader2 className="size-4 animate-spin" />;
  const act = (path: string) => {
    setBusy(true);
    api
      .post(`/chat/chess/${game.id}/${path}`)
      .then(() => path === "accept" && onOpen?.())
      .catch((e) => toast.error(e.message))
      .finally(() => setBusy(false));
  };
  const invitee = game.invitedById !== viewerId && (game.white.id === viewerId || game.black.id === viewerId);
  const winner = game.winnerId ? (game.white.id === game.winnerId ? game.white.name : game.black.name) : null;
  return (
    <div className="grid w-60 max-w-full gap-2">
      <div className="flex items-center gap-2">
        <span className="text-2xl leading-none">♞</span>
        <div className="min-w-0">
          <p className="text-13 font-semibold">Partida de ajedrez</p>
          <p className="text-[11px] opacity-80">{CHESS_STATUS[game.status]}{winner ? ` · ganó ${winner}` : ""}</p>
        </div>
      </div>
      <p className="text-xs opacity-85">
        ♔ {game.white.name} <span className="opacity-60">vs</span> ♚ {game.black.name}
      </p>
      {onOpen && (
        <div className="flex flex-wrap gap-1.5">
          {game.status === "INVITED" && invitee && (
            <>
              <Button size="sm" className="h-7 px-2.5 text-xs" loading={busy} onClick={() => act("accept")}>
                Aceptar
              </Button>
              <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs text-foreground" disabled={busy} onClick={() => act("decline")}>
                Rechazar
              </Button>
            </>
          )}
          {game.status === "INVITED" && !invitee && (
            <Button size="sm" variant="ghost" className={cn("h-7 px-2 text-xs", mine && "text-white hover:bg-white/15")} disabled={busy} onClick={() => act("decline")}>
              Cancelar invitación
            </Button>
          )}
          {game.status !== "INVITED" && game.status !== "DECLINED" && (
            <Button size="sm" variant={mine ? "secondary" : "default"} className="h-7 px-2.5 text-xs" onClick={onOpen}>
              {game.status === "ACTIVE" ? "Abrir tablero" : "Ver partida"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function CallLine({ m, viewerId }: { m: ChatMessage; viewerId: string }) {
  const meta = m.meta as { media?: string; status?: string; durationSec?: number; group?: boolean; participants?: number };
  const video = meta.media === "video";
  if (meta.group) {
    const GroupIcon = video ? Video : Phone;
    const kind = video ? "videollamada grupal" : "llamada grupal";
    return (
      <span className="inline-flex items-center gap-2 text-13">
        <GroupIcon className="size-4" />
        {meta.status === "STARTED"
          ? `${m.senderId === viewerId ? "Iniciaste" : `${m.senderName ?? "Alguien"} inició`} una ${kind}`
          : `${kind.charAt(0).toUpperCase()}${kind.slice(1)} de ${m.senderName ?? "alguien"} · ${formatDuration(meta.durationSec ?? 0)} · ${meta.participants ?? 0} ${meta.participants === 1 ? "persona" : "personas"}`}
      </span>
    );
  }
  const outgoing = m.senderId === viewerId;
  const missed = meta.status === "MISSED" || meta.status === "BUSY";
  const declined = meta.status === "DECLINED";
  const Icon = missed ? PhoneMissed : declined ? PhoneOff : video ? Video : Phone;
  const what = video ? "Videollamada" : "Llamada de voz";
  // En la auditoría no hay "yo": se dice quién llamó
  if (!viewerId) {
    const result = missed ? "no contestada" : declined ? "rechazada" : formatDuration(meta.durationSec ?? 0);
    return (
      <span className="inline-flex items-center gap-2 text-13">
        <Icon className="size-4" /> {what} de {m.senderName ?? "alguien"} · {result}
      </span>
    );
  }
  const text = missed
    ? outgoing
      ? `${what} sin respuesta`
      : `${what} perdida`
    : declined
      ? `${what} rechazada`
      : `${what} · ${formatDuration(meta.durationSec ?? 0)}`;
  return (
    <span className={cn("inline-flex items-center gap-2 text-13", (missed || declined) && !outgoing && "text-brand")}>
      <Icon className="size-4" /> {text}
    </span>
  );
}

export function BuzzLine({ m, viewerId }: { m: ChatMessage; viewerId: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand">
      <Zap className="size-3.5 fill-current" />
      {m.senderId === viewerId ? "Enviaste un zumbido" : `${m.senderName ?? "Alguien"} ${viewerId ? "te envió" : "envió"} un zumbido`}
    </span>
  );
}

/** Contenido de la burbuja según el tipo de mensaje */
export function MessageBody({
  m,
  mine,
  viewerId,
  readOnly,
  nameOf,
  onOpenChess,
}: {
  m: ChatMessage;
  mine: boolean;
  viewerId: string;
  readOnly?: boolean;
  nameOf: (id: string) => string;
  onOpenChess?: (gameId: string) => void;
}) {
  switch (m.kind) {
    case "IMAGE":
      return (
        <div className="grid gap-1.5">
          <ImageMessage m={m} />
          {m.body && <RichText text={m.body} />}
        </div>
      );
    case "AUDIO":
    case "VIDEO":
      return (
        <div className="grid gap-1.5">
          {(m.meta as { voice?: boolean }).voice && <span className="text-[11px] opacity-75">🎤 Nota de voz</span>}
          <MediaMessage m={m} mine={mine} />
          {m.body && <RichText text={m.body} />}
        </div>
      );
    case "FILE":
      return (
        <div className="grid gap-1.5">
          <FileMessage m={m} mine={mine} />
          {m.body && <RichText text={m.body} />}
        </div>
      );
    case "POLL":
      return m.poll ? <PollCard poll={m.poll} viewerId={viewerId} readOnly={readOnly} mine={mine} nameOf={nameOf} creatorId={m.senderId} /> : null;
    case "CHESS": {
      const gameId = (m.meta as { gameId?: string }).gameId;
      return gameId ? <ChessCard gameId={gameId} viewerId={viewerId} mine={mine} onOpen={onOpenChess ? () => onOpenChess(gameId) : undefined} /> : null;
    }
    default:
      return <RichText text={m.body} />;
  }
}
