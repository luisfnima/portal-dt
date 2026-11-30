/**
 * AI DreamTeam · conversación con Gemini (DeepSeek está en deepseek.ts) usando llamadas a funciones: el modelo pide datos al portal
 * (tools.ts), el portal los calcula y se los devuelve, y el modelo responde con el análisis.
 */
import { limaToday } from "../reports/time.js";
import { GEMINI_URL, getAiConfig, isDeepseek } from "./config.js";
import { runDeepseek } from "./deepseek.js";
import { campaignList, runTool, toolDeclarations } from "./tools.js";
import { costOf, recordUsage, type Meter } from "./usage.js";

/** model: qué modelo escribió esa respuesta (para no pasarle a DeepSeek respuestas de otro proveedor) */
export type ChatMessage = { role: "user" | "model"; text: string; model?: string };
type Part = { text?: string; thought?: boolean; functionCall?: { id?: string; name: string; args?: Record<string, unknown> }; functionResponse?: unknown; [k: string]: unknown };
type Content = { role: "user" | "model"; parts: Part[] };

/** Rondas máximas de pedidos de datos por pregunta */
const MAX_ROUNDS = 8;

function systemPrompt() {
  const today = limaToday();
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString("es-PE", { weekday: "long", timeZone: "UTC" });
  return `Eres AI DreamTeam, el analista de datos de DreamTeam Contact Center (venta telefónica de telefonía, renovaciones, migraciones y energía, con asesores en Perú que llaman a clientes en España).
Hoy es ${weekday} ${today} (hora de Lima). Respondes al Administrador del portal.

FUENTES (consúltalas con las funciones; nunca inventes cifras):
- CRM de ventas: cada ficha es una venta. Éxito según la campaña: Telefonía y Migraciones = INSTALADO; Renovaciones = ENTREGADO; Energía = ACTIVO; WIN Perú = FINALIZADA. Cancelada = CANCELADO o BAJA. Lo demás está abierto (en curso). En Renovaciones cada línea es una ficha.
- SICA (API de grabaciones): cada llamada con usuario, campaña, troncal (operador), duración, tipo de marcación (manual o predictivo) y tipificación.
- Dashboard de ventas: resumen del mes, día, calidad, personas y eficiencia (mismos cálculos que el portal).
- Reporte de consumo: costo telefónico en soles, cobrado por segundo con la tarifa de cada operador.
- Seguimiento BO: por venta, llamada de venta y grabación del contrato del asesor; después Backoffice debe hacer 2 fides y 2 contras válidas (30 s o más) cada día hasta el cierre. Cancelada a 3 días o menos de la venta = responsabilidad del asesor; después, del BO.
Campañas (clave y nombre): ${campaignList()}.

CÓMO TRABAJAR:
- Pide los datos que necesites con las funciones, todas las veces que haga falta, y cruza fuentes cuando la pregunta lo pida (p. ej. costo telefónico entre ventas con éxito = costo por venta).
- Si la pregunta no dice periodo, usa el mes en curso y dilo. El mes en curso está incompleto: las tasas de cancelación y éxito aún maduran; compáralo con el mismo corte del mes anterior, no con el mes completo.
- Responde en español, claro y ejecutivo: primero la conclusión en 1 o 2 frases, luego los datos que la sostienen (tabla en Markdown si hay varias filas) y al final 1 a 3 acciones concretas si aplican.
- Porcentajes con un decimal, soles con S/ y dos decimales, miles con separador. Nombra el periodo de cada cifra.
- Si un dato no existe o una función devuelve error, dilo y propone cómo obtenerlo. No especules sobre datos que no consultaste.`;
}

