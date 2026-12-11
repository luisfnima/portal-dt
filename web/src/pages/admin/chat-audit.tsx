import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, Loader2, MessagesSquare, Search, ShieldCheck, Users } from "lucide-react";
import { api, qs } from "@/lib/api";
import { useDocumentTitle } from "@/providers/branding";
import { EmptyState, PageHeader } from "@/components/page";
import { Input, NativeSelect } from "@/components/ui/form";
import { Badge, Card } from "@/components/ui/misc";
import { cn, formatDateTime } from "@/lib/utils";
import { BuzzLine, CallLine, MessageBody } from "@/components/chat/message-content";
import { PresenceAvatar, shortTime } from "@/components/chat/presence-avatar";
import { messagePreview } from "@/components/chat/chat-provider";
import type { ChatMessage } from "@/components/chat/types";

type Person = { id: string; name: string; email: string; active: boolean };
type AuditConversation = {
  id: string;
  kind: "DIRECT" | "GROUP";
  title: string | null;
  members: { id: string; name: string }[];
  messageCount: number;
  lastMessageAt: string;
  lastMessage: ChatMessage | null;
};
type AuditDetail = {
  id: string;
  kind: "DIRECT" | "GROUP";
  title: string | null;
  createdAt: string;
  members: { id: string; name: string; email: string; role: string; joinedAt: string }[];
  messages: ChatMessage[];
};
type SearchHit = ChatMessage & { conversation: { id: string; kind: string; title: string | null; members: string[] } };

const convName = (c: { kind: string; title: string | null; members: { name: string }[] | string[] }) =>
  c.kind === "GROUP" ? (c.title ?? "Grupo") : c.members.map((m) => (typeof m === "string" ? m : m.name)).join(" ↔ ");

/**
 * Auditoría del chat: el Administrador ve todas las conversaciones, incluidos los mensajes eliminados.
 * Abrir una conversación o buscar en los mensajes queda registrado en la bitácora de Auditoría.
 */
