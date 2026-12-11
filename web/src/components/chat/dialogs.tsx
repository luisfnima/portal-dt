import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { LogOut, Plus, Search, UserMinus, X } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Label, SwitchRow, Textarea } from "@/components/ui/form";
import { Dialog, DialogContent, DialogHeader, useConfirm } from "@/components/ui/overlay";
import { CHAT_KEYS, useChat } from "./chat-provider";
import { PresenceAvatar } from "./presence-avatar";
import type { ChatContact, Conversation } from "./types";

// ─── Encuesta ────────────────────────────────────────────────────────────────

export function PollDialog({ conversationId, open, onOpenChange }: { conversationId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [question, setQuestion] = React.useState("");
  const [options, setOptions] = React.useState(["", ""]);
  const [multiple, setMultiple] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setQuestion("");
      setOptions(["", ""]);
      setMultiple(false);
    }
  }, [open]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post(`/chat/conversations/${conversationId}/polls`, { question, options: options.map((o) => o.trim()).filter(Boolean), multiple });
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader title="Nueva encuesta" description="Todos en el chat pueden votar y ver los resultados en vivo." />
        <form onSubmit={submit} className="grid gap-4">
          <Field label="Pregunta" htmlFor="poll-q">
            <Input id="poll-q" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={200} placeholder="¿Dónde almorzamos el viernes?" autoFocus />
          </Field>
          <div className="grid gap-2">
            <Label>Opciones</Label>
            {options.map((o, i) => (
              <div key={i} className="flex gap-2">
                <Input value={o} maxLength={100} placeholder={`Opción ${i + 1}`} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} />
                {options.length > 2 && (
                  <Button type="button" variant="ghost" size="icon" aria-label="Quitar opción" onClick={() => setOptions(options.filter((_, j) => j !== i))}>
                    <X />
                  </Button>
                )}
              </div>
            ))}
            {options.length < 10 && (
              <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setOptions([...options, ""])}>
                <Plus /> Agregar opción
              </Button>
            )}
          </div>
          <label className="flex items-center gap-2 text-13">
            <Checkbox checked={multiple} onCheckedChange={(v) => setMultiple(v === true)} /> Permitir varias respuestas
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={busy}>
              Publicar encuesta
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Selector de personas ────────────────────────────────────────────────────

