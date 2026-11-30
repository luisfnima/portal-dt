import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Check, ChevronDown, Cpu, Loader2, Settings2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/form";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/overlay";

export type AiStatus = { ready: boolean; provider: string | null; providerName: string | null; model: string | null; shareClientData: boolean; available: boolean };

type Model = { id: string; label: string; price: { input: number; output: number; estimated?: boolean } | null };
type Provider = { id: string; name: string; shareClientData: boolean; models: Model[]; error: string | null };

/** Con más modelos que esto aparece el buscador, y por proveedor se muestran como mucho estos hasta buscar */
const MANY = 12;

function priceText(provider: string, m: Model) {
  if (m.id.endsWith("-latest") && provider === "gemini") return "Precio del modelo al que apunte (se registra el real)";
  if (!m.price) return "Sin precio: no se estima el gasto";
  if (m.price.estimated) return "Precio sin confirmar · revísalo en el panel de consumo";
  return `US$ ${m.price.input} entrada · US$ ${m.price.output} salida${provider === "deepseek" ? " (doble de 8 a 11 p. m. y de 1 a 5 a. m.)" : " (por millón)"}`;
}

/** Modelos de las IA activas (Administración → Inteligencia artificial). Muestra el que está en uso y permite cambiarlo */
export function ModelPicker({ status }: { status: AiStatus }) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const { run, pending } = useAction();
  const { data, isLoading, error } = useQuery({
    queryKey: ["ai", "modelos"],
    queryFn: () => api.get<Provider[]>("/ai/modelos"),
    enabled: open,
    staleTime: 10 * 60_000,
  });
  const total = (data ?? []).reduce((n, p) => n + p.models.length, 0);
  const term = q.trim().toLowerCase();

  const pick = (provider: string, model: string) => {
    if (provider === status.provider && model === status.model) return;
    void run(() => api.put("/ai/modelo", { provider, model }), { success: `Ahora responde ${model}`, invalidate: [["ai"], ["admin", "ai-providers"]] });
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQ("");
      }}
    >
      <DropdownMenuTrigger asChild>
        <button type="button" className="inline-flex h-8 max-w-72 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-medium shadow-xs hover:bg-muted/60" title="Elegir el modelo de IA">
          {pending ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : <Cpu className="size-3.5 shrink-0 text-muted-foreground" />}
          <span className="truncate">{status.model ?? "Elegir modelo"}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70vh] w-88 overflow-y-auto p-1">
        {isLoading && <p className="px-2 py-3 text-xs text-muted-foreground">Consultando los modelos disponibles…</p>}
        {error && <p className="px-2 py-3 text-xs text-destructive">{(error as Error).message}</p>}
        {total > MANY && (
          <div className="p-1">
            {/* El menú usa las teclas para moverse entre opciones: aquí deben escribir */}
            <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()} placeholder={`Buscar entre ${total} modelos…`} aria-label="Buscar modelo" className="h-8" />
          </div>
        )}
        {(data ?? []).map((p, i) => {
          const matches = p.models.filter((m) => !term || `${p.name} ${m.id} ${m.label}`.toLowerCase().includes(term));
          // Sin buscar, el modelo en uso siempre queda a la vista
          const list = term ? matches.slice(0, 40) : [...matches].sort((a, b) => Number(p.id === status.provider && b.id === status.model) - Number(p.id === status.provider && a.id === status.model)).slice(0, MANY);
          if (term && !list.length) return null;
          return (
            <React.Fragment key={p.id}>
              {i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel>
                {p.name} · {p.shareClientData ? "recibe datos de clientes" : "sin datos de clientes"}
              </DropdownMenuLabel>
              {p.error && <p className="px-2 pb-2 text-xs text-destructive">{p.error}</p>}
              {list.map((m) => (
                <DropdownMenuItem key={m.id} onSelect={() => pick(p.id, m.id)} className="items-start gap-2">
                  <Check className={cn("mt-0.5 size-3.5 shrink-0", p.id === status.provider && m.id === status.model ? "opacity-100" : "opacity-0")} />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-13 font-medium">{m.id}</span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">{priceText(p.id, m)}</span>
                  </span>
                </DropdownMenuItem>
              ))}
              {matches.length > list.length && <p className="px-2 py-1.5 text-[11px] text-muted-foreground">y {matches.length - list.length} más: usa el buscador</p>}
            </React.Fragment>
          );
        })}
        {data && !data.length && <p className="px-2 py-3 text-xs text-muted-foreground">No hay ninguna IA activa.</p>}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/admin/ia">
            <Settings2 /> Configurar las IA
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
