import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Lock, Save, UserMinus, Zap } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, NativeSelect } from "@/components/ui/form";
import { Badge, Card, Skeleton } from "@/components/ui/misc";
import { useConfirm } from "@/components/ui/overlay";
import { Story, int, monthLabel, monthShort, type Filters, type Meta } from "./shared";

type Row = { agentKey: string; agent: string; campaignKey: string; campaign: string; supervisorKey: string; supervisor: string; avgBrutas: number; avgInstaladas: number; targetBrutas: number | null; targetInstaladas: number | null };
type Targets = { month: string; averagesFixed: boolean; averageMonths: string[]; rows: Row[]; excluded: { agentKey: string; agent: string }[] };
type Draft = Record<string, { brutas: number; instaladas: number }>;
const k = (r: Pick<Row, "campaignKey" | "agentKey">) => `${r.campaignKey}|${r.agentKey}`;

export function TargetsTab({ filters, meta }: { filters: Filters; meta: Meta }) {
  const [campaign, setCampaign] = React.useState("");
  const { data: d } = useQuery({ queryKey: ["ventas", "objetivos", filters.month], queryFn: () => api.get<Targets>(`/ventas/objetivos?month=${filters.month}`) });
  const [draft, setDraft] = React.useState<Draft>({});
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const canEdit = meta.canEdit;

  React.useEffect(() => {
    if (!d) return;
    setDraft(Object.fromEntries(d.rows.map((r) => [k(r), { brutas: r.targetBrutas ?? Math.round(r.avgBrutas), instaladas: r.targetInstaladas ?? Math.round(r.avgInstaladas) }])));
    setSelected(new Set());
  }, [d]);

  if (!d) return <Skeleton className="h-96" />;
  const rows = d.rows.filter((r) => !campaign || r.campaignKey === campaign);
  const campaigns = [...new Map(d.rows.map((r) => [r.campaignKey, r.campaign])).entries()];
  const saved = d.rows.filter((r) => r.targetBrutas != null).length;
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const g = `${r.campaign} — ${r.supervisor}`;
    groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  const totals = rows.reduce(
    (a, r) => ({ avg: a.avg + r.avgBrutas, tgt: a.tgt + (draft[k(r)]?.brutas ?? 0), avgI: a.avgI + r.avgInstaladas, tgtI: a.tgtI + (draft[k(r)]?.instaladas ?? 0) }),
    { avg: 0, tgt: 0, avgI: 0, tgtI: 0 },
  );
  const set = (key: string, field: "brutas" | "instaladas", v: string) => setDraft((p) => ({ ...p, [key]: { ...p[key]!, [field]: Math.max(0, Number(v) || 0) } }));

  const save = () =>
    run(
      () =>
        api.put("/ventas/objetivos", {
          month: d.month,
          rows: rows.map((r) => ({ agentKey: r.agentKey, campaignKey: r.campaignKey, supervisorKey: r.supervisorKey, ...draft[k(r)]! })),
        }),
      { success: "Objetivos guardados", invalidate: [["ventas"]] },
    );

  return (
    <div className="grid gap-5">
      <Story title={`Objetivos de ${monthLabel(d.month)}`}>
        <p>
          El punto de partida es el <b>promedio mensual de {d.averageMonths.map(monthShort).join(", ")}</b> de cada asesor
          {d.averagesFixed ? " (fijado: no cambia aunque el CRM se corrija)." : " (calculado en vivo; se fija solo el día 1 de cada mes)."} El objetivo arranca igual al promedio y se ajusta a mano.
        </p>
        <p>
          {saved ? (
            <>
              Hay <b>{saved}</b> objetivos guardados. Objetivo del equipo en esta vista: <b>{int(totals.tgt)}</b> ventas ({totals.avg ? `${totals.tgt >= totals.avg ? "+" : ""}${Math.round(((totals.tgt - totals.avg) / totals.avg) * 100)}%` : "—"} vs el promedio) y{" "}
              <b>{int(totals.tgtI)}</b> instaladas/entregadas.
            </>
          ) : (
            "Todavía no hay objetivos guardados para este mes: hasta que se guarden, el Mes y Personas no muestran cumplimiento."
          )}
        </p>
      </Story>

      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect value={campaign} onChange={(e) => setCampaign(e.target.value)} className="w-56" aria-label="Campaña">
          <option value="">Todas las campañas</option>
          {campaigns.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </NativeSelect>
        {d.averagesFixed ? (
          <Badge variant="success">
            <Lock /> Promedio fijado
          </Badge>
        ) : (
          <Badge variant="warning">
            <Zap /> Promedio en vivo
          </Badge>
        )}
        <div className="ml-auto flex gap-2">
          {canEdit && !d.averagesFixed && (
            <Button variant="outline" size="sm" loading={pending} onClick={() => run(() => api.post("/ventas/objetivos/fijar-promedio", { month: d.month }), { success: "Promedio fijado", invalidate: [["ventas", "objetivos"]] })}>
              <Lock /> Fijar promedio ahora
            </Button>
          )}
          {canEdit && selected.size > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="text-destructive"
              onClick={async () => {
                if (!(await confirm({ title: `¿Ocultar ${selected.size} asesor(es)?`, description: "Dejan de aparecer en Objetivos y Personas (p. ej. dados de baja). Sus ventas siguen contando en los totales.", confirmText: "Ocultar", destructive: true })))
                  return;
                const agents = [...new Set([...d.excluded.map((e) => e.agentKey), ...[...selected].map((s) => s.split("|")[1]!)])];
                run(() => api.put("/ventas/excluidos", { agents }), { success: "Asesores ocultados", invalidate: [["ventas"]] });
              }}
            >
              <UserMinus /> Ocultar seleccionados ({selected.size})
            </Button>
          )}
          {canEdit && (
            <Button size="sm" loading={pending} onClick={save}>
              <Save /> Guardar objetivos
            </Button>
          )}
        </div>
      </div>

      {[...groups].map(([g, list]) => {
        const t = list.reduce((a, r) => ({ avg: a.avg + r.avgBrutas, avgI: a.avgI + r.avgInstaladas, tgt: a.tgt + (draft[k(r)]?.brutas ?? 0), tgtI: a.tgtI + (draft[k(r)]?.instaladas ?? 0) }), { avg: 0, avgI: 0, tgt: 0, tgtI: 0 });
        return (
          <Card key={g} className="overflow-hidden">
            <div className="px-5 pt-4 pb-2 text-sm font-semibold">{g}</div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-13">
                <thead>
                  <tr className="border-y bg-muted/50 text-xs text-muted-foreground">
                    {canEdit && <th className="w-10 px-3 py-2" />}
                    <th className="px-5 py-2 text-left font-medium">Asesor</th>
                    <th className="px-3 py-2 text-right font-medium">Prom. ventas</th>
                    <th className="px-3 py-2 text-right font-medium">Prom. éxito</th>
                    <th className="px-3 py-2 text-right font-medium">Conversión prom.</th>
                    <th className="border-l px-3 py-2 text-right font-medium">Objetivo ventas</th>
                    <th className="px-3 py-2 text-right font-medium">Objetivo éxito</th>
                    <th className="px-5 py-2 text-right font-medium">Conversión obj.</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {list.map((r) => {
                    const v = draft[k(r)] ?? { brutas: 0, instaladas: 0 };
                    return (
                      <tr key={k(r)} className="border-b last:border-0">
                        {canEdit && (
                          <td className="px-3 py-1.5 text-center">
                            <Checkbox checked={selected.has(k(r))} onCheckedChange={() => setSelected((p) => (p.has(k(r)) ? (p.delete(k(r)), new Set(p)) : new Set(p.add(k(r)))))} aria-label={`Seleccionar ${r.agent}`} />
                          </td>
                        )}
                        <td className="px-5 py-1.5 font-medium">
                          {r.agent}
                          {r.targetBrutas == null && <span className="ml-2 text-xs font-normal text-muted-foreground">sin guardar</span>}
                        </td>
                        <td className="px-3 py-1.5 text-right">{r.avgBrutas.toFixed(1)}</td>
                        <td className="px-3 py-1.5 text-right text-success">{r.avgInstaladas.toFixed(1)}</td>
                        <td className="px-3 py-1.5 text-right text-muted-foreground">{r.avgBrutas ? `${Math.round((r.avgInstaladas / r.avgBrutas) * 100)}%` : "—"}</td>
                        <td className="border-l px-3 py-1.5 text-right">
                          {canEdit ? <Input type="number" min={0} value={v.brutas} onChange={(e) => set(k(r), "brutas", e.target.value)} className="ml-auto h-8 w-20 text-right font-semibold" /> : int(v.brutas)}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          {canEdit ? <Input type="number" min={0} value={v.instaladas} onChange={(e) => set(k(r), "instaladas", e.target.value)} className="ml-auto h-8 w-20 text-right" /> : int(v.instaladas)}
                        </td>
                        <td className="px-5 py-1.5 text-right text-muted-foreground">{v.brutas ? `${Math.round((v.instaladas / v.brutas) * 100)}%` : "—"}</td>
                      </tr>
                    );
                  })}
                  <tr className="border-t-2 bg-muted/30 font-semibold">
                    {canEdit && <td />}
                    <td className="px-5 py-2">Total equipo</td>
                    <td className="px-3 py-2 text-right">{t.avg.toFixed(0)}</td>
                    <td className="px-3 py-2 text-right">{t.avgI.toFixed(0)}</td>
                    <td className="px-3 py-2 text-right">{t.avg ? `${Math.round((t.avgI / t.avg) * 100)}%` : "—"}</td>
                    <td className="border-l px-3 py-2 text-right">{int(t.tgt)}</td>
                    <td className="px-3 py-2 text-right">{int(t.tgtI)}</td>
                    <td className="px-5 py-2 text-right">{t.tgt ? `${Math.round((t.tgtI / t.tgt) * 100)}%` : "—"}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}

      {d.excluded.length > 0 && (
        <Card className="flex flex-wrap items-center gap-2 p-4 text-13">
          <span className="text-muted-foreground">Asesores ocultos:</span>
          {d.excluded.map((e) => (
            <Badge key={e.agentKey} variant="outline">
              {e.agent}
            </Badge>
          ))}
          {canEdit && (
            <Button variant="link" size="sm" onClick={() => run(() => api.put("/ventas/excluidos", { agents: [] }), { success: "Se volvieron a mostrar todos", invalidate: [["ventas"]] })}>
              Mostrar todos de nuevo
            </Button>
          )}
        </Card>
      )}
    </div>
  );
}
