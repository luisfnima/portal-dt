import path from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { env } from "../lib/env.js";
import { forbidden, notFound } from "../lib/http.js";
import { sendTo } from "./hub.js";

/** Archivos del chat (fotos, audios, documentos): privados, solo para quienes están en la conversación y el Administrador */
export const CHAT_FILES_DIR = () => path.resolve(env.storageDir, "chat-files");
/** Fotos de perfil del chat: nombre aleatorio e irrepetible, se sirven públicas como las de DreamZone */
export const CHAT_AVATARS_DIR = () => path.resolve(env.storageDir, "chat-avatars");

export const MESSAGE_KINDS = ["TEXT", "IMAGE", "AUDIO", "VIDEO", "FILE", "BUZZ", "POLL", "CALL", "CHESS", "SYSTEM"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

/** Reacciones permitidas (las de la barra rápida de cada mensaje) */
export const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉"] as const;

export const messageInclude = {
  sender: { select: { id: true, name: true } },
  reactions: { select: { userId: true, emoji: true }, orderBy: { createdAt: "asc" } },
  replyTo: { select: { id: true, kind: true, body: true, fileName: true, deletedAt: true, sender: { select: { name: true } } } },
  poll: {
    include: {
      options: { orderBy: { position: "asc" }, include: { votes: { select: { userId: true } } } },
    },
  },
} satisfies Prisma.ChatMessageInclude;

export type MessageRow = Prisma.ChatMessageGetPayload<{ include: typeof messageInclude }>;

const parseMeta = (raw: string) => {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
};

const KIND_LABEL: Record<string, string> = { IMAGE: "📷 Foto", AUDIO: "🎤 Audio", VIDEO: "🎬 Video", FILE: "📎 Archivo", POLL: "📊 Encuesta", BUZZ: "⚡ Zumbido", CHESS: "♞ Ajedrez", CALL: "📞 Llamada" };

/** Resumen del mensaje al que se responde (una línea) */
function replyPreview(r: NonNullable<MessageRow["replyTo"]>, audit: boolean) {
  const hidden = !!r.deletedAt && !audit;
  const text = hidden ? "" : r.body || (r.fileName ? `📎 ${r.fileName}` : (KIND_LABEL[r.kind] ?? ""));
  return { id: r.id, senderName: r.sender?.name ?? null, preview: text.slice(0, 140), deleted: !!r.deletedAt };
}

/** Reacciones agrupadas por emoji, en el orden en que aparecieron */
function groupReactions(rows: MessageRow["reactions"]) {
  const map = new Map<string, string[]>();
  for (const r of rows) map.set(r.emoji, [...(map.get(r.emoji) ?? []), r.userId]);
  return [...map].map(([emoji, userIds]) => ({ emoji, userIds }));
}

/**
 * Mensaje tal como lo ve el chat. Si quien lo envió lo eliminó, en el chat solo queda el aviso;
 * la auditoría (`audit: true`) conserva el contenido original y cuándo se eliminó.
 */
export function presentMessage(m: MessageRow, opts: { audit?: boolean } = {}) {
  const hide = !!m.deletedAt && !opts.audit;
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    senderName: m.sender?.name ?? null,
    kind: m.kind as MessageKind,
    body: hide ? "" : m.body,
    file: hide || !m.fileKey ? null : { key: m.fileKey, name: m.fileName ?? "archivo", size: m.fileSize ?? 0, mime: m.fileMime ?? "application/octet-stream" },
    meta: hide ? {} : parseMeta(m.meta),
    deleted: !!m.deletedAt,
    deletedAt: opts.audit ? (m.deletedAt?.toISOString() ?? null) : undefined,
    createdAt: m.createdAt.toISOString(),
    replyTo: m.replyTo ? replyPreview(m.replyTo, !!opts.audit) : null,
    reactions: hide ? [] : groupReactions(m.reactions),
    poll:
      hide || !m.poll
        ? null
        : {
            id: m.poll.id,
            question: m.poll.question,
            multiple: m.poll.multiple,
            closed: !!m.poll.closedAt,
            options: m.poll.options.map((o) => ({ id: o.id, label: o.label, voterIds: o.votes.map((v) => v.userId) })),
          },
  };
}

