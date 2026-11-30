/**
 * AI DreamTeam · funciones de datos que Gemini puede pedir. Cada una usa los mismos cálculos que las
 * pantallas del portal (Dashboard de ventas, Reporte de consumo, Seguimiento BO), así las cifras del chat
 * coinciden con lo que se ve en el portal. Devuelven resúmenes, no la base completa.
 */
import { prisma } from "../lib/prisma.js";
import { limaToday } from "../reports/time.js";
import { efficiency, meta, monthSummary, people, quality, today } from "../sales/analytics.js";
import { CAMPAIGNS, isCancelled, isSuccess, normKey, type CampaignKey } from "../sales/rules.js";
import { consumptionReport, getRates } from "../admin-reports/sica.js";
import { boReport, getBoConfig, type BoSale } from "../admin-reports/bo.js";

type Args = Record<string, unknown>;
type Schema = { type: string; description?: string; enum?: string[]; items?: Schema; properties?: Record<string, Schema>; required?: string[] };
type Tool = { name: string; description: string; parameters?: Schema; run: (a: Args) => Promise<unknown> };

const S = (description: string, extra: Partial<Schema> = {}): Schema => ({ type: "STRING", description, ...extra });
const I = (description: string): Schema => ({ type: "INTEGER", description });
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: "OBJECT", properties, required });

const MES = S("Mes en formato aaaa-mm (p. ej. 2026-11)");
const DIA = (d: string) => S(`${d} en formato aaaa-mm-dd`);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const monthOf = (v: unknown) => (/^\d{4}-\d{2}$/.test(str(v)) ? str(v) : limaToday().slice(0, 7));
const dayOf = (v: unknown, fallback: string) => (/^\d{4}-\d{2}-\d{2}$/.test(str(v)) ? str(v) : fallback);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);

/** Acepta clave (TELEFONIA_IZAGUIRRE) o nombre ("Telefonía Izaguirre", "telefonia") */
function campaignKeys(v: unknown): string[] {
  const list = Array.isArray(v) ? v : str(v) ? [v] : [];
  const keys = new Set<string>();
  for (const x of list) {
    const n = normKey(x).replace(/[_\s]+/g, " ");
    for (const [k, c] of Object.entries(CAMPAIGNS)) {
      if (k.replace(/_/g, " ") === n || normKey(c.label) === n || normKey(c.label).includes(n) || k.replace(/_/g, " ").includes(n)) keys.add(k);
    }
  }
  return [...keys];
}
const filters = (a: Args) => ({ campaigns: campaignKeys(a.campanias ?? a.campania), supervisors: [] as string[] });

/** Recorta decimales largos para no gastar contexto. Con 6 una tasa (0.328485) se redondea bien a 32.8 %; con 4 salía 32.9 % */
function compact<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "number" && !Number.isInteger(x) ? Math.round(x * 1e6) / 1e6 : x))) as T;
}

// ── Fichas del CRM con filtros y agrupación libre ──

const GROUPS: Record<string, (s: { campaign: string; agent: string; supervisor: string; status: string; day: string; month: string; cancelReason: string | null; fideStatus: string | null; contraStatus: string | null; company: string | null; subStatus: string | null }) => string> = {
  campania: (s) => s.campaign,
  asesor: (s) => s.agent,
  supervisor: (s) => s.supervisor,
  estado: (s) => s.status,
  subestado: (s) => s.subStatus ?? "(sin subestado)",
  dia: (s) => s.day,
  mes: (s) => s.month,
  motivo_cancelacion: (s) => s.cancelReason ?? "(sin motivo)",
  estado_fide: (s) => s.fideStatus ?? "(sin estado)",
  estado_contra: (s) => s.contraStatus ?? "(sin estado)",
  compania: (s) => s.company ?? "(sin compañía)",
};

