import * as React from "react";
import { CalendarClock, History, LayoutDashboard, Users } from "lucide-react";
import { PageHeader } from "@/components/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/misc";
import { HistoryTab } from "./history-tab";
import { OverviewTab } from "./overview-tab";
import { RecipientsTab } from "./recipients-tab";
import { ReportsTab } from "./reports-tab";
import { RunDrawer } from "./run-drawer";

/** Centro de Reportes: reportes del CRM programados por correo */
export function ReportsScreen() {
  const [runId, setRunId] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState(() => {
    try {
      const saved = sessionStorage.getItem("reports-tab");
      // "connections" ya no existe: las conexiones pasaron al módulo Administrador
      return saved && saved !== "connections" ? saved : "overview";
    } catch {
      return "overview";
    }
  });
  const changeTab = (t: string) => {
    setTab(t);
    try {
      sessionStorage.setItem("reports-tab", t);
    } catch {
      /* noop */
    }
  };

  return (
    <>
      <PageHeader title="Centro de Reportes" description="Reportes que salen solos por correo, con el contenido y los horarios que definas." />
      <Tabs value={tab} onValueChange={changeTab} className="grid gap-6">
        <TabsList className="w-fit max-w-full overflow-x-auto">
          <TabsTrigger value="overview">
            <LayoutDashboard /> Resumen
          </TabsTrigger>
          <TabsTrigger value="reports">
            <CalendarClock /> Reportes
          </TabsTrigger>
          <TabsTrigger value="recipients">
            <Users /> Destinatarios
          </TabsTrigger>
          <TabsTrigger value="history">
            <History /> Historial
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <OverviewTab onOpenRun={setRunId} />
        </TabsContent>
        <TabsContent value="reports">
          <ReportsTab onOpenRun={setRunId} />
        </TabsContent>
        <TabsContent value="recipients">
          <RecipientsTab />
        </TabsContent>
        <TabsContent value="history">
          <HistoryTab onOpenRun={setRunId} />
        </TabsContent>
      </Tabs>
      <RunDrawer runId={runId} onClose={() => setRunId(null)} />
    </>
  );
}
