/**
 * Marca empresa para los correos: logo, paleta, fuente y pie. Se edita en Administración → Configuración →
 * Marca empresa y la usan todos los correos del Centro de Reportes.
 *
 * El logo se guarda en disco (storage/brand) y viaja dentro de cada correo como imagen incrustada (cid),
 * así se ve aunque el portal no sea público. En las vistas previas del portal va como data URI.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { env } from "./env.js";
import { prisma } from "./prisma.js";

const KEY = "brand.email";
const HEX = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color hexadecimal inválido");

/** Fuentes que se pueden elegir. Lato y las demás se cargan de Google Fonts; Arial es el respaldo de todas */
export const BRAND_FONTS = ["Lato", "Roboto", "Open Sans", "Montserrat", "Arial"] as const;

export const brandSchema = z.object({
  companyName: z.string().trim().min(2).max(80),
  footerText: z.string().trim().max(300),
  primary: HEX,
  secondary: HEX,
  font: z.enum(BRAND_FONTS),
  /** Colores de los cortes del reporte de consumo */
  chart: z.object({ predictive: HEX, manual: HEX, short: HEX, long: HEX }),
});

export type Brand = z.infer<typeof brandSchema> & { logo: { type: string; version: number } | null };

export const DEFAULT_BRAND: Brand = {
  companyName: "DreamTeam Contact Center EIRL",
  footerText: "DreamTeam Contact Center EIRL · Reporte generado automáticamente por el Portal DreamTeam.",
  primary: "#FF0000",
  secondary: "#4B4B4B",
  font: "Lato",
  chart: { predictive: "#4B4B4B", manual: "#A3A3A3", short: "#FF0000", long: "#FFB3B3" },
  logo: null,
};

const LOGO_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const LOGO_TYPES = new Set(Object.keys(LOGO_EXT));
const brandDir = () => path.resolve(env.storageDir, "brand");
const logoPath = (type: string) => path.join(brandDir(), `logo.${LOGO_EXT[type] ?? "png"}`);

export async function getBrand(): Promise<Brand> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  let stored: Partial<Brand> = {};
  try {
    stored = row ? (JSON.parse(row.value) as Partial<Brand>) : {};
  } catch {
    stored = {};
  }
  const parsed = brandSchema.partial().safeParse(stored);
  const base = { ...DEFAULT_BRAND, ...(parsed.success ? parsed.data : {}) };
  return { ...base, chart: { ...DEFAULT_BRAND.chart, ...(parsed.success ? parsed.data.chart : {}) }, logo: stored.logo ?? null };
}

const save = (brand: Brand) =>
  prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: JSON.stringify(brand) }, update: { value: JSON.stringify(brand) } });

export async function updateBrand(raw: unknown) {
  const patch = brandSchema.partial().parse(raw);
  const current = await getBrand();
  const next: Brand = { ...current, ...patch, chart: { ...current.chart, ...(patch.chart ?? {}) } };
  await save(next);
  return next;
}

export async function saveLogo(data: Buffer, type: string) {
  if (!LOGO_TYPES.has(type)) throw new Error("El logo debe ser PNG, JPG o WebP");
  const current = await getBrand();
  await mkdir(brandDir(), { recursive: true });
  if (current.logo) await rm(logoPath(current.logo.type), { force: true });
  await writeFile(logoPath(type), data);
  const next: Brand = { ...current, logo: { type, version: Date.now() } };
  await save(next);
  return next;
}

export async function removeLogo() {
  const current = await getBrand();
  if (current.logo) await rm(logoPath(current.logo.type), { force: true });
  const next: Brand = { ...current, logo: null };
  await save(next);
  return next;
}

export async function readLogo(brand?: Brand) {
  const b = brand ?? (await getBrand());
  if (!b.logo) return null;
  try {
    return { data: await readFile(logoPath(b.logo.type)), type: b.logo.type, filename: `logo.${LOGO_EXT[b.logo.type] ?? "png"}` };
  } catch {
    return null;
  }
}

// ── Piezas para los correos ──

