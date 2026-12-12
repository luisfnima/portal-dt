import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { currentUser } from "../lib/auth.js";
import { badRequest, forbidden, notFound } from "../lib/http.js";
import { ADMIN_ROLE_KEY } from "../lib/permissions.js";
import { notify } from "../lib/notifications.js";
import { broadcast, sendTo } from "../chat/hub.js";
import { memberIds } from "../chat/service.js";

/**
 * Calendario: reuniones, capacitaciones, eventos y recordatorios.
 * Un evento abierto lo ve toda la empresa; uno privado, solo quien lo creó y sus invitados (el Administrador ve todo).
 * Una reunión puede llevar el grupo o canal del chat donde se hace la llamada.
 */
export const calendarRouter = Router();

export const EVENT_KINDS = ["MEETING", "TRAINING", "EVENT", "REMINDER"] as const;
const RESPONSES = ["YES", "NO", "MAYBE"] as const;

const personSelect = { id: true, name: true, position: true, chatProfile: { select: { avatarUrl: true } } } as const;
type PersonRow = { id: string; name: string; position: string | null; chatProfile: { avatarUrl: string | null } | null };
const presentPerson = (u: PersonRow) => ({ id: u.id, name: u.name, position: u.position, avatarUrl: u.chatProfile?.avatarUrl ?? null });

const eventInclude = {
  attendees: { include: { user: { select: personSelect } } },
  createdBy: { select: personSelect },
  conversation: { select: { id: true, title: true, kind: true } },
} as const;

type EventRow = NonNullable<Awaited<ReturnType<typeof loadEvent>>>;
const loadEvent = (id: string) => prisma.calendarEvent.findUnique({ where: { id }, include: eventInclude });

function presentEvent(e: EventRow, myId: string) {
  return {
    id: e.id,
    title: e.title,
    description: e.description,
    location: e.location,
    kind: e.kind,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    allDay: e.allDay,
    isPublic: e.isPublic,
    conversation: e.conversation ? { id: e.conversation.id, title: e.conversation.title } : null,
    createdBy: e.createdBy ? presentPerson(e.createdBy) : null,
    attendees: e.attendees.map((a) => ({ ...presentPerson(a.user), response: a.response })),
    myResponse: e.attendees.find((a) => a.userId === myId)?.response ?? null,
    mine: e.createdById === myId,
  };
}

const isAdmin = (req: Request) => currentUser(req).roleKey === ADMIN_ROLE_KEY;

/** Lo que esta persona puede ver */
const visibleWhere = (req: Request) => {
  const me = currentUser(req);
  if (isAdmin(req)) return {};
  return { OR: [{ isPublic: true }, { createdById: me.id }, { attendees: { some: { userId: me.id } } }] };
};

function announceEvent(e: { isPublic: boolean; createdById: string | null; attendees: { userId: string }[] }) {
  const event = { type: "calendar.changed" };
  if (e.isPublic) broadcast(event);
  else sendTo([...(e.createdById ? [e.createdById] : []), ...e.attendees.map((a) => a.userId)], event);
}

/** Eventos entre dos fechas (por defecto, el mes en curso) */
calendarRouter.get("/", async (req, res) => {
  const me = currentUser(req);
  const q = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() }).parse(req.query);
  const from = q.from ?? new Date(Date.now() - 31 * 86_400_000);
  const to = q.to ?? new Date(Date.now() + 62 * 86_400_000);
  if (to.getTime() - from.getTime() > 120 * 86_400_000) throw badRequest("El rango máximo es de 120 días");
  const rows = await prisma.calendarEvent.findMany({
    where: { AND: [visibleWhere(req), { startsAt: { lt: to } }, { endsAt: { gte: from } }] },
    include: eventInclude,
    orderBy: { startsAt: "asc" },
  });
  res.json(rows.map((e) => presentEvent(e, me.id)));
});

/** Próximos eventos (Inicio): los míos y los abiertos de toda la empresa */
calendarRouter.get("/upcoming", async (req, res) => {
  const me = currentUser(req);
  const rows = await prisma.calendarEvent.findMany({
    where: { AND: [visibleWhere(req), { endsAt: { gte: new Date() } }] },
    include: eventInclude,
    orderBy: { startsAt: "asc" },
    take: 6,
  });
  res.json(rows.map((e) => presentEvent(e, me.id)));
});

const eventSchema = z
  .object({
    title: z.string().trim().min(2).max(120),
    description: z.string().trim().max(2000).default(""),
    location: z.string().trim().max(200).default(""),
    kind: z.enum(EVENT_KINDS).default("MEETING"),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    allDay: z.boolean().default(false),
    isPublic: z.boolean().default(false),
    conversationId: z.string().nullable().default(null),
    attendeeIds: z.array(z.string()).max(300).default([]),
  })
  .refine((v) => v.endsAt >= v.startsAt, { message: "La hora de fin debe ser posterior al inicio", path: ["endsAt"] });

