/**
 * Indicadores del Dashboard de ventas. Cada ficha del CRM es una venta.
 *  - Éxito: estado final positivo de su campaña (INSTALADO / ENTREGADO / ACTIVO…).
 *  - Cancelada: CANCELADO o BAJA. "Abierta": todo lo demás (aún en curso).
 *  - Proyección: ritmo por día hábil (lun-vie) × días hábiles del mes.
 *  - Calidad: la cancelación se compara entre ventas "maduras" (≥ 30 días) para no castigar el mes en curso.
 */
import type { CrmSale, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { limaToday } from "../reports/time.js";
import { consumptionReport } from "../admin-reports/sica.js";
import {
  ADVISOR_CANCEL_DAYS,
  CAMPAIGNS,
  MATURE_DAYS,
  SITES,
  campaignKeyOf,
  isCancelled,
  isSuccess,
  normKey,
  personLabel,
  supervisorLabel,
  type CampaignKey,
} from "./rules.js";

export type Filters = { campaigns: string[]; supervisors: string[] };

const where = (f: Filters, extra: Prisma.CrmSaleWhereInput = {}): Prisma.CrmSaleWhereInput => ({
  ...extra,
  ...(f.campaigns.length ? { campaignKey: { in: f.campaigns } } : {}),
  ...(f.supervisors.length ? { supervisorKey: { in: f.supervisors } } : {}),
});

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const isWeekday = (day: string) => {
  const w = new Date(`${day}T12:00:00Z`).getUTCDay();
  return w !== 0 && w !== 6;
};
const monthStart = (m: string) => `${m}-01`;
const monthEnd = (m: string) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
};
const prevMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7);
};
function businessDays(from: string, to: string) {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (isWeekday(d)) n++;
  return n;
}
const pct = (a: number, b: number) => (b ? a / b : null);

type Tally = { sales: number; success: number; cancelled: number; open: number };
const emptyTally = (): Tally => ({ sales: 0, success: 0, cancelled: 0, open: 0 });
function tally(t: Tally, s: Pick<CrmSale, "campaignKey" | "status">) {
  t.sales++;
  if (isSuccess(s.campaignKey, s.status)) t.success++;
  else if (isCancelled(s.status)) t.cancelled++;
  else t.open++;
}
const rates = (t: Tally) => ({ ...t, successRate: pct(t.success, t.sales), cancelRate: pct(t.cancelled, t.sales) });

const campaignLabel = (k: string) => CAMPAIGNS[k as CampaignKey]?.label ?? k;

// ── Metadatos para los filtros ──

export async function meta() {
  const today = limaToday();
  const [campaigns, supervisors, months, lastSale] = await Promise.all([
    prisma.crmSale.groupBy({ by: ["campaignKey"], where: { day: { gte: addDays(today, -120) } }, _count: { _all: true } }),
    prisma.crmSale.groupBy({ by: ["supervisorKey"], where: { day: { gte: addDays(today, -120) } }, _count: { _all: true } }),
    prisma.crmSale.groupBy({ by: ["month"], where: { day: { gte: "2025-01-01" } } }),
    prisma.crmSale.findFirst({ orderBy: { saleAt: "desc" }, select: { saleAt: true } }),
  ]);
  return {
    today,
    lastSaleAt: lastSale?.saleAt ?? null,
    campaigns: campaigns.sort((a, b) => b._count._all - a._count._all).map((c) => ({ key: c.campaignKey, label: campaignLabel(c.campaignKey), sales: c._count._all })),
    supervisors: supervisors
      .filter((s) => s.supervisorKey !== "SIN SUPERVISOR")
      .sort((a, b) => b._count._all - a._count._all)
      .map((s) => ({ key: s.supervisorKey, label: supervisorLabel(s.supervisorKey), sales: s._count._all })),
    months: months.map((m) => m.month).sort().reverse(),
  };
}

// ── Resumen del mes (vista ejecutiva) ──

