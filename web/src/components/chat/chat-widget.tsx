import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BellRing, Camera, Check, MessageCircle, Music2, Phone, Search, ShieldCheck, Trash2, Users, Volume2, VolumeX, X } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/auth";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/overlay";
import { cn, timeAgo } from "@/lib/utils";
import { CHAT_KEYS, ChatProvider, conversationName, messagePreview, useChat, useConversations } from "./chat-provider";
import { CallProvider } from "./calls";
import { GroupCallProvider, useGroupCall } from "./group-call";
import { ChannelList } from "./channels";
import { ChatWindow } from "./chat-window";
import { ChessDialog } from "./chess-board";
import { BuzzOverlay } from "./buzz-overlay";
import { NewGroupDialog } from "./dialogs";
import { PresenceAvatar, shortTime } from "./presence-avatar";
import { STATUS_META, type ChatContact, type ChatMe, type ChatStatus, type Conversation } from "./types";

/**
 * La "bolita" del chat: siempre a la vista abajo a la derecha, en todas las pantallas del portal.
 * Abre el panel (mi estado, chats y contactos) y las ventanas de conversación se acomodan a su izquierda.
 */
export function ChatRoot({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (!user) return <>{children}</>;
  return (
    <ChatProvider key={user.id}>
      <CallProvider>
        <GroupCallProvider>
          {children}
          <ChatDock />
          <ChessDialog />
          <BuzzOverlay />
        </GroupCallProvider>
      </CallProvider>
    </ChatProvider>
  );
}

const BUBBLE_RIGHT = 20;
const PANEL_W = 360;
const WINDOW_W = 360;
const GAP = 12;

function useViewport() {
  const [w, setW] = React.useState(() => window.innerWidth);
  React.useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
}

function ChatDock() {
  const { onChatPage } = useChat();
  // En la sección Chat ya está todo a pantalla completa
  if (onChatPage) return null;
  return <ChatDockInner />;
}

function ChatDockInner() {
  const { panelOpen, setPanelOpen, windows, connected } = useChat();
  const { data: conversations } = useConversations();
  const width = useViewport();
  const mobile = width < 640;
  const unread = (conversations ?? []).reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);

  // Las ventanas van a la izquierda de la bolita, o del panel si está abierto
  const startRight = panelOpen ? BUBBLE_RIGHT + PANEL_W + GAP : BUBBLE_RIGHT + 56 + GAP + 4;
  const fits = Math.max(1, Math.floor((width - startRight - 8) / (WINDOW_W + GAP)));
  const shown = mobile ? windows.filter((w) => !w.minimized).slice(0, 1) : windows.slice(0, fits);
  const mobileWindowOpen = mobile && shown.length > 0;

  // Título de la pestaña con los mensajes sin leer
  React.useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, "");
    document.title = unread ? `(${unread}) ${base}` : base;
  }, [unread]);

  return (
    <>
      <div className="pointer-events-none fixed right-0 bottom-0 z-[45] flex flex-row-reverse items-end" style={{ paddingRight: mobile ? 0 : startRight, gap: GAP }}>
        {shown.map((w) => (
          <ChatWindow key={w.id} id={w.id} minimized={w.minimized} mobile={mobile} />
        ))}
      </div>

      {panelOpen && <ChatPanel mobile={mobile} />}

      {!mobileWindowOpen && !(mobile && panelOpen) && (
        <button
          type="button"
          onClick={() => setPanelOpen(!panelOpen)}
          aria-label={panelOpen ? "Cerrar chat" : unread ? `Chat: ${unread} mensajes sin leer` : "Abrir chat"}
          className={cn(
            "fixed bottom-5 z-[45] grid size-14 place-items-center rounded-full bg-brand text-white shadow-lg shadow-brand/30 transition-transform hover:scale-105 active:scale-95 [&_svg]:size-6",
            unread > 0 && !panelOpen && "animate-chat-pulse",
          )}
          style={{ right: BUBBLE_RIGHT }}
        >
          {panelOpen ? <X /> : <MessageCircle className="fill-white/15" />}
          {unread > 0 && !panelOpen && (
            <span className="absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-neutral-950 px-1 text-[11px] leading-5 font-bold ring-2 ring-background">{unread > 99 ? "99+" : unread}</span>
          )}
          {!connected && <span title="Reconectando…" className="absolute bottom-0.5 left-0.5 size-3 rounded-full bg-warning ring-2 ring-background" />}
        </button>
      )}
    </>
  );
}

// ─── Panel ───────────────────────────────────────────────────────────────────

