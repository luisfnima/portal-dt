import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, FileText, Image as ImageIcon, Info, MessagesSquare, PanelRightClose, Phone, Search, ShieldCheck, Users, UserRound, Video, Zap } from "lucide-react";
import { useDocumentTitle } from "@/providers/branding";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CHAT_KEYS, conversationName, useChat, useChatFile, useConversation, useConversations } from "@/components/chat/chat-provider";
import { ChatWindow } from "@/components/chat/chat-window";
import { ContactList, ConversationList } from "@/components/chat/chat-widget";
import { NewGroupDialog, GroupSettingsDialog } from "@/components/chat/dialogs";
import { ChannelList } from "@/components/chat/channels";
import { useGroupCall } from "@/components/chat/group-call";
import { PresenceAvatar } from "@/components/chat/presence-avatar";
import { formatBytes } from "@/components/chat/presence-avatar";
import type { ChatContact, ChatMessage, MessagePage } from "@/components/chat/types";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { StatusLine, useLivePresence, usePersonActions } from "./people/shared";

const INFO_KEY = "portal-chat-info";

/** Sección Chat: lista de conversaciones | conversación | ficha del contacto o del grupo */
export function ChatPage() {
  useDocumentTitle("Chat");
  const [params, setParams] = useSearchParams();
  const selected = params.get("c");
  const { setPageConversation, openDirect, connected } = useChat();
  const { data: conversations } = useConversations();
  const [tab, setTab] = React.useState<"chats" | "contacts" | "channels">("chats");
  const [q, setQ] = React.useState("");
  const [newGroup, setNewGroup] = React.useState(false);
  const [showInfo, setShowInfo] = React.useState(() => localStorage.getItem(INFO_KEY) !== "0");
  React.useEffect(() => localStorage.setItem(INFO_KEY, showInfo ? "1" : "0"), [showInfo]);

  React.useEffect(() => {
    setPageConversation(selected);
    return () => setPageConversation(null);
  }, [selected, setPageConversation]);

  const { current: groupCall, setDock } = useGroupCall();
  const inCallHere = !!selected && groupCall?.conversationId === selected;
  const wide = useMediaQuery("(min-width: 1024px)");

  const select = (id: string | null) => setParams(id ? { c: id } : {}, { replace: false });
  const unreadChats = (conversations ?? []).filter((c) => c.unread > 0).length;

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] min-h-0 bg-background">
      {/* Lista */}
      <aside className={cn("flex w-full shrink-0 flex-col border-r md:w-80 xl:w-[340px]", selected && "max-md:hidden")}>
        <div className="flex items-center gap-2 px-4 pt-4 pb-2">
          <h1 className="text-lg font-semibold tracking-tight">Chat</h1>
          {!connected && <span className="text-xs text-warning">Reconectando…</span>}
          <Button size="sm" variant="outline" className="ml-auto h-8" onClick={() => setNewGroup(true)}>
            <Users /> Nuevo grupo
          </Button>
        </div>
        <div className="grid gap-2 border-b px-4 pb-3">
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
          <div className="flex gap-1">
            <Tab active={tab === "chats"} onClick={() => setTab("chats")}>
              Chats{unreadChats > 0 && <span className="ml-1.5 rounded-full bg-brand px-1.5 text-[10px] font-bold text-white">{unreadChats}</span>}
            </Tab>
            <Tab active={tab === "contacts"} onClick={() => setTab("contacts")}>
              Contactos
            </Tab>
            <Tab active={tab === "channels"} onClick={() => setTab("channels")}>
              Canales
            </Tab>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {tab === "chats" ? (
            <ConversationList q={q} onEmpty={() => setTab("contacts")} onSelect={select} selectedId={selected} />
          ) : tab === "channels" ? (
            <ChannelList
              q={q}
              onOpen={(id) => {
                select(id);
                setTab("chats");
                setQ("");
              }}
            />
          ) : (
            <ContactList
              q={q}
              onSelect={async (userId) => {
                const id = await openDirect(userId);
                if (id) {
                  select(id);
                  setTab("chats");
                  setQ("");
                }
              }}
            />
          )}
        </div>
        <footer className="flex items-center gap-2 border-t bg-surface/60 px-4 py-2 text-[11px] text-muted-foreground">
          <ShieldCheck className="size-3.5 shrink-0" /> Chat interno. Administración puede revisar las conversaciones.
        </footer>
      </aside>

      {/* Conversación */}
      <section className={cn("flex min-w-0 flex-1 flex-col", !selected && "max-md:hidden")}>
        {selected ? (
          <>
            <div className="flex items-center gap-2 border-b px-2 py-1.5 md:hidden">
              <Button variant="ghost" size="sm" onClick={() => select(null)}>
                <ArrowLeft /> Chats
              </Button>
            </div>
            <div className="min-h-0 flex-1">
              <ChatWindow
                key={selected}
                id={selected}
                minimized={false}
                mobile={false}
                variant="page"
                headerExtra={
                  <Button size="icon-sm" variant="ghost" className="max-xl:hidden" aria-label={showInfo ? "Ocultar detalles" : "Ver detalles"} aria-pressed={showInfo} onClick={() => setShowInfo(!showInfo)} title="Detalles">
                    {showInfo ? <PanelRightClose /> : <Info />}
                  </Button>
                }
              />
            </div>
          </>
        ) : (
          <div className="grid flex-1 place-items-center p-8">
            <div className="grid max-w-sm justify-items-center gap-3 text-center">
              <div className="grid size-14 place-items-center rounded-2xl bg-foreground text-background">
                <MessagesSquare className="size-6" />
              </div>
              <h2 className="text-base font-semibold">Elige una conversación</h2>
              <p className="text-13 text-muted-foreground">Escribe, llama, haz videollamada o manda un zumbido a cualquier persona de DreamTeam. También puedes crear grupos por campaña o equipo.</p>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setTab("contacts")}>
                  <UserRound /> Ver contactos
                </Button>
                <Button onClick={() => setNewGroup(true)}>
                  <Users /> Nuevo grupo
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Llamada grupal en curso de esta conversación (panel lateral) o ficha */}
      {selected && inCallHere && wide ? (
        <aside className="w-[340px] shrink-0 border-l bg-neutral-950">
          <div ref={setDock} data-conversation={selected} className="h-full" />
        </aside>
      ) : (
        selected && showInfo && <InfoPanel id={selected} />
      )}

      <NewGroupDialog open={newGroup} onOpenChange={setNewGroup} />
    </div>
  );
}

