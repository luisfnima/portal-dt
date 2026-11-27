import { prisma } from "./prisma.js";
import { CRM_URL, DEFAULT_MODULES, DEFAULT_ROLES, MODULE_LAYOUT } from "./defaults.js";
import { BASE_ROLE_KEYS, ROLE_MATRIX, type Grant } from "./role-matrix.js";
import { normalizeAccess } from "./module-access.js";
import { syncInventory } from "./inventory-migrate.js";

const LATER_MODULE_KEYS = ["inventario", "dreamzone", "reportes-admin", "administrador", "ai-dreamteam"];

/**
 * Deja la base alineada con la matriz fija de roles. Idempotente: se ejecuta en cada arranque del API.
 *  - Crea los roles base que falten y los marca como de sistema (no se pueden borrar).
 *  - En cada módulo de la matriz, los roles base quedan exactamente con lo que dice la matriz
 *    (los roles creados a mano y los usuarios concedidos uno a uno no se tocan).
 */
export async function syncRoleMatrix() {
  const roles = new Map<string, string>();
  for (const r of DEFAULT_ROLES) {
    const { permissions, ...data } = r;
    const row = await prisma.role.upsert({
      where: { key: r.key },
      update: { system: true },
      create: { ...data, system: true, permissions: JSON.stringify(permissions) },
    });
    roles.set(r.key, row.id);
  }
  const baseIds = BASE_ROLE_KEYS.map((k) => roles.get(k)).filter((x): x is string => !!x);
  // El rol Administrador pasa a llamarse "Admin / TI" (solo si conserva el nombre original)
  const admin = DEFAULT_ROLES.find((r) => r.key === "admin")!;
  await prisma.role.updateMany({ where: { key: "admin", name: "Administrador" }, data: { name: admin.name, description: admin.description } });

  // Módulos que llegaron después de instalar el portal (Inventario): se crean una vez en bases que ya existían.
  // Los demás módulos por defecto no se recrean, por si el administrador borró alguno a propósito.
  const maxOrder = (await prisma.module.aggregate({ _max: { order: true } }))._max.order ?? 0;
  let order = maxOrder + 10;
  for (const m of DEFAULT_MODULES.filter((x) => LATER_MODULE_KEYS.includes(x.key))) {
    if (await prisma.module.findUnique({ where: { key: m.key }, select: { id: true } })) continue;
    const { roles: _roleKeys, ...data } = m;
    // Si el módulo tiene lugar en el orden del portal (MODULE_LAYOUT), entra ahí; si no, al final
    await prisma.module.create({ data: { ...data, order: MODULE_LAYOUT[m.key]?.order ?? order } });
    order += 10;
  }

  for (const [moduleKey, grants] of Object.entries(ROLE_MATRIX)) {
    const mod = await prisma.module.findUnique({ where: { key: moduleKey }, select: { id: true, internalKey: true, type: true } });
    if (!mod) continue;
    const ik = mod.type === "INTERNAL" ? mod.internalKey : null;
    const wanted = Object.entries(grants as Record<string, Grant>).map(([roleKey, g]) => {
      const n = normalizeAccess(ik, g.actions, g.scope);
      return { roleId: roles.get(roleKey)!, moduleId: mod.id, actions: JSON.stringify(n.actions), scope: n.scope };
    });
    const current = await prisma.roleModule.findMany({ where: { moduleId: mod.id, roleId: { in: baseIds } } });
    const same =
      current.length === wanted.length &&
      wanted.every((w) => current.some((c) => c.roleId === w.roleId && c.actions === w.actions && c.scope === w.scope));
    if (same) continue;
    await prisma.$transaction([
      prisma.roleModule.deleteMany({ where: { moduleId: mod.id, roleId: { in: baseIds } } }),
      prisma.roleModule.createMany({ data: wanted }),
    ]);
  }
  return roles;
}

/**
 * Reorganización del portal (secciones, orden y descripciones de MODULE_LAYOUT). Se aplica UNA vez por versión:
 * después el Administrador puede reordenar a mano sin que el arranque se lo pise.
 */
const LAYOUT_VERSION = "2026-11-ventas";
export async function applyModuleLayout() {
  const done = await prisma.setting.findUnique({ where: { key: "modules.layout" } });
  if (done && JSON.parse(done.value) === LAYOUT_VERSION) return;
  for (const [key, l] of Object.entries(MODULE_LAYOUT)) {
    await prisma.module.updateMany({ where: { key }, data: { section: l.section, order: l.order, description: l.description, badge: l.badge } });
  }
  // El Dashboard de ventas deja de ser el enlace al Apps Script: pasa a la pantalla interna del portal
  await prisma.module.updateMany({ where: { key: "dashboard-ventas" }, data: { type: "INTERNAL", internalKey: "ventas", newTab: false } });
  await prisma.setting.upsert({
    where: { key: "modules.layout" },
    create: { key: "modules.layout", value: JSON.stringify(LAYOUT_VERSION) },
    update: { value: JSON.stringify(LAYOUT_VERSION) },
  });
  console.log(`Portal reorganizado (${LAYOUT_VERSION}): Ventas · Equipo · Comunidad · Herramientas · Gestión`);
}

/** WhatsApp (Evolution API) se retiró: los destinatarios que no son correo ya no sirven y se eliminan una vez */
async function removeWhatsAppRecipients() {
  const gone = await prisma.recipient.findMany({ where: { kind: { not: "EMAIL" } }, select: { id: true, name: true } });
  if (!gone.length) return;
  await prisma.reportRecipient.deleteMany({ where: { recipientId: { in: gone.map((g) => g.id) } } });
  await prisma.recipient.deleteMany({ where: { id: { in: gone.map((g) => g.id) } } });
  await prisma.setting.deleteMany({ where: { key: "reports.whatsapp" } });
  console.log(`WhatsApp retirado: ${gone.length} destinatario(s) eliminados (${gone.map((g) => g.name).join(", ")})`);
}

/**
 * El CRM Corporativo ahora abre el dashboard de ventas del CRM. Se aplica una sola vez (ajuste "modules.crmUrl"):
 * si después alguien cambia el enlace desde Administración → Módulos, no se pisa.
 */
async function updateCrmLink() {
  const done = await prisma.setting.findUnique({ where: { key: "modules.crmUrl" } });
  if (done && JSON.parse(done.value) === CRM_URL) return;
  const res = await prisma.module.updateMany({ where: { key: "crm" }, data: { url: CRM_URL } });
  await prisma.setting.upsert({
    where: { key: "modules.crmUrl" },
    create: { key: "modules.crmUrl", value: JSON.stringify(CRM_URL) },
    update: { value: JSON.stringify(CRM_URL) },
  });
  if (res.count) console.log(`CRM Corporativo ahora abre ${CRM_URL}`);
}

/** Todo lo que el API alinea al arrancar */
export async function startupSync() {
  try {
    await syncRoleMatrix();
    await syncInventory();
    await applyModuleLayout();
    await removeWhatsAppRecipients();
    await updateCrmLink();
  } catch (err) {
    console.error("No se pudo sincronizar la matriz de roles / inventario:", err);
  }
}
