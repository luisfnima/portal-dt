/** Objetivos: promedio de los 3 meses completos anteriores, en vivo o fijado el día 1 */
import { prisma } from "../lib/prisma.js";
import { isCancelled, isSuccess, personLabel } from "./rules.js";

export const prevMonths = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, mo - 2 - i, 1)).toISOString().slice(0, 7));
};

/** Promedio de los 3 meses completos anteriores (en vivo) por asesor y campaña */
export async function liveAverages(m: string) {
  const months = prevMonths(m, 3);
  const sales = await prisma.crmSale.findMany({ where: { month: { in: months } }, select: { agentKey: true, campaignKey: true, supervisorKey: true, status: true, saleAt: true } });
  const by = new Map<string, { agentKey: string; campaignKey: string; supervisorKey: string; last: Date; brutas: number; instaladas: number; canceladas: number }>();
  for (const s of sales) {
    const k = `${s.campaignKey}|${s.agentKey}`;
    const a = by.get(k) ?? { agentKey: s.agentKey, campaignKey: s.campaignKey, supervisorKey: s.supervisorKey, last: s.saleAt, brutas: 0, instaladas: 0, canceladas: 0 };
    by.set(k, a);
    a.brutas++;
    if (isSuccess(s.campaignKey, s.status)) a.instaladas++;
    if (isCancelled(s.status)) a.canceladas++;
    if (s.saleAt > a.last) {
      a.last = s.saleAt;
      a.supervisorKey = s.supervisorKey;
    }
  }
  return [...by.values()].map((a) => ({ ...a, brutas: a.brutas / 3, instaladas: a.instaladas / 3, canceladas: a.canceladas / 3 }));
}

/** Fija el promedio del mes (lo llama el worker el día 1; si ya existe no lo toca) */
export async function snapshotAverages(m: string) {
  if (await prisma.salesAverage.count({ where: { month: m } })) return 0;
  const rows = await liveAverages(m);
  await prisma.salesAverage.createMany({
    data: rows.map((r) => ({ month: m, campaignKey: r.campaignKey, agentKey: r.agentKey, agent: personLabel(r.agentKey), supervisor: r.supervisorKey, brutas: r.brutas, instaladas: r.instaladas, canceladas: r.canceladas })),
    skipDuplicates: true,
  });
  return rows.length;
}

