/**
 * AI DreamTeam · conexión con Gemini (Google). La API key se guarda cifrada en el ajuste "ai.config"
 * y nunca vuelve al navegador. Se carga desde Gestión → Administrador.
 */
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { decryptPassword, encryptPassword } from "../lib/vault.js";

const CONFIG_KEY = "ai.config";
export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta";
/** Alias que Google mantiene apuntando al último modelo Flash estable: rápido y bueno con datos */
export const DEFAULT_MODEL = "gemini-flash-latest";

type Stored = { apiKeyEnc?: string | null; model?: string };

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

export async function publicAiConfig() {
  const c = await getAiConfig();
  return { keySet: !!c.apiKey, model: c.model };
}

export const aiConfigInput = z.object({
  /** Vacío = no cambiar · null = borrar */
  apiKey: z.string().trim().nullable().optional(),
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
    model: input.model ?? s.model,
  };
  await prisma.setting.upsert({ where: { key: CONFIG_KEY }, create: { key: CONFIG_KEY, value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } });
  return publicAiConfig();
}

/** Modelos de texto disponibles para la clave (para elegir en el portal) */
export async function listModels() {
  const { apiKey } = await getAiConfig();
  if (!apiKey) throw new Error("Falta la API key de Gemini");
  const res = await fetch(`${GEMINI_URL}/models?pageSize=200`, { headers: { "x-goog-api-key": apiKey }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error("Google rechazó la API key de Gemini");
  if (!res.ok) throw new Error(`Gemini respondió HTTP ${res.status}`);
  const json = (await res.json()) as { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] };
  return (json.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent") && /gemini/.test(m.name) && !/(tts|image|robotics|computer-use|transcribe|nano-banana|live)/.test(m.name))
    .map((m) => ({ id: m.name.replace(/^models\//, ""), label: m.displayName ?? m.name }));
}
