/**
 * AI DreamTeam · proveedores de IA que configura el Administrador (Administración → Inteligencia artificial).
 *
 * Cada proveedor tiene su API key (cifrada, nunca vuelve al navegador), si está activo, qué modelos se pueden
 * elegir en el chat y si puede recibir datos de clientes (apagado por defecto). Todo vive en el ajuste "ai.config".
 */
import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { badRequest, notFound } from "../lib/http.js";
import { decryptPassword, encryptPassword } from "../lib/vault.js";

const CONFIG_KEY = "ai.config";
export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta";
export const ANTHROPIC_URL = "https://api.anthropic.com";

/** Cómo se habla con el proveedor. "openai" = chat/completions, que comparten la mayoría */
export type Kind = "gemini" | "anthropic" | "openai";
type Preset = { id: string; name: string; kind: Kind; baseUrl: string; keyUrl: string };

export const PRESETS: Preset[] = [
  { id: "gemini", name: "Gemini (Google)", kind: "gemini", baseUrl: GEMINI_URL, keyUrl: "aistudio.google.com" },
  { id: "openai", name: "ChatGPT (OpenAI)", kind: "openai", baseUrl: "https://api.openai.com/v1", keyUrl: "platform.openai.com" },
  { id: "anthropic", name: "Claude (Anthropic)", kind: "anthropic", baseUrl: ANTHROPIC_URL, keyUrl: "platform.claude.com" },
  { id: "deepseek", name: "DeepSeek", kind: "openai", baseUrl: "https://api.deepseek.com", keyUrl: "platform.deepseek.com" },
  { id: "xai", name: "Grok (xAI)", kind: "openai", baseUrl: "https://api.x.ai/v1", keyUrl: "console.x.ai" },
  { id: "mistral", name: "Mistral", kind: "openai", baseUrl: "https://api.mistral.ai/v1", keyUrl: "console.mistral.ai" },
  { id: "moonshot", name: "Kimi (Moonshot)", kind: "openai", baseUrl: "https://api.moonshot.ai/v1", keyUrl: "platform.moonshot.ai" },
  { id: "openrouter", name: "OpenRouter (muchas IA con una clave)", kind: "openai", baseUrl: "https://openrouter.ai/api/v1", keyUrl: "openrouter.ai" },
];

/** Modelo que se puede elegir en el chat. Precio en US$ por millón de tokens (null = sin precio: no se estima el gasto) */
export type PickedModel = { id: string; input: number | null; output: number | null };
export type Provider = {
  id: string;
  name: string;
  kind: Kind;
  baseUrl: string;
  keyEnc: string | null;
  enabled: boolean;
  /** Puede recibir nombres, documentos, teléfonos (enmascarados) y enlaces de audio de clientes */
  shareClientData: boolean;
  /** Vacío = todos los que ofrezca el proveedor */
  models: PickedModel[];
};
type Config = { providers: Provider[]; provider: string; model: string };
/** Formato anterior del ajuste: solo Gemini y DeepSeek */
type Legacy = { apiKeyEnc?: string | null; deepseekKeyEnc?: string | null; model?: string };

const DEFAULT_MODEL = "gemini-flash-latest";
const presetOf = (id: string) => PRESETS.find((p) => p.id === id);

function fromPreset(id: string, keyEnc: string | null): Provider {
  const p = presetOf(id)!;
  return { id, name: p.name, kind: p.kind, baseUrl: p.baseUrl, keyEnc, enabled: true, shareClientData: false, models: [] };
}

async function read(): Promise<Config> {
  const row = await prisma.setting.findUnique({ where: { key: CONFIG_KEY } });
  let raw: Partial<Config> & Legacy = {};
  try {
    raw = row ? (JSON.parse(row.value) as Partial<Config> & Legacy) : {};
  } catch {
    /* ajuste dañado: se empieza sin proveedores */
  }
  if (raw.providers) {
    // La dirección de los proveedores conocidos sale siempre del catálogo
    const providers = raw.providers.map((p) => ({ ...p, baseUrl: presetOf(p.id)?.baseUrl ?? p.baseUrl, kind: presetOf(p.id)?.kind ?? p.kind }));
    return { providers, provider: raw.provider ?? "", model: raw.model ?? "" };
  }
  const providers: Provider[] = [];
  // Gemini conserva lo que ya hacía (recibía el detalle de las fichas); se apaga desde la pantalla
  if (raw.apiKeyEnc || process.env.GEMINI_API_KEY) providers.push({ ...fromPreset("gemini", raw.apiKeyEnc ?? null), shareClientData: true });
  if (raw.deepseekKeyEnc || process.env.DEEPSEEK_API_KEY) providers.push(fromPreset("deepseek", raw.deepseekKeyEnc ?? null));
  const model = raw.model || DEFAULT_MODEL;
  return { providers, provider: model.startsWith("deepseek") ? "deepseek" : "gemini", model };
}

