import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronLeft, ChevronRight, ListChecks, Minus, Plus, RefreshCw, Router, Save, Scissors, Settings2, Trash2, Workflow, X } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/form";
import { Dialog, DialogContent, DialogHeader } from "@/components/ui/overlay";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/misc";

// ── Tipos de la API (server/src/admin-reports/bo.ts) ──

type Call = { t: string; u: string; tr: string; n: string; nl: string; d: number; r: string; ct: string; m: number; fd?: boolean; v?: boolean };
type Day = { d: string; n: number; i: number; hoy: boolean };
type StepState = "ok" | "misma" | "partial" | "miss" | "pend" | "nodata";
type BoStep = { hecho: number; meta: number; diasOk: number; dias: Day[]; fuera: number; calls: Call[]; crm: { e: string; bo: string; f: string | null } };
type Sale = {
  id: string;
  camp: string;
  mes: string;
  f: string;
  dia: string;
  cli: string;
  dni: string;
  ag: string;
  sup: string;
  st: string;
  cierre: { tipo: string; f: string | null; valida: boolean; motivo: string; dias: number | null } | null;
  resp: "Asesor" | "BO" | null;
  sinDato: boolean;
  tels: { n: string; l: string }[];
  venta: { e: "ok" | "misma" | "falta"; calls: Call[] };
  grab: { call: Call | null; via: string | null };
  audio: string | null;
  fide: BoStep;
  contra: BoStep;
  sin: Call[];
  s: { venta: StepState; grab: StepState; fide: StepState; contra: StepState };
  estado: "completo" | "incumple" | "curso";
  alerts: { tone: "bad" | "warn"; text: string }[];
};
type Report = {
  month: string;
  today: string;
  months: string[];
  sicaDesde: string;
  sync: { at?: string; ok?: boolean; error?: string | null; pending?: boolean };
  rules: { metaDia: number; minToque: number; grabMinSeg: number; diasAsesor: number };
  bos: Record<string, string>;
  ventas: Sale[];
};
type Config = {
  bos: { name: string; campaign: string }[];
  aliases: { from: string; to: string }[];
  metaDia: number;
  minToque: number;
  grabMinSeg: number;
  diasAsesor: number;
  maxClientesTel: number;
  desde: string;
};

