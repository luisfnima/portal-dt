import * as React from "react";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { PageSuspense } from "@/lib/lazy-page";
import {
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  FileClock,
  Home,
  KanbanSquare,
  LayoutDashboard,
  LayoutGrid,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Menu,
  Moon,
  Network,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  UserCog,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useAuth } from "@/providers/auth";
import type { Permission, PortalModule } from "@/lib/types";
import { ModuleIcon } from "@/lib/icons";
import { MODULE_SUBPAGES, SUBPAGE_PARAM, groupBySection, useMyModules, useOpenModule } from "@/lib/modules";
import { NoAccess } from "@/components/page";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BrandMark, Clocks, Isotipo } from "./brand";
import { UserMenu } from "./user-menu";
import { useTheme } from "@/providers/branding";
import { NotificationBell } from "./notification-bell";
import { useChat, useConversations } from "@/components/chat/chat-provider";
import { PresenceAvatar } from "@/components/chat/presence-avatar";
import { useWorkspaceLive } from "@/pages/app/workspace/data";

type AdminItem = { to: string; label: string; icon: LucideIcon; permission: Permission; end?: boolean };

/**
 * Administración del portal, en el orden en que se piensa: cómo se usa → quién entra → qué ve →
 * qué se publica → cómo se configura → qué pasó. Cada página exige su permiso.
 */
export const ADMIN_ITEMS: AdminItem[] = [
  { to: "/admin", label: "Uso del portal", icon: LayoutDashboard, permission: "dashboard.view", end: true },
  { to: "/admin/usuarios", label: "Usuarios", icon: UserCog, permission: "users.manage" },
  { to: "/admin/roles", label: "Roles y accesos", icon: ShieldCheck, permission: "roles.manage" },
  { to: "/admin/modulos", label: "Módulos", icon: LayoutGrid, permission: "modules.manage" },
  { to: "/admin/comunicados", label: "Publicar comunicados", icon: Megaphone, permission: "announcements.manage" },
  { to: "/admin/ia", label: "Inteligencia artificial", icon: Sparkles, permission: "settings.manage" },
  { to: "/admin/configuracion", label: "Configuración", icon: Settings, permission: "settings.manage" },
  { to: "/admin/auditoria", label: "Auditoría", icon: FileClock, permission: "audit.view" },
  { to: "/admin/chat-auditoria", label: "Auditoría del chat", icon: MessagesSquare, permission: "audit.view" },
];

const CRUMBS: Record<string, string> = {
  app: "Inicio",
  admin: "Administración",
  modulos: "Módulos",
  usuarios: "Usuarios",
  roles: "Roles y accesos",
  comunicados: "Publicar comunicados",
  auditoria: "Auditoría",
  "chat-auditoria": "Auditoría del chat",
  chat: "Chat",
  personas: "Personas",
  organigrama: "Organigrama",
  tareas: "Tareas",
  calendario: "Calendario",
  ia: "Inteligencia artificial",
  configuracion: "Configuración",
};

/** Bloquea una página de administración si falta el permiso */
export function PermissionGate({ permission, children }: { permission: Permission; children: React.ReactNode }) {
  const { can } = useAuth();
  if (can(permission)) return <>{children}</>;
  if (permission === "dashboard.view") {
    const first = ADMIN_ITEMS.find((i) => can(i.permission));
    if (first) return <Navigate to={first.to} replace />;
  }
  return <NoAccess message="Tu rol no tiene acceso a esta sección. Pide acceso a un administrador." />;
}

const navClass = (isActive: boolean) =>
  cn(
    "group flex h-9 items-center gap-3 rounded-lg px-3 text-13 font-medium transition-colors",
    isActive ? "bg-sidebar-accent text-white" : "text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-white",
  );

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="mb-1.5 px-3 text-[11px] font-medium tracking-wider text-sidebar-muted uppercase">{children}</p>;
}