function ChatPanel({ mobile }: { mobile: boolean }) {
  const { setPanelOpen, connected } = useChat();
  const [tab, setTab] = React.useState<"chats" | "contacts" | "channels">("chats");
  const [q, setQ] = React.useState("");
  const [newGroup, setNewGroup] = React.useState(false);
  const { data: conversations } = useConversations();
  const unreadChats = (conversations ?? []).filter((c) => c.unread > 0).length;

  return (
    <section
      aria-label="Chat"
      className={cn(
        "fixed z-[45] flex flex-col overflow-hidden border bg-background shadow-2xl",
        mobile ? "inset-0" : "bottom-24 h-[min(600px,calc(100vh-8rem))] rounded-2xl",
      )}
      style={mobile ? undefined : { right: BUBBLE_RIGHT, width: PANEL_W }}
    >
      <MyProfile onClose={() => setPanelOpen(false)} mobile={mobile} />
      <div className="grid gap-2 border-b px-3 pt-3 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tab === "chats" ? "Buscar chats" : tab === "channels" ? "Buscar canales" : "Buscar personas o áreas"}
            aria-label="Buscar"
            className="h-9 w-full rounded-full border border-input bg-surface/60 pr-3 pl-9 text-13 outline-none focus-visible:border-brand/60 focus-visible:ring-3 focus-visible:ring-ring/40"
          />
        </div>
        <div className="flex items-center gap-1">
          <TabButton active={tab === "chats"} onClick={() => setTab("chats")}>
            Chats{unreadChats > 0 && <span className="ml-1.5 rounded-full bg-brand px-1.5 text-[10px] font-bold text-white">{unreadChats}</span>}
          </TabButton>
          <TabButton active={tab === "contacts"} onClick={() => setTab("contacts")}>
            Contactos
          </TabButton>
          <TabButton active={tab === "channels"} onClick={() => setTab("channels")}>
            Canales
          </TabButton>
          <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label="Nuevo grupo" title="Nuevo grupo" onClick={() => setNewGroup(true)}>
            <Users />
          </Button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">{tab === "chats" ? <ConversationList q={q} onEmpty={() => setTab("contacts")} /> : tab === "channels" ? <ChannelList q={q} /> : <ContactList q={q} />}</div>
      <footer className="flex items-center gap-2 border-t bg-surface/60 px-3 py-2 text-[11px] text-muted-foreground">
        <ShieldCheck className="size-3.5 shrink-0" />
        <span className="flex-1">Chat interno de la empresa. Administración puede revisar las conversaciones.</span>
        {!connected && <span className="text-warning">Reconectando…</span>}
      </footer>
      <NewGroupDialog open={newGroup} onOpenChange={setNewGroup} />
    </section>
  );
}

function TabButton({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("inline-flex h-8 items-center rounded-full px-3 text-13 font-medium transition-colors", active ? "bg-foreground text-background" : "text-muted-foreground hover:bg-accent hover:text-foreground")}
    >
      {children}
    </button>
  );
}

const STATUS_OPTIONS: ChatStatus[] = ["AVAILABLE", "BUSY", "AWAY", "INVISIBLE"];

