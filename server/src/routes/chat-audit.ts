import { Router } from "express";
import { z } from "zod";
import { prisma, textSearch } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { notFound } from "../lib/http.js";
import { messageInclude, presentMessage } from "../chat/service.js";

/**
 * Auditoría del chat (solo Administrador, permiso audit.view): todas las conversaciones de todas las personas,
 * con los mensajes eliminados incluidos. Cada conversación que se abre queda registrada en la bitácora.
 */
export const chatAuditRouter = Router();

chatAuditRouter.get("/people", async (_req, res) => {
  res.json(await prisma.user.findMany({ select: { id: true, name: true, email: true, active: true }, orderBy: { name: "asc" } }));
});

chatAuditRouter.get("/conversations", async (req, res) => {
  const q = z.object({ userId: z.string().optional(), q: z.string().trim().max(100).optional(), kind: z.enum(["DIRECT", "GROUP"]).optional() }).parse(req.query);
  const rows = await prisma.chatConversation.findMany({
    where: {
      ...(q.kind ? { kind: q.kind } : {}),
      // Una persona puede haber salido del grupo: también cuenta si escribió ahí o si un aviso del grupo la menciona
      ...(q.userId
        ? {
            OR: [
              { members: { some: { userId: q.userId } } },
              { messages: { some: { senderId: q.userId } } },
              { messages: { some: { kind: "SYSTEM", meta: { contains: q.userId } } } },
            ],
          }
        : {}),
      ...(q.q ? { OR: [{ title: textSearch(q.q) }, { members: { some: { user: { name: textSearch(q.q) } } } }] } : {}),
      messages: { some: {} },
    },
    include: {
      members: { include: { user: { select: { id: true, name: true } } } },
      _count: { select: { messages: true } },
      messages: { orderBy: { createdAt: "desc" }, take: 1, include: messageInclude },
    },
    orderBy: { lastMessageAt: "desc" },
    take: 300,
  });
  res.json(
    rows.map((c) => ({
      id: c.id,
      kind: c.kind,
      title: c.title,
      members: c.members.map((m) => ({ id: m.user.id, name: m.user.name })),
      messageCount: c._count.messages,
      lastMessageAt: c.lastMessageAt.toISOString(),
      lastMessage: c.messages[0] ? presentMessage(c.messages[0], { audit: true }) : null,
    })),
  );
});

chatAuditRouter.get("/conversations/:id", async (req, res) => {
  const conv = await prisma.chatConversation.findUnique({
    where: { id: req.params.id },
    include: { members: { include: { user: { select: { id: true, name: true, email: true } } } } },
  });
  if (!conv) throw notFound("Conversación no encontrada");
  const messages = await prisma.chatMessage.findMany({ where: { conversationId: conv.id }, include: messageInclude, orderBy: { createdAt: "asc" }, take: 5000 });
  const label = conv.kind === "GROUP" ? `grupo «${conv.title}»` : `chat entre ${conv.members.map((m) => m.user.name).join(" y ")}`;
  await audit(req, "chat.audit_viewed", "chat", { entityId: conv.id, detail: `Revisó el ${label}` });
  res.json({
    id: conv.id,
    kind: conv.kind,
    title: conv.title,
    createdAt: conv.createdAt.toISOString(),
    members: conv.members.map((m) => ({ ...m.user, role: m.role, joinedAt: m.joinedAt.toISOString() })),
    messages: messages.map((m) => presentMessage(m, { audit: true })),
  });
});

/** Búsqueda de texto en todos los mensajes (incluidos los eliminados) */
chatAuditRouter.get("/search", async (req, res) => {
  const q = z.object({ q: z.string().trim().min(2).max(100), userId: z.string().optional() }).parse(req.query);
  const rows = await prisma.chatMessage.findMany({
    where: { body: textSearch(q.q), kind: { in: ["TEXT", "IMAGE", "AUDIO", "VIDEO", "FILE", "POLL"] }, ...(q.userId ? { senderId: q.userId } : {}) },
    include: { ...messageInclude, conversation: { include: { members: { include: { user: { select: { name: true } } } } } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  await audit(req, "chat.audit_searched", "chat", { detail: `Buscó «${q.q}» en el chat` });
  res.json(
    rows.map((m) => ({
      ...presentMessage(m, { audit: true }),
      conversation: { id: m.conversation.id, kind: m.conversation.kind, title: m.conversation.title, members: m.conversation.members.map((x) => x.user.name) },
    })),
  );
});
