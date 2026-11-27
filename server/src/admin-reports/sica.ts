/**
 * Reportes administrativos · consumo telefónico a partir de la API de grabaciones de SICA.
 *
 * - El worker descarga SICA día por día, suma las llamadas en memoria y guarda solo el resumen diario
 *   (SicaUsage para el costo, SicaAgentDay para las horas por asesor). No se guarda cada llamada.
 *   Hoy y ayer se vuelven a descargar en cada ciclo; los días anteriores quedan cerrados (SicaDay.final).
 * - Además guarda aparte las llamadas a números de clientes con venta (SicaSaleCall) para el Seguimiento BO.
 * - El coste se calcula al consultar, con las tarifas vigentes por operador (troncal), en soles por minuto.
 */
import { z } from "zod";
import { env } from "../lib/env.js";
import { prisma } from "../lib/prisma.js";
import { decryptPassword, encryptPassword } from "../lib/vault.js";
import { limaToday } from "../reports/time.js";
import { salePhones } from "./bo.js";

const CONFIG_KEY = "sica.config";
const RATES_KEY = "sica.rates";
const STATE_KEY = "sica.state";
const REQUEST_KEY = "sica.syncRequest";

/** Primer día que se descarga si no se configuró otro */
const DEFAULT_FROM = "2026-11-01";
/** Días por ciclo del worker (la carga del histórico se reparte en varios ciclos) */
const DAYS_PER_CYCLE = 8;

// ── Ajustes guardados ──

async function readSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await prisma.setting.findUnique({ where: { key } });
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

const writeSetting = (key: string, value: unknown) =>
  prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });

type StoredConfig = { url?: string; tokenEnc?: string | null; from?: string; campaignId?: number };

export async function getSicaConfig() {
  const s = await readSetting<StoredConfig>(CONFIG_KEY, {});
  return {
    url: s.url || env.sica.url,
    token: decryptPassword(s.tokenEnc) ?? env.sica.token,
    from: s.from || DEFAULT_FROM,
    // SICA exige un campaignId aunque se pidan todas las campañas
    campaignId: s.campaignId ?? 3493,
  };
}

export async function publicSicaConfig() {
  const c = await getSicaConfig();
  return { url: c.url, tokenSet: !!c.token, from: c.from };
}

export const sicaConfigInput = z.object({
  url: z.string().trim().url("URL de SICA inválida").optional(),
  /** Vacío = no cambiar · null = borrar */
  token: z.string().trim().nullable().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (aaaa-mm-dd)").optional(),
});

export async function updateSicaConfig(raw: unknown) {
  const input = sicaConfigInput.parse(raw);
  const s = await readSetting<StoredConfig>(CONFIG_KEY, {});
  const next: StoredConfig = {
    ...s,
    url: input.url ?? s.url,
    tokenEnc: input.token === null ? null : input.token ? encryptPassword(input.token.replace(/\s+/g, "")) : s.tokenEnc,
    from: input.from ?? s.from,
  };
  await writeSetting(CONFIG_KEY, next);
  return publicSicaConfig();
}

// ── Tarifas por operador (soles por minuto) ──

/** País al que llama el operador: define qué números son móviles */
export type Country = "ES" | "PE";
export type Rate = { trunk: string; mobile: number; fixed: number; country?: Country };

const DEFAULT_RATES: Rate[] = [
  { trunk: "gino-1", mobile: 0.01, fixed: 0.0029 },
  { trunk: "Gino-2026", mobile: 0.01, fixed: 0.0029 },
  { trunk: "skynet", mobile: 0.05, fixed: 0.016 },
  { trunk: "itelvox-3295", mobile: 0.05, fixed: 0.012 },
  { trunk: "galcyon", mobile: 0.0722, fixed: 0.061 },
  { trunk: "galcyon-mascara", mobile: 0.0722, fixed: 0.061 },
  { trunk: "Gino-huandoy", mobile: 0.01, fixed: 0.0029 },
  { trunk: "hadesrandom", mobile: 0.015, fixed: 0.015 },
  { trunk: "hades1", mobile: 0.015, fixed: 0.015 },
  // Win Perú: US$ 0.0068 por minuto × 3.8
  { trunk: "dreamTeamAgent3", mobile: 0.02584, fixed: 0.02584, country: "PE" },
];

