import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Cake, LayoutGrid, Megaphone, MessageCircle, Network, Star, Users } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/auth";
import { useDocumentTitle } from "@/providers/branding";
import type { Announcement, PortalModule, ZonePost } from "@/lib/types";
import { ModuleIcon, moduleTint } from "@/lib/icons";
import { groupBySection, useMyModules, useOpenModule } from "@/lib/modules";
import { EmptyState } from "@/components/page";
import { Badge, Card, Skeleton } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { cn, timeAgo } from "@/lib/utils";
import { conversationName, messagePreview, useChat, useConversations } from "@/components/chat/chat-provider";
import { PresenceAvatar } from "@/components/chat/presence-avatar";
import { STATUS_META } from "@/components/chat/types";
import { usePeople, type Person } from "./people/shared";

const ZONE_EMOJI: Record<string, string> = { KUDOS: "🏆", POLL: "📊", EVENT: "📅", CHALLENGE: "🎯", NEWS: "📰", PHOTO: "📸" };
import { LEVEL } from "./announcement-card";

const greeting = () => {
  const h = Number(new Intl.DateTimeFormat("es-PE", { hour: "numeric", hour12: false, timeZone: "America/Lima" }).format(new Date()));
  return h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
};

const today = () => new Intl.DateTimeFormat("es-PE", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Lima" }).format(new Date());

function useToggleFavorite() {
  const qc = useQueryClient();
  return async (m: PortalModule) => {
    // Cambio optimista: la estrella responde al instante
    qc.setQueryData<PortalModule[]>(["portal", "modules"], (prev) => prev?.map((x) => (x.id === m.id ? { ...x, favorite: !m.favorite } : x)));
    try {
      await api.put(`/portal/modules/${m.key}/favorite`, { favorite: !m.favorite });
    } catch (err) {
      toast.error((err as Error).message);
      qc.invalidateQueries({ queryKey: ["portal", "modules"] });
    }
  };
}

/** Bloque con foto de un módulo. Sin foto se dibuja con la identidad de marca (negro, icono e isotipo). */
function ModuleTile({ m }: { m: PortalModule }) {
  const open = useOpenModule();
  const toggleFavorite = useToggleFavorite();
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => open(m)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open(m);
        }
      }}
      aria-label={`Abrir ${m.name}`}
      className="group relative isolate flex aspect-[4/3] cursor-pointer flex-col justify-end overflow-hidden rounded-2xl bg-[#0A0A0A] text-white shadow-xs outline-none transition-shadow hover:shadow-lg focus-visible:ring-3 focus-visible:ring-ring/60"
    >
      {m.imageUrl ? (
        <img src={m.imageUrl} alt="" loading="lazy" className="absolute inset-0 -z-10 size-full object-cover transition-transform duration-500 group-hover:scale-[1.04]" />
      ) : (
        <>
          <img src="/isotipo-dark.png" alt="" aria-hidden className="absolute -top-8 -right-10 -z-10 size-56 opacity-[0.07]" />
          <span className="absolute top-1/2 right-8 -z-10 -translate-y-1/2 opacity-90" style={{ color: moduleTint(m.color) ?? "#ffffff" }}>
            <ModuleIcon name={m.icon} className="size-20 stroke-[1.25]" />
          </span>
        </>
      )}
      {/* Velo oscuro para que el texto se lea sobre cualquier foto */}
      {m.imageUrl && <span aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-black/85 via-black/35 to-black/5" />}

      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
        <span className="flex size-9 items-center justify-center rounded-xl bg-white/15 backdrop-blur-sm">
          <ModuleIcon name={m.icon} className="size-4" />
        </span>
        <div className="flex items-center gap-1.5">
          {m.badge && <Badge className="bg-brand text-white">{m.badge}</Badge>}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(m);
            }}
            className={cn(
              "flex size-9 items-center justify-center rounded-xl backdrop-blur-sm transition-all",
              m.favorite ? "bg-white text-brand" : "bg-white/15 text-white opacity-0 group-hover:opacity-100 hover:bg-white/25 focus-visible:opacity-100",
            )}
            aria-label={m.favorite ? "Quitar de favoritos" : "Agregar a favoritos"}
            aria-pressed={m.favorite}
          >
            <Star className={cn("size-4", m.favorite && "fill-current")} />
          </button>
        </div>
      </div>

      <div className="grid gap-1 p-5">
        <h3 className="text-lg leading-tight font-semibold tracking-tight">{m.name}</h3>
        {m.description && <p className="line-clamp-2 text-13 leading-relaxed text-white/75">{m.description}</p>}
        <span className="mt-2 flex items-center gap-1.5 text-13 font-medium text-white/90">
          Abrir
          {m.type === "LINK" ? (
            <ArrowUpRight className="size-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          ) : (
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
          )}
        </span>
      </div>
    </div>
  );
}

