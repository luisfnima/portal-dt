import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Bot, Coins, KeyRound, PhoneCall, Plus, RefreshCw, Router, Save, Timer, Trash2, Wallet } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { MODULE_SUBPAGES, SUBPAGE_PARAM } from "@/lib/modules";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";
import { PageHeader, StatCard } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/form";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/misc";

// ── Tipos de la API ──

type Stats = {
  name: string;
  calls: number;
  secMobile: number;
  secFixed: number;
  secOther: number;
  costSec: { mobile: number; fixed: number };
  costMin: { mobile: number; fixed: number };
  secNoRate: number;
};
type Base = Omit<Stats, "name">;
/** Dos formas de partir el mismo coste: tipo de marcación y duración de la llamada */
type Parts = { predictive: Base; manual: Base; short: Base; long: Base };
type Campaign = Stats & { parts: Parts };
type Trunk = Stats & { hasRate: boolean; rate: Rate | null };
type Country = "ES" | "PE";
type Rate = { trunk: string; mobile: number; fixed: number; country?: Country };
type SyncState = { at?: string; ok?: boolean; error?: string | null; pending?: boolean };
type Consumption = {
  month: string;
  months: string[];
  coverage: { days: number; from: string | null; to: string | null };
  sync: SyncState;
  total: Base & { parts: Parts };
  campaigns: Campaign[];
  trunks: Trunk[];
};
type SicaConfig = { url: string; tokenSet: boolean; from: string };

/** Cómo se cobra. Decisión del negocio: siempre por segundo exacto, nunca redondeado al minuto */
type Mode = "sec" | "min";
const MODE: Mode = "sec";

// ── Formatos ──

const soles = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 0 });
const money = (n: number) => soles.format(n);
/** Importe sin el símbolo (para columnas cuyo encabezado ya dice S/) */
const amount = new Intl.NumberFormat("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mins = (sec: number) => int.format(sec / 60);
const cost = (s: Omit<Stats, "name">, mode: Mode) => (mode === "sec" ? s.costSec : s.costMin);
const totalCost = (s: Omit<Stats, "name">, mode: Mode) => cost(s, mode).mobile + cost(s, mode).fixed;
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

function monthLabel(m: string) {
  const [y, mo] = m.split("-").map(Number);
  const s = new Date(Date.UTC(y!, mo! - 1, 15)).toLocaleDateString("es-PE", { month: "long", year: "numeric", timeZone: "UTC" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const dayLabel = (d: string | null) => (d ? d.split("-").reverse().slice(0, 2).join("/") : "—");

const qk = (month: string) => ["admin-reports", "consumo", month];

/** Reportes del módulo: los mismos que muestra el menú lateral como subnivel (lib/modules.ts) */
const REPORTS = MODULE_SUBPAGES["reportes-admin"]!;

/** Reportes administrativos: contenedor; cada reporte se elige desde el subnivel del menú lateral */
export function AdminReportsScreen() {
  const [params] = useSearchParams();
  const current = REPORTS.find((r) => r.key === params.get(SUBPAGE_PARAM)) ?? REPORTS[0]!;

  return (
    <>
      <PageHeader title="Reportes administrativos" description="Reportes de gestión con costos de la operación. Solo los ve el Administrador." />
      <div className="min-w-0">{current.key === "consumos" && <ConsumptionReport />}</div>
    </>
  );
}

/** Subpágina: reporte de consumo (SICA) */
function ConsumptionReport() {
  const [month, setMonth] = React.useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "America/Lima" }).slice(0, 7));
  const { data, isLoading, error } = useQuery({
    queryKey: qk(month),
    queryFn: () => api.get<Consumption>(`/admin-reports/consumo?month=${month}`),
    refetchInterval: 60_000,
  });

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <h2 className="text-lg font-semibold tracking-tight">Reporte de consumo</h2>
          <p className="text-13 text-muted-foreground">Consumo telefónico según la API de grabaciones de SICA, cobrado por segundo con la tarifa en soles de cada operador.</p>
        </div>
        <SyncButton data={data} />
      </div>
      <Tabs defaultValue="consumo" className="grid gap-6">
        <TabsList className="w-fit max-w-full overflow-x-auto">
          <TabsTrigger value="consumo">
            <Wallet /> Consumo telefónico
          </TabsTrigger>
          <TabsTrigger value="tarifas">
            <Coins /> Tarifas
          </TabsTrigger>
          <TabsTrigger value="conexion">
            <KeyRound /> Conexión SICA
          </TabsTrigger>
        </TabsList>
        <TabsContent value="consumo" className="grid gap-6">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Mes">
              <NativeSelect value={month} onChange={(e) => setMonth(e.target.value)} className="w-48">
                {(data?.months ?? [month]).map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {data && (
              <p className="pb-2 text-xs text-muted-foreground">
                {data.coverage.days
                  ? `Llamadas del ${dayLabel(data.coverage.from)} al ${dayLabel(data.coverage.to)} · ${data.coverage.days} días descargados`
                  : "Este mes todavía no tiene llamadas descargadas"}
              </p>
            )}
          </div>
          {error ? (
            <Card className="p-6 text-sm text-destructive">{(error as Error).message}</Card>
          ) : isLoading || !data ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-28" />
              ))}
            </div>
          ) : (
            <ConsumptionView data={data} mode={MODE} />
          )}
        </TabsContent>
        <TabsContent value="tarifas">
          <RatesTab month={month} />
        </TabsContent>
        <TabsContent value="conexion">
          <ConnectionTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function SyncButton({ data }: { data?: Consumption }) {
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
              Cargando histórico…
            </Badge>
          ) : (
            <>SICA · {timeAgo(s.at)}</>
          )}
        </span>
      )}
      <Button
        variant="outline"
        loading={pending}
        onClick={() => run(() => api.post("/admin-reports/sincronizar"), { success: "Sincronización pedida: el worker la hace en menos de un minuto" })}
      >
        <RefreshCw /> Actualizar ahora
      </Button>
    </div>
  );
}