export const getRates = () => readSetting<Rate[]>(RATES_KEY, DEFAULT_RATES);

export const ratesInput = z
  .array(
    z.object({
      trunk: z.string().trim().min(1, "Falta el operador").max(80),
      mobile: z.number().min(0, "La tarifa no puede ser negativa").max(100),
      fixed: z.number().min(0, "La tarifa no puede ser negativa").max(100),
      country: z.enum(["ES", "PE"]).default("ES"),
    }),
  )
  .max(200)
  .refine((list) => new Set(list.map((r) => r.trunk.toLowerCase())).size === list.length, "Hay operadores repetidos");

export async function updateRates(raw: unknown) {
  const rates = ratesInput.parse(raw);
  await writeSetting(RATES_KEY, rates);
  return rates;
}

// ── Utilidades ──

/** Mayúsculas, sin tildes ni espacios dobles; quita el " 2" de usuarios duplicados (como en el panel BO) */
export function normName(s: unknown) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/ 2$/, "");
}

/** Primer dígito de los últimos 9 del número ("" si no llega a 9 dígitos) */
export function leadDigit(phone: unknown) {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length < 9 ? "" : d.slice(-9)[0]!;
}

/**
 * Móvil o fijo según el país del operador.
 *  España: 6 o 7 = móvil · 8 o 9 = fijo.  Perú: 9 = móvil (celular de 9 dígitos) · 1 a 8 = fijo.
 */
export function phoneType(lead: string, country: Country = "ES"): "MOVIL" | "FIJO" | "OTRO" {
  if (!lead) return "OTRO";
  if (country === "PE") return lead === "9" ? "MOVIL" : lead === "0" ? "OTRO" : "FIJO";
  return lead === "6" || lead === "7" ? "MOVIL" : lead === "8" || lead === "9" ? "FIJO" : "OTRO";
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ── Descarga de SICA ──

type SicaRow = {
  RecordingAsteriskDate?: string;
  CampaignName?: string;
  UserName?: string | null;
  TrunkContext?: string | null;
  CallType?: string | null;
  Duration?: number | string | null;
  Phone?: string | null;
  ResultName?: string | null;
};

/** "dd/MM/yyyy HH:mm:ss" de SICA (hora de Lima) → "aaaa-mm-ddThh:mm:ss" */
function sicaTime(v: unknown) {
  const m = String(v ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}:\d{2}:\d{2})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}T${m[4]}` : null;
}

async function fetchSicaDay(day: string) {
  const cfg = await getSicaConfig();
  if (!cfg.token) throw new Error("Falta el token de SICA: cárgalo en Reportes administrativos → Conexión.");
  const [y, m, d] = day.split("-");
  const date = `${d}/${m}/${y}`;
  let lastErr: Error | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(cfg.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.token}` },
        body: JSON.stringify({
          campaignId: cfg.campaignId,
          startDate: date,
          endDate: date,
          requestUserId: 0,
          durationMoreThan0: true,
          worked: false,
          callType: null,
          userIds: null,
          allCampaigns: true,
        }),
        signal: AbortSignal.timeout(180_000),
      });
      if (res.status === 401 || res.status === 403) throw Object.assign(new Error(`SICA rechazó el token (HTTP ${res.status})`), { fatal: true });
      if (!res.ok) throw new Error(`SICA respondió HTTP ${res.status}`);
      const data = (await res.json()) as unknown;
      return Array.isArray(data) ? (data as SicaRow[]) : [];
    } catch (err) {
      lastErr = err as Error;
      if ((err as { fatal?: boolean }).fatal) break;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  throw lastErr ?? new Error("No se pudo consultar SICA");
}

/**
 * Descarga un día y reemplaza su resumen. Las llamadas se suman en memoria y se descartan:
 * solo se guardan los totales que usan el Reporte de consumo (SicaUsage) y el Dashboard de ventas (SicaAgentDay).
 */