export async function monthSummary(month: string, f: Filters) {
  const today = limaToday();
  const from = monthStart(month);
  const to = monthEnd(month);
  const cutoff = today < to ? today : to;
  const isCurrent = today >= from && today <= to;
  // Mes anterior hasta el mismo día del mes (comparación justa)
  const pm = prevMonth(month);
  const dayOfMonth = Number(cutoff.slice(8, 10));
  const pmTo = `${pm}-${String(Math.min(dayOfMonth, Number(monthEnd(pm).slice(8, 10)))).padStart(2, "0")}`;

  const [sales, prev, targets] = await Promise.all([
    prisma.crmSale.findMany({ where: where(f, { day: { gte: from, lte: to } }), select: { day: true, campaignKey: true, supervisorKey: true, agentKey: true, status: true } }),
    prisma.crmSale.findMany({ where: where(f, { day: { gte: monthStart(pm), lte: pmTo } }), select: { campaignKey: true, status: true } }),
    prisma.salesTarget.findMany({ where: { month, ...(f.campaigns.length ? { campaignKey: { in: f.campaigns } } : {}) } }),
  ]);
  const targetRows = f.supervisors.length ? targets.filter((t) => f.supervisors.includes(t.supervisor)) : targets;

  const total = emptyTally();
  const prevTotal = emptyTally();
  const byCampaign = new Map<string, Tally>();
  const bySupervisor = new Map<string, Tally & { campaigns: Set<string> }>();
  const byDay = new Map<string, Tally>();
  for (const s of sales) {
    tally(total, s);
    if (!byCampaign.has(s.campaignKey)) byCampaign.set(s.campaignKey, emptyTally());
    tally(byCampaign.get(s.campaignKey)!, s);
    if (!bySupervisor.has(s.supervisorKey)) bySupervisor.set(s.supervisorKey, { ...emptyTally(), campaigns: new Set() });
    const sv = bySupervisor.get(s.supervisorKey)!;
    tally(sv, s);
    sv.campaigns.add(s.campaignKey);
    if (!byDay.has(s.day)) byDay.set(s.day, emptyTally());
    tally(byDay.get(s.day)!, s);
  }
  for (const s of prev) tally(prevTotal, s);

  const bdTotal = businessDays(from, to);
  const bdElapsed = Math.max(1, businessDays(from, cutoff));
  const factor = isCurrent ? bdTotal / bdElapsed : 1;
  const target = targetRows.reduce((a, t) => ({ brutas: a.brutas + t.brutas, instaladas: a.instaladas + t.instaladas }), { brutas: 0, instaladas: 0 });
  const targetBy = (pick: (t: (typeof targetRows)[number]) => string) => {
    const m = new Map<string, { brutas: number; instaladas: number }>();
    for (const t of targetRows) {
      const k = pick(t);
      const cur = m.get(k) ?? { brutas: 0, instaladas: 0 };
      cur.brutas += t.brutas;
      cur.instaladas += t.instaladas;
      m.set(k, cur);
    }
    return m;
  };
  const tCamp = targetBy((t) => t.campaignKey);
  const tSup = targetBy((t) => t.supervisor);

  const row = (key: string, label: string, t: Tally, tg?: { brutas: number; instaladas: number }) => ({
    key,
    label,
    ...rates(t),
    projection: Math.round(t.sales * factor),
    target: tg?.brutas ?? 0,
    targetSuccess: tg?.instaladas ?? 0,
    attainment: tg?.brutas ? t.sales / tg.brutas : null,
  });

  const days: { day: string; sales: number; success: number; cancelled: number; business: boolean }[] = [];
  for (let d = from; d <= cutoff; d = addDays(d, 1)) {
    const t = byDay.get(d) ?? emptyTally();
    days.push({ day: d, sales: t.sales, success: t.success, cancelled: t.cancelled, business: isWeekday(d) });
  }

  return {
    month,
    cutoff,
    isCurrent,
    businessDays: { total: bdTotal, elapsed: isCurrent ? bdElapsed : bdTotal, remaining: isCurrent ? bdTotal - bdElapsed : 0 },
    total: { ...rates(total), projection: Math.round(total.sales * factor), projectionSuccess: Math.round(total.success * factor), target: target.brutas, targetSuccess: target.instaladas },
    previous: { month: pm, to: pmTo, ...rates(prevTotal) },
    byCampaign: [...byCampaign].map(([k, t]) => row(k, campaignLabel(k), t, tCamp.get(k))).sort((a, b) => b.sales - a.sales),
    bySupervisor: [...bySupervisor]
      .map(([k, t]) => ({ ...row(k, supervisorLabel(k), t, tSup.get(k)), campaigns: [...t.campaigns].map(campaignLabel) }))
      .sort((a, b) => b.sales - a.sales),
    days,
    activeAgents: new Set(sales.map((s) => s.agentKey)).size,
  };
}