function ModuleNavItem({ module, onNavigate }: { module: PortalModule; onNavigate?: () => void }) {
  const open = useOpenModule();
  const { pathname, search } = useLocation();
  const isActive = pathname === `/app/m/${module.key}`;
  const subpages = module.type === "INTERNAL" ? MODULE_SUBPAGES[module.internalKey ?? ""] : undefined;
  if (subpages?.length) {
    const currentSub = new URLSearchParams(search).get(SUBPAGE_PARAM) ?? subpages[0]!.key;
    return (
      <li>
        <button
          type="button"
          onClick={() => {
            open(module);
            onNavigate?.();
          }}
          className={cn(navClass(false), "w-full text-left", isActive && "text-white")}
          aria-expanded="true"
        >
          <ModuleIcon name={module.icon} className={cn("size-4", isActive ? "text-brand" : "text-sidebar-muted group-hover:text-sidebar-foreground")} />
          <span className="flex-1 truncate">{module.name}</span>
        </button>
        <ul className="mt-0.5 ml-5 grid gap-0.5 border-l border-sidebar-border pl-2">
          {subpages.map((s) => {
            const subActive = isActive && currentSub === s.key;
            return (
              <li key={s.key}>
                <Link
                  to={`/app/m/${module.key}?${SUBPAGE_PARAM}=${s.key}`}
                  onClick={onNavigate}
                  title={s.description}
                  aria-current={subActive ? "page" : undefined}
                  className={cn(navClass(subActive), "h-8 gap-2 px-2.5 text-[12.5px]")}
                >
                  <span className="flex-1 truncate">{s.label}</span>
                  {subActive && <span className="size-1.5 rounded-full bg-brand" />}
                </Link>
              </li>
            );
          })}
        </ul>
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        onClick={() => {
          open(module);
          onNavigate?.();
        }}
        className={cn(navClass(isActive), "w-full text-left")}
      >
        <ModuleIcon name={module.icon} className={cn("size-4", isActive ? "text-brand" : "text-sidebar-muted group-hover:text-sidebar-foreground")} />
        <span className="flex-1 truncate">{module.name}</span>
        {module.type === "LINK" ? (
          <ArrowUpRight className="size-3.5 text-sidebar-muted opacity-0 transition-opacity group-hover:opacity-100" />
        ) : (
          isActive && <span className="size-1.5 rounded-full bg-brand" />
        )}
      </button>
    </li>
  );
}

/** Espacio de trabajo: lo que todos usan a diario, antes de las herramientas */
export const WORKSPACE_ITEMS: { to: string; label: string; icon: LucideIcon; end?: boolean }[] = [
  { to: "/app", label: "Inicio", icon: Home, end: true },
  { to: "/app/chat", label: "Chat", icon: MessageCircle },
  { to: "/app/personas", label: "Personas", icon: Users },
  { to: "/app/tareas", label: "Tareas", icon: KanbanSquare },
  { to: "/app/calendario", label: "Calendario", icon: CalendarDays },
  { to: "/app/organigrama", label: "Organigrama", icon: Network },
];

function useUnreadChats() {
  const { data: conversations } = useConversations();
  return (conversations ?? []).reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);
}

const countLabel = (n: number) => (n > 99 ? "99+" : String(n));

