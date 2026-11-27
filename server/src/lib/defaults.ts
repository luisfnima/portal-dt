import type { Permission } from "./permissions.js";

/** Roles base del portal (todos de sistema: no se pueden borrar). Solo el Administrador administra. Ver lib/role-matrix.ts */
export const DEFAULT_ROLES: {
  key: string;
  name: string;
  description: string;
  color: string;
  system: boolean;
  bypassIp: boolean;
  permissions: Permission[];
}[] = [
  { key: "admin", name: "Admin / TI", description: "Acceso total al portal y a su configuración; único que mueve, retira o reemplaza equipos", color: "#DC2626", system: true, bypassIp: true, permissions: [] },
  {
    key: "supervisor",
    name: "Supervisor",
    description: "Lidera un equipo y usa las herramientas de su operación",
    color: "#0A0A0A",
    system: true,
    bypassIp: true,
    permissions: [],
  },
  { key: "asesor", name: "Asesor comercial", description: "Usa las herramientas de venta del día a día", color: "#6B7280", system: true, bypassIp: false, permissions: [] },
  {
    key: "rrhh",
    name: "Recursos Humanos",
    description: "Usa las herramientas de gestión del personal",
    color: "#B45309",
    system: true,
    bypassIp: true,
    permissions: [],
  },
  { key: "backoffice", name: "Backoffice", description: "Validación, seguimiento e instalación de ventas", color: "#15803D", system: true, bypassIp: false, permissions: [] },
];

/** Módulos iniciales: las herramientas que ya usaba la consola de colaboradores. `roles`: claves de rol que lo ven. */
type DefaultModule = {
  key: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  type: "INTERNAL" | "LINK" | "IFRAME";
  url?: string;
  internalKey?: string;
  section: string;
  newTab: boolean;
  imageUrl?: string;
  badge?: string;
  roles: string[];
};

/** CRM Corporativo: entra directo al dashboard de ventas (si no hay sesión, el CRM pide iniciarla) */
export const CRM_URL = "https://crm.dreamteam.com.pe/sales/dashboard";

const RAW_MODULES: DefaultModule[] = [
  {
    key: "crm",
    imageUrl: "/modules/operacion.jpg",
    name: "CRM Corporativo",
    description: "Leads, registro de llamadas, ventas y embudos de conversión",
    icon: "Headset",
    color: "#0A0A0A",
    type: "LINK",
    url: CRM_URL,
    section: "Ventas",
    newTab: true,
    roles: ["supervisor", "asesor", "backoffice"],
  },
  {
    key: "reportes",
    imageUrl: "/modules/metas.jpg",
    name: "Centro de Reportes",
    description: "Reportes del CRM programados por correo",
    icon: "FileBarChart",
    color: "#15803D",
    type: "INTERNAL",
    internalKey: "reportes",
    section: "Operación",
    newTab: false,
    roles: ["supervisor", "backoffice"],
  },
  {
    key: "dashboard-ventas",
    imageUrl: "/modules/bonos.jpg",
    name: "Dashboard de ventas",
    description: "Ventas del CRM: hoy, mes, calidad de venta, personas, eficiencia y objetivos",
    icon: "ChartNoAxesCombined",
    color: "#B45309",
    type: "INTERNAL",
    internalKey: "ventas",
    section: "Operación",
    newTab: false,
    roles: ["supervisor"],
  },
  {
    key: "campus",
    imageUrl: "/modules/formacion.jpg",
    name: "Campus de formación",
    description: "Cursos, evaluaciones y material de cada campaña",
    icon: "GraduationCap",
    color: "#DC2626",
    type: "LINK",
    url: "https://campus.dreamteam.com.pe/",
    section: "Equipo",
    newTab: true,
    roles: ["supervisor", "asesor", "backoffice", "rrhh"],
  },
  {
    key: "rrhh",
    imageUrl: "/modules/equipo.jpg",
    name: "Gestión de RRHH",
    description: "Asistencia, altas y documentación del personal",
    icon: "IdCard",
    color: "#374151",
    type: "LINK",
    url: "https://script.google.com/macros/s/AKfycbxN7BPg2Wi8ZNn26-tMflP_ha7moifdt50ON1xUq7vcvKiJCx99BOe0hyBZx58W8Koj/exec",
    section: "Equipo",
    newTab: true,
    roles: ["rrhh"],
  },
  {
    key: "directorio",
    imageUrl: "/modules/integracion.jpg",
    name: "Directorio",
    description: "Encuentra a cualquier compañero por nombre, área o cargo",
    icon: "Contact",
    color: "#374151",
    type: "INTERNAL",
    internalKey: "directorio",
    section: "Equipo",
    newTab: false,
    roles: ["supervisor", "asesor", "backoffice", "rrhh"],
  },
  {
    key: "correo",
    imageUrl: "/modules/asesora.jpg",
    name: "Correo corporativo",
    description: "Buzón institucional para las comunicaciones oficiales",
    icon: "Mail",
    color: "#6B7280",
    type: "LINK",
    url: "https://witcher.mxrouting.net/roundcube/?_task=mail&_mbox=INBOX",
    section: "Recursos",
    newTab: true,
    roles: ["supervisor", "asesor", "backoffice", "rrhh"],
  },
  {
    key: "comunicados",
    imageUrl: "/modules/logros.jpg",
    name: "Comunicados",
    description: "Avisos y novedades publicados por la empresa",
    icon: "Megaphone",
    color: "#DC2626",
    type: "INTERNAL",
    internalKey: "comunicados",
    section: "Recursos",
    newTab: false,
    roles: ["supervisor", "asesor", "backoffice", "rrhh"],
  },
  {
    key: "inventario",
    imageUrl: "/modules/sala.jpg",
    name: "Inventario",
    description: "Plano de sala por puestos, equipos, insumos del almacén, entregas e incidencias",
    icon: "MonitorSmartphone",
    color: "#DC2626",
    type: "INTERNAL",
    internalKey: "inventario",
    section: "Operación",
    newTab: false,
    badge: "Nuevo",
    // Qué hace cada rol dentro del módulo lo define la matriz fija (lib/role-matrix.ts)
    roles: ["supervisor", "asesor", "backoffice", "rrhh"],
  },
  {
    key: "dreamzone",
    imageUrl: "/modules/celebracion.jpg",
    name: "DreamZone",
    description: "La comunidad DreamTeam: novedades, votaciones, encuestas, dinámicas y fotos",
    icon: "PartyPopper",
    color: "#DC2626",
    type: "INTERNAL",
    internalKey: "zona",
    section: "Equipo",
    newTab: false,
    badge: "Nuevo",
    roles: ["supervisor", "asesor", "backoffice", "rrhh"],
  },
  {
    key: "reportes-admin",
    name: "Reportes administrativos",
    description: "Consumo telefónico de SICA por campaña, supervisor y asesor, con el coste por operador",
    icon: "Calculator",
    color: "#DC2626",
    type: "INTERNAL",
    internalKey: "reportes-admin",
    section: "Operación",
    newTab: false,
    badge: "Nuevo",
    // Solo el Administrador (ve todos los módulos sin estar asignado)
    roles: [],
  },
  {
    key: "ai-dreamteam",
    name: "AI DreamTeam",
    description: "Pregúntale a tus datos: ventas del CRM, llamadas de SICA, dashboard, consumo y seguimiento BO",
    icon: "Sparkles",
    color: "#DC2626",
    type: "INTERNAL",
    internalKey: "ai",
    section: "Gestión",
    newTab: false,
    // Solo el Administrador
    roles: [],
  },
  {
    key: "administrador",
    name: "Administrador",
    description: "API keys y conexiones del sistema en un solo lugar: CRM, cuenta de correo y SICA",
    icon: "KeyRound",
    color: "#0A0A0A",
    type: "INTERNAL",
    internalKey: "conexiones",
    section: "Gestión",
    newTab: false,
    // Por defecto solo el Administrador; se puede habilitar a otros roles desde Administración → Módulos
    roles: [],
  },
];

