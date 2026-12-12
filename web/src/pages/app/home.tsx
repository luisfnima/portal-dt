import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Activity, ArrowRight, ArrowUpRight, Cake, CalendarDays, CalendarPlus, LayoutGrid, ListPlus, ListTodo, Megaphone, MessageCircle, MessageCirclePlus, Network, Plus, Star, UserSearch, Users, Video, Zap } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/auth";
import { useDocumentTitle } from "@/providers/branding";
import type { Announcement, PortalModule, ZonePost } from "@/lib/types";
import { ModuleIcon, moduleTint } from "@/lib/icons";
import { groupBySection, useMyModules, useOpenModule } from "@/lib/modules";
import { EmptyState } from "@/components/page";
import { Badge, Skeleton } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { cn, timeAgo } from "@/lib/utils";
import { conversationName, messagePreview, useChat, useConversations } from "@/components/chat/chat-provider";
import { PresenceAvatar } from "@/components/chat/presence-avatar";
import { usePeople, type Person } from "./people/shared";
import { PRIORITY_META, STATUS_LABEL, dueInfo, eventDay, eventTime, useMyTasks, useOverview, useUpcomingEvents } from "./workspace/data";
import { AreaChart, Meter, Panel } from "./workspace/ui";
import { EventRow } from "./calendar";
import { EventDialog } from "./calendar/event-dialogs";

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

/** Inicio del espacio de trabajo: cifras del día, actividad, agenda, tareas, novedades y la gente */
export function HomePage() {
  useDocumentTitle("Inicio");
  const { user } = useAuth();
  const { data: modules, isLoading } = useMyModules();
  const { data: welcome } = useQuery({ queryKey: ["settings", "app"], queryFn: () => api.get<{ welcomeMessage: string }>("/settings/app") });
  const { data: announcements } = useQuery({ queryKey: ["portal", "announcements"], queryFn: () => api.get<Announcement[]>("/portal/announcements") });
  const [eventOpen, setEventOpen] = React.useState(false);
  const navigate = useNavigate();

  const list = modules ?? [];
  const quick = [...list.filter((m) => m.favorite), ...list.filter((m) => !m.favorite && m.uses30d > 0).sort((a, b) => b.uses30d - a.uses30d)].slice(0, 6);
  const allAnnouncements = list.find((m) => m.internalKey === "comunicados")?.key;
  const zoneModule = list.find((m) => m.internalKey === "zona");
  const firstName = user?.name.split(" ")[0];

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <p className="text-13 text-muted-foreground first-letter:uppercase">{today()}</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">
            {greeting()}, {firstName}
          </h1>
          {welcome?.welcomeMessage && <p className="max-w-2xl text-sm text-muted-foreground">{welcome.welcomeMessage}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {user && (
            <span className="mr-1 hidden items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-13 sm:flex">
              <span className="size-2 rounded-full" style={{ background: user.role.color }} />
              <span className="font-medium">{user.position || user.role.name}</span>
              {user.area && <span className="text-muted-foreground">· {user.area}</span>}
            </span>
          )}
          <Button variant="outline" onClick={() => setEventOpen(true)}>
            <CalendarPlus /> Agendar
          </Button>
          <Button onClick={() => navigate("/app/tareas?nueva=1")}>
            <Plus /> Nueva tarea
          </Button>
        </div>
      </div>

      {announcements && announcements.length > 0 && <AnnouncementStrip items={announcements} allKey={allAnnouncements} />}

      <KpiRow />

      <div className="grid gap-6 lg:grid-cols-12">
        <ActivityPanel className="lg:col-span-8" />
        <QuickActions className="lg:col-span-4" zoneKey={zoneModule?.key} onSchedule={() => setEventOpen(true)} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
        <UpcomingPanel onSchedule={() => setEventOpen(true)} />
        <MyTasksPanel />
        <TeamUpdates zoneKey={zoneModule?.key} announcementsKey={allAnnouncements} announcements={announcements ?? []} />
      </div>

      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-4">
        <OnlineNow />
        <CelebrationsCard />
        <MyTeam />
        <RecentChats />
      </div>

      <section className="grid gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-base font-semibold tracking-tight">Tus herramientas</h2>
          <span className="text-13 text-muted-foreground tabular-nums">{list.length}</span>
        </div>
        {quick.length > 0 && (
          <div className="scrollbar-none -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {quick.map((m) => (
              <QuickChip key={m.id} m={m} />
            ))}
          </div>
        )}
        {isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="aspect-[4/3] rounded-2xl" />
            ))}
          </div>
        ) : list.length ? (
          groupBySection(list).map(({ section, items }) => (
            <div key={section} className="grid gap-3">
              <p className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">{section}</p>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {items.map((m) => (
                  <ModuleTile key={m.id} m={m} />
                ))}
              </div>
            </div>
          ))
        ) : (
          <EmptyState icon={LayoutGrid} title="Aún no tienes módulos asignados" description="Pide al administrador que te habilite las herramientas que necesitas." />
        )}
      </section>

      <EventDialog open={eventOpen} onOpenChange={setEventOpen} onSaved={(id) => navigate(`/app/calendario?evento=${id}`)} />
    </div>
  );
}

