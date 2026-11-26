import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { currentUser } from "../lib/auth.js";
import { forbidden } from "../lib/http.js";
import { ADMIN_ROLE_KEY } from "../lib/permissions.js";
import { visibleModulesWhere } from "../lib/modules.js";
import { audit } from "../lib/audit.js";
import { limaToday } from "../reports/time.js";
import { efficiency, meta, monthSummary, people, quality, salesList, today, type Filters } from "../sales/analytics.js";
import { salesSyncState } from "../sales/sync.js";
import { liveAverages, prevMonths, snapshotAverages } from "../sales/targets.js";
import { CAMPAIGNS, SITES, isCancelled, isSuccess, normKey, personLabel, supervisorLabel, type CampaignKey } from "../sales/rules.js";

/** Dashboard de ventas: lo ve quien tenga el módulo; objetivos y exclusiones solo el Administrador */
export const salesRouter = Router();

salesRouter.use(async (req, _res, next) => {
  const user = currentUser(req);
  const mod = await prisma.module.findFirst({ where: { type: "INTERNAL", internalKey: "ventas", ...visibleModulesWhere(user) } });
  if (!mod) throw forbidden("El Dashboard de ventas no está habilitado para tu usuario");
  next();
});

const adminOnly: RequestHandler<Record<string, string>> = (req, _res, next) => {
  if (currentUser(req).roleKey !== ADMIN_ROLE_KEY) throw forbidden("Solo el Administrador puede cambiar objetivos");
  next();
};

const list = z.string().optional().transform((s) => (s ? s.split(",").filter(Boolean) : []));
const month = z.string().regex(/^\d{4}-\d{2}$/).catch(() => limaToday().slice(0, 7));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).catch(() => limaToday());
const filters = (q: Record<string, unknown>): Filters => ({ campaigns: list.parse(q.campaigns), supervisors: list.parse(q.supervisors) });

salesRouter.get("/meta", async (req, res) => {
  res.json({ ...(await meta()), sync: await salesSyncState(), canEdit: currentUser(req).roleKey === ADMIN_ROLE_KEY });
});
salesRouter.get("/resumen", async (req, res) => res.json(await monthSummary(month.parse(req.query.month), filters(req.query))));
salesRouter.get("/hoy", async (req, res) => res.json(await today(day.parse(req.query.day), filters(req.query))));
salesRouter.get("/calidad", async (req, res) => res.json(await quality(filters(req.query), z.coerce.number().int().min(2).max(12).catch(6).parse(req.query.months))));
salesRouter.get("/personas", async (req, res) => res.json(await people(month.parse(req.query.month), filters(req.query))));
salesRouter.get("/eficiencia", async (req, res) => res.json(await efficiency(month.parse(req.query.month), filters(req.query))));
salesRouter.get("/fichas", async (req, res) => {
  const q = z
    .object({
      from: day,
      to: day,
      agent: z.string().optional(),
      status: z.enum(["success", "cancelled", "open", ""]).optional(),
      search: z.string().trim().max(80).optional(),
      onlyAudio: z.enum(["1", "0"]).optional(),
      page: z.coerce.number().int().min(1).catch(1),
    })
    .parse(req.query);
  res.json(await salesList({ ...q, onlyAudio: q.onlyAudio === "1", page: q.page }, filters(req.query)));
});

// ── Objetivos del mes por asesor ──