function ConsumptionView({ data, mode }: { data: Consumption; mode: Mode }) {
  const t = data.total;
  const p = t.parts;
  const all = totalCost(t, mode);
  const noRate = data.trunks.filter((x) => !x.hasRate && x.calls > 0);
  return (
    <div className="grid gap-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Coste del mes"
          value={money(all)}
          icon={Wallet}
          accent
          hint={`${int.format(t.calls)} llamadas · cobrando por segundo`}
        />
        <StatCard
          label="Marcador predictivo"
          value={money(totalCost(p.predictive, mode))}
          icon={Bot}
          hint={`${pct(totalCost(p.predictive, mode), all)} del coste · ${int.format(p.predictive.calls)} llamadas`}
        />
        <StatCard
          label="Llamadas manuales"
          value={money(totalCost(p.manual, mode))}
          icon={PhoneCall}
          hint={`${pct(totalCost(p.manual, mode), all)} del coste · ${int.format(p.manual.calls)} llamadas`}
        />
        <StatCard
          label="Llamadas de menos de 1 min"
          value={money(totalCost(p.short, mode))}
          icon={Timer}
          hint={`${pct(totalCost(p.short, mode), all)} del coste · ${int.format(p.short.calls)} llamadas (${pct(p.short.calls, t.calls)} del total)`}
        />
      </div>

      {noRate.length > 0 && (
        <Card className="flex flex-wrap items-center gap-2 border-warning/40 bg-warning/5 px-4 py-3 text-13">
          <span className="font-medium text-warning">Operadores sin tarifa:</span>
          {noRate.map((x) => (
            <Badge key={x.name} variant="warning">
              {x.name} · {mins(x.secMobile + x.secFixed + x.secOther)} min
            </Badge>
          ))}
          <span className="text-muted-foreground">No suman al coste. Agrégalos en la pestaña Tarifas.</span>
        </Card>
      )}

      {t.calls > 0 && <CostStory data={data} mode={mode} />}

      <Card className="overflow-hidden">
        <CardHeader>
          <div className="grid gap-1">
            <CardTitle>Coste por campaña</CardTitle>
            <CardDescription>
              El coste total de cada campaña y cómo se reparte: quién marca (negro predictivo, gris manual) y cuánto dura la llamada (rojo menos de 1 min, rosado 1 min o más). Cada par suma el coste total; las barras bajo el coste muestran esa proporción.
            </CardDescription>
          </div>
        </CardHeader>
        <ConsumptionTable campaigns={data.campaigns} total={t} mode={mode} />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader>
          <div className="grid gap-1">
            <CardTitle className="flex items-center gap-2">
              <Router className="size-4" /> Por operador
            </CardTitle>
            <CardDescription>Troncal por la que salió cada llamada, con la tarifa aplicada (S/ por minuto).</CardDescription>
          </div>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full text-13">
            <thead>
              <tr className="border-y bg-muted/50 text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-medium">Operador</th>
                <th className="px-4 py-2 text-right font-medium">Tarifa móvil</th>
                <th className="px-4 py-2 text-right font-medium">Tarifa fijo</th>
                <th className="px-4 py-2 text-right font-medium">Llamadas</th>
                <th className="px-4 py-2 text-right font-medium">Min móvil</th>
                <th className="px-4 py-2 text-right font-medium">Min fijo</th>
                <th className="px-4 py-2 text-right font-medium">Coste</th>
                <th className="px-4 py-2 text-right font-medium">% del coste</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.trunks.map((x) => {
                const tc = totalCost(x, mode);
                const all = totalCost(t, mode);
                return (
                  <tr key={x.name} className="border-b last:border-0">
                    <td className="px-4 py-2 font-medium">
                      {x.name} {!x.hasRate && <Badge variant="warning">Sin tarifa</Badge>}
                      {x.rate?.country === "PE" && <Badge variant="outline">Perú</Badge>}
                    </td>
                    <td className="px-4 py-2 text-right">{x.rate ? x.rate.mobile : "—"}</td>
                    <td className="px-4 py-2 text-right">{x.rate ? x.rate.fixed : "—"}</td>
                    <td className="px-4 py-2 text-right">{int.format(x.calls)}</td>
                    <td className="px-4 py-2 text-right">{mins(x.secMobile)}</td>
                    <td className="px-4 py-2 text-right">{mins(x.secFixed)}</td>
                    <td className="px-4 py-2 text-right font-medium">{money(tc)}</td>
                    <td className="px-4 py-2 text-right text-muted-foreground">{all ? `${Math.round((tc / all) * 100)}%` : "—"}</td>
                  </tr>
                );
              })}
              {!data.trunks.length && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    Sin llamadas en este mes
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

type Slice = { name: string; value: number; className: string };

/** Barra 100 %: dos partes del mismo total */
function SplitBar({ label, a, b }: { label: string; a: Slice; b: Slice }) {
  const total = a.value + b.value;
  const pa = total ? Math.round((a.value / total) * 100) : 0;
  return (
    <div className="grid gap-1.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${a.name} ${pa}%, ${b.name} ${100 - pa}%`}>
        <div className={a.className} style={{ width: `${pa}%` }} />
        <div className={b.className} style={{ width: `${100 - pa}%` }} />
      </div>
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs">
        {[
          [a, pa],
          [b, 100 - pa],
        ].map(([x, v]) => (
          <span key={(x as Slice).name} className="flex items-center gap-1.5">
            <span className={cn("size-2 rounded-full", (x as Slice).className)} />
            {(x as Slice).name} · <span className="font-medium tabular-nums">{money((x as Slice).value)}</span>
            <span className="text-muted-foreground">({v as number}%)</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Lectura del mes: de dónde sale el coste */
function CostStory({ data, mode }: { data: Consumption; mode: Mode }) {
  const t = data.total;
  const p = t.parts;
  const all = totalCost(t, mode);
  const pred = totalCost(p.predictive, mode);
  const man = totalCost(p.manual, mode);
  const short = totalCost(p.short, mode);
  const long = totalCost(p.long, mode);
  const top = data.campaigns[0];
  const avgShort = p.short.calls ? (p.short.secMobile + p.short.secFixed + p.short.secOther) / p.short.calls : 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cómo se forma el coste de {monthLabel(data.month).toLowerCase()}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid max-w-[80ch] gap-2 text-sm leading-relaxed">
          <p>
            Se pagaron <strong>{money(all)}</strong> por <strong>{int.format(t.calls)}</strong> llamadas. El <strong>marcador predictivo</strong> generó el{" "}
            <strong>{pct(pred, all)}</strong> del coste ({money(pred)}) y las <strong>llamadas manuales</strong> el {pct(man, all)} ({money(man)}).
          </p>
          <p>
            El <strong>{pct(p.short.calls, t.calls)}</strong> de las llamadas duró <strong>menos de un minuto</strong> ({Math.round(avgShort)} s en promedio: buzones, no contesta,
            cuelgues) y se llevó <strong>{money(short)}</strong>, el {pct(short, all)} del coste. Las de un minuto o más, donde hay conversación, fueron{" "}
            {int.format(p.long.calls)} y costaron {money(long)}.
          </p>
          {top && (
            <p className="text-muted-foreground">
              La campaña que más gasta es <strong className="text-foreground">{top.name}</strong>: {money(totalCost(top, mode))}, el {pct(totalCost(top, mode), all)} del total.
            </p>
          )}
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <SplitBar label="Quién marca" a={{ name: "Predictivo", value: pred, className: TONE.predictive.bar }} b={{ name: "Manual", value: man, className: TONE.manual.bar }} />
          <SplitBar label="Cuánto dura" a={{ name: "Menos de 1 min", value: short, className: TONE.short.bar }} b={{ name: "1 min o más", value: long, className: TONE.long.bar }} />
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Colores de los cortes, iguales en barras, tabla y correo:
 * quién marca → Predictivo (negro) / Manual (gris) · cuánto dura → menos de 1 min (rojo) / 1 min o más (rosado)
 */
const TONE = {
  predictive: { bar: "bg-foreground", head: "bg-foreground/[0.07] border-t-foreground", cell: "bg-foreground/[0.03]", text: "text-foreground" },
  manual: { bar: "bg-muted-foreground/45", head: "bg-muted-foreground/[0.10] border-t-muted-foreground/50", cell: "bg-muted-foreground/[0.04]", text: "text-muted-foreground" },
  short: { bar: "bg-brand", head: "bg-brand/[0.08] border-t-brand", cell: "bg-brand/[0.04]", text: "text-brand" },
  long: { bar: "bg-brand/30", head: "bg-brand/[0.04] border-t-brand/35", cell: "bg-brand/[0.02]", text: "text-brand/80" },
} as const;
type ToneKey = keyof typeof TONE;

/** Barra fina 100 %: proporción entre dos partes */
function MiniBar({ a, b, toneA, toneB, title }: { a: number; b: number; toneA: ToneKey; toneB: ToneKey; title: string }) {
  const pa = a + b ? Math.round((a / (a + b)) * 100) : 0;
  return (
    <div className="flex h-1 w-28 overflow-hidden rounded-full bg-muted" title={`${title}: ${pa}% / ${100 - pa}%`}>
      <div className={TONE[toneA].bar} style={{ width: `${pa}%` }} />
      <div className={TONE[toneB].bar} style={{ width: `${100 - pa}%` }} />
    </div>
  );
}

function PartCells({ s, mode, tone }: { s: Base; mode: Mode; tone: ToneKey }) {
  const t = TONE[tone];
  return (
    <>
      <td className={cn("px-2.5 py-2 text-right text-muted-foreground", t.cell)}>{int.format(s.calls)}</td>
      <td className={cn("px-2.5 py-2 text-right font-medium", t.cell, t.text)}>{amount.format(totalCost(s, mode))}</td>
    </>
  );
}

function CampaignRow({ name, r, mode, all, total }: { name: string; r: Base & { parts: Parts }; mode: Mode; all: number; total?: boolean }) {
  const c = totalCost(r, mode);
  const p = r.parts;
  return (
    <tr className={cn(total ? "border-t-2 border-foreground/80 font-semibold" : "border-b hover:bg-muted/30")}>
      <td className="px-4 py-2.5 font-medium whitespace-nowrap">{name}</td>
      <td className="px-2.5 py-2.5 text-right">
        <div className={cn("whitespace-nowrap", total ? "font-bold" : "font-semibold")}>{money(c)}</div>
        <div className="mt-1.5 grid justify-end gap-1">
          <MiniBar a={totalCost(p.predictive, mode)} b={totalCost(p.manual, mode)} toneA="predictive" toneB="manual" title="Predictivo / Manual" />
          <MiniBar a={totalCost(p.short, mode)} b={totalCost(p.long, mode)} toneA="short" toneB="long" title="Menos de 1 min / 1 min o más" />
        </div>
      </td>
      <td className="px-2.5 py-2.5 text-right text-muted-foreground">{total ? "100%" : pct(c, all)}</td>
      <td className="border-r px-2.5 py-2.5 text-right">{int.format(r.calls)}</td>
      <PartCells s={p.predictive} mode={mode} tone="predictive" />
      <PartCells s={p.manual} mode={mode} tone="manual" />
      <PartCells s={p.short} mode={mode} tone="short" />
      <PartCells s={p.long} mode={mode} tone="long" />
    </tr>
  );
}

function GroupHead({ label, tone }: { label: string; tone: ToneKey }) {
  return (
    <th colSpan={2} className={cn("border-t-[3px] px-2.5 pt-2 pb-1 text-center font-semibold text-foreground", TONE[tone].head)}>
      <span className="inline-flex items-center gap-1.5">
        <span className={cn("size-2 rounded-full", TONE[tone].bar)} />
        {label}
      </span>
    </th>
  );
}

function ConsumptionTable({ campaigns, total, mode }: { campaigns: Campaign[]; total: Base & { parts: Parts }; mode: Mode }) {
  const all = totalCost(total, mode);
  const sub = (tone: ToneKey) => cn("px-2.5 pt-1 pb-2 text-right font-medium", TONE[tone].head.split(" ")[0]);
  const fixed = "px-2.5 py-2 text-right align-bottom font-medium";
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1000px] text-13">
        <thead className="text-xs whitespace-nowrap text-muted-foreground">
          <tr>
            <th rowSpan={2} className="border-b px-4 py-2 text-left align-bottom font-medium">
              Campaña
            </th>
            <th rowSpan={2} className={cn(fixed, "border-b")}>
              Coste total
            </th>
            <th rowSpan={2} className={cn(fixed, "border-b")}>
              %
            </th>
            <th rowSpan={2} className={cn(fixed, "border-r border-b")}>
              Llamadas
            </th>
            <GroupHead label="Predictivo" tone="predictive" />
            <GroupHead label="Manual" tone="manual" />
            <GroupHead label="Menos de 1 min" tone="short" />
            <GroupHead label="1 min o más" tone="long" />
          </tr>
          <tr className="border-b">
            {(["predictive", "manual", "short", "long"] as const).flatMap((t) => [
              <th key={`${t}-n`} className={sub(t)}>
                Llamadas
              </th>,
              <th key={`${t}-s`} className={sub(t)}>
                S/
              </th>,
            ])}
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {campaigns.map((c) => (
            <CampaignRow key={c.name} name={c.name} r={c} mode={mode} all={all} />
          ))}
          {campaigns.length ? (
            <CampaignRow name="Total" r={total} mode={mode} all={all} total />
          ) : (
            <tr>
              <td colSpan={12} className="px-4 py-8 text-center text-muted-foreground">
                Sin llamadas en este mes
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ── Tarifas ──

function RatesTab({ month }: { month: string }) {
  const { data } = useQuery({ queryKey: ["admin-reports", "tarifas"], queryFn: () => api.get<Rate[]>("/admin-reports/tarifas") });
  const [rows, setRows] = React.useState<{ trunk: string; mobile: string; fixed: string; country: Country }[] | null>(null);
  const { run, pending } = useAction();
  React.useEffect(() => {
    if (data && !rows) setRows(data.map((r) => ({ trunk: r.trunk, mobile: String(r.mobile), fixed: String(r.fixed), country: r.country ?? "ES" })));
  }, [data, rows]);
  if (!rows) return <Skeleton className="h-64" />;
  const set = (i: number, k: "trunk" | "mobile" | "fixed" | "country", v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = () =>
    run(
      () =>
        api.put<Rate[]>("/admin-reports/tarifas", {
          rates: rows
            .filter((r) => r.trunk.trim())
            .map((r) => ({ trunk: r.trunk.trim(), mobile: Number(r.mobile.replace(",", ".")) || 0, fixed: Number(r.fixed.replace(",", ".")) || 0, country: r.country })),
        }),
      { success: "Tarifas guardadas", invalidate: [["admin-reports", "tarifas"], qk(month)] },
    );

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <div className="grid gap-1">
          <CardTitle>Coste por minuto de cada operador</CardTitle>
          <CardDescription>
            En soles por minuto. El nombre debe ser igual a la troncal de SICA. El país define qué números son móviles (España: 6 y 7 · Perú: 9). Los cambios recalculan todos los meses.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="grid grid-cols-[minmax(0,1fr)_104px_110px_110px_36px] gap-2 text-xs font-medium text-muted-foreground">
          <span>Operador</span>
          <span>Llama a</span>
          <span>Móvil (S/)</span>
          <span>Fijo (S/)</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_104px_110px_110px_36px] gap-2">
            <Input value={r.trunk} onChange={(e) => set(i, "trunk", e.target.value)} aria-label="Operador" />
            <NativeSelect value={r.country} onChange={(e) => set(i, "country", e.target.value)} aria-label="País">
              <option value="ES">España</option>
              <option value="PE">Perú</option>
            </NativeSelect>
            <Input value={r.mobile} onChange={(e) => set(i, "mobile", e.target.value)} inputMode="decimal" aria-label="Tarifa móvil" />
            <Input value={r.fixed} onChange={(e) => set(i, "fixed", e.target.value)} inputMode="decimal" aria-label="Tarifa fijo" />
            <Button variant="ghost" size="icon" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Quitar ${r.trunk}`}>
              <Trash2 className="text-destructive" />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2 pt-2">
          <Button variant="outline" onClick={() => setRows([...rows, { trunk: "", mobile: "0", fixed: "0", country: "ES" }])}>
            <Plus /> Agregar operador
          </Button>
          <Button onClick={save} loading={pending}>
            <Save /> Guardar tarifas
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ── Conexión ──

function ConnectionTab() {
  return (
    <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
      <SicaConnectionCard />
      <HealthCard />
    </div>
  );
}

type Health = {
  status: { key: string; label: string; where: string; at: string | null; ageMin: number | null; problem: string | null }[];
  worker: { at: string | null; online: boolean };
  recipients: string[];
  customRecipients: string[];
};

/** Estado de las sincronizaciones automáticas y a quién se avisa si fallan */
function HealthCard() {
  const { data } = useQuery({ queryKey: ["admin-reports", "salud"], queryFn: () => api.get<Health>("/admin-reports/salud"), refetchInterval: 60_000 });
  const { run, pending } = useAction();
  const [emails, setEmails] = React.useState<string | null>(null);
  if (!data) return <Skeleton className="h-64" />;
  const value = emails ?? data.customRecipients.join(", ");
  return (
    <Card>
      <CardHeader>
        <div className="grid gap-1">
          <CardTitle>Monitor y avisos</CardTitle>
          <CardDescription>El worker actualiza todo solo. Si algo deja de actualizarse más de 30 minutos, avisa por correo (una vez cada 6 h) y otra vez cuando se restablece.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ul className="grid gap-2 text-13">
          <li className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
            <span className="font-medium">Worker (procesos automáticos)</span>
            {data.worker.online ? <Badge variant="success" dot>Activo</Badge> : <Badge variant="danger" dot>Detenido{data.worker.at ? ` · ${timeAgo(data.worker.at)}` : ""}</Badge>}
          </li>
          {data.status.map((s) => (
            <li key={s.key} className="grid gap-0.5 rounded-lg border px-3 py-2">
              <span className="flex items-center justify-between gap-3">
                <span className="font-medium">{s.label}</span>
                {s.problem ? <Badge variant="danger" dot>Revisar</Badge> : <Badge variant="success" dot>Al día</Badge>}
              </span>
              <span className={cn("text-xs", s.problem ? "text-destructive" : "text-muted-foreground")}>
                {s.problem ?? (s.at ? `Actualizado ${timeAgo(s.at)}` : "")}
              </span>
            </li>
          ))}
        </ul>
        <Field label="Avisar a" hint={data.customRecipients.length ? "Correos separados por coma." : `Vacío = los Administradores (${data.recipients.join(", ") || "ninguno"}). Correos separados por coma.`}>
          <Input value={value} onChange={(e) => setEmails(e.target.value)} placeholder="sistemas@dreamteam.com.pe" />
        </Field>
        <div>
          <Button
            variant="outline"
            loading={pending}
            onClick={() =>
              run(
                () =>
                  api.put("/admin-reports/salud/correos", {
                    emails: value
                      .split(/[,;\s]+/)
                      .map((x) => x.trim())
                      .filter(Boolean),
                  }),
                { success: "Destinatarios de avisos guardados", invalidate: [["admin-reports", "salud"]] },
              )
            }
          >
            <Save /> Guardar destinatarios
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function SicaConnectionCard() {
  const { data } = useQuery({ queryKey: ["admin-reports", "conexion"], queryFn: () => api.get<SicaConfig>("/admin-reports/conexion") });
  const { run, pending } = useAction();
  const [url, setUrl] = React.useState<string | null>(null);
  const [from, setFrom] = React.useState<string | null>(null);
  const [token, setToken] = React.useState("");
  if (!data) return <Skeleton className="h-64" />;
  return (
    <Card>
      <CardHeader>
        <div className="grid gap-1">
          <CardTitle className="flex items-center gap-2">
            API de grabaciones de SICA
            {data.tokenSet ? (
              <Badge variant="success" dot>
                Token cargado
              </Badge>
            ) : (
              <Badge variant="warning" dot>
                Falta el token
              </Badge>
            )}
          </CardTitle>
          <CardDescription>El worker descarga las llamadas de todas las campañas cada 15 minutos. El número del cliente no se guarda.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <Field label="URL">
          <Input value={url ?? data.url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        <Field label="Token (Bearer)" hint={data.tokenSet ? "Guardado y cifrado. Escribe solo si quieres reemplazarlo." : "Token de la API de SICA"}>
          <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={data.tokenSet ? "•••••••••••••" : ""} autoComplete="new-password" />
        </Field>
        <Field label="Descargar llamadas desde" hint="Primer día del histórico. Los días anteriores no se descargan.">
          <Input type="date" value={from ?? data.from} onChange={(e) => setFrom(e.target.value)} className="w-48" />
        </Field>
        <div>
          <Button
            loading={pending}
            onClick={() =>
              run(
                async () => {
                  const res = await api.put("/admin-reports/conexion", { url: url ?? undefined, from: from ?? undefined, token: token || undefined });
                  setToken("");
                  return res;
                },
                { success: "Conexión guardada. Las llamadas se descargan en segundo plano y los meses van apareciendo en el selector.", invalidate: [["admin-reports"]] },
              )
            }
          >
            <Save /> Guardar
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