function QuickChip({ m }: { m: PortalModule }) {
  const open = useOpenModule();
  return (
    <button
      type="button"
      onClick={() => open(m)}
      className="flex shrink-0 items-center gap-2.5 rounded-full border bg-card py-1.5 pr-4 pl-1.5 text-13 font-medium shadow-xs transition-colors hover:bg-accent"
    >
      {m.imageUrl ? (
        <img src={m.imageUrl} alt="" className="size-7 rounded-full object-cover" />
      ) : (
        <span className="flex size-7 items-center justify-center rounded-full bg-[#0A0A0A] text-white">
          <ModuleIcon name={m.icon} className="size-3.5" />
        </span>
      )}
      {m.name}
      {m.favorite && <Star className="size-3.5 fill-current text-brand" />}
    </button>
  );
}

function AnnouncementStrip({ items, allKey }: { items: Announcement[]; allKey?: string }) {
  const [a, ...rest] = items;
  if (!a) return null;
  const level = LEVEL[a.level];
  return (
    <div className={cn("grid gap-2 rounded-xl border bg-card px-4 py-3 shadow-xs sm:flex sm:items-center sm:gap-3", a.level === "URGENT" && "border-destructive/40 bg-destructive/[0.04]")}>
      <div className="flex shrink-0 items-center gap-2">
        <Megaphone className="size-4 shrink-0 text-brand" />
        <Badge variant={level.variant}>
          <level.icon /> {level.label}
        </Badge>
      </div>
      <p className="line-clamp-3 min-w-0 flex-1 text-13 sm:line-clamp-2">
        <span className="font-semibold">{a.title}.</span> <span className="text-muted-foreground">{a.body}</span>
      </p>
      {allKey && (
        <Link to={`/app/m/${allKey}`} className="shrink-0 text-13 font-medium text-brand hover:underline">
          {rest.length ? `Ver los ${rest.length + 1} comunicados` : "Ver comunicados"}
        </Link>
      )}
    </div>
  );
}

type Celebrations = {
  birthdays: { person: Person; date: string; inDays: number }[];
  anniversaries: { person: Person; years: number; inDays: number }[];
  newcomers: { person: Person; sinceDays: number }[];
};

const whenLabel = (inDays: number) => (inDays === 0 ? "Hoy" : inDays === 1 ? "Mañana" : `En ${inDays} días`);

