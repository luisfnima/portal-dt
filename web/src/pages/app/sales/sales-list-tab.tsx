import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, NativeSelect } from "@/components/ui/form";
import { Badge, Card, Skeleton } from "@/components/ui/misc";
import { dayLabel, int, timeLabel, type Filters, type Meta } from "./shared";

type Sale = {
  id: number;
  at: string;
  day: string;
  client: string | null;
  clientDoc: string | null;
  company: string | null;
  status: string;
  success: boolean;
  cancelled: boolean;
  fide: string | null;
  contra: string | null;
  fideBo: string | null;
  contraBo: string | null;
  subStatus: string | null;
  cancelReason: string | null;
  audioUrl: string | null;
  campaign: string;
  agent: string;
  supervisor: string;
};
type Page = { total: number; page: number; pages: number; rows: Sale[] };

const monthStart = (d: string) => `${d.slice(0, 7)}-01`;

/** Detalle de fichas con el audio del contrato (cuando el CRM lo tiene) */
export function SalesListTab({ filters, meta }: { filters: Filters; meta: Meta }) {
  const [from, setFrom] = React.useState(monthStart(meta.today));
  const [to, setTo] = React.useState(meta.today);
  const [status, setStatus] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [q, setQ] = React.useState("");
  const [onlyAudio, setOnlyAudio] = React.useState(false);
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [from, to, status, q, onlyAudio, filters.campaigns, filters.supervisors]);
  React.useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);
  const params = new URLSearchParams({ from, to, status, search: q, onlyAudio: onlyAudio ? "1" : "0", page: String(page), campaigns: filters.campaigns.join(","), supervisors: filters.supervisors.join(",") });
  const { data: d, isFetching } = useQuery({ queryKey: ["ventas", "fichas", params.toString()], queryFn: () => api.get<Page>(`/ventas/fichas?${params}`) });

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="h-9 w-40" aria-label="Desde" />
        <span className="text-13 text-muted-foreground">a</span>
        <Input type="date" value={to} min={from} max={meta.today} onChange={(e) => e.target.value && setTo(e.target.value)} className="h-9 w-40" aria-label="Hasta" />
        <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)} className="w-44" aria-label="Resultado">
          <option value="">Todos los resultados</option>
          <option value="success">Éxito</option>
          <option value="open">En curso</option>
          <option value="cancelled">Canceladas</option>
        </NativeSelect>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cliente, documento o asesor…" className="h-9 w-64 pl-8" />
        </div>
        <label className="flex items-center gap-2 text-13">
          <Checkbox checked={onlyAudio} onCheckedChange={(v) => setOnlyAudio(!!v)} /> Solo con audio
        </label>
        <span className="ml-auto text-13 text-muted-foreground">{d ? `${int(d.total)} fichas${d.total >= 2000 ? " (máx. 2000: acota el rango)" : ""}` : ""}</span>
      </div>

      {!d ? (
        <Skeleton className="h-96" />
      ) : (
        <Card className={isFetching ? "overflow-hidden opacity-70" : "overflow-hidden"}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-13">
              <thead>
                <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Fecha</th>
                  <th className="px-3 py-2 font-medium">Cliente</th>
                  <th className="px-3 py-2 font-medium">Asesor</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                  <th className="px-3 py-2 font-medium">Seguimiento BO</th>
                  <th className="px-4 py-2 font-medium">Audio del contrato</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((s) => (
                  <tr key={s.id} className="border-b align-top last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-2 whitespace-nowrap tabular-nums">
                      {dayLabel(s.day)} <span className="text-xs text-muted-foreground">{timeLabel(s.at)}</span>
                      <div className="text-xs text-muted-foreground">#{s.id}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{s.client ?? "Sin nombre"}</div>
                      <div className="text-xs text-muted-foreground">
                        {s.clientDoc ?? ""} {s.company ? `· ${s.company}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div>{s.agent}</div>
                      <div className="text-xs text-muted-foreground">
                        {s.campaign} · {s.supervisor}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant={s.success ? "success" : s.cancelled ? "danger" : "warning"}>{s.status}</Badge>
                      {s.cancelReason && <div className="mt-0.5 text-xs text-muted-foreground">{s.cancelReason}</div>}
                      {s.subStatus && !s.cancelReason && <div className="mt-0.5 text-xs text-muted-foreground">{s.subStatus}</div>}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      <div>
                        Fide: <span className={s.fide && /OK/i.test(s.fide) ? "text-success" : "text-muted-foreground"}>{s.fide ?? "—"}</span>
                        {s.fideBo && <span className="text-muted-foreground"> · {s.fideBo}</span>}
                      </div>
                      <div>
                        Contra: <span className={s.contra && /OK/i.test(s.contra) ? "text-success" : "text-muted-foreground"}>{s.contra ?? "—"}</span>
                        {s.contraBo && <span className="text-muted-foreground"> · {s.contraBo}</span>}
                      </div>
                    </td>
                    <td className="px-4 py-2">{s.audioUrl ? <audio controls preload="none" src={s.audioUrl} className="h-8 w-60" /> : <span className="text-xs text-muted-foreground">Sin audio en el CRM</span>}</td>
                  </tr>
                ))}
                {!d.rows.length && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                      Sin fichas con estos filtros.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {d.pages > 1 && (
            <div className="flex items-center justify-end gap-2 border-t px-4 py-2 text-13">
              <Button variant="outline" size="icon-sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Anterior">
                <ChevronLeft />
              </Button>
              <span className="tabular-nums">
                {page} de {d.pages}
              </span>
              <Button variant="outline" size="icon-sm" disabled={page >= d.pages} onClick={() => setPage(page + 1)} aria-label="Siguiente">
                <ChevronRight />
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
