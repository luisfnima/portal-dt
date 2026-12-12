import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, Flag, ListChecks, Loader2, Send, Tag, Trash2, Users, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/auth";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, SwitchRow, Textarea } from "@/components/ui/form";
import { Dialog, DialogContent, DialogHeader, Sheet, SheetBody, SheetContent, SheetFooter, SheetHeader, useConfirm } from "@/components/ui/overlay";
import { Skeleton } from "@/components/ui/misc";
import { cn, timeAgo } from "@/lib/utils";
import { PRIORITY_META, STATUS_LABEL, TASK_COLUMNS, TASK_KEYS, type Board, type ChecklistItem, type TaskDetail, type TaskPriority, type TaskStatus } from "../workspace/data";
import { PeoplePicker } from "../workspace/people-picker";
import { PersonAvatar } from "../workspace/ui";

// ─── Tablero ──────────────────────────────────────────────────────────────────

export function BoardDialog({ open, board, onOpenChange, onSaved }: { open: boolean; board?: Board; onOpenChange: (o: boolean) => void; onSaved?: (id: string) => void }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [isPublic, setIsPublic] = React.useState(true);
  const [members, setMembers] = React.useState<string[]>([]);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setName(board?.name ?? "");
    setDescription(board?.description ?? "");
    setIsPublic(board?.isPublic ?? true);
    setMembers(board ? board.members.map((m) => m.id).filter((id) => id !== user?.id) : []);
  }, [open, board, user?.id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { name, description, isPublic, memberIds: members };
      const id = board ? (await api.patch(`/tasks/boards/${board.id}`, body), board.id) : (await api.post<{ id: string }>("/tasks/boards", body)).id;
      await qc.invalidateQueries({ queryKey: TASK_KEYS.boards });
      toast.success(board ? "Tablero actualizado" : "Tablero creado");
      onSaved?.(id);
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader title={board ? "Editar tablero" : "Nuevo tablero"} description="Un tablero por campaña, área o proyecto." />
        <form onSubmit={submit} className="grid gap-4">
          <Field label="Nombre">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej.: Campaña Vodafone · Diciembre" required minLength={2} maxLength={80} autoFocus />
          </Field>
          <Field label="Descripción" hint="Opcional: para qué es el tablero.">
            <Input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="Metas y pendientes del equipo de portabilidad" />
          </Field>
          <div className="rounded-lg border px-4">
            <SwitchRow title="Abierto a toda la empresa" description="Si lo apagas, solo lo ven y editan sus miembros." checked={isPublic} onCheckedChange={setIsPublic} />
          </div>
          <Field label={isPublic ? "Miembros (opcional)" : "Miembros"} hint="Reciben un aviso y lo ven en sus tableros.">
            <PeoplePicker value={members} onChange={setMembers} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={saving}>
              {board ? "Guardar" : "Crear tablero"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Tarea ────────────────────────────────────────────────────────────────────

type Draft = {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string;
  labels: string[];
  checklist: ChecklistItem[];
  assigneeIds: string[];
};

const emptyDraft = (status: TaskStatus): Draft => ({ title: "", description: "", status, priority: "MEDIUM", dueDate: "", labels: [], checklist: [], assigneeIds: [] });

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));

