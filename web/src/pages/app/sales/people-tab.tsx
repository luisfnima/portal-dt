import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Download, Search, Trophy } from "lucide-react";
import { api } from "@/lib/api";
import { cn, initials } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Card, Skeleton } from "@/components/ui/misc";
import { Story, attainmentTone, int, monthLabel, pct, qs, type Filters, type Rates } from "./shared";

type Agent = Rates & {
  key: string;
  label: string;
  campaignKey: string;
  campaign: string;
  supervisor: string;
  advisorCancels: number;
  previous: number;
  growth: number | null;
  target: number;
  attainment: number | null;
  daysWithSales: number;
  sicaHours: number | null;
  sicaCalls: number | null;
  conversations: number | null;
  salesPerHour: number | null;
  flags: string[];
};
type People = { month: string; cutoff: string; previous: { month: string; to: string }; agents: Agent[] };

type SortKey = "sales" | "successRate" | "cancelRate" | "growth" | "attainment" | "salesPerHour" | "sicaHours";

function exportCsv(rows: Agent[], month: string) {
  const head = ["Posición", "Asesor", "Campaña", "Supervisor", "Ventas", "Éxito %", "Cancelación %", "Cancel. ≤3 días", "Mes anterior (mismo corte)", "Objetivo", "Cumplimiento %", "Horas SICA", "Ventas por hora", "Días con venta", "Alertas"];
  const body = rows.map((a, i) => [
    i + 1,
    a.label,
    a.campaign,
    a.supervisor,
    a.sales,
    a.successRate == null ? "" : (a.successRate * 100).toFixed(1),
    a.cancelRate == null ? "" : (a.cancelRate * 100).toFixed(1),
    a.advisorCancels,
    a.previous,
    a.target || "",
    a.attainment == null ? "" : (a.attainment * 100).toFixed(1),
    a.sicaHours ?? "",
    a.salesPerHour == null ? "" : a.salesPerHour.toFixed(2),
    a.daysWithSales,
    a.flags.join(" | "),
  ]);
  const csv = [head, ...body].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `ranking_ventas_${month}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function PeopleTab({ filters }: { filters: Filters }) {
  const { data: d } = useQuery({ queryKey: ["ventas", "personas", filters], queryFn: () => api.get<People>(`/ventas/personas?${qs(filters)}`) });
  const [sort, setSort] = React.useState<SortKey>("sales");
  const [q, setQ] = React.useState("");
  if (!d) return <Skeleton className="h-96" />;

  const val = (a: Agent, k: SortKey) => (a[k] ?? -Infinity) as number;
  const rows = d.agents
    .filter((a) => !q || `${a.label} ${a.supervisor} ${a.campaign}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (sort === "cancelRate" ? val(a, sort) - val(b, sort) : val(b, sort) - val(a, sort)));
  const top3 = [...d.agents].sort((a, b) => b.sales - a.sales).slice(0, 3);
  const growers = d.agents.filter((a) => a.previous >= 5 && a.growth != null).sort((a, b) => b.growth! - a.growth!);
  const flagged = d.agents.filter((a) => a.flags.length);
  const highCancel = d.agents.filter((a) => a.sales >= 10).sort((a, b) => (b.cancelRate ?? 0) - (a.cancelRate ?? 0))[0];
  const tel = d.agents.filter((a) => a.salesPerHour != null && ["TELEFONIA_IZAGUIRRE", "MIGRACIONES"].includes(a.campaignKey) && (a.sicaHours ?? 0) >= 10);
  const telMed = tel.length ? [...tel].sort((a, b) => a.salesPerHour! - b.salesPerHour!)[Math.floor(tel.length / 2)]!.salesPerHour : null;

  const th = (k: SortKey, label: string) => (
    <th className="px-3 py-2 text-right font-medium">
      <button type="button" onClick={() => setSort(k)} className={cn("hover:text-foreground", sort === k && "font-semibold text-foreground")}>
        {label}
        {sort === k ? (k === "cancelRate" ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );

  return (
    <div className="grid gap-5">
      <Story title={`Equipo en ${monthLabel(d.month)}`}>
        <p>
          <b>{d.agents.length} asesores</b> registraron ventas. {top3[0] && <>Lidera <b>{top3[0].label}</b> ({top3[0].campaign}) con {int(top3[0].sales)}.</>}
        </p>
        {growers[0] && growers[0].growth! > 0 && (
          <p>
            Mayor crecimiento: <b>{growers[0].label}</b>, <b className="text-success">+{pct(growers[0].growth)}</b> frente al mismo corte de {monthLabel(d.previous.month)}.
          </p>
        )}
        {highCancel && (highCancel.cancelRate ?? 0) > 0.4 && (
          <p>
            Necesita acompañamiento: <b>{highCancel.label}</b> cancela el <b className="text-destructive">{pct(highCancel.cancelRate)}</b> de sus ventas ({highCancel.advisorCancels} en los primeros 3 días).
          </p>
        )}
        {telMed != null && <p>En telefonía, el asesor típico cierra <b>{telMed.toFixed(2)} ventas por hora hablada</b> en SICA.</p>}
        {flagged.length > 0 && (
          <p className="text-warning">
            {flagged.length} asesor{flagged.length === 1 ? "" : "es"} con alertas para revisar (marcadas con ⚠ en la tabla).
          </p>
        )}
      </Story>

      <div className="grid gap-4 md:grid-cols-3">
        {top3.map((a, i) => (
          <Card key={a.key} className={cn("relative grid justify-items-center gap-2 p-5 text-center", i === 0 && "border-brand ring-1 ring-brand md:-translate-y-2")}>
            <span className={cn("absolute top-3 left-4 text-2xl font-bold", i === 0 ? "text-brand" : "text-muted-foreground/50")}>{i + 1}</span>
            {i === 0 && <Trophy className="absolute top-4 right-4 size-5 text-brand" />}
            <div className={cn("flex items-center justify-center rounded-full bg-foreground font-semibold text-background", i === 0 ? "size-16 text-lg" : "size-12")}>{initials(a.label)}</div>
            <div>
              <p className="font-semibold">{a.label}</p>
              <p className="text-xs text-muted-foreground">
                {a.campaign} · {a.supervisor}
              </p>
            </div>
            <p className={cn("text-2xl font-bold tabular-nums", i === 0 && "text-brand")}>{int(a.sales)} ventas</p>
            <p className="text-xs text-muted-foreground">
              Éxito {pct(a.successRate)} · cancel. {pct(a.cancelRate)}
              {a.target ? ` · ${pct(a.attainment)} del objetivo` : ""}
            </p>
          </Card>
        ))}
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-5 pt-5 pb-3">
          <div className="mr-auto">
            <h3 className="text-sm font-semibold">Ranking completo</h3>
            <p className="text-13 text-muted-foreground">
              Clic en un encabezado para ordenar. Horas y ventas por hora salen de SICA (llamadas del asesor en el mes). Comparación al mismo corte del mes anterior.
            </p>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar asesor…" className="h-9 w-56 pl-8" />
          </div>
          <Button variant="outline" size="sm" onClick={() => exportCsv(rows, d.month)}>
            <Download /> Exportar CSV
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1080px] text-13">
            <thead>
              <tr className="border-y bg-muted/50 text-left text-xs whitespace-nowrap text-muted-foreground">
                <th className="px-5 py-2 font-medium">#</th>
                <th className="px-3 py-2 font-medium">Asesor</th>
                {th("sales", "Ventas")}
                {th("successRate", "Éxito")}
                {th("cancelRate", "Cancel.")}
                <th className="px-3 py-2 text-right font-medium">≤3 días</th>
                {th("growth", "vs mes ant.")}
                {th("attainment", "Objetivo")}
                {th("sicaHours", "Horas SICA")}
                {th("salesPerHour", "Ventas/hora")}
                <th className="px-5 py-2 font-medium">Alertas</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((a, i) => (
                <tr key={a.key} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="px-5 py-2 text-muted-foreground">{i + 1}</td>
                  <td className="px-3 py-2">
                    <div className="font-medium">{a.label}</div>
                    <div className="text-xs text-muted-foreground">
                      {a.campaign} · {a.supervisor}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">{int(a.sales)}</td>
                  <td className="px-3 py-2 text-right text-success">{pct(a.successRate)}</td>
                  <td className={cn("px-3 py-2 text-right", (a.cancelRate ?? 0) >= 0.5 ? "font-semibold text-destructive" : "text-destructive/80")}>{pct(a.cancelRate)}</td>
                  <td className="px-3 py-2 text-right">{a.advisorCancels || "—"}</td>
                  <td className="px-3 py-2 text-right">
                    {a.growth == null ? (
                      <span className="text-xs text-muted-foreground">nuevo</span>
                    ) : (
                      <span className={cn("inline-flex items-center gap-0.5", a.growth >= 0 ? "text-success" : "text-destructive")}>
                        {a.growth >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
                        {pct(Math.abs(a.growth))}
                      </span>
                    )}
                  </td>
                  <td className={cn("px-3 py-2 text-right", attainmentTone(a.attainment))}>{a.target ? `${pct(a.attainment)} de ${a.target}` : "—"}</td>
                  <td className="px-3 py-2 text-right">{a.sicaHours ?? "—"}</td>
                  <td className="px-3 py-2 text-right">{a.salesPerHour == null ? "—" : a.salesPerHour.toFixed(2)}</td>
                  <td className="px-5 py-2">
                    {a.flags.length > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs text-warning" title={a.flags.join("\n")}>
                        <AlertTriangle className="size-3.5" /> {a.flags[0]}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
