import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  BarChart3,
  Bell,
  BellOff,
  Loader2,
  Minus,
  MoreVertical,
  Paperclip,
  Phone,
  Reply,
  Send,
  Settings2,
  Smile,
  SmilePlus,
  Square,
  Trash2,
  Video,
  X,
  Mic,
  Zap,
} from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, useConfirm } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";
import { CHAT_KEYS, conversationName, messagePreview, useChat, useConversation } from "./chat-provider";
import { useCalls } from "./calls";
import { RoomBanner, useGroupCall } from "./group-call";
import { BuzzLine, CallLine, MessageBody } from "./message-content";
import { PresenceAvatar, clockTime, dayLabel, formatDuration } from "./presence-avatar";
import { GroupSettingsDialog, PollDialog } from "./dialogs";
import { playBuzz } from "./sounds";
import { REACTIONS, STATUS_META, type ChatMessage, type MessagePage } from "./types";

const EMOJIS = "😀 😂 🤣 😊 😍 😘 😎 🤩 🤔 😅 😴 😢 😭 😡 🙄 😱 🥳 🤗 🙏 👍 👎 👏 🙌 💪 👌 ✌️ 🤝 👋 ❤️ 💔 🔥 ⭐ ✨ 🎉 🎂 ☕ 🍕 🎵 📞 ✅ ❌ ⚠️ 💯 🚀 💡 📌".split(" ");

/** Mensajes que se dibujan como aviso centrado, no como burbuja */
const isNotice = (m: ChatMessage) => m.kind === "SYSTEM" || m.kind === "BUZZ" || m.kind === "CALL";

