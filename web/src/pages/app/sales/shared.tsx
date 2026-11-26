import * as React from "react";
import { ChevronDown, Lightbulb } from "lucide-react";
import { Card } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/overlay";
import { Checkbox } from "@/components/ui/form";
import { cn } from "@/lib/utils";

// ── Tipos de la API (/api/ventas) ──

export type Rates = { sales: number; success: number; cancelled: number; open: number; successRate: number | null; cancelRate: number | null };
export type Option = { key: string; label: string; sales: number };
export type Meta = {
  today: string;
  lastSaleAt: string | null;
  campaigns: Option[];
  supervisors: Option[];
  months: string[];
  canEdit: boolean;
  sync: { at?: string; ok?: boolean; error?: string | null; rows?: number };
};
export type Filters = { month: string; campaigns: string[]; supervisors: string[] };

export const qs = (f: Filters, extra: Record<string, string | number | undefined> = {}) => {
  const p = new URLSearchParams();
  p.set("month", f.month);
  if (f.campaigns.length) p.set("campaigns", f.campaigns.join(","));
  if (f.supervisors.length) p.set("supervisors", f.supervisors.join(","));
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "") p.set(k, String(v));
  return p.toString();
};

// ── Formatos ──

const intFmt = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 0 });
const solesFmt = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN", minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const int = (n: number | null | undefined) => (n == null ? "—" : intFmt.format(n));
export const money = (n: number | null | undefined) => (n == null ? "—" : solesFmt.format(n));
export const pct = (n: number | null | undefined, digits = 0) => (n == null ? "—" : `${(n * 100).toFixed(digits)}%`);
export const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const monthShort = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]!.slice(0, 3)} ${m.slice(2, 4)}`;
export const dayLabel = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]!.slice(0, 3)}`;
export const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });
export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ── Colores de estado (mismos en todas las vistas) ──
export const TONE = {
  sales: "var(--viz-ink)",
  success: "var(--success)",
  cancelled: "var(--destructive)",
  open: "var(--warning)",
} as const;

/** Semáforo de cumplimiento: ≥100% verde, ≥80% ámbar, menos rojo */
export const attainmentTone = (v: number | null) => (v == null ? "text-muted-foreground" : v >= 1 ? "text-success" : v >= 0.8 ? "text-warning" : "text-destructive");

// ── Lectura del período (storytelling) ──

export function Story({ title = "Lectura", children }: { title?: string; children: React.ReactNode }) {
  return (
    <Card className="flex gap-4 border-l-4 border-l-brand p-5">
      <Lightbulb className="mt-0.5 size-5 shrink-0 text-brand" />
      <div className="grid gap-2">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</p>
        <div className="grid gap-1.5 text-sm leading-relaxed">{children}</div>
      </div>
    </Card>
  );
}

/** Barra apilada éxito / abiertas / canceladas */
export function OutcomeBar({ r, className }: { r: Pick<Rates, "sales" | "success" | "open" | "cancelled">; className?: string }) {
  if (!r.sales) return <div className={cn("h-2 rounded-full bg-muted", className)} />;
  const w = (v: number) => `${(v / r.sales) * 100}%`;
  return (
    <div className={cn("flex h-2 overflow-hidden rounded-full bg-muted", className)} title={`Éxito ${r.success} · Abiertas ${r.open} · Canceladas ${r.cancelled}`}>
      <div style={{ width: w(r.success), background: TONE.success }} />
      <div style={{ width: w(r.open), background: TONE.open }} />
      <div style={{ width: w(r.cancelled), background: TONE.cancelled }} />
    </div>
  );
}

export function OutcomeLegend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {(
        [
          ["Éxito (instalada / entregada / activa)", TONE.success],
          ["En curso", TONE.open],
          ["Cancelada", TONE.cancelled],
        ] as const
      ).map(([l, c]) => (
        <span key={l} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: c }} />
          {l}
        </span>
      ))}
    </div>
  );
}

// ── Filtro multi-selección ──

export function MultiFilter({ label, options, value, onChange }: { label: string; options: Option[]; value: string[]; onChange: (v: string[]) => void }) {
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k]);
  const text = !value.length ? `Todas` : value.length === 1 ? (options.find((o) => o.key === value[0])?.label ?? value[0]) : `${value.length} seleccionadas`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="inline-flex h-9 min-w-44 items-center justify-between gap-2 rounded-md border bg-background px-3 text-13 shadow-xs hover:bg-accent">
          <span className="text-muted-foreground">{label}:</span>
          <span className="truncate font-medium">{text}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto p-1">
        <button type="button" className="w-full rounded px-2 py-1.5 text-left text-xs font-semibold text-brand hover:bg-accent" onClick={() => onChange([])}>
          Ver todas
        </button>
        {options.map((o) => (
          <label key={o.key} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-13 hover:bg-accent">
            <Checkbox checked={value.includes(o.key)} onCheckedChange={() => toggle(o.key)} />
            <span className="flex-1 truncate">{o.label}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{int(o.sales)}</span>
          </label>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Indicador grande con subtítulo y tono */
export function Stat({ label, value, sub, tone, children }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: string; children?: React.ReactNode }) {
  return (
    <Card className="grid content-start gap-1.5 p-5">
      <p className="text-13 text-muted-foreground">{label}</p>
      <p className={cn("text-[28px] leading-none font-semibold tracking-tight tabular-nums", tone)}>{value}</p>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
      {children}
    </Card>
  );
}

export const Delta = ({ now, before, upIsGood = true, asPct = false }: { now: number | null; before: number | null; upIsGood?: boolean; asPct?: boolean }) => {
  if (now == null || before == null) return null;
  const d = now - before;
  if (Math.abs(d) < (asPct ? 0.005 : 0.5)) return <span className="text-muted-foreground">igual que el mes anterior</span>;
  const good = d > 0 === upIsGood;
  const txt = asPct ? `${d > 0 ? "+" : ""}${(d * 100).toFixed(1)} pp` : `${d > 0 ? "+" : ""}${before ? Math.round((d / before) * 100) : 0}%`;
  return <span className={cn("font-medium", good ? "text-success" : "text-destructive")}>{txt} vs mes anterior</span>;
};