salesRouter.get("/objetivos", async (req, res) => {
  const m = month.parse(req.query.month);
  const campaign = z.string().optional().parse(req.query.campaign);
  const [snapshot, targets, excluded] = await Promise.all([prisma.salesAverage.findMany({ where: { month: m } }), prisma.salesTarget.findMany({ where: { month: m } }), prisma.salesExcludedAgent.findMany()]);
  const fixed = snapshot.length > 0;
  const averages = fixed
    ? snapshot.map((s) => ({ agentKey: s.agentKey, campaignKey: s.campaignKey, supervisorKey: s.supervisor, brutas: s.brutas, instaladas: s.instaladas, canceladas: s.canceladas }))
    : (await liveAverages(m)).map(({ last: _l, ...r }) => r);
  const ex = new Set(excluded.map((e) => e.agentKey));
  const tgt = new Map(targets.map((t) => [`${t.campaignKey}|${t.agentKey}`, t]));
  // Asesores con promedio o con objetivo guardado
  const keys = new Map<string, { agentKey: string; campaignKey: string; supervisorKey: string }>();
  for (const a of averages) keys.set(`${a.campaignKey}|${a.agentKey}`, a);
  for (const t of targets) if (!keys.has(`${t.campaignKey}|${t.agentKey}`)) keys.set(`${t.campaignKey}|${t.agentKey}`, { agentKey: t.agentKey, campaignKey: t.campaignKey, supervisorKey: t.supervisor });
  const avgBy = new Map(averages.map((a) => [`${a.campaignKey}|${a.agentKey}`, a]));
  const rows = [...keys]
    .filter(([, v]) => !ex.has(v.agentKey) && (!campaign || v.campaignKey === campaign) && CAMPAIGNS[v.campaignKey as CampaignKey])
    .map(([k, v]) => {
      const avg = avgBy.get(k);
      const t = tgt.get(k);
      return {
        agentKey: v.agentKey,
        agent: personLabel(v.agentKey),
        campaignKey: v.campaignKey,
        campaign: CAMPAIGNS[v.campaignKey as CampaignKey]?.label ?? v.campaignKey,
        supervisorKey: v.supervisorKey,
        supervisor: supervisorLabel(v.supervisorKey),
        avgBrutas: avg?.brutas ?? 0,
        avgInstaladas: avg?.instaladas ?? 0,
        targetBrutas: t?.brutas ?? null,
        targetInstaladas: t?.instaladas ?? null,
      };
    })
    .sort((a, b) => a.campaign.localeCompare(b.campaign) || a.supervisor.localeCompare(b.supervisor) || b.avgBrutas - a.avgBrutas);
  res.json({ month: m, averagesFixed: fixed, averageMonths: prevMonths(m, 3).reverse(), rows, excluded: excluded.map((e) => ({ agentKey: e.agentKey, agent: e.agent })) });
});

salesRouter.put("/objetivos", adminOnly, async (req, res) => {
  const body = z
    .object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      rows: z.array(z.object({ agentKey: z.string().min(1), campaignKey: z.string().min(1), supervisorKey: z.string(), brutas: z.number().int().min(0).max(10000), instaladas: z.number().int().min(0).max(10000) })).max(2000),
    })
    .parse(req.body);
  await prisma.$transaction(
    body.rows.map((r) =>
      prisma.salesTarget.upsert({
        where: { month_campaignKey_agentKey: { month: body.month, campaignKey: r.campaignKey, agentKey: r.agentKey } },
        create: { month: body.month, campaignKey: r.campaignKey, agentKey: r.agentKey, agent: personLabel(r.agentKey), supervisor: r.supervisorKey, brutas: r.brutas, instaladas: r.instaladas },
        update: { brutas: r.brutas, instaladas: r.instaladas, supervisor: r.supervisorKey },
      }),
    ),
  );
  await audit(req, "sales.targets_updated", "sales", { detail: `${body.month} · ${body.rows.length} asesores` });
  res.json({ ok: true });
});

/** Fija ahora el promedio del mes (si no se fijó el día 1) */
salesRouter.post("/objetivos/fijar-promedio", adminOnly, async (req, res) => {
  const m = month.parse(req.body?.month);
  const n = await snapshotAverages(m);
  await audit(req, "sales.averages_fixed", "sales", { detail: `${m} · ${n} asesores` });
  res.json({ ok: true, rows: n });
});

salesRouter.put("/excluidos", adminOnly, async (req, res) => {
  const body = z.object({ agents: z.array(z.string().min(1)).max(500) }).parse(req.body);
  const keys = [...new Set(body.agents.map(normKey))];
  await prisma.$transaction([prisma.salesExcludedAgent.deleteMany({}), prisma.salesExcludedAgent.createMany({ data: keys.map((k) => ({ agentKey: k, agent: personLabel(k) })) })]);
  await audit(req, "sales.excluded_updated", "sales", { detail: `${keys.length} asesores` });
  res.json({ ok: true });
});

// ── Objetivo del día por sede ──

salesRouter.put("/sedes", adminOnly, async (req, res) => {
  const body = z
    .object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), groups: z.array(z.object({ group: z.string(), agents: z.number().int().min(0).max(500), target: z.number().int().min(0).max(10000) })) })
    .parse(req.body);
  const valid = new Set<string>(SITES.map((s) => s.group));
  await prisma.$transaction(
    body.groups
      .filter((g) => valid.has(g.group))
      .map((g) =>
        prisma.salesDailyTarget.upsert({
          where: { day_groupKey: { day: body.day, groupKey: g.group } },
          create: { day: body.day, groupKey: g.group, agents: g.agents, target: g.target },
          update: { agents: g.agents, target: g.target },
        }),
      ),
  );
  await audit(req, "sales.daily_targets", "sales", { detail: body.day });
  res.json({ ok: true });
});

/** Pide al worker sincronizar el CRM ya */
salesRouter.post("/sincronizar", async (_req, res) => {
  await prisma.setting.upsert({ where: { key: "sales.syncRequest" }, create: { key: "sales.syncRequest", value: "{}" }, update: { value: "{}" } });
  res.json({ ok: true });
});
