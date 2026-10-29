# ORION — Asistente Pepper

## Principio rector

Pepper es un asistente conversacional LLM-first, personalizado con el contexto pertinente del usuario. El modelo responde a conversación normal, interpreta peticiones y decide qué herramientas necesita; no hay un clasificador por palabras clave antes del modelo en el turno web. El backend sigue siendo responsable de validación, permisos, cálculos y efectos persistentes.

## AssistantService — control de coste

Cada turno web carga un snapshot personal acotado, la operación pendiente y el historial reciente de esa conversación. El modelo recibe el catálogo completo de herramientas y selecciona entre contestar en lenguaje natural, pedir una aclaración o solicitar una acción. Los datos siguen limitados por usuario y conversación; no se cargan conversaciones ajenas ni historial completo.

## LLMProvider (abstracción)

```
interface LLMProvider {
  complete(params: { messages, tools, system }): Promise<LLMResponse>
}
```
Implementación activa: `OllamaProvider`, configurado en `provider-factory.ts`. El asistente usa inferencia local y no cambia a proveedores remotos si Ollama falla. El resto del sistema depende solo de `LLMProvider`.

## Intents y Tool Calling

El LLM nunca genera texto libre que se ejecute. Produce **tool calls estructurados**, que se validan con Zod antes de ejecutarse. Ollama devuelve texto conversacional o una herramienta; las tool calls se validan contra Zod, autorización y servicios de aplicación antes de ejecutarse.

```
LLM → Tool Call (JSON) → Validator (Zod) → Authorization (scoped a userId) → Application Service → DB
```

Ejemplo:
```
Usuario: "Mañana a las 10 tengo que llamar a Pedro"
Tool call: {
  "tool": "create_task",
  "args": { "title": "Llamar a Pedro", "dueDate": "2026-10-08", "dueTime": "10:00" }
}
```
La resolución de "mañana" usa el `providerTimestamp` del mensaje original y el timezone del usuario en ese momento, no la hora de procesamiento (crítico en el escenario offline — ver RELIABILITY.md §76-77).

## Catálogo de tools (fase inicial)

```
create_task, create_recurring_task, update_task, delete_task, complete_task
create_habit, complete_habit (log)
list_tasks, list_today_tasks, list_overdue_tasks
create_project, list_projects
get_statistics
get_schedule, plan_day, reschedule_task
```
Cada tool tiene: schema de entrada (Zod), handler que llama al Application Service correspondiente, y una política de autorización (siempre scoped a `userId` del `Message`, nunca pasado por el LLM).

**Regla dura: el LLM nunca tiene acceso directo a PostgreSQL.** Solo puede invocar tools, que a su vez invocan Application Services.

`execute_plan` permite agrupar de 2 a `ASSISTANT_MAX_PLAN_STEPS` consultas y creaciones relacionadas en una sola llamada estructurada; el valor predeterminado es 5 y el máximo configurable es 10. Si el proveedor devuelve varias llamadas de herramienta, la capa de respuesta las normaliza a ese formato; el backend vuelve a validar cada paso con Zod y el conjunto de herramientas permitido para el mensaje. Las eliminaciones y otras mutaciones de elementos existentes no se aceptan dentro del plan. Los pasos se ejecutan en orden dentro de la transacción de la solicitud, por lo que un error técnico revierte el lote completo. La idempotencia existente por `requestId` protege el reintento de una solicitud ya persistida.

`execute_plan` sigue siendo un lote atómico acotado. Para peticiones compuestas con varias herramientas candidatas y para `plan_day`, Pepper también puede ejecutar una consulta, pasar su resultado validado al modelo y decidir el siguiente paso dentro del mismo turno. Ese ciclo no sustituye las confirmaciones ni convierte el plan en una secuencia ilimitada.

## Confirmaciones

Acciones destructivas o ambiguas no se ejecutan directamente:

