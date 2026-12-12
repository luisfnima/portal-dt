import * as React from "react";
import { Popover } from "radix-ui";
import { Check, Plus, Search, X } from "lucide-react";
import { PresenceAvatar } from "@/components/chat/presence-avatar";
import { cn } from "@/lib/utils";
import { usePeople } from "../people/shared";

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Elegir varias personas: fotos elegidas como fichas y un buscador desplegable */
export function PeoplePicker({
  value,
  onChange,
  placeholder = "Agregar persona",
  max,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  placeholder?: string;
  max?: number;
}) {
  const { data: people } = usePeople();
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const byId = new Map((people ?? []).map((p) => [p.id, p]));
  const selected = value.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => !!p);
  const results = (people ?? [])
    .filter((p) => !q || norm(`${p.name} ${p.position ?? ""} ${p.area ?? ""}`).includes(norm(q)))
    .sort((a, b) => Number(value.includes(b.id)) - Number(value.includes(a.id)) || a.name.localeCompare(b.name))
    .slice(0, 60);
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : max && value.length >= max ? value : [...value, id]);

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {selected.map((p) => (
        <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full border bg-background py-0.5 pr-1 pl-0.5 text-xs font-medium">
          <PresenceAvatar name={p.name} avatarUrl={p.presence.avatarUrl} size="sm" className="[&>*:first-child]:size-5 [&>*:first-child]:text-[8px]" />
          {p.name.split(" ").slice(0, 2).join(" ")}
          <button type="button" onClick={() => toggle(p.id)} className="grid size-4 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Quitar a ${p.name}`}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button type="button" className="inline-flex h-7 items-center gap-1 rounded-full border border-dashed px-2.5 text-xs text-muted-foreground hover:border-solid hover:bg-accent hover:text-foreground">
            <Plus className="size-3.5" /> {placeholder}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="start" sideOffset={6} className="z-[60] w-72 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg outline-none data-[state=open]:animate-in">
            <div className="flex items-center gap-2 border-b px-3">
              <Search className="size-4 text-muted-foreground" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre, cargo o área…" className="h-10 flex-1 bg-transparent text-13 outline-none placeholder:text-muted-foreground" />
            </div>
            <ul className="max-h-64 overflow-y-auto p-1">
              {results.map((p) => {
                const on = value.includes(p.id);
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => toggle(p.id)} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-accent">
                      <PresenceAvatar name={p.name} avatarUrl={p.presence.avatarUrl} status={p.presence.status} size="sm" />
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate text-13 font-medium">{p.name}</span>
                        <span className="truncate text-[11px] text-muted-foreground">{[p.position || p.role.name, p.area].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span className={cn("grid size-4 place-items-center rounded-[4px] border", on && "border-brand bg-brand text-white")}>{on && <Check className="size-3" strokeWidth={3} />}</span>
                    </button>
                  </li>
                );
              })}
              {!results.length && <li className="px-3 py-6 text-center text-13 text-muted-foreground">Nadie coincide con “{q}”.</li>}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
