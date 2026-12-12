import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { currentUser } from "../lib/auth.js";
import { connectedUserIds } from "../chat/hub.js";

/**
 * Resumen del espacio de trabajo para el Inicio: quiénes están conectados, cómo van mis tareas
 * y la actividad de la empresa en los últimos 7 días (solo cantidades: nunca contenido de los chats).
 */
export const workspaceRouter = Router();

const DAY = 86_400_000;

/** Medianoche de Lima (UTC-5, sin horario de verano) de hace `daysAgo` días */
function limaMidnight(daysAgo: number) {
  const nowLima = new Date(Date.now() - 5 * 3_600_000);
  return new Date(Date.UTC(nowLima.getUTCFullYear(), nowLima.getUTCMonth(), nowLima.getUTCDate() - daysAgo) + 5 * 3_600_000);
}

workspaceRouter.get("/overview", async (req, res) => {
  const me = currentUser(req);
  const weekStart = limaMidnight(6);
  const todayStart = limaMidnight(0);

  const [people, myOpen, myOverdue, myDoneWeek, messages, doneTasks, posts, eventsToday] = await Promise.all([
    prisma.user.count({ where: { active: true } }),
    prisma.task.count({ where: { status: { not: "DONE" }, assignees: { some: { userId: me.id } }, board: { archived: false } } }),
    prisma.task.count({ where: { status: { not: "DONE" }, dueDate: { lt: todayStart }, assignees: { some: { userId: me.id } }, board: { archived: false } } }),
    prisma.task.count({ where: { completedAt: { gte: weekStart }, assignees: { some: { userId: me.id } } } }),
    prisma.chatMessage.findMany({ where: { createdAt: { gte: weekStart }, kind: { notIn: ["SYSTEM"] } }, select: { createdAt: true } }),
    prisma.task.findMany({ where: { completedAt: { gte: weekStart } }, select: { completedAt: true } }),
    prisma.post.findMany({ where: { createdAt: { gte: weekStart } }, select: { createdAt: true } }),
    prisma.calendarEvent.count({
      where: {
        startsAt: { lt: new Date(todayStart.getTime() + DAY) },
        endsAt: { gte: todayStart },
        OR: [{ isPublic: true }, { createdById: me.id }, { attendees: { some: { userId: me.id } } }],
      },
    }),
  ]);

  const activeIds = new Set((await prisma.user.findMany({ where: { active: true, id: { in: connectedUserIds() } }, select: { id: true } })).map((u) => u.id));

  const days = Array.from({ length: 7 }, (_, i) => {
    const start = limaMidnight(6 - i);
    return { start, end: new Date(start.getTime() + DAY), messages: 0, tasks: 0, posts: 0 };
  });
  const bucket = (d: Date | null) => (d ? days.find((x) => d >= x.start && d < x.end) : undefined);
  for (const m of messages) bucket(m.createdAt)!.messages++;
  for (const t of doneTasks) {
    const b = bucket(t.completedAt);
    if (b) b.tasks++;
  }
  for (const p of posts) {
    const b = bucket(p.createdAt);
    if (b) b.posts++;
  }

  res.json({
    online: activeIds.size,
    people,
    tasks: { open: myOpen, overdue: myOverdue, doneThisWeek: myDoneWeek },
    eventsToday,
    activity: days.map((d) => ({ date: new Date(d.start.getTime() - 5 * 3_600_000).toISOString().slice(0, 10), messages: d.messages, tasks: d.tasks, posts: d.posts })),
  });
});
