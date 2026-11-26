/**
 * Monitor de salud de las sincronizaciones automáticas (lo ejecuta el worker cada 5 minutos).
 *  - SICA (Reporte de consumo): debe actualizarse cada 15 min.
 *  - Ventas del CRM (Dashboard de ventas): cada 5 min.
 * Si una falla o se atrasa, avisa por correo (una vez cada 6 h como máximo) y vuelve a avisar cuando se restablece.
 * Destinatarios: Setting "health.emails"; si está vacío, los Administradores activos.
 */
import { prisma } from "./prisma.js";
import { ADMIN_ROLE_KEY } from "./permissions.js";
import { sendEmail } from "../reports/mailer.js";
import { emailBrand, emailDocument, emailHeader } from "./brand.js";

const ALERTS_KEY = "health.alerts";
export const HEALTH_EMAILS_KEY = "health.emails";
const REALERT_MS = 6 * 3600_000;

type SyncState = { at?: string; ok?: boolean; error?: string | null };
type AlertState = Record<string, { since: number; alertedAt?: number }>;

const CHECKS = [
  { key: "sica", label: "Reporte de consumo (SICA)", setting: "sica.state", maxAgeMin: 45, where: "Reportes administrativos → Reporte de consumo → Conexión SICA" },
  { key: "sales", label: "Dashboard de ventas (CRM)", setting: "sales.sync", maxAgeMin: 30, where: "Centro de Reportes → Conexiones → API de ventas del CRM" },
] as const;

async function read<T>(key: string, fallback: T): Promise<T> {
  const row = await prisma.setting.findUnique({ where: { key } });
  try {
    return row ? (JSON.parse(row.value) as T) : fallback;
  } catch {
    return fallback;
  }
}
const write = (key: string, value: unknown) =>
  prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });

export async function alertRecipients() {
  const custom = await read<string[]>(HEALTH_EMAILS_KEY, []);
  if (custom.length) return custom;
  const admins = await prisma.user.findMany({ where: { active: true, role: { key: ADMIN_ROLE_KEY } }, select: { email: true } });
  return admins.map((a) => a.email);
}

/** Estado actual de cada sincronización (también lo muestra el portal) */
export async function healthStatus() {
  const now = Date.now();
  return Promise.all(
    CHECKS.map(async (c) => {
      const s = await read<SyncState>(c.setting, {});
      const ageMin = s.at ? Math.round((now - Date.parse(s.at)) / 60_000) : null;
      const problem = s.ok === false ? `Error: ${s.error ?? "desconocido"}` : ageMin === null ? "Nunca se sincronizó" : ageMin > c.maxAgeMin ? `Sin actualizar hace ${ageMin} min` : null;
      return { key: c.key, label: c.label, where: c.where, at: s.at ?? null, ageMin, problem };
    }),
  );
}

async function notify(subject: string, title: string, html: string) {
  const to = await alertRecipients();
  if (!to.length) return;
  const brand = await emailBrand();
  await sendEmail({ to, subject, html: emailDocument(brand.email, emailHeader(brand.email, { kicker: "Monitor del portal", title }) + html, 640), attachments: brand.attachments });
}

export async function checkHealth(log: (m: string) => void = () => undefined) {
  const alerts = await read<AlertState>(ALERTS_KEY, {});
  const now = Date.now();
  for (const h of await healthStatus()) {
    const cur = alerts[h.key];
    if (h.problem) {
      const since = cur?.since ?? now;
      alerts[h.key] = { since, alertedAt: cur?.alertedAt };
      // Se avisa si el problema dura 30 min o más, y no más de una vez cada 6 h
      if (now - since >= 30 * 60_000 && (!cur?.alertedAt || now - cur.alertedAt >= REALERT_MS)) {
        try {
          await notify(
            `⚠ ${h.label}: no se está actualizando`,
            `${h.label} no se está actualizando`,
            `<p style="font-size:14px;line-height:1.6;">${h.problem}.</p>
             <p style="font-size:13px;color:#525252;line-height:1.6;">Mientras dure, los datos del portal se quedan en la última actualización${h.at ? ` (${new Date(h.at).toLocaleString("es-PE", { timeZone: "America/Lima" })})` : ""}.<br>
             Revisa: ${h.where}. Si el problema es el servicio del worker, reinícialo en el servidor (systemctl restart portal-worker).</p>`,
          );
          alerts[h.key]!.alertedAt = now;
          log(`Alerta enviada: ${h.label} — ${h.problem}`);
        } catch (err) {
          log(`No se pudo enviar la alerta de ${h.label}: ${(err as Error).message}`);
        }
      }
    } else if (cur) {
      if (cur.alertedAt) {
        await notify(`✅ ${h.label}: restablecido`, `${h.label} volvió a actualizarse`, `<p style="font-size:14px;line-height:1.6;">Todo en orden: la última actualización fue hace ${h.ageMin ?? 0} min.</p>`).catch(() => undefined);
        log(`Restablecido: ${h.label}`);
      }
      delete alerts[h.key];
    }
  }
  await write(ALERTS_KEY, alerts);
}
