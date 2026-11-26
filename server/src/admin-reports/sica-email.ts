/**
 * Correo del reporte de consumos (SICA) para el Centro de Reportes.
 * HTML con estilos en línea (los clientes de correo ignoran <style>), mismos colores que la pantalla:
 *   los colores, el logo, la fuente y el pie salen de Marca empresa (lib/brand.ts)
 */
import { consumptionReport } from "./sica.js";
import { limaToday } from "../reports/time.js";
import { emailDocument, emailHeader, type EmailBrand } from "../lib/brand.js";

type Report = Awaited<ReturnType<typeof consumptionReport>>;
type Base = Report["total"];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const soles = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = new Intl.NumberFormat("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 0 });
const money = (n: number) => soles.format(n);
/** Siempre por segundo exacto */
const cost = (s: { costSec: { mobile: number; fixed: number } }) => s.costSec.mobile + s.costSec.fixed;
const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

export type SicaPeriod = "current" | "previous";

/** Mes que cubre el reporte: el mes en curso o el anterior (hora de Lima) */
export function monthFor(period: SicaPeriod, today = limaToday()) {
  const [y, m] = today.split("-").map(Number) as [number, number];
  if (period === "current") return `${y}-${String(m).padStart(2, "0")}`;
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

export function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const s = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("es-PE", { month: "long", year: "numeric", timeZone: "UTC" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const dm = (d: string | null) => (d ? d.split("-").reverse().slice(0, 2).join("/") : "—");

/** Barra 100 % en tabla (los correos no soportan flex) */
function splitBar(a: number, b: number, colorA: string, colorB: string, height = 10) {
  const pa = a + b ? Math.max(0, Math.min(100, Math.round((a / (a + b)) * 100))) : 0;
  const cell = (w: number, c: string) => (w > 0 ? `<td style="width:${w}%;background:${c};height:${height}px;line-height:${height}px;font-size:0;">&nbsp;</td>` : "");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;border-radius:${height}px;overflow:hidden;background:#f0f0f0;"><tr>${cell(pa, colorA)}${cell(100 - pa, colorB)}</tr></table>`;
}

const dot = (c: string) => `<span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${c};margin-right:5px;"></span>`;

function kpi(label: string, value: string, hint: string, color?: string) {
  return `<td style="padding:4px;width:25%;vertical-align:top;">
    <div style="border:1px solid #e5e5e5;border-radius:8px;padding:12px 14px;${color ? `border-top:3px solid ${color};` : ""}">
      <div style="font-size:12px;color:#737373;">${label}</div>
      <div style="font-size:20px;font-weight:700;margin-top:4px;">${value}</div>
      <div style="font-size:11px;color:#737373;margin-top:4px;">${hint}</div>
    </div></td>`;
}

export function renderSicaEmail(data: Report, opts: { title: string; subtitle?: string | null; brand: EmailBrand }) {
  // Colores de los cortes: los de Marca empresa
  const COLORS = opts.brand.chart;
  const t = data.total;
  const p = t.parts;
  const all = cost(t);
  const pred = cost(p.predictive);
  const man = cost(p.manual);
  const short = cost(p.short);
  const long = cost(p.long);
  const avgShort = p.short.calls ? (p.short.secMobile + p.short.secFixed + p.short.secOther) / p.short.calls : 0;
  const top = data.campaigns[0];
  const range = data.coverage.days ? `Llamadas del ${dm(data.coverage.from)} al ${dm(data.coverage.to)}` : "Sin llamadas descargadas";

  const th = (label: string, color: string, bg: string, span = 2) =>
    `<th colspan="${span}" style="padding:8px 8px 4px;text-align:center;font-size:12px;font-weight:700;color:#171717;background:${bg};border-top:3px solid ${color};">${dot(color)}${label}</th>`;
  const sub = (label: string, bg: string) => `<th style="padding:4px 8px 8px;text-align:right;font-size:11px;font-weight:600;color:#737373;background:${bg};">${label}</th>`;
  const part = (s: { calls: number; costSec: { mobile: number; fixed: number } }, bg: string, color: string) =>
    `<td style="padding:8px;text-align:right;color:#737373;background:${bg};">${int.format(s.calls)}</td><td style="padding:8px;text-align:right;font-weight:600;color:${color};background:${bg};">${amount.format(cost(s))}</td>`;
  const BG = { predictive: "#F5F5F5", manual: "#FAFAFA", short: "#FEF2F2", long: "#FFF7F7" };

  const row = (name: string, r: Base, strong = false) => {
    const c = cost(r);
    const style = strong ? "font-weight:700;border-top:2px solid #171717;" : "border-top:1px solid #eeeeee;";
    return `<tr style="${style}">
      <td style="padding:8px;font-weight:600;white-space:nowrap;">${esc(name)}</td>
      <td style="padding:8px;text-align:right;white-space:nowrap;">
        <div style="font-weight:700;">${money(c)}</div>
        <div style="width:120px;margin:4px 0 2px auto;">${splitBar(cost(r.parts.predictive), cost(r.parts.manual), COLORS.predictive, COLORS.manual, 4)}</div>
        <div style="width:120px;margin-left:auto;">${splitBar(cost(r.parts.short), cost(r.parts.long), COLORS.short, COLORS.long, 4)}</div>
      </td>
      <td style="padding:8px;text-align:right;color:#737373;">${share(c, all)}%</td>
      <td style="padding:8px;text-align:right;">${int.format(r.calls)}</td>
      ${part(r.parts.predictive, BG.predictive, COLORS.predictive)}
      ${part(r.parts.manual, BG.manual, "#525252")}
      ${part(r.parts.short, BG.short, COLORS.short)}
      ${part(r.parts.long, BG.long, "#B91C1C")}
    </tr>`;
  };

  const legendBar = (label: string, a: [string, number, string], b: [string, number, string]) => `
    <td style="padding:0 8px;vertical-align:top;width:50%;">
      <div style="font-size:12px;font-weight:600;color:#525252;margin-bottom:6px;">${label}</div>
      ${splitBar(a[1], b[1], a[2], b[2])}
      <div style="font-size:12px;margin-top:6px;">${dot(a[2])}${a[0]} · <b>${money(a[1])}</b> <span style="color:#737373;">(${share(a[1], a[1] + b[1])}%)</span></div>
      <div style="font-size:12px;margin-top:2px;">${dot(b[2])}${b[0]} · <b>${money(b[1])}</b> <span style="color:#737373;">(${share(b[1], a[1] + b[1])}%)</span></div>
    </td>`;

  const body = `
    ${emailHeader(opts.brand, {
      kicker: "Reportes administrativos",
      title: opts.title,
      subtitle: `${monthLabel(data.month)}${opts.subtitle && opts.subtitle !== opts.title ? ` · ${esc(opts.subtitle)}` : ""} · ${range} · coste por segundo exacto`,
    })}

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 -4px 12px;"><tr>
      ${kpi("Coste del mes", money(all), `${int.format(t.calls)} llamadas`)}
      ${kpi("Marcador predictivo", money(pred), `${share(pred, all)}% del coste · ${int.format(p.predictive.calls)} llamadas`, COLORS.predictive)}
      ${kpi("Llamadas manuales", money(man), `${share(man, all)}% del coste · ${int.format(p.manual.calls)} llamadas`, COLORS.manual)}
      ${kpi("Menos de 1 minuto", money(short), `${share(short, all)}% del coste · ${int.format(p.short.calls)} llamadas`, COLORS.short)}
    </tr></table>

    <div style="border:1px solid #e5e5e5;border-radius:8px;padding:14px 16px;margin-bottom:16px;">
      <div style="font-size:14px;font-weight:700;margin-bottom:8px;">Cómo se forma el coste</div>
      <p style="font-size:13px;line-height:1.55;margin:0 0 6px;">Se pagaron <b>${money(all)}</b> por <b>${int.format(t.calls)}</b> llamadas. El <b>marcador predictivo</b> generó el <b>${share(pred, all)}%</b> del coste (${money(pred)}) y las <b>llamadas manuales</b> el ${share(man, all)}% (${money(man)}).</p>
      <p style="font-size:13px;line-height:1.55;margin:0 0 6px;">El <b>${share(p.short.calls, t.calls)}%</b> de las llamadas duró <b>menos de un minuto</b> (${Math.round(avgShort)} s en promedio: buzones, no contesta, cuelgues) y se llevó <b style="color:${COLORS.short};">${money(short)}</b>, el ${share(short, all)}% del coste. Las de un minuto o más, donde hay conversación, fueron ${int.format(p.long.calls)} y costaron ${money(long)}.</p>
      ${top ? `<p style="font-size:13px;line-height:1.55;margin:0 0 12px;color:#525252;">La campaña que más gasta es <b style="color:#171717;">${esc(top.name)}</b>: ${money(cost(top))}, el ${share(cost(top), all)}% del total.</p>` : ""}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 -8px;"><tr>
        ${legendBar("Quién marca", ["Predictivo", pred, COLORS.predictive], ["Manual", man, COLORS.manual])}
        ${legendBar("Cuánto dura", ["Menos de 1 min", short, COLORS.short], ["1 min o más", long, COLORS.long])}
      </tr></table>
    </div>

    <div style="font-size:14px;font-weight:700;margin-bottom:4px;">Coste por campaña</div>
    <div style="font-size:12px;color:#737373;margin-bottom:8px;">Las barras bajo cada coste muestran quién marca (predictivo / manual) y cuánto dura (menos / más de 1 minuto), con los colores de la tabla.</div>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:12px;">
      <thead>
        <tr>
          <th rowspan="2" style="padding:8px;text-align:left;font-size:11px;color:#737373;vertical-align:bottom;border-bottom:1px solid #e5e5e5;">Campaña</th>
          <th rowspan="2" style="padding:8px;text-align:right;font-size:11px;color:#737373;vertical-align:bottom;border-bottom:1px solid #e5e5e5;">Coste total</th>
          <th rowspan="2" style="padding:8px;text-align:right;font-size:11px;color:#737373;vertical-align:bottom;border-bottom:1px solid #e5e5e5;">%</th>
          <th rowspan="2" style="padding:8px;text-align:right;font-size:11px;color:#737373;vertical-align:bottom;border-bottom:1px solid #e5e5e5;">Llamadas</th>
          ${th("Predictivo", COLORS.predictive, BG.predictive)}
          ${th("Manual", COLORS.manual, BG.manual)}
          ${th("Menos de 1 min", COLORS.short, BG.short)}
          ${th("1 min o más", COLORS.long, BG.long)}
        </tr>
        <tr style="border-bottom:1px solid #e5e5e5;">
          ${sub("Llamadas", BG.predictive)}${sub("S/", BG.predictive)}
          ${sub("Llamadas", BG.manual)}${sub("S/", BG.manual)}
          ${sub("Llamadas", BG.short)}${sub("S/", BG.short)}
          ${sub("Llamadas", BG.long)}${sub("S/", BG.long)}
        </tr>
      </thead>
      <tbody>
        ${data.campaigns.map((c) => row(c.name, c)).join("")}
        ${data.campaigns.length ? row("Total", t, true) : `<tr><td colspan="12" style="padding:16px;text-align:center;color:#737373;">Sin llamadas en este periodo</td></tr>`}
      </tbody>
    </table>
    <p style="font-size:11px;color:#a3a3a3;margin:16px 0 0;">Fuente: API de grabaciones de SICA. Coste = duración en segundos ÷ 60 × tarifa del operador (soles por minuto). Predictivo incluye el progresivo.</p>`;

  return emailDocument(opts.brand, body, 1000);
}