const write = (c: Config) => prisma.setting.upsert({ where: { key: CONFIG_KEY }, create: { key: CONFIG_KEY, value: JSON.stringify(c) }, update: { value: JSON.stringify(c) } });

export function keyOf(p: Provider): string | null {
  const env = p.id === "gemini" ? process.env.GEMINI_API_KEY : p.id === "deepseek" ? process.env.DEEPSEEK_API_KEY : undefined;
  return decryptPassword(p.keyEnc) ?? env ?? null;
}

const publicProvider = (p: Provider) => ({
  id: p.id,
  name: p.name,
  kind: p.kind,
  baseUrl: p.baseUrl,
  custom: !presetOf(p.id),
  keySet: !!keyOf(p),
  enabled: p.enabled,
  shareClientData: p.shareClientData,
  models: p.models,
});

// ── Administración ──

/** Lo que ve el Administrador: proveedores agregados (sin claves) y el catálogo para agregar más */
export async function adminView() {
  const c = await read();
  return {
    providers: c.providers.map(publicProvider),
    presets: PRESETS.map(({ id, name, keyUrl }) => ({ id, name, keyUrl })),
    active: { provider: c.provider, model: c.model },
  };
}

const PRIVATE_HOST = /(^|\.)(localhost|local|internal|lan|home|corp)$/i;
/** La clave y los datos del portal se envían a esta dirección: solo https y nunca a la red interna */
const baseUrlInput = z
  .string()
  .trim()
  .max(300)
  .transform((v, ctx) => {
    const fail = (message: string) => {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    };
    let url: URL;
    try {
      url = new URL(v);
    } catch {
      return fail("La URL no es válida");
    }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:") return fail("La URL debe empezar con https://");
    if (url.username || url.password || url.search || url.hash) return fail("La URL no debe llevar usuario, parámetros ni #");
    if (isIP(host) || !host.includes(".") || PRIVATE_HOST.test(host)) return fail("Usa el dominio público del proveedor (no una IP ni un nombre de la red interna)");
    // Se acepta pegada con la ruta completa del chat
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  });

const keyInput = z
  .string()
  .trim()
  .min(8, "La API key es muy corta")
  .max(500)
  .transform((k) => k.replace(/\s+/g, ""))
  .refine((k) => /^[\x21-\x7e]+$/.test(k), "La API key tiene caracteres no válidos");
const modelId = z.string().trim().min(1).max(160).regex(/^[\w.:/@+~-]+$/, "Nombre de modelo inválido");
const price = z.number().min(0, "El precio no puede ser negativo").max(10_000).nullable();

const createInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("preset"), preset: z.string(), key: keyInput }),
  z.object({ type: z.literal("custom"), name: z.string().trim().min(2, "Falta el nombre").max(60), baseUrl: baseUrlInput, key: keyInput }),
]);

export async function createProvider(raw: unknown) {
  const input = createInput.parse(raw);
  const c = await read();
  if (c.providers.length >= 20) throw badRequest("Se pueden agregar hasta 20 proveedores");
  let p: Provider;
  if (input.type === "preset") {
    if (!presetOf(input.preset)) throw badRequest("Ese proveedor no está en la lista");
    if (c.providers.some((x) => x.id === input.preset)) throw badRequest("Ese proveedor ya está agregado");
    p = fromPreset(input.preset, encryptPassword(input.key));
  } else {
    p = { id: `custom-${randomBytes(4).toString("hex")}`, name: input.name, kind: "openai", baseUrl: input.baseUrl, keyEnc: encryptPassword(input.key), enabled: true, shareClientData: false, models: [] };
  }
  await write({ ...c, providers: [...c.providers, p] });
  return publicProvider(p);
}