async function syncDay(day: string, final: boolean, phones: Set<string>) {
  const rows = await fetchSicaDay(day);
  const saleCalls: { day: string; at: string; phone: string; userName: string; campaign: string; trunk: string; callType: string; duration: number; result: string }[] = [];
  const usage = new Map<string, { day: string; campaign: string; trunk: string; lead: string; manual: boolean; short: boolean; calls: number; seconds: number; billMin: number }>();
  const agents = new Map<string, { day: string; userName: string; campaign: string; calls: number; seconds: number; longCalls: number }>();
  let total = 0;
  for (const c of rows) {
    const duration = Number(c.Duration) || 0;
    if (duration <= 0) continue;
    total++;
    const campaign = String(c.CampaignName ?? "").trim() || "(sin campaña)";
    const trunk = String(c.TrunkContext ?? "").trim() || "(sin troncal)";
    const lead = leadDigit(c.Phone);
    // Predictivo incluye el progresivo: todo lo que no marca una persona
    const manual = String(c.CallType ?? "").trim() === "Manual";
    const short = duration < 60;
    const uk = `${campaign}|${trunk}|${lead}|${manual}|${short}`;
    const u = usage.get(uk) ?? { day, campaign, trunk, lead, manual, short, calls: 0, seconds: 0, billMin: 0 };
    u.calls++;
    u.seconds += duration;
    u.billMin += Math.ceil(duration / 60);
    usage.set(uk, u);
    const user = normName(c.UserName);
    const phone = String(c.Phone ?? "").replace(/\D/g, "").slice(-9);
    const at = phones.has(phone) ? sicaTime(c.RecordingAsteriskDate) : null;
    if (at) {
      saleCalls.push({
        day,
        at,
        phone,
        userName: user,
        campaign,
        trunk: String(c.TrunkContext ?? "").trim(),
        callType: String(c.CallType ?? "").trim(),
        duration,
        result: String(c.ResultName ?? "").trim(),
      });
    }
    if (user) {
      const ak = `${user}|${campaign}`;
      const a = agents.get(ak) ?? { day, userName: user, campaign, calls: 0, seconds: 0, longCalls: 0 };
      a.calls++;
      a.seconds += duration;
      if (duration >= 60) a.longCalls++;
      agents.set(ak, a);
    }
  }
  await prisma.$transaction(
    async (tx) => {
      await tx.sicaUsage.deleteMany({ where: { day } });
      await tx.sicaAgentDay.deleteMany({ where: { day } });
      await tx.sicaSaleCall.deleteMany({ where: { day } });
      if (saleCalls.length) await tx.sicaSaleCall.createMany({ data: saleCalls });
      if (usage.size) await tx.sicaUsage.createMany({ data: [...usage.values()] });
      if (agents.size) await tx.sicaAgentDay.createMany({ data: [...agents.values()] });
      await tx.sicaDay.upsert({ where: { day }, create: { day, calls: total, final }, update: { calls: total, final } });
    },
    { timeout: 120_000 },
  );
  return { total, saleCalls: saleCalls.length };
}

/**
 * Sube cuando SICA debe volver a bajar todo el histórico para llenar datos nuevos
 * (2 = llamadas a clientes con venta para el Seguimiento BO).
 */
const DATA_VERSION = 3;

export type SyncState = { dataVersion?: number; at?: string; ok?: boolean; error?: string | null; days?: number; pending?: boolean; reviewedDay?: string };

/** Días cerrados que se vuelven a revisar una vez al día (SICA a veces registra llamadas con retraso) */
const REVIEW_DAYS = 7;

/**
 * Un ciclo de sincronización: días pendientes del histórico (hasta DAYS_PER_CYCLE) y luego ayer y hoy.
 * Devuelve si quedaron días del histórico por bajar.
 */
