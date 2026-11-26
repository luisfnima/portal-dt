import { Router } from "express";
import { requireAuth } from "../lib/auth.js";
import { requirePermission } from "../lib/permissions.js";
import { PUBLIC_KEYS, getSettings, updateSettings } from "../lib/settings.js";
import { clientIp } from "../lib/ip.js";
import { audit } from "../lib/audit.js";
import multer from "multer";
import { badRequest, notFound } from "../lib/http.js";
import { BRAND_FONTS, LOGO_TYPES, emailBrand, emailDocument, emailHeader, getBrand, readLogo, removeLogo, saveLogo, updateBrand, type Brand } from "../lib/brand.js";

export const settingsRouter = Router();

settingsRouter.get("/public", async (_req, res) => {
  const s = await getSettings();
  res.json(Object.fromEntries(PUBLIC_KEYS.map((k) => [k, s[k]])));
});

/** Ajustes completos para la pantalla de Configuración, con la IP desde la que se conecta el admin */
settingsRouter.get("/", requireAuth, requirePermission("settings.manage"), async (req, res) => {
  res.json({ settings: await getSettings(), yourIp: clientIp(req) });
});

/** Ajustes que necesita cualquier colaborador con sesión (sin datos sensibles) */
settingsRouter.get("/app", requireAuth, async (_req, res) => {
  const s = await getSettings();
  res.json({ welcomeMessage: s.welcomeMessage, passwordMinLength: s.passwordMinLength, passwordRequireNumber: s.passwordRequireNumber });
});

settingsRouter.put("/", requireAuth, requirePermission("settings.manage"), async (req, res) => {
  const updated = await updateSettings(req.body);
  await audit(req, "settings.updated", "settings", { detail: Object.keys(req.body ?? {}).join(", ") });
  res.json({ settings: updated, yourIp: clientIp(req) });
});

// ── Marca empresa (logo, paleta, fuente y pie de los correos) ──

const brandAdmin = [requireAuth, requirePermission("settings.manage")] as const;
const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => (LOGO_TYPES.has(file.mimetype) ? cb(null, true) : cb(badRequest("El logo debe ser PNG, JPG o WebP"))),
});

const publicBrand = (b: Brand) => ({ ...b, fonts: BRAND_FONTS });

settingsRouter.get("/brand", ...brandAdmin, async (_req, res) => {
  res.json(publicBrand(await getBrand()));
});

settingsRouter.put("/brand", ...brandAdmin, async (req, res) => {
  const brand = await updateBrand(req.body);
  await audit(req, "settings.brand_updated", "settings", { detail: "Marca empresa" });
  res.json(publicBrand(brand));
});

settingsRouter.post("/brand/logo", ...brandAdmin, logoUpload.single("logo"), async (req, res) => {
  if (!req.file) throw badRequest("Elige el archivo del logo");
  const brand = await saveLogo(req.file.buffer, req.file.mimetype);
  await audit(req, "settings.brand_logo", "settings", { detail: "Logo de la empresa" });
  res.json(publicBrand(brand));
});

settingsRouter.delete("/brand/logo", ...brandAdmin, async (req, res) => {
  const brand = await removeLogo();
  await audit(req, "settings.brand_logo_removed", "settings", { detail: "Logo de la empresa" });
  res.json(publicBrand(brand));
});

settingsRouter.get("/brand/logo", ...brandAdmin, async (_req, res) => {
  const logo = await readLogo();
  if (!logo) throw notFound("No hay logo cargado");
  res.setHeader("Content-Type", logo.type);
  res.setHeader("Cache-Control", "private, no-cache");
  res.send(logo.data);
});

/** Correo de muestra con la marca guardada, para la vista previa de la pantalla */
settingsRouter.get("/brand/preview", ...brandAdmin, async (_req, res) => {
  const { preview: b } = await emailBrand();
  const c = b.chart;
  const chip = (label: string, color: string) =>
    `<td style="padding:4px;"><div style="border:1px solid #e5e5e5;border-top:3px solid ${color};border-radius:8px;padding:10px 12px;"><div style="font-size:12px;color:#737373;">${label}</div><div style="font-size:18px;font-weight:700;margin-top:2px;">S/ 1,234.56</div></div></td>`;
  const inner =
    emailHeader(b, { kicker: "Centro de Reportes", title: "Así se verán tus correos", subtitle: "Ejemplo con la marca guardada · los datos son ficticios" }) +
    `<p style="font-size:14px;line-height:1.6;margin:0 0 12px;">Texto del reporte en la fuente <b>${b.font}</b>. Los importes destacados usan el <b style="color:${b.primary};">color principal</b> y los títulos el <b style="color:${b.secondary};">secundario</b>.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 -4px;"><tr>${chip("Predictivo", c.predictive)}${chip("Manual", c.manual)}${chip("Menos de 1 min", c.short)}${chip("1 min o más", c.long)}</tr></table>`;
  res.type("html").send(emailDocument(b, inner, 760));
});