const updateInput = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  baseUrl: baseUrlInput.optional(),
  key: keyInput.optional(),
  enabled: z.boolean().optional(),
  shareClientData: z.boolean().optional(),
  models: z
    .array(z.object({ id: modelId, input: price, output: price }))
    .max(60, "Elige hasta 60 modelos")
    .refine((l) => new Set(l.map((m) => m.id)).size === l.length, "Hay modelos repetidos")
    .optional(),
});

export async function updateProvider(id: string, raw: unknown) {
  const input = updateInput.parse(raw);
  const c = await read();
  const p = c.providers.find((x) => x.id === id);
  if (!p) throw notFound("Proveedor no encontrado");
  if (!presetOf(id)) {
    if (input.name) p.name = input.name;
    if (input.baseUrl && input.baseUrl !== p.baseUrl) {
      // Si no, la clave guardada se enviaría a un servidor distinto del que la emitió
      if (!input.key) throw badRequest("Al cambiar la URL escribe de nuevo la API key");
      p.baseUrl = input.baseUrl;
    }
  }
  if (input.key) p.keyEnc = encryptPassword(input.key);
  if (input.enabled !== undefined) p.enabled = input.enabled;
  if (input.shareClientData !== undefined) p.shareClientData = input.shareClientData;
  if (input.models) p.models = input.models;
  modelCache.delete(id);
  await write(c);
  return publicProvider(p);
}

export async function deleteProvider(id: string) {
  const c = await read();
  const p = c.providers.find((x) => x.id === id);
  if (!p) throw notFound("Proveedor no encontrado");
  modelCache.delete(id);
  await write({ ...c, providers: c.providers.filter((x) => x.id !== id) });
  return p.name;
}

// ── Modelos ──

export type AiModel = { id: string; label: string };
const modelCache = new Map<string, { at: number; list: AiModel[] }>();

/** Modelos que no conversan (voz, imagen, embeddings…): no sirven para el chat */
const NOT_CHAT = /(embed|whisper|tts|dall-e|image|imagine|video|sora|audio|realtime|moderation|transcri|rerank|ocr|babbage|davinci|robotics|computer-use|nano-banana|-live)/i;

/** Primero los "-latest" y luego de la versión más nueva a la más antigua (gemini-3.8-flash → 3.8) */
const geminiRank = (id: string) => (id.endsWith("-latest") ? 1000 : Number(id.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0));

async function getJson(url: string, headers: Record<string, string>, name: string) {
  // Sin redirecciones: la clave solo se envía a la dirección configurada
  const res = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(20_000) }).catch(() => {
    throw new Error(`No se pudo conectar con ${name}. Revisa la URL.`);
  });
  // Google y xAI responden 400 cuando la clave es incorrecta
  if ([400, 401, 403].includes(res.status)) throw new Error(`${name} rechazó la API key`);
  if (!res.ok) throw new Error(`${name} respondió HTTP ${res.status}`);
  return (await res.json().catch(() => {
    throw new Error(`${name} no respondió con el formato esperado. Revisa la URL.`);
  })) as unknown;
}

