import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { currentUser } from "../lib/auth.js";
import { forbidden } from "../lib/http.js";
import { ADMIN_ROLE_KEY } from "../lib/permissions.js";
import { audit } from "../lib/audit.js";
import { consumptionReport, getRates, requestSync, updateRates } from "../admin-reports/sica.js";
import { limaToday } from "../reports/time.js";
import { boReport, getBoConfig, updateBoConfig } from "../admin-reports/bo.js";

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

// La conexión con SICA y el monitor de sincronizaciones están en el módulo Administrador (routes/connections.ts)

/** Pide al worker una sincronización inmediata */
adminReportsRouter.post("/sincronizar", async (req, res) => {
  await requestSync();
  await audit(req, "sync", "sica", { detail: "Sincronización manual" });
  res.json({ ok: true });
});

// ── Seguimiento BO ──

adminReportsRouter.get("/seguimiento-bo", async (req, res) => {
  res.json(await boReport(monthParam.parse(req.query.month)));
});

adminReportsRouter.get("/seguimiento-bo/reglas", async (_req, res) => {
  res.json(await getBoConfig());
});

adminReportsRouter.put("/seguimiento-bo/reglas", async (req, res) => {
  const cfg = await updateBoConfig(req.body);
  await audit(req, "update", "bo.config", { detail: `${cfg.bos.length} BO · ${cfg.metaDia} por día · ${cfg.minToque} s` });
  res.json(cfg);
});
