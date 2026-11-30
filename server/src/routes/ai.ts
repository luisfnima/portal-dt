import { Router } from "express";
import { z } from "zod";
import { currentUser } from "../lib/auth.js";
import { forbidden } from "../lib/http.js";
import { ADMIN_ROLE_KEY } from "../lib/permissions.js";
import { requireModule } from "../lib/module-access.js";
import { audit } from "../lib/audit.js";
import { chat } from "../ai/chat.js";
import { chatModels, chatStatus, selectModel } from "../ai/providers.js";
import { priceOf, updateUsage, usageSummary } from "../ai/usage.js";

/** AI DreamTeam: chat de análisis de datos. Solo el Administrador y con el módulo activo. */
export const aiRouter = Router();

aiRouter.use(requireModule("ai"));
aiRouter.use((req, _res, next) => {
  if (currentUser(req).roleKey !== ADMIN_ROLE_KEY) throw forbidden("AI DreamTeam es solo del Administrador");
  next();
});

aiRouter.get("/estado", async (_req, res) => {
  res.json(await chatStatus());
});

/** Proveedores activos con los modelos que habilitó el Administrador y su precio */
aiRouter.get("/modelos", async (_req, res) => {
  const providers = await chatModels();
  res.json(await Promise.all(providers.map(async (p) => ({ ...p, models: await Promise.all(p.models.map(async (m) => ({ ...m, price: await priceOf(p.id, m.id) }))) }))));
});

aiRouter.put("/modelo", async (req, res) => {
  const status = await selectModel(req.body);
  await audit(req, "update", "ai.config", { detail: `Modelo ${status.providerName} · ${status.model}` });
  res.json(status);
});

const chatInput = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "model"]), text: z.string().trim().min(1).max(20_000), safe: z.boolean().optional() }))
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
