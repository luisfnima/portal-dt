import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { Clock3, LayoutGrid, List, MapPin, MessageCircle, MoreHorizontal, Phone, Search, UserRound, Users, Video, X, Zap } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/overlay";
import { useDocumentTitle } from "@/providers/branding";
import { EmptyState, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/form";
import { Card, Skeleton } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { PresenceAvatar } from "@/components/chat/presence-avatar";
import { ProfileCover, RoleBadge, StatusLine, tenure, usePeople, usePersonActions, type Person } from "./shared";

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const VIEW_KEY = "portal-people-view";

/** Personas: todo el personal con su cargo, área, sede y estado, en tarjetas o en tabla */
export function PeoplePage() {
  useDocumentTitle("Personas");
  const { data, isLoading } = usePeople();
  const [q, setQ] = React.useState("");
  const [area, setArea] = React.useState("");
  const [role, setRole] = React.useState("");
  const [site, setSite] = React.useState("");
  const [onlineOnly, setOnlineOnly] = React.useState(false);
  const [view, setView] = React.useState<"cards" | "table">(() => (localStorage.getItem(VIEW_KEY) === "cards" ? "cards" : "table"));
  React.useEffect(() => localStorage.setItem(VIEW_KEY, view), [view]);

  const people = data ?? [];
  const areas = [...new Set(people.map((p) => p.area).filter(Boolean))].sort() as string[];
  const roles = [...new Map(people.map((p) => [p.role.key, p.role])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const sites = [...new Map(people.filter((p) => p.site).map((p) => [p.site!.id, p.site!])).values()];
  const online = people.filter((p) => p.presence.online).length;

  const filtered = people
    .filter(
      (p) =>
        (!q || norm(`${p.name} ${p.email} ${p.position ?? ""} ${p.area ?? ""} ${p.role.name}`).includes(norm(q))) &&
        (!area || p.area === area) &&
        (!role || p.role.key === role) &&
        (!site || p.site?.id === site) &&
        (!onlineOnly || p.presence.online),
    )
    // Conectados primero, luego por jerarquía y nombre
    .sort((a, b) => Number(b.presence.online) - Number(a.presence.online) || a.level - b.level || a.name.localeCompare(b.name));

  const filtering = q || area || role || site || onlineOnly;
  const clear = () => {
    setQ("");
    setArea("");
    setRole("");
    setSite("");
    setOnlineOnly(false);
  };

  return (
    <>
      <PageHeader
        title="Personas"
        description={
          <>
            {people.length} personas en DreamTeam · <span className="text-success">{online} conectadas ahora</span>
          </>
        }
        actions={
          <Button asChild variant="outline">
            <Link to="/app/organigrama">
              <Users /> Ver organigrama
            </Link>
          </Button>
        }
      />

      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por área">
        {["", ...areas].map((a) => (
          <button
            key={a || "all"}
            type="button"
            onClick={() => setArea(a)}
            aria-pressed={area === a}
            className={cn("h-8 rounded-full border px-3.5 text-13 font-medium transition-colors", area === a ? "border-brand bg-brand text-white" : "bg-card text-muted-foreground hover:text-foreground")}
          >
            {a || "Todas"}
            {a && <span className={cn("ml-1.5 tabular-nums", area === a ? "text-white/75" : "text-muted-foreground/70")}>{people.filter((p) => p.area === a).length}</span>}
          </button>
        ))}
      </div>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, cargo, área o correo…" className="pl-9" aria-label="Buscar personas" />
        </div>
        <NativeSelect value={role} onChange={(e) => setRole(e.target.value)} className="w-auto" aria-label="Rol">
          <option value="">Todos los roles</option>
          {roles.map((r) => (
            <option key={r.key} value={r.key}>
              {r.name}
            </option>
          ))}
        </NativeSelect>
        {sites.length > 0 && (
          <NativeSelect value={site} onChange={(e) => setSite(e.target.value)} className="w-auto" aria-label="Sede">
            <option value="">Todas las sedes</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        )}
        <Button variant={onlineOnly ? "secondary" : "outline"} onClick={() => setOnlineOnly(!onlineOnly)} aria-pressed={onlineOnly}>
          <span className={cn("size-2 rounded-full", onlineOnly ? "bg-success" : "bg-muted-foreground/50")} /> Conectados
        </Button>
        {filtering && (
          <Button variant="ghost" onClick={clear}>
            <X /> Limpiar
          </Button>
        )}
        <div className="ml-auto inline-flex rounded-md border bg-background p-0.5 shadow-xs" role="group" aria-label="Vista">
          <Button size="icon-sm" variant={view === "cards" ? "secondary" : "ghost"} onClick={() => setView("cards")} aria-label="Ver en tarjetas" aria-pressed={view === "cards"}>
            <LayoutGrid />
          </Button>
          <Button size="icon-sm" variant={view === "table" ? "secondary" : "ghost"} onClick={() => setView("table")} aria-label="Ver en tabla" aria-pressed={view === "table"}>
            <List />
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-64 rounded-xl" />
          ))}
        </div>
      ) : !filtered.length ? (
        <EmptyState icon={Users} title="Nadie coincide con la búsqueda" description="Prueba con otro nombre o quita los filtros." action={<Button variant="outline" onClick={clear}>Quitar filtros</Button>} />
      ) : view === "cards" ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((p) => (
            <PersonCard key={p.id} p={p} />
          ))}
        </div>
      ) : (
        <PeopleTable people={filtered} />
      )}
    </>
  );
}

