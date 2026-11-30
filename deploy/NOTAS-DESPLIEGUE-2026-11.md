# Despliegue · rama `feature/dashboard-ventas-y-reporte-consumo` (noviembre 2026)

Notas para subir esta rama al VPS. El despliegue es el de siempre (`deploy/update.sh`); lo importante está en **qué revisar antes y qué configurar después** desde el portal.

## Qué trae

| Cambio | Dónde se ve |
|---|---|
| **Dashboard de ventas** dentro del portal (antes era un enlace al Apps Script). El worker copia las fichas del CRM a la tabla `CrmSale` cada 5 min. Vistas: Hoy, Mes, Calidad de venta, Personas, Eficiencia, Objetivos y Fichas con el audio del contrato | Ventas → Dashboard de ventas |
| **Reporte de consumo** (costo telefónico de SICA por campaña y operador). El worker descarga la API de grabaciones de SICA cada 15 min y guarda **solo el resumen diario** (no cada llamada): ~60 filas por día en lugar de ~30 000 | Gestión → Reportes administrativos → Reporte de consumo (solo Administrador) |
| **Seguimiento BO** (migrado del "Panel BO" de Apps Script): por cada venta, llamada de venta, grabación del contrato y las 2 fides y 2 contras diarias de Backoffice hasta el cierre. Vistas Flujo por venta, Corte de ventas, Efectividad por troncal y Reglas y BO (lista de BO y parámetros editables). El worker guarda aparte solo las llamadas de SICA a números de clientes con venta (tabla `SicaSaleCall`, ~700 por día) | Gestión → Reportes administrativos → Seguimiento BO (solo Administrador) |
| **AI DreamTeam**: chat de análisis de datos con la IA que elija el Administrador (Gemini, ChatGPT, Claude, DeepSeek, Grok, Mistral, Kimi, OpenRouter u otra API compatible con OpenAI), con selector de modelo, gráficos interactivos y consumo por proveedor. Cada IA tiene un permiso para recibir datos de clientes, apagado por defecto: sin él, el servidor quita nombres, documentos, teléfonos y audios (`server/src/ai/privacy.ts`). Consulta con funciones los mismos cálculos del portal (Dashboard de ventas, fichas del CRM, llamadas de SICA, Reporte de consumo y Seguimiento BO) y responde con tablas y acciones. Las API keys se cargan cifradas en Administración → Inteligencia artificial | Gestión → AI DreamTeam (solo Administrador) |
| **CRM Corporativo** abre `https://crm.dreamteam.com.pe/sales/dashboard` | Ventas → CRM Corporativo |
| Plantilla **Consumo telefónico (SICA)** en el Centro de Reportes (solo correo, solo Administrador) | Centro de Reportes → Nuevo reporte |
| **Cuenta de correo por SMTP del dominio** (además de Gmail) | Gestión → Administrador |
| **Se elimina WhatsApp / Evolution API** por completo | — |
| **Marca empresa**: logo, paleta y fuente para todos los correos | Administración → Configuración → Marca empresa |
| **Monitor**: correo de alerta si SICA o el CRM pasan más de 30 min sin actualizarse | Gestión → Administrador → Monitor y avisos |
| **Módulo Administrador**: todas las API keys y conexiones en una sola pantalla (antes repartidas entre Centro de Reportes → Conexiones y Reporte de consumo → Conexión SICA) | Gestión → Administrador |
| **Corrección**: los reportes del CRM paginan la API (Telefonía supera las 5000 fichas y se perdían ventas) | Centro de Reportes |
| **Portal reorganizado** por secciones: Ventas, Equipo, Comunidad, Herramientas y Gestión. Administración renombrada (Uso del portal, Roles y accesos, Publicar comunicados) | Menú lateral |

## Lo que pasa solo al arrancar el API (una sola vez)

