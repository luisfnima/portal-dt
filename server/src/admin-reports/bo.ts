/**
 * Reportes administrativos · Seguimiento BO (migrado del "Panel BO" de Apps Script).
 *
 * Cruza las fichas del CRM (CrmSale) con las llamadas de SICA a los números de cada cliente (SicaSaleCall):
 *  - Llamada de venta y grabación: llamadas del asesor a los números del cliente entre 7 días antes y
 *    2 horas después de la venta. Grabación = tipificación CONTRATO GRABADO o, si no hay, su llamada
 *    más larga de 10 min o más.
 *  - Fide y contra: llamadas de los BO oficiales; se exigen 2 de cada una por día, desde el día de la venta
 *    hasta el día anterior al cierre (éxito o cancelación). Solo cuentan las de 30 s o más.
 *  - Cancelada a 3 días o menos de la venta = responsabilidad del asesor; después, del BO.
 * Los parámetros y la lista de BO se editan desde el portal (ajuste "bo.config").
 */
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { limaToday } from "../reports/time.js";
import { campaignKeyOf, isCancelled, isSuccess } from "../sales/rules.js";

const CONFIG_KEY = "bo.config";

// ── Configuración ──

export type BoConfig = {
  /** BO oficiales y la campaña a la que están asignados */
  bos: { name: string; campaign: string }[];
  /** Usuarios de SICA o del CRM que son la misma persona con otro nombre */
  aliases: { from: string; to: string }[];
  /** Fides y contras exigidas por día */
  metaDia: number;
  /** Segundos mínimos para que una llamada de BO cuente */
  minToque: number;
  /** Grabación sin tipificar: llamada del asesor de al menos estos segundos */
  grabMinSeg: number;
  /** Cancelación hasta estos días después de la venta = responsabilidad del asesor */
  diasAsesor: number;
  /** Un número compartido por más clientes que esto no se usa (centralitas, números genéricos) */
  maxClientesTel: number;
  /** Ventas desde esta fecha */
  desde: string;
};

export const DEFAULT_BO_CONFIG: BoConfig = {
  bos: [
    { name: "KATHERINE BERNALOA", campaign: "Telefonía Izaguirre" },
    { name: "ETSON OSORIO", campaign: "Telefonía Izaguirre" },
    { name: "ANGEL SAAVEDRA", campaign: "Telefonía Izaguirre" },
    { name: "ZULAY CONTRERAS", campaign: "Telefonía Izaguirre" },
    { name: "SARA SOTO", campaign: "Telefonía Izaguirre" },
    { name: "MIJAIL MAYURI", campaign: "Telefonía Izaguirre" },
    { name: "LUIS CABALLERO", campaign: "Telefonía Izaguirre" },
    { name: "AURORA CESPEDES", campaign: "Renovación Izaguirre" },
    { name: "GUADALUPE AVALOS", campaign: "Renovación Izaguirre" },
    { name: "TATIANA FLORES", campaign: "Renovación Melissa" },
  ],
  aliases: [{ from: "MUXAUL MAYURI", to: "MIJAIL MAYURI" }],
  metaDia: 2,
  minToque: 30,
  grabMinSeg: 600,
  diasAsesor: 3,
  maxClientesTel: 3,
  desde: "2026-10-01",
};

/** Mayúsculas, sin tildes ni espacios dobles, sin el " 2" de usuarios duplicados */
export function boName(s: unknown) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/ 2$/, "");
}

export async function getBoConfig(): Promise<BoConfig> {
  const row = await prisma.setting.findUnique({ where: { key: CONFIG_KEY } });
  if (!row) return DEFAULT_BO_CONFIG;
  try {
    return { ...DEFAULT_BO_CONFIG, ...(JSON.parse(row.value) as Partial<BoConfig>) };
  } catch {
    return DEFAULT_BO_CONFIG;
  }
}

const person = z
  .string()
  .trim()
  .min(1, "Falta el nombre")
  .max(80)
  .transform((s) => boName(s));

export const boConfigInput = z.object({
  bos: z
    .array(z.object({ name: person, campaign: z.string().trim().max(80).default("") }))
    .max(100)
    .refine((l) => new Set(l.map((b) => b.name)).size === l.length, "Hay BO repetidos"),
  aliases: z.array(z.object({ from: person, to: person })).max(100),
  metaDia: z.number().int().min(1).max(10),
  minToque: z.number().int().min(0).max(600),
  grabMinSeg: z.number().int().min(60).max(3600),
  diasAsesor: z.number().int().min(0).max(30),
  maxClientesTel: z.number().int().min(1).max(20),
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (aaaa-mm-dd)"),
});

