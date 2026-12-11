import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronDown, ChevronUp, Info, LayoutGrid, Minus, Plus, Search, UserX, Users } from "lucide-react";
import { useAuth } from "@/providers/auth";
import { useDocumentTitle } from "@/providers/branding";
import { PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/form";
import { Card, Skeleton } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { PresenceAvatar } from "@/components/chat/presence-avatar";
import { LEVEL_LABEL, RoleBadge, usePeople, type Person } from "./shared";

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
/** Más de esta cantidad de personas sin equipo bajo un jefe se muestran plegadas */
const LEAF_PREVIEW = 6;

type Tree = { byId: Map<string, Person>; children: Map<string, Person[]>; roots: Person[]; unassigned: Person[] };

function buildTree(people: Person[]): Tree {
  const byId = new Map(people.map((p) => [p.id, p]));
  const children = new Map<string, Person[]>();
  const roots: Person[] = [];
  const unassigned: Person[] = [];
  const sort = (a: Person, b: Person) => a.level - b.level || b.reports - a.reports || a.name.localeCompare(b.name);
  for (const p of people) {
    const boss = p.supervisorId && p.supervisorId !== p.id ? byId.get(p.supervisorId) : undefined;
    if (boss) children.set(boss.id, [...(children.get(boss.id) ?? []), p]);
    // Sin jefe: dirección, supervisión y áreas de soporte cuelgan de la empresa; un asesor sin jefe es un pendiente
    else if (p.level >= 3 && !p.reports) unassigned.push(p);
    else roots.push(p);
  }
  for (const list of children.values()) list.sort(sort);
  roots.sort(sort);
  unassigned.sort(sort);
  return { byId, children, roots, unassigned };
}

/** Organigrama: quién reporta a quién, según el supervisor asignado a cada usuario */
export function OrgChartPage() {
  useDocumentTitle("Organigrama");
  const { can } = useAuth();
  const { data, isLoading } = usePeople();
  const people = React.useMemo(() => data ?? [], [data]);
  const tree = React.useMemo(() => buildTree(people), [people]);
  const [site, setSite] = React.useState("");
  const [area, setArea] = React.useState("");
  const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());
  const [focus, setFocus] = React.useState<string | null>(null);

  const sites = [...new Map(people.filter((p) => p.site).map((p) => [p.site!.id, p.site!])).values()];
  const areas = [...new Set(people.map((p) => p.area).filter(Boolean))].sort() as string[];
  const matches = (p: Person) => (!site || p.site?.id === site) && (!area || p.area === area);
  const filtering = !!(site || area);

  const roleCounts = [...people.reduce((m, p) => m.set(p.role.key, { role: p.role, n: (m.get(p.role.key)?.n ?? 0) + 1, level: p.level }), new Map<string, { role: Person["role"]; n: number; level: number }>()).values()].sort(
    (a, b) => a.level - b.level || b.n - a.n,
  );

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** Abre a todos los jefes de la persona y la lleva a la vista */
  const reveal = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      let cur = tree.byId.get(id);
      while (cur?.supervisorId && tree.byId.has(cur.supervisorId)) {
        next.delete(cur.supervisorId);
        cur = tree.byId.get(cur.supervisorId);
      }
      return next;
    });
    setFocus(id);
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`org-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" })));
  };

  React.useEffect(() => {
    if (!focus) return;
    const t = window.setTimeout(() => setFocus(null), 2600);
    return () => window.clearTimeout(t);
  }, [focus]);

  const withTeams = [...tree.children.keys()];
  const allOpen = withTeams.every((id) => !collapsed.has(id));

  return (
    <>
      <PageHeader
        title="Organigrama"
        description="Quién reporta a quién en DreamTeam, por rol y jerarquía."
        actions={
          <Button asChild variant="outline">
            <Link to="/app/personas">
              <LayoutGrid /> Ver personas
            </Link>
          </Button>
        }
      />

      {/* Conteo por rol */}
      <div className="mb-4 flex flex-wrap gap-2">
        {roleCounts.map(({ role, n }) => (
          <span key={role.key} className="inline-flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-13 shadow-xs">
            <span className="size-2 rounded-full" style={{ background: role.color }} />
            {role.name}
            <span className="font-semibold tabular-nums">{n}</span>
          </span>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <PersonSearch people={people} onPick={reveal} />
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
        <NativeSelect value={area} onChange={(e) => setArea(e.target.value)} className="w-auto" aria-label="Área">
          <option value="">Todas las áreas</option>
          {areas.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </NativeSelect>
        {withTeams.length > 0 && (
          <Button variant="ghost" className="ml-auto" onClick={() => setCollapsed(allOpen ? new Set(withTeams) : new Set())}>
            {allOpen ? <ChevronUp /> : <ChevronDown />} {allOpen ? "Plegar equipos" : "Desplegar todo"}
          </Button>
        )}
      </div>

      {isLoading ? (
        <Skeleton className="h-96 rounded-xl" />
      ) : (
        <Card className="overflow-auto bg-surface/40 p-6 sm:p-8" style={{ backgroundImage: "radial-gradient(var(--border) 1px, transparent 1px)", backgroundSize: "18px 18px" }}>
          <div className="org-tree mx-auto w-max min-w-full">
            <ul>
              <li>
                <CompanyNode total={people.length} />
                {tree.roots.length > 0 && (
                  <ul>
                    {tree.roots.map((p) => (
                      <Branch key={p.id} person={p} tree={tree} collapsed={collapsed} toggle={toggle} matches={matches} filtering={filtering} focus={focus} />
                    ))}
                  </ul>
                )}
              </li>
            </ul>
          </div>
        </Card>
      )}

      {tree.unassigned.length > 0 && (
        <Card className="mt-5 p-5">
          <div className="mb-1 flex items-center gap-2">
            <UserX className="size-4 text-brand" />
            <h2 className="text-sm font-semibold">Sin supervisor asignado · {tree.unassigned.length}</h2>
          </div>
          <p className="mb-4 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Info className="size-3.5" />
            {can("users.manage") ? (
              <>
                Asígnales un supervisor en{" "}
                <Link to="/admin/usuarios" className="font-medium text-foreground underline-offset-2 hover:underline">
                  Administración · Usuarios
                </Link>{" "}
                para que aparezcan en el organigrama.
              </>
            ) : (
              "Administración aún no les asignó un supervisor."
            )}
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {tree.unassigned.map((p) => (
              <LeafRow key={p.id} person={p} dim={filtering && !matches(p)} focus={focus === p.id} />
            ))}
          </div>
        </Card>
      )}

      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Users className="size-3.5" /> Niveles: {Object.values(LEVEL_LABEL).join(" → ")}. La jerarquía sale del supervisor de cada usuario.
      </p>
    </>
  );
}

function CompanyNode({ total }: { total: number }) {
  return (
    <div className="inline-flex items-center gap-3 rounded-xl bg-[#0A0A0A] px-5 py-3 text-white shadow-sm">
      <img src="/isotipo-dark.png" alt="" className="size-8" />
      <div className="text-left">
        <p className="text-sm font-semibold">DreamTeam</p>
        <p className="text-xs text-white/60">{total} personas</p>
      </div>
    </div>
  );
}

function Branch(props: { person: Person; tree: Tree; collapsed: Set<string>; toggle: (id: string) => void; matches: (p: Person) => boolean; filtering: boolean; focus: string | null }) {
  const { person, tree, collapsed, toggle, matches, filtering, focus } = props;
  const kids = tree.children.get(person.id) ?? [];
  const open = !collapsed.has(person.id);
  const leaves = kids.filter((k) => !tree.children.has(k.id));
  const managers = kids.filter((k) => tree.children.has(k.id));
  const [showAll, setShowAll] = React.useState(false);
  const shownLeaves = showAll ? leaves : leaves.slice(0, LEAF_PREVIEW);

  return (
    <li>
      <PersonNode person={person} count={kids.length} open={open} onToggle={kids.length ? () => toggle(person.id) : undefined} dim={filtering && !matches(person)} focus={focus === person.id} />
      {open && kids.length > 0 && (
        <ul>
          {managers.map((m) => (
            <Branch key={m.id} {...props} person={m} />
          ))}
          {/* Las personas sin equipo se apilan en una columna para que el árbol no crezca a lo ancho */}
          {leaves.length > 0 && (
            <li>
              <div className="inline-grid w-64 grid-cols-[minmax(0,1fr)] gap-1.5 rounded-xl border bg-card p-2 text-left shadow-xs">
                {managers.length > 0 && <p className="px-1.5 pt-0.5 text-[11px] font-medium text-muted-foreground">Reportan directo · {leaves.length}</p>}
                {shownLeaves.map((p) => (
                  <LeafRow key={p.id} person={p} dim={filtering && !matches(p)} focus={focus === p.id} compact />
                ))}
                {leaves.length > LEAF_PREVIEW && (
                  <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setShowAll(!showAll)}>
                    {showAll ? "Ver menos" : `Ver ${leaves.length - LEAF_PREVIEW} más`}
                  </Button>
                )}
              </div>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

function PersonNode({ person, count, open, onToggle, dim, focus }: { person: Person; count: number; open: boolean; onToggle?: () => void; dim: boolean; focus: boolean }) {
  const navigate = useNavigate();
  return (
    <div className={cn("relative inline-block pb-3 transition-opacity", dim && "opacity-35")}>
      <button
        id={`org-${person.id}`}
        type="button"
        onClick={() => navigate(`/app/personas/${person.id}`)}
        className={cn(
          "grid w-56 justify-items-center gap-1.5 rounded-xl border bg-card px-3 pt-4 pb-3.5 text-center shadow-xs transition-all hover:border-foreground/25 hover:shadow-sm",
          focus && "ring-2 ring-brand ring-offset-2 ring-offset-background",
        )}
      >
        <span className="absolute inset-x-6 top-0 h-[3px] rounded-b-full" style={{ background: person.role.color }} aria-hidden />
        <PresenceAvatar name={person.name} avatarUrl={person.presence.avatarUrl} status={person.presence.status} size="lg" />
        <span className="grid w-full gap-0.5">
          <span className="truncate text-13 font-semibold">{person.name}</span>
          <span className="truncate text-xs text-muted-foreground">{person.position || person.role.name}</span>
        </span>
        <span className="flex max-w-full flex-wrap justify-center gap-1">
          <RoleBadge role={person.role} />
          {person.area && <span className="truncate rounded-full bg-muted px-2 py-0.5 text-[11px]">{person.area}</span>}
        </span>
      </button>
      {onToggle && (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={open ? `Plegar el equipo de ${person.name}` : `Ver el equipo de ${person.name}`}
          className="absolute bottom-0 left-1/2 z-10 inline-flex h-6 -translate-x-1/2 items-center gap-1 rounded-full border bg-background px-2 text-[11px] font-semibold tabular-nums shadow-xs hover:bg-accent"
        >
          {open ? <Minus className="size-3" /> : <Plus className="size-3" />}
          {count}
        </button>
      )}
    </div>
  );
}

function LeafRow({ person, dim, focus, compact }: { person: Person; dim: boolean; focus: boolean; compact?: boolean }) {
  return (
    <Link
      id={`org-${person.id}`}
      to={`/app/personas/${person.id}`}
      className={cn(
        "flex min-w-0 items-center gap-2.5 rounded-lg p-1.5 text-left transition-all hover:bg-accent/70",
        !compact && "border bg-card p-2.5",
        dim && "opacity-35",
        focus && "ring-2 ring-brand",
      )}
    >
      <PresenceAvatar name={person.name} avatarUrl={person.presence.avatarUrl} status={person.presence.status} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-13 font-medium">{person.name}</span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {person.position || person.role.name}
          {person.area && ` · ${person.area}`}
        </span>
      </span>
      <span className="size-2 shrink-0 rounded-full" style={{ background: person.role.color }} title={person.role.name} />
    </Link>
  );
}

/** Buscador con lista de resultados: al elegir, despliega su rama y la resalta */
function PersonSearch({ people, onPick }: { people: Person[]; onPick: (id: string) => void }) {
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const results = q.trim() ? people.filter((p) => norm(`${p.name} ${p.position ?? ""} ${p.area ?? ""}`).includes(norm(q))).slice(0, 8) : [];
  const pick = (id: string) => {
    onPick(id);
    setQ("");
    setOpen(false);
  };
  return (
    <div className="relative w-full sm:w-72">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && results[0]) pick(results[0].id);
          if (e.key === "Escape") setOpen(false);
        }}
        placeholder="Buscar a alguien en el organigrama…"
        className="pl-9"
        aria-label="Buscar en el organigrama"
      />
      {open && q.trim() && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border bg-popover p-1 shadow-md">
          {results.length ? (
            results.map((p) => (
              <button key={p.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p.id)} className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-accent">
                <PresenceAvatar name={p.name} avatarUrl={p.presence.avatarUrl} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-13 font-medium">{p.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{p.position || p.role.name}</span>
                </span>
              </button>
            ))
          ) : (
            <p className="px-2 py-2 text-13 text-muted-foreground">Nadie coincide.</p>
          )}
        </div>
      )}
    </div>
  );
}
