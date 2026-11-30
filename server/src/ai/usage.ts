/**
 * AI DreamTeam · control de consumo. Cada proveedor se cuenta por separado: el saldo de US$ que se carga a mano
 * es solo el de Gemini, DeepSeek usa sus precios oficiales y su saldo real, y los demás el precio que el Administrador
 * puso a cada modelo (sin precio no se estima el gasto). En Gemini la API key no permite consultar el saldo de la cuenta,
 * así que el portal suma los tokens que Gemini informa en cada respuesta (usageMetadata) y los multiplica
 * por el precio del modelo que respondió. Es una estimación: el saldo real está en Google AI Studio → Billing.
 * Se guarda en el ajuste "ai.usage" (totales por día y las últimas preguntas), sin tablas nuevas.
 */
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { limaToday } from "../reports/time.js";
import { deepseekBalance, providerPricing } from "./providers.js";

const KEY = "ai.usage";
const RECENT = 100;

/** Precio en US$ por millón de tokens. Se busca por el prefijo más largo del modelo que respondió. */
export type Price = { model: string; input: number; output: number };

/** Precios de ai.google.dev/gemini-api/docs/pricing (nivel pago, texto). Editables desde el portal. */
export const DEFAULT_PRICES: Price[] = [
  // Precio introductorio hasta el 31/12/2026; desde 2027: 1.50 y 7.50
  { model: "gemini-3.8-flash", input: 0.75, output: 3.75 },
  { model: "gemini-3.7-flash", input: 0.75, output: 3.75 },
  { model: "gemini-3.6-flash", input: 0.75, output: 3.75 },
  { model: "gemini-3-flash", input: 0.5, output: 3 },
  { model: "gemini-2.5-flash-lite", input: 0.1, output: 0.4 },
  { model: "gemini-2.5-flash", input: 0.3, output: 2.5 },
  { model: "gemini-2.5-pro", input: 1.25, output: 10 },
  // Cualquier otro modelo (p. ej. Pro nuevos): conviene revisarlo en la página de precios
  { model: "*", input: 2, output: 12 },
];

// ── DeepSeek: precios oficiales (api-docs.deepseek.com/quick_start/pricing), US$ por millón fuera de hora pico ──

const DEEPSEEK_PRICES: Record<string, { hit: number; miss: number; output: number }> = {
  "deepseek-flash": { hit: 0.003, miss: 0.15, output: 0.6 },
  "deepseek-v4-pro": { hit: 0.022, miss: 0.66, output: 1.98 },
};
const deepseekRate = (model: string) => DEEPSEEK_PRICES[model.startsWith("deepseek-v4-pro") ? "deepseek-v4-pro" : "deepseek-flash"]!;

/**
 * Hora pico (se cobra el doble): 01:00–04:00 y 06:00–10:00 UTC de lunes a viernes, es decir 20:00–23:00 y
 * 01:00–05:00 en Lima. En feriados de China no hay hora pico; aquí no se descuentan, así que esos días
 * la estimación puede salir más alta que el cobro real.
 */
export function deepseekPeak(at: Date) {
  const wd = at.getUTCDay();
  const h = at.getUTCHours();
  return wd >= 1 && wd <= 5 && ((h >= 1 && h < 4) || (h >= 6 && h < 10));
}

/** Lo que ya estaba en la caché de DeepSeek (cached) cuesta una fracción de la entrada normal */
export function deepseekCost(model: string, t: { input: number; output: number; cached: number }, at: Date) {
  const p = deepseekRate(model);
  return ((t.cached * p.hit + (t.input - t.cached) * p.miss + t.output * p.output) / 1_000_000) * (deepseekPeak(at) ? 2 : 1);
}

// ── Claude: precios de referencia (US$ por millón) si el Administrador no puso otro ──