export async function updateBoConfig(raw: unknown) {
  const cfg = boConfigInput.parse(raw);
  await prisma.setting.upsert({ where: { key: CONFIG_KEY }, create: { key: CONFIG_KEY, value: JSON.stringify(cfg) }, update: { value: JSON.stringify(cfg) } });
  cache.clear();
  return cfg;
}

// ── Números de clientes ──

type PhoneMap = Record<string, string>;

/** Números que identifican a un cliente: los que no comparten más de maxClientesTel clientes distintos */
async function phoneIndex(maxClients: number) {
  const sales = await prisma.crmSale.findMany({ select: { id: true, phones: true, clientDoc: true, client: true } });
  const clients = new Map<string, Set<string>>();
  for (const s of sales) {
    const doc = boName(s.clientDoc || s.client || s.id);
    for (const tel of Object.keys((s.phones as PhoneMap | null) ?? {})) {
      let set = clients.get(tel);
      if (!set) clients.set(tel, (set = new Set()));
      set.add(doc);
    }
  }
  const ok = new Set<string>();
  for (const [tel, set] of clients) if (set.size <= maxClients) ok.add(tel);
  return ok;
}

/** Los usa el worker de SICA para quedarse solo con las llamadas a clientes con venta */
export async function salePhones() {
  const cfg = await getBoConfig();
  return phoneIndex(cfg.maxClientesTel);
}

// ── Utilidades de fecha (todo en hora de Lima, sin horario de verano: UTC-5) ──

const LIMA_OFFSET = 5 * 3600_000;
const toLima = (d: Date) => new Date(d.getTime() - LIMA_OFFSET).toISOString().slice(0, 19);
const limaOf = (v: string | null | undefined) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : toLima(d);
};
/** Milisegundos de una hora de Lima "aaaa-mm-ddThh:mm:ss" (solo para comparar y restar) */
const ms = (s: string) => Date.parse(`${s}Z`);
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

// ── Tipos del resultado ──

/** Llamada como la ve el panel. El número del cliente va enmascarado (··· 123). */
export type BoCall = {
  t: string;
  u: string;
  tr: string;
  n: string;
  nl: string;
  d: number;
  r: string;
  ct: string;
  /** minutos respecto de la venta */
  m: number;
  /** BO: fuera de los días exigibles (después del cierre) */
  fd?: boolean;
  /** BO: dura al menos el toque mínimo */
  v?: boolean;
};
type Day = { d: string; n: number; i: number; hoy: boolean };
type Step = "ok" | "misma" | "partial" | "miss" | "pend" | "nodata";
type BoStep = {
  hecho: number;
  meta: number;
  diasOk: number;
  dias: Day[];
  fuera: number;
  calls: BoCall[];
  crm: { e: string; bo: string; f: string | null };
};
export type BoSale = {
  id: string;
  camp: string;
  mes: string;
  /** fecha y hora de la venta (Lima) */
  f: string;
  dia: string;
  cli: string;
  dni: string;
  ag: string;
  sup: string;
  st: string;
  cierre: { tipo: string; f: string | null; valida: boolean; motivo: string; dias: number | null } | null;
  resp: "Asesor" | "BO" | null;
  sinDato: boolean;
  tels: { n: string; l: string }[];
  venta: { e: "ok" | "misma" | "falta"; calls: BoCall[] };
  grab: { call: BoCall | null; via: string | null };
  audio: string | null;
  fide: BoStep;
  contra: BoStep;
  sin: BoCall[];
  /** Evaluación: estado de cada paso, del flujo y alertas */
  s: { venta: Step; grab: Step; fide: Step; contra: Step };
  estado: "completo" | "incumple" | "curso";
  alerts: { tone: "bad" | "warn"; text: string }[];
};

const CLOSE_LABEL: Record<string, string> = { INSTALADO: "Instalada", ENTREGADO: "Entregada", ACTIVO: "Activada", FINALIZADA: "Finalizada" };

// ── Cálculo ──

