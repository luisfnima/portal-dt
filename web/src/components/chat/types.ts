export type ChatStatus = "AVAILABLE" | "BUSY" | "AWAY" | "INVISIBLE";
export type PresenceStatus = Exclude<ChatStatus, "INVISIBLE"> | "OFFLINE";

export type Presence = {
  userId: string;
  online: boolean;
  status: PresenceStatus;
  mood: string;
  nowPlaying: string;
  avatarUrl: string | null;
  lastSeenAt: string | null;
};

export type ChatContact = {
  id: string;
  name: string;
  email: string;
  area: string | null;
  position: string | null;
  role: { name: string; color: string };
  presence: Presence;
};

export type ChatMe = {
  profile: { status: ChatStatus; mood: string; nowPlaying: string; avatarUrl: string | null; sounds: boolean };
  iceServers: RTCIceServer[];
  maxFileMb: number;
};

export type MessageKind = "TEXT" | "IMAGE" | "AUDIO" | "VIDEO" | "FILE" | "BUZZ" | "POLL" | "CALL" | "CHESS" | "SYSTEM";

export type ChatPoll = {
  id: string;
  question: string;
  multiple: boolean;
  closed: boolean;
  options: { id: string; label: string; voterIds: string[] }[];
};

export type ChatMessage = {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderName: string | null;
  kind: MessageKind;
  body: string;
  file: { key: string; name: string; size: number; mime: string } | null;
  meta: Record<string, unknown>;
  deleted: boolean;
  /** Solo en la auditoría */
  deletedAt?: string | null;
  createdAt: string;
  poll: ChatPoll | null;
};

export type ChatMember = { id: string; name: string; active: boolean; role: "OWNER" | "MEMBER"; lastReadAt: string };

export type Conversation = {
  id: string;
  kind: "DIRECT" | "GROUP";
  title: string | null;
  createdById: string | null;
  lastMessageAt: string;
  lastMessage: ChatMessage | null;
  unread: number;
  muted: boolean;
  members: ChatMember[];
};

export type MessagePage = { messages: ChatMessage[]; hasMore: boolean };

export type ChessStatus = "INVITED" | "ACTIVE" | "CHECKMATE" | "STALEMATE" | "DRAW" | "RESIGNED" | "DECLINED";
export type ChessGame = {
  id: string;
  conversationId: string;
  white: { id: string; name: string };
  black: { id: string; name: string };
  invitedById: string;
  fen: string;
  moves: string[];
  status: ChessStatus;
  winnerId: string | null;
  updatedAt: string;
};

export type CallInfo = { callId: string; conversationId: string; media: "audio" | "video"; callerId: string; callerName: string; calleeId: string };

/** Avisos que llegan por el WebSocket */
export type ChatEvent =
  | { type: "hello"; online: string[] }
  | { type: "presence"; presence: Presence }
  | { type: "message.new"; message: ChatMessage }
  | { type: "message.updated"; message: ChatMessage }
  | { type: "conversation.updated"; conversationId: string }
  | { type: "read"; conversationId: string; userId: string; lastReadAt: string }
  | { type: "typing"; conversationId: string; userId: string }
  | { type: "chess.updated"; game: ChessGame }
  | { type: "call.ringing"; call: CallInfo }
  | { type: "call.incoming"; call: CallInfo }
  | { type: "call.accepted"; callId: string }
  | { type: "call.taken"; callId: string }
  | { type: "call.ended"; callId: string; reason: string }
  | { type: "call.error"; message: string }
  | { type: "call.signal"; callId: string; data: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit } };

export const STATUS_META: Record<PresenceStatus | "INVISIBLE", { label: string; dot: string }> = {
  AVAILABLE: { label: "Disponible", dot: "bg-success" },
  BUSY: { label: "Ocupado", dot: "bg-brand" },
  AWAY: { label: "Ausente", dot: "bg-warning" },
  INVISIBLE: { label: "Invisible", dot: "border-2 border-muted-foreground bg-background" },
  OFFLINE: { label: "Desconectado", dot: "bg-muted-foreground/50" },
};