async function fichas(a: Args) {
  const t = limaToday();
  const desde = dayOf(a.desde, `${t.slice(0, 7)}-01`);
  const hasta = dayOf(a.hasta, t);
  const camps = campaignKeys(a.campania);
  const rows = await prisma.crmSale.findMany({
    where: {
      day: { gte: desde, lte: hasta },
      ...(camps.length ? { campaignKey: { in: camps } } : {}),
      ...(str(a.asesor) ? { agentKey: { contains: normKey(a.asesor) } } : {}),
      ...(str(a.supervisor) ? { supervisorKey: { contains: normKey(a.supervisor) } } : {}),
      ...(str(a.estado) ? { status: { contains: str(a.estado).toUpperCase() } } : {}),
    },
    orderBy: { saleAt: "desc" },
  });
  const outcome = (r: (typeof rows)[number]) => (isSuccess(r.campaignKey, r.status) ? "exito" : isCancelled(r.status) ? "cancelada" : "abierta");
  const totals = { fichas: rows.length, exito: 0, canceladas: 0, abiertas: 0 };
  for (const r of rows) {
    const o = outcome(r);
    if (o === "exito") totals.exito++;
    else if (o === "cancelada") totals.canceladas++;
    else totals.abiertas++;
  }
  const by = (Array.isArray(a.agrupar_por) ? a.agrupar_por : str(a.agrupar_por) ? [a.agrupar_por] : []).map(String).filter((g) => GROUPS[g]);
  if (by.length) {
    const g = new Map<string, { fichas: number; exito: number; canceladas: number; abiertas: number }>();
    for (const r of rows) {
      const k = by.map((x) => GROUPS[x]!(r)).join(" · ");
      const v = g.get(k) ?? { fichas: 0, exito: 0, canceladas: 0, abiertas: 0 };
      v.fichas++;
      const o = outcome(r);
      if (o === "exito") v.exito++;
      else if (o === "cancelada") v.canceladas++;
      else v.abiertas++;
      g.set(k, v);
    }
    const grupos = [...g.entries()]
      .map(([k, v]) => ({ grupo: k, ...v, pct_exito: pct(v.exito, v.fichas), pct_cancelacion: pct(v.canceladas, v.fichas) }))
      .sort((x, y) => (by[0] === "dia" || by[0] === "mes" ? x.grupo.localeCompare(y.grupo) : y.fichas - x.fichas));
    const limit = Math.min(Number(a.limite) || 60, 200);
    return { periodo: { desde, hasta }, agrupado_por: by, totales: totals, grupos: grupos.slice(0, limit), grupos_totales: grupos.length };
  }
  const limit = Math.min(Number(a.limite) || 30, 100);
  return {
    periodo: { desde, hasta },
    totales: totals,
    fichas: rows.slice(0, limit).map((r) => ({
      id: r.id,
      fecha: r.day,
      campania: r.campaign,
      asesor: r.agent,
      supervisor: r.supervisor,
      estado: r.status,
      resultado: outcome(r),
      subestado: r.subStatus,
      cliente: r.client,
      documento: r.clientDoc,
      compania: r.company,
      motivo_cancelacion: r.cancelReason,
      dia_cancelacion: r.cancelDay,
      dia_exito: r.successDay,
      fide: r.fideStatus,
      bo_fide: r.fideBo,
      contra: r.contraStatus,
      bo_contra: r.contraBo,
      tiene_audio: !!r.audioUrl,
    })),
    mostradas: Math.min(limit, rows.length),
  };
}

// ── Llamadas de SICA (resumen diario) ──

async function llamadas(a: Args) {
  const t = limaToday();
  const desde = dayOf(a.desde, `${t.slice(0, 7)}-01`);
  const hasta = dayOf(a.hasta, t);
  const by = str(a.agrupar_por) || "campania";
  const camp = str(a.campania) ? normKey(a.campania) : "";
  if (by === "usuario") {
    const rows = await prisma.sicaAgentDay.groupBy({
      by: ["userName"],
      where: { day: { gte: desde, lte: hasta }, ...(str(a.usuario) ? { userName: { contains: normKey(a.usuario) } } : {}) },
      _sum: { calls: true, seconds: true, longCalls: true },
      _count: { day: true },
    });
    return {
      periodo: { desde, hasta },
      agrupado_por: "usuario",
      grupos: rows
        .map((r) => ({
          usuario: r.userName,
          llamadas: r._sum.calls ?? 0,
          horas_habladas: Math.round(((r._sum.seconds ?? 0) / 3600) * 10) / 10,
          llamadas_de_1_min_o_mas: r._sum.longCalls ?? 0,
          registros_dia_campania: r._count.day,
        }))
        .sort((x, y) => y.llamadas - x.llamadas)
        .slice(0, Math.min(Number(a.limite) || 60, 200)),
    };
  }
  const key = { campania: "campaign", troncal: "trunk", dia: "day", tipo_marcacion: "manual", duracion: "short" }[by] as "campaign" | "trunk" | "day" | "manual" | "short" | undefined;
  if (!key) return { error: `agrupar_por debe ser campania, troncal, dia, tipo_marcacion, duracion o usuario` };
  const rows = await prisma.sicaUsage.groupBy({ by: [key], where: { day: { gte: desde, lte: hasta } }, _sum: { calls: true, seconds: true } });
  const filtered = camp ? await prisma.sicaUsage.groupBy({ by: [key], where: { day: { gte: desde, lte: hasta }, campaign: { contains: str(a.campania), mode: "insensitive" } }, _sum: { calls: true, seconds: true } }) : rows;
  const label = (v: unknown) => (key === "manual" ? (v ? "Manual" : "Predictivo") : key === "short" ? (v ? "Menos de 1 min" : "1 min o más") : String(v));
  const grupos = filtered
    .map((r) => {
      const calls = r._sum.calls ?? 0;
      const sec = r._sum.seconds ?? 0;
      return { grupo: label(r[key]), llamadas: calls, minutos: Math.round(sec / 60), duracion_media_seg: calls ? Math.round(sec / calls) : 0 };
    })
    .sort((x, y) => (key === "day" ? x.grupo.localeCompare(y.grupo) : y.llamadas - x.llamadas));
  return { periodo: { desde, hasta }, agrupado_por: by, ...(camp ? { campania: str(a.campania) } : {}), total_llamadas: grupos.reduce((s, g) => s + g.llamadas, 0), grupos };
}

