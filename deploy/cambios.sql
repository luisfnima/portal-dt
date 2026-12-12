-- ════════════════════════════════════════════════════════════════════════════
-- Portal DreamTeam · cambios de base de datos de la rama
-- feature/dashboard-ventas-y-reporte-consumo (noviembre 2026)
-- + chat del portal de feature/chat-portal (diciembre 2026): 8 tablas nuevas "Chat…" y "ChessGame"
-- + espacio de trabajo (Personas, perfil, organigrama): 4 columnas nuevas en "User"
-- + chat: canales abiertos, respuestas a mensajes y reacciones (tabla "ChatReaction")
-- + espacio de trabajo: tareas (tablero Kanban) y calendario (7 tablas nuevas)
--
-- Cómo usarlo (pgAdmin): abrir la base del portal → Query Tool → pegar todo → Ejecutar (F5).
--  · Hacer un backup antes.
--  · Se puede ejecutar más de una vez: si una tabla ya existe (p. ej. porque update.sh
--    ya corrió "prisma db push"), se salta sin error.
--  · Va en una transacción: si algo falla, no se aplica nada.
--  · Solo crea tablas nuevas, agrega columnas vacías y cambia un valor por defecto:
--    NO borra ni modifica datos.
--  · Si ya ejecutaste una versión anterior de este archivo, ejecútalo de nuevo: solo agrega
--    lo que falta (Seguimiento BO: tabla "SicaSaleCall" y columna "CrmSale"."phones";
--    chat: las tablas "Chat…" y "ChessGame"; perfil: columnas nuevas de "User"; canales,
--    respuestas y reacciones del chat).
--
-- Lo demás (reorganizar módulos, convertir el Dashboard de ventas en pantalla interna,
-- crear Reportes administrativos, retirar los destinatarios de WhatsApp) lo hace el
-- propio portal la primera vez que arranca el API con el código nuevo (también el nuevo
-- enlace del CRM Corporativo).
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

-- ── Tabla existente: los destinatarios ahora son solo correos ──
ALTER TABLE "Recipient" ALTER COLUMN "kind" SET DEFAULT 'EMAIL';

-- ── Reporte de consumo (SICA): resumen diario, no cada llamada ──

-- Costo: una fila por día + campaña + troncal + primer dígito del número + marcación + duración
CREATE TABLE IF NOT EXISTS "SicaUsage" (
    "day" TEXT NOT NULL,
    "campaign" TEXT NOT NULL,
    "trunk" TEXT NOT NULL,
    "lead" TEXT NOT NULL,
    "manual" BOOLEAN NOT NULL,
    "short" BOOLEAN NOT NULL,
    "calls" INTEGER NOT NULL,
    "seconds" DOUBLE PRECISION NOT NULL,
    "billMin" INTEGER NOT NULL,
    CONSTRAINT "SicaUsage_pkey" PRIMARY KEY ("day","campaign","trunk","lead","manual","short")
);
CREATE INDEX IF NOT EXISTS "SicaUsage_day_idx" ON "SicaUsage"("day");

-- Horas habladas por usuario de SICA (Dashboard de ventas → Personas y Eficiencia)
CREATE TABLE IF NOT EXISTS "SicaAgentDay" (
    "day" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "campaign" TEXT NOT NULL,
    "calls" INTEGER NOT NULL,
    "seconds" DOUBLE PRECISION NOT NULL,
    "longCalls" INTEGER NOT NULL,
    CONSTRAINT "SicaAgentDay_pkey" PRIMARY KEY ("day","userName","campaign")
);
CREATE INDEX IF NOT EXISTS "SicaAgentDay_day_idx" ON "SicaAgentDay"("day");

-- Días ya descargados de SICA
CREATE TABLE IF NOT EXISTS "SicaDay" (
    "day" TEXT NOT NULL,
    "calls" INTEGER NOT NULL,
    "final" BOOLEAN NOT NULL DEFAULT false,
    "syncedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SicaDay_pkey" PRIMARY KEY ("day")
);