export function ChatAuditPage() {
  useDocumentTitle("Auditoría del chat");
  const [userId, setUserId] = React.useState("");
  const [kind, setKind] = React.useState("");
  const [q, setQ] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [selected, setSelected] = React.useState<string | null>(null);

  const { data: people } = useQuery({ queryKey: ["chat-audit", "people"], queryFn: () => api.get<Person[]>("/chat-audit/people") });
  const { data: conversations, isLoading } = useQuery({
    queryKey: ["chat-audit", "conversations", userId, kind, q],
    queryFn: () => api.get<AuditConversation[]>(`/chat-audit/conversations${qs({ userId, kind, q })}`),
  });
  const { data: hits, isFetching: searching } = useQuery({
    queryKey: ["chat-audit", "search", search, userId],
    queryFn: () => api.get<SearchHit[]>(`/chat-audit/search${qs({ q: search, userId })}`),
    enabled: search.trim().length >= 2,
  });

  return (
    <>
      <PageHeader
        title="Auditoría del chat"
        description="Todas las conversaciones del chat del portal, con los mensajes eliminados incluidos. Cada conversación que abras queda registrada en Auditoría."
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <NativeSelect value={userId} onChange={(e) => setUserId(e.target.value)} className="w-auto min-w-56" aria-label="Persona">
          <option value="">Todas las personas</option>
          {people?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.active ? "" : " (inactivo)"}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect value={kind} onChange={(e) => setKind(e.target.value)} className="w-auto" aria-label="Tipo">
          <option value="">Uno a uno y grupos</option>
          <option value="DIRECT">Solo uno a uno</option>
          <option value="GROUP">Solo grupos</option>
        </NativeSelect>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar por nombre de grupo o persona" className="w-64" />
        <form
          className="relative ml-auto"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(new FormData(e.currentTarget).get("s") as string);
            setSelected(null);
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input name="s" placeholder="Buscar texto en los mensajes (Enter)" className="w-72 pl-9" />
        </form>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(300px,380px)_1fr]">
        <Card className="flex max-h-[calc(100vh-16rem)] min-h-96 flex-col overflow-hidden">
          {search.trim().length >= 2 ? (
            <>
              <div className="flex items-center justify-between border-b px-4 py-2.5">
                <p className="text-13 font-medium">Resultados para «{search}»</p>
                <button type="button" className="text-xs text-brand hover:underline" onClick={() => setSearch("")}>
                  Ver conversaciones
                </button>
              </div>
              <ul className="flex-1 divide-y overflow-y-auto">
                {searching && <li className="p-6 text-center"><Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" /></li>}
                {hits?.map((h) => (
                  <li key={h.id}>
                    <button type="button" onClick={() => setSelected(h.conversation.id)} className={cn("grid w-full gap-1 px-4 py-2.5 text-left hover:bg-accent", selected === h.conversation.id && "bg-accent")}>
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="flex-1 truncate">{convName(h.conversation)}</span>
                        {formatDateTime(h.createdAt)}
                      </span>
                      <span className="text-13">
                        <span className="font-medium">{h.senderName}: </span>
                        {h.body}
                      </span>
                      {h.deleted && <Badge variant="danger" className="justify-self-start">Eliminado por quien lo envió</Badge>}
                    </button>
                  </li>
                ))}
                {hits && !hits.length && !searching && <li className="p-6 text-center text-13 text-muted-foreground">Sin coincidencias.</li>}
              </ul>
            </>
          ) : (
            <>
              <div className="border-b px-4 py-2.5 text-13 font-medium">{conversations ? `${conversations.length} conversaciones` : "Conversaciones"}</div>
              <ul className="flex-1 divide-y overflow-y-auto">
                {isLoading && <li className="p-6 text-center"><Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" /></li>}
                {conversations?.map((c) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => setSelected(c.id)} className={cn("flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-accent", selected === c.id && "bg-accent")}>
                      <PresenceAvatar name={convName(c)} group={c.kind === "GROUP"} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className="flex-1 truncate text-13 font-medium">{convName(c)}</span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">{shortTime(c.lastMessageAt)}</span>
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {c.lastMessage ? `${c.lastMessage.senderName ? `${c.lastMessage.senderName.split(" ")[0]}: ` : ""}${c.lastMessage.deleted ? `(eliminado) ${c.lastMessage.body}` : messagePreview(c.lastMessage)}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{c.messageCount}</span>
                    </button>
                  </li>
                ))}
                {conversations && !conversations.length && <li className="p-6 text-center text-13 text-muted-foreground">No hay conversaciones con ese filtro.</li>}
              </ul>
            </>
          )}
        </Card>

        {selected ? (
          <Transcript id={selected} people={people ?? []} />
        ) : (
          <EmptyState icon={MessagesSquare} title="Elige una conversación" description="Verás todos sus mensajes, archivos, encuestas, llamadas y partidas, incluidos los que se eliminaron." />
        )}
      </div>
    </>
  );
}

function Transcript({ id, people }: { id: string; people: Person[] }) {
  const { data, isLoading } = useQuery({ queryKey: ["chat-audit", "conversation", id], queryFn: () => api.get<AuditDetail>(`/chat-audit/conversations/${id}`) });
  const nameOf = (uid: string) => people.find((p) => p.id === uid)?.name ?? "Alguien";
  if (isLoading || !data)
    return (
      <Card className="grid min-h-96 place-items-center">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </Card>
    );
  const deleted = data.messages.filter((m) => m.deleted).length;
  return (
    <Card className="flex max-h-[calc(100vh-16rem)] min-h-96 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-5 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{convName(data)}</p>
          <p className="text-xs text-muted-foreground">
            {data.kind === "GROUP" ? "Grupo" : "Uno a uno"} · creado el {formatDateTime(data.createdAt)} · {data.messages.length} mensajes
            {deleted > 0 && ` · ${deleted} eliminados`}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <Eye className="size-3.5" /> Esta revisión quedó registrada
        </span>
      </div>
      <div className="flex items-center gap-2 border-b bg-surface/60 px-5 py-2 text-xs text-muted-foreground">
        <Users className="size-3.5 shrink-0" />
        <span className="truncate">{data.members.map((m) => `${m.name}${m.role === "OWNER" ? " (creador)" : ""}`).join(", ") || "Sin integrantes actuales"}</span>
      </div>
      <ol className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {data.messages.map((m) => (
          <li key={m.id} className={cn("grid gap-1", m.deleted && "rounded-lg bg-destructive/5 p-2 ring-1 ring-destructive/20")}>
            <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
              <span className="font-semibold">{m.kind === "SYSTEM" ? "Sistema" : (m.senderName ?? "Persona eliminada")}</span>
              <span className="text-muted-foreground tabular-nums">{formatDateTime(m.createdAt)}</span>
              {m.deleted && (
                <Badge variant="danger">
                  <ShieldCheck /> Eliminado {m.deletedAt ? formatDateTime(m.deletedAt) : ""}
                </Badge>
              )}
            </div>
            <div className={cn("max-w-2xl text-13", m.kind === "SYSTEM" && "text-muted-foreground italic")}>
              {m.kind === "BUZZ" ? (
                <BuzzLine m={m} viewerId="" />
              ) : m.kind === "CALL" ? (
                <CallLine m={m} viewerId="" />
              ) : (
                <div className="inline-block rounded-xl bg-muted px-3 py-2">
                  <MessageBody m={m} mine={false} viewerId="" readOnly nameOf={nameOf} />
                </div>
              )}
            </div>
          </li>
        ))}
        {!data.messages.length && <li className="text-center text-13 text-muted-foreground">Sin mensajes.</li>}
      </ol>
    </Card>
  );
}
