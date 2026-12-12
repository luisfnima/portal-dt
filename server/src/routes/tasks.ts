import { Router, type Request } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { currentUser } from "../lib/auth.js";
import { forbidden, notFound } from "../lib/http.js";
import { parseStringArray } from "../lib/json.js";
import { ADMIN_ROLE_KEY } from "../lib/permissions.js";
import { notify } from "../lib/notifications.js";
import { broadcast, sendTo } from "../chat/hub.js";

/**
 * Tareas: tableros Kanban de equipos, campañas o proyectos.
 * Un tablero abierto lo ve y lo edita todo el personal; uno cerrado, solo sus miembros (y el Administrador).
 * Cada cambio se avisa en tiempo real por el mismo canal del chat ("tasks.changed").
 */
export const tasksRouter = Router();

export const TASK_STATUSES = ["BACKLOG", "TODO", "IN_PROGRESS", "REVIEW", "DONE"] as const;
export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;

type ChecklistItem = { id: string; text: string; done: boolean };

const parseChecklist = (raw: string): ChecklistItem[] => {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((i) => i && typeof i.text === "string").map((i) => ({ id: String(i.id ?? randomUUID()), text: i.text, done: !!i.done })) : [];
  } catch {
    return [];
  }
};

const personSelect = { id: true, name: true, position: true, chatProfile: { select: { avatarUrl: true } } } as const;
type PersonRow = { id: string; name: string; position: string | null; chatProfile: { avatarUrl: string | null } | null };
const presentPerson = (u: PersonRow) => ({ id: u.id, name: u.name, position: u.position, avatarUrl: u.chatProfile?.avatarUrl ?? null });

const taskInclude = {
  assignees: { include: { user: { select: personSelect } } },
  createdBy: { select: personSelect },
  _count: { select: { comments: true } },
} as const;

type TaskRow = NonNullable<Awaited<ReturnType<typeof loadTask>>>;
const loadTask = (id: string) => prisma.task.findUnique({ where: { id }, include: taskInclude });

function presentTask(t: TaskRow) {
  return {
    id: t.id,
    boardId: t.boardId,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    position: t.position,
    dueDate: t.dueDate?.toISOString().slice(0, 10) ?? null,
    labels: parseStringArray(t.labels),
    checklist: parseChecklist(t.checklist),
    completedAt: t.completedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    createdBy: t.createdBy ? presentPerson(t.createdBy) : null,
    assignees: t.assignees.map((a) => presentPerson(a.user)),
    comments: t._count.comments,
  };
}

const isAdmin = (req: Request) => currentUser(req).roleKey === ADMIN_ROLE_KEY;

/** Tablero visible para esta persona, o 404 */
async function requireBoard(req: Request, boardId: string) {
  const me = currentUser(req);
  const board = await prisma.taskBoard.findUnique({ where: { id: boardId }, include: { members: { select: { userId: true } } } });
  if (!board) throw notFound("Tablero no encontrado");
  if (!board.isPublic && !isAdmin(req) && !board.members.some((m) => m.userId === me.id)) throw notFound("Tablero no encontrado");
  return board;
}

/** Avisa del cambio a quienes ven el tablero */
function announceBoard(board: { id: string; isPublic: boolean; members: { userId: string }[] }) {
  const event = { type: "tasks.changed", boardId: board.id };
  if (board.isPublic) broadcast(event);
  else sendTo(board.members.map((m) => m.userId), event);
}

// ─── Tableros ─────────────────────────────────────────────────────────────────

tasksRouter.get("/boards", async (req, res) => {
  const me = currentUser(req);
  const where = isAdmin(req) ? { archived: false } : { archived: false, OR: [{ isPublic: true }, { members: { some: { userId: me.id } } }] };
  const boards = await prisma.taskBoard.findMany({
    where,
    orderBy: { createdAt: "asc" },
    include: {
      members: { include: { user: { select: personSelect } } },
      tasks: { select: { status: true, dueDate: true, assignees: { select: { userId: true } } } },
    },
  });
  const today = new Date().toISOString().slice(0, 10);
  res.json(
    boards.map((b) => ({
      id: b.id,
      name: b.name,
      description: b.description,
      isPublic: b.isPublic,
      createdById: b.createdById,
      members: b.members.map((m) => presentPerson(m.user)),
      total: b.tasks.length,
      done: b.tasks.filter((t) => t.status === "DONE").length,
      mine: b.tasks.filter((t) => t.status !== "DONE" && t.assignees.some((a) => a.userId === me.id)).length,
      overdue: b.tasks.filter((t) => t.status !== "DONE" && t.dueDate && t.dueDate.toISOString().slice(0, 10) < today).length,
    })),
  );
});

const boardSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).default(""),
  isPublic: z.boolean().default(true),
  memberIds: z.array(z.string()).max(200).default([]),
});