// ── Hoy ──

export async function today(day: string, f: Filters) {
  const weekAgo = addDays(day, -7);
  const [sales, lastWeek, recent] = await Promise.all([
    prisma.crmSale.findMany({ where: where(f, { day }), orderBy: { saleAt: "asc" } }),
    prisma.crmSale.findMany({ where: where(f, { day: weekAgo }), select: { saleAt: true } }),
    // Asesores que vendieron en los últimos 30 días: los que hoy no venden aparecen como "sin venta"
    prisma.crmSale.groupBy({ by: ["agentKey", "campaignKey", "supervisorKey"], where: where(f, { day: { gte: addDays(day, -30), lt: day } }), _count: { _all: true } }),
  ]);
  const hourOf = (d: Date) => Number(new Date(d.getTime() - 5 * 3600_000).toISOString().slice(11, 13));
  const nowHour = day === limaToday() ? hourOf(new Date()) : 23;
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, sales: 0, lastWeek: 0 }));
  for (const s of sales) hours[hourOf(s.saleAt)]!.sales++;
  for (const s of lastWeek) hours[hourOf(s.saleAt)]!.lastWeek++;
  const lastWeekToNow = lastWeek.filter((s) => hourOf(s.saleAt) <= nowHour).length;

  type Agent = { key: string; label: string; sales: number; cancelled: number; last: Date | null; items: typeof sales };
  const tree = new Map<string, Map<string, Map<string, Agent>>>();
  const total = emptyTally();
  for (const s of sales) {
    tally(total, s);
    const c = tree.get(s.campaignKey) ?? new Map();
    tree.set(s.campaignKey, c);
    const sv = c.get(s.supervisorKey) ?? new Map();
    c.set(s.supervisorKey, sv);
    const a: Agent = sv.get(s.agentKey) ?? { key: s.agentKey, label: personLabel(s.agentKey), sales: 0, cancelled: 0, last: null, items: [] };
    sv.set(s.agentKey, a);
    a.sales++;
    if (isCancelled(s.status)) a.cancelled++;
    a.last = s.saleAt;
    a.items.push(s);
  }
  const sold = new Set(sales.map((s) => s.agentKey));
  const idle = recent
    .filter((r) => !sold.has(r.agentKey))
    .reduce((m, r) => {
      const cur = m.get(r.agentKey);
      if (!cur || r._count._all > cur.recent) m.set(r.agentKey, { key: r.agentKey, label: personLabel(r.agentKey), campaign: campaignLabel(r.campaignKey), supervisor: supervisorLabel(r.supervisorKey), recent: r._count._all });
      return m;
    }, new Map<string, { key: string; label: string; campaign: string; supervisor: string; recent: number }>());

  const campaigns = [...tree].map(([ck, sups]) => {
    const supervisors = [...sups].map(([sk, agents]) => {
      const list = [...agents.values()].sort((a, b) => b.sales - a.sales);
      return { key: sk, label: supervisorLabel(sk), sales: list.reduce((a, x) => a + x.sales, 0), agents: list.map((a) => ({ ...a, items: a.items.map(saleCard) })) };
    });
    supervisors.sort((a, b) => b.sales - a.sales);
    return { key: ck, label: campaignLabel(ck), sales: supervisors.reduce((a, x) => a + x.sales, 0), supervisors };
  });
  campaigns.sort((a, b) => b.sales - a.sales);
  const allAgents = campaigns.flatMap((c) => c.supervisors.flatMap((s) => s.agents.map((a) => ({ ...a, campaign: c.label, supervisor: s.label }))));
  allAgents.sort((a, b) => b.sales - a.sales);

  // Objetivo del día por sede (si se cargó)
  const dailyTargets = await prisma.salesDailyTarget.findMany({ where: { day } });
  const tgt = new Map(dailyTargets.map((t) => [t.groupKey, t]));
  const groups = new Map<string, { group: string; site: string; supervisor: string; campaigns: string[]; sales: number; target: number; agents: number }>();
  for (const s of SITES) {
    const g = groups.get(s.group) ?? { group: s.group, site: s.site, supervisor: supervisorLabel(s.supervisor), campaigns: [], sales: 0, target: tgt.get(s.group)?.target ?? 0, agents: tgt.get(s.group)?.agents ?? 0 };
    g.campaigns.push(s.campaignLabel);
    g.sales += sales.filter((x) => x.supervisorKey === s.supervisor && x.campaignKey === s.campaignKey).length;
    groups.set(s.group, g);
  }

  return {
    day,
    nowHour,
    total: rates(total),
    lastWeek: { day: weekAgo, total: lastWeek.length, toNow: lastWeekToNow },
    hours,
    campaigns,
    top: allAgents.slice(0, 5).map((a) => ({ key: a.key, label: a.label, sales: a.sales, campaign: a.campaign, supervisor: a.supervisor })),
    activeAgents: sold.size,
    idle: [...idle.values()].sort((a, b) => b.recent - a.recent),
    sites: [...groups.values()],
  };
}