const ANTHROPIC_PRICES: Record<string, { input: number; output: number }> = {
  "claude-fable-5-2": { input: 8, output: 40 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  // Hasta 100 mil tokens por pedido; por encima cuesta 5 veces más
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

// ── Proveedor de cada registro ──

/** Gemini y DeepSeek se guardan con el nombre del modelo (como siempre); los demás como "proveedor/modelo" */
export const usageKey = (provider: string, model: string) => (provider === "gemini" || provider === "deepseek" ? model : `${provider}/${model}`);
export function providerOfKey(key: string) {
  if (key.startsWith("deepseek")) return "deepseek";
  return key.includes("/") && !key.startsWith("models/") ? key.slice(0, key.indexOf("/")) : "gemini";
}

/** Precio de un modelo para el selector y el cálculo. null = sin precio */
export async function priceOf(provider: string, model: string): Promise<{ input: number; output: number; estimated?: boolean } | null> {
  if (provider === "deepseek") return { input: deepseekRate(model).miss, output: deepseekRate(model).output };
  if (provider === "gemini") {
    const p = priceFor(model, (await read()).prices);
    return { input: p.input, output: p.output, estimated: p.model === "*" };
  }
  const own = (await providerPricing()).find((p) => p.id === provider)?.models.find((m) => m.id === model);
  if (own && own.input !== null && own.output !== null) return { input: own.input, output: own.output };
  return provider === "anthropic" ? (ANTHROPIC_PRICES[model] ?? null) : null;
}

/**
 * Contador de una pregunta: suma todas las rondas con el modelo. cost solo lo llena DeepSeek (tarifa por hora);
 * billedInput es la entrada equivalente a precio normal cuando hay caché (Claude).
 */
export type Meter = { model: string; input: number; output: number; cost: number; tools: number; billedInput?: number };

/** unpriced = preguntas de modelos sin precio (no suman al gasto) */
type Day = { requests: number; input: number; output: number; cost: number; unpriced?: number };
const emptyDay = (): Day => ({ requests: 0, input: 0, output: 0, cost: 0 });
type Recent = { at: string; question: string; model: string; input: number; output: number; cost: number; ms: number; tools: number; error?: string; unpriced?: boolean };
/** days[día][modelo]: por modelo para poder recalcular el costo exacto si cambian los precios */
type Stored = { budgetUsd: number; since: string; prices: Price[]; days: Record<string, Record<string, Day>>; recent: Recent[] };

const fresh = (): Stored => ({ budgetUsd: 10, since: limaToday(), prices: DEFAULT_PRICES, days: {}, recent: [] });

async function read(): Promise<Stored> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  if (!row) return fresh();
  try {
    return { ...fresh(), ...(JSON.parse(row.value) as Partial<Stored>) };
  } catch {
    return fresh();
  }
}
const write = (s: Stored) => prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: JSON.stringify(s) }, update: { value: JSON.stringify(s) } });