function PeoplePicker({ contacts, selected, onToggle, exclude }: { contacts: ChatContact[]; selected: Set<string>; onToggle: (id: string) => void; exclude?: Set<string> }) {
  const [q, setQ] = React.useState("");
  const list = contacts.filter((c) => !exclude?.has(c.id) && `${c.name} ${c.area ?? ""} ${c.position ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="grid gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o área" className="pl-9" />
      </div>
      <div className="max-h-64 overflow-y-auto rounded-md border">
        {list.length ? (
          list.map((c) => (
            <label key={c.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent">
              <Checkbox checked={selected.has(c.id)} onCheckedChange={() => onToggle(c.id)} />
              <PresenceAvatar name={c.name} avatarUrl={c.presence.avatarUrl} status={c.presence.status} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-13 font-medium">{c.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{[c.position, c.area].filter(Boolean).join(" · ") || c.role.name}</span>
              </span>
            </label>
          ))
        ) : (
          <p className="p-4 text-center text-13 text-muted-foreground">No hay coincidencias</p>
        )}
      </div>
    </div>
  );
}

const useContactList = () => {
  const { contactsById } = useChat();
  return React.useMemo(() => [...contactsById.values()], [contactsById]);
};

// ─── Nuevo grupo ─────────────────────────────────────────────────────────────

/** Grupo privado (solo quienes agregas) o canal abierto (cualquiera lo encuentra en "Canales" y se une) */
export function NewGroupDialog({ open, onOpenChange, channel: asChannel = false }: { open: boolean; onOpenChange: (o: boolean) => void; channel?: boolean }) {
  const { openConversation } = useChat();
  const qc = useQueryClient();
  const contacts = useContactList();
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [isPublic, setIsPublic] = React.useState(asChannel);
  const [selected, setSelected] = React.useState(new Set<string>());
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setTitle("");
      setDescription("");
      setIsPublic(asChannel);
      setSelected(new Set());
    }
  }, [open, asChannel]);

  const toggle = (id: string) => setSelected((prev) => (prev.has(id) ? new Set([...prev].filter((x) => x !== id)) : new Set([...prev, id])));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { id } = await api.post<{ id: string }>("/chat/conversations/group", { title, memberIds: [...selected], isPublic, description: isPublic ? description : "" });
      await qc.invalidateQueries({ queryKey: CHAT_KEYS.conversations });
      if (isPublic) await qc.invalidateQueries({ queryKey: CHANNELS_KEY });
      onOpenChange(false);
      openConversation(id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader
          title={isPublic ? "Nuevo canal" : "Nuevo grupo"}
          description={isPublic ? "Un canal es abierto: cualquiera del portal lo encuentra y se une." : "Solo las personas que agregues ven el grupo."}
        />
        <form onSubmit={submit} className="grid gap-4">
          <SwitchRow
            title="Canal abierto"
            description="Aparece en «Canales» para toda la empresa (por campaña, sede o tema)."
            checked={isPublic}
            onCheckedChange={setIsPublic}
          />
          <Field label={isPublic ? "Nombre del canal" : "Nombre del grupo"} htmlFor="group-title">
            <Input id="group-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} placeholder={isPublic ? "vodafone-portabilidad" : "Supervisores Sede 2"} autoFocus />
          </Field>
          {isPublic && (
            <Field label="Descripción" htmlFor="group-desc" hint="Opcional. Para qué es el canal.">
              <Textarea id="group-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} rows={2} placeholder="Novedades y dudas de la campaña de portabilidad" />
            </Field>
          )}
          <Field label={`${isPublic ? "Invitar ahora (opcional)" : "Integrantes"}${selected.size ? ` (${selected.size})` : ""}`}>
            <PeoplePicker contacts={contacts} selected={selected} onToggle={toggle} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={busy} disabled={title.trim().length < 2 || (!isPublic && !selected.size)}>
              {isPublic ? "Crear canal" : "Crear grupo"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export const CHANNELS_KEY = ["chat", "channels"];

// ─── Ajustes del grupo ───────────────────────────────────────────────────────

export function GroupSettingsDialog({ conversation, open, onOpenChange }: { conversation: Conversation; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { userId, contactsById, closeWindow } = useChat();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const contacts = useContactList();
  const [title, setTitle] = React.useState(conversation.title ?? "");
  const [description, setDescription] = React.useState(conversation.description ?? "");
  const [adding, setAdding] = React.useState(false);
  const [selected, setSelected] = React.useState(new Set<string>());
  const [busy, setBusy] = React.useState(false);
  const isOwner = conversation.members.find((m) => m.id === userId)?.role === "OWNER";

  React.useEffect(() => {
    if (open) {
      setTitle(conversation.title ?? "");
      setDescription(conversation.description ?? "");
      setAdding(false);
      setSelected(new Set());
    }
  }, [open, conversation.title, conversation.description]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: CHAT_KEYS.conversations });
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string, name: string) => {
    const leaving = id === userId;
    const ok = await confirm({
      title: leaving ? "¿Salir del grupo?" : `¿Sacar a ${name}?`,
      description: leaving ? "Dejarás de ver los mensajes del grupo." : "Dejará de ver los mensajes del grupo.",
      confirmText: leaving ? "Salir" : "Sacar",
      destructive: true,
    });
    if (!ok) return;
    if (await run(() => api.del(`/chat/conversations/${conversation.id}/members/${id}`)))
      if (leaving) {
        onOpenChange(false);
        closeWindow(conversation.id);
      }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader
          title={conversation.isPublic ? "Ajustes del canal" : "Ajustes del grupo"}
          description={`${conversation.isPublic ? "Canal abierto · " : ""}${conversation.members.length} integrantes`}
        />
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api.patch(`/chat/conversations/${conversation.id}`, { title, ...(conversation.isPublic ? { description } : {}) }));
          }}
        >
          <Field label="Nombre" htmlFor="group-name">
            <Input id="group-name" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} />
          </Field>
          {conversation.isPublic && (
            <Field label="Descripción" htmlFor="group-desc">
              <Textarea id="group-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} rows={2} />
            </Field>
          )}
          <Button
            type="submit"
            variant="outline"
            className="justify-self-end"
            disabled={busy || title.trim().length < 2 || (title.trim() === conversation.title && description.trim() === (conversation.description ?? ""))}
          >
            Guardar
          </Button>
        </form>
        {adding ? (
          <div className="grid gap-3">
            <PeoplePicker contacts={contacts} selected={selected} exclude={new Set(conversation.members.map((m) => m.id))} onToggle={(id) => setSelected((p) => (p.has(id) ? new Set([...p].filter((x) => x !== id)) : new Set([...p, id])))} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setAdding(false)}>
                Cancelar
              </Button>
              <Button
                loading={busy}
                disabled={!selected.size}
                onClick={async () => {
                  if (await run(() => api.post(`/chat/conversations/${conversation.id}/members`, { userIds: [...selected] }))) {
                    setAdding(false);
                    setSelected(new Set());
                  }
                }}
              >
                Agregar {selected.size || ""}
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-2">
            <div className="flex items-center justify-between">
              <Label>Integrantes</Label>
              <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                <Plus /> Agregar personas
              </Button>
            </div>
            <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
              {conversation.members.map((m) => {
                const c = contactsById.get(m.id);
                return (
                  <li key={m.id} className="flex items-center gap-3 px-3 py-2">
                    <PresenceAvatar name={m.name} avatarUrl={c?.presence.avatarUrl} status={m.id === userId ? undefined : c?.presence.status} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-13">
                      {m.name}
                      {m.id === userId && " (tú)"}
                    </span>
                    {m.role === "OWNER" && <span className="text-xs text-muted-foreground">Creador</span>}
                    {m.id === userId ? (
                      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => remove(m.id, m.name)}>
                        <LogOut /> Salir
                      </Button>
                    ) : (
                      isOwner && (
                        <Button size="icon-sm" variant="ghost" aria-label={`Sacar a ${m.name}`} onClick={() => remove(m.id, m.name)}>
                          <UserMinus />
                        </Button>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
