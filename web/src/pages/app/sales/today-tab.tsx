import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ChevronDown, Headphones, Save, UserX } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Badge, Card, Skeleton } from "@/components/ui/misc";
import { Stat, Story, TONE, attainmentTone, dayLabel, int, pct, timeLabel, type Filters, type Meta, type Rates } from "./shared";

type Sale = { id: number; at: string; client: string | null; company: string | null; status: string; success: boolean; cancelled: boolean; fide: string | null; contra: string | null; cancelReason: string | null; audioUrl: string | null };
type Agent = { key: string; label: string; sales: number; cancelled: number; last: string | null; items: Sale[] };
type Today = {
  day: string;
  nowHour: number;
  total: Rates;
  lastWeek: { day: string; total: number; toNow: number };
  hours: { hour: number; sales: number; lastWeek: number }[];
  campaigns: { key: string; label: string; sales: number; supervisors: { key: string; label: string; sales: number; agents: Agent[] }[] }[];
  top: { key: string; label: string; sales: number; campaign: string; supervisor: string }[];
  activeAgents: number;
  idle: { key: string; label: string; campaign: string; supervisor: string; recent: number }[];
  sites: { group: string; site: string; supervisor: string; campaigns: string[]; sales: number; target: number; agents: number }[];
};

const shift = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-PE", { weekday: "long", timeZone: "UTC" });