/** `variant="page"`: la conversación dentro de la sección Chat (sin minimizar ni cerrar, ocupa su columna) */
export function ChatWindow({ id, minimized, style, mobile, variant = "dock", headerExtra }: { id: string; minimized: boolean; style?: React.CSSProperties; mobile: boolean; variant?: "dock" | "page"; headerExtra?: React.ReactNode }) {
  const inPage = variant === "page";
  const { userId, closeWindow, toggleMinimize, markRead, contactsById, typing, buzzAt, openChess, send, me } = useChat();
  const { startCall, busy: inCall } = useCalls();
  const groupCall = useGroupCall();
  const inGroupCall = !!groupCall.current;
  const [replyTo, setReplyTo] = React.useState<ChatMessage | null>(null);
  const qc = useQueryClient();
  const confirm = useConfirm();
  const conv = useConversation(id);
  const isGroup = conv?.kind === "GROUP";
  const other = !isGroup ? conv?.members.find((m) => m.id !== userId) : undefined;
  const otherContact = other ? contactsById.get(other.id) : undefined;
  const name = conversationName(conv, userId);

  const { data: page, isLoading } = useQuery({
    queryKey: CHAT_KEYS.messages(id),
    queryFn: () => api.get<MessagePage>(`/chat/conversations/${id}/messages?limit=40`),
    staleTime: Infinity,
  });
  const messages = page?.messages ?? [];

  const [shaking, setShaking] = React.useState(false);
  const [pollOpen, setPollOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [dragOver, setDragOver] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const stickToBottom = React.useRef(true);

  // Zumbido recibido: la ventana se sacude
  const buzz = buzzAt[id];
  React.useEffect(() => {
    if (!buzz) return;
    setShaking(true);
    const t = window.setTimeout(() => setShaking(false), 800);
    return () => window.clearTimeout(t);
  }, [buzz]);

  // Con la ventana a la vista, lo que llega cuenta como leído
  React.useEffect(() => {
    if (!minimized && conv?.unread && document.visibilityState === "visible") markRead(id);
  }, [minimized, conv?.unread, id, markRead]);

  // Baja al último mensaje cuando llega algo nuevo (si ya se estaba abajo)
  const lastId = messages.at(-1)?.id;
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [lastId, minimized]);
  // Las fotos y tarjetas terminan de cargar después y empujan el contenido: si se estaba abajo, se sigue abajo
  React.useEffect(() => {
    const el = scrollRef.current;
    const content = el?.firstElementChild;
    if (!el || !content) return;
    const ro = new ResizeObserver(() => {
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, [isLoading, minimized, messages.length > 0]);

  const loadingOlder = React.useRef(false);
  const loadOlder = async () => {
    if (!page?.hasMore || loadingOlder.current || !messages[0]) return;
    loadingOlder.current = true;
    const el = scrollRef.current!;
    const prevHeight = el.scrollHeight;
    try {
      const older = await api.get<MessagePage>(`/chat/conversations/${id}/messages?limit=40&before=${messages[0].id}`);
      qc.setQueryData<MessagePage>(CHAT_KEYS.messages(id), (prev) => prev && { hasMore: older.hasMore, messages: [...older.messages.filter((m) => !prev.messages.some((p) => p.id === m.id)), ...prev.messages] });
      requestAnimationFrame(() => (el.scrollTop = el.scrollHeight - prevHeight));
    } finally {
      loadingOlder.current = false;
    }
  };

  const onScroll = () => {
    const el = scrollRef.current!;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 60) void loadOlder();
  };

  const nameOf = React.useCallback((uid: string) => (uid === userId ? "Tú" : (contactsById.get(uid)?.name ?? conv?.members.find((m) => m.id === uid)?.name ?? "Alguien")), [userId, contactsById, conv?.members]);

  const deleteMessage = async (m: ChatMessage) => {
    if (!(await confirm({ title: "¿Eliminar el mensaje?", description: "Desaparece del chat para todos.", confirmText: "Eliminar", destructive: true }))) return;
    api.del(`/chat/messages/${m.id}`).catch((e) => toast.error(e.message));
  };

  const sendBuzz = async () => {
    try {
      await api.post(`/chat/conversations/${id}/buzz`);
      setShaking(true);
      window.setTimeout(() => setShaking(false), 800);
      if (me?.profile.sounds !== false) playBuzz();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const inviteChess = async () => {
    try {
      await api.post(`/chat/conversations/${id}/chess`, { color: "random" });
      toast.success("Invitación enviada: la partida empieza cuando acepten");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const toggleMute = async () => {
    if (!conv) return;
    await api.patch(`/chat/conversations/${id}/mute`, { muted: !conv.muted }).catch((e) => toast.error(e.message));
    qc.invalidateQueries({ queryKey: CHAT_KEYS.conversations });
  };

  // Quién escribe ahora mismo
  const writers = Object.entries(typing[id] ?? {})
    .filter(([uid, until]) => uid !== userId && until > Date.now())
    .map(([uid]) => nameOf(uid).split(" ")[0]);

  const presence = otherContact?.presence;
  const subtitle = writers.length
    ? `${writers.join(", ")} ${writers.length === 1 ? "está" : "están"} escribiendo…`
    : isGroup
      ? `${conv?.members.length ?? 0} integrantes`
      : presence?.nowPlaying
        ? `🎵 ${presence.nowPlaying}`
        : presence?.mood || (presence ? STATUS_META[presence.status].label : "");

  // Confirmación de lectura: en uno a uno "Visto"; en grupo, cuántos lo vieron
  const lastMine = [...messages].reverse().find((m) => m.senderId === userId && !isNotice(m));
  const seenBy = lastMine ? (conv?.members ?? []).filter((m) => m.id !== userId && new Date(m.lastReadAt) >= new Date(lastMine.createdAt)) : [];
  const receipt = lastMine ? (isGroup ? (seenBy.length ? `Visto por ${seenBy.length}` : "Enviado") : seenBy.length ? "Visto" : "Enviado") : null;

  const uploadFile = useUploader(id);

  if (minimized) {
    return (
      <button
        type="button"
        style={style}
        onClick={() => toggleMinimize(id)}
        className={cn("pointer-events-auto flex h-11 w-60 items-center gap-2 rounded-t-xl border border-b-0 bg-background px-3 text-left shadow-lg", shaking && "animate-chat-shake", conv?.unread && "bg-brand text-white")}
      >
        <PresenceAvatar name={name} avatarUrl={presence?.avatarUrl} status={presence?.status} size="sm" group={isGroup} />
        <span className="min-w-0 flex-1 truncate text-13 font-semibold">{name}</span>
        {!!conv?.unread && <span className="rounded-full bg-white px-1.5 text-[11px] font-bold text-brand">{conv.unread}</span>}
        <X
          className="size-4 opacity-70 hover:opacity-100"
          onClick={(e) => {
            e.stopPropagation();
            closeWindow(id);
          }}
        />
      </button>
    );
  }

  return (
    <section
      aria-label={`Chat con ${name}`}
      style={style}
      className={cn(
        "pointer-events-auto flex flex-col overflow-hidden border bg-background shadow-2xl",
        inPage ? "h-full w-full border-0 shadow-none" : mobile ? "fixed inset-0 z-[46]" : "h-[min(520px,calc(100vh-6rem))] w-[360px] rounded-t-xl border-b-0",
        shaking && "animate-chat-shake",
      )}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files[0];
        if (file) void uploadFile(file);
      }}
    >
      {/* Cabecera */}
      <header className="flex h-14 shrink-0 items-center gap-1 bg-neutral-950 pr-1.5 pl-3 text-white">
        <PresenceAvatar name={name} avatarUrl={presence?.avatarUrl} status={presence?.status} group={isGroup} className="[&>span:last-child]:ring-neutral-950" />
        <button type="button" title={name} className="ml-1.5 min-w-0 flex-1 text-left" onClick={() => (isGroup ? setSettingsOpen(true) : !mobile && !inPage && toggleMinimize(id))}>
          <p className="truncate text-sm font-semibold">{name}</p>
          <p className={cn("truncate text-[11px] text-white/65", writers.length && "text-white")}>{subtitle}</p>
        </button>
        {isGroup && (
          <>
            <HeaderButton label="Llamada grupal" disabled={inCall || (inGroupCall && groupCall.current?.conversationId !== id)} onClick={() => groupCall.join(id, "audio")}>
              <Phone />
            </HeaderButton>
            <HeaderButton label="Videollamada grupal (hasta 6)" disabled={inCall || (inGroupCall && groupCall.current?.conversationId !== id)} onClick={() => groupCall.join(id, "video")}>
              <Video />
            </HeaderButton>
          </>
        )}
        {!isGroup && other && (
          <>
            <HeaderButton label="Llamada de voz" disabled={inCall || inGroupCall} onClick={() => startCall(id, "audio", other)}>
              <Phone />
            </HeaderButton>
            <HeaderButton label="Videollamada" disabled={inCall || inGroupCall} onClick={() => startCall(id, "video", other)}>
              <Video />
            </HeaderButton>
          </>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <HeaderButton label="Más opciones">
              <MoreVertical />
            </HeaderButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="z-[70]">
            {isGroup && (
              <DropdownMenuItem onSelect={() => setSettingsOpen(true)}>
                <Settings2 /> Integrantes y nombre
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={toggleMute}>
              {conv?.muted ? <Bell /> : <BellOff />} {conv?.muted ? "Activar sonido" : "Silenciar este chat"}
            </DropdownMenuItem>
            {!inPage && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => closeWindow(id)}>
                  <X /> Cerrar ventana
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {headerExtra}
        {!mobile && !inPage && (
          <HeaderButton label="Minimizar" onClick={() => toggleMinimize(id)}>
            <Minus />
          </HeaderButton>
        )}
        {!inPage && (
          <HeaderButton label="Cerrar" onClick={() => closeWindow(id)}>
            <X />
          </HeaderButton>
        )}
      </header>

      <RoomBanner conversationId={id} />

      {/* Mensajes */}
      <div ref={scrollRef} onScroll={onScroll} className="relative flex-1 overflow-x-hidden overflow-y-auto bg-surface/60 px-3 py-3">
        {isLoading ? (
          <div className="grid h-full place-items-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : !messages.length ? (
          <div className="grid h-full place-items-center px-6 text-center">
            <div className="grid justify-items-center gap-2">
              <PresenceAvatar name={name} avatarUrl={presence?.avatarUrl} size="xl" group={isGroup} />
              <p className="text-sm font-semibold">{name}</p>
              <p className="text-xs text-muted-foreground">{isGroup ? "Escribe el primer mensaje del grupo." : "Saluda o envía un zumbido ⚡"}</p>
            </div>
          </div>
        ) : (
          <MessageList
            messages={messages}
            userId={userId}
            isGroup={isGroup}
            nameOf={nameOf}
            onDelete={deleteMessage}
            onOpenChess={openChess}
            hasMore={!!page?.hasMore}
            contactsById={contactsById}
            onReply={setReplyTo}
            onReact={(m, emoji) => api.post(`/chat/messages/${m.id}/reactions`, { emoji }).catch((e) => toast.error(e.message))}
          />
        )}
        {receipt && <p className="mt-1 text-right text-[11px] text-muted-foreground">{receipt}</p>}
        {dragOver && (
          <div className="absolute inset-2 grid place-items-center rounded-lg border-2 border-dashed border-brand bg-background/90 text-sm font-medium text-brand">Suelta el archivo para enviarlo</div>
        )}
      </div>

      <Composer conversationId={id} isGroup={isGroup} replyTo={replyTo} onCancelReply={() => setReplyTo(null)} onBuzz={sendBuzz} onPoll={() => setPollOpen(true)} onChess={inviteChess} onUpload={uploadFile} onTyping={() => send({ type: "typing", conversationId: id })} />

      <PollDialog conversationId={id} open={pollOpen} onOpenChange={setPollOpen} />
      {isGroup && conv && <GroupSettingsDialog conversation={conv} open={settingsOpen} onOpenChange={setSettingsOpen} />}
    </section>
  );
}

const HeaderButton = React.forwardRef<HTMLButtonElement, React.ComponentProps<"button"> & { label: string }>(({ label, className, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-label={label}
    title={label}
    className={cn("grid size-7 shrink-0 place-items-center rounded-md text-white/80 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40 [&_svg]:size-4", className)}
    {...props}
  />
));
HeaderButton.displayName = "HeaderButton";

function MessageList({
  messages,
  userId,
  isGroup,
  nameOf,
  onDelete,
  onOpenChess,
  hasMore,
  contactsById,
  onReply,
  onReact,
}: {
  onReply: (m: ChatMessage) => void;
  onReact: (m: ChatMessage, emoji: string) => void;
  messages: ChatMessage[];
  userId: string;
  isGroup: boolean;
  nameOf: (id: string) => string;
  onDelete: (m: ChatMessage) => void;
  onOpenChess: (id: string) => void;
  hasMore: boolean;
  contactsById: ReturnType<typeof useChat>["contactsById"];
}) {
  return (
    <div className="grid gap-0.5">
      {hasMore && <p className="py-2 text-center text-[11px] text-muted-foreground">Sube para ver mensajes anteriores</p>}
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
        const mine = m.senderId === userId;
        const grouped = !!prev && !newDay && !isNotice(prev) && prev.senderId === m.senderId && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
        return (
          <React.Fragment key={m.id}>
            {newDay && (
              <div className="my-2 flex justify-center">
                <span className="rounded-full bg-background px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground capitalize shadow-xs">{dayLabel(m.createdAt)}</span>
              </div>
            )}
            {isNotice(m) ? (
              <div className="my-1.5 flex justify-center px-4 text-center">
                <span className="rounded-lg bg-background/80 px-2.5 py-1 text-xs text-muted-foreground shadow-xs">
                  {m.kind === "BUZZ" ? <BuzzLine m={m} viewerId={userId} /> : m.kind === "CALL" ? <CallLine m={m} viewerId={userId} /> : m.body}
                  <span className="ml-1.5 text-[10px] opacity-70">{clockTime(m.createdAt)}</span>
                </span>
              </div>
            ) : (
              <div className={cn("group flex items-end gap-1.5", mine ? "justify-end" : "justify-start", !grouped && "mt-2")}>
                {!mine && isGroup && (
                  <span className="w-7 shrink-0">{!grouped && <PresenceAvatar name={m.senderName ?? "?"} avatarUrl={m.senderId ? contactsById.get(m.senderId)?.presence.avatarUrl : null} size="sm" />}</span>
                )}
                <div className={cn("relative flex max-w-[82%] min-w-0 flex-col", mine ? "items-end" : "items-start")}>
                  {!m.deleted && <MessageActions m={m} mine={mine} onReply={onReply} onReact={onReact} onDelete={mine && m.kind !== "CHESS" ? onDelete : undefined} />}
                  <div
                    id={`msg-${m.id}`}
                    className={cn(
                      "max-w-full rounded-2xl px-3 py-1.5 text-13 leading-snug transition-shadow",
                      mine ? "rounded-br-md bg-brand text-white" : "rounded-bl-md bg-background shadow-xs",
                      m.deleted && "bg-transparent! text-muted-foreground! italic shadow-none ring-1 ring-border",
                    )}
                  >
                    {!mine && isGroup && !grouped && <p className="mb-0.5 text-[11px] font-semibold text-brand">{m.senderName}</p>}
                    {m.replyTo && !m.deleted && <ReplyQuote reply={m.replyTo} mine={mine} />}
                    {m.deleted ? "Mensaje eliminado" : <MessageBody m={m} mine={mine} viewerId={userId} nameOf={nameOf} onOpenChess={onOpenChess} />}
                    <span className={cn("mt-0.5 block text-right text-[10px]", mine && !m.deleted ? "text-white/70" : "text-muted-foreground")}>{clockTime(m.createdAt)}</span>
                  </div>
                  {m.reactions.length > 0 && (
                    <div className={cn("-mt-1.5 flex flex-wrap gap-1 px-1.5", mine ? "justify-end" : "justify-start")}>
                      {m.reactions.map((r) => {
                        const minePick = r.userIds.includes(userId);
                        return (
                          <button
                            key={r.emoji}
                            type="button"
                            onClick={() => onReact(m, r.emoji)}
                            title={r.userIds.map(nameOf).join(", ")}
                            aria-pressed={minePick}
                            className={cn(
                              "inline-flex h-5 items-center gap-1 rounded-full border bg-background px-1.5 text-[11px] leading-none shadow-xs transition-colors hover:bg-accent",
                              minePick && "border-brand/50 bg-brand/10 font-semibold text-brand",
                            )}
                          >
                            <span>{r.emoji}</span>
                            {r.userIds.length > 1 && <span className="tabular-nums">{r.userIds.length}</span>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

/** Responder, reaccionar y eliminar: aparecen al pasar el mouse sobre el mensaje */
function MessageActions({ m, mine, onReply, onReact, onDelete }: { m: ChatMessage; mine?: boolean; onReply: (m: ChatMessage) => void; onReact: (m: ChatMessage, emoji: string) => void; onDelete?: (m: ChatMessage) => void }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div
      className={cn(
        "absolute -top-3.5 z-[2] flex items-center gap-0.5 rounded-full border bg-background p-0.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100",
        open && "opacity-100",
        mine ? "left-1" : "right-1",
      )}
    >
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="Reaccionar" title="Reaccionar" className="rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
            <SmilePlus className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={mine ? "end" : "start"} side="top" className="z-[70] flex gap-0.5 rounded-full p-1">
          {REACTIONS.map((e) => (
            <DropdownMenuItem key={e} className="grid size-8 place-items-center rounded-full p-0 text-lg" onSelect={() => onReact(m, e)}>
              {e}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" onClick={() => onReply(m)} aria-label="Responder" title="Responder" className="rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
        <Reply className="size-3.5" />
      </button>
      {onDelete && (
        <button type="button" onClick={() => onDelete(m)} aria-label="Eliminar mensaje" title="Eliminar" className="rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-destructive">
          <Trash2 className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/** Cita del mensaje al que se responde; al tocarla, lleva a ese mensaje */
function ReplyQuote({ reply, mine }: { reply: NonNullable<ChatMessage["replyTo"]>; mine: boolean }) {
  const goTo = () => {
    const el = document.getElementById(`msg-${reply.id}`);
    if (!el) return toast("Ese mensaje es anterior: sube en el chat para verlo");
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("ring-2", "ring-brand", "ring-offset-2");
    window.setTimeout(() => el.classList.remove("ring-2", "ring-brand", "ring-offset-2"), 1600);
  };
  return (
    <button type="button" onClick={goTo} className={cn("mb-1 block w-full rounded-lg px-2 py-1 text-left text-xs", mine ? "bg-black/15 text-white/90" : "bg-muted text-muted-foreground")}>
      <span className={cn("block font-semibold", mine ? "text-white" : "text-foreground")}>{reply.senderName ?? "Mensaje"}</span>
      <span className="line-clamp-2 break-words">{reply.deleted ? "Mensaje eliminado" : reply.preview}</span>
    </button>
  );
}

/** Sube un archivo a la conversación (foto, audio, video o documento) */
function useUploader(conversationId: string) {
  const { me } = useChat();
  return React.useCallback(
    async (file: File, extra: Record<string, string> = {}) => {
      const max = me?.maxFileMb ?? 25;
      if (file.size > max * 1024 * 1024) return void toast.error(`El archivo supera el máximo de ${max} MB`);
      const fd = new FormData();
      fd.append("file", file);
      for (const [k, v] of Object.entries(extra)) fd.append(k, v);
      const t = toast.loading(`Enviando ${file.name}…`);
      try {
        await api.post(`/chat/conversations/${conversationId}/files`, fd);
        toast.dismiss(t);
      } catch (e) {
        toast.error((e as Error).message, { id: t });
      }
    },
    [conversationId, me?.maxFileMb],
  );
}

function Composer({
  conversationId,
  isGroup,
  onBuzz,
  onPoll,
  onChess,
  onUpload,
  onTyping,
  replyTo,
  onCancelReply,
}: {
  conversationId: string;
  isGroup: boolean;
  onBuzz: () => void;
  onPoll: () => void;
  onChess: () => void;
  onUpload: (file: File, extra?: Record<string, string>) => Promise<void>;
  onTyping: () => void;
  replyTo: ChatMessage | null;
  onCancelReply: () => void;
}) {
  const [text, setText] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const lastTyping = React.useRef(0);
  const recorder = useVoiceRecorder((blob, seconds) => {
    const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
    void onUpload(new File([blob], `nota-de-voz.${ext}`, { type: blob.type }), { voice: "1", durationSec: String(Math.round(seconds)) });
  });

  React.useEffect(() => {
    if (replyTo) inputRef.current?.focus();
  }, [replyTo]);

  // Ajusta la altura del cuadro al texto (hasta 5 líneas)
  React.useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
    el.style.overflowY = el.scrollHeight > 120 ? "auto" : "hidden";
  }, [text]);

  const submit = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await api.post(`/chat/conversations/${conversationId}/messages`, { body, replyToId: replyTo?.id });
      setText("");
      onCancelReply();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  if (recorder.recording) {
    return (
      <div className="flex h-14 shrink-0 items-center gap-3 border-t px-3">
        <span className="size-2.5 animate-pulse rounded-full bg-brand" />
        <span className="flex-1 text-13 tabular-nums">Grabando nota de voz · {formatDuration(recorder.seconds)}</span>
        <Button size="icon-sm" variant="ghost" aria-label="Descartar" onClick={recorder.cancel}>
          <Trash2 />
        </Button>
        <Button size="icon-sm" aria-label="Enviar nota de voz" onClick={recorder.stop}>
          <Square className="fill-current" />
        </Button>
      </div>
    );
  }

  return (
    <div className="shrink-0 border-t bg-background">
      {replyTo && (
        <div className="flex items-center gap-2 border-b bg-surface/60 px-3 py-1.5">
          <Reply className="size-4 shrink-0 text-brand" />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold text-brand">Respondiendo a {replyTo.senderName ?? "un mensaje"}</p>
            <p className="truncate text-xs text-muted-foreground">{messagePreview(replyTo)}</p>
          </div>
          <button type="button" onClick={onCancelReply} aria-label="Cancelar respuesta" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>
      )}
      <div className="flex items-center gap-0.5 px-2 pt-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ToolButton label="Emojis">
              <Smile />
            </ToolButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="z-[70] grid w-72 grid-cols-8 gap-0.5 p-2">
            {EMOJIS.map((e) => (
              <DropdownMenuItem
                key={e}
                className="grid size-8 place-items-center p-0 text-lg"
                onSelect={() => {
                  setText((t) => t + e);
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
              >
                {e}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <ToolButton label="Enviar foto o archivo" onClick={() => fileRef.current?.click()}>
          <Paperclip />
        </ToolButton>
        <ToolButton label="Grabar nota de voz" onClick={recorder.start}>
          <Mic />
        </ToolButton>
        <ToolButton label="Crear encuesta" onClick={onPoll}>
          <BarChart3 />
        </ToolButton>
        {!isGroup && (
          <ToolButton label="Jugar ajedrez" onClick={onChess}>
            <span className="text-base leading-none">♞</span>
          </ToolButton>
        )}
        <ToolButton label="Enviar zumbido" onClick={onBuzz} className="text-brand hover:text-brand">
          <Zap className="fill-current" />
        </ToolButton>
        <input
          ref={fileRef}
          type="file"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onUpload(f);
            e.target.value = "";
          }}
        />
      </div>
      <form
        className="flex items-end gap-2 px-3 pt-1 pb-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          maxLength={4000}
          placeholder="Escribe un mensaje…"
          aria-label="Mensaje"
          onChange={(e) => {
            setText(e.target.value);
            if (Date.now() - lastTyping.current > 3000) {
              lastTyping.current = Date.now();
              onTyping();
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && replyTo) onCancelReply();
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
          onPaste={(e) => {
            const file = [...e.clipboardData.files][0];
            if (file) {
              e.preventDefault();
              void onUpload(file);
            }
          }}
          className="max-h-[120px] min-h-9 flex-1 resize-none rounded-2xl border border-input bg-surface/60 px-3.5 py-2 text-13 outline-none placeholder:text-muted-foreground focus-visible:border-brand/60 focus-visible:ring-3 focus-visible:ring-ring/40"
        />
        <Button type="submit" size="icon" className="size-9 rounded-full" aria-label="Enviar" disabled={!text.trim()} loading={sending}>
          {!sending && <Send />}
        </Button>
      </form>
    </div>
  );
}

const ToolButton = React.forwardRef<HTMLButtonElement, React.ComponentProps<"button"> & { label: string }>(({ label, className, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-label={label}
    title={label}
    className={cn("grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4", className)}
    {...props}
  />
));
ToolButton.displayName = "ToolButton";

/** Graba notas de voz con el micrófono (MediaRecorder) */
function useVoiceRecorder(onDone: (blob: Blob, seconds: number) => void) {
  const [recording, setRecording] = React.useState(false);
  const [seconds, setSeconds] = React.useState(0);
  const rec = React.useRef<MediaRecorder | null>(null);
  const chunks = React.useRef<Blob[]>([]);
  const started = React.useRef(0);
  const cancelled = React.useRef(false);
  const timer = React.useRef<number>(undefined);
  const doneRef = React.useRef(onDone);
  doneRef.current = onDone;

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return void toast.error("Este navegador no permite grabar audio");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      chunks.current = [];
      cancelled.current = false;
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        window.clearInterval(timer.current);
        setRecording(false);
        const secs = (Date.now() - started.current) / 1000;
        if (!cancelled.current && secs >= 0.8) doneRef.current(new Blob(chunks.current, { type: r.mimeType || "audio/webm" }), secs);
      };
      rec.current = r;
      r.start();
      started.current = Date.now();
      setSeconds(0);
      setRecording(true);
      timer.current = window.setInterval(() => {
        const s = (Date.now() - started.current) / 1000;
        setSeconds(s);
        if (s >= 300) r.stop(); // máximo 5 minutos
      }, 250);
    } catch {
      toast.error("No se pudo usar el micrófono. Revisa el permiso del navegador.");
    }
  };

  React.useEffect(() => () => {
    cancelled.current = true;
    rec.current?.state === "recording" && rec.current.stop();
  }, []);

  return {
    recording,
    seconds,
    start,
    stop: () => rec.current?.stop(),
    cancel: () => {
      cancelled.current = true;
      rec.current?.stop();
    },
  };
}
