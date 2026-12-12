import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useChat } from "@/components/chat/chat-provider";

/** Persona resumida (tareas y calendario) */
export type MiniPerson = { id: string; name: string; position: string | null; avatarUrl: string | null };

// ─── Tareas ───────────────────────────────────────────────────────────────────

export type TaskStatus = "BACKLOG" | "TODO" | "IN_PROGRESS" | "REVIEW" | "DONE";
export type TaskPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export const TASK_COLUMNS: { status: TaskStatus; label: string; hint: string }[] = [
  { status: "BACKLOG", label: "Pendientes", hint: "Ideas y trabajo por planificar" },
  { status: "TODO", label: "Por hacer", hint: "Listo para empezar" },
  { status: "IN_PROGRESS", label: "En curso", hint: "Alguien lo está trabajando" },
  { status: "REVIEW", label: "En revisión", hint: "Esperando visto bueno" },
  { status: "DONE", label: "Completadas", hint: "Terminado" },
];
export const STATUS_LABEL = Object.fromEntries(TASK_COLUMNS.map((c) => [c.status, c.label])) as Record<TaskStatus, string>;

export const PRIORITY_META: Record<TaskPriority, { label: string; className: string; rank: number }> = {
  URGENT: { label: "Urgente", className: "bg-brand text-white", rank: 0 },
  HIGH: { label: "Alta", className: "bg-brand/15 text-brand", rank: 1 },
  MEDIUM: { label: "Media", className: "bg-warning/15 text-warning", rank: 2 },
  LOW: { label: "Baja", className: "bg-muted text-muted-foreground", rank: 3 },
};

export type ChecklistItem = { id: string; text: string; done: boolean };

export type Task = {
  id: string;
  boardId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  position: number;
  dueDate: string | null;
  labels: string[];
  checklist: ChecklistItem[];
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: MiniPerson | null;
  assignees: MiniPerson[];
  comments: number;
};

export type TaskDetail = Task & { commentList: { id: string; body: string; createdAt: string; user: MiniPerson }[] };
export type MyTask = Task & { board: { id: string; name: string } };

export type Board = {
  id: string;
  name: string;
  description: string;
  isPublic: boolean;
  createdById: string | null;
  members: MiniPerson[];
  total: number;
  done: number;
  mine: number;
  overdue: number;
};

export const TASK_KEYS = {
  boards: ["tasks", "boards"] as const,
  board: (id: string) => ["tasks", "board", id] as const,
  task: (id: string) => ["tasks", "task", id] as const,
  mine: ["tasks", "mine"] as const,
};

export const useBoards = () => useQuery({ queryKey: TASK_KEYS.boards, queryFn: () => api.get<Board[]>("/tasks/boards") });
export const useBoardTasks = (id: string | undefined) =>
  useQuery({ queryKey: TASK_KEYS.board(id ?? ""), queryFn: () => api.get<Task[]>(`/tasks/boards/${id}/tasks`), enabled: !!id });
export const useMyTasks = () => useQuery({ queryKey: TASK_KEYS.mine, queryFn: () => api.get<MyTask[]>("/tasks/mine") });

/** "2026-12-11" → vencida / hoy / mañana / fecha corta */
export function dueInfo(due: string | null, done = false) {
  if (!due) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
  const diff = Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000);
  const label = diff === 0 ? "Hoy" : diff === 1 ? "Mañana" : diff === -1 ? "Ayer" : new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(due));
  return { label, overdue: !done && diff < 0, soon: !done && diff >= 0 && diff <= 1 };
}

// ─── Calendario ───────────────────────────────────────────────────────────────

export type EventKind = "MEETING" | "TRAINING" | "EVENT" | "REMINDER";
export type RsvpResponse = "PENDING" | "YES" | "NO" | "MAYBE";

export const EVENT_KIND_META: Record<EventKind, { label: string; dot: string; chip: string }> = {
  MEETING: { label: "Reunión", dot: "bg-brand", chip: "bg-brand/12 text-brand" },
  TRAINING: { label: "Capacitación", dot: "bg-foreground", chip: "bg-foreground/10 text-foreground" },
  EVENT: { label: "Evento", dot: "bg-warning", chip: "bg-warning/15 text-warning" },
  REMINDER: { label: "Recordatorio", dot: "bg-muted-foreground", chip: "bg-muted text-muted-foreground" },
};

export type CalendarEvent = {
  id: string;
  title: string;
  description: string;
  location: string;
  kind: EventKind;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  isPublic: boolean;
  conversation: { id: string; title: string | null } | null;
  createdBy: MiniPerson | null;
  attendees: (MiniPerson & { response: RsvpResponse })[];
  myResponse: RsvpResponse | null;
  mine: boolean;
};

export const CAL_KEYS = {
  range: (from: string, to: string) => ["calendar", "range", from, to] as const,
  upcoming: ["calendar", "upcoming"] as const,
};

export const useUpcomingEvents = () => useQuery({ queryKey: CAL_KEYS.upcoming, queryFn: () => api.get<CalendarEvent[]>("/calendar/upcoming") });

const timeFmt = new Intl.DateTimeFormat("es-PE", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Lima" });
const dayFmt = new Intl.DateTimeFormat("es-PE", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Lima" });
const limaDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(d);

export const eventTime = (e: Pick<CalendarEvent, "startsAt" | "endsAt" | "allDay">) =>
  e.allDay ? "Todo el día" : `${timeFmt.format(new Date(e.startsAt))} – ${timeFmt.format(new Date(e.endsAt))}`;

export function eventDay(iso: string) {
  const d = new Date(iso);
  const today = limaDay(new Date());
  const tomorrow = limaDay(new Date(Date.now() + 86_400_000));
  const key = limaDay(d);
  if (key === today) return "Hoy";
  if (key === tomorrow) return "Mañana";
  const s = dayFmt.format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Está ocurriendo ahora (o empieza en menos de 10 minutos) */
export const isLive = (e: Pick<CalendarEvent, "startsAt" | "endsAt">) => Date.now() >= Date.parse(e.startsAt) - 10 * 60_000 && Date.now() <= Date.parse(e.endsAt);

// ─── Resumen del Inicio ───────────────────────────────────────────────────────

export type Overview = {
  online: number;
  people: number;
  tasks: { open: number; overdue: number; doneThisWeek: number };
  eventsToday: number;
  activity: { date: string; messages: number; tasks: number; posts: number }[];
};

export const useOverview = () => useQuery({ queryKey: ["workspace", "overview"], queryFn: () => api.get<Overview>("/workspace/overview"), refetchInterval: 60_000 });

/** Tareas y calendario al día en todas las pestañas: los cambios llegan por el mismo canal del chat */
export function useWorkspaceLive() {
  const { subscribe } = useChat();
  const qc = useQueryClient();
  React.useEffect(
    () =>
      subscribe((e) => {
        if (e.type === "tasks.changed") {
          void qc.invalidateQueries({ queryKey: ["tasks"] });
          void qc.invalidateQueries({ queryKey: ["workspace"] });
        } else if (e.type === "calendar.changed") {
          void qc.invalidateQueries({ queryKey: ["calendar"] });
          void qc.invalidateQueries({ queryKey: ["workspace"] });
        }
      }),
    [subscribe, qc],
  );
}