/** Drawer de una tarea: crear (newStatus) o ver y editar (taskId); cada cambio se guarda al momento */
export function TaskSheet({ board, taskId, newStatus, onClose }: { board: Board; taskId: string | null; newStatus: TaskStatus | null; onClose: () => void }) {
  const open = !!taskId || !!newStatus;
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent size="lg">
        {taskId ? <TaskEditor key={taskId} board={board} taskId={taskId} onClose={onClose} /> : newStatus ? <TaskCreator key={newStatus} board={board} status={newStatus} onClose={onClose} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function TaskCreator({ board, status, onClose }: { board: Board; status: TaskStatus; onClose: () => void }) {
  const qc = useQueryClient();
  const [d, setD] = React.useState<Draft>(() => emptyDraft(status));
  const [saving, setSaving] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post(`/tasks/boards/${board.id}/tasks`, { ...d, dueDate: d.dueDate || null });
      await qc.invalidateQueries({ queryKey: ["tasks"] });
      toast.success("Tarea creada");
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader title="Nueva tarea" description={`En «${board.name}» · ${STATUS_LABEL[status]}`} />
      <SheetBody className="grid content-start gap-5">
        <Field label="Título" htmlFor="task-title">
          <Input id="task-title" value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="Ej.: Preparar guion de la promo navideña" required maxLength={160} autoFocus />
        </Field>
        <TaskFields d={d} set={(patch) => setD({ ...d, ...patch })} />
        <Field label="Descripción">
          <Textarea value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder="Qué hay que hacer, enlaces, criterios para darla por terminada…" maxLength={4000} />
        </Field>
        <Checklist items={d.checklist} onChange={(checklist) => setD({ ...d, checklist })} />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={saving}>
          Crear tarea
        </Button>
      </SheetFooter>
    </form>
  );
}

/** Estado, prioridad, fecha, responsables y etiquetas */
function TaskFields({ d, set }: { d: Pick<Draft, "status" | "priority" | "dueDate" | "assigneeIds" | "labels">; set: (patch: Partial<Draft>) => void }) {
  const [label, setLabel] = React.useState("");
  const addLabel = () => {
    const l = label.trim().slice(0, 24);
    if (l && !d.labels.includes(l) && d.labels.length < 6) set({ labels: [...d.labels, l] });
    setLabel("");
  };
  return (
    <dl className="grid gap-x-4 gap-y-3 rounded-xl border bg-surface/50 p-4 sm:grid-cols-[120px_1fr]">
      <dt className="flex items-center gap-2 text-13 text-muted-foreground">
        <ListChecks className="size-4" /> Estado
      </dt>
      <dd>
        <NativeSelect value={d.status} onChange={(e) => set({ status: e.target.value as TaskStatus })} className="h-8 w-full sm:w-56">
          {TASK_COLUMNS.map((c) => (
            <option key={c.status} value={c.status}>
              {c.label}
            </option>
          ))}
        </NativeSelect>
      </dd>
      <dt className="flex items-center gap-2 text-13 text-muted-foreground">
        <Flag className="size-4" /> Prioridad
      </dt>
      <dd className="flex flex-wrap gap-1.5">
        {(Object.keys(PRIORITY_META) as TaskPriority[])
          .sort((a, b) => PRIORITY_META[b].rank - PRIORITY_META[a].rank)
          .map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => set({ priority: p })}
              className={cn("h-7 rounded-md px-2.5 text-xs font-semibold transition-shadow", PRIORITY_META[p].className, d.priority === p ? "ring-2 ring-foreground/70 ring-offset-1 ring-offset-card" : "opacity-60 hover:opacity-100")}
              aria-pressed={d.priority === p}
            >
              {PRIORITY_META[p].label}
            </button>
          ))}
      </dd>
      <dt className="flex items-center gap-2 text-13 text-muted-foreground">
        <CalendarClock className="size-4" /> Fecha límite
      </dt>
      <dd className="flex items-center gap-2">
        <Input type="date" value={d.dueDate} onChange={(e) => set({ dueDate: e.target.value })} className="h-8 w-full sm:w-56" />
        {d.dueDate && (
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => set({ dueDate: "" })} aria-label="Quitar fecha">
            <X />
          </Button>
        )}
      </dd>
      <dt className="flex items-center gap-2 text-13 text-muted-foreground">
        <Users className="size-4" /> Responsables
      </dt>
      <dd>
        <PeoplePicker value={d.assigneeIds} onChange={(assigneeIds) => set({ assigneeIds })} placeholder="Asignar" max={20} />
      </dd>
      <dt className="flex items-center gap-2 text-13 text-muted-foreground">
        <Tag className="size-4" /> Etiquetas
      </dt>
      <dd className="flex flex-wrap items-center gap-1.5">
        {d.labels.map((l) => (
          <span key={l} className="inline-flex items-center gap-1 rounded-md bg-muted py-0.5 pr-1 pl-2 text-xs font-medium">
            {l}
            <button type="button" onClick={() => set({ labels: d.labels.filter((x) => x !== l) })} className="rounded text-muted-foreground hover:text-foreground" aria-label={`Quitar ${l}`}>
              <X className="size-3" />
            </button>
          </span>
        ))}
        {d.labels.length < 6 && (
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                addLabel();
              }
            }}
            onBlur={addLabel}
            placeholder="+ Etiqueta"
            className="h-7 w-28 rounded-md border border-dashed bg-transparent px-2 text-xs outline-none placeholder:text-muted-foreground focus:border-solid focus:border-brand/60"
          />
        )}
      </dd>
    </dl>
  );
}