// ─── Cifras del día ───────────────────────────────────────────────────────────

function Kpi({ label, value, total, icon: Icon, meter, hint, to }: { label: string; value: React.ReactNode; total?: React.ReactNode; icon: React.ElementType; meter?: number; hint?: React.ReactNode; to?: string }) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-13 text-muted-foreground">{label}</p>
        <span className="grid size-8 place-items-center rounded-lg bg-muted text-muted-foreground transition-colors group-hover:bg-brand group-hover:text-white">
          <Icon className="size-4" />
        </span>
      </div>
      <p className="mt-1 text-[30px] leading-none font-semibold tracking-tight tabular-nums">
        {value}
        {total !== undefined && <span className="text-lg font-medium text-muted-foreground">/{total}</span>}
      </p>
      {meter !== undefined && <Meter value={meter} className="mt-4" />}
      {hint && <p className={cn("text-xs text-muted-foreground", meter === undefined ? "mt-4" : "mt-2")}>{hint}</p>}
    </>
  );
  const cls = "group flex flex-col rounded-2xl border bg-card p-5 shadow-xs transition-[border-color,box-shadow]";
  return to ? (
    <Link to={to} className={cn(cls, "hover:border-foreground/15 hover:shadow-md")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function KpiRow() {
  const { data } = useOverview();
  const { data: conversations } = useConversations();
  const { data: upcoming } = useUpcomingEvents();
  const unread = (conversations ?? []).reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);
  const unreadChats = (conversations ?? []).filter((c) => !c.muted && c.unread > 0).length;
  if (!data) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[136px] rounded-2xl" />
        ))}
      </div>
    );
  }
  const t = data.tasks;
  const next = upcoming?.find((e) => Date.parse(e.endsAt) >= Date.now());
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi label="Conectados ahora" value={data.online} total={data.people} icon={Users} meter={data.people ? (data.online / data.people) * 100 : 0} hint={`${Math.round(data.people ? (data.online / data.people) * 100 : 0)}% del equipo en línea`} to="/app/personas" />
      <Kpi
        label="Mis tareas pendientes"
        value={t.open}
        icon={ListTodo}
        meter={t.open + t.doneThisWeek ? (t.doneThisWeek / (t.open + t.doneThisWeek)) * 100 : 0}
        hint={t.overdue ? <span className="font-medium text-brand">{t.overdue} vencidas · revísalas hoy</span> : `${t.doneThisWeek} completadas esta semana`}
        to="/app/tareas"
      />
      <Kpi label="Mensajes sin leer" value={unread} icon={MessageCircle} hint={unread ? `En ${unreadChats} ${unreadChats === 1 ? "conversación" : "conversaciones"}` : "Estás al día"} to="/app/chat" />
      <Kpi
        label="Agenda de hoy"
        value={data.eventsToday}
        icon={CalendarDays}
        hint={next ? <span className="truncate">Próximo: {eventDay(next.startsAt) === "Hoy" ? eventTime(next).slice(0, 5) : eventDay(next.startsAt)} · {next.title}</span> : "Sin eventos próximos"}
        to="/app/calendario"
      />
    </div>
  );
}

