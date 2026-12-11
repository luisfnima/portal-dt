import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { currentUser } from "../lib/auth.js";
import { notFound } from "../lib/http.js";
import { parseStringArray } from "../lib/json.js";
import { ADMIN_ROLE_KEY } from "../lib/permissions.js";
import { presenceFrom } from "../chat/hub.js";

/**
 * Personas: el espacio de trabajo de la empresa. Lista de todo el personal con su cargo, área, sede y estado,
 * el perfil de cada persona (línea de reporte, equipo a cargo, reconocimientos, actividad) y el organigrama.
 * Lo ve todo el personal: el portal es transversal.
 */
export const peopleRouter = Router();

/** Jerarquía de los roles base, para ordenar el organigrama y las listas. Los roles creados a mano van en el medio */
const ROLE_LEVEL: Record<string, number> = { admin: 0, supervisor: 1, rrhh: 2, backoffice: 2, asesor: 3 };
export const roleLevel = (key: string) => ROLE_LEVEL[key] ?? 2;

const personSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  area: true,
  position: true,
  supervisorId: true,
  hireDate: true,
  role: { select: { key: true, name: true, color: true } },
  site: { select: { id: true, name: true } },
  chatProfile: true,
  _count: { select: { team: { where: { active: true } } } },
} as const;

type PersonRow = NonNullable<Awaited<ReturnType<typeof loadPeople>>>[number];
const loadPeople = (where: object = {}) => prisma.user.findMany({ where: { active: true, ...where }, select: personSelect, orderBy: { name: "asc" } });

const presentPerson = ({ chatProfile, _count, hireDate, role, ...u }: PersonRow) => ({
  ...u,
  role,
  level: roleLevel(role.key),
  hireDate: hireDate?.toISOString().slice(0, 10) ?? null,
  reports: _count.team,
  presence: presenceFrom(u.id, chatProfile),
});

peopleRouter.get("/", async (_req, res) => {
  res.json((await loadPeople()).map(presentPerson));
});

/** Fecha de hoy en Lima (las celebraciones cambian a medianoche de Perú, no del servidor) */
function limaToday() {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
}