/** Exige que la persona esté en la conversación */
export async function requireMember(conversationId: string, userId: string) {
  const member = await prisma.chatMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    include: { conversation: true },
  });
  if (!member) {
    const exists = await prisma.chatConversation.count({ where: { id: conversationId } });
    throw exists ? forbidden("No participas en esta conversación") : notFound("Conversación no encontrada");
  }
  return member;
}

export async function memberIds(conversationId: string) {
  const rows = await prisma.chatMember.findMany({ where: { conversationId }, select: { userId: true } });
  return rows.map((r) => r.userId);
}

/** Avisa a quienes están en la conversación que algo de ella cambió (nombre, integrantes) */
export async function announceConversation(conversationId: string, extraUserIds: string[] = []) {
  sendTo([...(await memberIds(conversationId)), ...extraUserIds], { type: "conversation.updated", conversationId });
}

export type NewMessage = {
  kind: MessageKind;
  body?: string;
  meta?: Record<string, unknown>;
  file?: { key: string; name: string; size: number; mime: string };
  poll?: { question: string; multiple: boolean; options: string[] };
  replyToId?: string;
};

/** Guarda un mensaje, mueve la conversación al inicio de la lista y lo envía en vivo a quienes participan */
export async function postMessage(conversationId: string, senderId: string | null, data: NewMessage) {
  const now = new Date();
  const row = await prisma.$transaction(async (tx) => {
    const msg = await tx.chatMessage.create({
      data: {
        conversationId,
        senderId,
        kind: data.kind,
        body: data.body ?? "",
        meta: JSON.stringify(data.meta ?? {}),
        fileKey: data.file?.key,
        fileName: data.file?.name,
        fileSize: data.file?.size,
        fileMime: data.file?.mime,
        replyToId: data.replyToId,
        createdAt: now,
        ...(data.poll
          ? {
              poll: {
                create: {
                  question: data.poll.question,
                  multiple: data.poll.multiple,
                  options: { create: data.poll.options.map((label, position) => ({ label, position })) },
                },
              },
            }
          : {}),
      },
      include: messageInclude,
    });
    await tx.chatConversation.update({ where: { id: conversationId }, data: { lastMessageAt: now } });
    // Quien escribe ya leyó todo lo anterior
    if (senderId) await tx.chatMember.updateMany({ where: { conversationId, userId: senderId }, data: { lastReadAt: now } });
    return msg;
  });
  const message = presentMessage(row);
  sendTo(await memberIds(conversationId), { type: "message.new", message });
  return message;
}

/** Vuelve a enviar un mensaje que cambió (eliminado, votos de una encuesta) */
export async function announceMessage(messageId: string) {
  const row = await prisma.chatMessage.findUnique({ where: { id: messageId }, include: messageInclude });
  if (!row) return;
  sendTo(await memberIds(row.conversationId), { type: "message.updated", message: presentMessage(row) });
}

export type ChessRow = Prisma.ChessGameGetPayload<{ include: { white: { select: { id: true; name: true } }; black: { select: { id: true; name: true } } } }>;

export const chessInclude = { white: { select: { id: true, name: true } }, black: { select: { id: true, name: true } } } as const;

export const presentGame = (g: ChessRow) => ({
  id: g.id,
  conversationId: g.conversationId,
  white: g.white,
  black: g.black,
  invitedById: g.invitedById,
  fen: g.fen,
  moves: g.moves ? g.moves.split(" ") : [],
  status: g.status,
  winnerId: g.winnerId,
  updatedAt: g.updatedAt.toISOString(),
});

export async function announceGame(g: ChessRow) {
  sendTo([g.whiteId, g.blackId], { type: "chess.updated", game: presentGame(g) });
}
