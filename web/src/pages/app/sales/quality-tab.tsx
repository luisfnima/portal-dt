import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { api } from "@/lib/api";
import { BarList, ChartCard } from "@/components/charts";
import { Card, Skeleton } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { OutcomeBar, Story, TONE, capitalize, int, monthShort, pct, type Filters, type Rates } from "./shared";

type Quality = {
  from: string;
  matureLimit: string;
  cohorts: (Rates & { month: string; mature: Rates; isMature: boolean })[];
  byCampaign: (Rates & { key: string; label: string; advisorCancels: number; boCancels: number; cancelsWithoutDate: number; medianDaysToSuccess: number | null; medianDaysToCancel: number | null; successWithoutDate: number })[];
  reasons: { reason: string; count: number }[];
  followUp: null | { sales: number; fideOk: Rates; fideNo: Rates; contraOk: Rates; bothOk: Rates; none: Rates };
  dataQuality: { cancelledWithoutReason: number; cancelled: number; reRegistered: number; supervisorVariants: { supervisor: string; variants: string[] }[]; withoutSupervisor: number };
};

export function QualityTab({ filters }: { filters: Filters }) {
  const { data: d } = useQuery({
    queryKey: ["ventas", "calidad", filters.campaigns, filters.supervisors],
    queryFn: () => api.get<Quality>(`/ventas/calidad?campaigns=${filters.campaigns.join(",")}&supervisors=${filters.supervisors.join(",")}`),
  });
  if (!d) return <Skeleton className="h-96" />;
  const mature = d.cohorts.filter((c) => c.mature.sales >= 30);
  const last = mature.at(-1);
  const first = mature[0];
  const worst = d.byCampaign.filter((c) => c.sales >= 30).sort((a, b) => (b.cancelRate ?? 0) - (a.cancelRate ?? 0))[0];
  const advTotal = d.byCampaign.reduce((a, c) => a + c.advisorCancels, 0);
  const boTotal = d.byCampaign.reduce((a, c) => a + c.boCancels, 0);
  const fu = d.followUp;
  const topReason = d.reasons.find((r) => r.reason !== "SIN MOTIVO REGISTRADO");
  const dq = d.dataQuality;

  return (
    <div className="grid gap-5">
      <Story title="Por qué se caen las ventas">
        {last && first && (
          <p>
            Comparando ventas con al menos 30 días (ya maduras), la cancelación pasó de <b>{pct(first.mature.cancelRate)}</b> en {monthShort(first.month)} a{" "}
            <b className={(last.mature.cancelRate ?? 0) > (first.mature.cancelRate ?? 0) ? "text-destructive" : "text-success"}>{pct(last.mature.cancelRate)}</b> en {monthShort(last.month)}.
          </p>
        )}
        {worst && (
          <p>
            La campaña con más caídas es <b>{worst.label}</b>: se cancela el <b className="text-destructive">{pct(worst.cancelRate)}</b> de lo vendido
            {worst.advisorCancels + worst.boCancels > 0 && (
              <>
                , y el <b>{pct(worst.advisorCancels / (worst.advisorCancels + worst.boCancels))}</b> de esas cancelaciones ocurre en los primeros 3 días (responsabilidad del asesor: calidad de la venta)
              </>
            )}
            .
          </p>
        )}
        {fu && (
          <p>
            En telefonía, las ventas con <b>fide y contra OK</b> se cancelan un <b className="text-success">{pct(fu.bothOk.cancelRate)}</b>; sin ningún seguimiento, un{" "}
            <b className="text-destructive">{pct(fu.none.cancelRate)}</b>. El seguimiento del BO se asocia a {fu.none.cancelRate && fu.bothOk.cancelRate ? `${Math.round(((fu.none.cancelRate - fu.bothOk.cancelRate) * 100))} puntos menos` : "menos"} de cancelación.
          </p>
        )}
        {topReason && (
          <p>
            El motivo más frecuente es <b>{capitalize(topReason.reason.toLowerCase())}</b> ({int(topReason.count)}).
            {dq.cancelledWithoutReason > 0 && ` Pero ${pct(dq.cancelledWithoutReason / Math.max(1, dq.cancelled))} de las cancelaciones no tiene motivo registrado: sin ese dato no se puede corregir la causa.`}
          </p>
        )}
      </Story>

      <div className="grid gap-5 lg:grid-cols-2">
        <ChartCard title="Cancelación por mes de venta" description="Barra clara: todas las ventas del mes. Barra oscura: solo las que ya tienen 30 días o más (comparables).">
          <div className="grid gap-2">
            {d.cohorts.map((c) => (
              <div key={c.month} className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-3 text-13">
                <span className="text-muted-foreground">{monthShort(c.month)}</span>
                <div className="grid gap-1">
                  <div className="h-2 rounded-r bg-destructive/25" style={{ width: `${(c.cancelRate ?? 0) * 100}%` }} title={`Todas: ${pct(c.cancelRate)}`} />
                  <div className="h-2 rounded-r" style={{ width: `${(c.mature.cancelRate ?? 0) * 100}%`, background: TONE.cancelled }} title={`Maduras: ${pct(c.mature.cancelRate)} de ${c.mature.sales}`} />
                </div>
                <span className="text-right font-medium tabular-nums">{c.mature.sales ? pct(c.mature.cancelRate) : <span className="text-xs text-muted-foreground">aún no</span>}</span>
              </div>
            ))}
          </div>
        </ChartCard>

        <ChartCard title="Motivos de cancelación" description="Ventas canceladas con 30 días o más.">
          <BarList rows={d.reasons.slice(0, 10).map((r) => ({ label: capitalize(r.reason.toLowerCase()), value: r.count, hint: "Cancelaciones" }))} color={TONE.cancelled} format={int} />
        </ChartCard>
      </div>

      <Card className="overflow-hidden">
        <div className="px-5 pt-5 pb-3">
          <h3 className="text-sm font-semibold">Calidad por campaña</h3>
          <p className="text-13 text-muted-foreground">
            Ventas desde {monthShort(d.from.slice(0, 7))} con 30 días o más. Cancelación en ≤ 3 días = asesor; después = BO. En total: {int(advTotal)} del asesor y {int(boTotal)} del BO.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-13">
            <thead>
              <tr className="border-y bg-muted/50 text-left text-xs text-muted-foreground">
                <th className="px-5 py-2 font-medium">Campaña</th>
                <th className="px-3 py-2 text-right font-medium">Ventas</th>
                <th className="w-48 px-3 py-2 font-medium">Resultado</th>
                <th className="px-3 py-2 text-right font-medium">Cancel.</th>
                <th className="w-44 px-3 py-2 font-medium">¿Quién? asesor / BO</th>
                <th className="px-3 py-2 text-right font-medium">Días a éxito</th>
                <th className="px-5 py-2 text-right font-medium">Días a cancelar</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {d.byCampaign.map((c) => {
                const known = c.advisorCancels + c.boCancels;
                return (
                  <tr key={c.key} className="border-b last:border-0">
                    <td className="px-5 py-2.5 font-medium">{c.label}</td>
                    <td className="px-3 py-2.5 text-right">{int(c.sales)}</td>
                    <td className="px-3 py-2.5">
                      <OutcomeBar r={c} />
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-destructive">{pct(c.cancelRate)}</td>
                    <td className="px-3 py-2.5">
                      {known ? (
                        <div className="grid gap-1">
                          <div className="flex h-2 overflow-hidden rounded-full bg-muted">
                            <div style={{ width: `${(c.advisorCancels / known) * 100}%`, background: "var(--viz-ink)" }} />
                            <div style={{ width: `${(c.boCancels / known) * 100}%`, background: TONE.open }} />
                          </div>
                          <span className="text-xs text-muted-foreground">
                            {int(c.advisorCancels)} asesor · {int(c.boCancels)} BO
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs text-warning">{c.cancelled ? "El CRM no registra la fecha de cancelación" : "—"}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right">{c.medianDaysToSuccess ?? <span className="text-xs text-muted-foreground">sin fecha</span>}</td>
                    <td className="px-5 py-2.5 text-right">{c.medianDaysToCancel ?? <span className="text-xs text-muted-foreground">sin fecha</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t px-5 py-2.5 text-xs text-muted-foreground">Días = mediana desde la venta hasta la instalación/entrega o la cancelación, cuando el CRM registra esa fecha.</p>
      </Card>

      {fu && (
        <ChartCard title="Efecto del seguimiento del BO (telefonía)" description={`${int(fu.sales)} ventas con 30 días o más. Cancelación según el seguimiento registrado en el CRM.`}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(
              [
                ["Fide y contra OK", fu.bothOk],
                ["Solo fide OK", fu.fideOk],
                ["Contra OK", fu.contraOk],
                ["Sin seguimiento OK", fu.none],
              ] as const
            ).map(([l, r]) => (
              <div key={l} className="rounded-lg border p-4">
                <p className="text-xs text-muted-foreground">{l}</p>
                <p className={cn("text-2xl font-semibold tabular-nums", (r.cancelRate ?? 0) > 0.5 ? "text-destructive" : (r.cancelRate ?? 0) < 0.35 ? "text-success" : "text-warning")}>{pct(r.cancelRate)}</p>
                <p className="text-xs text-muted-foreground">cancelación · {int(r.sales)} ventas</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Es una asociación, no prueba causa: una venta ya cancelada tampoco recibe seguimiento. Aun así, la diferencia es grande y consistente.</p>
        </ChartCard>
      )}

      <Card className="grid gap-3 p-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <AlertTriangle className="size-4 text-warning" /> Fiabilidad de los datos
        </h3>
        <ul className="grid gap-2 text-13">
          <li>
            <b>{pct(dq.cancelledWithoutReason / Math.max(1, dq.cancelled))}</b> de las cancelaciones ({int(dq.cancelledWithoutReason)}) no tiene motivo en el CRM.
          </li>
          {d.byCampaign.some((c) => c.cancelsWithoutDate > 0) && (
            <li>
              Sin fecha de cancelación: {d.byCampaign.filter((c) => c.cancelsWithoutDate > 0).map((c) => `${c.label} (${int(c.cancelsWithoutDate)})`).join(", ")}. Ahí no se puede separar asesor y BO.
            </li>
          )}
          <li>
            <b>{int(dq.reRegistered)}</b> fichas de telefonía repiten documento, campaña y día (re-registros tras cancelar o corregir): inflan ventas y cancelaciones.
          </li>
          {dq.supervisorVariants.length > 0 && (
            <li>
              Supervisores unificados por homologación: {dq.supervisorVariants.map((v) => `${v.supervisor} (${v.variants.join(" / ")})`).join("; ")}.
            </li>
          )}
          {dq.withoutSupervisor > 0 && <li>{int(dq.withoutSupervisor)} fichas sin supervisor.</li>}
        </ul>
      </Card>
    </div>
  );
}