- Destructivas (`delete_task` en bulk, `delete_project`, `delete_habit`, cambios masivos): el tool handler no ejecuta, devuelve un `PendingConfirmation` con el resumen del impacto ("Esto eliminará 14 tareas. ¿Quieres continuar?"). Se persiste con TTL corto; la siguiente respuesta afirmativa del usuario en esa conversación la resuelve.
- Ambiguas (ej. "quiero hacer gimnasio 4 veces esta semana" → ¿hábito, objetivo o tarea puntual?): el Assistant responde con una pregunta de desambiguación en vez de adivinar.

## Conversaciones y contexto

`Conversation` agrupa mensajes por canal. La resolución de referencias ("ponla a las 10", "y que sea urgente") usa solo los últimos N turnos de **esa** conversación — nunca se manda el historial completo de todas las conversaciones del usuario al LLM, tanto por coste como por precisión.

La web y Telegram recuperan como máximo cuatro turnos recientes, ordenados cronológicamente; antes de la inferencia, el historial se limita además a 2.400 caracteres y ocho mensajes. Los datos de una operación incompleta se guardan aparte del historial en `assistant_pending_operations`, aislados por usuario y conversación, con expiración de 24 horas. Una aclaración actualiza solo los campos corregidos; un mensaje que inicia otra petición sustituye el borrador anterior y cancelar lo elimina. Las actualizaciones usan una versión optimista para que dos turnos concurrentes no sobrescriban el mismo borrador. No se comparte estado entre usuarios, conversaciones ni canales.

Las tareas recurrentes se distinguen de los hábitos. `create_recurring_task` genera una `RecurringRule` y materializa una tarea por fecha de ocurrencia en `tasks`, vinculadas por `recurringRuleId`; el calendario generado usa el intervalo local semiabierto `[startDate, startDate + semanas)`, con los días elegidos incluidos. `startDate` se conserva como fecha de anclaje aunque no coincida con uno de los días seleccionados; la primera tarea aparece el siguiente día seleccionado, sin desplazar el anclaje. La hora se convierte a UTC por cada fecha usando el timezone del usuario. Una hora inexistente por el salto de horario de verano se rechaza; en la hora repetida del retroceso se selecciona la segunda ocurrencia local. Un evento de calendario no se convierte automáticamente en tarea.

La herramienta conversacional admite reglas semanales de 1 a 52 semanas, días de la semana y un intervalo horario dentro del mismo día. No admite todavía recurrencias indefinidas, una fecha final arbitraria ni intervalos que crucen medianoche; en esas peticiones Pepper debe pedir una forma admitida en vez de crear datos aproximados.

Para referencias a una tarea ("muévela", "ponla a las 10"), el backend adjunta hasta diez tareas abiertas del usuario autenticado, consultadas por `userId`. El modelo interpreta el historial y los candidatos; las herramientas validan los argumentos y la capa de tareas aplica las fechas usando la zona horaria del usuario. Si no puede elegir un candidato sin ambigüedad, Pepper debe preguntar. En la web, el catálogo completo está disponible en todos los turnos; la elección de herramienta corresponde al modelo, no a una expresión regular del mensaje.

El modelo local predeterminado es `qwen2.5:7b-instruct-q4_K_M`, cuantizado Q4 para equilibrar calidad y consumo. Compose permite una inferencia simultánea, un contexto de 8192 tokens, hasta 512 tokens de respuesta y retención de 30 minutos. Ollama solicita todas las GPU NVIDIA disponibles; cuando no hay una GPU compatible, puede recurrir a CPU. Los límites de turno son de 180 segundos y el catálogo completo junto con el contexto personal pueden aumentar la latencia; no se debe ocultar con una respuesta de éxito simulada.

La telemetría registra duración de recuperación de contexto, interpretación, ejecución/persistencia e inferencia local, junto con el intent y el resultado, sin guardar el texto del mensaje. El modelo Ollama usa `OLLAMA_KEEP_ALIVE` (30 minutos por defecto) para evitar recargas repetidas tras pausas cortas.