/** Módulos y administración en lista: panel de Aplicaciones (escritorio) y menú completo (celular) */
function AppsList({ onNavigate, filter = "" }: { onNavigate?: () => void; filter?: string }) {
  const { can } = useAuth();
  const { data: modules } = useMyModules();
  const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const q = norm(filter.trim());
  const visible = (modules ?? []).filter((m) => !q || norm(`${m.name} ${m.section}`).includes(q));
  const admin = ADMIN_ITEMS.filter((i) => can(i.permission) && (!q || norm(i.label).includes(q)));
  return (
    <div className="space-y-5">
      {groupBySection(visible).map(({ section, items }) => (
        <div key={section}>
          <SectionTitle>{section}</SectionTitle>
          <ul className="grid gap-0.5">
            {items.map((m) => (
              <ModuleNavItem key={m.id} module={m} onNavigate={onNavigate} />
            ))}
          </ul>
        </div>
      ))}
      {admin.length > 0 && (
        <div>
          <SectionTitle>Administración</SectionTitle>
          <ul className="grid gap-0.5">
            {admin.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} onClick={onNavigate} className={({ isActive }) => navClass(isActive)}>
                  {({ isActive }) => (
                    <>
                      <item.icon className={cn("size-4", isActive ? "text-brand" : "text-sidebar-muted group-hover:text-sidebar-foreground")} />
                      <span className="flex-1">{item.label}</span>
                      {isActive && <span className="size-1.5 rounded-full bg-brand" />}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      )}
      {q && !visible.length && !admin.length && <p className="px-3 text-13 text-sidebar-muted">Nada coincide con “{filter}”.</p>}
    </div>
  );
}

/** Menú completo para celular */
function MobileNav({ onNavigate }: { onNavigate: () => void }) {
  const unread = useUnreadChats();
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 shrink-0 items-center border-b border-sidebar-border px-5">
        <Link to="/app" onClick={onNavigate}>
          <BrandMark inverted />
        </Link>
      </div>
      <nav className="scrollbar-none flex-1 space-y-5 overflow-y-auto px-3 py-5" aria-label="Navegación principal">
        <div>
          <SectionTitle>Mi empresa</SectionTitle>
          <ul className="grid gap-0.5">
            {WORKSPACE_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} onClick={onNavigate} className={({ isActive }) => navClass(isActive)}>
                  {({ isActive }) => (
                    <>
                      <item.icon className={cn("size-4", isActive ? "text-brand" : "text-sidebar-muted")} />
                      <span className="flex-1">{item.label}</span>
                      {item.to === "/app/chat" && unread > 0 && (
                        <span className="min-w-5 rounded-full bg-brand px-1.5 text-center text-[11px] leading-5 font-semibold text-white tabular-nums">{countLabel(unread)}</span>
                      )}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
        <AppsList onNavigate={onNavigate} />
      </nav>
    </div>
  );
}

/** Ícono de la barra con su nombre al pasar el mouse */
function RailButton({
  label,
  active,
  badge,
  children,
  ...props
}: { label: string; active?: boolean; badge?: number } & React.ComponentProps<"button">) {
  return (
    <span className="group/rail relative flex">
      <button
        type="button"
        aria-label={label}
        className={cn(
          "relative grid size-11 place-items-center rounded-xl transition-[background,color,box-shadow] [&_svg]:size-[19px]",
          active ? "bg-brand text-white shadow-[0_6px_16px_-6px_color-mix(in_oklab,var(--brand)_70%,transparent)]" : "text-sidebar-muted hover:bg-sidebar-accent hover:text-white",
        )}
        {...props}
      >
        {children}
        {!!badge && (
          <span className="absolute -top-1 -right-1 min-w-[18px] rounded-full bg-brand px-1 text-center text-[10px] leading-[18px] font-semibold text-white tabular-nums ring-2 ring-sidebar">
            {countLabel(badge)}
          </span>
        )}
      </button>
      <span className="pointer-events-none absolute top-1/2 left-full z-50 ml-3 -translate-y-1/2 translate-x-1 rounded-md bg-popover group-has-[[aria-expanded=true]]/rail:hidden px-2.5 py-1 text-xs font-medium whitespace-nowrap text-popover-foreground opacity-0 shadow-md ring-1 ring-border transition-[opacity,transform] group-hover/rail:translate-x-0 group-hover/rail:opacity-100">
        {label}
      </span>
    </span>
  );
}

/** Barra lateral de íconos: espacio de trabajo arriba, Aplicaciones (módulos y administración) en un panel aparte */
function Rail({ appsOpen, onApps }: { appsOpen: boolean; onApps: () => void }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const unread = useUnreadChats();
  const inApps = pathname.startsWith("/app/m/") || pathname.startsWith("/admin");
  return (
    <div className="flex h-full flex-col items-center border-r border-sidebar-border bg-sidebar py-3">
      <Link to="/app" className="mb-4 grid size-11 place-items-center" aria-label="Inicio">
        <Isotipo inverted className="size-8" />
      </Link>
      <nav className="flex flex-col items-center gap-1.5" aria-label="Espacio de trabajo">
        {WORKSPACE_ITEMS.map((item) => {
          const active = item.end ? pathname === item.to : pathname.startsWith(item.to);
          return (
            <RailButton
              key={item.to}
              label={item.label}
              active={active && !appsOpen}
              badge={item.to === "/app/chat" ? unread : undefined}
              aria-current={active ? "page" : undefined}
              onClick={() => navigate(item.to)}
            >
              <item.icon />
            </RailButton>
          );
        })}
        <span className="my-2 h-px w-7 bg-sidebar-border" />
        <RailButton label="Aplicaciones" active={appsOpen || inApps} aria-expanded={appsOpen} onClick={onApps}>
          <LayoutGrid />
        </RailButton>
      </nav>
      <div className="mt-auto flex flex-col items-center gap-2">
        <RailTheme />
        <UserMenu variant="rail" />
      </div>
    </div>
  );
}

function RailTheme() {
  const { dark, toggle } = useTheme();
  return (
    <RailButton label={dark ? "Tema claro" : "Tema oscuro"} onClick={toggle}>
      {dark ? <Sun /> : <Moon />}
    </RailButton>
  );
}

/** Panel de Aplicaciones: todos los módulos y la administración, con buscador */
function AppsFlyout({ onClose }: { onClose: () => void }) {
  const [filter, setFilter] = React.useState("");
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <div className="fixed inset-0 left-[72px] z-40 bg-black/30" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-label="Aplicaciones"
        className="fixed inset-y-0 left-[72px] z-40 flex w-72 animate-[flyout_200ms_cubic-bezier(0.32,0.72,0,1)] flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground shadow-2xl"
      >
        <div className="flex h-14 shrink-0 items-center justify-between px-5">
          <p className="text-sm font-semibold text-white">Aplicaciones</p>
          <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-lg text-sidebar-muted hover:bg-sidebar-accent hover:text-white" aria-label="Cerrar">
            <X className="size-4" />
          </button>
        </div>
        <div className="px-4 pb-3">
          <label className="flex h-9 items-center gap-2 rounded-lg bg-sidebar-accent px-3 text-13 text-sidebar-muted focus-within:ring-1 focus-within:ring-white/20">
            <Search className="size-4" />
            <input
              autoFocus
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Buscar aplicación…"
              className="flex-1 bg-transparent text-sidebar-foreground outline-none placeholder:text-sidebar-muted"
            />
          </label>
        </div>
        <nav className="scrollbar-none flex-1 overflow-y-auto px-3 pt-2 pb-6">
          <AppsList onNavigate={onClose} filter={filter} />
        </nav>
      </div>
    </>
  );
}

function Breadcrumbs() {
  const { pathname } = useLocation();
  const { data: modules } = useMyModules();
  const parts = pathname.split("/").filter(Boolean);
  const crumbs = parts
    .map((p, i) => ({ part: p, to: "/" + parts.slice(0, i + 1).join("/"), prev: parts[i - 1] }))
    .filter((c) => c.part !== "m")
    .map((c) => ({ to: c.to, label: c.prev === "m" ? (modules?.find((m) => m.key === c.part)?.name ?? "Módulo") : c.prev === "personas" ? "Perfil" : (CRUMBS[c.part] ?? c.part) }));
  const current = crumbs[crumbs.length - 1];
  return (
    <nav aria-label="Ruta" className="flex min-w-0 items-center gap-1.5 text-13">
      {crumbs.slice(0, -1).map((c) => (
        <React.Fragment key={c.to}>
          <Link to={c.to} className="hidden truncate text-muted-foreground hover:text-foreground sm:inline">
            {c.label}
          </Link>
          <ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground sm:inline" />
        </React.Fragment>
      ))}
      {current && <span className="truncate text-sm font-semibold tracking-tight text-foreground">{current.label}</span>}
    </nav>
  );
}

/** Buscador rápido (Ctrl+K): módulos y páginas de administración */
export function CommandSearch() {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [index, setIndex] = React.useState(0);
  const { can } = useAuth();
  const { data: modules } = useMyModules();
  const openModule = useOpenModule();
  const navigate = useNavigate();
  const { contactsById } = useChat();

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const results = [
    ...WORKSPACE_ITEMS.map((i) => ({
      id: i.to,
      label: i.label,
      hint: "Mi empresa",
      icon: <i.icon className="size-4" />,
      group: "Mi empresa",
      run: () => navigate(i.to),
    })),
    // Personas solo cuando se escribe algo, para no llenar la lista
    ...(q.trim()
      ? [...contactsById.values()].map((p) => ({
          id: `p-${p.id}`,
          label: p.name,
          hint: [p.position || p.role.name, p.area].filter(Boolean).join(" · "),
          icon: <PresenceAvatar name={p.name} avatarUrl={p.presence.avatarUrl} status={p.presence.status} size="sm" />,
          group: "Personas",
          run: () => navigate(`/app/personas/${p.id}`),
        }))
      : []),
    ...(modules ?? []).map((m) => ({
      id: m.id,
      label: m.name,
      hint: m.description ?? m.section,
      icon: <ModuleIcon name={m.icon} className="size-4" />,
      group: "Módulos",
      run: () => openModule(m),
    })),
    ...ADMIN_ITEMS.filter((i) => can(i.permission)).map((i) => ({
      id: i.to,
      label: i.label,
      hint: "Administración",
      icon: <i.icon className="size-4" />,
      group: "Administración",
      run: () => navigate(i.to),
    })),
  ].filter((r) => !q || norm(`${r.label} ${r.hint}`).includes(norm(q)));

  const choose = (i: number) => {
    const r = results[i];
    if (!r) return;
    setOpen(false);
    setQ("");
    r.run();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hidden h-9 w-72 items-center gap-2 rounded-full border bg-muted/50 px-3.5 text-13 text-muted-foreground transition-colors hover:bg-muted md:flex"
      >
        <Search className="size-4" />
        <span className="flex-1 truncate text-left">Buscar persona o módulo…</span>
        <kbd className="rounded border bg-muted px-1.5 font-sans text-[11px]">Ctrl K</kbd>
      </button>
      <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setOpen(true)} aria-label="Buscar">
        <Search />
      </Button>
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=open]:animate-in" />
          <DialogPrimitive.Content className="fixed top-[15vh] left-1/2 z-50 w-[calc(100%-32px)] max-w-lg -translate-x-1/2 overflow-hidden rounded-xl border bg-popover shadow-lg outline-none data-[state=open]:animate-in">
            <DialogPrimitive.Title className="sr-only">Buscar</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">Busca un módulo o una página de administración</DialogPrimitive.Description>
            <div className="flex items-center gap-2 border-b px-4">
              <Search className="size-4 text-muted-foreground" />
              <input
                autoFocus
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setIndex((i) => Math.min(i + 1, results.length - 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setIndex((i) => Math.max(i - 1, 0));
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    choose(index);
                  }
                }}
                placeholder="Busca una persona, un módulo o una sección…"
                className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            <ul className="max-h-80 overflow-y-auto p-1.5">
              {results.length === 0 && <li className="px-3 py-8 text-center text-13 text-muted-foreground">Sin resultados para “{q}”.</li>}
              {results.map((r, i) => (
                <li key={r.id}>
                  {(i === 0 || results[i - 1]!.group !== r.group) && (
                    <p className="px-3 pt-2 pb-1 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">{r.group}</p>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setIndex(i)}
                    onClick={() => choose(i)}
                    className={cn("flex w-full items-center gap-3 rounded-md px-3 py-2 text-left", i === index && "bg-accent")}
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">{r.icon}</span>
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate text-13 font-medium">{r.label}</span>
                      <span className="truncate text-xs text-muted-foreground">{r.hint}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}

export function AppLayout() {
  const { user } = useAuth();
  useWorkspaceLive();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [appsOpen, setAppsOpen] = React.useState(false);
  const { pathname, search } = useLocation();
  React.useEffect(() => {
    setMobileOpen(false);
    setAppsOpen(false);
  }, [pathname, search]);
  const closeApps = React.useCallback(() => setAppsOpen(false), []);
  // Pantallas que usan todo el alto disponible, sin el margen del contenido
  const fullBleed = pathname.startsWith("/app/m/") || pathname.startsWith("/app/chat") || pathname.startsWith("/app/tareas");

  if (!user) return <Navigate to="/login" replace state={{ from: pathname }} />;

  return (
    <div className="flex h-full">
      <aside className="hidden w-[72px] shrink-0 lg:block">
        <div className="fixed inset-y-0 z-50 w-[72px]">
          <Rail appsOpen={appsOpen} onApps={() => setAppsOpen((o) => !o)} />
        </div>
      </aside>
      {appsOpen && <AppsFlyout onClose={closeApps} />}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 animate-[flyout_200ms_cubic-bezier(0.32,0.72,0,1)]">
            <MobileNav onNavigate={() => setMobileOpen(false)} />
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-3 right-3 text-white hover:bg-white/10"
              onClick={() => setMobileOpen(false)}
              aria-label="Cerrar menú"
            >
              <X />
            </Button>
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 h-14 shrink-0 border-b bg-background/85 px-4 backdrop-blur-md sm:px-6">
          <div className="flex h-full items-center gap-3">
            <Button variant="ghost" size="icon" className="-ml-2 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Abrir menú">
              <Menu />
            </Button>
            <Link to="/app" className="lg:hidden" aria-label="Inicio">
              <Isotipo className="size-7" />
            </Link>
            <Breadcrumbs />
            <div className="ml-auto flex items-center gap-1.5">
              <CommandSearch />
              <Clocks />
              <NotificationBell />
              <span className="lg:hidden">
                <UserMenu />
              </span>
            </div>
          </div>
        </header>
        <main className={cn("flex flex-1 flex-col", fullBleed ? "bg-background" : "px-4 py-6 sm:px-6 lg:px-8 lg:py-8")}>
          <div className={cn(fullBleed ? "flex flex-1 flex-col" : "mx-auto w-full max-w-[1400px]")}>
            <PageSuspense>
              <Outlet />
            </PageSuspense>
          </div>
        </main>
      </div>
    </div>
  );
}