// ── Seguimiento BO agregado ──

async function seguimiento(a: Args) {
  const month = monthOf(a.mes);
  const rep = await boReport(month);
  const camps = str(a.campania) ? normKey(a.campania) : "";
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(str(a.dia)) ? str(a.dia) : "";
  let V = rep.ventas.filter((v) => (!camps || normKey(v.camp).includes(camps)) && (dia ? v.fide.dias.some((d) => d.d === dia) : v.mes === month));
  if (str(a.asesor)) V = V.filter((v) => v.ag.includes(normKey(a.asesor)));
  const by = str(a.agrupar_por) || "campania";
  const okStep = (v: BoSale, k: "fide" | "contra") => v.s[k] === "ok";
  const stats = (xs: BoSale[]) => {
    const exF = xs.filter((v) => v.fide.meta > 0);
    const exC = xs.filter((v) => v.contra.meta > 0);
    const sum = (l: BoSale[], f: (v: BoSale) => number) => l.reduce((s, v) => s + f(v), 0);
    const dayOf = (v: BoSale, k: "fide" | "contra") => v[k].dias.find((d) => d.d === dia);
    return {
      ventas: xs.length,
      con_llamada_de_venta: xs.filter((v) => v.s.venta === "ok" || v.s.venta === "misma").length,
      con_grabacion: xs.filter((v) => !!v.grab.call).length,
      sin_datos_sica: xs.filter((v) => v.sinDato).length,
      fide_al_dia: `${exF.filter((v) => okStep(v, "fide")).length} de ${exF.length}`,
      fide_cumplidas_vs_exigidas: `${sum(exF, (v) => v.fide.hecho)} de ${sum(exF, (v) => v.fide.meta)}`,
      contra_al_dia: `${exC.filter((v) => okStep(v, "contra")).length} de ${exC.length}`,
      contra_cumplidas_vs_exigidas: `${sum(exC, (v) => v.contra.hecho)} de ${sum(exC, (v) => v.contra.meta)}`,
      ventas_con_alguna_fide_valida: exF.filter((v) => v.fide.hecho > 0).length,
      flujo_completo: xs.filter((v) => v.estado === "completo").length,
      canceladas_resp_asesor: xs.filter((v) => v.resp === "Asesor").length,
      canceladas_resp_bo: xs.filter((v) => v.resp === "BO").length,
      abiertas: xs.filter((v) => !v.cierre).length,
      ok_en_crm_sin_llamada: xs.filter((v) => v.alerts.some((x) => x.tone === "bad")).length,
      ...(dia
        ? {
            [`gestion_del_${dia}`]: {
              a_gestionar: xs.length,
              tocadas: xs.filter((v) => (dayOf(v, "fide")?.n ?? 0) + (dayOf(v, "contra")?.n ?? 0) > 0).length,
              con_2_fides_y_2_contras: xs.filter((v) => (dayOf(v, "fide")?.n ?? 0) >= rep.rules.metaDia && (dayOf(v, "contra")?.n ?? 0) >= rep.rules.metaDia).length,
            },
          }
        : {}),
    };
  };
  let grupos: Record<string, unknown>[];
  if (by === "bo") {
    grupos = Object.entries(rep.bos).map(([bo, campaign]) => {
      const seen = new Set<string>();
      let tot = 0;
      let val = 0;
      let sec = 0;
      let fides = 0;
      let contras = 0;
      for (const v of V) {
        for (const [tipo, list] of [
          ["F", v.fide.calls],
          ["C", v.contra.calls],
          ["S", v.sin],
        ] as const) {
          for (const c of list) {
            if (c.u !== bo || (dia && c.t.slice(0, 10) !== dia)) continue;
            const k = `${c.t}|${c.n}`;
            if (seen.has(k)) continue;
            seen.add(k);
            tot++;
            sec += c.d;
            if (c.d >= rep.rules.minToque) {
              val++;
              if (tipo === "F") fides++;
              if (tipo === "C") contras++;
            }
          }
        }
      }
      return {
        bo,
        campania_asignada: campaign,
        fides_asignadas_en_crm: V.filter((v) => v.fide.crm.bo === bo).length,
        contras_asignadas_en_crm: V.filter((v) => v.contra.crm.bo === bo).length,
        llamadas: tot,
        llamadas_validas: val,
        fides_validas: fides,
        contras_validas: contras,
        minutos: Math.round(sec / 60),
      };
    });
  } else {
    const keyOf: Record<string, (v: BoSale) => string> = {
      campania: (v) => v.camp,
      asesor: (v) => v.ag,
      supervisor: (v) => v.sup,
      semana: (v) => {
        const d = new Date(`${v.dia}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
        return `semana del ${d.toISOString().slice(0, 10)}`;
      },
    };
    const f = keyOf[by] ?? keyOf.campania!;
    const g = new Map<string, BoSale[]>();
    for (const v of V) g.set(f(v), [...(g.get(f(v)) ?? []), v]);
    grupos = [...g.entries()].map(([k, xs]) => ({ [by]: k, ...stats(xs) })).sort((x, y) => (y.ventas as number) - (x.ventas as number));
    grupos = grupos.slice(0, Math.min(Number(a.limite) || 60, 200));
  }
  return { mes: month, ...(dia ? { dia_de_gestion: dia } : {}), reglas: rep.rules, total: stats(V), agrupado_por: by, grupos };
}

async function ventaBo(a: Args) {
  const id = String(a.id ?? "").trim();
  const sale = await prisma.crmSale.findUnique({ where: { id: Number(id) || -1 }, select: { month: true } });
  if (!sale) return { error: `No existe la ficha ${id}` };
  const rep = await boReport(sale.month);
  const v = rep.ventas.find((x) => x.id === id);
  if (!v) return { error: `La ficha ${id} es anterior al inicio del seguimiento BO` };
  return { reglas: rep.rules, venta: v };
}

// ── Catálogo de funciones ──

export const TOOLS: Tool[] = [
  {
    name: "catalogo",
    description: "Campañas (clave y nombre), supervisores activos, meses con datos, lista de BO oficiales y tarifas de operadores. Úsalo si no sabes qué valores existen para un filtro.",
    run: async () => {
      const [m, bo, rates] = await Promise.all([meta(), getBoConfig(), getRates()]);
      return { ...m, bo_oficiales: bo.bos, reglas_bo: { ...bo, bos: undefined }, tarifas_operadores_soles_por_minuto: rates };
    },
  },
  {
    name: "resumen_mes_ventas",
    description:
      "Vista ejecutiva del Dashboard de ventas de un mes: total de fichas, éxito, canceladas, abiertas, proyección por días hábiles, comparación con el mismo corte del mes anterior, por campaña, por supervisor y por día.",
    parameters: obj({ mes: MES, campanias: { type: "ARRAY", items: S("Campaña (clave o nombre)"), description: "Opcional: solo estas campañas" } }, ["mes"]),
    run: (a) => monthSummary(monthOf(a.mes), filters(a)),
  },
  {
    name: "ventas_del_dia",
    description: "Ventas de un día: por hora, por campaña, ranking de asesores, asesores sin ventas y comparación con el mismo día de la semana anterior.",
    parameters: obj({ dia: DIA("Día"), campanias: { type: "ARRAY", items: S("Campaña") } }, ["dia"]),
    run: (a) => today(dayOf(a.dia, limaToday()), filters(a)),
  },
  {
    name: "calidad_de_venta",
    description:
      "Calidad: tasa de cancelación por cohorte mensual (ventas maduras de 30+ días), por campaña, motivos de cancelación, cancelaciones a 3 días o menos (responsabilidad del asesor) y calidad de datos.",
    parameters: obj({ meses: I("Cuántos meses hacia atrás (2 a 12, por defecto 6)"), campanias: { type: "ARRAY", items: S("Campaña") } }),
    run: (a) => quality(filters(a), Math.min(Math.max(Number(a.meses) || 6, 2), 12)),
  },
  {
    name: "personas_mes",
    description:
      "Desempeño por asesor en un mes: ventas, éxito, cancelaciones, cancelaciones del asesor, crecimiento vs mes anterior, objetivo y cumplimiento, horas habladas en SICA, conversaciones y ventas por hora.",
    parameters: obj({ mes: MES, campanias: { type: "ARRAY", items: S("Campaña") } }, ["mes"]),
    run: (a) => people(monthOf(a.mes), filters(a)),
  },
  {
    name: "eficiencia_mes",
    description: "Eficiencia por campaña en un mes: ventas frente a horas habladas y llamadas de SICA, y costo telefónico por venta.",
    parameters: obj({ mes: MES, campanias: { type: "ARRAY", items: S("Campaña") } }, ["mes"]),
    run: (a) => efficiency(monthOf(a.mes), filters(a)),
  },
  {
    name: "consultar_fichas",
    description:
      "Consulta libre de las fichas del CRM (cada ficha es una venta) entre dos días, con filtros y agrupación. Con agrupar_por devuelve conteos (fichas, éxito, canceladas, abiertas y %); sin agrupar devuelve el detalle de las fichas (cliente, documento, estado, motivo, BO de fide y contra).",
    parameters: obj({
      desde: DIA("Desde"),
      hasta: DIA("Hasta"),
      campania: S("Campaña (clave o nombre)"),
      asesor: S("Nombre o parte del nombre del asesor"),
      supervisor: S("Nombre o parte del nombre del supervisor"),
      estado: S("Estado del CRM (p. ej. INSTALADO, CANCELADO, PENDIENTE)"),
      agrupar_por: { type: "ARRAY", items: S("Campo", { enum: Object.keys(GROUPS) }), description: "Uno o más campos para agrupar" },
      limite: I("Máximo de filas o grupos"),
    }),
    run: fichas,
  },
  {
    name: "llamadas_sica",
    description:
      "Llamadas de SICA (API de grabaciones) entre dos días, agrupadas por campaña, troncal, día, tipo de marcación (manual o predictivo), duración (menos o más de 1 min) o usuario (horas habladas por asesor o BO).",
    parameters: obj(
      {
        desde: DIA("Desde"),
        hasta: DIA("Hasta"),
        agrupar_por: S("Cómo agrupar", { enum: ["campania", "troncal", "dia", "tipo_marcacion", "duracion", "usuario"] }),
        campania: S("Solo esta campaña de SICA (no aplica a usuario)"),
        usuario: S("Solo este usuario (con agrupar_por=usuario)"),
        limite: I("Máximo de grupos"),
      },
      ["agrupar_por"],
    ),
    run: llamadas,
  },
  {
    name: "consumo_telefonico",
    description: "Reporte de consumo: costo telefónico en soles de un mes por campaña y operador (troncal), cobrado por segundo, con el reparto predictivo/manual y llamadas de menos/más de 1 minuto.",
    parameters: obj({ mes: MES }, ["mes"]),
    run: (a) => consumptionReport(monthOf(a.mes)),
  },
  {
    name: "seguimiento_bo",
    description:
      "Seguimiento BO de las ventas de un mes: llamada de venta, grabación del contrato, fides y contras de Backoffice (se exigen 2 válidas por día hasta el cierre), cancelaciones por responsable y alertas. Agrupa por campaña, asesor, supervisor, semana o BO (llamadas, válidas, fides y contras por BO). Con dia, mide la gestión de ese día.",
    parameters: obj({
      mes: MES,
      agrupar_por: S("Cómo agrupar", { enum: ["campania", "asesor", "supervisor", "semana", "bo"] }),
      campania: S("Solo esta campaña"),
      asesor: S("Solo este asesor"),
      dia: DIA("Día de gestión (opcional)"),
      limite: I("Máximo de grupos"),
    }),
    run: seguimiento,
  },
  {
    name: "detalle_venta_bo",
    description: "Detalle completo del seguimiento de una venta por su id de ficha: llamadas del asesor, grabación, cada llamada de BO con duración y tipificación, y cumplimiento día por día.",
    parameters: obj({ id: S("Id de la ficha del CRM") }, ["id"]),
    run: ventaBo,
  },
];

export const toolDeclarations = TOOLS.map((t) => ({ name: t.name, description: t.description, ...(t.parameters ? { parameters: t.parameters } : {}) }));

export async function runTool(name: string, args: Args) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { error: `No existe la función ${name}` };
  try {
    return compact(await tool.run(args ?? {}));
  } catch (err) {
    return { error: (err as Error).message };
  }
}

export const campaignList = () => Object.entries(CAMPAIGNS).map(([k, c]) => `${k} (${c.label})`).join(", ");
export type { CampaignKey };