function saleCard(s: CrmSale) {
  return {
    id: s.id,
    at: s.saleAt,
    client: s.client,
    company: s.company,
    status: s.status,
    success: isSuccess(s.campaignKey, s.status),
    cancelled: isCancelled(s.status),
    fide: s.fideStatus,
    contra: s.contraStatus,
    cancelReason: s.cancelReason,
    audioUrl: s.audioUrl,
  };
}

// ── Calidad de venta ──

export async function quality(f: Filters, monthsBack = 6) {
  const today = limaToday();
  const from = monthStart(addDays(today, -31 * monthsBack).slice(0, 7));
  const sales = await prisma.crmSale.findMany({
    where: where(f, { day: { gte: from } }),
    select: { id: true, day: true, month: true, campaignKey: true, status: true, cancelDay: true, successDay: true, cancelReason: true, fideStatus: true, contraStatus: true, clientDoc: true, supervisor: true, supervisorKey: true, agentKey: true },
  });
  const matureLimit = addDays(today, -MATURE_DAYS);

  // Cohortes: cancelación por mes de venta, a los 30 días o más (comparables entre sí)
  const cohorts = new Map<string, Tally & { mature: Tally }>();
  for (const s of sales) {
    const c = cohorts.get(s.month) ?? { ...emptyTally(), mature: emptyTally() };
    cohorts.set(s.month, c);
    tally(c, s);
    if (s.day <= matureLimit) tally(c.mature, s);
  }

  const mature = sales.filter((s) => s.day <= matureLimit);
  const byCampaign = new Map<string, { t: Tally; adv: number; bo: number; noDate: number; succDays: number[]; cancelDays: number[]; succNoDate: number }>();
  for (const s of mature) {
    const c = byCampaign.get(s.campaignKey) ?? { t: emptyTally(), adv: 0, bo: 0, noDate: 0, succDays: [], cancelDays: [], succNoDate: 0 };
    byCampaign.set(s.campaignKey, c);
    tally(c.t, s);
    if (isCancelled(s.status)) {
      if (s.cancelDay && s.cancelDay >= s.day) {
        const d = diffDays(s.day, s.cancelDay);
        c.cancelDays.push(d);
        if (d <= ADVISOR_CANCEL_DAYS) c.adv++;
        else c.bo++;
      } else c.noDate++;
    }
    if (isSuccess(s.campaignKey, s.status)) {
      if (s.successDay && s.successDay >= s.day) c.succDays.push(diffDays(s.day, s.successDay));
      else c.succNoDate++;
    }
  }
  const median = (a: number[]) => {
    if (!a.length) return null;
    const s = [...a].sort((x, y) => x - y);
    return s[Math.floor(s.length / 2)]!;
  };

  // Motivos de cancelación (ventas maduras)
  const reasons = new Map<string, number>();
  for (const s of mature) if (isCancelled(s.status)) reasons.set(s.cancelReason ? normKey(s.cancelReason) : "SIN MOTIVO REGISTRADO", (reasons.get(s.cancelReason ? normKey(s.cancelReason) : "SIN MOTIVO REGISTRADO") ?? 0) + 1);

  // Efecto del seguimiento (solo telefonía, donde se hace fide y contra)
  const tel = mature.filter((s) => CAMPAIGNS[s.campaignKey as CampaignKey]?.kind === "telefonia");
  const ok = (v: string | null) => !!v && /\bOK\b/i.test(v);
  const seg = (fn: (s: (typeof tel)[number]) => boolean) => {
    const t = emptyTally();
    tel.filter(fn).forEach((s) => tally(t, s));
    return rates(t);
  };

  // Calidad de datos
  const dupKey = new Map<string, number>();
  for (const s of sales.filter((x) => CAMPAIGNS[x.campaignKey as CampaignKey]?.kind === "telefonia" && x.clientDoc)) {
    const k = `${normKey(s.clientDoc)}|${s.campaignKey}|${s.day}`;
    dupKey.set(k, (dupKey.get(k) ?? 0) + 1);
  }
  const reRegistered = [...dupKey.values()].filter((n) => n > 1).reduce((a, n) => a + n - 1, 0);
  const cancelledMature = mature.filter((s) => isCancelled(s.status));
  const variants = new Map<string, Set<string>>();
  for (const s of sales) {
    const v = variants.get(s.supervisorKey) ?? new Set<string>();
    v.add(s.supervisor);
    variants.set(s.supervisorKey, v);
  }

  return {
    from,
    matureLimit,
    cohorts: [...cohorts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([m, c]) => ({ month: m, ...rates(c), mature: rates(c.mature), isMature: monthEnd(m) <= matureLimit })),
    byCampaign: [...byCampaign]
      .map(([k, c]) => ({
        key: k,
        label: campaignLabel(k),
        ...rates(c.t),
        advisorCancels: c.adv,
        boCancels: c.bo,
        cancelsWithoutDate: c.noDate,
        medianDaysToSuccess: median(c.succDays),
        medianDaysToCancel: median(c.cancelDays),
        successWithoutDate: c.succNoDate,
      }))
      .sort((a, b) => b.sales - a.sales),
    reasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    followUp: tel.length
      ? {
          sales: tel.length,
          fideOk: seg((s) => ok(s.fideStatus)),
          fideNo: seg((s) => !ok(s.fideStatus)),
          contraOk: seg((s) => ok(s.contraStatus)),
          bothOk: seg((s) => ok(s.fideStatus) && ok(s.contraStatus)),
          none: seg((s) => !ok(s.fideStatus) && !ok(s.contraStatus)),
        }
      : null,
    dataQuality: {
      cancelledWithoutReason: cancelledMature.filter((s) => !s.cancelReason).length,
      cancelled: cancelledMature.length,
      reRegistered,
      supervisorVariants: [...variants].filter(([, v]) => v.size > 1).map(([k, v]) => ({ supervisor: supervisorLabel(k), variants: [...v] })),
      withoutSupervisor: sales.filter((s) => s.supervisorKey === "SIN SUPERVISOR").length,
    },
  };
}

