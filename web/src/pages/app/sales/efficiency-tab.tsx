import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { BarList, ChartCard } from "@/components/charts";
import { Card, Skeleton } from "@/components/ui/misc";
import { Stat, Story, TONE, int, money, monthLabel, pct, qs, type Filters, type Rates } from "./shared";

type Eff = {
  month: string;
  coverage: { days: number; from: string | null; to: string | null };
  total: { cost: number; sales: number; success: number; costPerSale: number | null; costPerSuccess: number | null; unmatchedSales: number };
  campaigns: (Rates & { campaign: string; cost: number; calls: number; minutes: number; predictiveShare: number | null; shortShare: number | null; costPerSale: number | null; costPerSuccess: number | null })[];
};

export function EfficiencyTab({ filters }: { filters: Filters }) {
  const { data: d } = useQuery({ queryKey: ["ventas", "eficiencia", filters.month], queryFn: () => api.get<Eff>(`/ventas/eficiencia?${qs({ ...filters, campaigns: [], supervisors: [] })}`) });
  if (!d) return <Skeleton className="h-96" />;
  const withSales = d.campaigns.filter((c) => c.sales > 0 && c.costPerSale != null);
  const priciest = [...withSales].sort((a, b) => b.costPerSale! - a.costPerSale!)[0];
  const cheapest = [...withSales].sort((a, b) => a.costPerSale! - b.costPerSale!)[0];
  const noSales = d.campaigns.filter((c) => c.sales === 0 && c.cost > 1);

  return (
    <div className="grid gap-5">
      <Story title={`Coste de vender en ${monthLabel(d.month)}`}>
        <p>
          La telefonía de SICA costó <b>{money(d.total.cost)}</b> y se registraron <b>{int(d.total.sales)} ventas</b>: en promedio <b>{money(d.total.costPerSale)}</b> por venta y{" "}
          <b>{money(d.total.costPerSuccess)}</b> por venta exitosa.
        </p>
        {priciest && cheapest && priciest.campaign !== cheapest.campaign && (
          <p>
            Vender en <b>{priciest.campaign}</b> cuesta <b className="text-destructive">{money(priciest.costPerSale)}</b> por venta; en <b>{cheapest.campaign}</b>, <b className="text-success">{money(cheapest.costPerSale)}</b>{" "}
            ({Math.round(priciest.costPerSale! / Math.max(0.01, cheapest.costPerSale!))} veces menos). En telefonía el marcador predictivo y las llamadas cortas explican la mayor parte del gasto.
          </p>
        )}
        {noSales.length > 0 && <p className="text-warning">Con gasto pero sin ventas asignadas: {noSales.map((c) => `${c.campaign} (${money(c.cost)})`).join(", ")}.</p>}
      </Story>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Gasto telefónico" value={money(d.total.cost)} sub={`${d.coverage.days} días de SICA descargados`} />
        <Stat label="Coste por venta" value={money(d.total.costPerSale)} sub={`${int(d.total.sales)} ventas`} />
        <Stat label="Coste por venta exitosa" value={money(d.total.costPerSuccess)} tone="text-success" sub={`${int(d.total.success)} instaladas / entregadas`} />
        <Stat label="Ventas sin cruce" value={int(d.total.unmatchedSales)} sub="Asesores sin usuario en SICA con el mismo nombre" />
      </div>

      <ChartCard title="Coste por venta según campaña de SICA" description="Gasto de la campaña ÷ ventas de los asesores que más hablaron en ella este mes.">
        <BarList rows={withSales.map((c) => ({ label: c.campaign, value: c.costPerSale!, hint: "S/ por venta" }))} color={TONE.cancelled} format={(v) => money(v)} />
      </ChartCard>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-13">
            <thead>
              <tr className="border-y bg-muted/50 text-left text-xs text-muted-foreground">
                <th className="px-5 py-2 font-medium">Campaña (SICA)</th>
                <th className="px-3 py-2 text-right font-medium">Gasto</th>
                <th className="px-3 py-2 text-right font-medium">Llamadas</th>
                <th className="px-3 py-2 text-right font-medium">% predictivo</th>
                <th className="px-3 py-2 text-right font-medium">% &lt; 1 min</th>
                <th className="px-3 py-2 text-right font-medium">Ventas</th>
                <th className="px-3 py-2 text-right font-medium">Éxito</th>
                <th className="px-3 py-2 text-right font-medium">S/ por venta</th>
                <th className="px-5 py-2 text-right font-medium">S/ por éxito</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {d.campaigns.map((c) => (
                <tr key={c.campaign} className="border-b last:border-0">
                  <td className="px-5 py-2.5 font-medium">{c.campaign}</td>
                  <td className="px-3 py-2.5 text-right">{money(c.cost)}</td>
                  <td className="px-3 py-2.5 text-right">{int(c.calls)}</td>
                  <td className="px-3 py-2.5 text-right">{pct(c.predictiveShare)}</td>
                  <td className="px-3 py-2.5 text-right">{pct(c.shortShare)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold">{int(c.sales)}</td>
                  <td className="px-3 py-2.5 text-right text-success">{int(c.success)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold">{money(c.costPerSale)}</td>
                  <td className="px-5 py-2.5 text-right">{money(c.costPerSuccess)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t px-5 py-2.5 text-xs text-muted-foreground">
          Las campañas de SICA no coinciden 1 a 1 con las del CRM (p. ej. Telefonía Huandoy en SICA vende como Telefonía Izaguirre en el CRM): cada asesor se asigna a la campaña de SICA donde más habló. Coste por segundo con las tarifas de Reportes administrativos.
        </p>
      </Card>
    </div>
  );
}
