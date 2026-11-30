/**
 * AI DreamTeam · qué datos salen hacia cada proveedor.
 *
 * Si el proveedor no está autorizado a recibir datos de clientes (Administración → Inteligencia artificial):
 *  - se quitan en el servidor de todo lo que devuelven las funciones (redact), y
 *  - no se le pasa la parte de la conversación que pudo escribirse con esos datos (visibleHistory).
 * Lo que el usuario escribe en su pregunta se envía tal cual.
 */
import { runTool } from "./tools.js";

/** safe = esa respuesta se escribió sin acceso a datos de clientes */
export type Turn = { role: "user" | "model"; text: string; safe?: boolean };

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

/** Ejecuta una función de datos y devuelve solo lo que el proveedor puede ver */
export async function runToolFor(shareClientData: boolean, name: string, args: Record<string, unknown>) {
  const result = await runTool(name, args);
  return shareClientData ? result : redact(result);
}

export function visibleHistory(history: Turn[], shareClientData: boolean) {
  if (shareClientData) return history;
  let start = 0;
  history.forEach((m, i) => {
    if (m.role === "model" && m.safe !== true) start = i + 1;
  });
  return history.slice(start);
}

export const PRIVACY_RULE =
  "\n- Por privacidad no recibes nombres, documentos, teléfonos ni audios de clientes. Si te los piden, dilo e identifica la venta por el id de su ficha.";

/**
 * La conversación en un solo mensaje. Los turnos previos van como texto porque, como turnos del modelo, varios
 * proveedores exigen recibir también su razonamiento original, que no se guarda.
 */
export function asPrompt(history: Turn[]) {
  const question = history.at(-1)!.text;
  const before = history.slice(0, -1);
  if (!before.length) return question;
  return `Conversación previa:\n${before.map((m) => `${m.role === "user" ? "Usuario" : "Tú"}: ${m.text}`).join("\n\n")}\n\nPregunta actual:\n${question}`;
}

type Schema = { type: string; properties?: Record<string, Schema>; items?: Schema; [k: string]: unknown };
/** Las funciones se declaran con los tipos de Gemini (OBJECT); los demás usan JSON Schema en minúsculas */
export function jsonSchema(s: Schema | undefined): Schema {
  if (!s) return { type: "object", properties: {} };
  return {
    ...s,
    type: s.type.toLowerCase(),
    ...(s.properties ? { properties: Object.fromEntries(Object.entries(s.properties).map(([k, p]) => [k, jsonSchema(p)])) } : {}),
    ...(s.items ? { items: jsonSchema(s.items) } : {}),
  };
}

/** Lo que necesita cada adaptador para responder una pregunta */
export type Job = { history: Turn[]; model: string; apiKey: string; baseUrl: string; providerId: string; providerName: string; shareClientData: boolean; system: string; maxRounds: number };
export type Answer = { text: string; tools: { name: string; args: Record<string, unknown> }[] };
export const EMPTY_ANSWER = "No obtuve una respuesta. Intenta preguntar de otra forma.";
export const TOO_MANY_STEPS = "La consulta necesitó demasiados pasos. Prueba con una pregunta más acotada (un mes o una campaña).";
