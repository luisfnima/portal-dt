import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { MessageCircle, Phone, Video, Zap } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CHAT_KEYS, useChat } from "@/components/chat/chat-provider";
import { useCalls } from "@/components/chat/calls";
import { STATUS_META, type ChatContact, type Presence } from "@/components/chat/types";

export type Person = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  area: string | null;
  position: string | null;
  supervisorId: string | null;
  hireDate: string | null;
  role: { key: string; name: string; color: string };
  level: number;
  site: { id: string; name: string } | null;
  reports: number;
  presence: Presence;
};

export type PersonProfile = Person & {
  bio: string;
  skills: string[];
  birthday: string | null;
  joinedPortalAt: string;
  chain: Person[];
  team: Person[];
  kudos: { id: string; title: string; body: string; from: { id: string; name: string } | null; at: string }[];
  activity: { kind: "post" | "kudos-given" | "kudos-received"; text: string; at: string }[];
  stats: { kudos: number; posts: number; comments: number; reports: number };
};

export const PEOPLE_KEY = ["people"];

/**
 * Todo el personal. La presencia (conectado, estado, foto) se toma en vivo de los contactos del chat,
 * que se actualizan por el WebSocket: así las listas no necesitan recargarse.
 */
export function usePeople() {
  const { contactsById, userId, me } = useChat();
  const query = useQuery({ queryKey: PEOPLE_KEY, queryFn: () => api.get<Person[]>("/people"), staleTime: 60_000 });
  const data = React.useMemo(
    () =>
      query.data?.map((p) => {
        if (p.id === userId && me) return { ...p, presence: { ...p.presence, avatarUrl: me.profile.avatarUrl, mood: me.profile.mood, nowPlaying: me.profile.nowPlaying } };
        const live = contactsById.get(p.id)?.presence;
        return live ? { ...p, presence: live } : p;
      }),
    [query.data, contactsById, userId, me],
  );
  return { ...query, data };
}

/** Presencia en vivo de una persona (de los contactos del chat) */
export function useLivePresence(id: string, fallback?: Presence): Presence | undefined {
  const { contactsById, userId, me } = useChat();
  if (id === userId && fallback && me) return { ...fallback, avatarUrl: me.profile.avatarUrl, mood: me.profile.mood, nowPlaying: me.profile.nowPlaying, status: me.profile.status === "INVISIBLE" ? "OFFLINE" : me.profile.status, online: me.profile.status !== "INVISIBLE" };
  return contactsById.get(id)?.presence ?? fallback;
}

/** Nivel jerárquico → nombre del grupo en el organigrama */
export const LEVEL_LABEL: Record<number, string> = { 0: "Dirección y administración", 1: "Supervisión", 2: "Áreas de soporte", 3: "Asesores" };

export function RoleBadge({ role, className }: { role: Person["role"]; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-muted-foreground", className)}>
      <span className="size-1.5 rounded-full" style={{ background: role.color }} />
      {role.name}
    </span>
  );
}

export function StatusLine({ presence, className }: { presence: Presence; className?: string }) {
  const meta = STATUS_META[presence.status];
  const extra = presence.nowPlaying ? `🎵 ${presence.nowPlaying}` : presence.mood;
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground", className)}>
      <span className={cn("size-2 shrink-0 rounded-full", meta.dot)} />
      <span className="shrink-0">{meta.label}</span>
      {extra && <span className="truncate">· {extra}</span>}
    </span>
  );
}

/** Mensaje, llamada, videollamada y zumbido a una persona, desde cualquier pantalla */
export function usePersonActions() {
  const { openDirect, userId } = useChat();
  const { startCall, busy } = useCalls();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const conversationWith = async (personId: string) => {
    try {
      return (await api.post<{ id: string }>("/chat/conversations/direct", { userId: personId })).id;
    } catch (e) {
      toast.error((e as Error).message);
      return undefined;
    }
  };

  return {
    isMe: (id: string) => id === userId,
    inCall: busy,
    message: (id: string) => void openDirect(id),
    /** Lleva a la sección Chat con la conversación abierta */
    messageInChat: async (id: string) => {
      const conv = await conversationWith(id);
      if (conv) navigate(`/app/chat?c=${conv}`);
    },
    call: async (person: { id: string; name: string }, media: "audio" | "video") => {
      const conv = await conversationWith(person.id);
      if (conv) startCall(conv, media, person);
    },
    buzz: async (id: string) => {
      const conv = await conversationWith(id);
      if (!conv) return;
      try {
        await api.post(`/chat/conversations/${conv}/buzz`);
        toast.success("Zumbido enviado ⚡");
        qc.invalidateQueries({ queryKey: CHAT_KEYS.conversations });
      } catch (e) {
        toast.error((e as Error).message);
      }
    },
  };
}

/** Botones de contacto: compactos (solo iconos) o completos */
export function PersonActions({ person, compact, className }: { person: Pick<Person, "id" | "name">; compact?: boolean; className?: string }) {
  const a = usePersonActions();
  if (a.isMe(person.id)) return null;
  if (compact) {
    return (
      <div className={cn("flex items-center gap-1", className)}>
        <Button size="sm" className="h-8" onClick={() => a.message(person.id)}>
          <MessageCircle /> Mensaje
        </Button>
        <Button size="icon-sm" variant="outline" aria-label={`Llamar a ${person.name}`} title="Llamada de voz" disabled={a.inCall} onClick={() => a.call(person, "audio")}>
          <Phone />
        </Button>
      </div>
    );
  }
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <Button onClick={() => a.messageInChat(person.id)}>
        <MessageCircle /> Enviar mensaje
      </Button>
      <Button variant="outline" disabled={a.inCall} onClick={() => a.call(person, "audio")}>
        <Phone /> Llamar
      </Button>
      <Button variant="outline" disabled={a.inCall} onClick={() => a.call(person, "video")}>
        <Video /> Videollamada
      </Button>
      <Button variant="outline" className="text-brand hover:text-brand" onClick={() => a.buzz(person.id)} title="Enviar un zumbido">
        <Zap className="fill-current" /> Zumbido
      </Button>
    </div>
  );
}

/** Portada de perfil: rojo de marca con el isotipo de fondo */
export function ProfileCover({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <div className={cn("relative overflow-hidden bg-brand", className)}>
      <img src="/isotipo-dark.png" alt="" aria-hidden className="absolute -top-10 -right-8 size-40 opacity-[0.16] mix-blend-luminosity" />
      <span aria-hidden className="absolute -bottom-16 -left-10 size-40 rounded-full border-[18px] border-white/[0.07]" />
      {children}
    </div>
  );
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "15 de marzo" a partir de "03-15" */
export const birthdayLabel = (mmdd: string) => `${Number(mmdd.slice(3, 5))} de ${MONTHS[Number(mmdd.slice(0, 2)) - 1]}`;

/** Tiempo en la empresa: "2 años y 3 meses", "8 meses", "Recién llegado" */
export function tenure(from: string | null) {
  if (!from) return null;
  const start = new Date(from);
  const now = new Date();
  let months = (now.getFullYear() - start.getFullYear()) * 12 + now.getMonth() - start.getMonth();
  if (now.getDate() < start.getDate()) months--;
  if (months < 1) return "Recién llegado";
  const y = Math.floor(months / 12);
  const m = months % 12;
  const ys = y ? `${y} ${y === 1 ? "año" : "años"}` : "";
  const ms = m ? `${m} ${m === 1 ? "mes" : "meses"}` : "";
  return [ys, ms].filter(Boolean).join(" y ");
}

export type { ChatContact };
