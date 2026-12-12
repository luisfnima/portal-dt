import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { CalendarClock, CheckSquare, ChevronDown, Globe2, KanbanSquare, Lock, MessageSquare, MoreHorizontal, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/auth";
import { useDocumentTitle } from "@/providers/branding";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, useConfirm } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";
import { PRIORITY_META, TASK_COLUMNS, TASK_KEYS, dueInfo, useBoardTasks, useBoards, type Board, type Task, type TaskStatus } from "../workspace/data";
import { AvatarStack, Meter } from "../workspace/ui";
import { BoardDialog, TaskSheet } from "./task-dialogs";

type Filter = "all" | "mine" | "urgent" | "overdue";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "Todas" },
  { key: "mine", label: "Mías" },
  { key: "urgent", label: "Prioridad alta" },
  { key: "overdue", label: "Vencidas" },
];

const LAST_BOARD = "portal-last-board";
const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Tareas: tableros Kanban por equipo o campaña, en tiempo real */
export function TasksPage() {
  useDocumentTitle("Tareas");
  const { user } = useAuth();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data: boards, isLoading } = useBoards();
  const boardId = params.get("tablero") ?? localStorage.getItem(LAST_BOARD) ?? undefined;
  const board = boards?.find((b) => b.id === boardId) ?? boards?.[0];
  const { data: tasks, isLoading: loadingTasks } = useBoardTasks(board?.id);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [q, setQ] = React.useState("");
  const [boardDialog, setBoardDialog] = React.useState<{ open: boolean; board?: Board }>({ open: false });
  const [newIn, setNewIn] = React.useState<TaskStatus | null>(null);
  const openTaskId = params.get("tarea");

  React.useEffect(() => {
    if (board) localStorage.setItem(LAST_BOARD, board.id);
  }, [board]);

  // Desde el Inicio: "Nueva tarea" abre el formulario en el último tablero usado
  const wantsNew = params.get("nueva") === "1";
  React.useEffect(() => {
    if (!wantsNew || !boards) return;
    if (board) setNewIn("TODO");
    else setBoardDialog({ open: true });
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("nueva");
        return next;
      },
      { replace: true },
    );
  }, [wantsNew, boards, board, setParams]);

  const setParam = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: key === "tarea" ? false : true },
    );

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
  const visible = (tasks ?? []).filter((t) => {
    if (q && !norm(`${t.title} ${t.labels.join(" ")} ${t.assignees.map((a) => a.name).join(" ")}`).includes(norm(q))) return false;
    if (filter === "mine") return t.assignees.some((a) => a.id === user?.id);
    if (filter === "urgent") return t.priority === "URGENT" || t.priority === "HIGH";
    if (filter === "overdue") return t.status !== "DONE" && !!t.dueDate && t.dueDate < today;
    return true;
  });

  /** Mover una tarjeta: cambio optimista y luego se guarda */
  const move = async (task: Task, status: TaskStatus, index: number) => {
    const key = TASK_KEYS.board(task.boardId);
    const all = qc.getQueryData<Task[]>(key) ?? [];
    const column = all.filter((t) => t.status === status && t.id !== task.id).sort((a, b) => a.position - b.position);
    const before = column[index - 1]?.position;
    const after = column[index]?.position;
    const position = before === undefined && after === undefined ? 0 : before === undefined ? after! - 1024 : after === undefined ? before + 1024 : (before + after) / 2;
    if (task.status === status && task.position === position) return;
    qc.setQueryData<Task[]>(key, all.map((t) => (t.id === task.id ? { ...t, status, position, completedAt: status === "DONE" ? (t.completedAt ?? new Date().toISOString()) : null } : t)));
    try {
      await api.patch(`/tasks/tasks/${task.id}`, { status, position });
      if (status === "DONE" && task.status !== "DONE") toast.success(`«${task.title}» completada`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
    }
  };

  const archive = async (b: Board) => {
    if (!(await confirm({ title: `¿Archivar «${b.name}»?`, description: "El tablero y sus tareas dejan de verse para todos.", confirmText: "Archivar", destructive: true }))) return;
    try {
      await api.del(`/tasks/boards/${b.id}`);
      localStorage.removeItem(LAST_BOARD);
      setParam("tablero", null);
      toast.success("Tablero archivado");
      void qc.invalidateQueries({ queryKey: TASK_KEYS.boards });
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  if (isLoading) {
    return (
      <div className="grid gap-4 p-6">
        <Skeleton className="h-12 w-80" />
        <div className="flex gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[60vh] w-72 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  if (!board) {
    return (
      <div className="grid flex-1 place-items-center p-6">
        <div className="grid max-w-md justify-items-center gap-4 text-center">
          <span className="grid size-16 place-items-center rounded-2xl bg-brand/10 text-brand">
            <KanbanSquare className="size-8" />
          </span>
          <div className="grid gap-1.5">
            <h1 className="text-xl font-semibold tracking-tight">Organiza el trabajo de tu equipo</h1>
            <p className="text-sm text-muted-foreground">Crea un tablero para una campaña, un área o un proyecto. Cada tarea tiene responsables, prioridad, fecha y lista de pasos, y todos ven los cambios al instante.</p>
          </div>
          <Button onClick={() => setBoardDialog({ open: true })}>
            <Plus /> Crear tablero
          </Button>
        </div>
        <BoardDialog open={boardDialog.open} board={boardDialog.board} onOpenChange={(open) => setBoardDialog({ open })} onSaved={(id) => setParam("tablero", id)} />
      </div>
    );
  }

  const canManage = board.createdById === user?.id || user?.role.key === "admin";
  const pct = board.total ? Math.round((board.done / board.total) * 100) : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Cabecera del tablero */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b px-4 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand text-white">
            <KanbanSquare className="size-5" />
          </span>
          <div className="min-w-0">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="flex max-w-full items-center gap-1.5 rounded-md text-left text-lg font-semibold tracking-tight hover:text-brand">
                  <span className="truncate">{board.name}</span>
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-72">
                <DropdownMenuLabel>Tableros</DropdownMenuLabel>
                {boards!.map((b) => (
                  <DropdownMenuItem key={b.id} onSelect={() => setParam("tablero", b.id)}>
                    {b.isPublic ? <Globe2 /> : <Lock />}
                    <span className="flex-1 truncate">{b.name}</span>
                    {b.mine > 0 && <span className="rounded-full bg-brand px-1.5 text-[10px] leading-4 font-semibold text-white">{b.mine}</span>}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setBoardDialog({ open: true })}>
                  <Plus /> Nuevo tablero
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
              {board.isPublic ? <Globe2 className="size-3" /> : <Lock className="size-3" />}
              {board.isPublic ? "Abierto a toda la empresa" : `Privado · ${board.members.length} miembros`}
              {board.description && <span className="truncate">· {board.description}</span>}
            </p>
          </div>
        </div>
        <div className="hidden items-center gap-3 md:flex">
          <div className="grid w-40 gap-1">
            <div className="flex justify-between text-[11px] text-muted-foreground">
              <span>Avance</span>
              <span className="font-medium text-foreground tabular-nums">{pct}%</span>
            </div>
            <Meter value={pct} />
          </div>
          <AvatarStack people={board.members} max={5} />
        </div>
        <div className="ml-auto flex items-center gap-2">
          {canManage && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Opciones del tablero">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => setBoardDialog({ open: true, board })}>
                  <Pencil /> Editar tablero
                </DropdownMenuItem>
                <DropdownMenuItem destructive onSelect={() => void archive(board)}>
                  <Trash2 /> Archivar tablero
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button onClick={() => setNewIn("TODO")}>
            <Plus /> Nueva tarea
          </Button>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-4 sm:px-6">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={cn("h-8 rounded-full border px-3.5 text-13 font-medium transition-colors", filter === f.key ? "border-brand bg-brand text-white" : "bg-card text-muted-foreground hover:text-foreground")}
          >
            {f.label}
          </button>
        ))}
        <label className="ml-auto flex h-8 w-full items-center gap-2 rounded-full border bg-card px-3 text-13 sm:w-64">
          <Search className="size-3.5 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar tarea, etiqueta o persona…" className="flex-1 bg-transparent outline-none placeholder:text-muted-foreground" />
        </label>
      </div>

      {/* Columnas */}
      <div className="flex min-h-0 flex-1 gap-4 overflow-x-auto px-4 pt-4 pb-6 sm:px-6">
        {TASK_COLUMNS.map((col) => (
          <Column
            key={col.status}
            status={col.status}
            label={col.label}
            hint={col.hint}
            tasks={visible.filter((t) => t.status === col.status).sort((a, b) => a.position - b.position)}
            loading={loadingTasks}
            onAdd={() => setNewIn(col.status)}
            onOpen={(t) => setParam("tarea", t.id)}
            onDrop={(taskId, index) => {
              const t = tasks?.find((x) => x.id === taskId);
              if (t) void move(t, col.status, index);
            }}
          />
        ))}
      </div>

      <BoardDialog open={boardDialog.open} board={boardDialog.board} onOpenChange={(open) => setBoardDialog((d) => ({ ...d, open }))} onSaved={(id) => setParam("tablero", id)} />
      <TaskSheet
        board={board}
        taskId={openTaskId}
        newStatus={newIn}
        onClose={() => {
          setNewIn(null);
          setParam("tarea", null);
        }}
      />
    </div>
  );
}

function Column({
  status,
  label,
  hint,
  tasks,
  loading,
  onAdd,
  onOpen,
  onDrop,
}: {
  status: TaskStatus;
  label: string;
  hint: string;
  tasks: Task[];
  loading: boolean;
  onAdd: () => void;
  onOpen: (t: Task) => void;
  onDrop: (taskId: string, index: number) => void;
}) {
  const [dropAt, setDropAt] = React.useState<number | null>(null);
  const listRef = React.useRef<HTMLDivElement>(null);

  /** Posición de inserción según la altura del mouse sobre las tarjetas */
  const indexAt = (clientY: number) => {
    const cards = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])];
    const i = cards.findIndex((c) => {
      const r = c.getBoundingClientRect();
      return clientY < r.top + r.height / 2;
    });
    return i === -1 ? cards.length : i;
  };

  return (
    <section
      aria-label={label}
      className={cn("flex min-w-[250px] max-w-[360px] flex-1 shrink-0 flex-col rounded-2xl max-sm:min-w-[82vw] border bg-surface/70 transition-colors", dropAt !== null && "border-brand/50 bg-brand/[0.04]")}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("text/task")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDropAt(indexAt(e.clientY));
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropAt(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        const id = e.dataTransfer.getData("text/task");
        const at = indexAt(e.clientY);
        setDropAt(null);
        if (id) onDrop(id, at);
      }}
    >
      <header className="flex items-center gap-2 px-3.5 pt-3.5 pb-2" title={hint}>
        <span className={cn("size-2 rounded-full", status === "DONE" ? "bg-success" : status === "IN_PROGRESS" ? "bg-brand" : status === "REVIEW" ? "bg-warning" : "bg-muted-foreground/60")} />
        <h2 className="flex-1 text-13 font-semibold">{label}</h2>
        <span className="rounded-full bg-muted px-2 text-[11px] leading-5 font-medium text-muted-foreground tabular-nums">{tasks.length}</span>
        <button type="button" onClick={onAdd} className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Agregar tarea en ${label}`}>
          <Plus className="size-4" />
        </button>
      </header>
      <div ref={listRef} className="flex min-h-24 flex-1 flex-col gap-2.5 overflow-y-auto px-2.5 pb-3">
        {loading
          ? Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)
          : tasks.map((t, i) => (
              <React.Fragment key={t.id}>
                {dropAt === i && <DropLine />}
                <TaskCard task={t} onOpen={() => onOpen(t)} />
              </React.Fragment>
            ))}
        {dropAt !== null && dropAt >= tasks.length && <DropLine />}
        {!loading && !tasks.length && dropAt === null && (
          <button type="button" onClick={onAdd} className="grid h-20 place-items-center rounded-xl border border-dashed text-xs text-muted-foreground hover:border-brand/50 hover:text-foreground">
            Suelta aquí o agrega una tarea
          </button>
        )}
      </div>
    </section>
  );
}

const DropLine = () => <div className="h-0.5 shrink-0 rounded-full bg-brand" />;

function TaskCard({ task, onOpen }: { task: Task; onOpen: () => void }) {
  const done = task.status === "DONE";
  const due = dueInfo(task.dueDate, done);
  const steps = task.checklist.length;
  const stepsDone = task.checklist.filter((c) => c.done).length;
  const prio = PRIORITY_META[task.priority];
  return (
    <article
      data-card
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/task", task.id);
        e.dataTransfer.effectAllowed = "move";
        e.currentTarget.classList.add("opacity-40");
      }}
      onDragEnd={(e) => e.currentTarget.classList.remove("opacity-40")}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      tabIndex={0}
      className="group grid cursor-grab gap-2.5 rounded-xl border bg-card p-3 shadow-xs transition-[box-shadow,border-color] outline-none hover:border-foreground/15 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={cn("rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold", prio.className)}>{prio.label}</span>
        {task.labels.slice(0, 3).map((l) => (
          <span key={l} className="rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
            {l}
          </span>
        ))}
      </div>
      <p className={cn("text-13 leading-snug font-medium", done && "text-muted-foreground line-through decoration-muted-foreground/50")}>{task.title}</p>
      {steps > 0 && (
        <div className="flex items-center gap-2">
          <Meter value={(stepsDone / steps) * 100} className="flex-1" />
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {stepsDone}/{steps}
          </span>
        </div>
      )}
      <div className="flex items-center gap-2.5 text-[11px] text-muted-foreground">
        <AvatarStack people={task.assignees} max={3} />
        <span className="ml-auto flex items-center gap-2.5">
          {task.comments > 0 && (
            <span className="flex items-center gap-1">
              <MessageSquare className="size-3.5" />
              {task.comments}
            </span>
          )}
          {steps > 0 && stepsDone === steps && <CheckSquare className="size-3.5 text-success" />}
          {due && (
            <span className={cn("flex items-center gap-1 rounded-md px-1.5 py-0.5", due.overdue ? "bg-brand/12 font-semibold text-brand" : due.soon ? "bg-warning/12 font-medium text-warning" : "")}>
              <CalendarClock className="size-3.5" />
              {due.label}
            </span>
          )}
        </span>
      </div>
    </article>
  );
}