type Cached = { at: number; data: Awaited<ReturnType<typeof build>> };
const cache = new Map<string, Cached>();
const CACHE_MS = 2 * 60_000;

/**
 * Seguimiento de las ventas de un mes. Con el mes en curso también trae las ventas abiertas de meses
 * anteriores (siguen exigiendo fide y contra cada día) y las de la semana actual.
 */
export async function boReport(month: string) {
  const hit = cache.get(month);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  const data = await build(month);
  cache.set(month, { at: Date.now(), data });
  return data;
}

async function build(month: string) {
  const cfg = await getBoConfig();
  const today = limaToday();
  const currentMonth = today.slice(0, 7);
  const alias = new Map(cfg.aliases.map((a) => [a.from, a.to]));
  const nom = (s: unknown) => {
    const v = boName(s);
    return alias.get(v) ?? v;
  };
  const bos = new Map(cfg.bos.map((b) => [nom(b.name), b.campaign]));

  const [telOk, all, sync, months] = await Promise.all([
    phoneIndex(cfg.maxClientesTel),
    prisma.crmSale.findMany({ where: { day: { gte: cfg.desde } }, orderBy: { saleAt: "desc" } }),
    prisma.setting.findUnique({ where: { key: "sica.state" } }),
    prisma.crmSale.groupBy({ by: ["month"], where: { day: { gte: cfg.desde } } }),
  ]);

  // Rol dominante de cada BO según lo que registra el CRM (para llamadas sin tipificación clara)
  const rol = new Map<string, { FIDE: number; CONTRA: number }>();
  for (const r of all) {
    for (const [bo, tipo] of [
      [nom(r.fideBo), "FIDE"],
      [nom(r.contraBo), "CONTRA"],
    ] as const) {
      if (!bos.has(bo)) continue;
      const c = rol.get(bo) ?? { FIDE: 0, CONTRA: 0 };
      c[tipo]++;
      rol.set(bo, c);
    }
  }
  const rolDom = (u: string) => {
    const c = rol.get(u);
    if (!c) return "";
    const tot = c.FIDE + c.CONTRA;
    return c.FIDE / tot >= 0.7 ? "FIDE" : c.CONTRA / tot >= 0.7 ? "CONTRA" : "";
  };

  // Cierre de la venta: éxito según la campaña o cancelación
  const cierreOf = (r: (typeof all)[number], sdDia: string): BoSale["cierre"] => {
    const st = r.status.toUpperCase();
    let f: string | null;
    let tipo: string;
    let motivo = "";
    if (st.includes("CANCEL") || isCancelled(st)) {
      f = r.cancelDay;
      tipo = "Cancelada";
      motivo = r.cancelReason ?? "";
    } else if (isSuccess(r.campaignKey || campaignKeyOf(r.campaign), st) || st === "INSTALADO" || st === "ENTREGADO") {
      f = r.successDay;
      tipo = CLOSE_LABEL[st] ?? "Éxito";
      if (!f) {
        f = toLima(r.crmUpdatedAt).slice(0, 10);
        motivo = "Fecha aproximada (última actualización)";
      }
    } else return null;
    const valida = !!f && f >= sdDia;
    return { tipo, f, valida, motivo, dias: valida ? diffDays(sdDia, f!) : null };
  };

  // Alcance: ventas del mes; con el mes en curso, también las abiertas de antes y las de esta semana
  const weekStart = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  const inScope = (r: (typeof all)[number]) => {
    if (r.month === month) return true;
    if (month !== currentMonth) return false;
    if (r.day >= weekStart) return true;
    return !cierreOf(r, r.day);
  };
  const scope = all.filter(inScope);

  // Llamadas a los números de esas ventas
  const tels = new Set<string>();
  for (const r of scope) for (const t of Object.keys((r.phones as PhoneMap | null) ?? {})) if (telOk.has(t)) tels.add(t);
  const callsRaw = tels.size
    ? await prisma.sicaSaleCall.findMany({
        where: { phone: { in: [...tels] } },
        select: { at: true, phone: true, userName: true, trunk: true, callType: true, duration: true, result: true },
      })
    : [];
  type C = { tel: string; t: string; ms: number; u: string; tr: string; ct: string; dur: number; res: string };
  const byTel = new Map<string, C[]>();
  for (const c of callsRaw) {
    const x: C = { tel: c.phone, t: c.at, ms: ms(c.at), u: nom(c.userName), tr: c.trunk, ct: c.callType, dur: c.duration, res: c.result };
    let l = byTel.get(x.tel);
    if (!l) byTel.set(x.tel, (l = []));
    l.push(x);
  }

  const H = 3600_000;
  const DAY = 86_400_000;
  const sicaFrom = await prisma.sicaDay.findFirst({ orderBy: { day: "asc" }, select: { day: true } });
  const sicaDesde = sicaFrom?.day ?? today;

  const ventas: BoSale[] = scope.map((r) => {
    const sd = toLima(r.saleAt);
    const sdMs = ms(sd);
    const sdDia = sd.slice(0, 10);
    const tmap: PhoneMap = {};
    for (const [t, l] of Object.entries((r.phones as PhoneMap | null) ?? {})) if (telOk.has(t)) tmap[t] = l;
    const agente = nom(r.agent);
    const ff = limaOf(r.fideAt);
    const cf = limaOf(r.contraAt);
    const fb = nom(r.fideBo);
    const cb = nom(r.contraBo);
    const cs = Object.keys(tmap)
      .flatMap((t) => byTel.get(t) ?? [])
      .sort((a, b) => a.ms - b.ms);
    const ci = cierreOf(r, sdDia);
    const cj = (c: C): BoCall => ({ t: c.t, u: c.u, tr: c.tr, n: `··· ${c.tel.slice(-3)}`, nl: tmap[c.tel] ?? "", d: Math.round(c.dur), r: c.res, ct: c.ct, m: Math.round((c.ms - sdMs) / 60_000) });

    // Asesor: llamada de venta y grabación
    const ag = cs.filter((c) => c.u === agente && c.ms >= sdMs - 7 * DAY && c.ms <= sdMs + 2 * H);
    const cg = ag.filter((c) => /CONTRATO/i.test(c.res));
    let grab: C | null = null;
    let via: string | null = null;
    const longest = (l: C[]) => l.reduce((a, b) => (b.dur > a.dur ? b : a));
    if (cg.length) {
      grab = longest(cg);
      via = "Tipificación CONTRATO GRABADO";
    } else {
      const l = ag.filter((c) => c.dur >= cfg.grabMinSeg);
      if (l.length) {
        grab = longest(l);
        via = `Llamada más larga del asesor (${Math.round(cfg.grabMinSeg / 60)} min o más)`;
      }
    }
    const previas = ag.filter((c) => c !== grab && (!grab || c.ms <= grab.ms));
    const ventaE = previas.length ? "ok" : grab ? "misma" : "falta";
    const sinDato = addDays(sdDia, -7) < sicaDesde;

    // Días exigibles: de la venta al día anterior al cierre (o hasta hoy si sigue abierta)
    const dias: string[] = [];
    let hoyAbierto: boolean;
    if (ci && ci.valida) {
      const n = Math.max(1, diffDays(sdDia, ci.f!));
      for (let i = 0; i < n; i++) dias.push(addDays(sdDia, i));
      hoyAbierto = false;
    } else {
      for (let d = sdDia; d <= today; d = addDays(d, 1)) dias.push(d);
      hoyAbierto = true;
    }
    const diasSet = new Set(dias);

    // BO: fide y contra
    const toq: Record<"FIDE" | "CONTRA" | "SIN", C[]> = { FIDE: [], CONTRA: [], SIN: [] };
    for (const c of cs) {
      const u = c.u;
      if (!bos.has(u) || u === agente || c.ms < sdMs) continue;
      let t: "FIDE" | "CONTRA" | "SIN";
      if (c.res === "FIDELIZACION OK") t = "FIDE";
      else if (c.res === "CONTRAOFERTA OK") t = "CONTRA";
      else if (u === fb && u !== cb) t = "FIDE";
      else if (u === cb && u !== fb) t = "CONTRA";
      else if (u === fb && u === cb) t = !ff || c.ms <= ms(ff) + 5 * 60_000 ? "FIDE" : "CONTRA";
      else t = (rolDom(u) as "FIDE" | "CONTRA") || "SIN";
      toq[t].push(c);
    }
    const paso = (lista: C[], crm: BoStep["crm"]): BoStep => {
      const val: Record<string, number> = {};
      const int: Record<string, number> = {};
      for (const c of lista) {
        const d = c.t.slice(0, 10);
        int[d] = (int[d] ?? 0) + 1;
        if (c.dur >= cfg.minToque) val[d] = (val[d] ?? 0) + 1;
      }
      const det = dias.map((d) => ({ d, n: val[d] ?? 0, i: int[d] ?? 0, hoy: hoyAbierto && d === today }));
      const exig = det.filter((x) => !x.hoy);
      return {
        hecho: exig.reduce((s, x) => s + Math.min(x.n, cfg.metaDia), 0),
        meta: cfg.metaDia * exig.length,
        diasOk: exig.filter((x) => x.n >= cfg.metaDia).length,
        dias: det,
        fuera: lista.filter((c) => !diasSet.has(c.t.slice(0, 10))).length,
        calls: lista.map((c) => ({ ...cj(c), fd: !diasSet.has(c.t.slice(0, 10)), v: c.dur >= cfg.minToque })),
        crm,
      };
    };
    const resp = ci && ci.tipo === "Cancelada" && ci.valida ? (ci.dias! <= cfg.diasAsesor ? "Asesor" : "BO") : null;
    const fide = paso(toq.FIDE, { e: r.fideStatus ?? "", bo: fb === "-" ? "" : fb, f: ff });
    const contra = paso(toq.CONTRA, { e: r.contraStatus ?? "", bo: cb === "-" ? "" : cb, f: cf });

    // Evaluación
    const pasoBO = (p: BoStep): Step => (p.meta === 0 ? "pend" : p.hecho === p.meta ? "ok" : p.hecho === 0 ? "miss" : "partial");
    const s = {
      venta: (ventaE === "ok" ? "ok" : ventaE === "misma" ? "misma" : sinDato ? "nodata" : "miss") as Step,
      grab: (grab ? "ok" : sinDato ? "nodata" : "miss") as Step,
      fide: pasoBO(fide),
      contra: pasoBO(contra),
    };
    const vals = Object.values(s);
    const estado = vals.some((x) => x === "miss" || x === "partial") ? "incumple" : vals.every((x) => x === "ok" || x === "misma" || x === "nodata") ? "completo" : "curso";
    const okCrm = (e: string) => e === "Fide OK" || e === "Contra OK";
    const alerts: BoSale["alerts"] = [];
    if (okCrm(fide.crm.e) && !fide.calls.length) alerts.push({ tone: "bad", text: "Fide OK en CRM sin llamada" });
    if (okCrm(contra.crm.e) && !contra.calls.length) alerts.push({ tone: "bad", text: "Contra OK en CRM sin llamada" });
    if (ci && !ci.valida) alerts.push({ tone: "warn", text: "Fecha de cierre inválida" });
    if (!Object.keys(tmap).length) alerts.push({ tone: "warn", text: "Sin teléfono válido" });

    return {
      id: String(r.id),
      camp: r.campaign,
      mes: sd.slice(0, 7),
      f: sd,
      dia: sdDia,
      cli: (r.client ?? "").toUpperCase(),
      dni: (r.clientDoc ?? "").toUpperCase(),
      ag: agente,
      sup: boName(r.supervisor),
      st: r.status,
      cierre: ci,
      resp,
      sinDato,
      tels: Object.keys(tmap).map((t) => ({ n: `··· ${t.slice(-3)}`, l: tmap[t]! })),
      venta: { e: ventaE, calls: (grab ? previas : ag).map(cj) },
      grab: { call: grab ? cj(grab) : null, via },
      audio: r.audioUrl,
      fide,
      contra,
      sin: toq.SIN.map(cj),
      s,
      estado,
      alerts,
    };
  });

  let state: { at?: string; ok?: boolean; error?: string | null; pending?: boolean } = {};
  try {
    state = sync ? JSON.parse(sync.value) : {};
  } catch {
    /* sin estado */
  }

  return {
    month,
    today,
    months: [...new Set([currentMonth, ...months.map((m) => m.month)])].sort().reverse(),
    sicaDesde,
    sync: { at: state.at, ok: state.ok, error: state.error ?? null, pending: state.pending },
    rules: { metaDia: cfg.metaDia, minToque: cfg.minToque, grabMinSeg: cfg.grabMinSeg, diasAsesor: cfg.diasAsesor },
    bos: Object.fromEntries(bos),
    ventas,
  };
}

export type BoReport = Awaited<ReturnType<typeof build>>;