function Checklist({ items, onChange }: { items: ChecklistItem[]; onChange: (items: ChecklistItem[]) => void }) {
  const [text, setText] = React.useState("");
  const done = items.filter((i) => i.done).length;
  const add = () => {
    const t = text.trim();
    if (!t || items.length >= 30) return;
    onChange([...items, { id: newId(), text: t.slice(0, 200), done: false }]);
    setText("");
  };
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between">
        <p className="text-13 font-medium">Lista de pasos</p>
        {items.length > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {done} de {items.length}
          </span>
        )}
      </div>
      {items.length > 0 && (
        <ul className="grid gap-1">
          {items.map((i) => (
            <li key={i.id} className="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-accent/60">
              <button
                type="button"
                onClick={() => onChange(items.map((x) => (x.id === i.id ? { ...x, done: !x.done } : x)))}
                className={cn("grid size-4 shrink-0 place-items-center rounded-[4px] border", i.done && "border-brand bg-brand text-white")}
                aria-label={i.done ? "Marcar como pendiente" : "Marcar como hecho"}
              >
                {i.done && <Check className="size-3" strokeWidth={3} />}
              </button>
              <span className={cn("flex-1 text-13", i.done && "text-muted-foreground line-through")}>{i.text}</span>
              <button type="button" onClick={() => onChange(items.filter((x) => x.id !== i.id))} className="text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground" aria-label="Quitar paso">
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Agregar un paso y pulsar Enter"
          className="h-8"
        />
        <Button type="button" variant="outline" size="sm" onClick={add} disabled={!text.trim()}>
          Agregar
        </Button>
      </div>
    </div>
  );
}

function TaskEditor({ board, taskId, onClose }: { board: Board; taskId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: task, isLoading, isError } = useQuery({ queryKey: TASK_KEYS.task(taskId), queryFn: () => api.get<TaskDetail>(`/tasks/tasks/${taskId}`) });
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [comment, setComment] = React.useState("");
  const [sending, setSending] = React.useState(false);

  React.useEffect(() => {
    if (task) {
      setTitle(task.title);
      setDescription(task.description);
    }
  }, [task?.id, task?.title, task?.description]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (patch: Record<string, unknown>) => {
    if (!task) return;
    qc.setQueryData<TaskDetail>(TASK_KEYS.task(taskId), { ...task, ...(patch as Partial<TaskDetail>) });
    try {
      await api.patch(`/tasks/tasks/${taskId}`, patch);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
    }
  };

  const remove = async () => {
    if (!task || !(await confirm({ title: "¿Eliminar la tarea?", description: `«${task.title}» y sus comentarios se borran para todos.`, confirmText: "Eliminar", destructive: true }))) return;
    try {
      await api.del(`/tasks/tasks/${taskId}`);
      toast.success("Tarea eliminada");
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const sendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comment.trim()) return;
    setSending(true);
    try {
      await api.post(`/tasks/tasks/${taskId}/comments`, { body: comment });
      setComment("");
      await qc.invalidateQueries({ queryKey: TASK_KEYS.task(taskId) });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  if (isError) {
    return (
      <>
        <SheetHeader title="Tarea no disponible" description="Puede que la hayan eliminado o que ya no tengas acceso al tablero." />
        <SheetBody />
      </>
    );
  }
  if (isLoading || !task) {
    return (
      <>
        <SheetHeader title="Cargando tarea…" />
        <SheetBody className="grid content-start gap-4">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-40" />
        </SheetBody>
      </>
    );
  }

  const fields = { status: task.status, priority: task.priority, dueDate: task.dueDate ?? "", assigneeIds: task.assignees.map((a) => a.id), labels: task.labels };

  return (
    <>
      <SheetHeader title={<span className="text-muted-foreground">{board.name}</span>} description={`Creada ${timeAgo(task.createdAt)}${task.createdBy ? ` por ${task.createdBy.name}` : ""}`} />
      <SheetBody className="grid content-start gap-5">
        <textarea
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title !== task.title && void save({ title: title.trim() })}
          rows={1}
          maxLength={160}
          aria-label="Título"
          className="field-sizing-content w-full resize-none bg-transparent text-xl leading-snug font-semibold tracking-tight outline-none"
        />
        <TaskFields
          d={fields}
          set={(patch) =>
            void save({
              ...patch,
              ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate || null } : {}),
            })
          }
        />
        <Field label="Descripción">
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => description !== task.description && void save({ description })}
            placeholder="Agrega detalles, enlaces o criterios…"
            maxLength={4000}
          />
        </Field>
        <Checklist items={task.checklist} onChange={(checklist) => void save({ checklist })} />

        <div className="grid gap-3 border-t pt-5">
          <p className="text-13 font-medium">Comentarios · {task.commentList.length}</p>
          {task.commentList.map((c) => (
            <div key={c.id} className="flex gap-3">
              <PersonAvatar person={c.user} />
              <div className="min-w-0 flex-1 rounded-xl bg-muted/60 px-3 py-2">
                <p className="text-xs">
                  <span className="font-semibold">{c.user.name}</span> <span className="text-muted-foreground">· {timeAgo(c.createdAt)}</span>
                </p>
                <p className="mt-0.5 text-13 whitespace-pre-wrap">{c.body}</p>
              </div>
            </div>
          ))}
          <form onSubmit={sendComment} className="flex items-end gap-2">
            <Textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Escribe un comentario… (los responsables reciben un aviso)" className="min-h-10" rows={1} maxLength={2000} />
            <Button type="submit" size="icon" disabled={!comment.trim() || sending} aria-label="Enviar comentario">
              {sending ? <Loader2 className="animate-spin" /> : <Send />}
            </Button>
          </form>
        </div>
      </SheetBody>
      <SheetFooter className="justify-between">
        <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => void remove()}>
          <Trash2 /> Eliminar
        </Button>
        {task.status !== "DONE" ? (
          <Button onClick={() => void save({ status: "DONE" })}>
            <Check /> Marcar como completada
          </Button>
        ) : (
          <Button variant="outline" onClick={() => void save({ status: "TODO" })}>
            Reabrir tarea
          </Button>
        )}
      </SheetFooter>
    </>
  );
}