La web y Telegram cargan un snapshot personal selectivo antes de planificar. Incluye solo las categorías pertinentes (tareas, proyectos, hábitos, agenda/disponibilidad y estadísticas), además de la zona horaria; las preferencias se limitan a claves `assistant.*` conocidas y validadas. Cada consulta está filtrada por el `userId` autenticado. La agenda del snapshot corresponde al día actual, no se reutiliza como agenda de mañana.

## Memoria del asistente (distinta del historial de conversación)

`UserPreference` es una tabla clave-valor persistida (ver DATABASE.md), **no** un volcado de conversaciones:

```
prefers_morning_work = true
preferred_workout_time = "18:00"
default_task_duration = 30
```

La página Ajustes permite revisar, guardar/actualizar y eliminar preferencias mediante el API autenticado (`GET`, `PUT /api/assistant/preferences` y `DELETE /api/assistant/preferences/:key`). Las claves admitidas son `assistant.response_style`, `assistant.default_task_duration`, `assistant.preferred_workout_time` y `assistant.prefers_morning_work`; se validan por tipo y cada operación se limita al usuario autenticado. El contexto solo lee esas claves. No se usa memoria textual como fuente de verdad de PostgreSQL.

La página Ajustes puede solicitar `GET /api/assistant/recommendation`, que ofrece una recomendación bajo demanda derivada de tareas persistidas: prioriza la tarea vencida más antigua, después una tarea de hoy y después una tarea urgente/de alta prioridad. Devuelve `null` si no hay evidencia suficiente; no crea ni cambia tareas y no envía notificaciones. Los recordatorios existentes se pueden revisar y cancelar mediante su API, pero actualmente solo se persisten: no hay un worker que los entregue ni trabajos proactivos periódicos. Por tanto, no se simula actividad en segundo plano ni se afirman garantías de deduplicación para notificaciones que todavía no existen.

## Ejemplos de conversación soportados

Ver ARCHITECTURE.md / el documento original del usuario para los 4 ejemplos de referencia (crear tarea, "qué tengo hoy", "organízame el día", ambigüedad hábito/objetivo). Estos cuatro casos son los que debe cubrir la suite de tests de `assistant/intents`.

## Auditoría y arquitectura evolutiva

Auditoría del flujo actual (22-10-2026):

1. La web autentica el mensaje y su `requestId`, recupera el historial reciente, el borrador pendiente y hasta diez tareas candidatas del usuario autenticado.
2. `interpretMessage` envía cada turno al proveedor local con historial, contexto personal acotado y el catálogo completo de herramientas. La capa `parseAssistantIntent` valida la respuesta estructurada con Zod; no interpreta el texto del usuario mediante reglas lingüísticas.
3. `executeAssistantIntent` es el despachador de dominio: usa Prisma dentro de una transacción y servicios existentes para las tareas; las rutas persisten la conversación y publican eventos tras confirmar la transacción. Telegram reutiliza la interpretación y ejecución desde su cola persistente.
4. `assistant-context.ts` construye un snapshot personal limitado por usuario para web y Telegram. Las preferencias se validan contra una lista permitida; el snapshot no reemplaza la fuente de verdad de PostgreSQL.
5. Tras una consulta de solo lectura, `continueAssistantTurn` puede entregar al modelo una observación validada `{tool, status, result}` para resumirla o continuar con otra consulta. No permite que ese seguimiento modifique datos; las acciones de escritura deben formar parte de la petición inicial. El ciclo tiene límites independientes configurables de iteraciones, llamadas de modelo, herramientas y tiempo total; los valores predeterminados son 3, 4, 5 y 180 segundos.
6. Las escrituras de tareas, proyectos, hábitos y registros de hábitos se verifican con una lectura persistida antes de responder éxito. Cada paso del ciclo usa su propia transacción; `execute_plan` conserva su transacción atómica. La idempotencia impide volver a ejecutar una solicitud ya persistida, pero una interrupción puede dejarla marcada como en curso: no hay recuperación automática del ciclo incompleto.
7. Las preferencias y recomendaciones tienen endpoints autenticados y scoped por usuario. La recomendación es síncrona y bajo demanda; el worker existente procesa mensajes de Telegram, no recordatorios ni notificaciones proactivas.

