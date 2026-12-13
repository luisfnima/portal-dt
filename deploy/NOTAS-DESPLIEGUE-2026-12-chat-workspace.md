# Despliegue · rama `cambios-jair-sabado` (diciembre 2026)

Chat interno y espacio de trabajo tipo Workplace. Se despliega con el `update.sh` de siempre, más **un cambio manual en Nginx**.

> Esta rama sale de `feature/dashboard-ventas-y-reporte-consumo`: si el VPS todavía no tiene esa rama, sigue también `NOTAS-DESPLIEGUE-2026-11.md` (pasos de "Antes" y "Después").

## Qué trae

| Cambio | Dónde se ve |
|---|---|
| **Chat** en una bolita en todas las pantallas y como sección propia: chats de uno a uno, grupos y **canales abiertos**, respuestas a mensajes, reacciones, fotos, notas de voz, archivos de hasta 25 MB, encuestas, zumbido a pantalla completa, ajedrez | Bolita abajo a la derecha · Mi empresa → Chat |
| **Llamadas**: voz y video de uno a uno, y **llamada grupal de hasta 6 personas** en grupos y canales | Botones de teléfono y cámara en cada chat |
| **Auditoría del chat**: el Administrador ve todas las conversaciones, incluidos los mensajes eliminados; cada revisión queda en la Auditoría general | Administración → Auditoría del chat |
| **Personas**: todo el personal con cargo, área, sede y estado en línea; perfil de cada persona con línea de reporte, equipo, reconocimientos y actividad | Mi empresa → Personas |
| **Organigrama** armado con el supervisor de cada usuario | Mi empresa → Organigrama |
| **Inicio nuevo**: novedades de DreamZone, conectados ahora, cumpleaños y aniversarios, chats recientes y mi equipo | Mi empresa → Inicio |
| **Barra lateral para todos los roles**, con la sección Mi empresa arriba | Menú lateral |
| Usuarios: campos **Fecha de ingreso** y **Cumpleaños** | Administración → Usuarios |

### Rediseño tipo Workplace (11/12/2026)

| Cambio | Dónde se ve |
|---|---|
| **Nueva estructura**: barra lateral de íconos (Inicio, Chat, Personas, Tareas, Calendario, Organigrama) y panel **Aplicaciones** con todos los módulos y la administración. **Modo oscuro por defecto** (el claro sigue en el botón sol/luna) | Todo el portal |
| **Inicio tipo dashboard**: cifras del día (conectados, mis tareas, mensajes sin leer, agenda de hoy), actividad de la semana, acciones rápidas, próximas reuniones, mis tareas, novedades, celebraciones y equipo | Inicio |
| **Tareas**: tableros Kanban por campaña o área (abiertos o privados), columnas Pendientes → Completadas, arrastrar y soltar, prioridad, fecha límite, responsables, etiquetas, lista de pasos y comentarios; avisos en la campanita y cambios en tiempo real | Tareas |
| **Calendario**: reuniones, capacitaciones, eventos y recordatorios con invitados, confirmación de asistencia y enlace a la sala de llamada de un grupo o canal | Calendario |
| **Personas** en tabla de directorio (filtros por área, Mensaje y Llamar en cada fila) y **perfil con portada roja** | Personas |
| **Llamada grupal**: compartir pantalla, se resalta a quien habla y, dentro del Chat, la llamada se muestra en el panel derecho | Chat |

Base de datos: **7 tablas nuevas** (`TaskBoard`, `TaskBoardMember`, `Task`, `TaskAssignee`, `TaskComment`, `CalendarEvent`, `CalendarAttendee`). `update.sh` las crea solo; desde pgAdmin, `deploy/cambios.sql` ya las incluye. No toca datos existentes ni Nginx.

### Actualización del 11/12/2026

| Cambio | Dónde se ve |
|---|---|
| El **zumbido** ya no se cierra solo: queda a pantalla completa hasta que la persona toque **Responder**, **Cerrar** o pulse Esc | Al recibir un zumbido |
| **Modo oscuro** del chat: barras de desplazamiento y controles oscuros, sin scroll horizontal, cuadro de texto sin flechas | Ventana del chat con el tema oscuro |
| **Reproductor propio para notas de voz** (reproducir/pausar, barra de avance, duración) en lugar del reproductor blanco del navegador | Notas de voz del chat |

Solo cambia la web: **no toca la base de datos ni Nginx**. Si el VPS ya tiene esta rama desplegada, basta con:

```bash
cd /var/www/portal && git pull
bash /var/www/portal/deploy/update.sh
```

## Base de datos

`update.sh` lo aplica solo (`prisma db push`): **16 tablas nuevas** (las 7 de Tareas y Calendario, más `ChatProfile`, `ChatConversation`, `ChatMember`, `ChatMessage`, `ChatPoll`, `ChatPollOption`, `ChatPollVote`, `ChessGame`, `ChatReaction`) y **4 columnas nuevas vacías** en `User` (`hireDate`, `birthDate`, `bio`, `skills`). No borra ni modifica datos existentes.

Alternativa desde pgAdmin: `deploy/cambios.sql` (se puede ejecutar más de una vez y va en una transacción).

## Antes de desplegar

