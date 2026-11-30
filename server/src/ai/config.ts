/**
 * AI DreamTeam · conexión con Gemini (Google) y DeepSeek. Las API keys se guardan cifradas en el ajuste
 * "ai.config" y nunca vuelven al navegador. Se cargan desde Gestión → Administrador.
 */
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { decryptPassword, encryptPassword } from "../lib/vault.js";

const CONFIG_KEY = "ai.config";
export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta";
export const DEEPSEEK_URL = "https://api.deepseek.com";
/** El proveedor se deduce del nombre del modelo */
export const isDeepseek = (model: string) => model.startsWith("deepseek");
/** Alias que Google mantiene apuntando al último modelo Flash estable: rápido y bueno con datos */
export const DEFAULT_MODEL = "gemini-flash-latest";

type Stored = { apiKeyEnc?: string | null; deepseekKeyEnc?: string | null; model?: string };

async function read(): Promise<Stored> {
  const row = await prisma.setting.findUnique({ where: { key: CONFIG_KEY } });
  if (!row) return {};
  try {
    return JSON.parse(row.value) as Stored;
  } catch {
    return {};
  }
}

export async function getAiConfig() {
  const s = await read();
  return { apiKey: decryptPassword(s.apiKeyEnc) ?? process.env.GEMINI_API_KEY ?? null, model: s.model || DEFAULT_MODEL };
}

export async function getDeepseekKey() {
  return decryptPassword((await read()).deepseekKeyEnc) ?? process.env.DEEPSEEK_API_KEY ?? null;
}

/** keySet = hay clave para el modelo elegido (con eso el chat puede responder) */
export async function publicAiConfig() {
  const [c, deepseek] = await Promise.all([getAiConfig(), getDeepseekKey()]);
  return { keySet: isDeepseek(c.model) ? !!deepseek : !!c.apiKey, geminiKeySet: !!c.apiKey, deepseekKeySet: !!deepseek, model: c.model };
}

export const aiConfigInput = z.object({
  /** Vacío = no cambiar · null = borrar */
  apiKey: z.string().trim().nullable().optional(),
  deepseekKey: z.string().trim().nullable().optional(),
  model: z
    .string()
    .trim()
    .regex(/^[a-z0-9.-]+$/, "Modelo inválido")
    .optional(),
});

export async function updateAiConfig(raw: unknown) {
  const input = aiConfigInput.parse(raw);
  const s = await read();
  const next: Stored = {
    ...s,
    apiKeyEnc: input.apiKey === null ? null : input.apiKey ? encryptPassword(input.apiKey.replace(/\s+/g, "")) : s.apiKeyEnc,
    deepseekKeyEnc: input.deepseekKey === null ? null : input.deepseekKey ? encryptPassword(input.deepseekKey.replace(/\s+/g, "")) : s.deepseekKeyEnc,
    model: input.model ?? s.model,
  };
  await prisma.setting.upsert({ where: { key: CONFIG_KEY }, create: { key: CONFIG_KEY, value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } });
  return publicAiConfig();
}

export type AiModel = { id: string; label: string };

/** Modelos de los proveedores que tienen clave. Si uno falla, se muestran los del otro. */
export async function listModels(): Promise<AiModel[]> {
  const [{ apiKey }, deepseek] = await Promise.all([getAiConfig(), getDeepseekKey()]);
  if (!apiKey && !deepseek) throw new Error("Falta la API key de Gemini o de DeepSeek");
  const results = await Promise.allSettled([...(apiKey ? [geminiModels(apiKey)] : []), ...(deepseek ? [deepseekModels(deepseek)] : [])]);
  const models = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const failed = results.find((r) => r.status === "rejected");
  if (!models.length && failed) throw failed.reason;
  return models;
}

async function deepseekModels(apiKey: string): Promise<AiModel[]> {
  const res = await fetch(`${DEEPSEEK_URL}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 401) throw new Error("DeepSeek rechazó la API key");
  if (!res.ok) throw new Error(`DeepSeek respondió HTTP ${res.status}`);
  const json = (await res.json()) as { data?: { id: string; name?: string }[] };
  return (json.data ?? []).map((m) => ({ id: m.id, label: m.name ?? m.id }));
}

/** Saldo real de la cuenta de DeepSeek en US$ (Gemini no ofrece esta consulta). null = sin clave o no disponible */
export async function deepseekBalance(): Promise<number | null> {
  const apiKey = await getDeepseekKey();
  if (!apiKey) return null;
  try {
    const res = await fetch(`${DEEPSEEK_URL}/user/balance`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const json = (await res.json()) as { balance_infos?: { currency: string; total_balance: string }[] };
    const usd = json.balance_infos?.find((b) => b.currency === "USD");
    return usd ? Number(usd.total_balance) : null;
  } catch {
    return null;
  }
}

async function geminiModels(apiKey: string): Promise<AiModel[]> {
  const res = await fetch(`${GEMINI_URL}/models?pageSize=200`, { headers: { "x-goog-api-key": apiKey }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error("Google rechazó la API key de Gemini");
  if (!res.ok) throw new Error(`Gemini respondió HTTP ${res.status}`);
  const json = (await res.json()) as { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] };
  return (json.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent") && /gemini/.test(m.name) && !/(tts|image|robotics|computer-use|transcribe|nano-banana|live)/.test(m.name))
    .map((m) => ({ id: m.name.replace(/^models\//, ""), label: m.displayName ?? m.name }));
}
