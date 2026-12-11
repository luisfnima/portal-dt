import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Hash, Plus } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { cn, timeAgo } from "@/lib/utils";
import { CHAT_KEYS, useChat } from "./chat-provider";
import { CHANNELS_KEY, NewGroupDialog } from "./dialogs";
import type { Channel } from "./types";

/** Canales abiertos de la empresa: los míos para abrir y el resto para unirme */
export function ChannelList({ q, onOpen }: { q: string; onOpen?: (conversationId: string) => void }) {
  const { openConversation, subscribe } = useChat();
  const open = onOpen ?? openConversation;
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: CHANNELS_KEY, queryFn: () => api.get<Channel[]>("/chat/channels"), staleTime: 60_000 });
  const [creating, setCreating] = React.useState(false);
  const [joining, setJoining] = React.useState<string | null>(null);

  // Un canal nuevo o con gente nueva: se refresca la lista
  React.useEffect(() => subscribe((e) => e.type === "conversation.updated" && qc.invalidateQueries({ queryKey: CHANNELS_KEY })), [subscribe, qc]);

  const join = async (c: Channel) => {
    if (c.joined) return open(c.id);
    setJoining(c.id);
    try {
      await api.post(`/chat/channels/${c.id}/join`);
      await Promise.all([qc.invalidateQueries({ queryKey: CHAT_KEYS.conversations }), qc.invalidateQueries({ queryKey: CHANNELS_KEY })]);
      toast.success(`Te uniste a #${c.title}`);
      open(c.id);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setJoining(null);
    }
  };

  const term = q.trim().toLowerCase();
  const list = (data ?? []).filter((c) => `${c.title} ${c.description}`.toLowerCase().includes(term));
  const mine = list.filter((c) => c.joined);
  const others = list.filter((c) => !c.joined);

  return (
    <div>
      <div className="flex items-center gap-2 px-3 py-2.5">
        <p className="flex-1 text-xs text-muted-foreground">Grupos abiertos por campaña, sede o tema. Únete sin que te agreguen.</p>
        <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={() => setCreating(true)}>
          <Plus /> Crear canal
        </Button>
      </div>
      {isLoading ? (
        <p className="p-6 text-center text-13 text-muted-foreground">Cargando canales…</p>
      ) : !list.length ? (
        <div className="grid justify-items-center gap-2 p-8 text-center">
          <Hash className="size-8 text-muted-foreground/50" />
          <p className="text-13 text-muted-foreground">{q ? "Ningún canal coincide." : "Aún no hay canales. Crea el primero, por ejemplo #general."}</p>
        </div>
      ) : (
        <>
          <Group title={`Mis canales (${mine.length})`} channels={mine} onJoin={join} joining={joining} />
          <Group title={`Descubrir (${others.length})`} channels={others} onJoin={join} joining={joining} />
        </>
      )}
      <NewGroupDialog open={creating} onOpenChange={setCreating} channel />
    </div>
  );
}

function Group({ title, channels, onJoin, joining }: { title: string; channels: Channel[]; onJoin: (c: Channel) => void; joining: string | null }) {
  if (!channels.length) return null;
  return (
    <div>
      <p className="sticky top-0 z-[1] bg-background/95 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase backdrop-blur">{title}</p>
      <ul>
        {channels.map((c) => (
          <li key={c.id}>
            <div className="flex items-center gap-3 px-3 py-2 transition-colors hover:bg-accent">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand">
                <Hash className="size-4" />
              </span>
              <button type="button" onClick={() => onJoin(c)} className="min-w-0 flex-1 text-left">
                <p className="truncate text-13 font-semibold">{c.title}</p>
                <p className="truncate text-xs text-muted-foreground">{c.description || `${c.memberCount} ${c.memberCount === 1 ? "integrante" : "integrantes"} · activo ${timeAgo(c.lastMessageAt)}`}</p>
              </button>
              <Button size="sm" variant={c.joined ? "ghost" : "outline"} className={cn("h-7 shrink-0 px-2.5 text-xs", c.joined && "text-muted-foreground")} loading={joining === c.id} onClick={() => onJoin(c)}>
                {c.joined ? "Abrir" : "Unirme"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
