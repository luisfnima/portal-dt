import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowUp, Check, Copy, Database, MessageSquarePlus, RotateCcw, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/misc";
import { chartsAsTables } from "./chart";
import { Markdown } from "./markdown";
import { USAGE_KEY, UsageStrip, usd } from "./usage";
import { ModelPicker, type AiStatus } from "./model-picker";

type Tool = { name: string; args: Record<string, unknown> };
type Cost = { input: number; output: number; costUsd: number | null; ms: number };
type Msg = { role: "user" | "model"; text: string; tools?: Tool[]; error?: boolean; at: string; usage?: Cost; model?: string; safe?: boolean };
type Reply = { text: string; tools: Tool[]; model: string; safe: boolean; usage: Cost };

const STORAGE = "ai-dreamteam.chat";

/** Qué fuente consultó la IA, en palabras del negocio */
const TOOL_LABEL: Record<string, string> = {
  catalogo: "Catálogo de campañas y BO",
  resumen_mes_ventas: "Dashboard · resumen del mes",
  ventas_del_dia: "Dashboard · ventas del día",
  calidad_de_venta: "Dashboard · calidad de venta",
  personas_mes: "Dashboard · personas",
  eficiencia_mes: "Dashboard · eficiencia",
  consultar_fichas: "Fichas del CRM",
  llamadas_sica: "Llamadas de SICA",
  consumo_telefonico: "Reporte de consumo",
  seguimiento_bo: "Seguimiento BO",
  detalle_venta_bo: "Seguimiento BO · detalle de venta",
};
const toolText = (t: Tool) => {
  const a = t.args;
  const when = [a.mes, a.dia, a.desde && a.hasta ? `${a.desde} → ${a.hasta}` : null].filter(Boolean).join(" · ");
  const extra = [a.campania, a.asesor, a.agrupar_por && `por ${Array.isArray(a.agrupar_por) ? a.agrupar_por.join(", ") : a.agrupar_por}`].filter(Boolean).join(" · ");
  return [TOOL_LABEL[t.name] ?? t.name, when, extra].filter(Boolean).join(" · ");
};

const SUGGESTIONS: { group: string; items: string[] }[] = [
  {
    group: "Ventas",
    items: ["¿Cómo va el mes frente al mismo corte del mes pasado y cuál es la proyección de cierre?", "¿Quiénes son los 5 asesores con más ventas con éxito este mes y cuántas horas hablaron en SICA?"],
  },
  {
    group: "Calidad",
    items: ["¿Qué campaña cancela más y por qué motivos?", "¿Qué asesores tienen más cancelaciones a 3 días o menos este mes?"],
  },
  {
    group: "Backoffice",
    items: ["¿Qué BO hizo más fides y contras válidas este mes y quién está más atrasado?", "¿Cuántas ventas abiertas no recibieron ningún toque válido hoy, por campaña?"],
  },
  {
    group: "Costos",
    items: ["¿Cuánto nos cuesta en teléfono cada venta con éxito por campaña?", "¿Qué troncal gasta más en llamadas de menos de 1 minuto?"],
  },
];

function load(): Msg[] {
  try {
    const raw = localStorage.getItem(STORAGE);
    return raw ? (JSON.parse(raw) as Msg[]) : [];
  } catch {
    return [];
  }
}
function save(m: Msg[]) {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(m.slice(-40)));
  } catch {
    /* sin almacenamiento: la conversación vive solo en esta pestaña */
  }
}