/** Solo se vincula una conversación de la que la persona es miembro */
async function validConversation(userId: string, conversationId: string | null) {
  if (!conversationId) return null;
  const ids = await memberIds(conversationId);
  if (!ids.includes(userId)) throw badRequest("No eres miembro de esa conversación");
  return conversationId;
}

calendarRouter.post("/", async (req, res) => {
  const me = currentUser(req);
  const body = eventSchema.parse(req.body);
  const users = await prisma.user.findMany({ where: { id: { in: body.attendeeIds }, active: true }, select: { id: true } });
  const attendees = users.map((u) => u.id).filter((id) => id !== me.id);
  const created = await prisma.calendarEvent.create({
    data: {
      title: body.title,
      description: body.description,
      location: body.location,
      kind: body.kind,
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      allDay: body.allDay,
      isPublic: body.isPublic,
      conversationId: await validConversation(me.id, body.conversationId),
      createdById: me.id,
      attendees: { create: [{ userId: me.id, response: "YES" }, ...attendees.map((userId) => ({ userId }))] },
    },
    include: { attendees: { select: { userId: true } } },
  });
  announceEvent(created);
  const when = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(created.startsAt);
  await notify(attendees, { kind: "calendar", title: `${me.name} te invitó a «${created.title}»`, body: when, link: `/app/calendario?evento=${created.id}` });
  res.status(201).json(presentEvent((await loadEvent(created.id))!, me.id));
});

async function requireEvent(req: Request) {
  const me = currentUser(req);
  const e = await prisma.calendarEvent.findFirst({ where: { AND: [{ id: String(req.params.id) }, visibleWhere(req)] }, include: { attendees: { select: { userId: true } } } });
  if (!e) throw notFound("Evento no encontrado");
  return { e, me };
}

calendarRouter.get("/:id", async (req, res) => {
  const { e, me } = await requireEvent(req);
  res.json(presentEvent((await loadEvent(e.id))!, me.id));
});

calendarRouter.patch("/:id", async (req, res) => {
  const { e, me } = await requireEvent(req);
  if (e.createdById !== me.id && !isAdmin(req)) throw forbidden("Solo quien creó el evento puede cambiarlo");
  const body = eventSchema.innerType().partial().parse(req.body);
  const startsAt = body.startsAt ?? e.startsAt;
  const endsAt = body.endsAt ?? e.endsAt;
  if (endsAt < startsAt) throw badRequest("La hora de fin debe ser posterior al inicio");
  let added: string[] = [];
  await prisma.$transaction(async (tx) => {
    await tx.calendarEvent.update({
      where: { id: e.id },
      data: {
        title: body.title,
        description: body.description,
        location: body.location,
        kind: body.kind,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        allDay: body.allDay,
        isPublic: body.isPublic,
        conversationId: body.conversationId === undefined ? undefined : await validConversation(me.id, body.conversationId),
      },
    });
    if (body.attendeeIds) {
      const users = await tx.user.findMany({ where: { id: { in: body.attendeeIds }, active: true }, select: { id: true } });
      const ids = [...new Set([...(e.createdById ? [e.createdById] : []), ...users.map((u) => u.id)])];
      added = ids.filter((id) => !e.attendees.some((a) => a.userId === id));
      await tx.calendarAttendee.deleteMany({ where: { eventId: e.id, userId: { notIn: ids } } });
      await tx.calendarAttendee.createMany({ data: ids.map((userId) => ({ eventId: e.id, userId })), skipDuplicates: true });
    }
  });
  const fresh = (await loadEvent(e.id))!;
  announceEvent({ ...fresh, attendees: [...fresh.attendees, ...e.attendees] });
  await notify(added, { kind: "calendar", title: `${me.name} te invitó a «${fresh.title}»`, link: `/app/calendario?evento=${e.id}` }, { except: me.id });
  res.json(presentEvent(fresh, me.id));
});

calendarRouter.delete("/:id", async (req, res) => {
  const { e, me } = await requireEvent(req);
  if (e.createdById !== me.id && !isAdmin(req)) throw forbidden("Solo quien creó el evento puede eliminarlo");
  await prisma.calendarEvent.delete({ where: { id: e.id } });
  announceEvent(e);
  await notify(e.attendees.map((a) => a.userId), { kind: "calendar", title: `Se canceló «${e.title}»`, link: "/app/calendario" }, { except: me.id });
  res.json({ ok: true });
});

/** Confirmar asistencia */
calendarRouter.post("/:id/respond", async (req, res) => {
  const { e, me } = await requireEvent(req);
  const { response } = z.object({ response: z.enum(RESPONSES) }).parse(req.body);
  await prisma.calendarAttendee.upsert({
    where: { eventId_userId: { eventId: e.id, userId: me.id } },
    create: { eventId: e.id, userId: me.id, response },
    update: { response },
  });
  announceEvent({ ...e, attendees: [...e.attendees, { userId: me.id }] });
  res.json(presentEvent((await loadEvent(e.id))!, me.id));
});
