/**
 * Reglas de negocio del Dashboard de ventas (migradas del Apps Script "Dashboard DT").
 * Un solo lugar para: campañas, estado de éxito por campaña, homologación de supervisores y sedes.
 */

/** Mayúsculas, sin tildes ni espacios dobles, sin el " 2" de usuarios duplicados del CRM */
export function normKey(s: unknown) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/ 2$/, "");
}

/** Nombre "bonito" para mostrar: mismo texto del CRM sin espacios dobles ni el " 2" */
export const displayName = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().replace(/ 2$/, "") || "Sin asignar";

export type CampaignKey =
  | "TELEFONIA_IZAGUIRRE"
  | "TELEFONIA_COVIDA"
  | "RENOVACION_IZAGUIRRE"
  | "RENOVACION_MELISSA"
  | "RENOVACION_COVIDA"
  | "MIGRACIONES"
  | "ENERGIA_IZAGUIRRE"
  | "WIN_PERU"
  | "OTRA";

export const CAMPAIGNS: Record<CampaignKey, { label: string; success: string[]; kind: "telefonia" | "renovacion" | "energia" | "otra" }> = {
  TELEFONIA_IZAGUIRRE: { label: "Telefonía Izaguirre", success: ["INSTALADO"], kind: "telefonia" },
  TELEFONIA_COVIDA: { label: "Telefonía Covida", success: ["INSTALADO"], kind: "telefonia" },
  MIGRACIONES: { label: "Migraciones", success: ["INSTALADO"], kind: "telefonia" },
  RENOVACION_IZAGUIRRE: { label: "Renovación Izaguirre", success: ["ENTREGADO"], kind: "renovacion" },
  RENOVACION_MELISSA: { label: "Renovación Melissa", success: ["ENTREGADO"], kind: "renovacion" },
  RENOVACION_COVIDA: { label: "Renovación Covida", success: ["ENTREGADO"], kind: "renovacion" },
  ENERGIA_IZAGUIRRE: { label: "Energía Izaguirre", success: ["ACTIVO"], kind: "energia" },
  WIN_PERU: { label: "WIN Perú", success: ["FINALIZADA"], kind: "otra" },
  OTRA: { label: "Otra", success: [], kind: "otra" },
};

export function campaignKeyOf(name: unknown): CampaignKey {
  const n = normKey(name);
  if (n.includes("TELEFON") && n.includes("COVIDA")) return "TELEFONIA_COVIDA";
  if (n.includes("TELEFON")) return "TELEFONIA_IZAGUIRRE";
  if (n.includes("RENOVACION") && n.includes("MELISSA")) return "RENOVACION_MELISSA";
  if (n.includes("RENOVACION") && n.includes("COVIDA")) return "RENOVACION_COVIDA";
  if (n.includes("RENOVACION")) return "RENOVACION_IZAGUIRRE";
  if (n.includes("MIGRACION")) return "MIGRACIONES";
  if (n.includes("ENERGIA")) return "ENERGIA_IZAGUIRRE";
  if (n.includes("WIN")) return "WIN_PERU";
  return "OTRA";
}

export const CANCELLED = new Set(["CANCELADO", "BAJA"]);
export const isSuccess = (campaignKey: string, status: string) => (CAMPAIGNS[campaignKey as CampaignKey]?.success ?? []).includes(status);
export const isCancelled = (status: string) => CANCELLED.has(status);

/**
 * Homologación REAL de supervisores (cambia a quién se le cuentan las ventas), igual que el Apps Script.
 * Las variantes con " 2" y espacios dobles ya se unifican con normKey.
 */
export const SUPERVISOR_HOMOLOGATION: Record<string, string> = {
  "MILDRED GRANADINO": "MELISSA MORAN",
  "CARMEN SIEZA": "CARMEN CIEZA",
  "ABIGAIL FUERTES": "ABIGAIL CIEZA",
  "ABIGAIL SIEZA": "ABIGAIL CIEZA",
};

/** Solo cambia el nombre que se ve (los datos siguen ligados al nombre real) */
export const SUPERVISOR_DISPLAY: Record<string, string> = { "MIREYA PEREZ": "LUIS CABALLERO" };

/** Supervisores que no aparecen como equipo en las tablas de objetivos */
export const HIDDEN_SUPERVISORS = new Set(["JESUS OLAYA", "SIN SUPERVISOR", ""]);

export function supervisorOf(raw: unknown) {
  const key = normKey(raw) || "SIN SUPERVISOR";
  const homologated = SUPERVISOR_HOMOLOGATION[key] ?? key;
  return homologated;
}

export const supervisorLabel = (key: string) => {
  const shown = SUPERVISOR_DISPLAY[key] ?? key;
  return shown
    .toLowerCase()
    .replace(/\b\p{L}/gu, (c) => c.toUpperCase());
};

export const personLabel = (key: string) => key.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/** Días que se consideran responsabilidad del asesor si la venta se cancela (lo demás es del BO) */
export const ADVISOR_CANCEL_DAYS = 3;
/** Una venta "madura" (estado casi definitivo) tiene al menos estos días */
export const MATURE_DAYS = 30;

/**
 * Estructura de sedes para el objetivo diario (vista "Por sede"). Los grupos comparten objetivo
 * cuando el mismo equipo trabaja dos campañas.
 */
export const SITES = [
  { site: "IZAGUIRRE", campaignLabel: "Renovación", supervisor: "CARMEN CIEZA", campaignKey: "RENOVACION_IZAGUIRRE", group: "IZAGUIRRE|CARMEN CIEZA" },
  { site: "IZAGUIRRE", campaignLabel: "Migración", supervisor: "CARMEN CIEZA", campaignKey: "MIGRACIONES", group: "IZAGUIRRE|CARMEN CIEZA" },
  { site: "IZAGUIRRE", campaignLabel: "Telefonía", supervisor: "MIREYA PEREZ", campaignKey: "TELEFONIA_IZAGUIRRE", group: "IZAGUIRRE|MIREYA PEREZ" },
  { site: "HUANDOY", campaignLabel: "Telefonía", supervisor: "MARY GUTIERREZ", campaignKey: "TELEFONIA_IZAGUIRRE", group: "HUANDOY|MARY GUTIERREZ" },
  { site: "HUANDOY", campaignLabel: "Renovación", supervisor: "MELISSA MORAN", campaignKey: "RENOVACION_MELISSA", group: "HUANDOY|MELISSA MORAN" },
  { site: "COVIDA", campaignLabel: "Renovación", supervisor: "ABIGAIL CIEZA", campaignKey: "RENOVACION_COVIDA", group: "COVIDA|ABIGAIL CIEZA" },
  { site: "COVIDA", campaignLabel: "Migración", supervisor: "ABIGAIL CIEZA", campaignKey: "MIGRACIONES", group: "COVIDA|ABIGAIL CIEZA" },
] as const;
