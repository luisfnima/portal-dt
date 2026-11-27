/**
 * Sincroniza las fichas de venta del CRM (/api/export/sales) a la tabla CrmSale.
 *  - Cada 5 min: ventas de los últimos 90 días (los estados cambian en ese tramo).
 *  - Cada 6 h: todo el histórico (por si se corrige algo antiguo).
 * Solo se guarda lo que usa el dashboard (no se copian datos bancarios ni direcciones).
 */
import { prisma } from "../lib/prisma.js";
import { getIntegrations } from "../reports/config.js";
import { limaDay } from "../reports/time.js";
import { campaignKeyOf, displayName, normKey, supervisorOf } from "./rules.js";

const STATE_KEY = "sales.sync";
const RECENT_DAYS = 90;
const FULL_EVERY_MS = 6 * 3600_000;

type Row = Record<string, unknown>;

const str = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v).trim();
  return s && s !== "-" ? s : null;
};
/** Campos del CRM con números del cliente y la etiqueta con que se muestran (igual que el panel BO del Apps Script) */
const PHONE_FIELDS: [RegExp, string][] = [
  [/^cliente_m_de_contacto$/, "Contacto"],
  [/^numero_cliente$/, "Cliente"],
  [/^numero$/, "Línea"],
  [/^fijo_numero_a_portar$/, "Fijo a portar"],
  [/^fijo_numero_asignado$/, "Fijo asignado"],
  [/^movil_principal_telefono_movil$/, "Móvil"],
  [/^movil_principal_numero_a_portar_movil_principal$/, "Móvil a portar"],
  [/^movil_principal_numero_asignado$/, "Móvil asignado"],
  [/^linea_(\d)_telefono_movil$/, "Línea $1"],
  [/^linea_(\d)_numero_a_portar$/, "Línea $1 a portar"],
  [/^linea_(\d)_numero_asignado$/, "Línea $1 asignada"],
];

/** Números del cliente: últimos 9 dígitos (empiezan con 6, 7, 8 o 9) → etiqueta */
function phonesOf(r: Row) {
  const out: Record<string, string> = {};
  for (const k of Object.keys(r)) {
    for (const [re, label] of PHONE_FIELDS) {
      const m = k.match(re);
      if (!m) continue;
      const d = String(r[k] ?? "").replace(/\D/g, "").slice(-9);
      if (d.length === 9 && /^[6789]/.test(d) && !out[d]) out[d] = label.replace("$1", m[1] ?? "");
    }
  }
  return Object.keys(out).length ? out : undefined;
}

