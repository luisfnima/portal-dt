/**
 * AI DreamTeam · control de consumo de Gemini. La API key no permite consultar el saldo de la cuenta,
 * así que el portal suma los tokens que Gemini informa en cada respuesta (usageMetadata) y los multiplica
 * por el precio del modelo que respondió. Es una estimación: el saldo real está en Google AI Studio → Billing.
 * Se guarda en el ajuste "ai.usage" (totales por día y las últimas preguntas), sin tablas nuevas.
 */
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { limaToday } from "../reports/time.js";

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

type Day = { requests: number; input: number; output: number; cost: number };
const emptyDay = (): Day => ({ requests: 0, input: 0, output: 0, cost: 0 });
type Recent = { at: string; question: string; model: string; input: number; output: number; cost: number; ms: number; tools: number; error?: string };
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

export async function costOf(model: string, t: Tokens) {
  const s = await read();
  const p = priceFor(model, s.prices);
  return (t.input * p.input + t.output * p.output) / 1_000_000;
}

let queue = Promise.resolve();
/** Registra una pregunta. En cola para que dos respuestas seguidas no se pisen al guardar. */
export function recordUsage(r: Omit<Recent, "at" | "cost"> & { cost: number }) {
  queue = queue.then(async () => {
    const s = await read();
    const day = limaToday();
    const byModel = (s.days[day] ??= {});
    const d = (byModel[r.model] ??= emptyDay());
    d.requests++;
    d.input += r.input;
    d.output += r.output;
    d.cost += r.cost;
    s.recent = [{ ...r, question: r.question.slice(0, 160), at: new Date().toISOString() }, ...s.recent].slice(0, RECENT);
    await write(s);
  });
  return queue;
}

export async function usageSummary() {
  const s = await read();
  const today = limaToday();
  const flat = (byModel: Record<string, Day>) =>
    Object.values(byModel).reduce((a, d) => ({ requests: a.requests + d.requests, input: a.input + d.input, output: a.output + d.output, cost: a.cost + d.cost }), emptyDay());
  const days = Object.entries(s.days)
    .filter(([d]) => d >= s.since)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([day, byModel]) => [day, flat(byModel)] as const);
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
    days: days.map(([day, d]) => ({ day, ...d })),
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
    for (const r of s.recent) r.cost = calc(r.model, r);
    for (const byModel of Object.values(s.days)) for (const [model, d] of Object.entries(byModel)) d.cost = calc(model, d);
  }
  await write(s);
  return usageSummary();
}