/** Inicio del espacio de trabajo: novedades, herramientas y, al costado, la gente (quién está, celebraciones, chats, equipo) */
export function HomePage() {
  useDocumentTitle("Inicio");
  const { user } = useAuth();
  const { data: modules, isLoading } = useMyModules();
  const { data: welcome } = useQuery({ queryKey: ["settings", "app"], queryFn: () => api.get<{ welcomeMessage: string }>("/settings/app") });
  const { data: announcements } = useQuery({ queryKey: ["portal", "announcements"], queryFn: () => api.get<Announcement[]>("/portal/announcements") });

  const list = modules ?? [];
  const quick = [...list.filter((m) => m.favorite), ...list.filter((m) => !m.favorite && m.uses30d > 0).sort((a, b) => b.uses30d - a.uses30d)].slice(0, 6);
  const allAnnouncements = list.find((m) => m.internalKey === "comunicados")?.key;
  const zoneModule = list.find((m) => m.internalKey === "zona");
  const firstName = user?.name.split(" ")[0];

  return (
    <div className="grid gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <p className="text-13 text-muted-foreground first-letter:uppercase">{today()}</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">
            {greeting()}, {firstName}
          </h1>
          {welcome?.welcomeMessage && <p className="max-w-2xl text-sm text-muted-foreground">{welcome.welcomeMessage}</p>}
        </div>
        {user && (
          <div className="flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-13 shadow-xs">
            <span className="size-2 rounded-full" style={{ background: user.role.color }} />
            <span className="font-medium">{user.role.name}</span>
            {user.area && <span className="text-muted-foreground">· {user.area}</span>}
          </div>
        )}
      </div>

      {announcements && announcements.length > 0 && <AnnouncementStrip items={announcements} allKey={allAnnouncements} />}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 gap-8">
          {quick.length > 0 && (
            <section className="grid gap-2.5">
              <h2 className="text-13 font-medium text-muted-foreground">Accesos rápidos</h2>
              <div className="scrollbar-none -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                {quick.map((m) => (
                  <QuickChip key={m.id} m={m} />
                ))}
              </div>
            </section>
          )}

          {zoneModule && <ZoneFeed moduleKey={zoneModule.key} />}

          {isLoading ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="aspect-[4/3] rounded-2xl" />
              ))}
            </div>
          ) : list.length ? (
            groupBySection(list).map(({ section, items }) => (
              <section key={section} className="grid gap-3">
                <div className="flex items-baseline gap-3">
                  <h2 className="text-base font-semibold tracking-tight">{section}</h2>
                  <span className="text-13 text-muted-foreground tabular-nums">{items.length}</span>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                  {items.map((m) => (
                    <ModuleTile key={m.id} m={m} />
                  ))}
                </div>
              </section>
            ))
          ) : (
            <EmptyState icon={LayoutGrid} title="Aún no tienes módulos asignados" description="Pide al administrador que te habilite las herramientas que necesitas." />
          )}
        </div>

        <aside className="grid gap-5 xl:sticky xl:top-24">
          <MeCard />
          <OnlineNow />
          <CelebrationsCard />
          <RecentChats />
          <MyTeam />
        </aside>
      </div>
    </div>
  );
}

function SideCard({ title, icon: Icon, action, children }: { title: string; icon: React.ElementType; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center gap-2">
        <Icon className="size-4 text-brand" />
        <h2 className="flex-1 text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  );
}

const SeeAll = ({ to, children = "Ver todo" }: { to: string; children?: React.ReactNode }) => (
  <Link to={to} className="text-xs font-medium text-muted-foreground hover:text-brand">
    {children}
  </Link>
);

/** Mi tarjeta: foto, cargo y estado del chat (se cambia desde la bolita) */
function MeCard() {
  const { user } = useAuth();
  const { me } = useChat();
  const { setPanelOpen } = useChat();
  if (!user || !me) return null;
  const status = me.profile.status === "INVISIBLE" ? "INVISIBLE" : me.profile.status;
  return (
    <Card className="overflow-hidden">
      <div className="relative h-14 overflow-hidden bg-[#0A0A0A]">
        <img src="/isotipo-dark.png" alt="" aria-hidden className="absolute -top-6 -right-4 size-24 opacity-[0.08]" />
      </div>
      <div className="-mt-7 px-4">
        <PresenceAvatar name={user.name} avatarUrl={me.profile.avatarUrl} status={status} size="lg" className="[&>img]:ring-4 [&>img]:ring-card [&>span:first-child]:ring-4 [&>span:first-child]:ring-card" />
      </div>
      <div className="grid gap-0.5 px-4 pt-2 pb-4">
        <div className="flex items-baseline gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold">{user.name}</p>
          <Link to={`/app/personas/${user.id}`} className="shrink-0 text-xs font-medium text-muted-foreground hover:text-brand">
            Ver mi perfil
          </Link>
        </div>
        <p className="truncate text-xs text-muted-foreground">{[user.position || user.role.name, user.area].filter(Boolean).join(" · ")}</p>
        <button type="button" onClick={() => setPanelOpen(true)} className="mt-2 inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs hover:bg-accent" title="Cambiar estado">
          <span className={cn("size-2 rounded-full", STATUS_META[status].dot)} />
          {STATUS_META[status].label}
          {me.profile.mood && <span className="max-w-40 truncate text-muted-foreground">· {me.profile.mood}</span>}
        </button>
      </div>
    </Card>
  );
}

function OnlineNow() {
  const { contactsById, openDirect } = useChat();
  const online = [...contactsById.values()].filter((c) => c.presence.online).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <SideCard title={`Conectados ahora · ${online.length}`} icon={Users} action={<SeeAll to="/app/personas">Personas</SeeAll>}>
      {online.length ? (
        <div className="flex flex-wrap gap-2.5">
          {online.slice(0, 14).map((c) => (
            <button key={c.id} type="button" onClick={() => void openDirect(c.id)} title={`${c.name} · ${c.position || c.role.name} — escribir`} className="rounded-full transition-transform hover:scale-105">
              <PresenceAvatar name={c.name} avatarUrl={c.presence.avatarUrl} status={c.presence.status} />
            </button>
          ))}
          {online.length > 14 && (
            <Link to="/app/personas" className="grid size-9 place-items-center rounded-full bg-muted text-xs font-semibold">
              +{online.length - 14}
            </Link>
          )}
        </div>
      ) : (
        <p className="text-13 text-muted-foreground">Nadie más está conectado ahora.</p>
      )}
    </SideCard>
  );
}

