import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Cpu, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/overlay";

type Model = { id: string; label: string; input: number; output: number; estimated: boolean };

/** Familia del modelo para agrupar la lista */
function family(id: string) {
  if (id.startsWith("deepseek")) return "DeepSeek · sin datos de clientes";
  if (id.endsWith("-latest")) return "Siempre el último";
  if (/flash-lite/.test(id)) return "Flash-Lite · lo más barato";
  if (/flash/.test(id)) return "Flash · rápido y económico";
  if (/pro/.test(id)) return "Pro · análisis más profundo";
  return "Otros";
}
const ORDER = ["DeepSeek · sin datos de clientes", "Siempre el último", "Flash · rápido y económico", "Flash-Lite · lo más barato", "Pro · análisis más profundo", "Otros"];
/** Versión para ordenar de la más nueva a la más antigua (gemini-3.8-flash → 3.8) */
const version = (id: string) => Number(id.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);

/** Gemini y DeepSeek. El nombre del modelo en la cabecera del chat: al pulsarlo se elige otro */
export function ModelPicker({ current }: { current: string }) {
  const [open, setOpen] = React.useState(false);
  const { run, pending } = useAction();
  const { data, isLoading, error } = useQuery({
    queryKey: ["ai", "modelos"],
    queryFn: () => api.get<{ current: string; models: Model[] }>("/ai/modelos"),
    enabled: open,
    staleTime: 10 * 60_000,
  });
  const groups = React.useMemo(() => {
    const g = new Map<string, Model[]>();
    for (const m of data?.models ?? []) g.set(family(m.id), [...(g.get(family(m.id)) ?? []), m]);
    for (const list of g.values()) list.sort((a, b) => version(b.id) - version(a.id) || a.id.localeCompare(b.id));
    return ORDER.filter((k) => g.has(k)).map((k) => [k, g.get(k)!] as const);
  }, [data]);

  const pick = (id: string) => {
    if (id === current) return;
    void run(() => api.put("/ai/modelo", { model: id }), { success: `Ahora responde ${id}`, invalidate: [["ai"], ["conexiones", "ia"]] });
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-medium shadow-xs hover:bg-muted/60"
          title="Elegir el modelo de IA"
        >
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Cpu className="size-3.5 text-muted-foreground" />}
          {current}
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70vh] w-80 overflow-y-auto p-1">
        {isLoading && <p className="px-2 py-3 text-xs text-muted-foreground">Consultando los modelos disponibles…</p>}
        {error && <p className="px-2 py-3 text-xs text-destructive">{(error as Error).message}</p>}
        {groups.map(([name, list], gi) => (
          <React.Fragment key={name}>
            {gi > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel>{name}</DropdownMenuLabel>
            {list.map((m) => (
              <DropdownMenuItem key={m.id} onSelect={() => pick(m.id)} className="items-start gap-2">
                <Check className={cn("mt-0.5 size-3.5 shrink-0", m.id === current ? "opacity-100" : "opacity-0")} />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-13 font-medium">{m.id}</span>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {m.id.endsWith("-latest")
                      ? "Precio del modelo al que apunte (se registra el real)"
                      : m.id.startsWith("deepseek")
                        ? `US$ ${m.input} entrada · US$ ${m.output} salida (doble de 8 a 11 p. m. y de 1 a 5 a. m.)`
                      : m.estimated
                        ? "Precio sin confirmar · revísalo en el panel de consumo"
                        : `US$ ${m.input} entrada · US$ ${m.output} salida (por millón)`}
                  </span>
                </span>
              </DropdownMenuItem>
            ))}
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