/** Pulso por hora: barras de hoy y marca de la semana pasada */
function HourPulse({ hours, nowHour }: { hours: Today["hours"]; nowHour: number }) {
  const span = hours.filter((h) => h.hour >= 2 && h.hour <= 17);
  const max = Math.max(1, ...span.map((h) => Math.max(h.sales, h.lastWeek)));
  return (
    <div className="grid gap-2">
      <div className="flex h-40 items-end gap-1.5">
        {span.map((h) => (
          <div key={h.hour} className="relative flex h-full flex-1 flex-col justify-end" title={`${h.hour}:00 · hoy ${h.sales} · semana pasada ${h.lastWeek}`}>
            <div className={cn("w-full rounded-t", h.hour > nowHour ? "opacity-30" : "")} style={{ height: `${(h.sales / max) * 100}%`, minHeight: h.sales ? 3 : 0, background: TONE.sales }} />
            {h.lastWeek > 0 && <div className="absolute inset-x-0 border-t-2 border-dashed" style={{ bottom: `${(h.lastWeek / max) * 100}%`, borderColor: "var(--brand)" }} />}
            {h.sales > 0 && <span className="absolute inset-x-0 text-center text-[10px] font-semibold tabular-nums" style={{ bottom: `calc(${(h.sales / max) * 100}% + 2px)` }}>{h.sales}</span>}
          </div>
        ))}
      </div>
      <div className="flex gap-1.5 text-center text-[10px] text-muted-foreground">
        {span.map((h) => (
          <span key={h.hour} className="flex-1">
            {h.hour}h
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: TONE.sales }} /> Hoy
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 border-t-2 border-dashed border-brand" /> Mismo día de la semana pasada
        </span>
      </div>
    </div>
  );
}

function SaleRow({ s }: { s: Sale }) {
  const tone = s.success ? "success" : s.cancelled ? "danger" : "warning";
  return (
    <tr className="border-b last:border-0">
      <td className="py-2 pr-3 pl-10 text-xs text-muted-foreground tabular-nums">{timeLabel(s.at)}</td>
      <td className="py-2 pr-3">{s.client ?? <span className="text-muted-foreground">Sin nombre</span>}</td>
      <td className="py-2 pr-3 text-muted-foreground">{s.company ?? "—"}</td>
      <td className="py-2 pr-3">
        <Badge variant={tone}>{s.status}</Badge>
        {s.cancelReason && <div className="mt-0.5 text-xs text-muted-foreground">{s.cancelReason}</div>}
      </td>
      <td className="py-2 pr-3">{s.audioUrl ? <audio controls preload="none" src={s.audioUrl} className="h-8 w-56" /> : <span className="text-xs text-muted-foreground">—</span>}</td>
    </tr>
  );
}

function SitesCard({ d, canEdit }: { d: Today; canEdit: boolean }) {
  const [draft, setDraft] = React.useState(() => Object.fromEntries(d.sites.map((s) => [s.group, { agents: s.agents, target: s.target }])));
  React.useEffect(() => setDraft(Object.fromEntries(d.sites.map((s) => [s.group, { agents: s.agents, target: s.target }]))), [d]);
  const { run, pending } = useAction();
  const sites = [...new Set(d.sites.map((s) => s.site))];
  const stale = d.sites.filter((s) => s.sales === 0 && d.total.sales > 0);
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5 pb-3">
        <div>
          <h3 className="text-sm font-semibold">Objetivo del día por sede</h3>
          <p className="text-13 text-muted-foreground">Los equipos que trabajan dos campañas comparten un solo objetivo.</p>
        </div>
        {canEdit && (
          <Button
            size="sm"
            loading={pending}
            onClick={() =>
              run(() => api.put("/ventas/sedes", { day: d.day, groups: Object.entries(draft).map(([group, v]) => ({ group, ...v })) }), {
                success: "Objetivos del día guardados",
                invalidate: [["ventas", "hoy"]],
              })
            }
          >
            <Save /> Guardar
          </Button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-13">
          <thead>
            <tr className="border-y bg-muted/50 text-left text-xs text-muted-foreground">
              <th className="px-5 py-2 font-medium">Sede · supervisor</th>
              <th className="px-3 py-2 font-medium">Campañas</th>
              <th className="px-3 py-2 text-right font-medium">Asesores</th>
              <th className="px-3 py-2 text-right font-medium">Ventas</th>
              <th className="px-3 py-2 text-right font-medium">Objetivo</th>
              <th className="px-3 py-2 text-right font-medium">Faltan</th>
              <th className="px-5 py-2 text-right font-medium">Cumplimiento</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {sites.map((site) => {
              const rows = d.sites.filter((s) => s.site === site);
              const tot = rows.reduce((a, s) => ({ sales: a.sales + s.sales, target: a.target + (draft[s.group]?.target ?? 0) }), { sales: 0, target: 0 });
              return (
                <React.Fragment key={site}>
                  {rows.map((s) => {
                    const v = draft[s.group] ?? { agents: 0, target: 0 };
                    const att = v.target ? s.sales / v.target : null;
                    return (
                      <tr key={s.group} className="border-b">
                        <td className="px-5 py-2">
                          <span className="text-xs font-semibold text-muted-foreground">{site}</span> · {s.supervisor}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">{s.campaigns.join(" + ")}</td>
                        <td className="px-3 py-2 text-right">
                          {canEdit ? (
                            <Input type="number" min={0} value={v.agents} onChange={(e) => setDraft({ ...draft, [s.group]: { ...v, agents: Number(e.target.value) || 0 } })} className="ml-auto h-8 w-16 text-right" />
                          ) : (
                            int(v.agents)
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold">{int(s.sales)}</td>
                        <td className="px-3 py-2 text-right">
                          {canEdit ? (
                            <Input type="number" min={0} value={v.target} onChange={(e) => setDraft({ ...draft, [s.group]: { ...v, target: Number(e.target.value) || 0 } })} className="ml-auto h-8 w-16 text-right" />
                          ) : (
                            int(v.target)
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">{v.target ? int(Math.max(0, v.target - s.sales)) : "—"}</td>
                        <td className={cn("px-5 py-2 text-right font-semibold", attainmentTone(att))}>{pct(att)}</td>
                      </tr>
                    );
                  })}
                  <tr className="border-b-2 bg-muted/30 font-semibold">
                    <td className="px-5 py-2" colSpan={3}>
                      Total {site}
                    </td>
                    <td className="px-3 py-2 text-right">{int(tot.sales)}</td>
                    <td className="px-3 py-2 text-right">{int(tot.target)}</td>
                    <td className="px-3 py-2 text-right">{tot.target ? int(Math.max(0, tot.target - tot.sales)) : "—"}</td>
                    <td className={cn("px-5 py-2 text-right", attainmentTone(tot.target ? tot.sales / tot.target : null))}>{pct(tot.target ? tot.sales / tot.target : null)}</td>
                  </tr>
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {stale.length > 0 && (
        <p className="border-t bg-warning/5 px-5 py-2.5 text-xs text-warning">
          Sin ventas hoy con esta estructura: {stale.map((s) => `${s.site} · ${s.supervisor}`).join(", ")}. Si el equipo cambió de supervisor en el CRM, hay que actualizar la estructura de sedes.
        </p>
      )}
    </Card>
  );
}

export function TodayTab({ filters, meta }: { filters: Filters; meta: Meta }) {
  const [day, setDay] = React.useState(meta.today);
  const [open, setOpen] = React.useState<Set<string>>(new Set());
  const { data: d } = useQuery({
    queryKey: ["ventas", "hoy", day, filters.campaigns, filters.supervisors],
    queryFn: () => api.get<Today>(`/ventas/hoy?day=${day}&campaigns=${filters.campaigns.join(",")}&supervisors=${filters.supervisors.join(",")}`),
    refetchInterval: day === meta.today ? 60_000 : false,
  });
  const toggle = (k: string) => setOpen((p) => (p.has(k) ? (p.delete(k), new Set(p)) : new Set(p.add(k))));
  const isToday = day === meta.today;

  const picker = (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="icon-sm" onClick={() => setDay(shift(day, -1))} aria-label="Día anterior">
        <ChevronLeft />
      </Button>
      <Input type="date" value={day} max={meta.today} onChange={(e) => e.target.value && setDay(e.target.value)} className="h-8 w-40" />
      <Button variant="outline" size="icon-sm" disabled={isToday} onClick={() => setDay(shift(day, 1))} aria-label="Día siguiente">
        <ChevronRight />
      </Button>
      {!isToday && (
        <Button variant="ghost" size="sm" onClick={() => setDay(meta.today)}>
          Hoy
        </Button>
      )}
    </div>
  );

  if (!d) return <div className="grid gap-4">{picker}<Skeleton className="h-96" /></div>;
  const vs = d.lastWeek.toNow;
  const diff = d.total.sales - vs;
  const peak = [...d.hours].sort((a, b) => b.sales - a.sales)[0];

  return (
    <div className="grid gap-5">
      {picker}
      <Story title={`${isToday ? "Hoy" : weekday(d.day)} ${dayLabel(d.day)}`}>
        <p>
          {isToday ? `Hasta las ${d.nowHour}:00 llevamos` : "Se registraron"} <b>{int(d.total.sales)} ventas</b>
          {vs || d.lastWeek.total ? (
            <>
              {" "}
              — {diff >= 0 ? <b className="text-success">{diff} más</b> : <b className="text-destructive">{-diff} menos</b>} que el {weekday(d.lastWeek.day)} pasado a la misma hora ({int(vs)}).
            </>
          ) : (
            "."
          )}
        </p>
        <p>
          Vendieron <b>{d.activeAgents} asesores</b>
          {d.idle.length > 0 && (
            <>
              ; <b className="text-warning">{d.idle.length}</b> que sí vendieron en los últimos 30 días aún no registran venta
            </>
          )}
          .{peak && peak.sales > 0 && ` La hora más fuerte fue las ${peak.hour}:00 (${peak.sales}).`}
        </p>
        {d.top[0] && (
          <p>
            Destaca <b>{d.top[0].label}</b> ({d.top[0].campaign}) con {d.top[0].sales} ventas.
          </p>
        )}
      </Story>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Ventas" value={int(d.total.sales)} sub={<>Semana pasada a esta hora: {int(vs)} · día completo: {int(d.lastWeek.total)}</>} />
        <Stat label="Asesores con venta" value={int(d.activeAgents)} sub={`${d.idle.length} sin venta todavía`} />
        <Stat label="Canceladas hoy" value={int(d.total.cancelled)} tone={d.total.cancelled ? "text-destructive" : undefined} sub="De las ventas registradas hoy" />
        <Stat label="Top del día" value={d.top[0]?.sales ?? 0} sub={d.top[0] ? `${d.top[0].label} · ${d.top[0].campaign}` : "Sin ventas"} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="grid gap-3 p-5">
          <div>
            <h3 className="text-sm font-semibold">Pulso por hora</h3>
            <p className="text-13 text-muted-foreground">El turno va de 2:00 a 16:00 (hora de Lima) para el horario de España.</p>
          </div>
          <HourPulse hours={d.hours} nowHour={d.nowHour} />
        </Card>
        <Card className="grid content-start gap-3 p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <UserX className="size-4 text-warning" /> Sin venta todavía
          </h3>
          {d.idle.length ? (
            <ul className="grid max-h-64 gap-1.5 overflow-y-auto text-13">
              {d.idle.map((a) => (
                <li key={a.key} className="flex justify-between gap-2">
                  <span className="truncate">
                    {a.label} <span className="text-xs text-muted-foreground">· {a.supervisor}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{a.recent} en 30 días</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-13 text-muted-foreground">Todos los asesores activos ya vendieron.</p>
          )}
        </Card>
      </div>

      <SitesCard d={d} canEdit={meta.canEdit} />

      <Card className="overflow-hidden">
        <div className="px-5 pt-5 pb-3">
          <h3 className="text-sm font-semibold">Ventas del día por campaña, supervisor y asesor</h3>
          <p className="text-13 text-muted-foreground">Clic en un asesor para ver sus ventas y escuchar el audio del contrato cuando existe.</p>
        </div>
        {!d.campaigns.length && <p className="px-5 pb-6 text-13 text-muted-foreground">Sin ventas en este día.</p>}
        {d.campaigns.map((c) => (
          <div key={c.key} className="border-t">
            <div className="flex items-center justify-between bg-muted/50 px-5 py-2.5 text-13 font-semibold">
              <span>{c.label}</span>
              <span className="tabular-nums">{int(c.sales)} ventas</span>
            </div>
            {c.supervisors.map((s) => (
              <div key={s.key}>
                <div className="flex items-center justify-between px-5 py-2 text-xs font-semibold text-muted-foreground uppercase">
                  <span>{s.label}</span>
                  <span className="tabular-nums">
                    {s.agents.length} asesores · {int(s.sales)}
                  </span>
                </div>
                <table className="w-full text-13">
                  <tbody>
                    {s.agents.map((a) => {
                      const k = `${c.key}|${s.key}|${a.key}`;
                      return (
                        <React.Fragment key={k}>
                          <tr className="cursor-pointer border-t hover:bg-muted/30" onClick={() => toggle(k)}>
                            <td className="px-5 py-2">
                              <span className="flex items-center gap-2">
                                <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", !open.has(k) && "-rotate-90")} />
                                {a.label}
                                {a.items.some((i) => i.audioUrl) && <Headphones className="size-3.5 text-muted-foreground" />}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right text-xs text-muted-foreground">{a.last ? `última ${timeLabel(a.last)}` : ""}</td>
                            <td className="w-24 px-5 py-2 text-right font-semibold tabular-nums">
                              {a.sales}
                              {a.cancelled > 0 && <span className="ml-1 text-xs text-destructive">({a.cancelled} canc.)</span>}
                            </td>
                          </tr>
                          {open.has(k) && (
                            <tr>
                              <td colSpan={3} className="bg-muted/20 pb-2">
                                <table className="w-full text-13">
                                  <tbody>{a.items.map((i) => <SaleRow key={i.id} s={i} />)}</tbody>
                                </table>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        ))}
      </Card>
    </div>
  );
}
