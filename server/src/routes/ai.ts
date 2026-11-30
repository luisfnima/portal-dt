import { Router } from "express";
import { z } from "zod";
import { currentUser } from "../lib/auth.js";
import { forbidden } from "../lib/http.js";
import { ADMIN_ROLE_KEY } from "../lib/permissions.js";
import { requireModule } from "../lib/module-access.js";
import { audit } from "../lib/audit.js";
import { chat } from "../ai/chat.js";
import { listModels, publicAiConfig, updateAiConfig } from "../ai/config.js";
import { priceFor, updateUsage, usageSummary } from "../ai/usage.js";

/** AI DreamTeam: chat de análisis de datos. Solo el Administrador y con el módulo activo. */
export const aiRouter = Router();

aiRouter.use(requireModule("ai"));
aiRouter.use((req, _res, next) => {
  if (currentUser(req).roleKey !== ADMIN_ROLE_KEY) throw forbidden("AI DreamTeam es solo del Administrador");
  next();
});

aiRouter.get("/estado", async (_req, res) => {
  res.json(await publicAiConfig());
});

/** Modelos disponibles para la clave, con el precio que usa el panel de consumo */
aiRouter.get("/modelos", async (_req, res) => {
  const [models, usage, cfg] = await Promise.all([listModels(), usageSummary(), publicAiConfig()]);
  res.json({
    current: cfg.model,
    models: models.map((m) => {
      const p = priceFor(m.id, usage.prices);
      return { ...m, input: p.input, output: p.output, estimated: p.model === "*" };
    }),
  });
});

aiRouter.put("/modelo", async (req, res) => {
  const { model } = z.object({ model: z.string().trim().regex(/^[a-z0-9.-]+$/, "Modelo inválido") }).parse(req.body);
  const cfg = await updateAiConfig({ model });
  await audit(req, "update", "ai.config", { detail: `Modelo ${model}` });
  res.json(cfg);
});

const chatInput = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "model"]), text: z.string().trim().min(1).max(20_000), model: z.string().max(80).optional() }))
    .min(1)
    .max(40)
    .refine((m) => m.at(-1)?.role === "user", "El último mensaje debe ser una pregunta"),
});

aiRouter.post("/chat", async (req, res) => {
  const { messages } = chatInput.parse(req.body);
  const result = await chat(messages);
  await audit(req, "ai.chat", "ai", { detail: messages.at(-1)!.text.slice(0, 200) });
  res.json(result);
});

// ── Consumo (tokens de cada respuesta; en DeepSeek, además, su saldo real) ──

aiRouter.get("/consumo", async (_req, res) => {
  res.json(await usageSummary());
});

aiRouter.put("/consumo", async (req, res) => {
  const summary = await updateUsage(req.body);
  await audit(req, "update", "ai.usage", { detail: `Saldo US$ ${summary.budgetUsd}${req.body?.reset ? " · contador reiniciado" : ""}` });
  res.json(summary);
});
