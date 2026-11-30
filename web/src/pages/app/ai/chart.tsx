import * as React from "react";
import { Table2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Gráficos de las respuestas de AI DreamTeam. La IA escribe los datos en un bloque ```chart (JSON, ver el formato
 * en server/src/ai/chat.ts) y aquí se revisan y se dibujan. Los textos se muestran siempre como texto, nunca como HTML.
 */
export type ChartSpec = {
  /** bar = barras (varias series quedan agrupadas) · stacked = partes de un total · line = evolución en el tiempo */
  type: "bar" | "stacked" | "line";
  title: string;
  subtitle: string;
  unit: "number" | "percent" | "soles" | "usd";
  labels: string[];
  series: { name: string; values: (number | null)[] }[];
};

const MAX_LABELS = 40;
/** Uno por color de la paleta: más series ya no se distinguen */
const MAX_SERIES = 6;
const color = (i: number, total: number) => (total === 1 ? "var(--viz-1)" : `var(--viz-${i + 1})`);

/** Revisa el bloque de la IA. Devuelve el motivo si no se puede dibujar: es mejor avisar que mostrar un gráfico equivocado */
export function parseChart(source: string): ChartSpec | string {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(source) as Record<string, unknown>;
  } catch {
    return "los datos llegaron incompletos o con un formato incorrecto";
  }
  if (!raw || typeof raw !== "object") return "faltan los datos";
  const text = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");
  const type = raw.type;
  if (type !== "bar" && type !== "stacked" && type !== "line") return "el tipo de gráfico no está disponible";
  const unit = raw.unit ?? "number";
  if (unit !== "number" && unit !== "percent" && unit !== "soles" && unit !== "usd") return "la unidad no está disponible";
  if (!Array.isArray(raw.labels) || !raw.labels.length || !Array.isArray(raw.series) || !raw.series.length) return "faltan los datos";
  if (raw.labels.length > MAX_LABELS) return `tiene más de ${MAX_LABELS} categorías`;
  if (raw.series.length > MAX_SERIES) return `tiene más de ${MAX_SERIES} series`;
  const labels = raw.labels.map((l) => text(l, 80));
  const series: ChartSpec["series"] = [];
  for (const [i, s] of (raw.series as { name?: unknown; values?: unknown }[]).entries()) {
    if (!s || !Array.isArray(s.values) || s.values.length !== labels.length) return "hay series con datos de más o de menos";
    // Un texto como "52,7 %" no se convierte: podría leerse mal
    if (!s.values.every((v) => v === null || (typeof v === "number" && Number.isFinite(v)))) return "hay valores que no son números";
    series.push({ name: text(s.name, 60) || `Serie ${i + 1}`, values: s.values as (number | null)[] });
  }
  const values = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  if (!values.length) return "no hay valores";
  if (type === "stacked" && values.some((v) => v < 0)) return "un total no puede tener partes negativas";
  return { type, unit, labels, series, title: text(raw.title, 160), subtitle: text(raw.subtitle, 240) };
}

// ── Formatos ──

const decimals = (min: number, max: number) => new Intl.NumberFormat("es-PE", { minimumFractionDigits: min, maximumFractionDigits: max });
const F = { one: decimals(1, 1), two: decimals(2, 2), upTo: decimals(0, 2), tick: decimals(0, 2) };
function format(v: number | null, unit: ChartSpec["unit"]) {
  if (v === null) return "sin dato";
  if (unit === "percent") return `${F.one.format(v)}%`;
  // Los costos por pregunta son fracciones de centavo
  const money = Math.abs(v) > 0 && Math.abs(v) < 0.01 ? String(Number(v.toPrecision(2))) : F.two.format(v);
  return unit === "soles" ? `S/ ${money}` : unit === "usd" ? `US$ ${money}` : F.upTo.format(v);
}
const formatTick = (v: number, unit: ChartSpec["unit"]) => `${unit === "soles" ? "S/ " : unit === "usd" ? "US$ " : ""}${Math.abs(v) > 0 && Math.abs(v) < 0.01 ? Number(v.toPrecision(2)) : F.tick.format(v)}${unit === "percent" ? "%" : ""}`;

/** Marcas redondas que cubren de min a max e incluyen siempre el cero, para no exagerar las diferencias */
function ticks(min: number, max: number, count = 4) {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  const rough = (hi - lo || 1) / count;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= rough) ?? 10) * pow;
  const out: number[] = [];
  for (let i = Math.floor(lo / step + 1e-9); i <= Math.ceil(hi / step - 1e-9); i++) out.push(Number((i * step).toPrecision(12)));
  return out.length > 1 ? out : [0, step];
}

const sum = (spec: ChartSpec, i: number) => spec.series.reduce((a, s) => a + (s.values[i] ?? 0), 0);
/** Todas las columnas suman 100 %: el total no aporta nada */
const isShare = (spec: ChartSpec) => spec.unit === "percent" && spec.labels.every((_, i) => Math.abs(sum(spec, i) - 100) < 1);
const describe = (spec: ChartSpec, i: number) => `${spec.labels[i]}: ${spec.series.map((s) => `${spec.series.length > 1 ? `${s.name} ` : ""}${format(s.values[i]!, spec.unit)}`).join(", ")}`;

// ── Componente ──

export function Chart({ spec }: { spec: ChartSpec }) {
  const [table, setTable] = React.useState(false);
  const many = spec.series.length > 1;
  return (
    <figure className="grid min-w-0 gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <figcaption className="grid min-w-0 gap-0.5">
          <span className="text-sm font-semibold">{spec.title || "Gráfico"}</span>
          {spec.subtitle && <span className="text-xs text-muted-foreground">{spec.subtitle}</span>}
        </figcaption>
        <button type="button" onClick={() => setTable(!table)} className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
          <Table2 className="size-3.5" /> {table ? "Ver gráfico" : "Ver datos"}
        </button>
      </div>
      {!table && many && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {spec.series.map((s, i) => (
            <li key={i} className="flex items-center gap-1.5">
              <span className={cn("shrink-0", spec.type === "line" ? "h-0.5 w-3.5 rounded-full" : "size-2.5 rounded-[3px]")} style={{ background: color(i, spec.series.length) }} />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      {table ? <DataTable spec={spec} /> : spec.type === "line" ? <Lines spec={spec} /> : <Bars spec={spec} />}
    </figure>
  );
}

function DataTable({ spec }: { spec: ChartSpec }) {
  return (
    <div className="max-h-96 overflow-auto rounded-lg border">
      <table className="w-full text-13">
        <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Categoría</th>
            {spec.series.map((s, i) => (
              <th key={i} className="px-3 py-2 text-right font-medium">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {spec.labels.map((l, i) => (
            <tr key={i} className="border-t">
              <td className="px-3 py-1.5">{l}</td>
              {spec.series.map((s, j) => (
                <td key={j} className="px-3 py-1.5 text-right whitespace-nowrap">
                  {format(s.values[i]!, spec.unit)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Detalle de una categoría con todas sus series */
function Tip({ spec, index, className, style }: { spec: ChartSpec; index: number; className?: string; style?: React.CSSProperties }) {
  return (
    <div className={cn("pointer-events-none absolute z-20 grid w-max max-w-64 gap-1 rounded-lg border bg-popover px-3 py-2 text-xs shadow-md", className)} style={style} aria-hidden>
      <span className="text-muted-foreground">{spec.labels[index]}</span>
      {spec.series.map((s, i) => (
        <span key={i} className="flex items-center gap-2">
          <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: color(i, spec.series.length) }} />
          <strong className="font-semibold whitespace-nowrap tabular-nums">{format(s.values[index]!, spec.unit)}</strong>
          {spec.series.length > 1 && <span className="text-muted-foreground">{s.name}</span>}
        </span>
      ))}
      {spec.type === "stacked" && !isShare(spec) && <span className="border-t pt-1 text-muted-foreground tabular-nums">Total: {format(sum(spec, index), spec.unit)}</span>}
    </div>
  );
}

/** Barras horizontales: los nombres largos (campañas, asesores) se leen completos */
function Bars({ spec }: { spec: ChartSpec }) {
  const [active, setActive] = React.useState<number | null>(null);
  const stacked = spec.type === "stacked";
  const values = stacked ? spec.labels.map((_, i) => sum(spec, i)) : spec.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const span = hi - lo || 1;
  const at = (v: number) => ((v - lo) / span) * 100;
  const zero = at(0);
  const thick = spec.series.length > 1 && !stacked ? 12 : 18;
  // Espacio fuera de la barra para su valor
  const room = `${Math.max(...values.map((v) => format(v, spec.unit).length)) * 0.45 + 1}rem`;

  return (
    <ul className="grid gap-1">
      {spec.labels.map((label, i) => (
        <li
          key={i}
          tabIndex={0}
          aria-label={describe(spec, i)}
          onPointerEnter={() => setActive(i)}
          onPointerLeave={() => setActive(null)}
          onFocus={() => setActive(i)}
          onBlur={() => setActive(null)}
          className="relative grid grid-cols-[min(32%,12rem)_minmax(0,1fr)] items-center gap-3 rounded-md px-1 py-1.5 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="text-right text-xs leading-tight break-words">{label}</span>
          <div className="relative" style={{ marginRight: room, marginLeft: lo < 0 ? room : 0 }}>
            <span className="absolute -inset-y-2 w-px bg-border" style={{ left: `${zero}%` }} />
            {stacked ? (
              <div className="relative flex items-center" style={{ height: thick }}>
                {/* El ancho mínimo evita que desaparezca una parte pequeña; 2 px separan las partes */}
                <div className="flex h-full gap-0.5" style={{ width: `${at(sum(spec, i))}%` }}>
                  {spec.series.map((s, j) => {
                    const v = s.values[i] ?? 0;
                    const last = !spec.series.slice(j + 1).some((x) => (x.values[i] ?? 0) > 0);
                    return v > 0 ? <span key={j} className={cn("h-full min-w-0.5", last && "rounded-r")} style={{ flex: `${v} 1 0`, background: color(j, spec.series.length) }} /> : null;
                  })}
                </div>
                {!isShare(spec) && <span className="ml-2 text-xs whitespace-nowrap tabular-nums">{format(sum(spec, i), spec.unit)}</span>}
              </div>
            ) : (
              <div className="grid gap-0.5">
                {spec.series.map((s, j) => {
                  const v = s.values[i]!;
                  const neg = v !== null && v < 0;
                  const size = v === null ? 0 : Math.abs(at(v) - zero);
                  return (
                    <div key={j} className="relative" style={{ height: thick }}>
                      {v !== null && v !== 0 && (
                        <span className={cn("absolute inset-y-0 min-w-0.5", neg ? "rounded-l" : "rounded-r")} style={{ width: `${size}%`, ...(neg ? { right: `${100 - zero}%` } : { left: `${zero}%` }), background: color(j, spec.series.length) }} />
                      )}
                      <span
                        className={cn("absolute top-1/2 -translate-y-1/2 text-xs leading-none whitespace-nowrap tabular-nums", v === null && "text-muted-foreground")}
                        style={neg ? { right: `calc(${100 - at(v)}% + 6px)` } : { left: `calc(${v === null ? zero : at(v)}% + 6px)` }}
                      >
                        {format(v, spec.unit)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          {active === i && <Tip spec={spec} index={i} className={cn("right-2", i < 2 ? "top-full" : "bottom-full")} />}
        </li>
      ))}
    </ul>
  );
}

const H = 230;
const TOP = 12;
const BOTTOM = 28;

function Lines({ spec }: { spec: ChartSpec }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(600);
  const [active, setActive] = React.useState<number | null>(null);
  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(e!.contentRect.width, 200)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = spec.labels.length;
  const all = spec.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const marks = ticks(Math.min(...all), Math.max(...all));
  const lo = marks[0]!;
  const hi = marks.at(-1)!;
  const left = Math.max(...marks.map((t) => formatTick(t, spec.unit).length)) * 6.6 + 12;
  // A la derecha va el valor final de cada línea
  const ends = spec.series.map((s, i) => ({ i, v: s.values.at(-1) ?? null })).filter((e): e is { i: number; v: number } => e.v !== null);
  const right = Math.max(16, ...ends.map((e) => format(e.v, spec.unit).length * 6.8 + 16));
  const x = (i: number) => (n === 1 ? left + (width - left - right) / 2 : left + (i / (n - 1)) * (width - left - right));
  const y = (v: number) => TOP + (1 - (v - lo) / (hi - lo)) * (H - TOP - BOTTOM);
  // Si los valores finales chocarían entre sí no se escriben: están en el detalle y en "Ver datos"
  const ys = ends.map((e) => y(e.v)).sort((a, b) => a - b);
  const showEnds = ys.every((v, i) => i === 0 || v - ys[i - 1]! >= 14);
  // Tantas fechas como entren sin encimarse; la última siempre
  const longest = Math.min(Math.max(...spec.labels.map((l) => l.length)), 16);
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((width - left - right) / (longest * 6.4 + 14)))));
  const short = (s: string) => (s.length > 16 ? `${s.slice(0, 15)}…` : s);

  const nearest = (e: React.PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setActive(n === 1 ? 0 : Math.min(n - 1, Math.max(0, Math.round(((px - left) / (width - left - right)) * (n - 1)))));
  };
  const path = (values: (number | null)[]) => values.map((v, i) => (v === null ? "" : `${i === 0 || values[i - 1] === null ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join("");

  return (
    <div ref={box} className="relative min-w-0">
      <svg
        width={width}
        height={H}
        role="img"
        tabIndex={0}
        aria-label={`${spec.title}. ${spec.labels.map((_, i) => describe(spec, i)).join("; ")}`}
        className="block max-w-full touch-pan-y rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerMove={nearest}
        onPointerDown={nearest}
        onPointerLeave={() => setActive(null)}
        onFocus={() => setActive((a) => a ?? n - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          setActive((a) => Math.min(n - 1, Math.max(0, (a ?? n - 1) + (e.key === "ArrowLeft" ? -1 : 1))));
        }}
      >
        {marks.map((t) => (
          <g key={t}>
            <line x1={left} x2={width - right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--border)" : "var(--viz-grid)"} />
            <text x={left - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" className="fill-muted-foreground text-[11px] tabular-nums">
              {formatTick(t, spec.unit)}
            </text>
          </g>
        ))}
        {spec.labels.map((l, i) =>
          (n - 1 - i) % every === 0 ? (
            <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[11px]">
              {short(l)}
            </text>
          ) : null,
        )}
        {active !== null && <line x1={x(active)} x2={x(active)} y1={TOP} y2={H - BOTTOM} stroke="var(--muted-foreground)" strokeOpacity={0.5} />}
        {spec.series.map((s, j) => (
          <g key={j}>
            <path d={path(s.values)} fill="none" stroke={color(j, spec.series.length)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {s.values.map((v, i) => {
              if (v === null) return null;
              // Punto en la última fecha, en la señalada y en los datos sueltos (sin línea que los una)
              const alone = (i === 0 || s.values[i - 1] === null) && (i === n - 1 || s.values[i + 1] === null);
              return i === n - 1 || i === active || alone ? <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={color(j, spec.series.length)} stroke="var(--card)" strokeWidth={2} /> : null;
            })}
          </g>
        ))}
        {showEnds &&
          ends.map((e) => (
            <text key={e.i} x={x(n - 1) + 9} y={y(e.v)} dominantBaseline="middle" className="fill-foreground text-[11px] font-medium tabular-nums">
              {format(e.v, spec.unit)}
            </text>
          ))}
      </svg>
      {active !== null && <Tip spec={spec} index={active} className="top-2" style={x(active) > width / 2 ? { right: width - x(active) + 12 } : { left: x(active) + 12 }} />}
    </div>
  );
}

/** Al copiar una respuesta, cada gráfico va como tabla: pegado en un correo o en Excel, el JSON no sirve */
export function chartsAsTables(text: string) {
  return text.replace(/^[ \t]*```chart[^\n]*\n([\s\S]*?)^[ \t]*```[ \t]*$/gm, (block, body: string) => {
    const spec = parseChart(body);
    if (typeof spec === "string") return block;
    const cell = (s: string) => s.replace(/\|/g, "/").replace(/\s+/g, " ");
    const row = (cells: string[]) => `| ${cells.map(cell).join(" | ")} |`;
    return [
      `**${spec.title || "Gráfico"}**${spec.subtitle ? ` (${spec.subtitle})` : ""}`,
      "",
      row(["Categoría", ...spec.series.map((s) => s.name)]),
      row(["---", ...spec.series.map(() => "---:")]),
      ...spec.labels.map((l, i) => row([l, ...spec.series.map((s) => format(s.values[i]!, spec.unit))])),
    ].join("\n");
  });
}