export function priceFor(model: string, prices: Price[]) {
  const m = model.replace(/^models\//, "");
  const match = prices.filter((p) => p.model !== "*" && m.startsWith(p.model)).sort((a, b) => b.model.length - a.model.length)[0];
  return match ?? prices.find((p) => p.model === "*") ?? { model: "*", input: 0, output: 0 };
}

/** Tokens de entrada (pregunta + datos consultados) y de salida (respuesta + razonamiento, que se cobra como salida) */
export type Tokens = { input: number; output: number };

/** Costo de una pregunta en US$. null = el modelo no tiene precio */
export async function costOf(provider: string, meter: Meter): Promise<number | null> {
  if (provider === "deepseek") return meter.cost;
  const p = await priceOf(provider, meter.model);
  return p ? ((meter.billedInput ?? meter.input) * p.input + meter.output * p.output) / 1_000_000 : null;
}

let queue = Promise.resolve();
/** Registra una pregunta. En cola para que dos respuestas seguidas no se pisen al guardar. */
export function recordUsage(r: Omit<Recent, "at" | "cost"> & { cost: number }) {
  // Si un guardado falla, los siguientes continúan
  queue = queue.catch(() => undefined).then(async () => {
    const s = await read();
    const day = limaToday();
    const byModel = (s.days[day] ??= {});
    const d = (byModel[r.model] ??= emptyDay());
    d.requests++;
    d.input += r.input;
    d.output += r.output;
    d.cost += r.cost;
    if (r.unpriced) d.unpriced = (d.unpriced ?? 0) + 1;
    s.recent = [{ ...r, question: r.question.slice(0, 160), at: new Date().toISOString() }, ...s.recent].slice(0, RECENT);
    await write(s);
  });
  return queue;
}

export async function usageSummary() {
  const s = await read();
  const today = limaToday();
  // Los totales y el saldo son de Gemini: cada uno de los demás es otra cuenta y va aparte
  const flat = (byModel: Record<string, Day>) =>
    Object.entries(byModel).filter(([m]) => providerOfKey(m) === "gemini").map(([, d]) => d).reduce((a, d) => ({ requests: a.requests + d.requests, input: a.input + d.input, output: a.output + d.output, cost: a.cost + d.cost }), emptyDay());
  const days = Object.entries(s.days)
    .filter(([d]) => d >= s.since)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([day, byModel]) => [day, flat(byModel)] as const);
  const byProvider = new Map<string, { requests: number; cost: number; unpriced: number }>();
  for (const [day, byModel] of Object.entries(s.days)) {
    if (day < s.since) continue;
    for (const [model, d] of Object.entries(byModel)) {
      const id = providerOfKey(model);
      const t = byProvider.get(id) ?? { requests: 0, cost: 0, unpriced: 0 };
      byProvider.set(id, { requests: t.requests + d.requests, cost: t.cost + d.cost, unpriced: t.unpriced + (d.unpriced ?? 0) });
    }
  }
  const ds = byProvider.get("deepseek") ?? { requests: 0, cost: 0 };
  const [balanceUsd, known] = await Promise.all([deepseekBalance(), providerPricing()]);
  const sum = days.reduce((a, [, d]) => ({ requests: a.requests + d.requests, input: a.input + d.input, output: a.output + d.output, cost: a.cost + d.cost }), { requests: 0, input: 0, output: 0, cost: 0 });
  const avg = sum.requests ? sum.cost / sum.requests : 0;
  const remaining = Math.max(s.budgetUsd - sum.cost, 0);
  return {
    budgetUsd: s.budgetUsd,
    since: s.since,
    spentUsd: sum.cost,
    remainingUsd: remaining,
    requests: sum.requests,
    tokens: { input: sum.input, output: sum.output },
    avgCostUsd: avg,
    /** Preguntas que alcanzan con el saldo restante al costo promedio */
    questionsLeft: avg ? Math.floor(remaining / avg) : null,
    today: flat(s.days[today] ?? {}),
    days: days.filter(([, d]) => d.requests).map(([day, d]) => ({ day, ...d })),
    others: [...byProvider.entries()]
      .filter(([id]) => id !== "gemini" && id !== "deepseek")
      .map(([id, t]) => ({ id, name: known.find((p) => p.id === id)?.name ?? id, requests: t.requests, spentUsd: t.cost, unpriced: t.unpriced })),
    deepseek: { balanceUsd, spentUsd: ds.cost, requests: ds.requests, avgCostUsd: ds.requests ? ds.cost / ds.requests : 0, peak: deepseekPeak(new Date()) },
    recent: s.recent.filter((r) => r.at.slice(0, 10) >= s.since),
    prices: s.prices,
  };
}

const num = z.number().min(0).max(1000);
export const usageInput = z.object({
  budgetUsd: num.optional(),
  /** Nueva recarga: el contador empieza de nuevo hoy */
  reset: z.boolean().optional(),
  prices: z
    .array(z.object({ model: z.string().trim().min(1).max(80), input: num, output: num }))
    .max(50)
    .optional(),
});

export async function updateUsage(raw: unknown) {
  const input = usageInput.parse(raw);
  const s = await read();
  if (input.budgetUsd !== undefined) s.budgetUsd = input.budgetUsd;
  if (input.prices) s.prices = input.prices;
  if (input.reset) s.since = limaToday();
  // Al cambiar precios, se recalcula el costo guardado de las preguntas recientes y de los días
  if (input.prices) {
    const calc = (model: string, d: { input: number; output: number }) => {
      const p = priceFor(model, s.prices);
      return (d.input * p.input + d.output * p.output) / 1_000_000;
    };
    // Solo Gemini: esta tabla es la suya. El costo de los demás quedó calculado al responder
    for (const r of s.recent) if (providerOfKey(r.model) === "gemini") r.cost = calc(r.model, r);
    for (const byModel of Object.values(s.days)) for (const [model, d] of Object.entries(byModel)) if (providerOfKey(model) === "gemini") d.cost = calc(model, d);
  }
  await write(s);
  return usageSummary();
}
