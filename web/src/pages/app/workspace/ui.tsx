import * as React from "react";
import { useChat } from "@/components/chat/chat-provider";
import { PresenceAvatar } from "@/components/chat/presence-avatar";
import { cn } from "@/lib/utils";
import type { MiniPerson } from "./data";

/** Foto de una persona con su estado en vivo (si el chat la conoce) */
export function PersonAvatar({ person, size = "sm", showStatus, className }: { person: MiniPerson; size?: "sm" | "md" | "lg"; showStatus?: boolean; className?: string }) {
  const { contactsById } = useChat();
  const live = contactsById.get(person.id);
  return (
    <PresenceAvatar
      name={person.name}
      avatarUrl={live?.presence.avatarUrl ?? person.avatarUrl}
      status={showStatus ? live?.presence.status : undefined}
      size={size}
      className={className}
    />
  );
}

/** Fotos superpuestas (responsables, invitados) */
export function AvatarStack({ people, max = 4, size = "sm" }: { people: MiniPerson[]; max?: number; size?: "sm" | "md" }) {
  if (!people.length) return null;
  const rest = people.length - max;
  return (
    <div className="flex items-center -space-x-1.5" title={people.map((p) => p.name).join(", ")}>
      {people.slice(0, max).map((p) => (
        <PersonAvatar key={p.id} person={p} size={size} className="rounded-full ring-2 ring-card" />
      ))}
      {rest > 0 && (
        <span className={cn("grid place-items-center rounded-full bg-muted font-semibold text-muted-foreground ring-2 ring-card", size === "sm" ? "size-7 text-[10px]" : "size-9 text-xs")}>
          +{rest}
        </span>
      )}
    </div>
  );
}

/** Barra de avance roja sobre fondo tenue */
export function Meter({ value, className }: { value: number; className?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("h-1.5 overflow-hidden rounded-full bg-muted", className)} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${pct}%` }} />
    </div>
  );
}

const DAY_NAMES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

/**
 * Área de una sola serie (actividad diaria): línea roja con relleno tenue, eje Y con 3 marcas
 * y detalle por día al pasar el mouse o con el teclado.
 */
export function AreaChart({
  data,
  height = 180,
  detail,
}: {
  data: { date: string; value: number }[];
  height?: number;
  detail?: (i: number) => React.ReactNode;
}) {
  const [hover, setHover] = React.useState<number | null>(null);
  const id = React.useId();
  const max = Math.max(1, ...data.map((d) => d.value));
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / step) * step || 1;
  const ticks = [top, Math.round(top / 2), 0];
  const W = 600;
  const H = height;
  const x = (i: number) => (data.length < 2 ? W / 2 : (i / (data.length - 1)) * W);
  const y = (v: number) => H - (v / top) * (H - 8) - 4;
  // Curva suave (monótona simple) entre puntos
  const pts = data.map((d, i) => [x(i), y(d.value)] as const);
  const line = pts.reduce((path, [px, py], i) => {
    if (i === 0) return `M${px},${py}`;
    const [qx, qy] = pts[i - 1]!;
    const cx = (qx + px) / 2;
    return `${path} C${cx},${qy} ${cx},${py} ${px},${py}`;
  }, "");
  const area = pts.length ? `${line} L${W},${H} L0,${H} Z` : "";
  const active = hover ?? null;

  return (
    <div className="grid grid-cols-[auto_1fr] gap-x-3">
      <div className="relative text-right text-[11px] text-muted-foreground tabular-nums" style={{ height: H }}>
        {ticks.map((t, i) => (
          <span key={t + "-" + i} className="absolute right-0 -translate-y-1/2" style={{ top: y(t) }}>
            {t}
          </span>
        ))}
      </div>
      <div
        className="relative"
        style={{ height: H }}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.round(((e.clientX - r.left) / r.width) * (data.length - 1));
          setHover(Math.max(0, Math.min(data.length - 1, i)));
        }}
        tabIndex={0}
        role="img"
        aria-label={`Actividad: ${data.map((d) => `${d.date} ${d.value}`).join(", ")}`}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") setHover((h) => Math.min(data.length - 1, (h ?? -1) + 1));
          if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? data.length) - 1));
        }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          <defs>
            <linearGradient id={`fill-${id}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t, i) => (
            <line key={i} x1={0} x2={W} y1={y(t)} y2={y(t)} stroke="var(--viz-grid)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
          <path d={area} fill={`url(#fill-${id})`} />
          <path d={line} fill="none" stroke="var(--brand)" strokeWidth={2.25} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {active !== null && <line x1={x(active)} x2={x(active)} y1={0} y2={H} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        </svg>
        {/* Puntos en HTML para que no se deformen con el ancho */}
        {pts.map(([px, py], i) => (
          <span
            key={i}
            className={cn(
              "pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-brand bg-card transition-transform",
              i === active ? "scale-150" : i === pts.length - 1 ? "scale-110" : "scale-0",
            )}
            style={{ left: `${(px / W) * 100}%`, top: py }}
          />
        ))}
        {active !== null && (
          <div
            className="pointer-events-none absolute z-10 min-w-36 -translate-x-1/2 rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg"
            style={{ left: `${Math.min(88, Math.max(12, (x(active) / W) * 100))}%`, top: Math.max(0, y(data[active]!.value) - 76) }}
          >
            {detail ? detail(active) : <span className="font-semibold tabular-nums">{data[active]!.value}</span>}
          </div>
        )}
      </div>
      <span />
      <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
        {data.map((d, i) => (
          <span key={d.date} className={cn("w-0 text-center whitespace-nowrap", i === active && "font-semibold text-foreground")}>
            <span className="inline-block -translate-x-1/2">{DAY_NAMES[new Date(`${d.date}T12:00:00Z`).getUTCDay()]}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Tarjeta del dashboard: título, acción a la derecha y contenido */
export function Panel({
  title,
  icon: Icon,
  action,
  children,
  className,
  bodyClassName,
}: {
  title: React.ReactNode;
  icon?: React.ElementType;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col rounded-2xl border bg-card shadow-xs", className)}>
      <header className="flex items-center gap-2 px-5 pt-4 pb-3">
        {Icon && <Icon className="size-4 text-muted-foreground" />}
        <h2 className="flex-1 truncate text-sm font-semibold tracking-tight">{title}</h2>
        {action}
      </header>
      <div className={cn("flex-1 px-5 pb-5", bodyClassName)}>{children}</div>
    </section>
  );
}
