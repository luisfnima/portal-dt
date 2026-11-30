import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, CheckCircle2, Database, ExternalLink, KeyRound, Mail, PhoneCall, Save, Send, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { useAuth } from "@/providers/auth";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/form";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from "@/components/ui/misc";
import { PageHeader } from "@/components/page";
import { cn, timeAgo } from "@/lib/utils";

type Integrations = {
  crmExportUrl: string;
  crmCompanyId: number;
  crmApiKeySet: boolean;
  crmDemo: boolean;
  googleEmail: string;
  googleAppPasswordSet: boolean;
  senderName: string;
  mailProvider: "google" | "smtp";
  smtpHost: string;
  smtpPort: number;
  smtpFromEnv: boolean;
};

const invalidate = [["conexiones"], ["reports", "overview"]];

function SecretField({ label, isSet, value, onChange, hint }: { label: string; isSet: boolean; value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <Field label={label} hint={isSet ? "Guardada y cifrada. Escribe solo si quieres reemplazarla." : hint}>
      <div className="relative">
        <KeyRound className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="password" value={value} onChange={(e) => onChange(e.target.value)} placeholder={isSet ? "•••••••••••••" : ""} autoComplete="new-password" className="pl-9" />
      </div>
    </Field>
  );
}

function MailCard({ data }: { data: Integrations }) {
  const { user } = useAuth();
  const { run, pending } = useAction();
  const [provider, setProvider] = React.useState<"google" | "smtp">(data.mailProvider);
  const [email, setEmail] = React.useState(data.googleEmail);
  const [password, setPassword] = React.useState("");
  const [sender, setSender] = React.useState(data.senderName);
  const [host, setHost] = React.useState(data.smtpHost);
  const [port, setPort] = React.useState(String(data.smtpPort || 465));
  const [testTo, setTestTo] = React.useState(user?.email ?? "");
  const ready = !!data.googleEmail && data.googleAppPasswordSet && (data.mailProvider === "google" || !!data.smtpHost);
  const google = provider === "google";

  return (
    <Card>
      <CardHeader>
        <div className="grid gap-1">
          <CardTitle className="flex items-center gap-2">
            <Mail className="size-4" /> Cuenta de correo
            {ready ? <Badge variant="success" dot>Lista</Badge> : <Badge variant="warning" dot>Pendiente</Badge>}
          </CardTitle>
          <CardDescription>Desde esta cuenta salen los reportes programados y los avisos del monitor.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="inline-flex w-fit rounded-md border p-0.5" role="radiogroup" aria-label="Tipo de cuenta">
          {(
            [
              ["smtp", "Correo del dominio (SMTP)"],
              ["google", "Gmail / Google Workspace"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={provider === k}
              onClick={() => setProvider(k)}
              className={cn("rounded px-3 py-1.5 text-13 font-medium text-muted-foreground", provider === k && "bg-foreground text-background")}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={google ? "Correo de la cuenta" : "Correo (usuario)"}>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="sistemas@dreamteam.com.pe" />
          </Field>
          <Field label="Nombre del remitente">
            <Input value={sender} onChange={(e) => setSender(e.target.value)} />
          </Field>
        </div>
        {!google && (
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <Field label="Servidor SMTP" hint="El que figura en Gmail → Enviar como → “El correo se envía a través de”.">
              <Input value={host} onChange={(e) => setHost(e.target.value.trim())} placeholder="witcher.mxrouting.net" />
            </Field>
            <Field label="Puerto" hint="465 = SSL">
              <Input type="number" value={port} onChange={(e) => setPort(e.target.value)} />
            </Field>
          </div>
        )}
        <SecretField
          label={google ? "Contraseña de aplicación" : "Contraseña del correo"}
          isSet={data.googleAppPasswordSet}
          value={password}
          onChange={setPassword}
          hint={google ? "16 letras que genera Google. No es la contraseña normal de la cuenta." : "La misma con la que entras al webmail (Roundcube) de esa cuenta."}
        />
        {google && (
          <details className="rounded-lg bg-muted px-4 py-3 text-13">
            <summary className="cursor-pointer font-medium">¿Cómo obtengo la contraseña de aplicación?</summary>
            <ol className="mt-2 grid list-decimal gap-1 pl-5 text-muted-foreground">
              <li>Entra a la cuenta de Google que enviará los reportes.</li>
              <li>Activa la verificación en dos pasos (Seguridad → Verificación en dos pasos).</li>
              <li>
                Abre{" "}
                <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand hover:underline">
                  myaccount.google.com/apppasswords <ExternalLink className="size-3" />
                </a>
                , crea una llamada “Portal DreamTeam” y copia las 16 letras aquí.
              </li>
              <li>Si es Google Workspace y no aparece la opción, el administrador del dominio debe permitirla.</li>
            </ol>
          </details>
        )}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Button
            loading={pending}
            onClick={async () => {
              const body = {
                mailProvider: provider,
                googleEmail: email,
                senderName: sender,
                ...(google ? {} : { smtpHost: host, smtpPort: Number(port) || 465 }),
                ...(password ? { googleAppPassword: password } : {}),
              };
              const ok = await run(() => api.put("/conexiones/integraciones", body), { success: "Cuenta de correo guardada", invalidate });
              if (ok) setPassword("");
            }}
          >
            <Save /> Guardar cuenta
          </Button>
          <div className="flex items-end gap-2">
            <Field label="Enviar correo de prueba a">
              <Input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} className="w-64" />
            </Field>
            <Button variant="outline" disabled={!ready || pending} onClick={() => run(() => api.post("/conexiones/correo/prueba", { to: testTo }), { success: `Correo de prueba enviado a ${testTo}` })}>
              <Send /> Probar
            </Button>
          </div>
        </div>
        {data.smtpFromEnv && <p className="text-xs text-muted-foreground">Mientras no cargues una cuenta aquí, se usa el SMTP configurado en el servidor.</p>}
      </CardContent>
    </Card>
  );
}

function CrmCard({ data }: { data: Integrations }) {
  const { run, pending } = useAction();
  const [url, setUrl] = React.useState(data.crmExportUrl);
  const [company, setCompany] = React.useState(String(data.crmCompanyId));
  const [key, setKey] = React.useState("");
  const [campaign, setCampaign] = React.useState("4");
  return (
    <Card>
      <CardHeader>
        <div className="grid gap-1">
          <CardTitle className="flex items-center gap-2">
            <Database className="size-4" /> API de ventas del CRM
            {data.crmDemo ? <Badge variant="warning" dot>Modo demo</Badge> : data.crmApiKeySet ? <Badge variant="success" dot>Lista</Badge> : <Badge variant="warning" dot>Falta la API key</Badge>}
          </CardTitle>
          <CardDescription>De aquí salen los datos del Centro de Reportes y del Dashboard de ventas.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        {data.crmDemo && <p className="rounded-md bg-warning/12 px-3 py-2 text-13 text-warning">El servidor está en modo demo (CRM_DEMO=1): los reportes usan ventas ficticias. Quítalo del .env en producción.</p>}
        <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
          <Field label="URL del export de ventas">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} />
          </Field>
          <Field label="Empresa (id)">
            <Input type="number" min={1} value={company} onChange={(e) => setCompany(e.target.value)} />
          </Field>
        </div>
        <SecretField label="API key (x-api-key)" isSet={data.crmApiKeySet} value={key} onChange={setKey} />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Button
            loading={pending}
            onClick={async () => {
              const ok = await run(() => api.put("/conexiones/integraciones", { crmExportUrl: url, crmCompanyId: Number(company), ...(key ? { crmApiKey: key } : {}) }), { success: "Conexión al CRM guardada", invalidate });
              if (ok) setKey("");
            }}
          >
            <Save /> Guardar
          </Button>
          <div className="flex items-end gap-2">
            <Field label="Probar con la campaña">
              <Input type="number" value={campaign} onChange={(e) => setCampaign(e.target.value)} className="w-28" />
            </Field>
            <Button
              variant="outline"
              disabled={pending}
              onClick={async () => {
                const res = await run(() => api.post<{ total: number; ms: number }>("/conexiones/crm/prueba", { campaignId: campaign ? Number(campaign) : null }));
                if (res) toast.success(`El CRM respondió en ${res.ms} ms con ${res.total} ventas`);
              }}
            >
              <CheckCircle2 /> Probar
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ── SICA ──

type SicaConfig = { url: string; tokenSet: boolean; from: string };

function SicaCard() {
  const { data } = useQuery({ queryKey: ["conexiones", "sica"], queryFn: () => api.get<SicaConfig>("/conexiones/sica") });
  const { run, pending } = useAction();
  const [url, setUrl] = React.useState<string | null>(null);
  const [from, setFrom] = React.useState<string | null>(null);
  const [token, setToken] = React.useState("");
  if (!data) return <Skeleton className="h-64" />;
  return (
    <Card>
      <CardHeader>
        <div className="grid gap-1">
          <CardTitle className="flex items-center gap-2">
            <PhoneCall className="size-4" /> API de grabaciones de SICA
            {data.tokenSet ? <Badge variant="success" dot>Token cargado</Badge> : <Badge variant="warning" dot>Falta el token</Badge>}
          </CardTitle>
          <CardDescription>Alimenta el Reporte de consumo, las horas habladas del Dashboard de ventas y el Seguimiento BO. El worker descarga las llamadas cada 15 minutos; solo guarda el número en las llamadas a clientes con venta.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <Field label="URL">
          <Input value={url ?? data.url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        <SecretField label="Token (Bearer)" isSet={data.tokenSet} value={token} onChange={setToken} hint="Token de la API de SICA" />
        <Field label="Descargar llamadas desde" hint="Primer día del histórico. Los días anteriores no se descargan.">
          <Input type="date" value={from ?? data.from} onChange={(e) => setFrom(e.target.value)} className="w-48" />
        </Field>
        <div>
          <Button
            loading={pending}
            onClick={async () => {
              const ok = await run(() => api.put("/conexiones/sica", { url: url ?? undefined, from: from ?? undefined, token: token || undefined }), {
                success: "Conexión guardada. Las llamadas se descargan en segundo plano.",
                invalidate: [["conexiones"], ["admin-reports"]],
              });
              if (ok) setToken("");
            }}
          >
            <Save /> Guardar
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ── AI DreamTeam (Gemini) ──

type AiConfig = { keySet: boolean; geminiKeySet: boolean; deepseekKeySet: boolean; model: string };

function AiCard() {
  const { data } = useQuery({ queryKey: ["conexiones", "ia"], queryFn: () => api.get<AiConfig>("/conexiones/ia") });
  const { run, pending } = useAction();
  const test = useAction();
  const [key, setKey] = React.useState("");
  const [deepseekKey, setDeepseekKey] = React.useState("");
  const [model, setModel] = React.useState<string | null>(null);
  const [models, setModels] = React.useState<{ id: string; label: string }[] | null>(null);
  if (!data) return <Skeleton className="h-64" />;
  const current = model ?? data.model;
  const options = models ?? [{ id: data.model, label: data.model }];
  return (
    <Card>
      <CardHeader>
        <div className="grid gap-1">
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="size-4" /> AI DreamTeam
            <Badge variant={data.geminiKeySet ? "success" : "warning"} dot>Gemini</Badge>
            <Badge variant={data.deepseekKeySet ? "success" : "warning"} dot>DeepSeek</Badge>
          </CardTitle>
          <CardDescription>
            Claves para el chat de análisis. Cada modelo recibe solo los datos que pide para responder. A Gemini le pueden llegar nombres y documentos de clientes (detalle de fichas); a DeepSeek no: el portal los quita antes de enviarlos.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <SecretField label="API key de Gemini" isSet={data.geminiKeySet} value={key} onChange={setKey} hint="Se crea en aistudio.google.com → Get API key" />
        <SecretField label="API key de DeepSeek" isSet={data.deepseekKeySet} value={deepseekKey} onChange={setDeepseekKey} hint="Se crea en platform.deepseek.com → API keys" />
        <Field label="Modelo" hint="Flash: rápido y económico. Pro: análisis más profundo, más lento. Pulsa Probar para ver todos los disponibles.">
          <NativeSelect value={current} onChange={(e) => setModel(e.target.value)} className="w-72">
            {!options.some((o) => o.id === current) && <option value={current}>{current}</option>}
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.id}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button
            loading={pending}
            onClick={async () => {
              const ok = await run(() => api.put("/conexiones/ia", { apiKey: key || undefined, deepseekKey: deepseekKey || undefined, model: current }), { success: "Conexión de IA guardada", invalidate: [["conexiones", "ia"], ["ai"]] });
              if (ok) {
                setKey("");
                setDeepseekKey("");
              }
            }}
          >
            <Save /> Guardar
          </Button>
          <Button
            variant="outline"
            loading={test.pending}
            disabled={!data.geminiKeySet && !data.deepseekKeySet}
            onClick={async () => {
              const res = await test.run(() => api.post<{ models: { id: string; label: string }[] }>("/conexiones/ia/prueba"));
              if (res) {
                setModels(res.models);
                const ds = res.models.filter((m) => m.id.startsWith("deepseek")).length;
                toast.success(`Modelos disponibles: ${res.models.length - ds} de Gemini y ${ds} de DeepSeek`);
              }
            }}
          >
            <CheckCircle2 /> Probar
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ── Monitor ──

type Health = {
  status: { key: string; label: string; where: string; at: string | null; ageMin: number | null; problem: string | null }[];
  worker: { at: string | null; online: boolean };
  recipients: string[];
  customRecipients: string[];
};

/** Estado de las sincronizaciones automáticas y a quién se avisa si fallan */
function HealthCard() {
  const { data } = useQuery({ queryKey: ["conexiones", "salud"], queryFn: () => api.get<Health>("/conexiones/salud"), refetchInterval: 60_000 });
  const { run, pending } = useAction();
  const [emails, setEmails] = React.useState<string | null>(null);
  if (!data) return <Skeleton className="h-64" />;
  const value = emails ?? data.customRecipients.join(", ");
  return (
    <Card>
      <CardHeader>
        <div className="grid gap-1">
          <CardTitle className="flex items-center gap-2">
            <Activity className="size-4" /> Monitor y avisos
          </CardTitle>
          <CardDescription>El worker actualiza todo solo. Si algo deja de actualizarse más de 30 minutos, avisa por correo (una vez cada 6 h) y otra vez cuando se restablece.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ul className="grid gap-2 text-13">
          <li className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
            <span className="font-medium">Worker (procesos automáticos)</span>
            {data.worker.online ? <Badge variant="success" dot>Activo</Badge> : <Badge variant="danger" dot>Detenido{data.worker.at ? ` · ${timeAgo(data.worker.at)}` : ""}</Badge>}
          </li>
          {data.status.map((s) => (
            <li key={s.key} className="grid gap-0.5 rounded-lg border px-3 py-2">
              <span className="flex items-center justify-between gap-3">
                <span className="font-medium">{s.label}</span>
                {s.problem ? <Badge variant="danger" dot>Revisar</Badge> : <Badge variant="success" dot>Al día</Badge>}
              </span>
              <span className={cn("text-xs", s.problem ? "text-destructive" : "text-muted-foreground")}>{s.problem ?? (s.at ? `Actualizado ${timeAgo(s.at)}` : "")}</span>
            </li>
          ))}
        </ul>
        <Field label="Avisar a" hint={data.customRecipients.length ? "Correos separados por coma." : `Vacío = los Administradores (${data.recipients.join(", ") || "ninguno"}). Correos separados por coma.`}>
          <Input value={value} onChange={(e) => setEmails(e.target.value)} placeholder="sistemas@dreamteam.com.pe" />
        </Field>
        <div>
          <Button
            variant="outline"
            loading={pending}
            onClick={() =>
              run(
                () =>
                  api.put("/conexiones/salud/correos", {
                    emails: value
                      .split(/[,;\s]+/)
                      .map((x) => x.trim())
                      .filter(Boolean),
                  }),
                { success: "Destinatarios de avisos guardados", invalidate: [["conexiones", "salud"]] },
              )
            }
          >
            <Save /> Guardar destinatarios
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ── Pantalla ──

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <div className="grid gap-0.5">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-13 text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

/** Módulo Administrador: todas las API keys y conexiones del sistema en un solo lugar */
export function ConnectionsScreen() {
  const { data } = useQuery({ queryKey: ["conexiones", "integraciones"], queryFn: () => api.get<Integrations>("/conexiones/integraciones") });
  return (
    <>
      <PageHeader title="Administrador" description="Las API keys y conexiones que el portal necesita para funcionar. Las claves se guardan cifradas y nunca se vuelven a mostrar." />
      <div className="grid gap-8">
        <Section title="Ventas y correo" description="Centro de Reportes, Dashboard de ventas y avisos por correo.">
          {data ? (
            <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
              <CrmCard data={data} />
              <MailCard data={data} />
            </div>
          ) : (
            <Skeleton className="h-64" />
          )}
        </Section>
        <Section title="Telefonía y monitor" description="SICA para el Reporte de consumo, y el estado de todas las sincronizaciones automáticas.">
          <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
            <SicaCard />
            <HealthCard />
          </div>
        </Section>
        <Section title="Inteligencia artificial" description="El chat AI DreamTeam (Gestión) analiza los datos del portal con Gemini o DeepSeek.">
          <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
            <AiCard />
          </div>
        </Section>
      </div>
    </>
  );
}
