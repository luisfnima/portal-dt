import { Router } from "express";
import { audit } from "../lib/audit.js";
import { adminView, createProvider, deleteProvider, testProvider, updateProvider } from "../ai/providers.js";
import { priceOf } from "../ai/usage.js";

/**
 * Administración → Inteligencia artificial: API de las IA que se pueden elegir en AI DreamTeam.
 * Requiere settings.manage (solo el Administrador). Las claves se guardan cifradas y nunca vuelven al navegador.
 */
export const aiProvidersRouter = Router();

aiProvidersRouter.get("/", async (_req, res) => {
  res.json(await adminView());
});

aiProvidersRouter.post("/", async (req, res) => {
  const p = await createProvider(req.body);
  await audit(req, "create", "ai.provider", { detail: p.custom ? `${p.name} (${p.baseUrl})` : p.name });
  res.status(201).json(p);
});

aiProvidersRouter.put("/:id", async (req, res) => {
  const p = await updateProvider(req.params.id, req.body);
  // Qué cambió, sin la clave
  const changed = Object.keys((req.body as object | undefined) ?? {}).map((k) => (k === "key" ? "API key" : k === "shareClientData" ? `datos de clientes: ${p.shareClientData ? "sí" : "no"}` : k));
  await audit(req, "update", "ai.provider", { detail: `${p.name} · ${changed.join(", ")}` });
  res.json(p);
});

aiProvidersRouter.delete("/:id", async (req, res) => {
  const name = await deleteProvider(req.params.id);
  await audit(req, "delete", "ai.provider", { detail: name });
  res.json({ ok: true });
});

/** Prueba la clave y devuelve los modelos de conversación del proveedor, con el precio conocido */
aiProvidersRouter.post("/:id/modelos", async (req, res) => {
  const models = await testProvider(req.params.id);
  res.json(await Promise.all(models.map(async (m) => ({ ...m, price: await priceOf(req.params.id, m.id) }))));
});
