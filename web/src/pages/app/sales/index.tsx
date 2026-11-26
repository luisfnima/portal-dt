import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Activity, CalendarRange, FileAudio, Gauge, RefreshCw, ShieldCheck, Target, Users, Wallet } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { timeAgo } from "@/lib/utils";
import { PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/form";
import { Badge, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/misc";
import { MultiFilter, capitalize, monthLabel, type Filters, type Meta } from "./shared";
import { SummaryTab } from "./summary-tab";
import { TodayTab } from "./today-tab";
import { QualityTab } from "./quality-tab";
import { PeopleTab } from "./people-tab";
import { EfficiencyTab } from "./efficiency-tab";
import { TargetsTab } from "./targets-tab";
import { SalesListTab } from "./sales-list-tab";

const TABS = [
  { key: "hoy", label: "Hoy", icon: Activity, question: "¿Cómo va el día?" },
  { key: "mes", label: "Mes", icon: CalendarRange, question: "¿Llegamos al objetivo?" },
  { key: "calidad", label: "Calidad de venta", icon: ShieldCheck, question: "¿Por qué se caen las ventas?" },
  { key: "personas", label: "Personas", icon: Users, question: "¿Quién destaca y quién necesita ayuda?" },
  { key: "eficiencia", label: "Eficiencia", icon: Wallet, question: "¿Cuánto nos cuesta vender?" },
  { key: "objetivos", label: "Objetivos", icon: Target, question: "¿Cuánto debe vender cada uno?" },
  { key: "fichas", label: "Fichas y audios", icon: FileAudio, question: "El detalle de cada venta" },
] as const;

/** Dashboard de ventas: datos del CRM (cada ficha = una venta) cruzados con SICA */
export function SalesDashboardScreen() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.key === params.get("v")) ? params.get("v")! : "hoy";
  const setTab = (v: string) => setParams((p) => (p.set("v", v), p), { replace: true });
  const { data: meta } = useQuery({ queryKey: ["ventas", "meta"], queryFn: () => api.get<Meta>("/ventas/meta"), refetchInterval: 60_000 });
  const [filters, setFilters] = React.useState<Filters>(() => ({
    month: new Date().toLocaleDateString("en-CA", { timeZone: "America/Lima" }).slice(0, 7),
    campaigns: [],
    supervisors: [],
  }));
  const { run, pending } = useAction();
  const current = TABS.find((t) => t.key === tab)!;

  if (!meta) return <Skeleton className="h-96" />;

  return (
    <>
      <PageHeader
        title="Dashboard de ventas"
        description="Ventas del CRM (cada ficha es una venta) cruzadas con las llamadas de SICA. Hora de Lima."
        actions={
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">
              {meta.sync.ok === false ? (
                <Badge variant="danger" dot>
                  CRM: {meta.sync.error}
                </Badge>
              ) : meta.sync.at ? (
                <>CRM · {timeAgo(meta.sync.at)}</>
              ) : (
                "CRM sin sincronizar"
              )}
            </span>
            <Button
              variant="outline"
              size="sm"
              loading={pending}
              onClick={() => run(() => api.post("/ventas/sincronizar"), { success: "Actualizando ventas del CRM: tarda menos de un minuto", invalidate: [["ventas"]] })}
            >
              <RefreshCw /> Actualizar
            </Button>
          </div>
        }
      />

      <Tabs value={tab} onValueChange={setTab} className="grid gap-5">
        <TabsList className="w-fit max-w-full overflow-x-auto">
          {TABS.map((t) => (
            <TabsTrigger key={t.key} value={t.key}>
              <t.icon /> {t.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-auto text-sm font-medium text-muted-foreground">{current.question}</p>
          {["mes", "personas", "eficiencia", "objetivos"].includes(tab) && (
            <NativeSelect value={filters.month} onChange={(e) => setFilters({ ...filters, month: e.target.value })} className="w-44" aria-label="Mes">
              {meta.months.map((m) => (
                <option key={m} value={m}>
                  {capitalize(monthLabel(m))}
                </option>
              ))}
            </NativeSelect>
          )}
          {tab !== "objetivos" && tab !== "eficiencia" && (
            <>
              <MultiFilter label="Campaña" options={meta.campaigns} value={filters.campaigns} onChange={(campaigns) => setFilters({ ...filters, campaigns })} />
              <MultiFilter label="Supervisor" options={meta.supervisors} value={filters.supervisors} onChange={(supervisors) => setFilters({ ...filters, supervisors })} />
            </>
          )}
        </div>

        <TabsContent value="hoy">{tab === "hoy" && <TodayTab filters={filters} meta={meta} />}</TabsContent>
        <TabsContent value="mes">{tab === "mes" && <SummaryTab filters={filters} />}</TabsContent>
        <TabsContent value="calidad">{tab === "calidad" && <QualityTab filters={filters} />}</TabsContent>
        <TabsContent value="personas">{tab === "personas" && <PeopleTab filters={filters} />}</TabsContent>
        <TabsContent value="eficiencia">{tab === "eficiencia" && <EfficiencyTab filters={filters} />}</TabsContent>
        <TabsContent value="objetivos">{tab === "objetivos" && <TargetsTab filters={filters} meta={meta} />}</TabsContent>
        <TabsContent value="fichas">{tab === "fichas" && <SalesListTab filters={filters} meta={meta} />}</TabsContent>
      </Tabs>
      <p className="mt-6 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Gauge className="size-3.5" /> Éxito = instalada (Telefonía, Migraciones), entregada (Renovaciones) o activa (Energía). Cancelada = CANCELADO o BAJA. Lo demás sigue en curso.
      </p>
    </>
  );
}
