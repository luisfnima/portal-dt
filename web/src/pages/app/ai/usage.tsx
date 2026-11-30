import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Gauge, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Sheet, SheetBody, SheetContent, SheetHeader } from "@/components/ui/overlay";
import { Card } from "@/components/ui/misc";

export type Usage = {
  budgetUsd: number;
  since: string;
  trackedSince: string;
  spentUsd: number;
  remainingUsd: number;
  requests: number;
  tokens: { input: number; output: number };
  avgCostUsd: number;
  questionsLeft: number | null;
  today: { requests: number; input: number; output: number; cost: number };
  days: { day: string; requests: number; input: number; output: number; cost: number }[];
  recent: { at: string; question: string; model: string; input: number; output: number; cost: number; ms: number; tools: number; error?: string; unpriced?: boolean }[];
  /** Las demás IA: gasto estimado con el precio que se puso a cada modelo (unpriced = preguntas sin precio) */
  others: { id: string; name: string; requests: number; spentUsd: number; unpriced: number }[];
  prices: { model: string; input: number; output: number }[];
  /** Otra cuenta: saldo real (no estimado) y gasto contado por el portal */
  deepseek: { balanceUsd: number | null; spentUsd: number; requests: number; avgCostUsd: number; peak: boolean };
};

export const USAGE_KEY = ["ai", "consumo"];
const int = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 0 });
/** Dólares: con 4 decimales cuando el monto es de centavos (una pregunta cuesta fracciones de centavo) */
export const usd = (n: number) => `US$ ${n.toLocaleString("es-PE", { minimumFractionDigits: n < 1 ? 4 : 2, maximumFractionDigits: n < 1 ? 4 : 2 })}`;
const fDay = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
const fTime = (iso: string) => new Date(iso).toLocaleString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function useUsage() {
  return useQuery({ queryKey: USAGE_KEY, queryFn: () => api.get<Usage>("/ai/consumo") });
}

/** Barra compacta de consumo en la cabecera del chat; abre el panel con el detalle */
export function UsageStrip({ provider, providerName }: { provider?: string | null; providerName?: string | null }) {
  const { data } = useUsage();
  const [open, setOpen] = React.useState(false);
  if (!data) return null;
  const p = data.budgetUsd ? Math.min(data.spentUsd / data.budgetUsd, 1) : 0;
  const deepseek = provider === "deepseek";
  const ds = data.deepseek;
  // Ni Gemini ni DeepSeek: no hay saldo que mostrar, solo lo gastado
  const other = provider && provider !== "gemini" && !deepseek ? (data.others.find((o) => o.id === provider) ?? { requests: 0, spentUsd: 0, unpriced: 0 }) : null;
  const tone = p >= 0.9 ? "bg-destructive" : p >= 0.7 ? "bg-warning" : "bg-success";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="grid w-80 max-w-full gap-1 rounded-lg border bg-card px-3 py-1.5 text-left shadow-xs hover:bg-muted/50"
        title="Ver el consumo de IA"
      >
        <span className="flex items-center justify-between gap-3 text-xs">
          <span className="flex min-w-0 items-center gap-1.5 font-medium">
            <Gauge className="size-3.5 shrink-0" /> <span className="truncate">Consumo {other ? (providerName ?? provider) : deepseek ? "DeepSeek" : "Gemini"}</span>
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {other ? usd(other.spentUsd) : deepseek ? (ds.balanceUsd == null ? "saldo no disponible" : `saldo ${usd(ds.balanceUsd)}`) : `${usd(data.spentUsd)} de ${usd(data.budgetUsd)}`}
          </span>
        </span>
        <span className={cn("h-1.5", (deepseek || other) && "hidden", " overflow-hidden rounded-full bg-muted")}>
          <span className={cn("block h-full rounded-full", tone)} style={{ width: `${Math.max(p * 100, data.spentUsd > 0 ? 1 : 0)}%` }} />
        </span>
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {other ? (
            `${int.format(other.requests)} preguntas${other.unpriced ? ` · ${int.format(other.unpriced)} sin precio` : ""} · saldo en Administración → IA`
          ) : deepseek ? (
            `${int.format(ds.requests)} preguntas · gastado ${usd(ds.spentUsd)} · ${ds.peak ? "hora pico (doble)" : "fuera de hora pico"}`
          ) : (
            <>
              {int.format(data.requests)} preguntas · quedan {usd(data.remainingUsd)}
              {data.questionsLeft != null && ` (~${int.format(data.questionsLeft)} preguntas)`}
            </>
          )}
        </span>
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent size="lg">
          <SheetHeader title="Consumo de IA" description="El gasto se estima con los tokens que informa cada respuesta y el precio del modelo. El saldo de DeepSeek es el real de la cuenta." />
          <SheetBody>
            {/* El grid va dentro: si el cuerpo con scroll fuera el grid, las tarjetas se encogerían en vez de desplazarse */}
            <div className="grid gap-6">
              <UsageDetail data={data} />
            </div>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </>
  );
}