export async function syncSica(log: (msg: string) => void = () => undefined) {
  const cfg = await getSicaConfig();
  const state = await readSetting<SyncState>(STATE_KEY, {});
  if (!cfg.token) {
    await writeSetting(STATE_KEY, { ...state, at: new Date().toISOString(), ok: false, error: "Falta el token de SICA" });
    return;
  }
  if (state.dataVersion !== DATA_VERSION) {
    // Se marcan los días cerrados como pendientes: el histórico se vuelve a bajar por tandas con los datos nuevos
    await prisma.sicaDay.updateMany({ where: { final: true }, data: { final: false } });
    state.dataVersion = DATA_VERSION;
    await writeSetting(STATE_KEY, state);
    log("SICA: se vuelve a bajar el histórico para el Seguimiento BO");
  }
  const today = limaToday();
  const yesterday = addDays(today, -1);
  const phones = await salePhones();
  // Sin los números del CRM todavía (primer arranque), el histórico se guardaría sin las llamadas a clientes:
  // se espera a que el worker cargue las ventas y mientras tanto solo se actualizan hoy y ayer
  const waitCrm = phones.size === 0;
  if (waitCrm) log("SICA: esperando los números de clientes del CRM para bajar el histórico");
  const done = new Set((await prisma.sicaDay.findMany({ where: { final: true }, select: { day: true } })).map((d) => d.day));
  const missing: string[] = [];
  for (let d = cfg.from; d < yesterday; d = addDays(d, 1)) if (!done.has(d)) missing.push(d);
  // Lo más reciente primero: el mes en curso aparece completo antes
  missing.reverse();
  const batch = waitCrm ? [] : missing.slice(0, DAYS_PER_CYCLE);
  // Repaso diario: una vez por día se vuelven a bajar los 7 días anteriores a ayer (ya cerrados)
  const review: string[] = [];
  if (!waitCrm && !missing.length && state.reviewedDay !== today) {
    for (let i = 2; i <= REVIEW_DAYS + 1; i++) {
      const d = addDays(today, -i);
      if (d >= cfg.from) review.push(d);
    }
  }
  let synced = 0;
  try {
    for (const day of [today, yesterday, ...batch, ...review]) {
      if (day < cfg.from) continue;
      const n = await syncDay(day, day < yesterday, phones);
      synced++;
      log(`SICA ${day}: ${n.total} llamadas · ${n.saleCalls} a clientes con venta`);
    }
    if (review.length) log(`SICA: repaso diario de ${review.length} días cerrados`);
    await writeSetting(STATE_KEY, {
      ...state,
      at: new Date().toISOString(),
      ok: true,
      error: null,
      days: synced,
      pending: missing.length > batch.length,
      reviewedDay: review.length ? today : state.reviewedDay,
    });
  } catch (err) {
    await writeSetting(STATE_KEY, { ...state, at: new Date().toISOString(), ok: false, error: (err as Error).message, days: synced });
    throw err;
  }
  return missing.length > batch.length;
}

// ── Pedido manual de sincronización (el portal lo pide, el worker lo atiende) ──

export const requestSync = () => writeSetting(REQUEST_KEY, { at: new Date().toISOString() });

export async function takeSyncRequest() {
  const row = await prisma.setting.findUnique({ where: { key: REQUEST_KEY } });
  if (!row) return false;
  await prisma.setting.delete({ where: { key: REQUEST_KEY } }).catch(() => undefined);
  return true;
}

// ── Reporte de consumo ──

type Stats = {
  calls: number;
  /** segundos por tipo de número */
  secMobile: number;
  secFixed: number;
  secOther: number;
  /** coste por segundo exacto y redondeando cada llamada al minuto */
  costSec: { mobile: number; fixed: number };
  costMin: { mobile: number; fixed: number };
  /** segundos sin tarifa (operador sin tarifa o número que no es móvil ni fijo) */
  secNoRate: number;
};

const emptyStats = (): Stats => ({ calls: 0, secMobile: 0, secFixed: 0, secOther: 0, costSec: { mobile: 0, fixed: 0 }, costMin: { mobile: 0, fixed: 0 }, secNoRate: 0 });

