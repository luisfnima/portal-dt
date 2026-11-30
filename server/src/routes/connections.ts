import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { currentUser } from "../lib/auth.js";
import { badRequest } from "../lib/http.js";
import { audit } from "../lib/audit.js";
import { requireModule } from "../lib/module-access.js";
import { emailBrand, emailDocument, emailHeader } from "../lib/brand.js";
import { HEALTH_EMAILS_KEY, alertRecipients, healthStatus } from "../lib/health.js";
import { publicIntegrations, updateIntegrations } from "../reports/config.js";
import { fetchSales } from "../reports/crm.js";
import { sendEmail } from "../reports/mailer.js";
import { publicSicaConfig, requestSync, updateSicaConfig } from "../admin-reports/sica.js";
import { listModels, publicAiConfig, updateAiConfig } from "../ai/config.js";

/**
 * Módulo Administrador: todas las API keys y conexiones del sistema en un solo lugar
 * (API de ventas del CRM, cuenta de correo, API de SICA y el monitor de sincronizaciones).
 * Por defecto solo lo ve el Administrador; se puede habilitar a otros roles desde Administración → Módulos.
 * Las claves se guardan cifradas (AES-256-GCM) y nunca vuelven al navegador.
 */
export const connectionsRouter = Router();

connectionsRouter.use(requireModule("conexiones"));

// ── CRM y cuenta de correo ──

connectionsRouter.get("/integraciones", async (_req, res) => {
  res.json(await publicIntegrations());
});

connectionsRouter.put("/integraciones", async (req, res) => {
  const result = await updateIntegrations(req.body);
  await audit(req, "reports.integrations_updated", "report", { detail: Object.keys(req.body ?? {}).filter((k) => !/key|password/i.test(k)).join(", ") || "claves" });
  res.json(result);
});

connectionsRouter.post("/correo/prueba", async (req, res) => {
  const { to } = z.object({ to: z.string().trim().email("Correo inválido") }).parse(req.body);
  const brand = await emailBrand();
  const who = currentUser(req).name.replace(/[&<>"]/g, "");
  const { simulated } = await sendEmail({
    to: [to],
    subject: "Prueba de la cuenta de correo del portal",
    html: emailDocument(
      brand.email,
      emailHeader(brand.email, { kicker: "Administrador", title: "Correo de prueba" }) +
        `<p style="font-size:14px;line-height:1.6;margin:0 0 8px;">¡Listo! El portal ya puede enviar reportes y avisos desde esta cuenta, con el logo y los colores de Marca empresa.</p>
        <p style="font-size:12px;color:#737373;margin:0;">Enviado por ${who}.</p>`,
      640,
    ),
    attachments: brand.attachments,
  });
  if (simulated) throw badRequest("El correo está en modo simulado (SMTP_HOST=mock en server/.env): no salió nada. Carga la cuenta de correo aquí.");
  await audit(req, "reports.test_email", "report", { detail: to });
  res.json({ ok: true });
});

connectionsRouter.post("/crm/prueba", async (req, res) => {
  const { campaignId } = z.object({ campaignId: z.number().int().positive().nullish() }).parse(req.body);
  const started = Date.now();
  const sales = await fetchSales(campaignId ?? null);
  res.json({ ok: true, total: sales.length, ms: Date.now() - started });
});

// ── SICA ──

connectionsRouter.get("/sica", async (_req, res) => {
  res.json(await publicSicaConfig());
});

connectionsRouter.put("/sica", async (req, res) => {
  const cfg = await updateSicaConfig(req.body);
  // Nueva fecha de inicio o nuevo token: el worker descarga en el próximo ciclo (≤ 30 s) sin esperar los 15 min
  await requestSync();
  await audit(req, "update", "sica.config", { detail: "Conexión con SICA" });
  res.json(cfg);
});

// ── AI DreamTeam (Gemini y DeepSeek) ──

connectionsRouter.get("/ia", async (_req, res) => {
  res.json(await publicAiConfig());
});

connectionsRouter.put("/ia", async (req, res) => {
  const cfg = await updateAiConfig(req.body);
  await audit(req, "update", "ai.config", { detail: `Inteligencia artificial · ${cfg.model}` });
  res.json(cfg);
});

/** Prueba las claves y devuelve los modelos disponibles */
connectionsRouter.post("/ia/prueba", async (_req, res) => {
  try {
    res.json({ ok: true, models: await listModels() });
  } catch (err) {
    throw badRequest((err as Error).message);
  }
});

// ── Monitor de sincronizaciones y avisos por correo ──

connectionsRouter.get("/salud", async (_req, res) => {
  const [status, recipients, custom, worker] = await Promise.all([
    healthStatus(),
    alertRecipients(),
    prisma.setting.findUnique({ where: { key: HEALTH_EMAILS_KEY } }),
    prisma.setting.findUnique({ where: { key: "reports.worker" } }),
  ]);
  const workerAt = worker ? (JSON.parse(worker.value) as { at?: string }).at ?? null : null;
  res.json({
    status,
    worker: { at: workerAt, online: !!workerAt && Date.now() - Date.parse(workerAt) < 120_000 },
    recipients,
    customRecipients: custom ? (JSON.parse(custom.value) as string[]) : [],
  });
});

connectionsRouter.put("/salud/correos", async (req, res) => {
  const { emails } = z.object({ emails: z.array(z.string().trim().toLowerCase().email("Correo inválido")).max(20) }).parse(req.body);
  await prisma.setting.upsert({ where: { key: HEALTH_EMAILS_KEY }, create: { key: HEALTH_EMAILS_KEY, value: JSON.stringify(emails) }, update: { value: JSON.stringify(emails) } });
  await audit(req, "update", "health.emails", { detail: `${emails.length} correos` });
  res.json({ ok: true });
});
