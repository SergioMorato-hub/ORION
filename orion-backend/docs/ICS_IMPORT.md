# Importación ICS

## API de análisis y confirmación

`POST /api/calendar/calendars/:calendarId/import/preview` analiza un archivo
ICS y devuelve la conciliación sin escribir eventos. `POST
/api/calendar/calendars/:calendarId/import` vuelve a analizar el archivo
recibido y aplica el resultado en una transacción; no acepta resultados ni
hashes calculados por el cliente. Ambos endpoints autentican al usuario y
comprueban la propiedad del calendario en el servidor.

La cabecera `Idempotency-Key` de confirmación debe ser un UUID. Se conserva el
resultado junto al snapshot; repetir la misma clave y archivo devuelve ese
resultado, y repetir la clave con bytes distintos responde conflicto. El
nombre original saneado del `.ics`, por usuario y calendario, identifica la
fuente persistente.

Cada endpoint limita a 6 solicitudes por usuario cada 15 minutos y a 8 MiB por
archivo (el límite multipart global permanece en 10 MiB). Esto deja margen
para el límite común de subida y previene cargas repetidas que consuman CPU al
expandir recurrencias. El dominio también valida un máximo de 5.000 `VEVENT`,
10.000 ocurrencias materializadas, 10.000 fechas examinadas por serie y un
rango de 456 días de calendario; los límites se aplican antes de escribir.

`ical.js` se importa como ESM desde el backend `NodeNext`. Cada archivo tiene
un máximo de 10 MiB y 5.000 componentes `VEVENT`; la expansión permite como
máximo 10.000 ocurrencias y examina como máximo 10.000 fechas por serie. El
rango no puede superar 456 días de calendario (se tolera el máximo cambio DST
del intervalo UTC). Al superar un límite se devuelve un error,
nunca un resultado parcial presentado como correcto.

## Identidad e idempotencia

- Los eventos importados se identifican con
  `(userId, importSourceId, externalUid, recurrenceKey)`, con una restricción
  única en la base de datos.
- Un evento único usa `recurrenceKey = ''`.
- Cada ocurrencia de `RRULE` usa como clave la fecha/hora original de esa
  ocurrencia normalizada a UTC. Una instancia con `RECURRENCE-ID` usa ese mismo
  instante original, aunque su nuevo `DTSTART` la haya movido. Por tanto, la
  instancia modificada reemplaza a la generada y no crea una segunda fila.
- `RDATE` añade ocurrencias y `EXDATE` las excluye. Una cancelación no se
  expande como evento activo; se clasifica como ausencia para su revisión,
  nunca se borra automáticamente en esta fase.
- `COUNT` cuenta las ocurrencias de la serie y `UNTIL` es inclusivo conforme a
  RFC 5545.
- Si falta `UID`, se genera una identidad sintética estable a partir del
  contenido normalizado. Elementos idénticos sin UID se deduplican y se
  notifican como advertencia. La detección heurística frente a eventos
  existentes solo sugiere duplicados; no modifica ni elimina esos eventos.
- SHA-256 cubre identidad y contenido temporal/textual normalizado, no
  `SEQUENCE` ni `LAST-MODIFIED`. Una versión entrante con secuencia o fecha de
  modificación anterior se clasifica como obsoleta.

## Zona horaria e intervalos

Las fechas con `TZID` se convierten usando esa zona IANA (o el `VTIMEZONE`
incluido si no es una zona IANA reconocida). Las fechas flotantes y los valores
`DATE` se interpretan en la zona horaria del usuario. Los instantes con `Z` son
UTC. Se conservan las horas locales de las series al atravesar cambios DST.

`DTEND` es exclusivo conforme a RFC 5545; por ello, un evento de día completo
con `DTEND;VALUE=DATE:20261104` termina al inicio local del 4 de noviembre.
`DURATION` se usa cuando no hay `DTEND`. Los elementos con `DTSTART` y `DTEND`
idénticos se omiten con una advertencia; Moodle usa esta forma para marcadores
de fecha límite que no ocupan tiempo. Un fin anterior al inicio se rechaza para
esa entrada, con su error visible. El parser no inventa fin para un evento de
hora sin `DTEND` ni `DURATION`.

## Ventana y reimportación

La ventana predeterminada es móvil y se calcula con fechas de calendario en la
zona del usuario: desde el inicio local del día de hace 90 días hasta el inicio
local del día posterior a los 365 días futuros (ambos extremos de fecha
incluidos). Las series sin `COUNT` ni `UNTIL` solo se materializan dentro de
esa ventana.

Al reimportar se concilian ocurrencias dentro de la ventana vigente. La
ventana avanza con el tiempo: se pueden añadir ocurrencias futuras nuevas;
las filas ya materializadas fuera de ella se conservan. Una ocurrencia previa
que ya no venga en el archivo (incluidas las canceladas) se marca como ausente
para informarse al usuario; no se elimina por silencio. Confirmar una
cancelación ICS tiene hoy ese mismo comportamiento conservador: se comunica
como ausencia y no borra automáticamente el evento materializado.

## Ediciones y deshacer

Las modificaciones locales de eventos ICS se acumulan en
`CalendarEvent.locallyEditedFields` en el único camino de actualización de
`calendar.service.ts`. Los nombres actuales son `title`, `startAt`, `endAt` y
`allDay`; la reconciliación futura deberá conservar esos campos y reportar el
conflicto, actualizando solo los no editados localmente.

Los snapshots de deshacer vencen 30 días después de su creación. `POST
/api/calendar/calendars/:calendarId/import/:requestKey/undo` restaura los
before-images y elimina las filas creadas únicamente cuando siguen iguales a
la versión escrita por esa importación. Si una persona o una reimportación
cambió el evento desde entonces, lo conserva y lo incluye en `skippedEventIds`.
El resultado del deshacer también es idempotente.

El backend elimina snapshots vencidos al arrancar y cada 24 horas. La limpieza
solo borra filas de `calendar_import_snapshots` cuyo `expiresAt` ya pasó; nunca
elimina eventos.

## Pruebas de integración PostgreSQL

`npm run test:ics:integration` comprueba la identidad de la base mediante una
consulta de solo lectura antes de ejecutar migraciones. Solo permite el usuario
`orion_ics_test` en `127.0.0.1:55432`, con la base `orion_ics_test`; si la URL
no coincide, aborta sin conectar. Después aplica las migraciones a esa base y
ejecuta las pruebas HTTP/Prisma, que crean y limpian únicamente usuarios y
calendarios con UUID propios del test.

La URL debe pasarse temporalmente en `ICS_TEST_DATABASE_URL`. El Compose
aislado está en `docker-compose.ics-test.yml`; publica solo en localhost y usa
el volumen dedicado `orion_ics_test_data`. No se reutiliza la base configurada
para desarrollo ni se ejecutan pruebas de integración contra ella.

## Migración

La migración `20261102000000_ics_calendar_import` es aditiva: agrega metadatos,
fuentes e instantáneas y no actualiza ni elimina eventos existentes. Debe
revisarse y aplicarse en un paso separado con autorización explícita; no se
ejecutó durante esta implementación.