1. **Backup de la base**: `bash /var/www/portal/deploy/backup.sh`.
2. **Disco**: los archivos del chat se guardan en `server/storage/chat-files` y entran en el backup diario (14 días). Revisar el espacio con `df -h`.
3. **Aviso al personal** (RRHH): el chat es interno y Administración puede revisar las conversaciones. El panel del chat ya lo dice, pero conviene comunicarlo por escrito antes de abrirlo.

## Desplegar

```bash
bash /var/www/portal/deploy/backup.sh
cd /var/www/portal && git fetch && git checkout cambios-jair-sabado && git pull
bash /var/www/portal/deploy/update.sh
```

Por WinSCP: subir todo menos `server/.env`, `server/storage` y `node_modules`, y luego correr `update.sh`.

## Nginx (obligatorio, a mano)

Sin esto el chat no recibe nada en tiempo real y no se pueden enviar archivos de más de 6 MB.

**No reemplazar** el archivo del servidor por `deploy/nginx-portal.conf`: certbot le agregó el HTTPS y se perdería. Copiar solo estos dos bloques dentro del bloque `server { … }` que escucha en el **443**, justo después del `location ^~ /api/ { … }`:

```nginx
    # Chat en tiempo real (WebSocket)
    location = /api/chat/ws {
        proxy_pass http://127.0.0.1:4100;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }

    # Chat: fotos, notas de voz y archivos de hasta 25 MB
    location ^~ /api/chat/ {
        client_max_body_size 26M;
        proxy_pass http://127.0.0.1:4100;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
```

```bash
nano /etc/nginx/sites-available/portal.dreamteam.com.pe     # pegar los dos bloques
nginx -t && systemctl reload nginx
```

## Comprobar

1. Entrar al portal con dos usuarios (uno en ventana de incógnito) y escribirse: el mensaje debe llegar al instante. Si el panel del chat dice **"Reconectando…"** todo el tiempo, faltan los bloques de Nginx.
2. Enviar una foto y un zumbido.
3. Hacer una llamada de voz entre dos equipos de la oficina.
4. En el navegador, F12 → Consola, no deben aparecer errores de WebSocket.

## Llamadas desde fuera de la oficina (opcional)

Dentro de la misma red, las llamadas funcionan tal cual. Desde casa o datos móviles muchas no conectan sin un servidor TURN (por ejemplo `coturn` en el mismo VPS). El portal genera credenciales temporales por persona a partir de un secreto compartido con coturn.

1. Instalar y configurar coturn (`apt install coturn`, y en `/etc/default/coturn` poner `TURNSERVER_ENABLED=1`). En `/etc/turnserver.conf`:

```
listening-port=3478
realm=portal.dreamteam.com.pe
use-auth-secret
static-auth-secret=<SECRETO_LARGO_ALEATORIO>   # openssl rand -hex 32
fingerprint
no-multicast-peers
no-cli
# Evita que el relay llegue a la red interna del servidor
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
min-port=49160
max-port=49200
external-ip=<IP_PUBLICA_DEL_VPS>
# Opcional, para turns: (TLS). Si nginx ya usa el 443, usar otro puerto (5349) o un subdominio con IP propia.
# tls-listening-port=5349
# cert=/etc/letsencrypt/live/…/fullchain.pem
# pkey=/etc/letsencrypt/live/…/privkey.pem
```

2. Abrir en el firewall: `3478` UDP y TCP, `49160-49200` UDP (y `5349` TCP si usas TLS).
3. Agregar a `server/.env` y reiniciar con `systemctl restart portal-api`:

```
CHAT_TURN_URLS="turn:portal.dreamteam.com.pe:3478,turn:portal.dreamteam.com.pe:3478?transport=tcp"
CHAT_TURN_SECRET="<el mismo SECRETO_LARGO_ALEATORIO>"
```

   (`CHAT_TURN_USERNAME` y `CHAT_TURN_CREDENTIAL` siguen funcionando como alternativa de usuario fijo, pero no se recomiendan.)

### Cómo saber si hace falta TURN y cuánto se usa

Cada navegador reporta al servidor cómo quedó conectado. Se ve en el log:

```
journalctl -u portal-api | grep rtc-stats
```

Cada línea trae `state=connected|failed` y `path=host|srflx|relay`: `host` y `srflx` son conexiones directas; `relay` es por TURN; `failed` es una llamada que no logró conectar. Si hay muchos `failed` y `turn=none`, falta TURN. Si ya hay TURN, los `relay` indican cuánto ancho de banda del VPS se consume.

La llamada grupal es de hasta 6 personas: cada navegador envía su video a cada participante, así que con 6 personas en video pide buena conexión.

## Después de desplegar (como Administrador)

1. **Administración → Usuarios**: completar en cada persona **Cargo**, **Área**, **Sede**, **Supervisor**, **Fecha de ingreso** y **Cumpleaños**. El organigrama y "Mi equipo" salen del supervisor; los asesores sin supervisor aparecen aparte en el Organigrama.
2. **Administración → Módulos**: el módulo **Directorio** quedó repetido con **Personas**; conviene ocultarlo.
3. **Chat → Canales**: crear los canales base, por ejemplo `general`, uno por campaña y uno por sede.
4. Pedir a cada persona que suba su **foto** desde su perfil (Personas → su tarjeta → Editar mi perfil) o desde la bolita: es la misma en todo el portal.