tasksRouter.post("/boards", async (req, res) => {
  const me = currentUser(req);
  const body = boardSchema.parse(req.body);
  const ids = [...new Set([me.id, ...body.memberIds])];
  const board = await prisma.taskBoard.create({
    data: { name: body.name, description: body.description, isPublic: body.isPublic, createdById: me.id, members: { create: ids.map((userId) => ({ userId })) } },
    include: { members: { select: { userId: true } } },
  });
  announceBoard(board);
  await notify(ids, { kind: "task", title: `${me.name} te agregó al tablero «${board.name}»`, link: `/app/tareas?tablero=${board.id}` }, { except: me.id });
  res.status(201).json({ id: board.id });
});

tasksRouter.patch("/boards/:id", async (req, res) => {
  const me = currentUser(req);
  const board = await requireBoard(req, String(req.params.id));
  if (board.createdById !== me.id && !isAdmin(req)) throw forbidden("Solo quien creó el tablero puede cambiarlo");
  const body = boardSchema.partial().parse(req.body);
  await prisma.$transaction(async (tx) => {
    await tx.taskBoard.update({ where: { id: board.id }, data: { name: body.name, description: body.description, isPublic: body.isPublic } });
    if (body.memberIds) {
      const ids = [...new Set([...(board.createdById ? [board.createdById] : []), ...body.memberIds])];
      await tx.taskBoardMember.deleteMany({ where: { boardId: board.id, userId: { notIn: ids } } });
      await tx.taskBoardMember.createMany({ data: ids.map((userId) => ({ boardId: board.id, userId })), skipDuplicates: true });
    }
  });
  const fresh = await prisma.taskBoard.findUniqueOrThrow({ where: { id: board.id }, include: { members: { select: { userId: true } } } });
  // También a quienes dejaron de verlo, para que se les quite
  announceBoard({ ...fresh, members: [...fresh.members, ...board.members] });
  res.json({ ok: true });
});

tasksRouter.delete("/boards/:id", async (req, res) => {
  const me = currentUser(req);
  const board = await requireBoard(req, String(req.params.id));
  if (board.createdById !== me.id && !isAdmin(req)) throw forbidden("Solo quien creó el tablero puede archivarlo");
  await prisma.taskBoard.update({ where: { id: board.id }, data: { archived: true } });
  announceBoard(board);
  res.json({ ok: true });
});

// ─── Tareas ───────────────────────────────────────────────────────────────────

tasksRouter.get("/boards/:id/tasks", async (req, res) => {
  const board = await requireBoard(req, String(req.params.id));
  const tasks = await prisma.task.findMany({ where: { boardId: board.id }, include: taskInclude, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
  res.json(tasks.map(presentTask));
});

/** Mis tareas pendientes en todos los tableros que veo (Inicio) */
tasksRouter.get("/mine", async (req, res) => {
  const me = currentUser(req);
  const tasks = await prisma.task.findMany({
    where: { status: { not: "DONE" }, assignees: { some: { userId: me.id } }, board: { archived: false } },
    include: { ...taskInclude, board: { select: { id: true, name: true } } },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
    take: 30,
  });
  res.json(tasks.map((t) => ({ ...presentTask(t), board: t.board })));
});

const taskSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).default(""),
  status: z.enum(TASK_STATUSES).default("TODO"),
  priority: z.enum(TASK_PRIORITIES).default("MEDIUM"),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  labels: z.array(z.string().trim().min(1).max(24)).max(6).default([]),
  checklist: z.array(z.object({ id: z.string().max(64).optional(), text: z.string().trim().min(1).max(200), done: z.boolean().default(false) })).max(30).default([]),
  assigneeIds: z.array(z.string()).max(20).default([]),
});

/** Solo se asigna a personas activas que pueden ver el tablero */
async function validAssignees(board: { isPublic: boolean; members: { userId: string }[] }, ids: string[]) {
  if (!ids.length) return [];
  const users = await prisma.user.findMany({ where: { id: { in: ids }, active: true }, select: { id: true } });
  const allowed = new Set(board.members.map((m) => m.userId));
  return users.map((u) => u.id).filter((id) => board.isPublic || allowed.has(id));
}