function ActivityPanel({ className }: { className?: string }) {
  const { data } = useOverview();
  const series = (data?.activity ?? []).map((d) => ({ date: d.date, value: d.messages + d.tasks + d.posts }));
  const total = series.reduce((n, d) => n + d.value, 0);
  const dayFmt = new Intl.DateTimeFormat("es-PE", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <Panel
      title="Actividad de la semana"
      icon={Activity}
      className={className}
      action={<span className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">{total} acciones · 7 días</span>}
    >
      {data ? (
        <AreaChart
          data={series}
          height={190}
          detail={(i) => {
            const d = data.activity[i]!;
            return (
              <div className="grid gap-1">
                <p className="font-semibold first-letter:uppercase">{dayFmt.format(new Date(`${d.date}T12:00:00Z`))}</p>
                <p className="flex justify-between gap-4 text-muted-foreground">
                  Mensajes <span className="font-medium text-foreground tabular-nums">{d.messages}</span>
                </p>
                <p className="flex justify-between gap-4 text-muted-foreground">
                  Tareas completadas <span className="font-medium text-foreground tabular-nums">{d.tasks}</span>
                </p>
                <p className="flex justify-between gap-4 text-muted-foreground">
                  Publicaciones <span className="font-medium text-foreground tabular-nums">{d.posts}</span>
                </p>
              </div>
            );
          }}
        />
      ) : (
        <Skeleton className="h-[210px]" />
      )}
      <p className="mt-3 text-xs text-muted-foreground">Mensajes del chat, tareas completadas y publicaciones de toda la empresa. Solo cantidades: nunca el contenido.</p>
    </Panel>
  );
}

function QuickActions({ className, zoneKey, onSchedule }: { className?: string; zoneKey?: string; onSchedule: () => void }) {
  const navigate = useNavigate();
  const { setPanelOpen } = useChat();
  const actions: { label: string; icon: React.ElementType; run: () => void }[] = [
    { label: "Nuevo mensaje", icon: MessageCirclePlus, run: () => setPanelOpen(true) },
    { label: "Nueva tarea", icon: ListPlus, run: () => navigate("/app/tareas?nueva=1") },
    { label: "Agendar reunión", icon: CalendarPlus, run: onSchedule },
    { label: "Llamada grupal", icon: Video, run: () => navigate("/app/chat") },
    { label: "Buscar persona", icon: UserSearch, run: () => navigate("/app/personas") },
    zoneKey ? { label: "Publicar en DreamZone", icon: Megaphone, run: () => navigate(`/app/m/${zoneKey}`) } : { label: "Organigrama", icon: Network, run: () => navigate("/app/organigrama") },
  ];
  return (
    <Panel title="Acciones rápidas" icon={Zap} className={className}>
      <div className="grid grid-cols-2 gap-2.5">
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            onClick={a.run}
            className="flex min-h-[72px] flex-col items-start justify-between gap-2 rounded-xl bg-brand p-3 text-left text-13 font-semibold text-white shadow-[0_8px_20px_-12px_color-mix(in_oklab,var(--brand)_80%,transparent)] transition-[transform,background] hover:-translate-y-0.5 hover:bg-brand/90 active:translate-y-0"
          >
            <a.icon className="size-[18px]" />
            {a.label}
          </button>
        ))}
      </div>
    </Panel>
  );
}

function UpcomingPanel({ onSchedule }: { onSchedule: () => void }) {
  const { data } = useUpcomingEvents();
  const navigate = useNavigate();
  return (
    <Panel title="Próximas reuniones" icon={CalendarDays} action={<SeeAll to="/app/calendario">Calendario</SeeAll>}>
      {data?.length ? (
        <ul className="grid gap-2">
          {data.slice(0, 4).map((e) => (
            <EventRow key={e.id} e={e} showDay onOpen={() => navigate(`/app/calendario?evento=${e.id}`)} />
          ))}
        </ul>
      ) : data ? (
        <div className="grid justify-items-center gap-3 rounded-xl border border-dashed px-4 py-8 text-center">
          <p className="text-13 text-muted-foreground">No tienes reuniones próximas.</p>
          <Button size="sm" variant="outline" onClick={onSchedule}>
            <CalendarPlus /> Agendar una
          </Button>
        </div>
      ) : (
        <Skeleton className="h-40" />
      )}
    </Panel>
  );
}

