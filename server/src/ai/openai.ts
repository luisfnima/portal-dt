/**
 * AI DreamTeam · proveedores con API compatible con OpenAI (chat/completions con funciones):
 * ChatGPT, DeepSeek, Grok, Mistral, Kimi, OpenRouter y los que agregue el Administrador con su URL.
 */
import { EMPTY_ANSWER, TOO_MANY_STEPS, asPrompt, jsonSchema, runToolFor, type Answer, type Job } from "./privacy.js";
import { toolDeclarations } from "./tools.js";
import { deepseekCost, type Meter } from "./usage.js";

type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
type AssistantMessage = { role: "assistant"; content: string | null; tool_calls?: ToolCall[]; [extra: string]: unknown };
type Message = { role: "system" | "user"; content: string } | AssistantMessage | { role: "tool"; tool_call_id: string; content: string };
type Reply = {
  choices?: { finish_reason?: string; message?: AssistantMessage }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_cache_hit_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
};

/** Necesitan recibir de vuelta su razonamiento entre funciones (DeepSeek da error 400 si falta); otros rechazan campos que no conocen */
const ECHO_REASONING = new Set(["deepseek", "moonshot", "openrouter"]);

const tools = toolDeclarations.map((t) => ({
  type: "function",
  function: { name: t.name, description: t.description, parameters: jsonSchema("parameters" in t ? (t.parameters as Parameters<typeof jsonSchema>[0]) : undefined) },
}));

/** null si la respuesta no es JSON (p. ej. una página de error) */
function parseReply(text: string): (Reply & { error?: { message?: string } | string }) | null {
  try {
    return JSON.parse(text) as Reply;
  } catch {
    return null;
  }
}

async function call(job: Job, messages: Message[]) {
  const name = job.providerName;
  let res: Response;
  try {
    res = await fetch(`${job.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${job.apiKey}` },
      body: JSON.stringify({ model: job.model, messages, tools }),
      // Sin redirecciones: la clave y los datos solo van a la dirección configurada
      redirect: "error",
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    throw new Error((err as Error).name === "TimeoutError" ? `${name} tardó demasiado en responder. Prueba con una pregunta más acotada.` : `No se pudo conectar con ${name}.`);
  }
  const text = await res.text();
  const json = parseReply(text);
  if (res.ok && json) return json;
  if (res.ok) throw new Error(`${name} no respondió con el formato esperado. Revisa la URL del proveedor.`);
  const msg = (typeof json?.error === "string" ? json.error : json?.error?.message) ?? text.slice(0, 200);
  if (res.status === 401 || res.status === 403) throw new Error(`${name} rechazó la API key o no da acceso a ${job.model}.`);
  if (res.status === 402) throw new Error(`La cuenta de ${name} se quedó sin saldo.`);
  if (res.status === 429) throw new Error(`Se alcanzó el límite de uso o de saldo de ${name}. Espera un minuto y vuelve a intentar.`);
  throw new Error(`${name} respondió HTTP ${res.status}: ${msg}`);
}

export async function runOpenai(job: Job, meter: Meter): Promise<Answer> {
  const messages: Message[] = [
    { role: "system", content: job.system },
    { role: "user", content: asPrompt(job.history) },
  ];
  const used: Answer["tools"] = [];

  for (let round = 0; round < job.maxRounds; round++) {
    const at = new Date();
    const json = await call(job, messages);
    const u = json.usage ?? {};
    const tokens = { input: u.prompt_tokens ?? 0, output: u.completion_tokens ?? 0, cached: u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0 };
    meter.input += tokens.input;
    meter.output += tokens.output;
    // DeepSeek cobra cada ronda con la tarifa de su hora (pico o fuera de pico)
    if (job.providerId === "deepseek") meter.cost += deepseekCost(job.model, tokens, at);

    const message = json.choices?.[0]?.message;
    if (!message) throw new Error(`${job.providerName} no devolvió respuesta. Vuelve a intentar.`);
    const calls = message.tool_calls ?? [];
    if (!calls.length) return { text: message.content?.trim() || EMPTY_ANSWER, tools: used };
    messages.push(ECHO_REASONING.has(job.providerId) ? message : { role: "assistant", content: message.content ?? null, tool_calls: calls });

    for (const tc of calls) {
      let result: unknown;
      try {
        const args = JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>;
        used.push({ name: tc.function.name, args });
        result = await runToolFor(job.shareClientData, tc.function.name, args);
      } catch {
        result = { error: "Los argumentos no son un JSON válido" };
      }
      meter.tools++;
      messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result) });
    }
  }
  return { text: TOO_MANY_STEPS, tools: used };
}
