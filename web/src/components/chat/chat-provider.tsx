import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { api, tokenStore } from "@/lib/api";
import { useAuth } from "@/providers/auth";
import type { ChatContact, ChatEvent, ChatMe, ChatMessage, ChessGame, Conversation, MessagePage } from "./types";
import { playMessage, unlockAudioOnce } from "./sounds";

/**
 * Estado del chat en el navegador: la conexión en tiempo real, las ventanas abiertas y la caché de
 * conversaciones y mensajes (React Query), que se actualiza con cada aviso del WebSocket.
 */

export const CHAT_KEYS = {
  me: ["chat", "me"],
  contacts: ["chat", "contacts"],
  conversations: ["chat", "conversations"],
  messages: (id: string) => ["chat", "messages", id],
  chess: (id: string) => ["chat", "chess", id],
};

type ChatWindow = { id: string; minimized: boolean };
export type BuzzAlert = { conversationId: string; senderId: string; senderName: string; at: number };

type ChatContextValue = {
  userId: string;
  me: ChatMe | undefined;
  connected: boolean;
  send: (event: Record<string, unknown>) => void;
  subscribe: (fn: (e: ChatEvent) => void) => () => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  windows: ChatWindow[];
  openConversation: (id: string) => void;
  /** Abre (o crea) el chat de uno a uno con alguien y devuelve su id */
  openDirect: (userId: string) => Promise<string | undefined>;
  /** Conversación abierta en la sección Chat (pantalla completa); null fuera de ella */
  setPageConversation: (id: string | null) => void;
  /** Está en la sección Chat: la bolita se oculta */
  onChatPage: boolean;
  closeWindow: (id: string) => void;
  toggleMinimize: (id: string) => void;
  markRead: (id: string) => void;
  /** Quién escribe en cada conversación (id de persona → hasta cuándo se muestra) */
  typing: Record<string, Record<string, number>>;
  /** Último zumbido recibido por conversación (sacude la ventana) */
  buzzAt: Record<string, number>;
  /** Zumbido recibido que se muestra en toda la pantalla */
  buzzAlert: BuzzAlert | null;
  clearBuzzAlert: () => void;
  chessGameId: string | null;
  openChess: (gameId: string | null) => void;
  contactsById: Map<string, ChatContact>;
};

const ChatContext = React.createContext<ChatContextValue | null>(null);

/** Igual que useChat, pero sin fallar fuera del chat (pantallas sin sesión) */
export const useChatOptional = () => React.useContext(ChatContext);

export function useChat() {
  const ctx = React.useContext(ChatContext);
  if (!ctx) throw new Error("useChat fuera de ChatProvider");
  return ctx;
}