async function callGemini(apiKey: string, model: string, contents: Content[]) {
  const res = await fetch(`${GEMINI_URL}/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt() }] },
      contents,
      tools: [{ functionDeclarations: toolDeclarations }],
      generationConfig: { temperature: 0.3 },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try {
      msg = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? msg;
    } catch {
      /* texto plano */
    }
    if (res.status === 429) throw new Error("Se alcanzó el límite de uso de Gemini. Espera un minuto y vuelve a intentar.");
    if (res.status === 400 && /api key/i.test(msg)) throw new Error("Google rechazó la API key de Gemini: cárgala de nuevo en Gestión → Administrador.");
    if (res.status === 403) throw new Error("La API key de Gemini no tiene permiso para este modelo.");
    throw new Error(`Gemini respondió HTTP ${res.status}: ${msg}`);
  }
  return JSON.parse(text) as {
    candidates?: { content?: Content; finishReason?: string }[];
    modelVersion?: string;
    usageMetadata?: { promptTokenCount?: number; toolUsePromptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  };
}

export type ChatResult = { text: string; tools: { name: string; args: Record<string, unknown> }[]; model: string; usage: { input: number; output: number; costUsd: number; ms: number } };

/** Pregunta con registro de consumo: cada ronda con Gemini suma tokens, también si la pregunta termina en error */
export async function chat(history: ChatMessage[], only?: string): Promise<ChatResult> {
  const started = Date.now();
  const meter: Meter = { model: "", input: 0, output: 0, cached: 0, cost: 0, tools: 0 };
  // Se fija al empezar: si se cambia el modelo en el selector, esta pregunta termina con el que empezó
  const model = only ?? (await getAiConfig()).model;
  const save = async (error?: string) => {
    if (!meter.input && !meter.output) return { costUsd: 0 };
    const cost = isDeepseek(meter.model) ? meter.cost : await costOf(meter.model, meter);
    await recordUsage({ question: history.at(-1)?.text ?? "", model: meter.model, input: meter.input, output: meter.output, cost, ms: Date.now() - started, tools: meter.tools, ...(error ? { error } : {}) });
    return { costUsd: cost };
  };
  try {
    const r = isDeepseek(model) ? await runDeepseek(history, model, systemPrompt(), MAX_ROUNDS, meter) : await run(history, model, meter);
    const { costUsd } = await save();
    return { ...r, model: meter.model || r.model, usage: { input: meter.input, output: meter.output, costUsd, ms: Date.now() - started } };
  } catch (err) {
    await save((err as Error).message);
    throw err;
  }
}

async function run(history: ChatMessage[], model: string, meter: Meter) {
  const { apiKey } = await getAiConfig();
  if (!apiKey) throw new Error("Falta la API key de Gemini: cárgala en Gestión → Administrador → AI DreamTeam.");
  meter.model = model;
  const contents: Content[] = history.map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
  const used: { name: string; args: Record<string, unknown> }[] = [];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const json = await callGemini(apiKey, model, contents);
    const u = json.usageMetadata ?? {};
    meter.input += (u.promptTokenCount ?? 0) + (u.toolUsePromptTokenCount ?? 0);
    // El razonamiento interno se cobra como salida
    meter.output += (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
    if (json.modelVersion) meter.model = json.modelVersion;
    const cand = json.candidates?.[0];
    const content = cand?.content;
    if (!content?.parts?.length) {
      if (cand?.finishReason === "SAFETY") throw new Error("Gemini no respondió por sus filtros de seguridad. Reformula la pregunta.");
      throw new Error("Gemini no devolvió respuesta. Vuelve a intentar.");
    }
    // Se devuelve el turno del modelo tal cual (incluye las firmas de razonamiento que exigen los modelos nuevos)
    contents.push({ role: "model", parts: content.parts });
    const calls = content.parts.filter((p) => p.functionCall);
    if (!calls.length) {
      const text = content.parts
        .filter((p) => p.text && !p.thought)
        .map((p) => p.text)
        .join("")
        .trim();
      return { text: text || "No obtuve una respuesta. Intenta preguntar de otra forma.", tools: used, model };
    }
    const responses: Part[] = [];
    for (const p of calls) {
      const fc = p.functionCall!;
      used.push({ name: fc.name, args: fc.args ?? {} });
      meter.tools++;
      const result = await runTool(fc.name, fc.args ?? {});
      responses.push({ functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result } } });
    }
    contents.push({ role: "user", parts: responses });
  }
  return { text: "La consulta necesitó demasiados pasos. Prueba con una pregunta más acotada (un mes o una campaña).", tools: used, model };
}