El ciclo adaptativo solo se usa tras herramientas de lectura. Cada saludo y petición conversacional pasa por el modelo; no hay atajos deterministas por frase. Las operaciones de escritura se validan y verifican en backend, y las eliminaciones permanecen sujetas a confirmación. No es aprendizaje persistente ni proactividad. En la prueba en CPU, la primera respuesta fría tardó 64 s; las siguientes, con el prefijo del prompt en caché, tardaron 3,7–4,6 s. Docker y Nginx permiten hasta 180/210 segundos.

Estado del modelo en Docker: `qwen2.5:7b-instruct-q4_K_M` está descargado en el volumen persistente de Ollama. Compose solicita acceso a las GPU NVIDIA (`gpus: all`). En pruebas locales, Ollama confirmó inferencia en GPU y las capas del modelo cargadas en VRAM. Compruébalo con `docker compose exec ollama ollama ps`; la columna `PROCESSOR` debe mostrar `100% GPU` o una combinación GPU/CPU. Si no hay una GPU compatible disponible, Ollama puede volver a CPU. Se conserva el modelo anterior en el volumen para permitir una reversión cambiando `OLLAMA_MODEL`.

Límites y evolución:

- **Comprensión**: el turno web y Telegram son LLM-first; las respuestas estructuradas se validan con Zod y los hechos exactos (fechas, permisos, estado) siguen a cargo del backend.
- **Contexto**: cargar datos bajo demanda, siempre filtrados por `userId` y conversación; distinguir historial, borradores y hechos persistidos. La carga de contexto debe fallar explícitamente, no convertirse en una lista vacía ficticia.
- **Planificación**: `execute_plan` ofrece lotes atómicos acotados; el ciclo adaptativo solo puede continuar con lecturas y no permite mutaciones tras una consulta de solo lectura.
- **Herramientas**: mantener esquemas Zod, autorización en el backend y servicios de dominio como única vía de escritura. Clasificar cada herramienta por lectura, creación reversible, modificación y operación destructiva.
- **Recursos**: Compose configura Ollama para una inferencia simultánea y cuatro solicitudes en cola; cada proceso de aplicación usa por defecto una inferencia activa y hasta dos en espera. Timeout y cancelación también cubren el tiempo de espera de la cola.
- **Ejecución/verificación**: persistir con idempotencia, verificar resultados de dominio antes de comunicar éxito y distinguir errores de respuestas legítimamente vacías.
- **Memoria y proactividad**: las preferencias permitidas pueden revisarse, guardarse y eliminarse; la recomendación determinista usa tareas reales y solo se calcula a petición. No hay aprendizaje automático persistente, envío de notificaciones ni trabajos periódicos.

Se conservan autenticación/autorización, PostgreSQL/Prisma, los servicios de dominio, transacciones e idempotencia, la cola/outbox de Telegram, Ollama local y las interfaces actuales. No se migra la base de datos ni se añade proveedor remoto. Hay pruebas que demuestran que el resultado de una consulta puede determinar la siguiente herramienta, pero esto no demuestra aprendizaje persistente, recomendaciones proactivas ni una comprensión semántica general.

Validación: suite backend con 138 pruebas, typecheck, build y `docker compose config -q` pasan. API, frontend, Ollama, PostgreSQL y Redis quedaron sanos en Docker; el frontend respondió HTTP 200. La inferencia real en Ollama validó un saludo conversacional y la selección de `create_task` sin escribir en la base de datos. El resultado de la petición simulada de herramienta fue `create_task({title: "Llamar a Pedro"})`; no se usó parser por palabras clave. El primer prompt tardó 64 s en CPU y los siguientes 3,7–4,6 s con el prefijo de prompt en caché. El modelo de 7B se mantiene en el volumen de Ollama; el despliegue usa CPU y no se habilitó GPU. Los tests reportan avisos de Redis del poller y una deprecación de Fastify.
