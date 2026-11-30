/**
 * AI DreamTeam · conversación con DeepSeek (API compatible con OpenAI), con las mismas funciones de datos que Gemini.
 *
 * Privacidad: a DeepSeek no se le envían nombres, documentos, teléfonos ni audios de clientes. Se quitan aquí,
 * en el servidor, de todo lo que devuelven las funciones (ver redact), y no se le pasan respuestas de otro proveedor.
 */
import { DEEPSEEK_URL, getDeepseekKey } from "./config.js";
import { runTool, toolDeclarations } from "./tools.js";
import { deepseekCost, type Meter } from "./usage.js";

type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
/** El turno del modelo se devuelve tal cual: con funciones, DeepSeek exige recibir de vuelta su reasoning_content */
type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; reasoning_content?: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

type Reply = {
  model?: string;
  choices?: { finish_reason?: string; message?: Extract<Message, { role: "assistant" }> }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_cache_hit_tokens?: number };
};

// ── Privacidad ──

/** Campos con datos del cliente en lo que devuelven las funciones (tools.ts, analytics.ts y bo.ts) */
const CLIENT_FIELDS = new Set(["cliente", "client", "cli", "documento", "clientDoc", "dni", "tels", "phones", "phone", "audio", "audioUrl"]);

export function redact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redact);
  if (!v || typeof v !== "object") return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (CLIENT_FIELDS.has(k)) continue;
    // En las llamadas, "n" es el número enmascarado (texto); en los días de seguimiento es un conteo y se conserva
    if (k === "n" && typeof x === "string") continue;
    out[k] = redact(x);
  }
  return out;
}

// ── Conversación ──

type Schema = { type: string; properties?: Record<string, Schema>; items?: Schema; [k: string]: unknown };
/** Gemini escribe los tipos en mayúsculas (OBJECT); el formato de OpenAI usa JSON Schema en minúsculas */
function jsonSchema(s: Schema): Schema {
  return {
    ...s,
    type: s.type.toLowerCase(),
    ...(s.properties ? { properties: Object.fromEntries(Object.entries(s.properties).map(([k, p]) => [k, jsonSchema(p)])) } : {}),
    ...(s.items ? { items: jsonSchema(s.items) } : {}),
  };
}
const tools = toolDeclarations.map((t) => ({
  type: "function",
  function: { name: t.name, description: t.description, parameters: "parameters" in t && t.parameters ? jsonSchema(t.parameters as Schema) : { type: "object", properties: {} } },
}));

async function call(apiKey: string, model: string, messages: Message[]) {
  const res = await fetch(`${DEEPSEEK_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages, tools }),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  if (res.ok) return JSON.parse(text) as Reply;
  let msg = text.slice(0, 300);
  try {
    msg = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? msg;
  } catch {
    /* texto plano */
  }
  if (res.status === 401) throw new Error("DeepSeek rechazó la API key: cárgala de nuevo en Gestión → Administrador.");
  if (res.status === 402) throw new Error("La cuenta de DeepSeek se quedó sin saldo.");
  if (res.status === 429) throw new Error("Se alcanzó el límite de uso de DeepSeek. Espera un minuto y vuelve a intentar.");
  throw new Error(`DeepSeek respondió HTTP ${res.status}: ${msg}`);
}

export type Turn = { role: "user" | "model"; text: string; model?: string };

/**
 * Conversación que se le puede mostrar a DeepSeek: lo que vino después de la última respuesta de otro proveedor
 * (esas respuestas pueden incluir datos de clientes). Los turnos previos van como texto dentro de la pregunta,
 * porque como turnos del modelo DeepSeek exigiría su razonamiento original, que no se guarda.
 */
export function deepseekPrompt(history: Turn[]) {
  let start = 0;
  history.forEach((m, i) => {
    if (m.role === "model" && !m.model?.startsWith("deepseek")) start = i + 1;
  });
  const own = history.slice(start);
  const question = own.at(-1)!.text;
  const before = own.slice(0, -1);
  if (!before.length) return question;
  return `Conversación previa:\n${before.map((m) => `${m.role === "user" ? "Usuario" : "Tú"}: ${m.text}`).join("\n\n")}\n\nPregunta actual:\n${question}`;
}

export async function runDeepseek(history: Turn[], model: string, system: string, maxRounds: number, meter: Meter) {
  const apiKey = await getDeepseekKey();
  if (!apiKey) throw new Error("Falta la API key de DeepSeek: cárgala en Gestión → Administrador → Inteligencia artificial.");
  meter.model = model;
  const messages: Message[] = [
    { role: "system", content: `${system}\n- Por privacidad no recibes nombres, documentos, teléfonos ni audios de clientes. Si te los piden, dilo e identifica la venta por el id de su ficha.` },
    { role: "user", content: deepseekPrompt(history) },
  ];
  const used: { name: string; args: Record<string, unknown> }[] = [];

  for (let round = 0; round < maxRounds; round++) {
    const at = new Date();
    const json = await call(apiKey, model, messages);
    const u = json.usage ?? {};
    const tokens = { input: u.prompt_tokens ?? 0, output: u.completion_tokens ?? 0, cached: u.prompt_cache_hit_tokens ?? 0 };
    meter.input += tokens.input;
    meter.output += tokens.output;
    meter.cached += tokens.cached;
    // Cada ronda se cobra con la tarifa de su hora (pico o fuera de pico)
    meter.cost += deepseekCost(model, tokens, at);

    const message = json.choices?.[0]?.message;
    if (!message) throw new Error("DeepSeek no devolvió respuesta. Vuelve a intentar.");
    messages.push(message);
    if (!message.tool_calls?.length) return { text: message.content?.trim() || "No obtuve una respuesta. Intenta preguntar de otra forma.", tools: used, model };

    for (const tc of message.tool_calls) {
      let result: unknown;
      try {
        const args = JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>;
        used.push({ name: tc.function.name, args });
        result = redact(await runTool(tc.function.name, args));
      } catch {
        result = { error: "Los argumentos no son un JSON válido" };
      }
      meter.tools++;
      messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result) });
    }
  }
  return { text: "La consulta necesitó demasiados pasos. Prueba con una pregunta más acotada (un mes o una campaña).", tools: used, model };
}