function MyTasksPanel() {
  const { data } = useMyTasks();
  const navigate = useNavigate();
  return (
    <Panel title="Mis tareas" icon={ListTodo} action={<SeeAll to="/app/tareas">Tablero</SeeAll>}>
      {data?.length ? (
        <ul className="grid gap-1">
          {data.slice(0, 6).map((t) => {
            const due = dueInfo(t.dueDate);
            const prio = PRIORITY_META[t.priority];
            const steps = t.checklist.length;
            return (
              <li key={t.id}>
                <button type="button" onClick={() => navigate(`/app/tareas?tablero=${t.board.id}&tarea=${t.id}`)} className="grid w-full gap-1.5 rounded-xl px-2.5 py-2 text-left hover:bg-accent/60">
                  <span className="flex items-center gap-2">
                    <span className={cn("shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold", prio.className)}>{prio.label}</span>
                    <span className="truncate text-13 font-medium">{t.title}</span>
                  </span>
                  <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    <span className="truncate">
                      {t.board.name} · {STATUS_LABEL[t.status]}
                    </span>
                    {steps > 0 && <Meter value={(t.checklist.filter((c) => c.done).length / steps) * 100} className="w-14 shrink-0" />}
                    {due && <span className={cn("ml-auto shrink-0", due.overdue && "font-semibold text-brand", due.soon && "font-medium text-warning")}>{due.label}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : data ? (
        <div className="grid justify-items-center gap-3 rounded-xl border border-dashed px-4 py-8 text-center">
          <p className="text-13 text-muted-foreground">No tienes tareas asignadas.</p>
          <Button size="sm" variant="outline" onClick={() => navigate("/app/tareas")}>
            Ver tableros
          </Button>
        </div>
      ) : (
        <Skeleton className="h-40" />
      )}
    </Panel>
  );
}

/** Lo último de la empresa: comunicados y DreamZone */
function TeamUpdates({ zoneKey, announcementsKey, announcements }: { zoneKey?: string; announcementsKey?: string; announcements: Announcement[] }) {
  const { data: posts } = useQuery({ queryKey: ["zone", "posts", "home"], queryFn: () => api.get<ZonePost[]>("/zone/posts"), staleTime: 2 * 60_000, retry: false, enabled: !!zoneKey });
  const rows = [
    ...announcements.slice(0, 2).map((a) => ({ id: `a-${a.id}`, emoji: "📣", title: a.title, meta: `Comunicado · ${timeAgo(a.publishedAt)}`, to: announcementsKey ? `/app/m/${announcementsKey}` : undefined, image: null as string | null })),
    ...(posts ?? [])
      .filter((p) => p.active)
      .slice(0, 4)
      .map((p) => ({ id: `p-${p.id}`, emoji: ZONE_EMOJI[p.kind] ?? "📣", title: p.title, meta: `${p.author ?? "DreamTeam"} · ${timeAgo(p.publishedAt)}${p.comments ? ` · ${p.comments} comentarios` : ""}`, to: zoneKey ? `/app/m/${zoneKey}` : undefined, image: p.imageUrl })),
  ].slice(0, 5);
  return (
    <Panel title="Novedades del equipo" icon={Megaphone} action={zoneKey ? <SeeAll to={`/app/m/${zoneKey}`}>DreamZone</SeeAll> : undefined}>
      {rows.length ? (
        <ul className="grid gap-1">
          {rows.map((r) => {
            const inner = (
              <>
                {r.image ? <img src={r.image} alt="" className="size-10 shrink-0 rounded-lg object-cover" /> : <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-lg">{r.emoji}</span>}
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-13 font-medium">{r.title}</span>
                  <span className="truncate text-[11px] text-muted-foreground">{r.meta}</span>
                </span>
              </>
            );
            return (
              <li key={r.id}>
                {r.to ? (
                  <Link to={r.to} className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-accent/60">
                    {inner}
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 px-2 py-1.5">{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-13 text-muted-foreground">Sin novedades por ahora.</p>
      )}
    </Panel>
  );
}

function SideCard({ title, icon, action, children }: { title: string; icon: React.ElementType; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Panel title={title} icon={icon} action={action}>
      {children}
    </Panel>
  );
}

const SeeAll = ({ to, children = "Ver todo" }: { to: string; children?: React.ReactNode }) => (
  <Link to={to} className="text-xs font-medium text-muted-foreground hover:text-brand">
    {children}
  </Link>
);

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
