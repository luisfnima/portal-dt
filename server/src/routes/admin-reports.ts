import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { currentUser } from "../lib/auth.js";
import { forbidden } from "../lib/http.js";
import { ADMIN_ROLE_KEY } from "../lib/permissions.js";
import { audit } from "../lib/audit.js";
import { consumptionReport, getRates, publicSicaConfig, requestSync, updateRates, updateSicaConfig } from "../admin-reports/sica.js";
import { limaToday } from "../reports/time.js";
import { HEALTH_EMAILS_KEY, alertRecipients, healthStatus } from "../lib/health.js";

/** Reportes administrativos: solo el Administrador (Admin / TI), y con el módulo activo */
export const adminReportsRouter = Router();

adminReportsRouter.use(async (req, _res, next) => {
  const user = currentUser(req);
  if (user.roleKey !== ADMIN_ROLE_KEY) throw forbidden("Los reportes administrativos son solo del Administrador");
  const mod = await prisma.module.findFirst({ where: { type: "INTERNAL", internalKey: "reportes-admin", active: true } });
  if (!mod) throw forbidden("El módulo Reportes administrativos no está activo");
  next();
});

const monthParam = z
  .string()
  .regex(/^\d{4}-\d{2}$/)
  .catch(() => limaToday().slice(0, 7));

adminReportsRouter.get("/consumo", async (req, res) => {
  res.json(await consumptionReport(monthParam.parse(req.query.month)));
});

adminReportsRouter.get("/tarifas", async (_req, res) => {
  res.json(await getRates());
});

adminReportsRouter.put("/tarifas", async (req, res) => {
  const rates = await updateRates(req.body?.rates);
  await audit(req, "update", "sica.rates", { detail: `${rates.length} operadores` });
  res.json(rates);
});

adminReportsRouter.get("/conexion", async (_req, res) => {
  res.json(await publicSicaConfig());
});

adminReportsRouter.put("/conexion", async (req, res) => {
  const cfg = await updateSicaConfig(req.body);
  // Nueva fecha de inicio o nuevo token: el worker descarga en el próximo ciclo (≤ 30 s) sin esperar los 15 min
  await requestSync();
  await audit(req, "update", "sica.config", { detail: "Conexión con SICA" });
  res.json(cfg);
});

// ── Monitor de sincronizaciones y avisos por correo ──

adminReportsRouter.get("/salud", async (_req, res) => {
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

adminReportsRouter.put("/salud/correos", async (req, res) => {
  const { emails } = z.object({ emails: z.array(z.string().trim().toLowerCase().email("Correo inválido")).max(20) }).parse(req.body);
  await prisma.setting.upsert({ where: { key: HEALTH_EMAILS_KEY }, create: { key: HEALTH_EMAILS_KEY, value: JSON.stringify(emails) }, update: { value: JSON.stringify(emails) } });
  await audit(req, "update", "health.emails", { detail: `${emails.length} correos` });
  res.json({ ok: true });
});

/** Pide al worker una sincronización inmediata */
adminReportsRouter.post("/sincronizar", async (req, res) => {
  await requestSync();
  await audit(req, "sync", "sica", { detail: "Sincronización manual" });
  res.json({ ok: true });
});