/**
 * Organización del portal (la jornada del colaborador):
 *  Ventas → registro la venta (CRM), la mido (Dashboard) y la comparto (Reportes)
 *  Equipo → cómo crezco y con quién trabajo · Comunidad → qué pasa en la empresa
 *  Herramientas → lo que me da soporte · Gestión → costos y control (solo Administrador)
 * Manda sobre la sección, el orden y la descripción de cada módulo por defecto.
 */
export const MODULE_SECTIONS = ["Ventas", "Equipo", "Comunidad", "Herramientas", "Gestión"] as const;

export const MODULE_LAYOUT: Record<string, { section: (typeof MODULE_SECTIONS)[number]; order: number; description: string; badge: string | null }> = {
  crm: { section: "Ventas", order: 10, description: "Donde se registra cada venta: leads, llamadas y estados", badge: null },
  "dashboard-ventas": { section: "Ventas", order: 20, description: "Cómo van las ventas: hoy, el mes, la calidad de venta, el equipo y lo que cuesta vender", badge: "Nuevo" },
  reportes: { section: "Ventas", order: 30, description: "Reportes de ventas que llegan solos por correo, en los horarios que definas", badge: null },
  campus: { section: "Equipo", order: 40, description: "Cursos, evaluaciones y material de cada campaña", badge: null },
  directorio: { section: "Equipo", order: 50, description: "Encuentra a cualquier compañero por nombre, área o cargo", badge: null },
  rrhh: { section: "Equipo", order: 60, description: "Asistencia, altas y documentación del personal", badge: null },
  comunicados: { section: "Comunidad", order: 70, description: "Avisos y novedades oficiales de la empresa", badge: null },
  dreamzone: { section: "Comunidad", order: 80, description: "La comunidad DreamTeam: novedades, votaciones, encuestas, dinámicas y fotos", badge: null },
  correo: { section: "Herramientas", order: 90, description: "Buzón institucional para las comunicaciones oficiales", badge: null },
  inventario: { section: "Herramientas", order: 100, description: "Plano de sala por puestos, equipos, insumos del almacén, entregas e incidencias", badge: null },
  "reportes-admin": { section: "Gestión", order: 110, description: "Costos de la operación: consumo telefónico de SICA por campaña y operador", badge: null },
  "ai-dreamteam": { section: "Gestión", order: 115, description: "Pregúntale a tus datos: ventas del CRM, llamadas de SICA, dashboard, consumo y seguimiento BO", badge: "Nuevo" },
  administrador: { section: "Gestión", order: 120, description: "API keys y conexiones del sistema en un solo lugar: CRM, cuenta de correo y SICA", badge: "Nuevo" },
};

/** Módulos por defecto, ya ordenados según MODULE_LAYOUT */
export const DEFAULT_MODULES: DefaultModule[] = RAW_MODULES.map((m) => {
  const l = MODULE_LAYOUT[m.key];
  return l ? { ...m, section: l.section, description: l.description, badge: l.badge ?? undefined } : m;
}).sort((a, b) => (MODULE_LAYOUT[a.key]?.order ?? 999) - (MODULE_LAYOUT[b.key]?.order ?? 999));