/** Días hasta el próximo día y mes de esa fecha (0 = hoy) */
function daysUntil(date: Date, today: Date) {
  let next = Date.UTC(today.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (next < today.getTime()) next = Date.UTC(today.getUTCFullYear() + 1, date.getUTCMonth(), date.getUTCDate());
  return Math.round((next - today.getTime()) / 86_400_000);
}

const CELEBRATION_DAYS = 7;

/** Cumpleaños y aniversarios de la próxima semana, y quienes ingresaron en el último mes (para el Inicio) */
peopleRouter.get("/celebrations", async (_req, res) => {
  const today = limaToday();
  const rows = await prisma.user.findMany({
    where: { active: true, OR: [{ birthDate: { not: null } }, { hireDate: { not: null } }] },
    select: { ...personSelect, birthDate: true },
  });
  const birthdays = [];
  const anniversaries = [];
  const newcomers = [];
  for (const { birthDate, ...row } of rows) {
    const person = presentPerson(row);
    if (birthDate) {
      const inDays = daysUntil(birthDate, today);
      if (inDays <= CELEBRATION_DAYS) birthdays.push({ person, date: birthDate.toISOString().slice(5, 10), inDays });
    }
    if (row.hireDate) {
      const sinceDays = Math.round((today.getTime() - row.hireDate.getTime()) / 86_400_000);
      if (sinceDays >= 0 && sinceDays <= 30) newcomers.push({ person, sinceDays });
      const inDays = daysUntil(row.hireDate, today);
      const years = today.getUTCFullYear() - row.hireDate.getUTCFullYear() + (inDays > 0 && Date.UTC(today.getUTCFullYear(), row.hireDate.getUTCMonth(), row.hireDate.getUTCDate()) < today.getTime() ? 1 : 0);
      if (inDays <= CELEBRATION_DAYS && years >= 1) anniversaries.push({ person, years, inDays });
    }
  }
  const byDays = (a: { inDays: number }, b: { inDays: number }) => a.inDays - b.inDays;
  res.json({ birthdays: birthdays.sort(byDays), anniversaries: anniversaries.sort(byDays), newcomers: newcomers.sort((a, b) => a.sinceDays - b.sinceDays) });
});

/** Mis datos editables del perfil (descripción y habilidades). Cargo, área y sede los cambia el Administrador */
peopleRouter.patch("/me", async (req, res) => {
  const user = currentUser(req);
  const body = z
    .object({
      bio: z.string().trim().max(600).optional(),
      skills: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
    })
    .parse(req.body);
  await prisma.user.update({
    where: { id: user.id },
    data: { bio: body.bio, skills: body.skills ? JSON.stringify([...new Set(body.skills)]) : undefined },
  });
  res.json({ ok: true });
});

/** Perfil completo de una persona */
peopleRouter.get("/:id", async (req, res) => {
  const viewer = currentUser(req);
  const person = await prisma.user.findFirst({
    where: { id: req.params.id, active: true },
    select: { ...personSelect, bio: true, skills: true, birthDate: true, createdAt: true },
  });
  if (!person) throw notFound("Esta persona no existe o ya no está activa");

  // Línea de reporte: hasta 4 niveles hacia arriba (cortando ciclos por si los datos están mal)
  const chain: PersonRow[] = [];
  let nextId = person.supervisorId;
  const seen = new Set([person.id]);
  while (nextId && chain.length < 4 && !seen.has(nextId)) {
    seen.add(nextId);
    const boss = (await loadPeople({ id: nextId }))[0];
    if (!boss) break;
    chain.push(boss);
    nextId = boss.supervisorId;
  }
  const team = await loadPeople({ supervisorId: person.id });

  // Publicaciones de DreamZone: solo las que el rol de quien mira puede ver
  const canSee = (roleKeys: string) => {
    const keys = parseStringArray(roleKeys);
    return viewer.roleKey === ADMIN_ROLE_KEY || keys.length === 0 || keys.includes(viewer.roleKey);
  };
  const published = { active: true, publishedAt: { lte: new Date() } };
  const [kudosRows, postRows, commentCount] = await Promise.all([
    prisma.post.findMany({
      where: { ...published, kind: "KUDOS", mentionUserId: person.id },
      select: { id: true, title: true, body: true, roleKeys: true, publishedAt: true, author: { select: { id: true, name: true } } },
      orderBy: { publishedAt: "desc" },
      take: 30,
    }),
    prisma.post.findMany({
      where: { ...published, authorId: person.id },
      select: { id: true, kind: true, title: true, roleKeys: true, publishedAt: true, mention: { select: { name: true } } },
      orderBy: { publishedAt: "desc" },
      take: 30,
    }),
    prisma.postComment.count({ where: { userId: person.id, hidden: false } }),
  ]);
  const kudos = kudosRows.filter((k) => canSee(k.roleKeys));
  const posts = postRows.filter((p) => canSee(p.roleKeys));

  const activity = [
    ...posts.map((p) => ({
      kind: p.kind === "KUDOS" ? "kudos-given" : "post",
      text: p.kind === "KUDOS" ? `Reconoció a ${p.mention?.name ?? "un compañero"}: ${p.title}` : `Publicó en DreamZone: ${p.title}`,
      at: p.publishedAt.toISOString(),
    })),
    ...kudos.map((k) => ({ kind: "kudos-received", text: `Recibió un reconocimiento de ${k.author?.name ?? "su equipo"}: ${k.title}`, at: k.publishedAt.toISOString() })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 8);

  const { bio, skills, birthDate, createdAt, ...rest } = person;
  res.json({
    ...presentPerson(rest),
    bio,
    skills: parseStringArray(skills),
    // Del cumpleaños solo se comparten día y mes
    birthday: birthDate ? birthDate.toISOString().slice(5, 10) : null,
    joinedPortalAt: createdAt.toISOString(),
    chain: chain.map(presentPerson),
    team: team.map(presentPerson).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)),
    kudos: kudos.slice(0, 6).map((k) => ({ id: k.id, title: k.title, body: k.body, from: k.author, at: k.publishedAt.toISOString() })),
    activity,
    stats: { kudos: kudos.length, posts: posts.filter((p) => p.kind !== "KUDOS").length, comments: commentCount, reports: team.length },
  });
});