function CelebrationsCard() {
  const { data } = useQuery({ queryKey: ["people", "celebrations"], queryFn: () => api.get<Celebrations>("/people/celebrations"), staleTime: 10 * 60_000 });
  const { openDirect } = useChat();
  const { user } = useAuth();
  const rows = [
    ...(data?.birthdays ?? []).map((b) => ({ key: `b-${b.person.id}`, person: b.person, emoji: "🎂", text: `Cumpleaños · ${whenLabel(b.inDays)}`, today: b.inDays === 0 })),
    ...(data?.anniversaries ?? []).map((a) => ({ key: `a-${a.person.id}`, person: a.person, emoji: "🎉", text: `${a.years} ${a.years === 1 ? "año" : "años"} en DreamTeam · ${whenLabel(a.inDays)}`, today: a.inDays === 0 })),
    ...(data?.newcomers ?? []).map((n) => ({ key: `n-${n.person.id}`, person: n.person, emoji: "👋", text: `Se unió ${n.sinceDays === 0 ? "hoy" : n.sinceDays === 1 ? "ayer" : `hace ${n.sinceDays} días`}`, today: n.sinceDays === 0 })),
  ];
  if (!data) return null;
  return (
    <SideCard title="Celebraciones" icon={Cake}>
      {rows.length ? (
        <ul className="grid gap-1">
          {rows.slice(0, 6).map((r) => (
            <li key={r.key} className={cn("flex items-center gap-2.5 rounded-lg p-1.5", r.today && "bg-brand/[0.06]")}>
              <Link to={`/app/personas/${r.person.id}`} className="shrink-0">
                <PresenceAvatar name={r.person.name} avatarUrl={r.person.presence.avatarUrl} size="sm" />
              </Link>
              <div className="min-w-0 flex-1">
                <Link to={`/app/personas/${r.person.id}`} className="block truncate text-13 font-medium hover:text-brand">
                  {r.person.name}
                </Link>
                <p className={cn("truncate text-[11px]", r.today ? "font-medium text-brand" : "text-muted-foreground")}>
                  {r.emoji} {r.text}
                </p>
              </div>
              {r.today && r.person.id !== user?.id && (
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void openDirect(r.person.id)}>
                  Saludar
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-13 text-muted-foreground">Sin cumpleaños ni aniversarios esta semana.</p>
      )}
    </SideCard>
  );
}

function RecentChats() {
  const { userId, contactsById, openConversation } = useChat();
  const { data } = useConversations();
  const list = (data ?? []).slice(0, 4);
  return (
    <SideCard title="Chats recientes" icon={MessageCircle} action={<SeeAll to="/app/chat">Abrir chat</SeeAll>}>
      {list.length ? (
        <ul className="grid gap-0.5">
          {list.map((c) => {
            const otherId = c.kind === "DIRECT" ? c.members.find((m) => m.id !== userId)?.id : undefined;
            const other = otherId ? contactsById.get(otherId) : undefined;
            return (
              <li key={c.id}>
                <button type="button" onClick={() => openConversation(c.id)} className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-accent">
                  <PresenceAvatar name={conversationName(c, userId)} avatarUrl={other?.presence.avatarUrl} status={other?.presence.status} size="sm" group={c.kind === "GROUP"} />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-13", c.unread ? "font-semibold" : "font-medium")}>{conversationName(c, userId)}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{c.lastMessage ? messagePreview(c.lastMessage, userId) : "Sin mensajes"}</span>
                  </span>
                  {c.unread > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-brand px-1 text-[10px] leading-5 font-bold text-white">{c.unread}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-13 text-muted-foreground">Aún no tienes conversaciones. Escríbele a alguien desde Personas.</p>
      )}
    </SideCard>
  );
}

/** Supervisores ven a su equipo; el resto, a su jefe y a sus compañeros de equipo */
function MyTeam() {
  const { user } = useAuth();
  const { data: people } = usePeople();
  if (!user || !people) return null;
  const me = people.find((p) => p.id === user.id);
  const team = people.filter((p) => p.supervisorId === user.id);
  const boss = me?.supervisorId ? people.find((p) => p.id === me.supervisorId) : undefined;
  const peers = boss ? people.filter((p) => p.supervisorId === boss.id && p.id !== user.id) : [];
  if (!team.length && !boss) return null;
  const shown = team.length ? team : peers;
  const online = shown.filter((p) => p.presence.online).length;
  return (
    <SideCard title={team.length ? `Mi equipo · ${team.length}` : "Mi equipo"} icon={Network} action={<SeeAll to="/app/organigrama">Organigrama</SeeAll>}>
      {boss && (
        <Link to={`/app/personas/${boss.id}`} className="mb-2 flex items-center gap-2.5 rounded-lg border p-2 hover:bg-accent">
          <PresenceAvatar name={boss.name} avatarUrl={boss.presence.avatarUrl} status={boss.presence.status} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-13 font-medium">{boss.name}</span>
            <span className="block truncate text-[11px] text-muted-foreground">Mi supervisor(a) · {boss.position || boss.role.name}</span>
          </span>
        </Link>
      )}
      {shown.length > 0 && (
        <>
          <p className="mb-2 text-[11px] text-muted-foreground">
            {team.length ? "Reportan a ti" : "Compañeros de equipo"} · {online} {online === 1 ? "conectado" : "conectados"}
          </p>
          <div className="flex flex-wrap gap-2">
            {shown.slice(0, 12).map((p) => (
              <Link key={p.id} to={`/app/personas/${p.id}`} title={`${p.name} · ${p.position || p.role.name}`}>
                <PresenceAvatar name={p.name} avatarUrl={p.presence.avatarUrl} status={p.presence.status} size="sm" />
              </Link>
            ))}
          </div>
        </>
      )}
    </SideCard>
  );
}

/** Lo último de DreamZone (si la persona tiene el módulo) */
function ZoneFeed({ moduleKey }: { moduleKey: string }) {
  const { data: posts } = useQuery({ queryKey: ["zone", "posts", "home"], queryFn: () => api.get<ZonePost[]>("/zone/posts"), staleTime: 2 * 60_000, retry: false });
  const latest = (posts ?? []).filter((p) => p.active).slice(0, 3);
  if (!latest.length) return null;
  return (
    <section className="grid gap-3">
      <div className="flex items-baseline gap-3">
        <h2 className="text-base font-semibold tracking-tight">Novedades de DreamZone</h2>
        <Link to={`/app/m/${moduleKey}`} className="ml-auto text-13 font-medium text-brand hover:underline">
          Ver el muro
        </Link>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {latest.map((p) => (
          <Link key={p.id} to={`/app/m/${moduleKey}`} className="group flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs transition-shadow hover:shadow-md">
            {p.imageUrl ? (
              <img src={p.imageUrl} alt="" loading="lazy" className="aspect-[16/9] w-full object-cover" />
            ) : (
              <div className="relative grid aspect-[16/9] place-items-center overflow-hidden bg-[#0A0A0A] text-3xl">
                <img src="/isotipo-dark.png" alt="" aria-hidden className="absolute -right-6 -bottom-6 size-28 opacity-[0.08]" />
                {ZONE_EMOJI[p.kind] ?? "📣"}
              </div>
            )}
            <div className="grid flex-1 gap-1 p-3">
              <p className="line-clamp-2 text-13 font-semibold group-hover:text-brand">{p.title}</p>
              {p.body && <p className="line-clamp-2 text-xs text-muted-foreground">{p.body}</p>}
              <p className="mt-auto pt-1.5 text-[11px] text-muted-foreground">
                {p.author ?? "DreamTeam"} · {timeAgo(p.publishedAt)}
                {p.comments > 0 && ` · ${p.comments} comentarios`}
              </p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