/** Tarjeta de perfil rápido: banda negra de marca, foto con estado, cargo y acciones */
export function PersonCard({ p }: { p: Person }) {
  const navigate = useNavigate();
  const { isMe, message } = usePersonActions();
  return (
    <Card className="group flex flex-col overflow-hidden rounded-2xl transition-shadow hover:shadow-md">
      <button type="button" onClick={() => navigate(`/app/personas/${p.id}`)} className="text-left" aria-label={`Ver perfil de ${p.name}`}>
        <ProfileCover className="h-20">
          <span className="absolute top-2.5 right-3">
            <RoleBadge role={p.role} className="border-white/25 bg-black/25 text-white" />
          </span>
        </ProfileCover>
        <div className="-mt-9 px-4">
          <PresenceAvatar name={p.name} avatarUrl={p.presence.avatarUrl} status={p.presence.status} size="xl" className="[&>img]:ring-4 [&>img]:ring-card [&>span:first-child]:ring-4 [&>span:first-child]:ring-card" />
        </div>
        <div className="grid gap-0.5 px-4 pt-2">
          <p className="truncate text-sm font-semibold group-hover:text-brand">{p.name}</p>
          <p className="truncate text-13 text-muted-foreground">{p.position || p.role.name}</p>
        </div>
      </button>
      <div className="flex flex-wrap gap-1.5 px-4 pt-2.5">
        {p.area && <span className="truncate rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium">{p.area}</span>}
        {p.site && (
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium">
            <MapPin className="size-3" /> {p.site.name}
          </span>
        )}
      </div>
      <div className="mt-auto grid gap-3 px-4 pt-3 pb-4">
        <StatusLine presence={p.presence} />
        {isMe(p.id) ? (
          <Button asChild size="sm" variant="outline" className="h-8">
            <Link to={`/app/personas/${p.id}`}>Mi perfil</Link>
          </Button>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" className="h-8" onClick={() => message(p.id)}>
              <MessageCircle /> Mensaje
            </Button>
            <Button asChild size="sm" variant="outline" className="h-8">
              <Link to={`/app/personas/${p.id}`}>Ver perfil</Link>
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function PeopleTable({ people }: { people: Person[] }) {
  const navigate = useNavigate();
  return (
    <Card className="overflow-hidden rounded-2xl">
      <div className="overflow-x-auto">
        <table className="w-full text-13">
          <thead className="border-b bg-surface/60 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-5 py-3 font-medium">Nombre</th>
              <th className="px-4 py-3 font-medium">Cargo</th>
              <th className="hidden px-4 py-3 font-medium md:table-cell">Área</th>
              <th className="hidden px-4 py-3 font-medium lg:table-cell">Sede</th>
              <th className="hidden px-4 py-3 font-medium xl:table-cell">En DreamTeam</th>
              <th className="hidden px-4 py-3 font-medium 2xl:table-cell">Estado</th>
              <th className="px-5 py-3 text-right font-medium">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {people.map((p) => (
              <tr key={p.id} className="cursor-pointer transition-colors hover:bg-accent/60" onClick={() => navigate(`/app/personas/${p.id}`)}>
                <td className="px-5 py-3">
                  <div className="flex items-center gap-3">
                    <PresenceAvatar name={p.name} avatarUrl={p.presence.avatarUrl} status={p.presence.status} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{p.name}</p>
                      <p className="truncate text-xs text-muted-foreground">{p.position || p.role.name}</p>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <RoleBadge role={p.role} />
                </td>
                <td className="hidden px-4 py-3 md:table-cell">{p.area || "—"}</td>
                <td className="hidden px-4 py-3 lg:table-cell">
                  {p.site ? (
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <MapPin className="size-3.5" /> {p.site.name}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="hidden px-4 py-3 text-muted-foreground xl:table-cell">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock3 className="size-3.5" /> {tenure(p.hireDate) ?? "—"}
                  </span>
                </td>
                <td className="hidden max-w-56 px-4 py-3 2xl:table-cell">
                  <StatusLine presence={p.presence} className="max-w-full" />
                </td>
                <td className="px-5 py-3" onClick={(e) => e.stopPropagation()}>
                  <RowActions p={p} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Acciones de una fila: mensaje y llamada a la vista; videollamada, zumbido y perfil en el menú */
function RowActions({ p }: { p: Person }) {
  const navigate = useNavigate();
  const a = usePersonActions();
  if (a.isMe(p.id)) {
    return (
      <div className="flex justify-end">
        <Button size="sm" variant="outline" className="h-7 rounded-full px-3 text-xs" onClick={() => navigate(`/app/personas/${p.id}`)}>
          Mi perfil
        </Button>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-end gap-1.5">
      <Button size="sm" className="h-7 rounded-full px-3 text-xs" onClick={() => a.message(p.id)}>
        <MessageCircle /> Mensaje
      </Button>
      <Button size="sm" variant="outline" className="hidden h-7 rounded-full px-3 text-xs sm:inline-flex" disabled={a.inCall} onClick={() => void a.call(p, "audio")}>
        <Phone /> Llamar
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" className="size-7" aria-label={`Más acciones con ${p.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => navigate(`/app/personas/${p.id}`)}>
            <UserRound /> Ver perfil
          </DropdownMenuItem>
          <DropdownMenuItem disabled={a.inCall} onSelect={() => void a.call(p, "video")}>
            <Video /> Videollamada
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void a.buzz(p.id)}>
            <Zap className="text-brand" /> Enviar zumbido
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