// ── Personas (ranking + horas habladas de SICA) ──

export async function people(month: string, f: Filters) {
  const today = limaToday();
  const from = monthStart(month);
  const to = monthEnd(month);
  const cutoff = today < to ? today : to;
  const pm = prevMonth(month);
  const pmTo = `${pm}-${String(Math.min(Number(cutoff.slice(8, 10)), Number(monthEnd(pm).slice(8, 10)))).padStart(2, "0")}`;
  const [sales, prev, targets, excluded, sica] = await Promise.all([
    prisma.crmSale.findMany({ where: where(f, { day: { gte: from, lte: to } }), select: { day: true, agentKey: true, campaignKey: true, supervisorKey: true, status: true, cancelDay: true } }),
    prisma.crmSale.groupBy({ by: ["agentKey"], where: where(f, { day: { gte: monthStart(pm), lte: pmTo } }), _count: { _all: true } }),
    prisma.salesTarget.findMany({ where: { month } }),
    prisma.salesExcludedAgent.findMany(),
    prisma.sicaCall.groupBy({ by: ["userName"], where: { day: { gte: from, lte: to }, userName: { not: null } }, _count: { _all: true }, _sum: { duration: true } }),
  ]);
  const longCalls = await prisma.sicaCall.groupBy({ by: ["userName"], where: { day: { gte: from, lte: to }, userName: { not: null }, duration: { gte: 60 } }, _count: { _all: true } });
  const ex = new Set(excluded.map((e) => e.agentKey));
  const prevBy = new Map(prev.map((p) => [p.agentKey, p._count._all]));
  const sicaBy = new Map(sica.map((s) => [normKey(s.userName), { calls: s._count._all, hours: (s._sum.duration ?? 0) / 3600 }]));
  const longBy = new Map(longCalls.map((s) => [normKey(s.userName), s._count._all]));
  const targetBy = new Map<string, number>();
  for (const t of targets) targetBy.set(t.agentKey, (targetBy.get(t.agentKey) ?? 0) + t.brutas);

  type A = Tally & { key: string; campaigns: Map<string, number>; supervisors: Map<string, number>; days: Set<string>; advisorCancels: number };
  const agents = new Map<string, A>();
  for (const s of sales) {
    if (ex.has(s.agentKey)) continue;
    const a = agents.get(s.agentKey) ?? { ...emptyTally(), key: s.agentKey, campaigns: new Map(), supervisors: new Map(), days: new Set(), advisorCancels: 0 };
    agents.set(s.agentKey, a);
    tally(a, s);
    a.campaigns.set(s.campaignKey, (a.campaigns.get(s.campaignKey) ?? 0) + 1);
    a.supervisors.set(s.supervisorKey, (a.supervisors.get(s.supervisorKey) ?? 0) + 1);
    a.days.add(s.day);
    if (isCancelled(s.status) && s.cancelDay && s.cancelDay >= s.day && diffDays(s.day, s.cancelDay) <= ADVISOR_CANCEL_DAYS) a.advisorCancels++;
  }
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const rows = [...agents.values()].map((a) => {
    const s = sicaBy.get(a.key);
    const previous = prevBy.get(a.key) ?? 0;
    const target = targetBy.get(a.key) ?? 0;
    const perHour = s && s.hours >= 1 ? a.sales / s.hours : null;
    const flags: string[] = [];
    // En Renovación cada línea es una ficha (un pedido de 6 líneas son 6 ventas en minutos): el umbral es mayor
    const kind = CAMPAIGNS[top(a.campaigns) as CampaignKey]?.kind;
    const maxPerHour = kind === "renovacion" ? 12 : 3;
    if (perHour !== null && perHour > maxPerHour) flags.push("Muchas ventas para sus horas habladas en SICA: puede estar cargando ventas de otros o usar otro usuario");
    if (!s) flags.push("Sin usuario en SICA con ese nombre");
    if (a.sales >= 5 && a.cancelled / a.sales >= 0.6) flags.push("Más del 60% de sus ventas canceladas");
    return {
      key: a.key,
      label: personLabel(a.key),
      campaignKey: top(a.campaigns),
      campaign: campaignLabel(top(a.campaigns)),
      supervisor: supervisorLabel(top(a.supervisors)),
      ...rates(a),
      advisorCancels: a.advisorCancels,
      previous,
      growth: previous ? (a.sales - previous) / previous : null,
      target,
      attainment: target ? a.sales / target : null,
      daysWithSales: a.days.size,
      sicaHours: s ? Math.round(s.hours * 10) / 10 : null,
      sicaCalls: s?.calls ?? null,
      conversations: longBy.get(a.key) ?? null,
      salesPerHour: perHour,
      flags,
    };
  });
  rows.sort((a, b) => b.sales - a.sales || (a.cancelRate ?? 0) - (b.cancelRate ?? 0));
  return { month, cutoff, previous: { month: pm, to: pmTo }, agents: rows };
}