// ── Formatos ──

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const num = (n: number) => n.toLocaleString("es-PE");
const pc = (a: number, n: number) => (n ? Math.round((a / n) * 100) : 0);
const fFecha = (s: string | null | undefined) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "—");
const fFH = (s: string | null | undefined) => (s ? `${fFecha(s)} ${s.slice(11, 19)}` : "—");
const fDia = (s: string) => s.slice(5, 10).split("-").reverse().join("/");
const fDur = (sec: number) => {
  sec = Math.round(sec || 0);
  return [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), sec % 60].map((x) => String(x).padStart(2, "0")).join(":");
};
const fRel = (min: number) => {
  const a = Math.abs(min);
  const d = Math.floor(a / 1440);
  const h = Math.floor((a % 1440) / 60);
  const m = a % 60;
  const t = `${d ? `${d} d ` : ""}${h ? `${h} h ` : ""}${d ? "" : `${m} min`}`.trim();
  return `${t} ${min < 0 ? "antes de la venta" : "después de la venta"}`;
};
const dObj = (s: string) => new Date(`${s}T12:00:00Z`);
const addDays = (s: string, n: number) => {
  const d = dObj(s);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const lunes = (s: string) => addDays(s, -((dObj(s).getUTCDay() + 6) % 7));
const nomDia = (s: string) => DIAS[dObj(s).getUTCDay()]!;
const mesNombre = (m: string) => {
  const [y, mm] = m.split("-");
  const n = MESES[Number(mm) - 1];
  return n ? `${n[0]!.toUpperCase()}${n.slice(1)} ${y}` : m;
};
const limaToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Lima" });

// ── Filtros ──

type Filters = {
  camp: string;
  modo: "gestion" | "venta";
  dia: string;
  toque: "" | "tocada" | "intento" | "sin";
  bo: string;
  sup: string;
  ag: string;
  st: string;
  flujo: string;
  q: string;
  grupo: "" | "BO" | "Asesor";
  tipo: string;
  user: string;
};
const EMPTY: Filters = { camp: "", modo: "gestion", dia: "", toque: "", bo: "", sup: "", ag: "", st: "", flujo: "", q: "", grupo: "BO", tipo: "", user: "" };

type DayInfo = { exig: boolean; fn: number; fi: number; cn: number; ci: number };
function diaInfo(v: Sale, d: string): DayInfo {
  if (!d) return { exig: true, fn: 0, fi: 0, cn: 0, ci: 0 };
  if (v.dia > d) return { exig: false, fn: 0, fi: 0, cn: 0, ci: 0 };
  const cierre = v.cierre?.f?.slice(0, 10);
  if (cierre && cierre < d) return { exig: false, fn: 0, fi: 0, cn: 0, ci: 0 };
  const f = v.fide.dias.find((x) => x.d === d);
  const c = v.contra.dias.find((x) => x.d === d);
  return { exig: !!(f || c), fn: f?.n ?? 0, fi: f?.i ?? 0, cn: c?.n ?? 0, ci: c?.i ?? 0 };
}
const tocaBO = (v: Sale, b: string) =>
  [...v.fide.calls, ...v.contra.calls, ...v.sin].some((c) => c.u === b) || v.fide.crm.bo === b || v.contra.crm.bo === b;

const FLUJO: Record<string, { label: string; fn: (v: Sale) => boolean }> = {
  incumple: { label: "Incumple", fn: (v) => v.estado === "incumple" },
  curso: { label: "En curso", fn: (v) => v.estado === "curso" },
  completo: { label: "Completo", fn: (v) => v.estado === "completo" },
  alerta: { label: "Con alertas", fn: (v) => v.alerts.length > 0 },
  "c-asesor": { label: "Cancelada · resp. asesor", fn: (v) => v.resp === "Asesor" },
  "c-bo": { label: "Cancelada · resp. BO", fn: (v) => v.resp === "BO" },
};

// ── Pantalla ──

export function BoFollowupReport() {
  const [month, setMonth] = React.useState(() => limaToday().slice(0, 7));
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-reports", "seguimiento-bo", month],
    queryFn: () => api.get<Report>(`/admin-reports/seguimiento-bo?month=${month}`),
    refetchInterval: 5 * 60_000,
  });

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <h2 className="text-lg font-semibold tracking-tight">Seguimiento BO</h2>
          <p className="max-w-[80ch] text-13 text-muted-foreground">
            Cada venta necesita su llamada de venta y la grabación del contrato. Después, Backoffice debe hacer {data?.rules.metaDia ?? 2} fides y {data?.rules.metaDia ?? 2} contras
            cada día hasta que se instala, se entrega o se cancela. Solo cuentan las llamadas de {data?.rules.minToque ?? 30} s o más. Cruza las fichas del CRM con las llamadas de SICA.
          </p>
        </div>
        <SyncStatus data={data} />
      </div>
      <Tabs defaultValue="flujo" className="grid gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <TabsList className="w-fit max-w-full overflow-x-auto">
            <TabsTrigger value="flujo">
              <Workflow /> Flujo por venta
            </TabsTrigger>
            <TabsTrigger value="corte">
              <Scissors /> Corte de ventas
            </TabsTrigger>
            <TabsTrigger value="ef">
              <Router /> Efectividad por troncal
            </TabsTrigger>
            <TabsTrigger value="reglas">
              <Settings2 /> Reglas y BO
            </TabsTrigger>
          </TabsList>
          <Field label="Mes de venta">
            <NativeSelect value={month} onChange={(e) => setMonth(e.target.value)} className="w-48">
              {(data?.months ?? [month]).map((m) => (
                <option key={m} value={m}>
                  {mesNombre(m)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        {error ? (
          <Card className="p-6 text-sm text-destructive">{(error as Error).message}</Card>
        ) : isLoading || !data ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
        ) : (
          <Views key={data.month} data={data} />
        )}
      </Tabs>
    </div>
  );
}

function SyncStatus({ data }: { data?: Report }) {
  const { run, pending } = useAction();
  const s = data?.sync;
  return (
    <div className="flex items-center gap-3">
      {s?.at && (
        <span className="text-xs text-muted-foreground" title={formatDateTime(s.at)}>
          {s.ok === false ? (
            <Badge variant="danger" dot>
              Error: {s.error}
            </Badge>
          ) : s.pending ? (
            <Badge variant="warning" dot>
              Cargando histórico de SICA…
            </Badge>
          ) : (
            <>SICA · {timeAgo(s.at)}</>
          )}
        </span>
      )}
      <Button
        variant="outline"
        loading={pending}
        onClick={() =>
          run(() => api.post("/admin-reports/sincronizar"), {
            success: "Sincronización pedida: el worker la hace en menos de un minuto",
            invalidate: [["admin-reports", "seguimiento-bo"]],
          })
        }
      >
        <RefreshCw /> Actualizar ahora
      </Button>
    </div>
  );
}

function Views({ data }: { data: Report }) {
  const HOY = data.today;
  const isCurrent = data.month === HOY.slice(0, 7);
  const [F, setFState] = React.useState<Filters>({ ...EMPTY, dia: isCurrent ? HOY : "" });
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) =>
    setFState((f) => {
      const next = { ...f, [k]: v };
      if (k === "camp") Object.assign(next, { sup: "", ag: "", st: "" });
      if (k === "sup") next.ag = "";
      return next;
    });
  const reset = () => setFState({ ...EMPTY, dia: "" });

  const base = React.useMemo(() => {
    const q = F.q.trim().toUpperCase();
    return data.ventas.filter(
      (v) =>
        (!F.camp || v.camp === F.camp) &&
        (!F.bo || tocaBO(v, F.bo)) &&
        (!F.sup || v.sup === F.sup) &&
        (!F.ag || v.ag === F.ag) &&
        (!F.st || v.st === F.st) &&
        (!q || v.dni.includes(q) || v.ag.includes(q) || v.cli.includes(q) || v.sup.includes(q)),
    );
  }, [data, F.camp, F.bo, F.sup, F.ag, F.st, F.q]);

  const enCamp = data.ventas.filter((v) => !F.camp || v.camp === F.camp);
  const options = {
    camps: [...new Set(data.ventas.map((v) => v.camp))].sort(),
    sups: [...new Set(enCamp.map((v) => v.sup).filter(Boolean))].sort(),
    ags: [...new Set(enCamp.filter((v) => !F.sup || v.sup === F.sup).map((v) => v.ag))].sort(),
    sts: Object.entries(enCamp.reduce<Record<string, number>>((a, v) => ((a[v.st] = (a[v.st] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1]),
    bos: Object.keys(data.bos).sort(),
  };

  const chips: [string, string, () => void][] = [];
  if (F.camp) chips.push(["camp", `Campaña: ${F.camp}`, () => set("camp", "")]);
  if (F.bo) chips.push(["bo", `BO: ${F.bo}`, () => set("bo", "")]);
  if (F.sup) chips.push(["sup", `Supervisor: ${F.sup}`, () => set("sup", "")]);
  if (F.ag) chips.push(["ag", `Asesor: ${F.ag}`, () => set("ag", "")]);
  if (F.st) chips.push(["st", `Estado: ${F.st}`, () => set("st", "")]);
  if (F.q) chips.push(["q", `Buscar: ${F.q}`, () => set("q", "")]);

  const common = (
    <>
      <Field label="Campaña">
        <NativeSelect value={F.camp} onChange={(e) => set("camp", e.target.value)} className="w-52">
          <option value="">Todas</option>
          {options.camps.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="BO">
        <NativeSelect value={F.bo} onChange={(e) => set("bo", e.target.value)} className="w-48">
          <option value="">Todos</option>
          {options.bos.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Supervisor">
        <NativeSelect value={F.sup} onChange={(e) => set("sup", e.target.value)} className="w-48">
          <option value="">Todos</option>
          {options.sups.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Asesor">
        <NativeSelect value={F.ag} onChange={(e) => set("ag", e.target.value)} className="w-48">
          <option value="">Todos</option>
          {options.ags.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Estado de la venta">
        <NativeSelect value={F.st} onChange={(e) => set("st", e.target.value)} className="w-48">
          <option value="">Todos</option>
          {options.sts.map(([s, n]) => (
            <option key={s} value={s}>
              {s} ({n})
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Buscar">
        <Input value={F.q} onChange={(e) => set("q", e.target.value)} placeholder="Cliente, DNI, asesor…" className="w-52" />
      </Field>
    </>
  );

  const chipBar = chips.length > 0 && (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map(([k, t, clear]) => (
        <button key={k} type="button" onClick={clear} className="inline-flex items-center gap-1 rounded-full border bg-muted/50 px-2.5 py-0.5 text-xs hover:border-brand hover:text-brand">
          {t} <X className="size-3" />
        </button>
      ))}
      <button type="button" onClick={reset} className="text-xs font-medium text-brand">
        Limpiar filtros
      </button>
    </div>
  );

  return (
    <>
      <TabsContent value="flujo" className="grid gap-4">
        <Card className="grid gap-3 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <DayPicker F={F} set={set} HOY={HOY} withMode />
            {F.dia && F.modo === "gestion" && (
              <Field label="Toque del día">
                <NativeSelect value={F.toque} onChange={(e) => set("toque", e.target.value as Filters["toque"])} className="w-48">
                  <option value="">Todas</option>
                  <option value="tocada">Tocadas (toque válido)</option>
                  <option value="intento">Solo intentos</option>
                  <option value="sin">Sin tocar</option>
                </NativeSelect>
              </Field>
            )}
            <Field label="Estado del flujo">
              <NativeSelect value={F.flujo} onChange={(e) => set("flujo", e.target.value)} className="w-52">
                <option value="">Todos</option>
                {Object.entries(FLUJO).map(([k, f]) => (
                  <option key={k} value={k}>
                    {f.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <div className="flex flex-wrap items-end gap-3">{common}</div>
          {chipBar}
        </Card>
        <FlowView data={data} base={base} F={F} isCurrent={isCurrent} />
      </TabsContent>
      <TabsContent value="corte" className="grid gap-4">
        <Card className="grid gap-3 p-4">
          <div className="flex flex-wrap items-end gap-3">{common}</div>
          {chipBar}
        </Card>
        <CutView data={data} base={base} />
      </TabsContent>
      <TabsContent value="ef" className="grid gap-4">
        <EffectivenessView data={data} F={F} set={set} campaigns={options.camps} />
      </TabsContent>
      <TabsContent value="reglas">
        <RulesTab />
      </TabsContent>
    </>
  );
}

function DayPicker({ F, set, HOY, withMode }: { F: Filters; set: <K extends keyof Filters>(k: K, v: Filters[K]) => void; HOY: string; withMode?: boolean }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-13 font-medium">Día</span>
      <div className="flex flex-wrap items-center gap-2">
        {withMode && (
          <div className="inline-flex h-9 overflow-hidden rounded-md border text-13" role="radiogroup" aria-label="Tipo de día">
            {(
              [
                ["gestion", "De gestión"],
                ["venta", "De venta"],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={F.modo === k}
                onClick={() => set("modo", k)}
                className={cn("px-3", F.modo === k ? "bg-foreground font-medium text-background" : "hover:bg-accent")}
              >
                {l}
              </button>
            ))}
          </div>
        )}
        <Button variant="outline" size="icon" aria-label="Día anterior" onClick={() => set("dia", addDays(F.dia || HOY, -1))}>
          <ChevronLeft />
        </Button>
        <Input type="date" value={F.dia} max={HOY} onChange={(e) => set("dia", e.target.value)} className="w-40" aria-label="Día" />
        <Button variant="outline" size="icon" aria-label="Día siguiente" disabled={(F.dia || HOY) >= HOY} onClick={() => set("dia", addDays(F.dia || HOY, 1))}>
          <ChevronRight />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => set("dia", HOY)}>
          Hoy
        </Button>
        <Button variant="ghost" size="sm" onClick={() => set("dia", "")}>
          Todos los días
        </Button>
      </div>
    </div>
  );
}

// ── Vista: flujo por venta ──

type CardDef = { k: string; l: string; t: (v: Sale) => boolean; first: "si" | "no"; si: string; no: string; bad?: boolean };

function FlowView({ data, base: base0, F, isCurrent }: { data: Report; base: Sale[]; F: Filters; isCurrent: boolean }) {
  const META = data.rules.metaDia;
  const HOY = data.today;
  const [cards, setCards] = React.useState<Record<string, "si" | "no">>({});
  const [limit, setLimit] = React.useState(40);
  const [open, setOpen] = React.useState<{ id: string; k: StepKey } | null>(null);
  const gestion = !!F.dia && F.modo === "gestion";

  const base = base0.filter((v) => !F.dia || (F.modo === "venta" ? v.dia === F.dia : diaInfo(v, F.dia).exig));
  const defs: CardDef[] = [];
  if (gestion) {
    const g = (v: Sale) => diaInfo(v, F.dia);
    defs.push(
      { k: "tocada", l: F.dia === HOY ? "Tocadas hoy" : `Tocadas el ${fDia(F.dia)}`, t: (v) => g(v).fn + g(v).cn > 0, first: "no", si: "Tocadas", no: "Sin toque válido" },
      { k: "fdia", l: `Fide ${META}/${META} del día`, t: (v) => g(v).fn >= META, first: "no", si: `Con ${META} fides`, no: `Sin ${META} fides` },
      { k: "cdia", l: `Contra ${META}/${META} del día`, t: (v) => g(v).cn >= META, first: "no", si: `Con ${META} contras`, no: `Sin ${META} contras` },
    );
  }
  const ok = (k: StepKey) => (v: Sale) => v.s[k] === "ok" || v.s[k] === "misma";
  defs.push(
    { k: "completo", l: "Flujo completo", t: (v) => v.estado === "completo", first: "no", si: "Flujo completo", no: "Flujo incompleto" },
    { k: "venta", l: "Llamada de venta", t: ok("venta"), first: "no", si: "Con llamada de venta", no: "Sin llamada de venta" },
    { k: "grab", l: "Grabación", t: ok("grab"), first: "no", si: "Con grabación", no: "Sin grabación" },
    { k: "fide", l: "Fide al día", t: ok("fide"), first: "no", si: "Fide al día", no: "Fide atrasada" },
    { k: "contra", l: "Contra al día", t: ok("contra"), first: "no", si: "Contra al día", no: "Contra atrasada" },
    { k: "casesor", l: "Canceladas · asesor", t: (v) => v.resp === "Asesor", first: "si", si: "Canceladas resp. asesor", no: "Sin cancelación de asesor", bad: true },
    { k: "cbo", l: "Canceladas · BO", t: (v) => v.resp === "BO", first: "si", si: "Canceladas resp. BO", no: "Sin cancelación de BO", bad: true },
    { k: "alerta", l: "OK en CRM sin llamada", t: (v) => v.alerts.some((a) => a.tone === "bad"), first: "si", si: "Con alerta", no: "Sin alerta", bad: true },
  );
  const active = defs.filter((c) => cards[c.k]);
  const toque = (v: Sale) => {
    if (!F.toque || !gestion) return true;
    const g = diaInfo(v, F.dia);
    const val = g.fn + g.cn;
    const it = g.fi + g.ci;
    return F.toque === "tocada" ? val > 0 : F.toque === "intento" ? it > 0 && val === 0 : it === 0;
  };
  const lista = base.filter((v) => active.every((c) => (cards[c.k] === "si") === c.t(v)) && (!F.flujo || FLUJO[F.flujo]!.fn(v)) && toque(v));
  const click = (c: CardDef) =>
    setCards((s) => {
      const st = s[c.k];
      const next = { ...s };
      if (!st) next[c.k] = c.first;
      else if (st === c.first) next[c.k] = c.first === "si" ? "no" : "si";
      else delete next[c.k];
      return next;
    });
  const n = base.length;
  const sale = open ? data.ventas.find((v) => v.id === open.id) : null;

  return (
    <>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 lg:grid-cols-6">
        <div className="grid content-start gap-0.5 bg-card p-3.5">
          <span className="text-xs text-muted-foreground">{gestion ? "Ventas a gestionar" : "Ventas"}</span>
          <span className="text-xl font-semibold tabular-nums">{num(n)}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{base.filter((v) => v.cierre && v.cierre.tipo !== "Cancelada").length} con éxito</span>
        </div>
        {defs.map((c) => {
          const si = base.filter(c.t).length;
          const st = cards[c.k];
          return (
            <button
              key={c.k}
              type="button"
              aria-pressed={!!st}
              onClick={() => click(c)}
              className={cn("grid content-start gap-0.5 bg-card p-3.5 text-left hover:bg-muted/60", st && "bg-muted/60 shadow-[inset_0_-2px_0_var(--brand)]")}
            >
              <span className="truncate text-xs text-muted-foreground">{c.l}</span>
              <span className={cn("text-xl font-semibold tabular-nums", c.bad && si > 0 && "text-destructive")}>{num(si)}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {st ? (
                  <Badge variant={st === "si" ? "success" : "danger"}>Mostrando: {st === "si" ? c.si : c.no}</Badge>
                ) : (
                  `${pc(si, n)}% · ${num(n - si)} ${c.bad ? "sin" : "no"}`
                )}
              </span>
              <span className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
                <span className={cn("block h-full", c.bad ? "bg-destructive" : "bg-foreground")} style={{ width: `${pc(si, n)}%` }} />
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <Legend className="bg-success" label="Cumplido" />
        <Legend className="bg-warning" label="Parcial" />
        <Legend className="bg-destructive" label="No se hizo" />
        <Legend className="border-2 border-dashed border-muted-foreground/60" label="Pendiente (hoy o primer día)" />
        <Legend className="border-2 border-dotted border-muted-foreground/60" label="Sin datos de SICA" />
        <span className="sm:ml-auto">Clic en una tarjeta: 1.º muestra las que no cumplen, 2.º las que cumplen, 3.º quita el filtro.</span>
      </div>
      {isCurrent && (
        <p className="-mt-2 text-xs text-muted-foreground">Con el mes en curso también se listan las ventas abiertas de meses anteriores (siguen exigiendo fide y contra cada día).</p>
      )}
      <Card className="overflow-hidden">
        <div className="hidden grid-cols-[minmax(90px,.45fr)_minmax(170px,1fr)_minmax(380px,2.5fr)_minmax(160px,.9fr)] gap-4 border-b bg-muted/50 px-4 py-2 text-xs text-muted-foreground lg:grid">
          <span>Fecha y hora de venta</span>
          <span>Cliente</span>
          <span className="grid grid-cols-4 text-center">
            <span>Llamada de venta</span>
            <span>Grabación</span>
            <span>Fide (al día)</span>
            <span>Contra (al día)</span>
          </span>
          <span>Estado y cierre</span>
        </div>
        {lista.slice(0, limit).map((v) => (
          <SaleRow key={v.id} v={v} F={F} HOY={HOY} META={META} onOpen={(k) => setOpen({ id: v.id, k })} />
        ))}
        {!lista.length && <p className="px-4 py-10 text-center text-sm text-muted-foreground">No hay ventas con estos filtros.</p>}
        {lista.length > limit && (
          <div className="flex justify-center border-t p-3">
            <Button variant="outline" onClick={() => setLimit(limit + 40)}>
              Mostrar más · quedan {num(lista.length - limit)}
            </Button>
          </div>
        )}
      </Card>
      <SaleDialog sale={sale ?? null} initial={open?.k ?? "venta"} data={data} onClose={() => setOpen(null)} />
    </>
  );
}

const Legend = ({ className, label }: { className: string; label: string }) => (
  <span className="inline-flex items-center gap-1.5">
    <span className={cn("size-2.5 rounded-full", className)} />
    {label}
  </span>
);

type StepKey = "venta" | "grab" | "fide" | "contra";
const STEP_LABEL: Record<StepKey, string> = { venta: "Llamada de venta", grab: "Grabación", fide: "Fide", contra: "Contra" };
const DOT: Record<StepState, string> = {
  ok: "border-success bg-success text-background",
  misma: "border-warning bg-warning/12 text-warning",
  partial: "border-warning bg-warning/12 text-warning",
  miss: "border-destructive bg-destructive/10 text-destructive",
  pend: "border-dashed border-muted-foreground/60 bg-card text-muted-foreground",
  nodata: "border-dotted border-muted-foreground/60 bg-card text-muted-foreground",
};
const ESTADO = { completo: ["success", "Flujo completo"], incumple: ["danger", "Incumple"], curso: ["outline", "En curso"] } as const;

function SaleRow({ v, F, HOY, META, onOpen }: { v: Sale; F: Filters; HOY: string; META: number; onOpen: (k: StepKey) => void }) {
  const [variant, txt] = ESTADO[v.estado];
  const step = (k: StepKey) => {
    const st = v.s[k];
    let inner: React.ReactNode = st === "ok" ? <Check className="size-3.5" /> : st === "miss" ? <X className="size-3.5" /> : st === "misma" || st === "partial" ? <Minus className="size-3.5" /> : st === "nodata" ? "?" : null;
    let a = "";
    let b = "";
    if (k === "venta") {
      const c = v.venta.calls.at(-1);
      [a, b] = st === "misma" ? ["En la misma llamada", "que la grabación"] : st === "nodata" ? ["Sin datos de SICA", ""] : c ? [fFH(c.t), `Duración ${fDur(c.d)}`] : ["Sin llamada", ""];
    } else if (k === "grab") {
      const c = v.grab.call;
      [a, b] = c ? [fFH(c.t), `Duración ${fDur(c.d)}`] : st === "nodata" ? ["Sin datos de SICA", ""] : ["Sin grabación", ""];
    } else {
      const p = v[k];
      const ex = p.dias.filter((d) => !d.hoy).length;
      const hoy = p.dias.find((d) => d.hoy);
      inner = (
        <span className="text-[10px] tabular-nums">
          {p.hecho}/{p.meta}
        </span>
      );
      a = ex ? `${p.diasOk} de ${ex} día${ex > 1 ? "s" : ""} al día` : "Primer día";
      b = hoy ? `Hoy: ${Math.min(hoy.n, META)}/${META}` : p.fuera ? `${p.fuera} llamadas tras el cierre` : "";
    }
    return (
      <div key={k} className="relative flex min-w-0 flex-col items-center gap-1 text-center">
        <button
          type="button"
          onClick={() => onOpen(k)}
          aria-label={`${STEP_LABEL[k]}: ver seguimiento`}
          className={cn("grid size-8 place-items-center rounded-full border-2 font-semibold transition-transform hover:scale-110", DOT[st])}
        >
          {inner}
        </button>
        <span className="text-xs font-medium">{k === "venta" ? "Venta" : STEP_LABEL[k]}</span>
        <span className={cn("max-w-full truncate text-[11px] text-muted-foreground tabular-nums", st === "miss" && "text-destructive")}>{a}</span>
        {b && <span className="max-w-full truncate text-[11px] text-muted-foreground tabular-nums">{b}</span>}
      </div>
    );
  };
  const g = F.dia && F.modo === "gestion" ? diaInfo(v, F.dia) : null;
  const c = v.cierre;
  return (
    <div className="grid gap-3 border-b px-4 py-3 last:border-0 hover:bg-muted/30 lg:grid-cols-[minmax(90px,.45fr)_minmax(170px,1fr)_minmax(380px,2.5fr)_minmax(160px,.9fr)] lg:items-center lg:gap-4">
      <div className="flex gap-2 text-13 tabular-nums lg:grid lg:gap-0.5">
        <strong>{fFecha(v.f)}</strong>
        <span className="text-muted-foreground">{v.f.slice(11, 19)}</span>
      </div>
      <div className="grid min-w-0 gap-0.5">
        <span className="truncate text-13 font-medium">{v.cli || "Cliente sin nombre"}</span>
        <span className="truncate text-xs text-muted-foreground tabular-nums">DNI: {v.dni || "—"}</span>
        <span className="truncate text-xs text-muted-foreground">Asesor: {v.ag}</span>
        <span className="truncate text-xs text-muted-foreground">Supervisor: {v.sup || "—"}</span>
      </div>
      <div className="grid grid-cols-4">{(["venta", "grab", "fide", "contra"] as const).map(step)}</div>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 lg:grid lg:justify-items-start">
        <Badge variant={variant}>{txt}</Badge>
        {g && (
          <Badge variant={g.fn + g.cn ? (g.fn >= META && g.cn >= META ? "success" : "warning") : g.fi + g.ci ? "warning" : "danger"} className="tabular-nums">
            {F.dia === HOY ? "Hoy" : fDia(F.dia)}: F {Math.min(g.fn, META)}/{META} · C {Math.min(g.cn, META)}/{META}
            {g.fi + g.ci > g.fn + g.cn ? ` · ${g.fi + g.ci - g.fn - g.cn} intentos` : ""}
          </Badge>
        )}
        {!c ? (
          <span className="text-xs text-muted-foreground">Abierta · {v.st}</span>
        ) : c.tipo === "Cancelada" ? (
          <div className="grid gap-0.5 text-xs">
            <Badge variant={v.resp === "BO" ? "danger" : "warning"}>Cancelada · resp. {v.resp ?? "—"}</Badge>
            {c.f && (
              <span className="tabular-nums">
                {fFecha(c.f)}
                {c.dias != null && ` · ${c.dias} día${c.dias === 1 ? "" : "s"} después`}
              </span>
            )}
            {c.motivo && <span className="text-muted-foreground">{c.motivo}</span>}
          </div>
        ) : (
          <div className="grid gap-0.5 text-xs">
            <span>
              {c.tipo}
              {c.f && <span className="tabular-nums"> el {fFecha(c.f)}</span>}
            </span>
            {c.dias != null && <span className="text-muted-foreground tabular-nums">{c.dias} días después</span>}
            {c.motivo && <span className="text-muted-foreground">{c.motivo}</span>}
          </div>
        )}
        {v.alerts.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {v.alerts.map((a) => (
              <Badge key={a.text} variant={a.tone === "bad" ? "danger" : "warning"} className="text-[10.5px]">
                {a.text}
              </Badge>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Detalle de una venta ──

function SaleDialog({ sale, initial, data, onClose }: { sale: Sale | null; initial: StepKey; data: Report; onClose: () => void }) {
  const [tab, setTab] = React.useState<StepKey>(initial);
  const [dia, setDia] = React.useState("");
  React.useEffect(() => {
    setTab(initial);
    setDia("");
  }, [sale?.id, initial]);
  if (!sale) return null;
  const v = sale;
  const META = data.rules.metaDia;
  const MIN = data.rules.minToque;
  const tone = (st: StepState) => (st === "ok" ? "bg-success" : st === "miss" ? "bg-destructive" : st === "pend" || st === "nodata" ? "bg-muted-foreground/50" : "bg-warning");

  let body: React.ReactNode;
  if (tab === "fide" || tab === "contra") {
    const p = v[tab];
    const lista = dia ? p.calls.filter((c) => c.t.slice(0, 10) === dia) : p.calls;
    body = (
      <>
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-4">
          <Mini label="Meta" value={`${META} por día`} />
          <Mini label="Cumplido" value={`${p.hecho} de ${p.meta}`} className={p.meta && p.hecho === p.meta ? "text-success" : "text-destructive"} />
          <Mini label="Llamadas totales" value={String(p.calls.length)} />
          <Mini label="Estado en CRM" value={p.crm.e || "—"} />
        </div>
        <div className="grid gap-2">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Cumplimiento por día · clic para filtrar</p>
          <div className="flex flex-wrap gap-1.5">
            {p.dias.map((d, i) => {
              const c = d.hoy ? "border-dashed text-muted-foreground" : d.n >= META ? "border-transparent bg-success/12 text-success" : d.n > 0 ? "border-transparent bg-warning/12 text-warning" : "border-transparent bg-destructive/10 text-destructive";
              return (
                <button
                  key={d.d}
                  type="button"
                  aria-pressed={dia === d.d}
                  onClick={() => setDia(dia === d.d ? "" : d.d)}
                  className={cn("grid min-w-20 rounded-lg border px-2 py-1 text-left text-xs", c, dia === d.d && "ring-2 ring-foreground")}
                >
                  <span>
                    Día {i + 1} · {fDia(d.d)}
                  </span>
                  <b className="text-13 tabular-nums">
                    {Math.min(d.n, META)}/{META}
                    {d.hoy ? " · hoy" : ""}
                  </b>
                  <span className="text-[10.5px] tabular-nums opacity-85">
                    {d.n} válidas · {d.i} intentos
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        {p.crm.bo && (
          <Note tone="info">
            CRM: registrado por <strong>{p.crm.bo}</strong> el {fFH(p.crm.f)}.{data.bos[p.crm.bo] === undefined && " Este usuario no está en la lista de BO oficiales."}
          </Note>
        )}
        {(p.crm.e === "Fide OK" || p.crm.e === "Contra OK") && !p.calls.length && <Note tone="bad">El CRM marca {p.crm.e}, pero ningún BO llamó a los números del cliente.</Note>}
        {p.calls.length ? (
          <Section title={`Llamadas de seguimiento${dia ? ` · ${fFecha(dia)}` : ""} (${lista.length})`}>
            <CallsTable calls={lista} bo min={MIN} />
          </Section>
        ) : (
          <Note tone="bad">Ningún BO llamó a los números de esta venta.</Note>
        )}
        {v.sin.length > 0 && (
          <Section title={`Llamadas de BO sin clasificar (${v.sin.length})`}>
            <CallsTable calls={v.sin} min={MIN} />
          </Section>
        )}
      </>
    );
  } else if (tab === "grab") {
    const c = v.grab.call;
    body = (
      <>
        {c ? (
          <>
            <Note tone="info">Detectada por: {v.grab.via}.</Note>
            <CallsTable calls={[c]} min={MIN} />
          </>
        ) : v.s.grab === "nodata" ? (
          <Note tone="info">SICA solo está descargado desde el {fFecha(data.sicaDesde)}: no hay datos de los días previos a esta venta.</Note>
        ) : (
          <Note tone="bad">
            No se encontró la lectura del contrato: ninguna llamada del asesor tipificada CONTRATO GRABADO ni de {Math.round(data.rules.grabMinSeg / 60)} minutos o más.
          </Note>
        )}
        {v.audio && (
          <Section title="Audio del contrato en el CRM">
            <audio controls preload="none" src={v.audio} className="h-9 w-full" />
          </Section>
        )}
      </>
    );
  } else {
    body = (
      <>
        {v.s.venta === "misma" && <Note tone="warn">No hay una llamada comercial aparte: la venta y la grabación parecen hechas en la misma llamada.</Note>}
        {v.venta.calls.length ? (
          <CallsTable calls={v.venta.calls} min={MIN} />
        ) : v.s.venta === "misma" ? null : v.s.venta === "nodata" ? (
          <Note tone="info">Sin datos de SICA para los días previos a esta venta.</Note>
        ) : (
          <Note tone="bad">No hay llamadas del asesor {v.ag} a los números del cliente en los 7 días previos a la venta.</Note>
        )}
      </>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100vh-48px)] max-w-4xl grid-rows-[auto_auto_minmax(0,1fr)] overflow-hidden p-0">
        <div className="border-b px-5 pt-5 pb-3">
          <DialogHeader
            title={`${STEP_LABEL[tab]} · venta ${v.id}`}
            description={`${v.cli || "Cliente sin nombre"} · DNI ${v.dni || "—"} · Asesor ${v.ag} · Supervisor ${v.sup || "—"} · Venta ${fFH(v.f)} · ${v.camp}`}
          />
        </div>
        <div className="flex gap-1 overflow-x-auto border-b px-5" role="tablist">
          {(Object.keys(STEP_LABEL) as StepKey[]).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => {
                setTab(k);
                setDia("");
              }}
              className={cn("-mb-px inline-flex items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-13 whitespace-nowrap", tab === k ? "border-brand font-medium" : "border-transparent text-muted-foreground")}
            >
              <span className={cn("size-2 rounded-full", tone(v.s[k]))} />
              {STEP_LABEL[k]}
            </button>
          ))}
        </div>
        <div className="grid content-start gap-4 overflow-y-auto px-5 pt-4 pb-5">
          {body}
          <Section title="Números del cliente">
            <div className="flex flex-wrap gap-1.5">
              {v.tels.length ? (
                v.tels.map((t) => (
                  <Badge key={t.n + t.l} variant="outline" className="tabular-nums">
                    {t.l} {t.n}
                  </Badge>
                ))
              ) : (
                <Badge variant="warning">Sin teléfono válido</Badge>
              )}
            </div>
          </Section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const Mini = ({ label, value, className }: { label: string; value: string; className?: string }) => (
  <div className="min-w-0 bg-card px-3 py-2">
    <p className="text-[11px] text-muted-foreground">{label}</p>
    <p className={cn("truncate text-[15px] font-semibold tabular-nums", className)}>{value}</p>
  </div>
);
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="grid gap-2">
    <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</p>
    {children}
  </div>
);
const Note = ({ tone, children }: { tone: "bad" | "warn" | "info"; children: React.ReactNode }) => (
  <div
    className={cn(
      "flex items-start gap-2 rounded-lg px-3 py-2.5 text-xs",
      tone === "bad" ? "bg-destructive/10 text-destructive" : tone === "warn" ? "bg-warning/12 text-warning" : "bg-muted text-foreground/80",
    )}
  >
    {tone !== "info" && <AlertTriangle className="mt-px size-3.5 shrink-0" />}
    <span>{children}</span>
  </div>
);

function CallsTable({ calls, bo, min }: { calls: Call[]; bo?: boolean; min: number }) {
  if (!calls.length) return <Note tone="info">No hay llamadas para este filtro.</Note>;
  return (
    <div className="max-h-80 overflow-auto rounded-lg border">
      <table className="w-full text-13">
        <thead className="sticky top-0 bg-muted text-left text-[11px] text-muted-foreground">
          <tr>
            <th className="px-2.5 py-1.5 font-medium">Fecha y hora</th>
            <th className="px-2.5 py-1.5 font-medium">Usuario</th>
            <th className="px-2.5 py-1.5 font-medium">Troncal</th>
            <th className="px-2.5 py-1.5 font-medium">Número</th>
            <th className="px-2.5 py-1.5 font-medium">Duración</th>
            <th className="px-2.5 py-1.5 font-medium">Tipificación</th>
            {bo && <th className="px-2.5 py-1.5 font-medium">Cuenta</th>}
          </tr>
        </thead>
        <tbody className="whitespace-nowrap tabular-nums">
          {calls.map((c, i) => {
            const no = bo && (c.fd || !c.v);
            return (
              <tr key={`${c.t}-${c.u}-${i}`} className={cn("border-t align-top", no && "opacity-60")}>
                <td className="px-2.5 py-1.5">
                  {fFH(c.t)}
                  <span className="block text-[11px] text-muted-foreground">{fRel(c.m)}</span>
                </td>
                <td className="px-2.5 py-1.5">{c.u}</td>
                <td className="px-2.5 py-1.5">{c.tr || "—"}</td>
                <td className="px-2.5 py-1.5">
                  {c.nl} {c.n}
                </td>
                <td className="px-2.5 py-1.5">{fDur(c.d)}</td>
                <td className="px-2.5 py-1.5">{c.r || "Sin tipificar"}</td>
                {bo && (
                  <td className="px-2.5 py-1.5">
                    <Badge variant={no ? "default" : "success"}>{c.fd ? "No · tras el cierre" : !c.v ? `No · menos de ${min} s` : "Sí"}</Badge>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── Vista: corte de ventas ──

function CutView({ data, base }: { data: Report; base: Sale[] }) {
  const HOY = data.today;
  const semIni = lunes(HOY);
  const enMes = (v: Sale) => v.mes === data.month;
  const fila = (xs: Sale[]) => {
    const mes = xs.filter(enMes);
    return {
      hoy: xs.filter((v) => v.dia === HOY).length,
      sem: xs.filter((v) => v.dia >= semIni && v.dia <= HOY).length,
      n: mes.length,
      inst: mes.filter((v) => v.cierre && v.cierre.tipo !== "Cancelada").length,
      ca: mes.filter((v) => v.resp === "Asesor").length,
      cb: mes.filter((v) => v.resp === "BO").length,
      abiertas: mes.filter((v) => !v.cierre).length,
      comp: mes.filter((v) => v.estado === "completo").length,
    };
  };
  type Row = ReturnType<typeof fila>;
  const t = fila(base);
  const group = (key: (v: Sale) => string) => {
    const g = new Map<string, Sale[]>();
    for (const v of base) g.set(key(v), [...(g.get(key(v)) ?? []), v]);
    return g;
  };
  const isCurrent = data.month === HOY.slice(0, 7);
  const head = (first: string) => (
    <thead className="bg-muted/50 text-left text-xs whitespace-nowrap text-muted-foreground">
      <tr>
        <th className="px-4 py-2 font-medium">{first}</th>
        {isCurrent && <th className="px-3 py-2 text-right font-medium">Hoy</th>}
        {isCurrent && <th className="px-3 py-2 text-right font-medium">Semana</th>}
        <th className="px-3 py-2 text-right font-medium">Mes</th>
        <th className="px-3 py-2 text-right font-medium">Con éxito</th>
        <th className="px-3 py-2 text-right font-medium">Cancel. asesor</th>
        <th className="px-3 py-2 text-right font-medium">Cancel. BO</th>
        <th className="px-3 py-2 text-right font-medium">% cancel.</th>
        <th className="px-3 py-2 text-right font-medium">Abiertas</th>
        <th className="px-4 py-2 font-medium">Flujo completo</th>
      </tr>
    </thead>
  );
  const tr = (name: React.ReactNode, r: Row, key: string, total?: boolean) => (
    <tr key={key} className={cn("border-t", total && "border-t-2 border-foreground/70 font-semibold")}>
      <td className="px-4 py-2">{name}</td>
      {isCurrent && <td className="px-3 py-2 text-right">{r.hoy}</td>}
      {isCurrent && <td className="px-3 py-2 text-right">{r.sem}</td>}
      <td className="px-3 py-2 text-right font-semibold">{r.n}</td>
      <td className="px-3 py-2 text-right">{r.inst}</td>
      <td className="px-3 py-2 text-right">{r.ca}</td>
      <td className="px-3 py-2 text-right">{r.cb}</td>
      <td className="px-3 py-2 text-right">{pc(r.ca + r.cb, r.n)}%</td>
      <td className="px-3 py-2 text-right">{r.abiertas}</td>
      <td className="px-4 py-2">
        <Bar p={pc(r.comp, r.n)} />
      </td>
    </tr>
  );
  const gc = group((v) => v.camp);
  const ga = group((v) => `${v.ag}\u0001${v.sup}`);
  const sem = new Map<string, Sale[]>();
  for (const v of base.filter(enMes)) sem.set(lunes(v.dia), [...(sem.get(lunes(v.dia)) ?? []), v]);
  const okp = (xs: Sale[], k: StepKey) => {
    const ex = xs.filter((v) => v.s[k] !== "pend" && v.s[k] !== "nodata");
    return pc(ex.filter((v) => v.s[k] === "ok").length, ex.length);
  };
  const etq = mesNombre(data.month);

  return (
    <>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 lg:grid-cols-6">
        {isCurrent && <Tile l="Ventas de hoy" v={t.hoy} s={`${nomDia(HOY)} ${fFecha(HOY)}`} />}
        {isCurrent && <Tile l="Ventas de la semana" v={t.sem} s={`desde el lunes ${fFecha(semIni)}`} />}
        <Tile l="Ventas del mes" v={t.n} s={etq} />
        <Tile l="Con éxito" v={t.inst} s={`${pc(t.inst, t.n)}% del mes (instaladas, entregadas…)`} />
        <Tile l="Canceladas" v={t.ca + t.cb} s={`${t.ca} asesor · ${t.cb} BO`} />
        <Tile l="Flujo completo" v={`${pc(t.comp, t.n)}%`} s={`${t.comp} ventas del mes`} />
      </div>
      <TableCard title="Por campaña">
        {head(`Campaña · ${etq}`)}
        <tbody className="tabular-nums">
          {[...gc.keys()].sort().map((k) => tr(k, fila(gc.get(k)!), k))}
          {tr("Total", t, "total", true)}
        </tbody>
      </TableCard>
      <TableCard title="Por asesor" hint="ordenado por ventas del mes">
        {head("Asesor · Supervisor")}
        <tbody className="tabular-nums">
          {[...ga.entries()]
            .map(([k, xs]) => [k, fila(xs)] as const)
            .filter(([, r]) => r.n || r.sem || r.hoy)
            .sort((a, b) => b[1].n - a[1].n)
            .map(([k, r]) => {
              const [a, s] = k.split("\u0001");
              return tr(
                <>
                  {a}
                  <span className="block text-[11px] text-muted-foreground">{s || "—"}</span>
                </>,
                r,
                k,
              );
            })}
        </tbody>
      </TableCard>
      <TableCard title="Seguimiento semanal" hint="semanas de lunes a domingo, por fecha de venta">
        <thead className="bg-muted/50 text-left text-xs whitespace-nowrap text-muted-foreground">
          <tr>
            {["Semana", "Ventas", "Con éxito", "Cancel. asesor", "Cancel. BO", "Abiertas", "Grabación", "Fide al día", "Contra al día"].map((h, i) => (
              <th key={h} className={cn("px-3 py-2 font-medium", i ? "text-right" : "pl-4")}>
                {h}
              </th>
            ))}
            <th className="px-4 py-2 font-medium">Flujo completo</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {[...sem.keys()]
            .sort()
            .reverse()
            .map((k) => {
              const xs = sem.get(k)!;
              return (
                <tr key={k} className="border-t">
                  <td className="px-4 py-2 whitespace-nowrap">
                    {fDia(k)} – {fDia(addDays(k, 6))} {k === semIni && <Badge variant="outline">actual</Badge>}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">{xs.length}</td>
                  <td className="px-3 py-2 text-right">{xs.filter((v) => v.cierre && v.cierre.tipo !== "Cancelada").length}</td>
                  <td className="px-3 py-2 text-right">{xs.filter((v) => v.resp === "Asesor").length}</td>
                  <td className="px-3 py-2 text-right">{xs.filter((v) => v.resp === "BO").length}</td>
                  <td className="px-3 py-2 text-right">{xs.filter((v) => !v.cierre).length}</td>
                  <td className="px-3 py-2 text-right">{okp(xs, "grab")}%</td>
                  <td className="px-3 py-2 text-right">{okp(xs, "fide")}%</td>
                  <td className="px-3 py-2 text-right">{okp(xs, "contra")}%</td>
                  <td className="px-4 py-2">
                    <Bar p={pc(xs.filter((v) => v.estado === "completo").length, xs.length)} />
                  </td>
                </tr>
              );
            })}
        </tbody>
      </TableCard>
    </>
  );
}

const Tile = ({ l, v, s }: { l: string; v: React.ReactNode; s: string }) => (
  <div className="grid content-start gap-0.5 bg-card p-3.5">
    <span className="text-xs text-muted-foreground">{l}</span>
    <span className="text-xl font-semibold tabular-nums">{typeof v === "number" ? num(v) : v}</span>
    <span className="text-xs text-muted-foreground tabular-nums">{s}</span>
  </div>
);
const Bar = ({ p }: { p: number }) => (
  <span className="inline-flex items-center gap-2 whitespace-nowrap">
    <span className="inline-block h-1.5 w-16 overflow-hidden rounded-full bg-muted">
      <span className="block h-full bg-success" style={{ width: `${p}%` }} />
    </span>
    {p}%
  </span>
);
const TableCard = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <Card className="overflow-hidden">
    <div className="border-b px-4 py-3 font-semibold">
      {title} {hint && <span className="text-xs font-normal text-muted-foreground">· {hint}</span>}
    </div>
    <div className="overflow-x-auto">
      <table className="w-full text-13">{children}</table>
    </div>
  </Card>
);

// ── Vista: efectividad por troncal ──

type Ef = { c: Call; grupo: "BO" | "Asesor"; camp: string; dia: string; h: number; ef: boolean };

function EffectivenessView({ data, F, set, campaigns }: { data: Report; F: Filters; set: <K extends keyof Filters>(k: K, v: Filters[K]) => void; campaigns: string[] }) {
  const MIN = data.rules.minToque;
  const [card, setCard] = React.useState("");
  const [openTr, setOpenTr] = React.useState("");
  const all = React.useMemo(() => {
    const out: Ef[] = [];
    const seen = new Set<string>();
    const add = (v: Sale, c: Call | null, grupo: Ef["grupo"]) => {
      if (!c) return;
      const k = `${c.t}|${c.u}|${c.tr}|${c.n}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ c, grupo, camp: v.camp, dia: c.t.slice(0, 10), h: Number(c.t.slice(11, 13)), ef: !!c.r && !c.r.startsWith("*") && c.d >= MIN });
    };
    for (const v of data.ventas) {
      for (const c of v.venta.calls) add(v, c, "Asesor");
      add(v, v.grab.call, "Asesor");
      for (const c of [...v.fide.calls, ...v.contra.calls, ...v.sin]) add(v, c, "BO");
    }
    return out;
  }, [data, MIN]);
  const CARDS = [
    { k: "ef", l: "Efectivas", t: (x: Ef) => x.ef },
    { k: "sinT", l: "Sin tipificar", t: (x: Ef) => !x.c.r },
    { k: "sis", l: "Tipificadas por sistema", t: (x: Ef) => x.c.r.startsWith("*") },
    { k: "corta", l: `Menos de ${MIN} s`, t: (x: Ef) => x.c.d < MIN },
  ];
  const sinUser = all.filter((x) => (!F.camp || x.camp === F.camp) && (!F.dia || x.dia === F.dia) && (!F.grupo || x.grupo === F.grupo) && (!F.tipo || x.c.ct === F.tipo));
  const todas = sinUser.filter((x) => !F.user || x.c.u === F.user);
  const users = [...new Set(sinUser.map((x) => x.c.u))].sort();
  const stats = (xs: Ef[]) => {
    const durs = xs.map((x) => x.c.d).sort((a, b) => a - b);
    return {
      n: xs.length,
      ef: xs.filter((x) => x.ef).length,
      sinT: xs.filter((x) => !x.c.r).length,
      sis: xs.filter((x) => x.c.r.startsWith("*")).length,
      corta: xs.filter((x) => x.c.d < MIN).length,
      med: xs.length ? durs[Math.floor(xs.length / 2)]! : 0,
      min: xs.reduce((s, x) => s + x.c.d, 0) / 60,
    };
  };
  const tot0 = stats(todas);
  const cur = CARDS.find((c) => c.k === card);
  const xs = cur ? todas.filter(cur.t) : todas;
  const tot = stats(xs);
  const porTr = new Map<string, Ef[]>();
  for (const x of xs) porTr.set(x.c.tr || "Sin troncal", [...(porTr.get(x.c.tr || "Sin troncal") ?? []), x]);
  const trs = [...porTr.keys()].sort((a, b) => porTr.get(b)!.length - porTr.get(a)!.length);
  const horas = [...new Set(xs.map((x) => x.h))].sort((a, b) => a - b);
  const fila = (name: React.ReactNode, s: ReturnType<typeof stats>, key: string, cls?: string) => (
    <tr key={key} className={cn("border-t", cls)}>
      <td className="px-4 py-2 whitespace-nowrap">{name}</td>
      <td className="px-3 py-2 text-right">{num(s.n)}</td>
      <td className="px-3 py-2">
        <Bar p={pc(s.ef, s.n)} />
      </td>
      <td className="px-3 py-2 text-right">{pc(s.sinT, s.n)}%</td>
      <td className="px-3 py-2 text-right">{pc(s.sis, s.n)}%</td>
      <td className="px-3 py-2 text-right">{pc(s.corta, s.n)}%</td>
      <td className="px-3 py-2 text-right">{fDur(s.med)}</td>
      <td className="px-4 py-2 text-right">{num(Math.round(s.min))}</td>
    </tr>
  );

  return (
    <>
      <Card className="grid gap-3 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <DayPicker F={F} set={set} HOY={data.today} />
          <Field label="Campaña">
            <NativeSelect value={F.camp} onChange={(e) => set("camp", e.target.value)} className="w-52">
              <option value="">Todas</option>
              {campaigns.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Quién llama">
            <NativeSelect value={F.grupo} onChange={(e) => set("grupo", e.target.value as Filters["grupo"])} className="w-44">
              <option value="">BO y asesores</option>
              <option value="BO">Solo BO</option>
              <option value="Asesor">Solo asesores</option>
            </NativeSelect>
          </Field>
          <Field label="Tipo de llamada">
            <NativeSelect value={F.tipo} onChange={(e) => set("tipo", e.target.value)} className="w-48">
              <option value="">Manual y predictivo</option>
              <option>Manual</option>
              <option>Predictivo</option>
            </NativeSelect>
          </Field>
          <Field label="Usuario">
            <NativeSelect value={F.user} onChange={(e) => set("user", e.target.value)} className="w-52">
              <option value="">Todos</option>
              {users.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">
          Llamadas de asesores y BO a los clientes de estas ventas, por la troncal por la que salieron. Efectiva = tipificada por una persona y de {MIN} s o más; no efectiva = sin
          tipificar, tipificada por el sistema (empieza con *) o más corta. El día se aplica a la fecha de la llamada.
        </p>
      </Card>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-5">
        <Tile l="Llamadas" v={tot0.n} s={`${num(Math.round(tot0.min))} min hablados`} />
        {CARDS.map((c) => {
          const v = todas.filter(c.t).length;
          return (
            <button
              key={c.k}
              type="button"
              aria-pressed={card === c.k}
              onClick={() => setCard(card === c.k ? "" : c.k)}
              className={cn("grid content-start gap-0.5 bg-card p-3.5 text-left hover:bg-muted/60", card === c.k && "bg-muted/60 shadow-[inset_0_-2px_0_var(--brand)]")}
            >
              <span className="truncate text-xs text-muted-foreground">{c.l}</span>
              <span className={cn("text-xl font-semibold tabular-nums", c.k !== "ef" && "text-destructive")}>{pc(v, tot0.n)}%</span>
              <span className="text-xs text-muted-foreground tabular-nums">{card === c.k ? <Badge variant="outline">Filtrando</Badge> : `${num(v)} llamadas`}</span>
            </button>
          );
        })}
      </div>
      <TableCard title="Por troncal" hint="clic en una troncal para ver sus usuarios">
        <thead className="bg-muted/50 text-left text-xs whitespace-nowrap text-muted-foreground">
          <tr>
            <th className="px-4 py-2 font-medium">Troncal</th>
            <th className="px-3 py-2 text-right font-medium">Llamadas</th>
            <th className="px-3 py-2 font-medium">Efectivas</th>
            <th className="px-3 py-2 text-right font-medium">Sin tipificar</th>
            <th className="px-3 py-2 text-right font-medium">Sistema</th>
            <th className="px-3 py-2 text-right font-medium">Menos de {MIN} s</th>
            <th className="px-3 py-2 text-right font-medium">Duración mediana</th>
            <th className="px-4 py-2 text-right font-medium">Minutos</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {trs.flatMap((t) => {
            const ab = openTr === t;
            const rows = [
              fila(
                <button type="button" className="font-medium" aria-expanded={ab} onClick={() => setOpenTr(ab ? "" : t)}>
                  {ab ? "▾" : "▸"} {t}
                </button>,
                stats(porTr.get(t)!),
                t,
              ),
            ];
            if (ab) {
              const pu = new Map<string, Ef[]>();
              for (const x of porTr.get(t)!) pu.set(x.c.u, [...(pu.get(x.c.u) ?? []), x]);
              [...pu.keys()]
                .sort((a, b) => pu.get(b)!.length - pu.get(a)!.length)
                .forEach((u) => rows.push(fila(<span className="pl-5">{u}</span>, stats(pu.get(u)!), `${t}|${u}`, "bg-muted/40 text-xs")));
            }
            return rows;
          })}
          {trs.length ? fila("Total", tot, "total", "border-t-2 border-foreground/70 font-semibold") : (
            <tr>
              <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                No hay llamadas con estos filtros.
              </td>
            </tr>
          )}
        </tbody>
      </TableCard>
      {trs.length > 0 && (
        <TableCard title="Efectividad por hora del día" hint="% de llamadas efectivas · debajo, cuántas llamadas">
          <thead className="bg-muted/50 text-xs whitespace-nowrap text-muted-foreground">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Troncal</th>
              {horas.map((h) => (
                <th key={h} className="px-2 py-2 font-medium">
                  {String(h).padStart(2, "0")}:00
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {trs.map((t) => (
              <tr key={t} className="border-t">
                <td className="px-4 py-2 whitespace-nowrap">{t}</td>
                {horas.map((h) => {
                  const c = porTr.get(t)!.filter((x) => x.h === h);
                  if (!c.length) return <td key={h} />;
                  const p = pc(c.filter((x) => x.ef).length, c.length);
                  return (
                    <td
                      key={h}
                      className="px-2 py-1.5 text-center font-medium"
                      style={{ background: `color-mix(in oklab, var(--success) ${Math.round(p * 0.8)}%, transparent)` }}
                      title={`${c.length} llamadas`}
                    >
                      {p}%<span className="block text-[10px] font-normal text-muted-foreground">{c.length}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </TableCard>
      )}
    </>
  );
}

// ── Reglas y lista de BO ──

function RulesTab() {
  const { data } = useQuery({ queryKey: ["admin-reports", "seguimiento-bo", "reglas"], queryFn: () => api.get<Config>("/admin-reports/seguimiento-bo/reglas") });
  const [cfg, setCfg] = React.useState<Config | null>(null);
  const { run, pending } = useAction();
  React.useEffect(() => {
    if (data && !cfg) setCfg(data);
  }, [data, cfg]);
  if (!cfg) return <Skeleton className="h-64" />;
  const numField = (k: "metaDia" | "minToque" | "grabMinSeg" | "diasAsesor" | "maxClientesTel", label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <Input type="number" min={0} value={cfg[k]} onChange={(e) => setCfg({ ...cfg, [k]: Number(e.target.value) })} className="w-32" />
    </Field>
  );
  const save = () =>
    run(
      () =>
        api.put<Config>("/admin-reports/seguimiento-bo/reglas", {
          ...cfg,
          bos: cfg.bos.filter((b) => b.name.trim()),
          aliases: cfg.aliases.filter((a) => a.from.trim() && a.to.trim()),
        }),
      { success: "Reglas guardadas: el seguimiento se recalcula con ellas", invalidate: [["admin-reports", "seguimiento-bo"]] },
    );

  return (
    <div className="grid max-w-4xl gap-6">
      <Card>
        <CardHeader>
          <div className="grid gap-1">
            <CardTitle className="flex items-center gap-2">
              <ListChecks className="size-4" /> Reglas del seguimiento
            </CardTitle>
            <CardDescription>Se aplican al calcular: un cambio se ve en todas las ventas, también en las de meses anteriores.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {numField("metaDia", "Fides y contras por día", "Cuántas de cada una se exigen cada día")}
          {numField("minToque", "Toque válido (segundos)", "Una llamada de BO más corta no cuenta")}
          {numField("grabMinSeg", "Grabación sin tipificar (segundos)", "Llamada del asesor que se toma como lectura del contrato")}
          {numField("diasAsesor", "Días de responsabilidad del asesor", "Cancelada hasta estos días después de la venta = asesor; después = BO")}
          {numField("maxClientesTel", "Clientes por número", "Un número de más clientes (centralitas) no se usa")}
          <Field label="Ventas desde" hint="Primer día de venta que se sigue">
            <Input type="date" value={cfg.desde} onChange={(e) => setCfg({ ...cfg, desde: e.target.value })} className="w-44" />
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <div className="grid gap-1">
            <CardTitle>BO oficiales</CardTitle>
            <CardDescription>Solo cuentan como fide y contra las llamadas de estas personas. El nombre debe ser igual al usuario de SICA (sin importar tildes ni mayúsculas).</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="grid gap-2">
          {cfg.bos.map((b, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_36px] gap-2">
              <Input value={b.name} placeholder="Nombre en SICA" aria-label="BO" onChange={(e) => setCfg({ ...cfg, bos: cfg.bos.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <Input
                value={b.campaign}
                placeholder="Campaña asignada"
                aria-label="Campaña asignada"
                onChange={(e) => setCfg({ ...cfg, bos: cfg.bos.map((x, j) => (j === i ? { ...x, campaign: e.target.value } : x)) })}
              />
              <Button variant="ghost" size="icon" aria-label={`Quitar ${b.name}`} onClick={() => setCfg({ ...cfg, bos: cfg.bos.filter((_, j) => j !== i) })}>
                <Trash2 className="text-destructive" />
              </Button>
            </div>
          ))}
          <Button variant="outline" className="w-fit" onClick={() => setCfg({ ...cfg, bos: [...cfg.bos, { name: "", campaign: "" }] })}>
            <Plus /> Agregar BO
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <div className="grid gap-1">
            <CardTitle>Mismo usuario con otro nombre</CardTitle>
            <CardDescription>Cuando SICA o el CRM escriben distinto el nombre de una persona (por ejemplo MUXAUL MAYURI → MIJAIL MAYURI).</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="grid gap-2">
          {cfg.aliases.map((a, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_36px] gap-2">
              <Input value={a.from} placeholder="Como aparece" aria-label="Como aparece" onChange={(e) => setCfg({ ...cfg, aliases: cfg.aliases.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)) })} />
              <Input value={a.to} placeholder="Nombre correcto" aria-label="Nombre correcto" onChange={(e) => setCfg({ ...cfg, aliases: cfg.aliases.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)) })} />
              <Button variant="ghost" size="icon" aria-label="Quitar" onClick={() => setCfg({ ...cfg, aliases: cfg.aliases.filter((_, j) => j !== i) })}>
                <Trash2 className="text-destructive" />
              </Button>
            </div>
          ))}
          <Button variant="outline" className="w-fit" onClick={() => setCfg({ ...cfg, aliases: [...cfg.aliases, { from: "", to: "" }] })}>
            <Plus /> Agregar equivalencia
          </Button>
        </CardContent>
      </Card>
      <Button onClick={save} loading={pending} className="w-fit">
        <Save /> Guardar reglas
      </Button>
    </div>
  );
}
