-- ════════════════════════════════════════════════════════════════════════════
-- Portal DreamTeam · cambios de base de datos de la rama
-- feature/dashboard-ventas-y-reporte-consumo (noviembre 2026)
--
-- Cómo usarlo (pgAdmin): abrir la base del portal → Query Tool → pegar todo → Ejecutar (F5).
--  · Hacer un backup antes.
--  · Se puede ejecutar más de una vez: si una tabla ya existe (p. ej. porque update.sh
--    ya corrió "prisma db push"), se salta sin error.
--  · Va en una transacción: si algo falla, no se aplica nada.
--  · Solo crea tablas nuevas, agrega una columna vacía y cambia un valor por defecto:
--    NO borra ni modifica datos.
--  · Si ya ejecutaste una versión anterior de este archivo, ejecútalo de nuevo: solo agrega
--    lo que falta (Seguimiento BO: tabla "SicaSaleCall" y columna "CrmSale"."phones").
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

-- ── Dueño de las tablas nuevas ──
-- Las tablas quedan a nombre del mismo usuario dueño de "User" (el que usa el portal),
-- aunque este script se ejecute desde pgAdmin con otro usuario.
DO $$
DECLARE
  dueno text;
  t text;
BEGIN
  SELECT tableowner INTO dueno FROM pg_tables WHERE schemaname = 'public' AND tablename = 'User';
  FOREACH t IN ARRAY ARRAY['SicaUsage','SicaAgentDay','SicaDay','SicaSaleCall','CrmSale','SalesTarget','SalesAverage','SalesDailyTarget','SalesExcludedAgent'] LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO %I', t, dueno);
  END LOOP;
  RAISE NOTICE 'Tablas nuevas asignadas a %', dueno;
END $$;

COMMIT;

-- Comprobación (opcional): debe listar las 9 tablas con el mismo dueño que "User".
-- SELECT tablename, tableowner FROM pg_tables
-- WHERE schemaname = 'public' AND tablename IN ('User','SicaUsage','SicaAgentDay','SicaDay','SicaSaleCall','CrmSale','SalesTarget','SalesAverage','SalesDailyTarget','SalesExcludedAgent')
-- ORDER BY tablename;
