import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ChartCard, ColumnChart } from "@/components/charts";
import { Card, Skeleton } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { Delta, OutcomeBar, OutcomeLegend, Stat, Story, TONE, attainmentTone, int, monthLabel, pct, qs, type Filters, type Rates } from "./shared";

type Row = Rates & { key: string; label: string; projection: number; target: number; targetSuccess: number; attainment: number | null; campaigns?: string[] };
type Summary = {
  month: string;
  cutoff: string;
  isCurrent: boolean;
  businessDays: { total: number; elapsed: number; remaining: number };
  total: Rates & { projection: number; projectionSuccess: number; target: number; targetSuccess: number };
  previous: Rates & { month: string; to: string };
  byCampaign: Row[];
  bySupervisor: Row[];
  days: { day: string; sales: number; success: number; cancelled: number; business: boolean }[];
  activeAgents: number;
};

function Breakdown({ title, rows, showCampaigns }: { title: string; rows: Row[]; showCampaigns?: boolean }) {
  const withTarget = rows.some((r) => r.target > 0);
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5 pb-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <OutcomeLegend />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-13">
          <thead>
            <tr className="border-y bg-muted/50 text-left text-xs text-muted-foreground">
              <th className="px-5 py-2 font-medium">{showCampaigns ? "Supervisor" : "Campaña"}</th>
              <th className="px-3 py-2 text-right font-medium">Ventas</th>
              <th className="w-56 px-3 py-2 font-medium">Resultado</th>
              <th className="px-3 py-2 text-right font-medium">Éxito</th>
              <th className="px-3 py-2 text-right font-medium">Cancel.</th>
              <th className="px-3 py-2 text-right font-medium">Proyección</th>
              {withTarget && <th className="px-3 py-2 text-right font-medium">Objetivo</th>}
              {withTarget && <th className="px-5 py-2 text-right font-medium">Cumplimiento</th>}
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((r) => (
              <tr key={r.key} className="border-b last:border-0 hover:bg-muted/30">
                <td className="px-5 py-2.5">
                  <div className="font-medium">{r.label}</div>
                  {showCampaigns && r.campaigns && <div className="text-xs text-muted-foreground">{r.campaigns.join(" · ")}</div>}
                </td>
                <td className="px-3 py-2.5 text-right font-semibold">{int(r.sales)}</td>
                <td className="px-3 py-2.5">
                  <OutcomeBar r={r} />
                </td>
                <td className="px-3 py-2.5 text-right text-success">{pct(r.successRate)}</td>
                <td className="px-3 py-2.5 text-right text-destructive">{pct(r.cancelRate)}</td>
                <td className="px-3 py-2.5 text-right">{int(r.projection)}</td>
                {withTarget && <td className="px-3 py-2.5 text-right">{r.target ? int(r.target) : "—"}</td>}
                {withTarget && <td className={cn("px-5 py-2.5 text-right font-semibold", attainmentTone(r.target ? r.projection / r.target : null))}>{r.target ? pct(r.projection / r.target) : "—"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function SummaryTab({ filters }: { filters: Filters }) {
  const { data: d } = useQuery({ queryKey: ["ventas", "resumen", filters], queryFn: () => api.get<Summary>(`/ventas/resumen?${qs(filters)}`) });
  if (!d) return <Skeleton className="h-96" />;
  const t = d.total;
  const hasTarget = t.target > 0;
  const projAttain = hasTarget ? t.projection / t.target : null;
  const worst = d.byCampaign.filter((c) => c.sales >= 20).sort((a, b) => (b.cancelRate ?? 0) - (a.cancelRate ?? 0))[0];
  const best = d.byCampaign.filter((c) => c.sales >= 20).sort((a, b) => (b.successRate ?? 0) - (a.successRate ?? 0))[0];
  const growth = d.previous.sales ? (t.sales - d.previous.sales) / d.previous.sales : null;
  const behind = d.bySupervisor.filter((s) => s.target && s.projection / s.target < 0.8);

  return (
    <div className="grid gap-5">
      <Story title={`Lectura de ${monthLabel(d.month)}`}>
        <p>
          {d.isCurrent ? "Llevamos" : "Se cerraron"} <b>{int(t.sales)} ventas</b>
          {d.isCurrent && (
            <>
              {" "}
              en {d.businessDays.elapsed} de {d.businessDays.total} días hábiles. A este ritmo el mes cierra en <b>~{int(t.projection)}</b>
            </>
          )}
          {hasTarget ? (
            <>
              {" "}
              frente a un objetivo de <b>{int(t.target)}</b> (<span className={attainmentTone(projAttain)}>{pct(projAttain)}</span>).
            </>
          ) : (
            <>. Aún no hay objetivos cargados para este mes (pestaña Objetivos).</>
          )}
        </p>
        {growth != null && (
          <p>
            Al mismo corte de {monthLabel(d.previous.month)} había {int(d.previous.sales)}: <b className={growth >= 0 ? "text-success" : "text-destructive"}>{growth >= 0 ? "+" : ""}{pct(growth)}</b>.
          </p>
        )}
        <p>
          El <b className="text-success">{pct(t.successRate)}</b> ya está instalado o entregado, el {pct(t.open && t.sales ? t.open / t.sales : 0)} sigue en curso y el{" "}
          <b className="text-destructive">{pct(t.cancelRate)}</b> se canceló.
          {d.isCurrent && " Ojo: la cancelación del mes en curso sube con los días, porque las ventas recientes aún no maduran (compárala en Calidad de venta)."}
        </p>
        {worst && best && worst.key !== best.key && (
          <p>
            <b>{best.label}</b> tiene la mejor conversión ({pct(best.successRate)}); <b>{worst.label}</b> la cancelación más alta ({pct(worst.cancelRate)}).
          </p>
        )}
        {behind.length > 0 && (
          <p className="text-destructive">
            Por debajo del 80% de su objetivo proyectado: {behind.map((b) => b.label).join(", ")}.
          </p>
        )}
      </Story>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Ventas del mes" value={int(t.sales)} sub={<Delta now={t.sales} before={d.previous.sales} />} />
        {/* En el mes en curso las tasas aún están madurando: compararlas con un mes cerrado engaña */}
        <Stat
          label="Éxito (instaladas / entregadas)"
          value={int(t.success)}
          tone="text-success"
          sub={<>{pct(t.successRate)} de las ventas · {d.isCurrent ? "aún madurando" : <Delta now={t.successRate} before={d.previous.successRate} asPct />}</>}
        />
        <Stat
          label="Canceladas"
          value={int(t.cancelled)}
          tone="text-destructive"
          sub={<>{pct(t.cancelRate)} · {d.isCurrent ? "aún madurando (ver Calidad)" : <Delta now={t.cancelRate} before={d.previous.cancelRate} upIsGood={false} asPct />}</>}
        />
        <Stat
          label={hasTarget ? "Proyección vs objetivo" : "Proyección a fin de mes"}
          value={int(t.projection)}
          tone={attainmentTone(projAttain)}
          sub={hasTarget ? <>Objetivo {int(t.target)} · {pct(projAttain)}</> : <>{d.businessDays.remaining} días hábiles restantes · {d.activeAgents} asesores con venta</>}
        />
      </div>

      <ChartCard title="Ventas por día" description="Cada barra se divide según cómo terminó la venta. Los fines de semana casi no hay ventas.">
        <ColumnChart
          bucket="day"
          height={200}
          data={d.days.map((x) => ({ key: x.day, success: x.success, open: x.sales - x.success - x.cancelled, cancelled: x.cancelled }))}
          series={[
            { key: "success", label: "Éxito", color: TONE.success },
            { key: "open", label: "En curso", color: TONE.open },
            { key: "cancelled", label: "Cancelada", color: TONE.cancelled },
          ]}
        />
      </ChartCard>

      <Breakdown title="Por campaña" rows={d.byCampaign} />
      <Breakdown title="Por supervisor" rows={d.bySupervisor} showCampaigns />
    </div>
  );
}