-- Seguimiento BO: solo las llamadas de SICA a números de clientes con venta (no todas)
CREATE TABLE IF NOT EXISTS "SicaSaleCall" (
    "id" SERIAL NOT NULL,
    "day" TEXT NOT NULL,
    "at" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "campaign" TEXT NOT NULL,
    "trunk" TEXT NOT NULL,
    "callType" TEXT NOT NULL,
    "duration" DOUBLE PRECISION NOT NULL,
    "result" TEXT NOT NULL,
    CONSTRAINT "SicaSaleCall_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SicaSaleCall_day_idx" ON "SicaSaleCall"("day");
CREATE INDEX IF NOT EXISTS "SicaSaleCall_phone_idx" ON "SicaSaleCall"("phone");

-- ── Dashboard de ventas ──

-- Copia de las fichas del CRM (cada ficha = una venta); la llena el worker
CREATE TABLE IF NOT EXISTS "CrmSale" (
    "id" INTEGER NOT NULL,
    "saleAt" TIMESTAMP(3) NOT NULL,
    "day" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "campaign" TEXT NOT NULL,
    "campaignKey" TEXT NOT NULL,
    "agentId" INTEGER,
    "agent" TEXT NOT NULL,
    "agentKey" TEXT NOT NULL,
    "supervisor" TEXT NOT NULL,
    "supervisorKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "company" TEXT,
    "client" TEXT,
    "clientDoc" TEXT,
    "fideStatus" TEXT,
    "fideBo" TEXT,
    "fideAt" TEXT,
    "contraStatus" TEXT,
    "contraBo" TEXT,
    "contraAt" TEXT,
    "subStatus" TEXT,
    "cancelReason" TEXT,
    "cancelDay" TEXT,
    "successDay" TEXT,
    "audioUrl" TEXT,
    "crmUpdatedAt" TIMESTAMP(3) NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CrmSale_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CrmSale_day_idx" ON "CrmSale"("day");
CREATE INDEX IF NOT EXISTS "CrmSale_month_campaignKey_idx" ON "CrmSale"("month", "campaignKey");
CREATE INDEX IF NOT EXISTS "CrmSale_agentKey_idx" ON "CrmSale"("agentKey");
-- Números del cliente de cada ficha (para el Seguimiento BO); el worker la llena en la primera carga
ALTER TABLE "CrmSale" ADD COLUMN IF NOT EXISTS "phones" JSONB;

-- Objetivo mensual por asesor
CREATE TABLE IF NOT EXISTS "SalesTarget" (
    "month" TEXT NOT NULL,
    "campaignKey" TEXT NOT NULL,
    "agentKey" TEXT NOT NULL,
    "agent" TEXT NOT NULL,
    "supervisor" TEXT NOT NULL,
    "brutas" INTEGER NOT NULL,
    "instaladas" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SalesTarget_pkey" PRIMARY KEY ("month","campaignKey","agentKey")
);

-- Promedio de 3 meses fijado el día 1 de cada mes
CREATE TABLE IF NOT EXISTS "SalesAverage" (
    "month" TEXT NOT NULL,
    "campaignKey" TEXT NOT NULL,
    "agentKey" TEXT NOT NULL,
    "agent" TEXT NOT NULL,
    "supervisor" TEXT NOT NULL,
    "brutas" DOUBLE PRECISION NOT NULL,
    "instaladas" DOUBLE PRECISION NOT NULL,
    "canceladas" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalesAverage_pkey" PRIMARY KEY ("month","campaignKey","agentKey")
);

-- Objetivo del día por sede
CREATE TABLE IF NOT EXISTS "SalesDailyTarget" (
    "day" TEXT NOT NULL,
    "groupKey" TEXT NOT NULL,
    "agents" INTEGER NOT NULL,
    "target" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SalesDailyTarget_pkey" PRIMARY KEY ("day","groupKey")
);

-- Asesores ocultos en Objetivos y Personas
CREATE TABLE IF NOT EXISTS "SalesExcludedAgent" (
    "agentKey" TEXT NOT NULL,
    "agent" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalesExcludedAgent_pkey" PRIMARY KEY ("agentKey")
);

-- ── Chat del portal (rama feature/chat-portal, diciembre 2026) ──

-- Perfil de cada persona en el chat: estado, mensaje personal, lo que escucha y foto
CREATE TABLE IF NOT EXISTS "ChatProfile" (
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "mood" TEXT NOT NULL DEFAULT '',
    "nowPlaying" TEXT NOT NULL DEFAULT '',
    "avatarUrl" TEXT,
    "sounds" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ChatProfile_pkey" PRIMARY KEY ("userId")
);

-- Conversaciones de uno a uno (DIRECT) y grupales (GROUP)
CREATE TABLE IF NOT EXISTS "ChatConversation" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'DIRECT',
    "title" TEXT,
    "directKey" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatConversation_pkey" PRIMARY KEY ("id")
);

-- Quién está en cada conversación y hasta dónde leyó
CREATE TABLE IF NOT EXISTS "ChatMember" (
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'MEMBER',
    "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "muted" BOOLEAN NOT NULL DEFAULT false,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatMember_pkey" PRIMARY KEY ("conversationId","userId")
);

-- Mensajes. Los eliminados se conservan (deletedAt) para la auditoría del Administrador
CREATE TABLE IF NOT EXISTS "ChatMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'TEXT',
    "body" TEXT NOT NULL DEFAULT '',
    "fileKey" TEXT,
    "fileName" TEXT,
    "fileSize" INTEGER,
    "fileMime" TEXT,
    "meta" TEXT NOT NULL DEFAULT '{}',
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- Encuestas dentro del chat, con sus opciones y votos
CREATE TABLE IF NOT EXISTS "ChatPoll" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "multiple" BOOLEAN NOT NULL DEFAULT false,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "ChatPoll_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ChatPollOption" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "ChatPollOption_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ChatPollVote" (
    "pollId" TEXT NOT NULL,
    "optionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatPollVote_pkey" PRIMARY KEY ("optionId","userId")
);

-- Partidas de ajedrez entre dos personas de un chat
CREATE TABLE IF NOT EXISTS "ChessGame" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "whiteId" TEXT NOT NULL,
    "blackId" TEXT NOT NULL,
    "invitedById" TEXT NOT NULL,
    "fen" TEXT NOT NULL DEFAULT 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    "moves" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'INVITED',
    "winnerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ChessGame_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ChatConversation_directKey_key" ON "ChatConversation"("directKey");
CREATE INDEX IF NOT EXISTS "ChatConversation_lastMessageAt_idx" ON "ChatConversation"("lastMessageAt");
CREATE INDEX IF NOT EXISTS "ChatMember_userId_idx" ON "ChatMember"("userId");
CREATE INDEX IF NOT EXISTS "ChatMessage_conversationId_createdAt_idx" ON "ChatMessage"("conversationId", "createdAt");
CREATE INDEX IF NOT EXISTS "ChatMessage_senderId_idx" ON "ChatMessage"("senderId");
CREATE UNIQUE INDEX IF NOT EXISTS "ChatPoll_messageId_key" ON "ChatPoll"("messageId");
CREATE INDEX IF NOT EXISTS "ChatPollVote_pollId_userId_idx" ON "ChatPollVote"("pollId", "userId");
CREATE INDEX IF NOT EXISTS "ChessGame_conversationId_idx" ON "ChessGame"("conversationId");

-- ── Espacio de trabajo: datos del perfil de cada persona ──
-- Fecha de ingreso y cumpleaños (los define Administración; del cumpleaños solo se muestra día y mes),
-- descripción y habilidades (las escribe cada persona en su perfil)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "hireDate" DATE;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "birthDate" DATE;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "bio" TEXT NOT NULL DEFAULT '';
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "skills" TEXT NOT NULL DEFAULT '[]';

-- ── Chat: canales, respuestas y reacciones ──
-- Canal = grupo abierto que cualquiera encuentra y al que se une sin que lo agreguen
ALTER TABLE "ChatConversation" ADD COLUMN IF NOT EXISTS "isPublic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ChatConversation" ADD COLUMN IF NOT EXISTS "description" TEXT NOT NULL DEFAULT '';
-- Respuesta a otro mensaje de la misma conversación
ALTER TABLE "ChatMessage" ADD COLUMN IF NOT EXISTS "replyToId" TEXT;
-- Reacciones con emoji (una por persona y emoji)
CREATE TABLE IF NOT EXISTS "ChatReaction" (
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatReaction_pkey" PRIMARY KEY ("messageId","userId","emoji")
);
CREATE INDEX IF NOT EXISTS "ChatReaction_userId_idx" ON "ChatReaction"("userId");

-- Relaciones (solo si no existen, para poder ejecutar el script más de una vez)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatProfile_userId_fkey') THEN
    ALTER TABLE "ChatProfile" ADD CONSTRAINT "ChatProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatConversation_createdById_fkey') THEN
    ALTER TABLE "ChatConversation" ADD CONSTRAINT "ChatConversation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatMember_conversationId_fkey') THEN
    ALTER TABLE "ChatMember" ADD CONSTRAINT "ChatMember_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatMember_userId_fkey') THEN
    ALTER TABLE "ChatMember" ADD CONSTRAINT "ChatMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatMessage_conversationId_fkey') THEN
    ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatMessage_senderId_fkey') THEN
    ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatPoll_messageId_fkey') THEN
    ALTER TABLE "ChatPoll" ADD CONSTRAINT "ChatPoll_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatPollOption_pollId_fkey') THEN
    ALTER TABLE "ChatPollOption" ADD CONSTRAINT "ChatPollOption_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "ChatPoll"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatPollVote_pollId_fkey') THEN
    ALTER TABLE "ChatPollVote" ADD CONSTRAINT "ChatPollVote_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "ChatPoll"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatPollVote_optionId_fkey') THEN
    ALTER TABLE "ChatPollVote" ADD CONSTRAINT "ChatPollVote_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "ChatPollOption"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatPollVote_userId_fkey') THEN
    ALTER TABLE "ChatPollVote" ADD CONSTRAINT "ChatPollVote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChessGame_conversationId_fkey') THEN
    ALTER TABLE "ChessGame" ADD CONSTRAINT "ChessGame_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChessGame_whiteId_fkey') THEN
    ALTER TABLE "ChessGame" ADD CONSTRAINT "ChessGame_whiteId_fkey" FOREIGN KEY ("whiteId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatMessage_replyToId_fkey') THEN
    ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "ChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatReaction_messageId_fkey') THEN
    ALTER TABLE "ChatReaction" ADD CONSTRAINT "ChatReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatReaction_userId_fkey') THEN
    ALTER TABLE "ChatReaction" ADD CONSTRAINT "ChatReaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChessGame_blackId_fkey') THEN
    ALTER TABLE "ChessGame" ADD CONSTRAINT "ChessGame_blackId_fkey" FOREIGN KEY ("blackId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ── Tareas (tablero Kanban) y Calendario ──
CREATE TABLE IF NOT EXISTS "TaskBoard" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskBoard_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "TaskBoardMember" (
    "boardId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskBoardMember_pkey" PRIMARY KEY ("boardId","userId")
);

CREATE TABLE IF NOT EXISTS "Task" (
    "id" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "position" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "dueDate" DATE,
    "labels" TEXT NOT NULL DEFAULT '[]',
    "checklist" TEXT NOT NULL DEFAULT '[]',
    "completedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "TaskAssignee" (
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "TaskAssignee_pkey" PRIMARY KEY ("taskId","userId")
);

CREATE TABLE IF NOT EXISTS "TaskComment" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskComment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CalendarEvent" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "location" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'MEETING',
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "conversationId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CalendarAttendee" (
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "response" TEXT NOT NULL DEFAULT 'PENDING',

    CONSTRAINT "CalendarAttendee_pkey" PRIMARY KEY ("eventId","userId")
);

CREATE INDEX IF NOT EXISTS "TaskBoardMember_userId_idx" ON "TaskBoardMember"("userId");

CREATE INDEX IF NOT EXISTS "Task_boardId_status_position_idx" ON "Task"("boardId", "status", "position");

CREATE INDEX IF NOT EXISTS "Task_completedAt_idx" ON "Task"("completedAt");

CREATE INDEX IF NOT EXISTS "TaskAssignee_userId_idx" ON "TaskAssignee"("userId");

CREATE INDEX IF NOT EXISTS "TaskComment_taskId_createdAt_idx" ON "TaskComment"("taskId", "createdAt");

CREATE INDEX IF NOT EXISTS "CalendarEvent_startsAt_idx" ON "CalendarEvent"("startsAt");

CREATE INDEX IF NOT EXISTS "CalendarAttendee_userId_idx" ON "CalendarAttendee"("userId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskBoard_createdById_fkey') THEN
    ALTER TABLE "TaskBoard" ADD CONSTRAINT "TaskBoard_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskBoardMember_boardId_fkey') THEN
    ALTER TABLE "TaskBoardMember" ADD CONSTRAINT "TaskBoardMember_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "TaskBoard"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskBoardMember_userId_fkey') THEN
    ALTER TABLE "TaskBoardMember" ADD CONSTRAINT "TaskBoardMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Task_boardId_fkey') THEN
    ALTER TABLE "Task" ADD CONSTRAINT "Task_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "TaskBoard"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Task_createdById_fkey') THEN
    ALTER TABLE "Task" ADD CONSTRAINT "Task_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskAssignee_taskId_fkey') THEN
    ALTER TABLE "TaskAssignee" ADD CONSTRAINT "TaskAssignee_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskAssignee_userId_fkey') THEN
    ALTER TABLE "TaskAssignee" ADD CONSTRAINT "TaskAssignee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskComment_taskId_fkey') THEN
    ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskComment_userId_fkey') THEN
    ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CalendarEvent_conversationId_fkey') THEN
    ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ChatConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CalendarEvent_createdById_fkey') THEN
    ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CalendarAttendee_eventId_fkey') THEN
    ALTER TABLE "CalendarAttendee" ADD CONSTRAINT "CalendarAttendee_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "CalendarEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CalendarAttendee_userId_fkey') THEN
    ALTER TABLE "CalendarAttendee" ADD CONSTRAINT "CalendarAttendee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ── Dueño de las tablas nuevas ──
-- Las tablas quedan a nombre del mismo usuario dueño de "User" (el que usa el portal),
-- aunque este script se ejecute desde pgAdmin con otro usuario.
DO $$
DECLARE
  dueno text;
  t text;
BEGIN
  SELECT tableowner INTO dueno FROM pg_tables WHERE schemaname = 'public' AND tablename = 'User';
  FOREACH t IN ARRAY ARRAY['SicaUsage','SicaAgentDay','SicaDay','SicaSaleCall','CrmSale','SalesTarget','SalesAverage','SalesDailyTarget','SalesExcludedAgent',
                           'ChatProfile','ChatConversation','ChatMember','ChatMessage','ChatPoll','ChatPollOption','ChatPollVote','ChessGame','ChatReaction',
                           'TaskBoard','TaskBoardMember','Task','TaskAssignee','TaskComment','CalendarEvent','CalendarAttendee'] LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO %I', t, dueno);
  END LOOP;
  RAISE NOTICE 'Tablas nuevas asignadas a %', dueno;
END $$;

COMMIT;

-- Comprobación (opcional): debe listar las 25 tablas con el mismo dueño que "User".
-- SELECT tablename, tableowner FROM pg_tables
-- WHERE schemaname = 'public' AND tablename IN ('User','SicaUsage','SicaAgentDay','SicaDay','SicaSaleCall','CrmSale','SalesTarget','SalesAverage','SalesDailyTarget','SalesExcludedAgent',
--   'ChatProfile','ChatConversation','ChatMember','ChatMessage','ChatPoll','ChatPollOption','ChatPollVote','ChessGame','ChatReaction',
--   'TaskBoard','TaskBoardMember','Task','TaskAssignee','TaskComment','CalendarEvent','CalendarAttendee')
-- ORDER BY tablename;