function UsageDetail({ data }: { data: Usage }) {
  const { run, pending } = useAction();
  const reset = useAction();
  const [budget, setBudget] = React.useState(String(data.budgetUsd));
  const [prices, setPrices] = React.useState(data.prices.map((p) => ({ model: p.model, input: String(p.input), output: String(p.output) })));
  const tile = (label: string, value: string, sub?: string, className?: string) => (
    <div className="grid content-start gap-0.5 bg-card p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn("text-lg font-semibold tabular-nums", className)}>{value}</span>
      {sub && <span className="text-[11px] text-muted-foreground tabular-nums">{sub}</span>}
    </div>
  );
  const pctUsed = data.budgetUsd ? Math.round((data.spentUsd / data.budgetUsd) * 1000) / 10 : 0;

  return (
    <>
      <p className="-mb-3 text-sm font-semibold">DeepSeek</p>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-4">
        {tile("Saldo real", data.deepseek.balanceUsd == null ? "—" : usd(data.deepseek.balanceUsd), "de la cuenta · puede tardar en actualizarse")}
        {tile("Gastado aquí", usd(data.deepseek.spentUsd), `estimado desde ${fDay(data.trackedSince)}`)}
        {tile("Preguntas", int.format(data.deepseek.requests))}
        {tile("Costo por pregunta", usd(data.deepseek.avgCostUsd), data.deepseek.peak ? "ahora: hora pico (doble)" : "ahora: fuera de hora pico")}
      </div>
      {data.others.length > 0 && (
        <Card className="overflow-hidden">
          <div className="border-b px-4 py-2.5 text-sm font-semibold">Otras IA</div>
          <table className="w-full text-xs">
            <tbody className="tabular-nums">
              {data.others.map((o) => (
                <tr key={o.id} className="border-t first:border-0">
                  <td className="px-4 py-1.5">{o.name}</td>
                  <td className="px-3 py-1.5 text-right">{int.format(o.requests)} preguntas</td>
                  <td className="px-3 py-1.5 text-right text-muted-foreground">{o.unpriced > 0 && `${int.format(o.unpriced)} sin precio`}</td>
                  <td className="px-4 py-1.5 text-right font-medium">{usd(o.spentUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <p className="-mb-3 text-sm font-semibold">Gemini</p>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-4">
        {tile("Gastado", usd(data.spentUsd), `${pctUsed}% del saldo · desde ${fDay(data.since)}`)}
        {tile("Saldo estimado", usd(data.remainingUsd), `de ${usd(data.budgetUsd)} cargados`, data.remainingUsd < data.budgetUsd * 0.1 ? "text-destructive" : undefined)}
        {tile("Preguntas", int.format(data.requests), `hoy ${int.format(data.today.requests)} · ${usd(data.today.cost)}`)}
        {tile("Costo por pregunta", usd(data.avgCostUsd), data.questionsLeft != null ? `alcanza para ~${int.format(data.questionsLeft)} más` : "aún sin preguntas")}
      </div>
      <p className="-mt-3 text-xs text-muted-foreground">
        Tokens: {int.format(data.tokens.input)} de entrada (pregunta y datos que consultó) y {int.format(data.tokens.output)} de salida (respuesta y razonamiento). El saldo real está en Google AI
        Studio → Billing; si no coincide, ajusta los precios abajo.
      </p>

      <Card className="overflow-hidden">
        <div className="border-b px-4 py-2.5 text-sm font-semibold">Últimas preguntas</div>
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 font-medium">Hora</th>
                <th className="px-3 py-1.5 font-medium">Pregunta</th>
                <th className="px-3 py-1.5 text-right font-medium">Entrada</th>
                <th className="px-3 py-1.5 text-right font-medium">Salida</th>
                <th className="px-3 py-1.5 text-right font-medium">Costo</th>
                <th className="px-3 py-1.5 text-right font-medium">Tiempo</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.recent.map((r) => (
                <tr key={r.at} className="border-t align-top">
                  <td className="px-3 py-1.5 whitespace-nowrap">{fTime(r.at)}</td>
                  <td className="max-w-64 px-3 py-1.5">
                    <span className="line-clamp-2">{r.question}</span>
                    <span className={cn("block text-[10.5px]", r.error ? "text-destructive" : "text-muted-foreground")}>
                      {r.model} · {r.tools} consultas{r.error ? ` · error: ${r.error.slice(0, 60)}` : ""}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 text-right">{int.format(r.input)}</td>
                  <td className="px-3 py-1.5 text-right">{int.format(r.output)}</td>
                  <td className="px-3 py-1.5 text-right font-medium whitespace-nowrap">{r.unpriced ? "sin precio" : usd(r.cost)}</td>
                  <td className="px-3 py-1.5 text-right">{Math.round(r.ms / 1000)} s</td>
                </tr>
              ))}
              {!data.recent.length && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                    Todavía no hay preguntas desde el {fDay(data.trackedSince)}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {data.days.length > 0 && (
        <Card className="overflow-hidden">
          <div className="border-b px-4 py-2.5 text-sm font-semibold">Gemini por día</div>
          <table className="w-full text-xs">
            <tbody className="tabular-nums">
              {data.days.map((d) => (
                <tr key={d.day} className="border-t first:border-0">
                  <td className="px-4 py-1.5">{fDay(d.day)}</td>
                  <td className="px-3 py-1.5 text-right">{int.format(d.requests)} preguntas</td>
                  <td className="px-3 py-1.5 text-right text-muted-foreground">{int.format(d.input + d.output)} tokens</td>
                  <td className="px-4 py-1.5 text-right font-medium">{usd(d.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Card className="grid gap-4 p-4">
        <p className="text-sm font-semibold">Saldo y precios de Gemini</p>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Saldo cargado (US$)">
            <Input value={budget} onChange={(e) => setBudget(e.target.value)} inputMode="decimal" className="w-32" />
          </Field>
          <Button
            variant="outline"
            loading={reset.pending}
            onClick={() =>
              void reset.run(() => api.put("/ai/consumo", { reset: true, budgetUsd: Number(budget.replace(",", ".")) || 0 }), {
                success: "Contador reiniciado desde este momento",
                invalidate: [USAGE_KEY, ["admin", "ai-balances"]],
              })
            }
            title="Úsalo cuando recargues: el gasto se cuenta de nuevo desde este momento"
          >
            <RotateCcw /> Nueva recarga (reiniciar contador)
          </Button>
        </div>
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">US$ por millón de tokens. Se aplica el precio del modelo que respondió (por prefijo); * = cualquier otro modelo.</p>
          <div className="grid grid-cols-[minmax(0,1fr)_96px_96px_36px] gap-2 text-[11px] font-medium text-muted-foreground">
            <span>Modelo</span>
            <span>Entrada</span>
            <span>Salida</span>
            <span />
          </div>
          {prices.map((p, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_96px_96px_36px] gap-2">
              <Input value={p.model} onChange={(e) => setPrices(prices.map((x, j) => (j === i ? { ...x, model: e.target.value } : x)))} aria-label="Modelo" />
              <Input value={p.input} onChange={(e) => setPrices(prices.map((x, j) => (j === i ? { ...x, input: e.target.value } : x)))} inputMode="decimal" aria-label="Precio de entrada" />
              <Input value={p.output} onChange={(e) => setPrices(prices.map((x, j) => (j === i ? { ...x, output: e.target.value } : x)))} inputMode="decimal" aria-label="Precio de salida" />
              <Button variant="ghost" size="icon" aria-label={`Quitar ${p.model}`} onClick={() => setPrices(prices.filter((_, j) => j !== i))}>
                <Trash2 className="text-destructive" />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="outline" size="sm" onClick={() => setPrices([...prices, { model: "", input: "0", output: "0" }])}>
              <Plus /> Agregar modelo
            </Button>
            <Button
              size="sm"
              loading={pending}
              onClick={() =>
                void run(
                  () =>
                    api.put("/ai/consumo", {
                      budgetUsd: Number(budget.replace(",", ".")) || 0,
                      prices: prices
                        .filter((p) => p.model.trim())
                        .map((p) => ({ model: p.model.trim(), input: Number(p.input.replace(",", ".")) || 0, output: Number(p.output.replace(",", ".")) || 0 })),
                    }),
                  { success: "Saldo y precios guardados (se recalculó el gasto)", invalidate: [USAGE_KEY, ["admin", "ai-balances"]] },
                )
              }
            >
              <Save /> Guardar saldo y precios
            </Button>
          </div>
        </div>
      </Card>
    </>
  );
}