const dayOf = (v: unknown) => {
  const m = String(v ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = Number(m[1]);
  return y >= 2023 && y <= 2030 ? m[0] : null;
};

function mapRow(r: Row) {
  const saleAt = new Date(String(r.sale_date));
  if (Number.isNaN(saleAt.getTime())) return null;
  const day = limaDay(saleAt);
  const agentRaw = displayName(r.agent);
  const supervisorKey = supervisorOf(r.supervisor);
  return {
    id: Number(r.id),
    saleAt,
    day,
    month: day.slice(0, 7),
    campaign: String(r.campaign ?? "").trim() || "Sin campaña",
    campaignKey: campaignKeyOf(r.campaign),
    agentId: r.agent_id ? Number(r.agent_id) : null,
    agent: agentRaw,
    agentKey: normKey(r.agent) || "SIN ASIGNAR",
    supervisor: displayName(r.supervisor),
    supervisorKey,
    status: String(r.status ?? r.estado_venta ?? "").trim().toUpperCase() || "SIN ESTADO",
    company: str(r.producto_compania ?? r.compania),
    client: str(r.cliente_nombre_del_cliente ?? r.nombre_del_cliente ?? r.nombre_cliente ?? r.nombres),
    clientDoc: str(r.cliente_nro_de_documento ?? r.nro_de_documento ?? r.documento_identidad ?? r.dni),
    fideStatus: str(r.fidelizacion_estado),
    fideBo: str(r.fidelizacion_bo),
    fideAt: str(r.fidelizacion_estado_fecha),
    contraStatus: str(r.contraoferta_estado),
    contraBo: str(r.contraoferta_bo),
    contraAt: str(r.contraoferta_estado_fecha),
    subStatus: str(r.cabecera_subestado),
    cancelReason: str(r.cabecera_motivo_cancelacion),
    cancelDay: dayOf(r.cabecera_fecha_de_cancelacion ?? r.fecha_cancelacion),
    successDay: dayOf(r.cabecera_f_instalacion ?? r.fecha_entrega ?? r.fecha_de_instalacion ?? r.activation_date),
    audioUrl: [r.audio_venta, r.audio].map(str).find((u) => u && /^https:\/\//.test(u)) ?? null,
    phones: phonesOf(r),
    crmUpdatedAt: new Date(String(r.updated_at ?? r.sale_date)),
  };
}

async function fetchPage(url: URL, apiKey: string) {
  const res = await fetch(url, { headers: { "x-api-key": apiKey, Accept: "application/json" }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`El CRM respondió ${res.status} ${res.statusText}`);
  return (await res.json()) as { total?: number; data?: Row[] };
}

/** Sube cuando se agregan campos: obliga a una carga completa para llenarlos en las fichas antiguas */
const FIELDS_VERSION = 2;

type State = { fieldsVersion?: number; lastFull?: number; at?: string; ok?: boolean; error?: string | null; rows?: number; total?: number };

async function readState(): Promise<State> {
  const row = await prisma.setting.findUnique({ where: { key: STATE_KEY } });
  try {
    return row ? (JSON.parse(row.value) as State) : {};
  } catch {
    return {};
  }
}
const writeState = (s: State) => prisma.setting.upsert({ where: { key: STATE_KEY }, create: { key: STATE_KEY, value: JSON.stringify(s) }, update: { value: JSON.stringify(s) } });
export const salesSyncState = readState;

export async function syncSales(log: (m: string) => void = () => undefined, force = false) {
  const { crm } = await getIntegrations();
  const state = await readState();
  if (!crm.apiKey) {
    await writeState({ ...state, at: new Date().toISOString(), ok: false, error: "Falta la API key del CRM" });
    return;
  }
  const full = force || state.fieldsVersion !== FIELDS_VERSION || !state.lastFull || Date.now() - state.lastFull >= FULL_EVERY_MS;
  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  try {
    const rows: ReturnType<typeof mapRow>[] = [];
    let offset = 0;
    let total = 0;
    for (let page = 0; page < 100; page++) {
      const url = new URL(crm.exportUrl);
      url.searchParams.set("company_id", String(crm.companyId));
      url.searchParams.set("limit", "5000");
      url.searchParams.set("offset", String(offset));
      if (!full) url.searchParams.set("start_date", since);
      const json = await fetchPage(url, crm.apiKey);
      if (page === 0) total = Number(json.total) || 0;
      const data = Array.isArray(json.data) ? json.data : [];
      if (!data.length) break;
      for (const r of data) rows.push(mapRow(r));
      offset += data.length;
      if (total && offset >= total) break;
    }
    const valid = rows.filter((r): r is NonNullable<typeof r> => !!r && Number.isFinite(r.id));
    // Reemplazo por id en lotes: borra y vuelve a crear (más simple y rápido que un upsert por fila)
    for (let i = 0; i < valid.length; i += 2000) {
      const batch = valid.slice(i, i + 2000);
      await prisma.$transaction([prisma.crmSale.deleteMany({ where: { id: { in: batch.map((b) => b.id) } } }), prisma.crmSale.createMany({ data: batch })]);
    }
    // En la carga completa, las fichas que ya no existen en el CRM se eliminan
    if (full && valid.length && valid.length >= total) {
      const ids = new Set(valid.map((v) => v.id));
      const existing = await prisma.crmSale.findMany({ select: { id: true } });
      const gone = existing.filter((e) => !ids.has(e.id)).map((e) => e.id);
      if (gone.length) await prisma.crmSale.deleteMany({ where: { id: { in: gone } } });
    }
    await writeState({ fieldsVersion: full ? FIELDS_VERSION : state.fieldsVersion, lastFull: full ? Date.now() : state.lastFull, at: new Date().toISOString(), ok: true, error: null, rows: valid.length, total });
    log(`Ventas CRM: ${valid.length} fichas sincronizadas (${full ? "completa" : `desde ${since}`})`);
  } catch (err) {
    await writeState({ ...state, at: new Date().toISOString(), ok: false, error: (err as Error).message });
    throw err;
  }
}
