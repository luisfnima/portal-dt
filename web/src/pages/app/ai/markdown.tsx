import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Markdown mínimo para las respuestas de AI DreamTeam: títulos, párrafos, listas, tablas, separadores,
 * citas, negrita, cursiva y código. Arma elementos de React (nunca HTML crudo), así el texto del modelo
 * no puede inyectar nada en la página.
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return <div className={cn("grid gap-3 text-sm leading-relaxed", className)}>{blocks(text)}</div>;
}

function inline(s: string, key = ""): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (t.startsWith("**") || t.startsWith("__")) out.push(<strong key={k}>{inline(t.slice(2, -2), k)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={k} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{t.slice(1, -1)}</code>);
    else out.push(<em key={k}>{inline(t.slice(1, -1), k)}</em>);
    last = m.index + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
const isSep = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

function blocks(text: string): React.ReactNode[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: React.ReactNode[] = [];
  let i = 0;
  let n = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const key = `b${n++}`;
    if (!line.trim()) {
      i++;
      continue;
    }
    // Tabla
    if (line.includes("|") && i + 1 < lines.length && isSep(lines[i + 1]!)) {
      const head = cells(line);
      const align = cells(lines[i + 1]!).map((c) => (c.endsWith(":") && c.startsWith(":") ? "center" : c.endsWith(":") ? "right" : "left"));
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) rows.push(cells(lines[i++]!));
      out.push(
        <div key={key} className="overflow-x-auto rounded-lg border">
          <table className="w-full text-13">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                {head.map((h, j) => (
                  <th key={j} className="px-3 py-2 font-medium whitespace-nowrap" style={{ textAlign: align[j] as "left" }}>
                    {inline(h, `${key}h${j}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((r, ri) => (
                <tr key={ri} className="border-t">
                  {head.map((_, j) => (
                    <td key={j} className="px-3 py-1.5" style={{ textAlign: align[j] as "left" }}>
                      {inline(r[j] ?? "", `${key}r${ri}c${j}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    // Título
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const level = h[1]!.length;
      out.push(
        <p key={key} className={cn("font-semibold tracking-tight", level <= 2 ? "mt-1 text-base" : "text-sm")}>
          {inline(h[2]!, key)}
        </p>,
      );
      i++;
      continue;
    }
    // Separador
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(<hr key={key} className="border-border" />);
      i++;
      continue;
    }
    // Cita
    if (/^\s*>/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) q.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      out.push(
        <blockquote key={key} className="border-l-2 border-brand pl-3 text-muted-foreground">
          {inline(q.join(" "), key)}
        </blockquote>,
      );
      continue;
    }
    // Lista (con un nivel de anidación)
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const items: { text: string; sub: string[] }[] = [];
      while (i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]!) || (/^\s{2,}\S/.test(lines[i]!) && items.length))) {
        const l = lines[i]!;
        const indent = l.match(/^\s*/)![0].length;
        const body = l.replace(/^\s*([-*+]|\d+[.)])\s+/, "");
        if (indent >= 2 && items.length) items.at(-1)!.sub.push(body.trim());
        else items.push({ text: body, sub: [] });
        i++;
      }
      const List = ordered ? "ol" : "ul";
      out.push(
        <List key={key} className={cn("grid gap-1 pl-5", ordered ? "list-decimal" : "list-disc")}>
          {items.map((it, j) => (
            <li key={j}>
              {inline(it.text, `${key}i${j}`)}
              {it.sub.length > 0 && (
                <ul className="mt-1 grid list-[circle] gap-0.5 pl-5">
                  {it.sub.map((s, k) => (
                    <li key={k}>{inline(s, `${key}i${j}s${k}`)}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </List>,
      );
      continue;
    }
    // Párrafo
    const p: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,6}\s|\s*([-*+]|\d+[.)])\s+|\s*>|\s*(-{3,}|\*{3,})\s*$)/.test(lines[i]!) && !(lines[i]!.includes("|") && isSep(lines[i + 1] ?? ""))) p.push(lines[i++]!);
    out.push(<p key={key}>{inline(p.join(" "), key)}</p>);
  }
  return out;
}
