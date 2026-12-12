import { cn, initials } from "@/lib/utils";
import { STATUS_META, type PresenceStatus } from "./types";

/** Foto (o iniciales) con el punto de estado en la esquina */
export function PresenceAvatar({
  name,
  avatarUrl,
  status,
  size = "md",
  className,
  group,
}: {
  name: string;
  avatarUrl?: string | null;
  status?: PresenceStatus | "INVISIBLE";
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
  group?: boolean;
}) {
  const box = { sm: "size-7 text-[10px]", md: "size-9 text-xs", lg: "size-11 text-sm", xl: "size-20 text-xl" }[size];
  const dot = { sm: "size-2.5", md: "size-3", lg: "size-3.5", xl: "size-5" }[size];
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      {avatarUrl ? (
        <img src={avatarUrl} alt="" className={cn(box, "rounded-full object-cover")} />
      ) : (
        <span className={cn(box, "grid place-items-center rounded-full font-semibold", group ? "bg-brand/12 text-brand" : "bg-foreground text-background dark:bg-zinc-700 dark:text-zinc-100")}>
          {group ? "#" : initials(name)}
        </span>
      )}
      {status && (
        <span
          aria-label={STATUS_META[status].label}
          className={cn("absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-background", dot, STATUS_META[status].dot)}
        />
      )}
    </span>
  );
}

export const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);

export const formatDuration = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

const timeFmt = new Intl.DateTimeFormat("es-PE", { hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("es-PE", { weekday: "short", day: "2-digit", month: "short" });

/** Hora si es de hoy; si no, el día */
export function shortTime(iso: string) {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? timeFmt.format(d) : dayFmt.format(d);
}
export const clockTime = (iso: string) => timeFmt.format(new Date(iso));

export function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Hoy";
  if (d.toDateString() === yesterday.toDateString()) return "Ayer";
  return new Intl.DateTimeFormat("es-PE", { weekday: "long", day: "numeric", month: "long" }).format(d);
}
