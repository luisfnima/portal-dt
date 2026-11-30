/** AI DreamTeam · Claude, con el SDK oficial de Anthropic y las mismas funciones de datos que los demás proveedores */
import Anthropic from "@anthropic-ai/sdk";
import { EMPTY_ANSWER, TOO_MANY_STEPS, asPrompt, jsonSchema, runToolFor, type Answer, type Job } from "./privacy.js";
import { toolDeclarations } from "./tools.js";
import type { Meter } from "./usage.js";

const tools: Anthropic.Beta.BetaTool[] = toolDeclarations.map((t) => ({
  name: t.name,
  description: t.description,
  input_schema: jsonSchema("parameters" in t ? (t.parameters as Parameters<typeof jsonSchema>[0]) : undefined) as Anthropic.Beta.BetaTool.InputSchema,
}));

/** Si un filtro de seguridad rechaza la pregunta, Anthropic la reintenta con otro modelo de Claude en la misma llamada */
const WITH_FALLBACK = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);

function friendly(err: unknown, job: Job) {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return new Error(`${job.providerName} rechazó la API key o no da acceso a ${job.model}.`);
  if (err instanceof Anthropic.NotFoundError) return new Error(`${job.providerName} no tiene el modelo ${job.model}.`);
  if (err instanceof Anthropic.RateLimitError) return new Error(`Se alcanzó el límite de uso de ${job.providerName}. Espera un minuto y vuelve a intentar.`);
  if (err instanceof Anthropic.APIConnectionError) return new Error(`No se pudo conectar con ${job.providerName} o tardó demasiado.`);
  if (err instanceof Anthropic.APIError) return new Error(`${job.providerName} respondió HTTP ${err.status}: ${err.message.slice(0, 200)}`);
  return err as Error;
}

export async function runAnthropic(job: Job, meter: Meter): Promise<Answer> {
  // Dirección fija: la clave guardada en el portal no se desvía por variables de entorno
  const client = new Anthropic({ apiKey: job.apiKey, baseURL: job.baseUrl, timeout: 120_000, maxRetries: 1 });
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: asPrompt(job.history) }];
  const used: Answer["tools"] = [];

  for (let round = 0; round < job.maxRounds; round++) {
    let res: Anthropic.Beta.BetaMessage;
    try {
      res = await client.beta.messages.create({
        model: job.model,
        max_tokens: 16_000,
        system: job.system,
        tools,
        messages,
        // Las rondas repiten instrucciones, funciones y datos: la caché abarata esa parte
        cache_control: { type: "ephemeral" },
        ...(WITH_FALLBACK.has(job.model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      });
    } catch (err) {
      throw friendly(err, job);
    }
    const written = res.usage.cache_creation_input_tokens ?? 0;
    const cached = res.usage.cache_read_input_tokens ?? 0;
    meter.input += res.usage.input_tokens + written + cached;
    meter.output += res.usage.output_tokens;
    // Equivalente a precio normal de entrada: escribir en la caché cuesta 1.25 y leerla como mucho 0.1
    meter.billedInput = (meter.billedInput ?? 0) + res.usage.input_tokens + written * 1.25 + cached * 0.1;

    // Antes de leer el contenido: un rechazo puede dejar una función a medias
    if (res.stop_reason === "refusal") throw new Error("Claude no respondió por sus filtros de seguridad. Reformula la pregunta.");
    const text = res.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    if (res.stop_reason === "max_tokens" || res.stop_reason === "model_context_window_exceeded") {
      if (!text) throw new Error("La respuesta de Claude quedó incompleta por su tamaño. Prueba con una pregunta más acotada.");
      return { text: `${text}\n\n*(Respuesta incompleta por su tamaño: prueba con una pregunta más acotada.)*`, tools: used };
    }
    // El turno se devuelve tal cual, con sus bloques de razonamiento
    messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
    if (res.stop_reason === "pause_turn") continue;
    const calls = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (!calls.length) return { text: text || EMPTY_ANSWER, tools: used };

    // Todos los resultados van en un solo mensaje
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const tc of calls) {
      const args = (tc.input ?? {}) as Record<string, unknown>;
      used.push({ name: tc.name, args });
      meter.tools++;
      const result = await runToolFor(job.shareClientData, tc.name, args);
      const failed = !!result && typeof result === "object" && "error" in result;
      results.push({ type: "tool_result", tool_use_id: tc.id, content: JSON.stringify(result), ...(failed ? { is_error: true } : {}) });
    }
    messages.push({ role: "user", content: results });
  }
  return { text: TOO_MANY_STEPS, tools: used };
}
