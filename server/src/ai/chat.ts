/**
 * AI DreamTeam · responde una pregunta con el proveedor elegido (Gemini aquí; los demás en openai.ts y
 * anthropic.ts) usando llamadas a funciones: el modelo pide datos al portal
 * (tools.ts), el portal los calcula y se los devuelve, y el modelo responde con el análisis.
 */
import { limaToday } from "../reports/time.js";
import { badRequest } from "../lib/http.js";
import { runAnthropic } from "./anthropic.js";
import { runOpenai } from "./openai.js";
import { EMPTY_ANSWER, PRIVACY_RULE, TOO_MANY_STEPS, runToolFor, visibleHistory, type Answer, type Job, type Turn } from "./privacy.js";
import { GEMINI_URL, activeModel, keyOf } from "./providers.js";
import { campaignList, toolDeclarations } from "./tools.js";
import { costOf, recordUsage, usageKey, type Meter } from "./usage.js";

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
- Si un dato no existe o una función devuelve error, dilo y propone cómo obtenerlo. No especules sobre datos que no consultaste.

GRÁFICOS:
El portal los dibuja. Inclúyelos cuando te los pidan o cuando se entienda mejor que en una tabla (como mucho 6 por respuesta). Nunca los dibujes con caracteres (█, ▓, |, *), HTML ni Mermaid. Cada gráfico es un bloque aparte, sin sangría, con JSON válido:
\`\`\`chart
{"type":"bar","title":"Cancelación por campaña","subtitle":"Octubre 2026 · % de las ventas","unit":"percent","labels":["Campaña A","Campaña B"],"series":[{"name":"Cancelación","values":[12.5,8]}]}
\`\`\`
- type: "bar" compara categorías (ordénalas de mayor a menor; varias series quedan agrupadas), "stacked" muestra partes que suman un total (nunca tasas ni promedios) y "line" la evolución en el tiempo, en orden de fecha. No hay gráficos circulares: usa "bar" o "stacked".
- unit: "number", "percent" (52.7 significa 52.7%, no 0.527), "soles" o "usd". Una sola unidad por gráfico: si comparas medidas distintas (ventas y tasa), haz un gráfico para cada una.
- values: solo números, sin símbolos, separadores de miles ni fórmulas; punto decimal; null si no hay dato (no pongas 0). Cada serie debe tener tantos valores como labels.
- Como mucho 6 series y 40 categorías; si hay más, muestra las principales y dilo en el subtitle. El subtitle indica el periodo y qué se mide; si el mes está incompleto, dilo.
- Usa las mismas cifras de las funciones o cálculos exactos con ellas. No repitas los mismos datos en una tabla: el gráfico ya tiene la opción "Ver datos".`;
}

async function callGemini(apiKey: string, model: string, system: string, contents: Content[]) {
  const res = await fetch(`${GEMINI_URL}/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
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
    if (res.status === 402) throw new Error("La cuenta de Gemini se quedó sin saldo. Recárgala en Google AI Studio → Billing.");
    if (res.status === 429) throw new Error("Se alcanzó el límite de uso de Gemini. Espera un minuto y vuelve a intentar.");
    if (res.status === 400 && /api key/i.test(msg)) throw new Error("Google rechazó la API key de Gemini: cárgala de nuevo en Administración → Inteligencia artificial.");
    if (res.status === 403) throw new Error("La API key de Gemini no tiene permiso para este modelo.");
    throw new Error(`Gemini respondió HTTP ${res.status}: ${msg}`);
  }
  return JSON.parse(text) as {
    candidates?: { content?: Content; finishReason?: string }[];
    modelVersion?: string;
    usageMetadata?: { promptTokenCount?: number; toolUsePromptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  };
}

export type ChatResult = Answer & {
  provider: string;
  model: string;
  /** Se respondió sin acceso a datos de clientes */
  safe: boolean;
  /** costUsd null = el modelo no tiene precio configurado */
  usage: { input: number; output: number; costUsd: number | null; ms: number };
};

/** Responde con registro de consumo: cada ronda suma tokens, también si la pregunta termina en error */
export async function chat(history: Turn[]): Promise<ChatResult> {
  const started = Date.now();
  // Se fija al empezar: si se cambia el modelo en el selector, esta pregunta termina con el que empezó
  const active = await activeModel();
  const apiKey = active && keyOf(active.provider);
  if (!active || !apiKey) throw badRequest("El modelo elegido no está disponible: elige otro arriba o revisa Administración → Inteligencia artificial.");
  const { provider, model } = active;
  const meter: Meter = { model, input: 0, output: 0, cost: 0, tools: 0 };
  const job: Job = {
    history: visibleHistory(history, provider.shareClientData),
    model,
    apiKey,
    baseUrl: provider.baseUrl,
    providerId: provider.id,
    providerName: provider.name,
    shareClientData: provider.shareClientData,
    system: systemPrompt() + (provider.shareClientData ? "" : PRIVACY_RULE),
    maxRounds: MAX_ROUNDS,
  };
  const save = async (error?: string) => {
    if (!meter.input && !meter.output) return 0;
    const cost = await costOf(provider.id, meter);
    await recordUsage({
      question: history.at(-1)?.text ?? "",
      model: usageKey(provider.id, meter.model),
      input: meter.input,
      output: meter.output,
      cost: cost ?? 0,
      ms: Date.now() - started,
      tools: meter.tools,
      ...(cost === null ? { unpriced: true } : {}),
      ...(error ? { error } : {}),
    });
    return cost;
  };
  let answer: Answer;
  try {
    answer = await (provider.kind === "gemini" ? runGemini(job, meter) : provider.kind === "anthropic" ? runAnthropic(job, meter) : runOpenai(job, meter));
  } catch (err) {
    const message = (err as Error).name === "TimeoutError" ? `${provider.name} tardó demasiado en responder. Prueba con una pregunta más acotada.` : (err as Error).message;
    await save(message);
    // Como error de la solicitud: así el chat muestra la causa y no "Error interno del servidor"
    throw badRequest(message);
  }
  const costUsd = await save();
  return { ...answer, provider: provider.id, model: meter.model, safe: !provider.shareClientData, usage: { input: meter.input, output: meter.output, costUsd, ms: Date.now() - started } };
}

async function runGemini(job: Job, meter: Meter): Promise<Answer> {
  const contents: Content[] = job.history.map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
  const used: Answer["tools"] = [];

  for (let round = 0; round < job.maxRounds; round++) {
    const json = await callGemini(job.apiKey, job.model, job.system, contents);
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
      return { text: text || EMPTY_ANSWER, tools: used };
    }
    const responses: Part[] = [];
    for (const p of calls) {
      const fc = p.functionCall!;
      used.push({ name: fc.name, args: fc.args ?? {} });
      meter.tools++;
      const result = await runToolFor(job.shareClientData, fc.name, fc.args ?? {});
      responses.push({ functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result } } });
    }
    contents.push({ role: "user", parts: responses });
  }
  return { text: TOO_MANY_STEPS, tools: used };
}