export function AiScreen() {
  const { data: status } = useQuery({ queryKey: ["ai", "estado"], queryFn: () => api.get<AiStatus>("/ai/estado") });
  const [messages, setMessages] = React.useState<Msg[]>(load);
  const [input, setInput] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const qc = useQueryClient();
  const endRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    save(messages);
  }, [messages]);
  // Con llaves: en Chrome reciente scrollIntoView devuelve una promesa y React la tomaría como limpieza
  React.useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, busy]);

  const ask = async (text: string, base = messages) => {
    const q = text.trim();
    if (!q || busy) return;
    const next: Msg[] = [...base, { role: "user", text: q, at: new Date().toISOString() }];
    setMessages(next);
    setInput("");
    setBusy(true);
    try {
      // Al modelo solo van las preguntas y respuestas válidas (no los errores)
      const history = next.filter((m) => !m.error).map((m) => ({ role: m.role, text: m.text, ...(m.safe ? { safe: true } : {}) }));
      const r = await api.post<Reply>("/ai/chat", { messages: history.slice(-20) });
      setMessages([...next, { role: "model", text: r.text, tools: r.tools, usage: r.usage, model: r.model, safe: r.safe, at: new Date().toISOString() }]);
    } catch (err) {
      setMessages([...next, { role: "model", text: (err as Error).message, error: true, at: new Date().toISOString() }]);
    } finally {
      // El consumo se registra también si la pregunta falló a mitad de camino
      void qc.invalidateQueries({ queryKey: USAGE_KEY });
      setBusy(false);
      inputRef.current?.focus();
    }
  };
  const retry = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    const idx = messages.lastIndexOf(lastUser);
    void ask(lastUser.text, messages.slice(0, idx));
  };

  return (
    <div className="grid h-[calc(100dvh-7rem)] min-h-[520px] w-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 xl:flex-nowrap">
        <div className="grid min-w-0 gap-0.5">
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <span className="grid size-8 place-items-center rounded-lg bg-brand text-brand-foreground">
              <Sparkles className="size-4" />
            </span>
            AI DreamTeam
          </h1>
          <p className="truncate text-13 text-muted-foreground">Pregúntale a tus datos: cruza las ventas del CRM, las llamadas de SICA, el dashboard, el consumo telefónico y el seguimiento BO.</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 xl:shrink-0 xl:flex-nowrap">
          <UsageStrip provider={status?.provider} providerName={status?.providerName} />
          {status && <ModelPicker status={status} />}
          {messages.length > 0 && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setMessages([])}>
              <MessageSquarePlus /> Nueva conversación
            </Button>
          )}
        </div>
      </div>

      <Card className="min-h-0 overflow-y-auto p-4 sm:p-6">
        {status && !status.ready ? (
          <div className="grid h-full place-items-center text-center">
            <div className="grid max-w-md gap-2">
              <p className="font-semibold">{status.available ? "Elige un modelo" : "Falta configurar una IA"}</p>
              <p className="text-13 text-muted-foreground">
                {status.available ? "El modelo que estaba en uso ya no está disponible. Elige otro arriba o revisa" : "Agrega la API de una IA en"}{" "}
                <Link to="/admin/ia" className="font-medium text-brand underline-offset-2 hover:underline">
                  Administración → Inteligencia artificial
                </Link>
                .
              </p>
            </div>
          </div>
        ) : !messages.length ? (
          <Welcome onPick={(q) => void ask(q)} />
        ) : (
          <div className="grid gap-6">
            {messages.map((m, i) => (
              <Bubble key={i} m={m} onRetry={m.error && i === messages.length - 1 ? retry : undefined} />
            ))}
            {busy && <Thinking />}
            <div ref={endRef} />
          </div>
        )}
      </Card>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(input);
        }}
      >
        {/* El botón se ubica respecto del cuadro de texto, no del formulario (que incluye la nota de abajo) */}
        <div className="relative">
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void ask(input);
            }
          }}
          rows={2}
          maxLength={4000}
          disabled={!!status && !status.ready}
          placeholder="Escribe tu pregunta… (Enter para enviar, Shift+Enter para nueva línea)"
          aria-label="Pregunta para AI DreamTeam"
          className="block w-full resize-none rounded-xl border bg-card px-4 py-3 pr-14 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        />
        <Button type="submit" size="icon" disabled={!input.trim() || busy} aria-label="Enviar" className="absolute right-2.5 bottom-2.5 rounded-lg">
          <ArrowUp />
        </Button>
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">Las cifras salen de las funciones del portal; el análisis lo redacta la IA y puede equivocarse al interpretar o calcular. Verifica en el reporte antes de decidir.{status?.ready && (status.shareClientData ? ` ${status.providerName} puede recibir datos de clientes.` : ` El portal no le envía datos de clientes a ${status.providerName}: no los escribas en la pregunta.`)}</p>
      </form>
    </div>
  );
}

function Welcome({ onPick }: { onPick: (q: string) => void }) {
  return (
    <div className="grid content-center gap-6 py-4">
      <div className="grid justify-items-center gap-2 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-brand/10 text-brand">
          <Sparkles className="size-6" />
        </span>
        <p className="text-lg font-semibold tracking-tight">¿Qué quieres saber del negocio?</p>
        <p className="max-w-lg text-13 text-muted-foreground">
          La IA consulta los mismos datos que ves en el portal y los cruza por ti. Empieza con una de estas preguntas o escribe la tuya.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {SUGGESTIONS.map((g) => (
          <div key={g.group} className="grid content-start gap-2">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{g.group}</p>
            {g.items.map((q) => (
              <button key={q} type="button" onClick={() => onPick(q)} className="rounded-xl border bg-background px-3.5 py-2.5 text-left text-13 transition-colors hover:border-brand/50 hover:bg-brand/5">
                {q}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function Bubble({ m, onRetry }: { m: Msg; onRetry?: () => void }) {
  const [copied, setCopied] = React.useState(false);
  if (m.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-foreground px-4 py-2.5 text-sm whitespace-pre-wrap text-background">{m.text}</p>
      </div>
    );
  }
  return (
    <div className="flex gap-3">
      <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg", m.error ? "bg-destructive/10 text-destructive" : "bg-brand text-brand-foreground")}>
        <Sparkles className="size-3.5" />
      </span>
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-2.5">
        {m.tools && m.tools.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {m.tools.map((t, i) => (
              <span key={i} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground">
                <Database className="size-3" /> {toolText(t)}
              </span>
            ))}
          </div>
        )}
        {m.error ? <p className="text-sm text-destructive">{m.text}</p> : <Markdown text={m.text} />}
        <div className="flex flex-wrap items-center gap-1">
          {m.usage && (
            <span className="mr-1 text-[11px] text-muted-foreground tabular-nums" title={m.model}>
              {(m.usage.input + m.usage.output).toLocaleString("es-PE")} tokens · {m.usage.costUsd == null ? "sin precio" : usd(m.usage.costUsd)} · {Math.round(m.usage.ms / 1000)} s
            </span>
          )}
          {!m.error && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-muted-foreground"
              onClick={() => {
                void navigator.clipboard.writeText(chartsAsTables(m.text)).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? <Check /> : <Copy />} {copied ? "Copiado" : "Copiar"}
            </Button>
          )}
          {onRetry && (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onRetry}>
              <RotateCcw /> Reintentar
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function Thinking() {
  const steps = ["Leyendo la pregunta…", "Consultando los datos del portal…", "Cruzando fuentes…", "Redactando el análisis…"];
  const [i, setI] = React.useState(0);
  React.useEffect(() => {
    const t = setInterval(() => setI((x) => Math.min(x + 1, steps.length - 1)), 3500);
    return () => clearInterval(t);
  }, [steps.length]);
  return (
    <div className="flex items-center gap-3">
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-brand text-brand-foreground">
        <Sparkles className="size-3.5 animate-pulse" />
      </span>
      <span className="text-13 text-muted-foreground" aria-live="polite">
        {steps[i]}
      </span>
    </div>
  );
}
