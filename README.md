<div align="center">

<img src="./orion-frontend/public/favicon.svg" alt="" width="76">

# ✦ ORION

**Tu observatorio personal de información, con Pepper como asistente central.**

Un sistema personal, privado y de código abierto que une tareas, hábitos, proyectos, objetivos, calendario, recordatorios y finanzas en un solo lugar, y que te permite manejarlos hablando en lenguaje natural, desde la web o desde Telegram.

*Tu IA se ejecuta en tu propia máquina. Tus datos no salen de ella.*

[![Licencia MIT](https://img.shields.io/github/license/SergioMorato-hub/ORION?style=flat-square)](./LICENSE)
[![Estado: en desarrollo](https://img.shields.io/badge/estado-en%20desarrollo-607d9b?style=flat-square)](#-hoja-de-ruta)

[Qué es](#-qué-es-orion) · [Características](#-características) · [Arquitectura](#-arquitectura) · [Instalación](#-instalación) · [Configuración](#-configuración) · [Uso](#-uso) · [Desarrollo](#-desarrollo) · [Seguridad](#-seguridad-y-privacidad) · [Contribuir](#-contribuir) · [Licencia](#-licencia)

</div>

---

> **Estado del proyecto:** en desarrollo activo. ORION se usa a diario por su autor, pero todavía puede haber cambios en la API, el esquema de datos y la configuración entre versiones. Consulta el [registro de cambios](#-hoja-de-ruta) antes de actualizar.

---

## 🌌 Qué es ORION

ORION es un sistema personal de información. Reúne en una única aplicación lo que normalmente está repartido entre agendas, listas de tareas, apps de hábitos y hojas de cálculo, y añade a **Pepper**, un asistente conversacional que entiende español natural y actúa sobre tus datos reales.

La idea de partida es simple: un asistente no debería *parecer* inteligente, debería **hacer cosas de verdad y comprobar que las ha hecho**. Por eso Pepper:

- Usa herramientas con argumentos validados, no solo texto generado.
- Solo confirma una operación después de verificar que se guardó.
- Te dice claramente cuándo algo ha fallado, en lugar de fingir que salió bien.
- Pregunta únicamente por lo que realmente falta.

### Principios

| Principio | Qué significa en la práctica |
|---|---|
| **Privacidad primero** | La IA corre en local con [Ollama](https://ollama.com). No se envían conversaciones ni datos a APIs de modelos externos. |
| **Sin sustitutos silenciosos** | Si Ollama falla, ORION lo comunica. No cambia por su cuenta a otro proveedor. |
| **Verificable** | Las respuestas de Pepper reflejan el resultado real de las operaciones y de la base de datos. |
| **Seguro por defecto** | Autenticación, autorización por usuario en el servidor y validación de entradas. |
| **Mantenible** | Código determinista para las reglas que exigen exactitud; el modelo de lenguaje se usa para interpretar, no para decidir la seguridad. |
| **Datos intactos** | Migraciones revisables y ninguna operación destructiva sin autorización explícita. |

---

## ✨ Características

### Pepper, el asistente

- Comprende español natural, expresiones informales, erratas y órdenes incompletas.
- Interpreta fechas relativas y explícitas, horas, intervalos y recurrencias.
- Distingue entre tareas, hábitos, proyectos, objetivos, eventos, recordatorios y consultas informativas.
- Mantiene **operaciones pendientes** por usuario y conversación, con identificador, estado y caducidad, para completar o corregir una petición sin perder datos ya dados.
- Pide aclaración cuando hay ambigüedad real, en vez de inventar valores.
- Evita duplicados ante reintentos y timeouts (idempotencia de mensajes y de salida de Telegram).

Ejemplos de lo que puedes decirle:

```text
Quiero una tarea para mañana de 7:30 a 14:30 que se llame trabajar
¿Qué tareas tengo para hoy?
¿Qué hábitos tengo actualmente?
Recuérdame esto cada lunes y miércoles durante cuatro semanas
Que termine el viernes
No, a las ocho
Cancela la tarea anterior
```

### Áreas de la aplicación

| Área | Descripción |
|---|---|
| **Tareas** | Con fecha, hora de inicio y fin, y recurrencias. |
| **Hábitos** | Seguimiento separado de las tareas. |
| **Proyectos** | Con estados (incluido el de *pausado*). |
| **Objetivos** | Metas a medio y largo plazo enlazadas con el resto. |
| **Calendario** | Vista unificada de la agenda. |
| **Recordatorios** | Avisos programados, entregados por un worker en segundo plano. |
| **Finanzas** | Gastos, categorización con aprendizaje de tus correcciones y presupuestos. |
| **Salud** | Módulo de seguimiento personal. |
| **Búsqueda** | Búsqueda transversal entre tus datos. |
| **Estadísticas** | Indicadores de uso y de la evolución del asistente. |

### Interfaz

- Estética de **observatorio personal**: fondo espacial oscuro, constelaciones discretas y geometría orbital con función visual clara.
- Modo **oscuro, claro y automático**.
- Adaptable a móvil y escritorio.
- Animaciones discretas que respetan `prefers-reduced-motion`.
- Pensada para hardware modesto, con atención a contraste, teclado y estados de carga y error.

### Telegram

- Bot propio (por ejemplo `@OrionPepperBot`; **tú creas el tuyo**, ver [Configuración](#-configuración)).
- Funciona en modo **polling** iniciado desde tu servidor: sin webhooks, sin túneles y sin puertos entrantes públicos.
- Restricciones de acceso por usuario.

---

## 🏗 Arquitectura

```text
┌────────────────────┐        ┌─────────────────────────────────────────┐
│  Navegador         │  HTTP  │              orion-backend              │
│  (orion-frontend)  ├───────►│  API · Auth · Módulos de dominio        │
└────────────────────┘        │                                         │
                              │  ┌──────────┐   ┌────────────────────┐  │
┌────────────────────┐        │  │ Pepper   │──►│ Herramientas de    │  │
│  Telegram          │ polling│  │ (módulo  │   │ dominio validadas  │  │
│  (bot, saliente)   │◄──────►│  │ assistant)│  └─────────┬──────────┘  │
└────────────────────┘        │  └────┬─────┘            │             │
                              │       │                   ▼             │
                              │       ▼          ┌────────────────┐     │
                              │  ┌─────────┐     │  PostgreSQL    │     │
                              │  │ Ollama  │     │  (vía Prisma)  │     │
                              │  │ (local) │     └────────────────┘     │
                              │  └─────────┘     ┌────────────────┐     │
                              │  Workers ◄──────►│     Redis      │     │
                              └──────────────────┴────────────────┴─────┘
```

### Flujo de una orden a Pepper

Cada petición atraviesa etapas separadas a propósito, en lugar de depender de un único prompt enorme:

1. **Interpretación de la intención.**
2. **Extracción y validación** de entidades y parámetros.
3. **Gestión del contexto** y de las operaciones pendientes.
4. **Selección de herramientas.**
5. **Ejecución** de la operación de dominio.
6. **Persistencia** y control de concurrencia.
7. **Verificación** del resultado.
8. **Redacción** de la respuesta final a partir del resultado real.

### Estructura del repositorio

```text
.
├── orion-backend/
│   ├── prisma/
│   │   └── migrations/        # Migraciones de la base de datos
│   ├── docs/                  # Documentación técnica del backend
│   └── src/
│       ├── config/            # Carga y validación de configuración
│       ├── modules/
│       │   ├── assistant/     # Pepper: intención, contexto, herramientas
│       │   ├── auth/          # Autenticación
│       │   ├── users/         # Usuarios
│       │   ├── tasks/         # Tareas
│       │   ├── habits/        # Hábitos
│       │   ├── projects/      # Proyectos
│       │   ├── goals/         # Objetivos
│       │   ├── reminders/     # Recordatorios
│       │   ├── finance/       # Finanzas
│       │   ├── health/        # Salud
│       │   └── integrations/
│       │       └── telegram/  # Bot de Telegram
│       ├── shared/
│       │   ├── database/      # Acceso a datos
│       │   ├── datetime/      # Zonas horarias y recurrencias
│       │   ├── errors/        # Errores tipados
│       │   ├── events/        # Eventos internos
│       │   ├── logging/       # Registro de eventos
│       │   ├── middleware/    # Middleware HTTP
│       │   └── validation/    # Validación de entradas
│       └── workers/           # Procesos en segundo plano
│
└── orion-frontend/
    ├── public/
    └── src/
        ├── api/               # Cliente de la API
        ├── app/               # Arranque y rutas
        ├── components/        # assistant, calendar, finance, goals, habits,
        │                      # projects, search, stats, tasks, layout, ui…
        ├── hooks/
        ├── lib/
        ├── pages/
        ├── services/
        ├── store/             # Estado de la aplicación
        ├── styles/
        └── types/
```

### Pila tecnológica

| Capa | Tecnología |
|---|---|
| Backend | Node.js + TypeScript |
| Base de datos | PostgreSQL con Prisma |
| Caché / colas | Redis |
| IA | Ollama (modelos locales) |
| Frontend | Aplicación web con Vite |
| Despliegue local | Docker Compose |

---

## 🚀 Instalación

### Requisitos

- **Git**
- **Docker** y **Docker Compose**
- **Node.js** (versión LTS actual) y **npm** (solo si vas a ejecutar el código fuera de Docker o a desarrollar)
- **Ollama** (puede ir en Docker junto al resto o instalado en tu sistema)
- Un token de bot de Telegram (opcional, solo si quieres usar el bot)

**Hardware de referencia:** ORION ejecuta los modelos con Ollama local. El rendimiento depende del modelo y del hardware disponible; en equipos modestos conviene elegir un modelo más pequeño y limitar la concurrencia.

### 1. Clonar el repositorio

```bash
git clone https://github.com/SergioMorato-hub/ORION.git
cd ORION
```

### 2. Crear los archivos de entorno

```bash
cp orion-backend/.env.example orion-backend/.env
cp orion-frontend/.env.example orion-frontend/.env
```

Edita ambos archivos con tus valores (consulta [Configuración](#-configuración)). **Nunca subas los archivos `.env` al repositorio.**
En `orion-backend/.env`, genera dos claves aleatorias distintas para
`JWT_ACCESS_SECRET` y `JWT_REFRESH_SECRET` (por ejemplo, ejecuta dos veces
`node -e "console.log(require('node:crypto').randomBytes(48).toString('base64'))"`).
Genera también dos contraseñas URL-safe diferentes para `POSTGRES_PASSWORD` y
`REDIS_PASSWORD` ejecutando dos veces
`node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
Si ya existe el volumen PostgreSQL, `POSTGRES_PASSWORD` debe coincidir con la
contraseña actual del usuario de la base de datos. Compose no arranca si faltan
los secretos obligatorios.

### 3. Levantar la infraestructura

```bash
docker volume create momentum-backend_postgres_data
docker volume create momentum-backend_redis_data
docker volume create momentum-backend_ollama_models
docker compose --env-file orion-backend/.env -f orion-backend/docker-compose.yml up -d postgres redis ollama
```

Esto arranca PostgreSQL, Redis y, según tu configuración, Ollama.

### 4. Descargar un modelo en Ollama

```bash
ollama pull <modelo>
```

Elige un modelo acorde con tu hardware (consulta el [catálogo de Ollama](https://ollama.com/library)). Indica su nombre en la variable correspondiente del `.env`.

### 5. Preparar la base de datos

```bash
cd orion-backend
npm install
npx prisma migrate deploy
```

> `migrate deploy` aplica las migraciones existentes sin modificar tus datos. Para desarrollo (crear nuevas migraciones) se usa `prisma migrate dev`; **no lo ejecutes contra una base de datos con datos reales** sin revisar antes qué hará.

### 6. Arrancar el backend y el frontend

```bash
# En una terminal
cd orion-backend
npm run dev

# En otra terminal
cd orion-frontend
npm install
npm run dev
```

Abre la dirección que indique la terminal del frontend y crea tu usuario.

> Los nombres exactos de los scripts (`dev`, `build`, `test`…) están definidos en el `package.json` de cada carpeta.

### Acceso desde otros dispositivos de tu red local

El frontend puede servirse a otros dispositivos de tu red doméstica configurando el servidor de desarrollo para escuchar en tu IP local. Hazlo **solo en una red de confianza** y nunca expongas el servicio directamente a internet. Consulta la sección de [seguridad](#-seguridad-y-privacidad).

---

## ⚙️ Configuración

Todas las opciones se establecen mediante variables de entorno. Los nombres
siguientes son **orientativos**; la lista completa está en
`orion-backend/.env.example`. Los secretos JWT no tienen valores por defecto:
deben ser aleatorios, distintos y de al menos 32 caracteres.

| Grupo | Para qué sirve |
|---|---|
| Base de datos | Cadena de conexión a PostgreSQL. |
| Redis | Dirección de Redis. |
| Ollama | URL del servidor Ollama y nombre del modelo. |
| Autenticación | Secretos de firma de sesión o tokens. Genéralos aleatorios y largos. |
| Telegram | Token del bot y lista de usuarios autorizados. |
| Zona horaria | Zona horaria por defecto de los usuarios. |
| Servidor | Puerto, entorno (`development` / `production`) y orígenes permitidos. |

### Crear tu bot de Telegram

1. Habla con [@BotFather](https://t.me/BotFather) y crea un bot con `/newbot`.
2. Copia el token en tu `.env` (nunca en el código ni en el repositorio).
3. Indica qué usuarios de Telegram pueden usar el bot.
4. Reinicia el backend: el bot arrancará en modo polling desde tu servidor.

---

## 💬 Uso

### Desde la web

La página principal reúne a **Pepper** y tu **agenda** como elementos centrales. Desde ahí puedes escribirle a Pepper y navegar por tareas, hábitos, proyectos, objetivos, calendario y finanzas.

### Desde Telegram

Escribe a tu bot como lo harías con Pepper en la web. Las acciones sensibles están restringidas a los usuarios autorizados.

### Cómo se comporta Pepper

- **Si falta un dato obligatorio**, te lo pregunta (por ejemplo, el título de una tarea) sin inventarlo.
- **Si hay una operación pendiente**, una frase como «que se llame trabajar» la completa en lugar de crear algo nuevo.
- **Si pides algo ambiguo**, como «cancela la tarea anterior» con varias candidatas, te pide que elijas.
- **Si algo falla**, te lo dice con el motivo real (permisos, validación, base de datos, timeout, Ollama no disponible…).

---

## 🧪 Desarrollo

### Comandos habituales

```bash
# Backend
cd orion-backend
npm run build       # Compilar
npm test            # Pruebas
npx prisma studio   # Explorar la base de datos (solo en local)

# Frontend
cd orion-frontend
npm run build
npm test
```

### Convenciones

- **Cambios pequeños y coherentes**, preferibles a reescrituras masivas.
- **Cada bug lleva una prueba de regresión** que falla antes de la corrección y pasa después.
- **No se renombran** carpetas, módulos, servicios ni contratos existentes sin una necesidad demostrada.
- **Las migraciones** de Prisma deben ser seguras y revisables; evita las destructivas.
- **Fechas y recurrencias:** zona horaria explícita por usuario, fechas finales con criterio inclusivo documentado y comprobación de las ocurrencias realmente guardadas.
- Una tarea no está terminada solo porque compile: debe verificarse su comportamiento real.

### Pruebas recomendadas para Pepper

Los casos de lenguaje natural de la sección [Uso](#-uso) deben mantenerse como pruebas automatizadas: operaciones pendientes, correcciones («No, a las ocho»), recurrencias, consultas por entidad (tareas ≠ hábitos ≠ proyectos) y manejo de errores de Ollama.

---

## 🔐 Seguridad y privacidad

ORION maneja información personal. Estas reglas son parte del diseño:

- **IA solo local.** No se envían conversaciones, datos personales ni inferencias a APIs externas.
- **Sin alternativa silenciosa.** Si Ollama falla, se informa del error.
- **Sin exposición pública** de PostgreSQL, Redis ni Ollama. No publiques sus puertos fuera de tu máquina o red de confianza.
- **Telegram por polling.** No se abren webhooks, túneles ni puertos entrantes públicos.
- **Secretos fuera del repositorio**, de la interfaz, de los registros y de las respuestas.
- **Autorización por usuario en el servidor**, no solo en la interfaz.
- **Validación de entradas** en todas las operaciones.
- **No se destruyen datos** sin autorización explícita.

### Si despliegas ORION fuera de tu máquina

ORION está pensado para uso personal en local o red doméstica. Si decides exponerlo, hazlo bajo tu responsabilidad y como mínimo con HTTPS, secretos robustos, acceso restringido y copias de seguridad de la base de datos. No está auditado para exposición directa a internet.

### Reportar una vulnerabilidad

No abras un *issue* público con detalles de una vulnerabilidad. Contacta con el mantenedor de forma privada (indica aquí tu correo o el apartado *Security → Report a vulnerability* de GitHub).

---

## 🗺 Hoja de ruta

Prioridades del proyecto, en orden:

1. Integridad y seguridad de los datos.
2. Fiabilidad de Pepper y ejecución correcta de acciones.
3. Persistencia y sincronización entre dispositivos.
4. Comprensión del lenguaje natural y del contexto.
5. Calendario, recurrencias y automatizaciones.
6. Experiencia de usuario y rendimiento.
7. Funciones avanzadas y pulido visual.

Ideas en estudio:

- [ ] Estadísticas de Pepper para seguir cómo mejora (aciertos, correcciones, errores).
- [ ] Recomendaciones proactivas basadas en datos reales, distinguiendo hechos, inferencias y propuestas, y sin ejecutar acciones importantes sin autorización.
- [ ] Modo sin conexión con cola de operaciones idempotente y resolución de conflictos.
- [ ] Mejoras continuas de categorización en Finanzas.

---

## 🤝 Contribuir

¡Las contribuciones son bienvenidas! Si quieres ayudar:

1. Abre un *issue* describiendo el problema o la idea antes de empezar cambios grandes.
2. Haz un *fork* y crea una rama con un nombre descriptivo.
3. Mantén los cambios pequeños y enfocados.
4. Añade o actualiza pruebas; si corriges un bug, incluye una prueba de regresión.
5. Comprueba que compila y que las pruebas pasan.
6. Abre un *pull request* explicando **qué** cambia, **por qué** y **cómo lo probaste**, indicando también lo que no pudiste probar.

Por favor, no incluyas nunca secretos, datos personales reales ni capturas con información privada en *issues* o *pull requests*.

---

## 📄 Licencia

ORION se distribuye bajo la licencia MIT. Consulta el archivo [LICENSE](./LICENSE).

---

<div align="center">

*ORION · observa, conecta, actúa.*

</div>