- **Tablas nuevas** (`prisma db push` del `update.sh`): `CrmSale`, `SalesTarget`, `SalesAverage`, `SalesDailyTarget`, `SalesExcludedAgent`, `SicaUsage`, `SicaAgentDay`, `SicaDay`, `SicaSaleCall`. No borran ni modifican datos existentes; en tablas existentes solo cambia el valor por defecto de `Recipient.kind` (`EMAIL`) y se agrega la columna vacía `CrmSale.phones`.
- **Carga inicial del Seguimiento BO** (worker): primero una carga completa del CRM para tomar los números de cada cliente; recién entonces SICA vuelve a bajar su histórico por tandas (unos 15 min) guardando las llamadas a esos números. Mientras tanto el log dice "SICA: esperando los números de clientes del CRM".
- Se crea el módulo **AI DreamTeam** (Gestión, solo Administrador). Funciona cuando se agrega al menos una IA en Administración → Inteligencia artificial (sin clave muestra cómo conectarla). No necesita tablas nuevas: la conversación se guarda en el navegador.
- **Enlace del CRM Corporativo**: pasa a `https://crm.dreamteam.com.pe/sales/dashboard` una sola vez (ajuste `modules.crmUrl`); si luego se cambia a mano desde Módulos, no se pisa.
- **Reorganización de módulos** (`applyModuleLayout`): cambia sección, orden, descripción y etiqueta de los 11 módulos, y convierte **Dashboard de ventas** en pantalla interna. Se marca en el ajuste `modules.layout` y no se repite: si después alguien reordena a mano, no se pisa.
- Se crea el módulo **Reportes administrativos** (visible solo para el Administrador).
- Se crea el módulo **Administrador** (sección Gestión): reúne las API keys y conexiones (CRM, correo, SICA) y el monitor. Por defecto solo lo ve el Administrador; se puede habilitar a otros roles desde Administración → Módulos.
- **Limpieza de WhatsApp**: se eliminan los destinatarios que no son correo (y sus vínculos a reportes). El log del API dice cuáles.

## Antes de desplegar

1. **Backup de la base** (como siempre): `bash /var/www/portal/deploy/backup.sh`.
2. **`server/.env` del VPS**:
   - Asegurar que **no** estén `CRM_DEMO=1`, `SMTP_HOST=mock` ni `EVOLUTION_API_URL=…` (simulaban datos y envíos).
   - Las variables `EVOLUTION_*` ya no se usan; se pueden borrar.
   - Opcionales (lo normal es cargarlos desde el portal, cifrados): `CRM_API_KEY`, `SICA_TOKEN`, `SICA_URL`. Ver `deploy/env.production.example`.
3. **Memoria**: el worker ahora también sincroniza el CRM (≈30 MB por carga completa cada 6 h) y SICA. Con 2 GB de RAM sobra; revisar `free -h` si el VPS es más chico.

## Desplegar

> Alternativa para la base: `deploy/cambios.sql` tiene las mismas tablas nuevas en SQL para ejecutarlo desde pgAdmin (se puede correr más de una vez, va en una transacción y asigna las tablas al mismo dueño que las existentes). Si se usa, `update.sh` igual funciona: `prisma db push` verá que no falta nada.

```bash
cd /var/www/portal && git fetch && git checkout feature/dashboard-ventas-y-reporte-consumo && git pull
bash /var/www/portal/deploy/update.sh
```

(Si se sube por WinSCP en vez de git, subir todo menos `server/.env`, `server/storage` y `node_modules`, y luego correr `update.sh`.)

Comprobar en el log:

```bash
journalctl -u portal-api -n 30      # debe decir "Portal reorganizado (2026-11-ventas)…"
journalctl -u portal-worker -n 30   # al cargar el CRM: "Ventas CRM: … fichas sincronizadas"
```

## Después de desplegar (en el portal, como Administrador)

En este orden:

1. **Gestión → Administrador** (todas las API keys en un solo lugar)
   - *Cuenta de correo*: tipo **Correo del dominio (SMTP)**, `sistemas@dreamteam.com.pe`, servidor `witcher.mxrouting.net`, puerto `465`, contraseña del buzón. Pulsar **Probar**.
   - *API de ventas del CRM*: URL `http://31.97.165.147/api/export/sales`, empresa `1`, API key. Pulsar **Probar** (debe responder con miles de ventas).
