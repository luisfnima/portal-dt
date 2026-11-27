import { z } from "zod";
import { env } from "../lib/env.js";
import { prisma } from "../lib/prisma.js";
import { badRequest } from "../lib/http.js";
import { decryptPassword, encryptPassword } from "../lib/vault.js";

/**
 * Conexiones del CRM y del correo, editables desde el portal (Gestión → Administrador). Las claves se guardan cifradas (AES-256-GCM)
 * y nunca se devuelven al navegador. Si un valor no está configurado en el portal, se usa el de server/.env.
 */

const KEY = "reports.integrations";

type Stored = {
  crmExportUrl?: string;
  crmCompanyId?: number;
  crmApiKeyEnc?: string | null;
  /** Cuenta de correo que envía los reportes (el nombre "google…" se conserva por compatibilidad) */
  googleEmail?: string;
  googleAppPasswordEnc?: string | null;
  senderName?: string;
  /** google = smtp.gmail.com con contraseña de aplicación · smtp = otro servidor (p. ej. el hosting del dominio) */
  mailProvider?: "google" | "smtp";
  smtpHost?: string;
  smtpPort?: number;
};

export type Integrations = {
  crm: { exportUrl: string; companyId: number; apiKey?: string; demo: boolean };
  smtp: { host?: string; port: number; user?: string; pass?: string; from: string };
};

async function readStored(): Promise<Stored> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  try {
    return row ? (JSON.parse(row.value) as Stored) : {};
  } catch {
    return {};
  }
}

let cache: { at: number; value: Integrations } | null = null;

export async function getIntegrations(): Promise<Integrations> {
  if (cache && Date.now() - cache.at < 15_000) return cache.value;
  const s = await readStored();
  const googleUser = s.googleEmail || env.smtp.user;
  const googlePass = decryptPassword(s.googleAppPasswordEnc) ?? env.smtp.pass;
  const value: Integrations = {
    crm: {
      exportUrl: s.crmExportUrl || env.crm.exportUrl,
      companyId: s.crmCompanyId ?? env.crm.companyId,
      apiKey: decryptPassword(s.crmApiKeyEnc) ?? env.crm.apiKey,
      demo: env.crm.demo,
    },
    smtp: {
      // Una cuenta cargada en el portal manda: Gmail o el servidor SMTP indicado (465 = SSL)
      host: s.googleEmail ? (s.mailProvider === "smtp" ? s.smtpHost : "smtp.gmail.com") : env.smtp.host,
      port: s.googleEmail ? (s.mailProvider === "smtp" ? (s.smtpPort ?? 465) : 465) : env.smtp.port,
      user: googleUser,
      pass: googlePass,
      from: googleUser ? `${s.senderName || "Reportes DreamTeam"} <${googleUser}>` : env.smtp.from,
    },
  };
  cache = { at: Date.now(), value };
  return value;
}

/** Lo que ve el administrador: valores no secretos y si cada clave está cargada (sin mostrarla) */
export async function publicIntegrations() {
  const s = await readStored();
  const eff = await getIntegrations();
  return {
    crmExportUrl: eff.crm.exportUrl,
    crmCompanyId: eff.crm.companyId,
    crmApiKeySet: !!eff.crm.apiKey,
    crmDemo: eff.crm.demo,
    googleEmail: s.googleEmail ?? "",
    googleAppPasswordSet: !!decryptPassword(s.googleAppPasswordEnc),
    senderName: s.senderName ?? "Reportes DreamTeam",
    mailProvider: s.mailProvider ?? "google",
    smtpHost: s.smtpHost ?? "",
    smtpPort: s.smtpPort ?? 465,
    smtpFromEnv: !s.googleEmail && !!env.smtp.host,
  };
}

export const integrationsInput = z.object({
  crmExportUrl: z.string().trim().url("URL del CRM inválida").optional(),
  crmCompanyId: z.number().int().positive().optional(),
  /** Vacío = no cambiar · null = borrar */
  crmApiKey: z.string().trim().nullable().optional(),
  googleEmail: z.string().trim().email("Correo de Google inválido").or(z.literal("")).optional(),
  googleAppPassword: z.string().trim().nullable().optional(),
  senderName: z.string().trim().max(60).optional(),
  mailProvider: z.enum(["google", "smtp"]).optional(),
  smtpHost: z.string().trim().max(200).regex(/^[a-z0-9.-]*$/i, "Servidor inválido (ej. witcher.mxrouting.net)").optional(),
  smtpPort: z.number().int().min(1).max(65535).optional(),
});

export async function updateIntegrations(raw: unknown) {
  const input = integrationsInput.parse(raw);
  const s = await readStored();
  const secret = (value: string | null | undefined, current: string | null | undefined) =>
    value === null ? null : value ? encryptPassword(value.replace(/\s+/g, "")) : current;
  const next: Stored = {
    ...s,
    crmExportUrl: input.crmExportUrl ?? s.crmExportUrl,
    crmCompanyId: input.crmCompanyId ?? s.crmCompanyId,
    crmApiKeyEnc: secret(input.crmApiKey, s.crmApiKeyEnc),
    googleEmail: input.googleEmail ?? s.googleEmail,
    // La contraseña de aplicación de Google se pega con espacios (se quitan); la de un buzón normal se guarda tal cual
    googleAppPasswordEnc:
      (input.mailProvider ?? s.mailProvider) === "smtp" && input.googleAppPassword
        ? encryptPassword(input.googleAppPassword)
        : secret(input.googleAppPassword, s.googleAppPasswordEnc),
    senderName: input.senderName ?? s.senderName,
    mailProvider: input.mailProvider ?? s.mailProvider,
    smtpHost: input.smtpHost ?? s.smtpHost,
    smtpPort: input.smtpPort ?? s.smtpPort,
  };
  if (next.mailProvider === "smtp" && next.googleEmail && !next.smtpHost) throw badRequest("Falta el servidor SMTP (ej. witcher.mxrouting.net)");
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } });
  cache = null;
  return publicIntegrations();
}