// ── Eficiencia (coste telefónico de SICA por venta) ──

export async function efficiency(month: string, f: Filters) {
  const from = monthStart(month);
  const to = monthEnd(month);
  const [cons, sales, sicaUsers] = await Promise.all([
    consumptionReport(month),
    prisma.crmSale.findMany({ where: where(f, { day: { gte: from, lte: to } }), select: { agentKey: true, campaignKey: true, status: true } }),
    prisma.sicaCall.groupBy({ by: ["userName", "campaign"], where: { day: { gte: from, lte: to }, userName: { not: null } }, _sum: { duration: true } }),
  ]);
  // Cada asesor se asigna a la campaña de SICA donde más habló en el mes
  const dominant = new Map<string, { campaign: string; sec: number }>();
  for (const u of sicaUsers) {
    const k = normKey(u.userName);
    const sec = u._sum.duration ?? 0;
    if (!dominant.has(k) || dominant.get(k)!.sec < sec) dominant.set(k, { campaign: u.campaign, sec });
  }
  const salesBySica = new Map<string, Tally>();
  let unmatched = 0;
  for (const s of sales) {
    const d = dominant.get(s.agentKey);
    if (!d) {
      unmatched++;
      continue;
    }
    const t = salesBySica.get(d.campaign) ?? emptyTally();
    tally(t, s);
    salesBySica.set(d.campaign, t);
  }
  const cost = (x: { costSec: { mobile: number; fixed: number } }) => x.costSec.mobile + x.costSec.fixed;
  const rows = cons.campaigns.map((c) => {
    const t = salesBySica.get(c.name) ?? emptyTally();
    const total = cost(c);
    return {
      campaign: c.name,
      cost: total,
      calls: c.calls,
      minutes: (c.secMobile + c.secFixed + c.secOther) / 60,
      predictiveShare: total ? cost(c.parts.predictive) / total : null,
      shortShare: total ? cost(c.parts.short) / total : null,
      ...rates(t),
      costPerSale: t.sales ? total / t.sales : null,
      costPerSuccess: t.success ? total / t.success : null,
    };
  });
  const totalCost = cost(cons.total);
  const totalSales = rows.reduce((a, r) => a + r.sales, 0);
  const totalSuccess = rows.reduce((a, r) => a + r.success, 0);
  return {
    month,
    coverage: cons.coverage,
    total: { cost: totalCost, sales: totalSales, success: totalSuccess, costPerSale: totalSales ? totalCost / totalSales : null, costPerSuccess: totalSuccess ? totalCost / totalSuccess : null, unmatchedSales: unmatched },
    campaigns: rows.sort((a, b) => b.cost - a.cost),
  };
}