const wsUrl = () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/chat/ws`;

/** Texto corto de un mensaje para la lista de chats y las notificaciones */
export function messagePreview(m: ChatMessage, myId?: string) {
  if (m.deleted) return "Mensaje eliminado";
  const meta = m.meta as { voice?: boolean; status?: string; media?: string };
  switch (m.kind) {
    case "TEXT":
      return m.body;
    case "IMAGE":
      return `📷 ${m.body || "Foto"}`;
    case "AUDIO":
      return meta.voice ? "🎤 Nota de voz" : `🎵 ${m.file?.name ?? "Audio"}`;
    case "VIDEO":
      return `🎬 ${m.body || "Video"}`;
    case "FILE":
      return `📎 ${m.file?.name ?? "Archivo"}`;
    case "BUZZ":
      return m.senderId === myId ? "Enviaste un zumbido" : "¡Te envió un zumbido!";
    case "POLL":
      return `📊 ${m.poll?.question ?? m.body}`;
    case "CALL":
      if ((meta as { group?: boolean }).group) return meta.media === "video" ? "📹 Videollamada grupal" : "📞 Llamada grupal";
      return `${meta.media === "video" ? "📹 Videollamada" : "📞 Llamada"}${meta.status === "MISSED" ? " perdida" : meta.status === "DECLINED" ? " rechazada" : ""}`;
    case "CHESS":
      return "♟ Invitación a ajedrez";
    default:
      return m.body;
  }
}

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const userId = user!.id;

  const { data: me } = useQuery({ queryKey: CHAT_KEYS.me, queryFn: () => api.get<ChatMe>("/chat/me"), staleTime: Infinity, refetchInterval: 6 * 3600_000 }); // renueva las credenciales temporales del TURN
  const { data: contacts } = useQuery({ queryKey: CHAT_KEYS.contacts, queryFn: () => api.get<ChatContact[]>("/chat/contacts"), staleTime: 5 * 60_000 });
  const contactsById = React.useMemo(() => new Map((contacts ?? []).map((c) => [c.id, c])), [contacts]);

  const [connected, setConnected] = React.useState(false);
  const [panelOpen, setPanelOpen] = React.useState(false);
  const [windows, setWindows] = React.useState<ChatWindow[]>([]);
  const [typing, setTyping] = React.useState<Record<string, Record<string, number>>>({});
  const [buzzAt, setBuzzAt] = React.useState<Record<string, number>>({});
  const [buzzAlert, setBuzzAlert] = React.useState<BuzzAlert | null>(null);
  const clearBuzzAlert = React.useCallback(() => setBuzzAlert(null), []);
  const [chessGameId, openChess] = React.useState<string | null>(null);

  const wsRef = React.useRef<WebSocket | null>(null);
  const listeners = React.useRef(new Set<(e: ChatEvent) => void>());
  const windowsRef = React.useRef(windows);
  windowsRef.current = windows;
  const meRef = React.useRef(me);
  meRef.current = me;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const onChatPage = pathname.startsWith("/app/chat");
  const onChatPageRef = React.useRef(onChatPage);
  onChatPageRef.current = onChatPage;
  const pageConversation = React.useRef<string | null>(null);
  const setPageConversation = React.useCallback((id: string | null) => {
    pageConversation.current = id;
  }, []);

  const send = React.useCallback((event: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event));
  }, []);

  const subscribe = React.useCallback((fn: (e: ChatEvent) => void) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);

  const patchConversations = React.useCallback(
    (fn: (list: Conversation[]) => Conversation[]) => qc.setQueryData<Conversation[]>(CHAT_KEYS.conversations, (prev) => (prev ? fn(prev) : prev)),
    [qc],
  );

  // Marcar como leído (con una pequeña espera para agrupar varios mensajes seguidos)
  const readTimers = React.useRef(new Map<string, number>());
  const markRead = React.useCallback(
    (id: string) => {
      patchConversations((list) => list.map((c) => (c.id === id ? { ...c, unread: 0 } : c)));
      window.clearTimeout(readTimers.current.get(id));
      readTimers.current.set(
        id,
        window.setTimeout(() => api.post(`/chat/conversations/${id}/read`).catch(() => undefined), 400),
      );
    },
    [patchConversations],
  );

  const openConversation = React.useCallback(
    (id: string) => {
      // En la sección Chat la conversación se abre ahí mismo, no en una ventanita
      if (onChatPageRef.current) return navigate(`/app/chat?c=${id}`);
      setWindows((prev) => {
        const rest = prev.filter((w) => w.id !== id);
        // La más reciente queda pegada a la bolita; se conservan como mucho 4 abiertas
        return [{ id, minimized: false }, ...rest].slice(0, 4);
      });
      if (window.matchMedia("(max-width: 639px)").matches) setPanelOpen(false);
    },
    [navigate],
  );

  const openDirect = React.useCallback(
    async (otherId: string) => {
      try {
        const { id } = await api.post<{ id: string }>("/chat/conversations/direct", { userId: otherId });
        openConversation(id);
        return id;
      } catch (err) {
        toast.error((err as Error).message);
        return undefined;
      }
    },
    [openConversation],
  );

  const closeWindow = React.useCallback((id: string) => setWindows((prev) => prev.filter((w) => w.id !== id)), []);
  const toggleMinimize = React.useCallback((id: string) => setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, minimized: !w.minimized } : w))), []);

  // ─── Avisos en tiempo real ───
  const handleEvent = React.useCallback(
    (e: ChatEvent) => {
      switch (e.type) {
        case "hello":
          qc.invalidateQueries({ queryKey: CHAT_KEYS.contacts });
          break;
        case "presence":
          qc.setQueryData<ChatContact[]>(CHAT_KEYS.contacts, (prev) => prev?.map((c) => (c.id === e.presence.userId ? { ...c, presence: e.presence } : c)));
          break;
        case "message.new": {
          const m = e.message;
          qc.setQueryData<MessagePage>(CHAT_KEYS.messages(m.conversationId), (prev) =>
            prev && !prev.messages.some((x) => x.id === m.id) ? { ...prev, messages: [...prev.messages, m] } : prev,
          );
          const fromOther = m.senderId !== userId && m.kind !== "SYSTEM";
          const win = windowsRef.current.find((w) => w.id === m.conversationId);
          const onScreen = (!!win && !win.minimized && !onChatPageRef.current) || (onChatPageRef.current && pageConversation.current === m.conversationId);
          const visible = onScreen && document.visibilityState === "visible";
          const list = qc.getQueryData<Conversation[]>(CHAT_KEYS.conversations);
          const conv = list?.find((c) => c.id === m.conversationId);
          if (!conv) qc.invalidateQueries({ queryKey: CHAT_KEYS.conversations });
          else
            patchConversations((all) =>
              [{ ...conv, lastMessage: m, lastMessageAt: m.createdAt, unread: fromOther && !visible ? conv.unread + 1 : conv.unread }, ...all.filter((c) => c.id !== conv.id)],
            );
          if (fromOther && visible) markRead(m.conversationId);
          // Quien escribe deja de "escribir"
          if (m.senderId) setTyping((prev) => (prev[m.conversationId]?.[m.senderId!] ? { ...prev, [m.conversationId]: { ...prev[m.conversationId], [m.senderId!]: 0 } } : prev));
          if (!fromOther) break;
          const soundsOn = meRef.current?.profile.sounds !== false && !conv?.muted;
          if (m.kind === "BUZZ") {
            // El zumbido abre la ventana y la sacude, aunque esté silenciada
            openConversation(m.conversationId);
            setBuzzAt((prev) => ({ ...prev, [m.conversationId]: Date.now() }));
            // Y además ocupa toda la pantalla (ver BuzzOverlay), que es la que suena y vibra
            setBuzzAlert({ conversationId: m.conversationId, senderId: m.senderId!, senderName: m.senderName ?? "Alguien", at: Date.now() });
          } else if (soundsOn && (!visible || document.visibilityState !== "visible")) {
            playMessage();
          }
          if (soundsOn && document.visibilityState === "hidden" && "Notification" in window && Notification.permission === "granted") {
            const title = conv?.kind === "GROUP" ? `${m.senderName} · ${conv.title}` : (m.senderName ?? "Nuevo mensaje");
            const n = new Notification(title, { body: messagePreview(m, userId), tag: m.conversationId });
            n.onclick = () => {
              window.focus();
              openConversation(m.conversationId);
              n.close();
            };
          }
          break;
        }
        case "message.updated": {
          const m = e.message;
          qc.setQueryData<MessagePage>(CHAT_KEYS.messages(m.conversationId), (prev) => prev && { ...prev, messages: prev.messages.map((x) => (x.id === m.id ? m : x)) });
          patchConversations((list) => list.map((c) => (c.id === m.conversationId && c.lastMessage?.id === m.id ? { ...c, lastMessage: m } : c)));
          break;
        }
        case "conversation.updated":
          qc.invalidateQueries({ queryKey: CHAT_KEYS.conversations });
          qc.invalidateQueries({ queryKey: ["chat", "conversation", e.conversationId] });
          break;
        case "read":
          patchConversations((list) =>
            list.map((c) => (c.id === e.conversationId ? { ...c, members: c.members.map((m) => (m.id === e.userId ? { ...m, lastReadAt: e.lastReadAt } : m)) } : c)),
          );
          break;
        case "typing":
          setTyping((prev) => ({ ...prev, [e.conversationId]: { ...prev[e.conversationId], [e.userId]: Date.now() + 5000 } }));
          break;
        case "chess.updated":
          qc.setQueryData<ChessGame>(CHAT_KEYS.chess(e.game.id), e.game);
          break;
      }
      for (const fn of listeners.current) fn(e);
    },
    [qc, userId, patchConversations, markRead, openConversation],
  );
  const handleRef = React.useRef(handleEvent);
  handleRef.current = handleEvent;

  // ─── Conexión, con reconexión automática ───
  React.useEffect(() => {
    unlockAudioOnce();
    let stopped = false;
    let retry = 0;
    let timer: number | undefined;
    const connect = () => {
      const token = tokenStore.get();
      if (!token || stopped) return;
      const ws = new WebSocket(wsUrl(), ["portal-chat", token]);
      wsRef.current = ws;
      ws.onopen = () => {
        retry = 0;
        setConnected(true);
        // Pudo haberse perdido algo mientras no había conexión
        qc.invalidateQueries({ queryKey: ["chat"], predicate: (q) => q.queryKey[1] !== "me" && q.queryKey[1] !== "file" });
      };
      ws.onmessage = (msg) => {
        try {
          handleRef.current(JSON.parse(msg.data) as ChatEvent);
        } catch {
          /* aviso ilegible */
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (wsRef.current === ws) wsRef.current = null;
        if (stopped) return;
        timer = window.setTimeout(connect, Math.min(15_000, 1000 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [qc, userId]);

  // Limpia los "escribiendo…" vencidos
  React.useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      setTyping((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [conv, people] of Object.entries(prev)) {
          const alive = Object.fromEntries(Object.entries(people).filter(([, until]) => until > now));
          if (Object.keys(alive).length !== Object.keys(people).length) changed = true;
          if (Object.keys(alive).length) next[conv] = alive;
        }
        return changed ? next : prev;
      });
    }, 1500);
    return () => window.clearInterval(id);
  }, []);

  // Al volver a la pestaña, lo que está a la vista cuenta como leído
  React.useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const list = qc.getQueryData<Conversation[]>(CHAT_KEYS.conversations) ?? [];
      for (const w of windowsRef.current) if (!w.minimized && list.find((c) => c.id === w.id)?.unread) markRead(w.id);
      const page = pageConversation.current;
      if (onChatPageRef.current && page && list.find((c) => c.id === page)?.unread) markRead(page);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [qc, markRead]);

  return (
    <ChatContext.Provider
      value={{
        userId,
        me,
        connected,
        send,
        subscribe,
        panelOpen,
        setPanelOpen,
        windows,
        openConversation,
        openDirect,
        setPageConversation,
        onChatPage,
        closeWindow,
        toggleMinimize,
        markRead,
        typing,
        buzzAt,
        buzzAlert,
        clearBuzzAlert,
        chessGameId,
        openChess,
        contactsById,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}

/** Conversaciones de la persona (lista del panel) */
export const useConversations = () =>
  useQuery({ queryKey: CHAT_KEYS.conversations, queryFn: () => api.get<Conversation[]>("/chat/conversations"), staleTime: 60_000 });

/** Una conversación concreta: de la lista, o pedida aparte si aún no aparece (chat nuevo sin mensajes) */
export function useConversation(id: string) {
  const { data: list } = useConversations();
  const fromList = list?.find((c) => c.id === id);
  const single = useQuery({
    queryKey: ["chat", "conversation", id],
    queryFn: () => api.get<Conversation>(`/chat/conversations/${id}`),
    enabled: !fromList,
    retry: false,
  });
  return fromList ?? single.data;
}

/** Nombre a mostrar de una conversación: el grupo, o la otra persona */
export function conversationName(c: Conversation | undefined, myId: string) {
  if (!c) return "";
  if (c.kind === "GROUP") return c.title ?? "Grupo";
  return c.members.find((m) => m.id !== myId)?.name ?? "Chat";
}

/** Archivo privado del chat como URL local (se pide con la sesión; se guarda en caché) */
export function useChatFile(key: string | undefined) {
  return useQuery({
    queryKey: ["chat", "file", key],
    queryFn: () => api.blobUrl(`/chat/files/${key}`),
    enabled: !!key,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  });
}