function addStats(a: Stats, b: Stats) {
  a.calls += b.calls;
  a.secMobile += b.secMobile;
  a.secFixed += b.secFixed;
  a.secOther += b.secOther;
  a.costSec.mobile += b.costSec.mobile;
  a.costSec.fixed += b.costSec.fixed;
  a.costMin.mobile += b.costMin.mobile;
  a.costMin.fixed += b.costMin.fixed;
  a.secNoRate += b.secNoRate;
}

type Node = Stats & { name: string };

/** Partes del coste: tipo de marcación y duración. Cada par suma el total de su fila. */
type Parts = { predictive: Stats; manual: Stats; short: Stats; long: Stats };
const emptyParts = (): Parts => ({ predictive: emptyStats(), manual: emptyStats(), short: emptyStats(), long: emptyStats() });
function addParts(p: Parts, s: Stats, manual: boolean, short: boolean) {
  addStats(manual ? p.manual : p.predictive, s);
  addStats(short ? p.short : p.long, s);
}

export async function consumptionReport(month: string) {
  const [rates, state, monthsRaw] = await Promise.all([
    getRates(),
    readSetting<SyncState>(STATE_KEY, {}),
    prisma.sicaDay.findMany({ select: { day: true, calls: true }, orderBy: { day: "desc" } }),
  ]);
  const rateOf = new Map(rates.map((r) => [r.trunk.toLowerCase(), r]));

  // Suma del resumen diario del mes. Predictivo incluye el progresivo; corta = menos de 60 s.
  const groups = await prisma.sicaUsage.groupBy({
    by: ["campaign", "trunk", "lead", "manual", "short"],
    where: { day: { gte: `${month}-01`, lte: `${month}-31` } },
    _sum: { calls: true, seconds: true, billMin: true },
  });

  const total: Stats & { parts: Parts } = { ...emptyStats(), parts: emptyParts() };
  const campaigns = new Map<string, Node & { parts: Parts }>();
  const trunks = new Map<string, Node & { hasRate: boolean; rate: Rate | null }>();

  for (const g of groups) {
    const sec = g._sum.seconds ?? 0;
    const bill = g._sum.billMin ?? 0;
    const s = emptyStats();
    s.calls = g._sum.calls ?? 0;
    const rate = rateOf.get(g.trunk.toLowerCase());
    const type = phoneType(g.lead, rate?.country);
    if (type === "MOVIL") s.secMobile = sec;
    else if (type === "FIJO") s.secFixed = sec;
    else s.secOther = sec;
    if (rate && type !== "OTRO") {
      const perMin = type === "MOVIL" ? rate.mobile : rate.fixed;
      const key = type === "MOVIL" ? "mobile" : "fixed";
      s.costSec[key] = (sec / 60) * perMin;
      s.costMin[key] = bill * perMin;
    } else s.secNoRate = sec;

    addStats(total, s);
    addParts(total.parts, s, g.manual, g.short);

    let c = campaigns.get(g.campaign);
    if (!c) campaigns.set(g.campaign, (c = { name: g.campaign, ...emptyStats(), parts: emptyParts() }));
    addStats(c, s);
    addParts(c.parts, s, g.manual, g.short);

    let t = trunks.get(g.trunk);
    if (!t) trunks.set(g.trunk, (t = { name: g.trunk, ...emptyStats(), hasRate: !!rate, rate: rate ?? null }));
    addStats(t, s);
  }

  const cost = (x: Stats) => x.costSec.mobile + x.costSec.fixed;
  const byCost = <T extends Stats>(list: T[]) => list.sort((a, b) => cost(b) - cost(a) || b.calls - a.calls);

  const days = monthsRaw.filter((d) => d.day.startsWith(month));
  return {
    month,
    months: [...new Set([limaToday().slice(0, 7), ...monthsRaw.map((d) => d.day.slice(0, 7))])].sort().reverse(),
    coverage: { days: days.length, from: days.at(-1)?.day ?? null, to: days[0]?.day ?? null },
    sync: state,
    total,
    campaigns: byCost([...campaigns.values()]),
    trunks: byCost([...trunks.values()]),
  };
}