// ── Fichas (detalle con audio) ──

export async function salesList(q: { from: string; to: string; agent?: string; status?: string; search?: string; onlyAudio?: boolean; page: number }, f: Filters) {
  const w = where(f, {
    day: { gte: q.from, lte: q.to },
    ...(q.agent ? { agentKey: q.agent } : {}),
    ...(q.onlyAudio ? { audioUrl: { not: null } } : {}),
    ...(q.search
      ? { OR: [{ client: { contains: q.search, mode: "insensitive" as const } }, { clientDoc: { contains: q.search } }, { agent: { contains: q.search, mode: "insensitive" as const } }] }
      : {}),
  });
  const all = await prisma.crmSale.findMany({ where: w, orderBy: { saleAt: "desc" }, take: 2000 });
  const filtered = all.filter((s) =>
    q.status === "success" ? isSuccess(s.campaignKey, s.status) : q.status === "cancelled" ? isCancelled(s.status) : q.status === "open" ? !isSuccess(s.campaignKey, s.status) && !isCancelled(s.status) : true,
  );
  const size = 50;
  return {
    total: filtered.length,
    page: q.page,
    pages: Math.max(1, Math.ceil(filtered.length / size)),
    rows: filtered.slice((q.page - 1) * size, q.page * size).map((s) => ({
      ...saleCard(s),
      day: s.day,
      campaign: campaignLabel(s.campaignKey),
      agent: personLabel(s.agentKey),
      supervisor: supervisorLabel(s.supervisorKey),
      clientDoc: s.clientDoc,
      fideBo: s.fideBo,
      contraBo: s.contraBo,
      subStatus: s.subStatus,
    })),
  };
}

export { campaignKeyOf };