function MyProfile({ onClose, mobile }: { onClose: () => void; mobile: boolean }) {
  const { user } = useAuth();
  const { me } = useChat();
  const qc = useQueryClient();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const profile = me?.profile;
  const [notifPerm, setNotifPerm] = React.useState(() => ("Notification" in window ? Notification.permission : "denied"));

  const save = async (patch: Partial<ChatMe["profile"]>) => {
    qc.setQueryData<ChatMe>(CHAT_KEYS.me, (prev) => prev && { ...prev, profile: { ...prev.profile, ...patch } });
    try {
      await api.patch("/chat/me", patch);
    } catch (e) {
      toast.error((e as Error).message);
      qc.invalidateQueries({ queryKey: CHAT_KEYS.me });
    }
  };

  const uploadAvatar = async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    try {
      const { avatarUrl } = await api.post<{ avatarUrl: string }>("/chat/me/avatar", fd);
      qc.setQueryData<ChatMe>(CHAT_KEYS.me, (prev) => prev && { ...prev, profile: { ...prev.profile, avatarUrl } });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const removeAvatar = async () => {
    await api.del("/chat/me/avatar").catch((e) => toast.error(e.message));
    qc.setQueryData<ChatMe>(CHAT_KEYS.me, (prev) => prev && { ...prev, profile: { ...prev.profile, avatarUrl: null } });
  };

  const status = profile?.status ?? "AVAILABLE";

  return (
    <div className="bg-neutral-950 px-4 pt-4 pb-3 text-white">
      <div className="flex items-start gap-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Cambiar foto" className="group relative rounded-full">
              <PresenceAvatar name={user!.name} avatarUrl={profile?.avatarUrl} status={status} size="lg" className="[&>span:last-child]:ring-neutral-950" />
              <span className="absolute inset-0 grid place-items-center rounded-full bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
                <Camera className="size-4" />
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="z-[70]">
            <DropdownMenuItem onSelect={() => fileRef.current?.click()}>
              <Camera /> {profile?.avatarUrl ? "Cambiar foto" : "Subir foto"}
            </DropdownMenuItem>
            {profile?.avatarUrl && (
              <DropdownMenuItem destructive onSelect={removeAvatar}>
                <Trash2 /> Quitar foto
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void uploadAvatar(f);
            e.target.value = "";
          }}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{user!.name}</p>
          <DropdownMenu>
            <DropdownMenuTrigger className="mt-0.5 inline-flex items-center gap-1.5 rounded-md px-1 -ml-1 text-xs text-white/75 hover:bg-white/10 hover:text-white">
              <span className={cn("size-2 rounded-full", STATUS_META[status].dot)} />
              {STATUS_META[status].label} ▾
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="z-[70]">
              <DropdownMenuLabel>Mi estado</DropdownMenuLabel>
              {STATUS_OPTIONS.map((s) => (
                <DropdownMenuItem key={s} onSelect={() => save({ status: s })}>
                  <span className={cn("size-2.5 rounded-full", STATUS_META[s].dot)} />
                  <span className="flex-1">{STATUS_META[s].label}</span>
                  {s === status && <Check />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => save({ sounds: !(profile?.sounds ?? true) })}>
                {profile?.sounds === false ? <Volume2 /> : <VolumeX />}
                {profile?.sounds === false ? "Activar sonidos" : "Silenciar sonidos"}
              </DropdownMenuItem>
              {notifPerm === "default" && (
                <DropdownMenuItem onSelect={() => Notification.requestPermission().then(setNotifPerm)}>
                  <BellRing /> Avisos en el escritorio
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar chat" className={cn("grid size-8 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white", !mobile && "sm:hidden")}>
          <X className="size-4" />
        </button>
      </div>
      <InlineField
        icon={<span className="text-xs">💬</span>}
        value={profile?.mood ?? ""}
        placeholder="Escribe un mensaje personal"
        onSave={(mood) => save({ mood })}
      />
      <InlineField icon={<Music2 className="size-3.5" />} value={profile?.nowPlaying ?? ""} placeholder="¿Qué estás escuchando?" onSave={(nowPlaying) => save({ nowPlaying })} />
    </div>
  );
}

/** Campo que se edita en el sitio y se guarda al salir o con Enter */
function InlineField({ icon, value, placeholder, onSave }: { icon: React.ReactNode; value: string; placeholder: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  const commit = () => draft.trim() !== value && onSave(draft.trim());
  return (
    <label className="mt-2 flex items-center gap-2 rounded-md bg-white/8 px-2.5 text-white/85 focus-within:bg-white/12">
      <span className="text-white/60">{icon}</span>
      <input
        value={draft}
        maxLength={120}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setDraft(value);
            requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
          }
        }}
        className="h-8 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-white/40"
      />
    </label>
  );
}

export function ConversationList({ q, onEmpty, onSelect, selectedId }: { q: string; onEmpty: () => void; onSelect?: (id: string) => void; selectedId?: string | null }) {
  const { userId, openConversation, contactsById, typing } = useChat();
  const { data, isLoading } = useConversations();
  const list = (data ?? []).filter((c) => conversationName(c, userId).toLowerCase().includes(q.toLowerCase()));
  if (isLoading) return <p className="p-6 text-center text-13 text-muted-foreground">Cargando…</p>;
  if (!list.length)
    return (
      <div className="grid justify-items-center gap-3 p-8 text-center">
        <MessageCircle className="size-8 text-muted-foreground/50" />
        <p className="text-13 text-muted-foreground">{q ? "No hay chats con ese nombre." : "Aún no tienes conversaciones."}</p>
        {!q && (
          <Button size="sm" variant="outline" onClick={onEmpty}>
            Ver contactos
          </Button>
        )}
      </div>
    );
  return (
    <ul>
      {list.map((c) => (
        <ConversationRow key={c.id} c={c} userId={userId} contactsById={contactsById} selected={selectedId === c.id} onOpen={() => (onSelect ?? openConversation)(c.id)} typing={Object.entries(typing[c.id] ?? {}).some(([uid, t]) => uid !== userId && t > Date.now())} />
      ))}
    </ul>
  );
}

function ConversationRow({ c, userId, contactsById, onOpen, typing, selected }: { c: Conversation; userId: string; contactsById: ReturnType<typeof useChat>["contactsById"]; onOpen: () => void; typing: boolean; selected?: boolean }) {
  const otherId = c.kind === "DIRECT" ? c.members.find((m) => m.id !== userId)?.id : undefined;
  const other = otherId ? contactsById.get(otherId) : undefined;
  const last = c.lastMessage;
  const { rooms } = useGroupCall();
  const live = rooms[c.id];
  const preview = typing ? "Escribiendo…" : last ? `${last.senderId === userId && last.kind === "TEXT" ? "Tú: " : c.kind === "GROUP" && last.senderName && last.kind === "TEXT" ? `${last.senderName.split(" ")[0]}: ` : ""}${messagePreview(last, userId)}` : "";
  return (
    <li>
      <button type="button" onClick={onOpen} aria-current={selected || undefined} className={cn("flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-accent", selected && "bg-accent")}>
        <PresenceAvatar name={conversationName(c, userId)} avatarUrl={other?.presence.avatarUrl} status={other?.presence.status} group={c.kind === "GROUP"} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={cn("flex-1 truncate text-13", c.unread ? "font-semibold" : "font-medium")}>{conversationName(c, userId)}</span>
            <span className={cn("shrink-0 text-[11px]", c.unread ? "font-semibold text-brand" : "text-muted-foreground")}>{last && shortTime(last.createdAt)}</span>
          </span>
          <span className="flex items-center gap-2">
            <span className={cn("flex-1 truncate text-xs", typing ? "text-brand" : c.unread ? "text-foreground" : "text-muted-foreground")}>{preview}</span>
            {live && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success/15 px-1.5 text-[10px] font-semibold text-success" title="Llamada grupal en curso">
                <Phone className="size-2.5" /> {live.participants.length}
              </span>
            )}
            {c.muted && <VolumeX className="size-3 shrink-0 text-muted-foreground" />}
            {c.unread > 0 && <span className="grid min-w-5 shrink-0 place-items-center rounded-full bg-brand px-1 text-[10px] leading-5 font-bold text-white">{c.unread}</span>}
          </span>
        </span>
      </button>
    </li>
  );
}

export function ContactList({ q, onSelect }: { q: string; onSelect?: (userId: string) => void }) {
  const { contactsById, openDirect: open } = useChat();
  const openDirect = onSelect ?? ((id: string) => void open(id));
  const term = q.toLowerCase();
  const all = [...contactsById.values()].filter((c) => `${c.name} ${c.area ?? ""} ${c.position ?? ""} ${c.role.name}`.toLowerCase().includes(term));
  const online = all.filter((c) => c.presence.online);
  const offline = all.filter((c) => !c.presence.online);
  if (!contactsById.size) return <p className="p-6 text-center text-13 text-muted-foreground">Cargando contactos…</p>;
  return (
    <div>
      <ContactGroup title={`Conectados (${online.length})`} people={online} onOpen={openDirect} />
      <ContactGroup title={`Desconectados (${offline.length})`} people={offline} onOpen={openDirect} dim />
      {!all.length && <p className="p-6 text-center text-13 text-muted-foreground">Nadie coincide con «{q}».</p>}
    </div>
  );
}

function ContactGroup({ title, people, onOpen, dim }: { title: string; people: ChatContact[]; onOpen: (id: string) => void; dim?: boolean }) {
  const [open, setOpen] = React.useState(true);
  if (!people.length) return null;
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} className="sticky top-0 z-[1] flex w-full items-center gap-1 bg-background/95 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase backdrop-blur">
        <span className={cn("transition-transform", open ? "rotate-90" : "")}>›</span> {title}
      </button>
      {open && (
        <ul>
          {people.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onOpen(c.id)} className={cn("flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-accent", dim && "opacity-75")}>
                <PresenceAvatar name={c.name} avatarUrl={c.presence.avatarUrl} status={c.presence.status} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-13 font-medium">{c.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {c.presence.nowPlaying ? (
                      <>🎵 {c.presence.nowPlaying}</>
                    ) : c.presence.mood ? (
                      c.presence.mood
                    ) : c.presence.online ? (
                      [c.position, c.area].filter(Boolean).join(" · ") || c.role.name
                    ) : c.presence.lastSeenAt ? (
                      `Visto ${timeAgo(c.presence.lastSeenAt).toLowerCase()}`
                    ) : (
                      [c.position, c.area].filter(Boolean).join(" · ") || c.role.name
                    )}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