function Tab({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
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

/** Ficha a la derecha: la persona (cargo, estado, acciones) o el grupo (integrantes), y lo compartido */
function InfoPanel({ id }: { id: string }) {
  const { userId, contactsById } = useChat();
  const c = useConversation(id);
  // Misma consulta que la ventana del chat: comparte la caché, no pide de nuevo
  const { data: page } = useQuery({ queryKey: CHAT_KEYS.messages(id), queryFn: () => api.get<MessagePage>(`/chat/conversations/${id}/messages?limit=40`), staleTime: Infinity });
  const [settings, setSettings] = React.useState(false);
  if (!c) return null;

  const shared = (page?.messages ?? []).filter((m) => m.file && !m.deleted);
  const media = shared.filter((m) => m.kind === "IMAGE" || m.kind === "VIDEO").reverse();
  const files = shared.filter((m) => m.kind === "FILE").reverse();
  const otherId = c.kind === "DIRECT" ? c.members.find((m) => m.id !== userId)?.id : undefined;
  const other = otherId ? contactsById.get(otherId) : undefined;
  const activeMembers = c.members.filter((m) => m.active);

  return (
    <aside className="hidden w-80 shrink-0 flex-col overflow-y-auto border-l bg-surface/30 xl:flex">
      {c.kind === "DIRECT" && other ? (
        <DirectInfo contact={other} />
      ) : (
        <div className="grid justify-items-center gap-2 border-b px-5 py-6 text-center">
          <PresenceAvatar name={conversationName(c, userId)} group size="xl" />
          <p className="text-base font-semibold">{conversationName(c, userId)}</p>
          <p className="text-xs text-muted-foreground">
            {c.isPublic ? "Canal abierto" : "Grupo"} · {activeMembers.length} integrantes
          </p>
          {c.description && <p className="text-13 text-muted-foreground">{c.description}</p>}
          <Button size="sm" variant="outline" onClick={() => setSettings(true)}>
            <Users /> Integrantes y ajustes
          </Button>
        </div>
      )}

      {c.kind === "GROUP" && (
        <Section title={`Integrantes · ${activeMembers.length}`}>
          <ul className="grid gap-1">
            {activeMembers.map((m) => {
              const ct = contactsById.get(m.id);
              return (
                <li key={m.id}>
                  <Link to={`/app/personas/${m.id}`} className="flex items-center gap-2.5 rounded-lg p-1.5 hover:bg-accent">
                    <PresenceAvatar name={m.name} avatarUrl={ct?.presence.avatarUrl} status={ct?.presence.status} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-13 font-medium">
                        {m.name}
                        {m.id === userId && " (tú)"}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">{ct?.position || ct?.role.name}</span>
                    </span>
                    {m.role === "OWNER" && <span className="text-[10px] font-medium text-muted-foreground">Admin</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <Section title={`Fotos y videos · ${media.length}`} icon={ImageIcon}>
        {media.length ? (
          <div className="grid grid-cols-3 gap-1.5">
            {media.slice(0, 9).map((m) => (
              <Thumb key={m.id} m={m} />
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Las fotos que compartan aparecerán aquí.</p>
        )}
      </Section>

      <Section title={`Archivos · ${files.length}`} icon={FileText}>
        {files.length ? (
          <ul className="grid gap-1">
            {files.slice(0, 8).map((m) => (
              <SharedFile key={m.id} m={m} />
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">Sin archivos compartidos.</p>
        )}
      </Section>
      {c.kind === "GROUP" && <GroupSettingsDialog conversation={c} open={settings} onOpenChange={setSettings} />}
    </aside>
  );
}

function DirectInfo({ contact }: { contact: ChatContact }) {
  const presence = useLivePresence(contact.id, contact.presence)!;
  const a = usePersonActions();
  return (
    <div className="grid justify-items-center gap-2 border-b px-5 py-6 text-center">
      <PresenceAvatar name={contact.name} avatarUrl={presence.avatarUrl} status={presence.status} size="xl" />
      <div className="grid gap-0.5">
        <p className="text-base font-semibold">{contact.name}</p>
        <p className="text-13 text-muted-foreground">
          {contact.position || contact.role.name}
          {contact.area && ` · ${contact.area}`}
        </p>
      </div>
      <StatusLine presence={presence} className="max-w-full justify-center" />
      <div className="mt-1 flex justify-center gap-2">
        <RoundAction label="Llamar" disabled={a.inCall} onClick={() => a.call(contact, "audio")}>
          <Phone />
        </RoundAction>
        <RoundAction label="Video" disabled={a.inCall} onClick={() => a.call(contact, "video")}>
          <Video />
        </RoundAction>
        <RoundAction label="Zumbido" brand onClick={() => a.buzz(contact.id)}>
          <Zap className="fill-current" />
        </RoundAction>
      </div>
      <Button asChild size="sm" variant="ghost" className="h-8">
        <Link to={`/app/personas/${contact.id}`}>
          <UserRound /> Ver perfil completo
        </Link>
      </Button>
    </div>
  );
}

function RoundAction({ label, children, onClick, disabled, brand }: { label: string; children: React.ReactNode; onClick: () => void; disabled?: boolean; brand?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="grid w-16 justify-items-center gap-1 text-[11px] font-medium text-muted-foreground disabled:opacity-50">
      <span className={cn("grid size-10 place-items-center rounded-full border bg-background shadow-xs transition-colors hover:bg-accent [&_svg]:size-4", brand ? "text-brand" : "text-foreground")}>{children}</span>
      {label}
    </button>
  );
}

function Section({ title, icon: Icon, children }: { title: string; icon?: React.ElementType; children: React.ReactNode }) {
  return (
    <section className="border-b px-5 py-4">
      <h3 className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase">
        {Icon && <Icon className="size-3.5" />}
        {title}
      </h3>
      {children}
    </section>
  );
}

function Thumb({ m }: { m: ChatMessage }) {
  const { data: url } = useChatFile(m.file?.key);
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block aspect-square overflow-hidden rounded-md bg-muted" title={m.file?.name}>
      {url && (m.kind === "IMAGE" ? <img src={url} alt={m.file?.name ?? ""} className="size-full object-cover" /> : <video src={url} muted className="size-full object-cover" />)}
    </a>
  );
}

/** Se descarga al hacer clic (no se baja cada documento solo para listarlo) */
function SharedFile({ m }: { m: ChatMessage }) {
  const download = () => m.file && api.download(`/chat/files/${m.file.key}`, m.file.name).catch((e) => toast.error((e as Error).message));
  return (
    <li>
      <button type="button" onClick={download} className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-accent">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
          <FileText className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-13 font-medium">{m.file?.name}</span>
          <span className="block text-[11px] text-muted-foreground">
            {formatBytes(m.file?.size ?? 0)} · {m.senderName}
          </span>
        </span>
      </button>
    </li>
  );
}

function useMediaQuery(query: string) {
  const [match, setMatch] = React.useState(() => window.matchMedia(query).matches);
  React.useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}