async function fetchModels(p: Provider, key: string): Promise<AiModel[]> {
  if (p.kind === "anthropic") {
    const client = new Anthropic({ apiKey: key, baseURL: ANTHROPIC_URL, timeout: 20_000, maxRetries: 1 });
    const out: AiModel[] = [];
    try {
      for await (const m of client.models.list()) out.push({ id: m.id, label: m.display_name });
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw new Error(`${p.name} rechazó la API key`);
      throw new Error(`No se pudo consultar ${p.name}`);
    }
    return out;
  }
  if (p.kind === "gemini") {
    const json = (await getJson(`${p.baseUrl}/models?pageSize=200`, { "x-goog-api-key": key }, p.name)) as { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] };
    return (json.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes("generateContent") && /gemini/.test(m.name) && !NOT_CHAT.test(m.name))
      .map((m) => ({ id: m.name.replace(/^models\//, ""), label: m.displayName ?? m.name }))
      .sort((a, b) => geminiRank(b.id) - geminiRank(a.id) || a.id.localeCompare(b.id));
  }
  const auth = { Authorization: `Bearer ${key}` };
  // La lista de OpenRouter es pública: la clave se comprueba aparte
  if (p.id === "openrouter") await getJson(`${p.baseUrl}/key`, auth, p.name);
  const json = (await getJson(`${p.baseUrl}/models`, auth, p.name)) as { data?: unknown };
  if (!Array.isArray(json.data)) throw new Error(`${p.name} no devolvió una lista de modelos. Revisa la URL.`);
  return (json.data as { id?: unknown; name?: unknown; supported_parameters?: unknown }[])
    .filter((m) => typeof m.id === "string" && modelId.safeParse(m.id).success && !NOT_CHAT.test(m.id))
    // OpenRouter dice qué modelos saben usar funciones; sin ellas no pueden consultar los datos del portal
    .filter((m) => !Array.isArray(m.supported_parameters) || m.supported_parameters.includes("tools"))
    .map((m) => ({ id: m.id as string, label: typeof m.name === "string" ? m.name : (m.id as string) }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

async function liveModels(p: Provider, fresh = false) {
  const hit = modelCache.get(p.id);
  if (!fresh && hit && Date.now() - hit.at < 10 * 60_000) return hit.list;
  const key = keyOf(p);
  if (!key) throw new Error(`Falta la API key de ${p.name}`);
  const list = await fetchModels(p, key);
  modelCache.set(p.id, { at: Date.now(), list });
  return list;
}

/** Prueba la clave y devuelve todos los modelos de conversación del proveedor */
export async function testProvider(id: string) {
  const p = (await read()).providers.find((x) => x.id === id);
  if (!p) throw notFound("Proveedor no encontrado");
  try {
    return await liveModels(p, true);
  } catch (err) {
    throw badRequest((err as Error).message);
  }
}

// ── Lo que usa el chat ──

const usable = (p: Provider) => p.enabled && !!keyOf(p);
const allows = (p: Provider, model: string) => !p.models.length || p.models.some((m) => m.id === model);

/** Proveedor y modelo elegidos en el chat, si todavía se pueden usar */
export async function activeModel() {
  const c = await read();
  const p = c.providers.find((x) => x.id === c.provider);
  if (!p || !usable(p) || !allows(p, c.model)) return null;
  return { provider: p, model: c.model };
}

export async function chatStatus() {
  const [c, active] = await Promise.all([read(), activeModel()]);
  return {
    ready: !!active,
    provider: active?.provider.id ?? null,
    providerName: active?.provider.name ?? null,
    model: active?.model ?? null,
    shareClientData: active?.provider.shareClientData ?? false,
    /** Hay algún proveedor activo con clave para elegir */
    available: c.providers.some(usable),
  };
}

/** Proveedores activos con sus modelos para el selector. Si uno falla, se muestra su error y los demás siguen. */
export async function chatModels() {
  const c = await read();
  return Promise.all(
    c.providers.filter(usable).map(async (p) => {
      const base = { id: p.id, name: p.name, shareClientData: p.shareClientData };
      if (p.models.length) return { ...base, models: p.models.map((m) => ({ id: m.id, label: m.id })), error: null };
      try {
        return { ...base, models: await liveModels(p), error: null };
      } catch (err) {
        return { ...base, models: [] as AiModel[], error: (err as Error).message };
      }
    }),
  );
}

export async function selectModel(raw: unknown) {
  const { provider, model } = z.object({ provider: z.string(), model: modelId }).parse(raw);
  const c = await read();
  const p = c.providers.find((x) => x.id === provider);
  if (!p || !usable(p)) throw badRequest("Ese proveedor no está activo");
  if (!allows(p, model)) throw badRequest("Ese modelo no está habilitado en Administración → Inteligencia artificial");
  await write({ ...c, provider, model });
  return chatStatus();
}

/** Nombre y precios de los proveedores, para el panel de consumo */
export async function providerPricing() {
  return (await read()).providers.map((p) => ({ id: p.id, name: p.name, models: p.models }));
}

/** Saldo real de la cuenta de DeepSeek en US$ (los demás no ofrecen esta consulta). null = no disponible */
export async function deepseekBalance(): Promise<number | null> {
  const p = (await read()).providers.find((x) => x.id === "deepseek");
  const key = p && keyOf(p);
  if (!key) return null;
  try {
    const json = (await getJson(`${p.baseUrl}/user/balance`, { Authorization: `Bearer ${key}` }, p.name)) as { balance_infos?: { currency: string; total_balance: string }[] };
    const usd = json.balance_infos?.find((b) => b.currency === "USD");
    return usd ? Number(usd.total_balance) : null;
  } catch {
    return null;
  }
}