2. **Gestión → Administrador → API de SICA** (y luego **Reportes administrativos → Reporte de consumo → Tarifas**)
   - Token de SICA y **Descargar llamadas desde** (p. ej. `2026-10-01`). El histórico baja por tandas en segundo plano (≈8 días cada 30 s).
   - **Tarifas**: revisar las de cada operador (soles por minuto). `dreamTeamAgent3` es de Perú (`0.02584`).
   - **Monitor y avisos**: poner a quién avisar (p. ej. `sistemas@dreamteam.com.pe`).
3. **Configuración → Marca empresa**: subir el logo (PNG) y revisar la vista previa.
4. **Dashboard de ventas**: pulsar **Actualizar** la primera vez (la carga completa tarda ≈40 s). Luego cargar los **Objetivos** del mes.
5. **Centro de Reportes → Reportes**: revisar los destinatarios de cada reporte **antes de activarlo** (ahora el correo es real) y usar **Enviar prueba**.
6. **Administración → Inteligencia artificial**: **Agregar IA** con su API key, **Probar y elegir modelos** y decidir si puede recibir datos de clientes. Arriba se ve el saldo total y cada tarjeta tiene su barra de saldo: el de DeepSeek se consulta en su cuenta; en las demás se escribe con **Poner saldo** o **Actualizar saldo** (en Gemini aparecen US$ 10 de ejemplo hasta poner el real). Usar claves nuevas: las de desarrollo se compartieron por chat. Luego elegir el modelo en **Gestión → AI DreamTeam** y hacer una pregunta. Claude usa una dependencia nueva (`@anthropic-ai/sdk`), que instala `update.sh`. Una pregunta larga puede pasar de los 120 s de `proxy_read_timeout` de nginx: si el chat se corta, subir ese valor.
7. **Reportes administrativos → Seguimiento BO → Reglas y BO**: revisar la lista de BO oficiales (viene del Apps Script).

## Observaciones de negocio pendientes

- **Estructura de sedes** del objetivo diario (`SITES` en `server/src/sales/rules.ts`): viene del Apps Script y está desactualizada. Telefonía Izaguirre hoy la lleva Adriana Moreno y Renovación Covida, Pier Saavedra. Falta confirmar la estructura nueva.
- **Homologación de supervisores** (`SUPERVISOR_HOMOLOGATION` en el mismo archivo): Mildred Granadino cuenta como Melissa Moran, como en el Apps Script.
- **Permisos**: el Dashboard de ventas lo ven Supervisor y RRHH (matriz de roles). Se sugirió darle acceso a Backoffice (la vista Calidad mide su seguimiento).
- **Fotos del ranking**: por ahora iniciales (no se migró la carpeta de Drive).

## Seguridad

- La **API key del CRM** y la **contraseña de `sistemas@dreamteam.com.pe`** se compartieron por chat durante el desarrollo: conviene **cambiarlas** y cargarlas de nuevo en Gestión → Administrador. Ninguna clave está en el código ni en el repositorio.
- El backup de la base que se usó en desarrollo **no** se sube (`*.backup` está en `.gitignore`).

## Si algo falla

| Síntoma | Qué revisar |
|---|---|
| Dashboard de ventas o Reporte de consumo "congelados" | `systemctl status portal-worker` · Gestión → Administrador → Monitor y avisos |
| "SICA rechazó el token" | Cargar el token nuevo en Gestión → Administrador |
| Vista previa de un reporte falla con "No se pudo abrir Chromium" | `PLAYWRIGHT_BROWSERS_PATH=/var/www/portal/.playwright npx playwright install --with-deps chromium` |
| Correo de prueba: "rechazó el usuario o la contraseña" | Contraseña del buzón en Gestión → Administrador |
| `prisma db push` se detiene avisando pérdida de datos | No forzar: avisar antes (no debería pasar con esta rama) |