tasksRouter.post("/boards/:id/tasks", async (req, res) => {
  const me = currentUser(req);
  const board = await requireBoard(req, String(req.params.id));
  const body = taskSchema.parse(req.body);
  const assignees = await validAssignees(board, body.assigneeIds);
  const first = await prisma.task.findFirst({ where: { boardId: board.id, status: body.status }, orderBy: { position: "asc" }, select: { position: true } });
  const task = await prisma.task.create({
    data: {
      boardId: board.id,
      title: body.title,
      description: body.description,
      status: body.status,
      priority: body.priority,
      dueDate: body.dueDate ? new Date(`${body.dueDate}T00:00:00Z`) : null,
      labels: JSON.stringify(body.labels),
      checklist: JSON.stringify(body.checklist.map((i) => ({ ...i, id: i.id ?? randomUUID() }))),
      completedAt: body.status === "DONE" ? new Date() : null,
      // Las nuevas van arriba de su columna
      position: (first?.position ?? 1024) - 1024,
      createdById: me.id,
      assignees: { create: assignees.map((userId) => ({ userId })) },
    },
  });
  announceBoard(board);
  await notify(assignees, { kind: "task", title: `${me.name} te asignó «${task.title}»`, body: board.name, link: `/app/tareas?tablero=${board.id}&tarea=${task.id}` }, { except: me.id });
  res.status(201).json(presentTask((await loadTask(task.id))!));
});

async function requireTask(req: Request) {
  const task = await prisma.task.findUnique({ where: { id: String(req.params.taskId) }, select: { id: true, boardId: true, title: true, status: true } });
  if (!task) throw notFound("Tarea no encontrada");
  const board = await requireBoard(req, task.boardId);
  return { task, board };
}

tasksRouter.get("/tasks/:taskId", async (req, res) => {
  const { task } = await requireTask(req);
  const [row, comments] = await Promise.all([
    loadTask(task.id),
    prisma.task.findUniqueOrThrow({ where: { id: task.id } }).comments({ include: { user: { select: personSelect } }, orderBy: { createdAt: "asc" } }),
  ]);
  res.json({ ...presentTask(row!), commentList: comments.map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, user: presentPerson(c.user) })) });
});

tasksRouter.patch("/tasks/:taskId", async (req, res) => {
  const me = currentUser(req);
  const { task, board } = await requireTask(req);
  const body = taskSchema.partial().extend({ position: z.number().finite().optional() }).parse(req.body);
  let added: string[] = [];
  await prisma.$transaction(async (tx) => {
    await tx.task.update({
      where: { id: task.id },
      data: {
        title: body.title,
        description: body.description,
        status: body.status,
        priority: body.priority,
        position: body.position,
        dueDate: body.dueDate === undefined ? undefined : body.dueDate ? new Date(`${body.dueDate}T00:00:00Z`) : null,
        labels: body.labels ? JSON.stringify(body.labels) : undefined,
        checklist: body.checklist ? JSON.stringify(body.checklist.map((i) => ({ ...i, id: i.id ?? randomUUID() }))) : undefined,
        completedAt: body.status === undefined || body.status === task.status ? undefined : body.status === "DONE" ? new Date() : null,
      },
    });
    if (body.assigneeIds) {
      const ids = await validAssignees(board, body.assigneeIds);
      const before = await tx.taskAssignee.findMany({ where: { taskId: task.id }, select: { userId: true } });
      added = ids.filter((id) => !before.some((b) => b.userId === id));
      await tx.taskAssignee.deleteMany({ where: { taskId: task.id, userId: { notIn: ids } } });
      await tx.taskAssignee.createMany({ data: ids.map((userId) => ({ taskId: task.id, userId })), skipDuplicates: true });
    }
  });
  announceBoard(board);
  const fresh = (await loadTask(task.id))!;
  await notify(added, { kind: "task", title: `${me.name} te asignó «${fresh.title}»`, body: board.name, link: `/app/tareas?tablero=${board.id}&tarea=${task.id}` }, { except: me.id });
  if (body.status === "DONE" && task.status !== "DONE") {
    await notify([fresh.createdById], { kind: "task", title: `${me.name} completó «${fresh.title}»`, body: board.name, link: `/app/tareas?tablero=${board.id}&tarea=${task.id}` }, { except: me.id });
  }
  res.json(presentTask(fresh));
});

tasksRouter.delete("/tasks/:taskId", async (req, res) => {
  const { task, board } = await requireTask(req);
  await prisma.task.delete({ where: { id: task.id } });
  announceBoard(board);
  res.json({ ok: true });
});

tasksRouter.post("/tasks/:taskId/comments", async (req, res) => {
  const me = currentUser(req);
  const { task, board } = await requireTask(req);
  const { body } = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
  const comment = await prisma.taskComment.create({ data: { taskId: task.id, userId: me.id, body }, include: { user: { select: personSelect } } });
  announceBoard(board);
  const assignees = await prisma.taskAssignee.findMany({ where: { taskId: task.id }, select: { userId: true } });
  await notify(assignees.map((a) => a.userId), { kind: "task", title: `${me.name} comentó en «${task.title}»`, body, link: `/app/tareas?tablero=${board.id}&tarea=${task.id}` }, { except: me.id });
  res.status(201).json({ id: comment.id, body: comment.body, createdAt: comment.createdAt, user: presentPerson(comment.user) });
});

