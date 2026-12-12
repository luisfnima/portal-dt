import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Video } from "lucide-react";
import { api } from "@/lib/api";
import { useDocumentTitle } from "@/providers/branding";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CAL_KEYS, EVENT_KIND_META, eventDay, eventTime, isLive, type CalendarEvent } from "../workspace/data";
import { AvatarStack } from "../workspace/ui";
import { EventDialog, EventSheet } from "./event-dialogs";

const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const monthFmt = new Intl.DateTimeFormat("es-PE", { month: "long", year: "numeric", timeZone: "UTC" });

/** Día en Lima ("2026-12-11") de una fecha */
export const limaKey = (d: Date | string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date(d));
const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Las 6 semanas que muestran el mes (empieza el lunes) */
function monthGrid(year: number, month: number) {
  const first = new Date(Date.UTC(year, month, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const start = addDays(first.toISOString().slice(0, 10), -offset);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** Calendario de la empresa: reuniones, capacitaciones, eventos y recordatorios */
export function CalendarPage() {
  useDocumentTitle("Calendario");
  const [params, setParams] = useSearchParams();
  const todayKey = limaKey(new Date());
  const [cursor, setCursor] = React.useState(() => ({ y: Number(todayKey.slice(0, 4)), m: Number(todayKey.slice(5, 7)) - 1 }));
  const [selected, setSelected] = React.useState(todayKey);
  const [creating, setCreating] = React.useState<{ open: boolean; date?: string; event?: CalendarEvent }>({ open: false });
  const days = monthGrid(cursor.y, cursor.m);
  const from = `${days[0]}T05:00:00Z`;
  const to = `${addDays(days[41]!, 1)}T05:00:00Z`;
  const { data: events } = useQuery({ queryKey: CAL_KEYS.range(from, to), queryFn: () => api.get<CalendarEvent[]>(`/calendar?from=${from}&to=${to}`) });
  const openId = params.get("evento");
  const openEvent = events?.find((e) => e.id === openId);

  const byDay = React.useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const e of events ?? []) {
      let k = limaKey(e.startsAt);
      const last = limaKey(new Date(Date.parse(e.endsAt) - 1));
      for (let guard = 0; guard < 62; guard++) {
        map.set(k, [...(map.get(k) ?? []), e]);
        if (k >= last) break;
        k = addDays(k, 1);
      }
    }
    return map;
  }, [events]);

  const shift = (n: number) => setCursor(({ y, m }) => ({ y: y + Math.floor((m + n) / 12), m: (((m + n) % 12) + 12) % 12 }));
  const goToday = () => {
    setCursor({ y: Number(todayKey.slice(0, 4)), m: Number(todayKey.slice(5, 7)) - 1 });
    setSelected(todayKey);
  };
  const setOpen = (id: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set("evento", id);
      else next.delete("evento");
      return next;
    });

  const dayEvents = byDay.get(selected) ?? [];
  const upcoming = (events ?? []).filter((e) => Date.parse(e.endsAt) >= Date.now()).slice(0, 5);
  const title = monthFmt.format(new Date(Date.UTC(cursor.y, cursor.m, 1)));

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid gap-0.5">
          <h1 className="text-xl font-semibold tracking-tight first-letter:uppercase">{title}</h1>
          <p className="text-13 text-muted-foreground">Reuniones, capacitaciones y eventos de la empresa.</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center rounded-full border bg-card p-0.5">
            <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={() => shift(-1)} aria-label="Mes anterior">
              <ChevronLeft />
            </Button>
            <Button variant="ghost" size="sm" className="rounded-full" onClick={goToday}>
              Hoy
            </Button>
            <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={() => shift(1)} aria-label="Mes siguiente">
              <ChevronRight />
            </Button>
          </div>
          <Button onClick={() => setCreating({ open: true, date: selected })}>
            <Plus /> Nuevo evento
          </Button>
        </div>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* Mes */}
        <div className="overflow-hidden rounded-2xl border bg-card shadow-xs">
          <div className="grid grid-cols-7 border-b bg-surface/60">
            {WEEKDAYS.map((d) => (
              <div key={d} className="px-3 py-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {days.map((key, i) => {
              const inMonth = Number(key.slice(5, 7)) - 1 === cursor.m;
              const list = byDay.get(key) ?? [];
              const isToday = key === todayKey;
              const isSel = key === selected;
              return (
                <div
                  key={key}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelected(key)}
                  onDoubleClick={() => setCreating({ open: true, date: key })}
                  onKeyDown={(e) => e.key === "Enter" && setSelected(key)}
                  className={cn(
                    "group relative flex min-h-[104px] flex-col gap-1 border-b p-1.5 text-left outline-none transition-colors",
                    i % 7 !== 6 && "border-r",
                    i >= 35 && "border-b-0",
                    !inMonth && "bg-surface/40",
                    isSel ? "bg-brand/[0.05]" : "hover:bg-accent/40",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  )}
                >
                  <div className="flex items-center justify-between px-1">
                    <span
                      className={cn(
                        "grid size-6 place-items-center rounded-full text-xs tabular-nums",
                        isToday ? "bg-brand font-semibold text-white" : isSel ? "font-semibold text-brand" : inMonth ? "text-foreground" : "text-muted-foreground/60",
                      )}
                    >
                      {Number(key.slice(8, 10))}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCreating({ open: true, date: key });
                      }}
                      className="grid size-5 place-items-center rounded text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent hover:text-foreground"
                      aria-label="Nuevo evento este día"
                    >
                      <Plus className="size-3.5" />
                    </button>
                  </div>
                  {list.slice(0, 3).map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setOpen(e.id);
                      }}
                      className={cn("flex w-full items-center gap-1.5 truncate rounded-md px-1.5 py-0.5 text-left text-[11px] font-medium", EVENT_KIND_META[e.kind].chip)}
                      title={`${e.title} · ${eventTime(e)}`}
                    >
                      {!e.allDay && <span className="shrink-0 tabular-nums opacity-75">{eventTime(e).slice(0, 5)}</span>}
                      <span className="truncate">{e.title}</span>
                    </button>
                  ))}
                  {list.length > 3 && <span className="px-1.5 text-[11px] text-muted-foreground">+{list.length - 3} más</span>}
                </div>
              );
            })}
          </div>
        </div>

        {/* Día elegido y próximos */}
        <aside className="grid gap-4">
          <section className="rounded-2xl border bg-card p-5 shadow-xs">
            <div className="mb-3 flex items-center gap-2">
              <CalendarDays className="size-4 text-brand" />
              <h2 className="flex-1 text-sm font-semibold">{eventDay(`${selected}T17:00:00Z`)}</h2>
              <Button variant="ghost" size="sm" onClick={() => setCreating({ open: true, date: selected })}>
                <Plus /> Agregar
              </Button>
            </div>
            {dayEvents.length ? (
              <ul className="grid gap-2">
                {dayEvents.map((e) => (
                  <EventRow key={e.id} e={e} onOpen={() => setOpen(e.id)} />
                ))}
              </ul>
            ) : (
              <p className="rounded-xl border border-dashed px-4 py-6 text-center text-13 text-muted-foreground">Nada agendado este día.</p>
            )}
          </section>
          <section className="rounded-2xl border bg-card p-5 shadow-xs">
            <h2 className="mb-3 text-sm font-semibold">Próximos</h2>
            {upcoming.length ? (
              <ul className="grid gap-2">
                {upcoming.map((e) => (
                  <EventRow key={e.id} e={e} onOpen={() => setOpen(e.id)} showDay />
                ))}
              </ul>
            ) : (
              <p className="text-13 text-muted-foreground">No hay eventos próximos este mes.</p>
            )}
          </section>
        </aside>
      </div>

      <EventDialog open={creating.open} date={creating.date} event={creating.event} onOpenChange={(open) => setCreating((c) => ({ ...c, open }))} onSaved={(id) => setOpen(id)} />
      <EventSheet
        eventId={openId}
        event={openEvent}
        onClose={() => setOpen(null)}
        onEdit={(event) => {
          setOpen(null);
          setCreating({ open: true, event });
        }}
      />
    </div>
  );
}

export function EventRow({ e, onOpen, showDay }: { e: CalendarEvent; onOpen: () => void; showDay?: boolean }) {
  const live = isLive(e);
  const meta = EVENT_KIND_META[e.kind];
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-stretch gap-3 rounded-xl border bg-background/40 p-3 text-left transition-colors hover:bg-accent/60">
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", meta.dot)} aria-hidden />
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-13 font-semibold">{e.title}</span>
            {live && (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-brand px-1.5 text-[10px] leading-4 font-semibold text-white">
                <span className="size-1.5 animate-pulse rounded-full bg-white" /> Ahora
              </span>
            )}
          </span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {showDay && `${eventDay(e.startsAt)} · `}
            {eventTime(e)}
            {e.location && ` · ${e.location}`}
          </span>
          <span className="flex items-center gap-2">
            <span className={cn("rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold", meta.chip)}>{meta.label}</span>
            {e.conversation && <Video className="size-3.5 text-muted-foreground" aria-label="Con llamada en el chat" />}
            <span className="ml-auto">
              <AvatarStack people={e.attendees} max={3} />
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}