export const LOGO_CID = "brandlogo";

/** Lo que necesitan las plantillas: la marca y de dónde sale el logo (cid en el correo, data URI en la vista previa) */
export type EmailBrand = Omit<Brand, "logo"> & { logoSrc: string | null };

/**
 * Prepara la marca para un correo. Devuelve dos variantes:
 *  - email: el logo como cid (más el adjunto que hay que mandar)
 *  - preview: el logo como data URI, para la vista previa del portal y para convertir en imagen
 */
export async function emailBrand() {
  const brand = await getBrand();
  const logo = await readLogo(brand);
  const { logo: _l, ...rest } = brand;
  return {
    email: { ...rest, logoSrc: logo ? `cid:${LOGO_CID}` : null } satisfies EmailBrand,
    preview: { ...rest, logoSrc: logo ? `data:${logo.type};base64,${logo.data.toString("base64")}` : null } satisfies EmailBrand,
    attachments: logo ? [{ filename: logo.filename, content: logo.data, cid: LOGO_CID }] : [],
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** font-family con respaldo: si el cliente de correo no carga la fuente (Gmail, Outlook de Windows) usa Arial */
export const fontStack = (b: EmailBrand) => (b.font === "Arial" ? "font-family:Arial,Helvetica,sans-serif;" : `font-family:'${b.font}',Arial,Helvetica,sans-serif;`);

/** <head> con la fuente de Google Fonts (la respetan Apple Mail, iOS y Outlook para Mac) */
export function emailHead(b: EmailBrand) {
  const family = b.font === "Arial" ? "" : b.font.replace(/ /g, "+");
  const link = family ? `<link href="https://fonts.googleapis.com/css2?family=${family}:wght@400;700;900&display=swap" rel="stylesheet">` : "";
  return `<meta charset="utf-8"><meta name="viewport" content="width=device-width">${link}`;
}

/** Cabecera: logo a la izquierda (o el nombre si no hay logo), etiqueta y título; franja con el color principal */
export function emailHeader(b: EmailBrand, opts: { kicker: string; title: string; subtitle?: string | null; right?: string }) {
  const logo = b.logoSrc
    ? `<img src="${b.logoSrc}" alt="${esc(b.companyName)}" width="200" style="display:block;width:200px;max-width:100%;height:auto;border:0;">`
    : `<div style="font-size:18px;font-weight:900;color:${b.secondary};">${esc(b.companyName)}</div>`;
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:18px;border-bottom:3px solid ${b.primary};">
      <tr>
        <td style="padding:4px 0 14px;vertical-align:middle;">${logo}</td>
        ${opts.right ? `<td align="right" style="padding:4px 0 14px;vertical-align:middle;font-size:12px;color:#525252;white-space:nowrap;">${opts.right}</td>` : ""}
      </tr>
    </table>
    <div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${b.primary};">${esc(opts.kicker)}</div>
    <div style="font-size:22px;font-weight:900;margin:4px 0 2px;color:${b.secondary};">${esc(opts.title)}</div>
    ${opts.subtitle ? `<div style="font-size:13px;color:#737373;margin-bottom:16px;">${opts.subtitle}</div>` : `<div style="height:12px;"></div>`}`;
}

export function emailFooter(b: EmailBrand) {
  return `<div style="margin-top:20px;padding-top:12px;border-top:1px solid #e5e5e5;font-size:11px;color:#a3a3a3;text-align:center;">${esc(b.footerText || b.companyName)}</div>`;
}

/** Documento completo del correo: fondo gris, tarjeta blanca y la fuente de la marca */
export function emailDocument(b: EmailBrand, inner: string, maxWidth = 1000) {
  return `<!doctype html><html lang="es"><head>${emailHead(b)}</head>
  <body style="margin:0;padding:16px;background:#f0f0f0;">
  <div style="${fontStack(b)}max-width:${maxWidth}px;margin:0 auto;padding:22px 24px;background:#ffffff;border-radius:10px;color:#171717;">${inner}${emailFooter(b)}</div></body></html>`;
}
