# ORION · Sistema personal de inteligencia

## Requisitos

- Docker Desktop instalado y en ejecución.
- Docker Desktop configurado con acceso a GPU NVIDIA mediante WSL 2 (recomendado
  para la inferencia local de Pepper).
- Puerto local `5173` disponible y una dirección IPv4 privada asignada a la
  interfaz LAN del servidor.

## Iniciar

Desde PowerShell, en la carpeta raíz del repositorio `ORION`:

```powershell
cd orion-backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Genera dos claves independientes con:
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64'))"
# Pega cada resultado en JWT_ACCESS_SECRET y JWT_REFRESH_SECRET de .env.
# Genera dos valores URL-safe distintos con:
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
# Configúralos como POSTGRES_PASSWORD y REDIS_PASSWORD en .env.
# En un volumen PostgreSQL existente, POSTGRES_PASSWORD debe coincidir con
# la contraseña actual del usuario momentum; cambiarla requiere actualizar el rol.
# Configura también DATABASE_URL y REDIS_URL para desarrollo local, LAN_BIND_IP
# y, si usarás Telegram, TELEGRAM_BOT_TOKEN.
docker volume create momentum-backend_postgres_data
docker volume create momentum-backend_redis_data
docker volume create momentum-backend_ollama_models
docker compose up --build -d
docker compose ps
```

Ollama solicita todas las GPU NVIDIA disponibles en Docker mediante `gpus: all`.
Comprueba que el modelo está usando la GPU con `docker compose exec ollama ollama ps`;
la columna `PROCESSOR` debe mostrar `100% GPU` (o una combinación GPU/CPU). Si
Docker Desktop no puede asignar la GPU, revisa la compatibilidad de GPU de WSL 2
y el controlador NVIDIA de Windows antes de iniciar los servicios.

El proyecto de Compose se llama ahora `orion`. En la primera actualización,
detén el proyecto anterior sin borrar sus volúmenes y arranca el nuevo:

```powershell
docker compose -p momentum-backend down
docker compose up --build --force-recreate -d
docker compose ps
```

No añadas `-v` a `down`: los volúmenes de PostgreSQL, Redis y Ollama mantienen
los nombres anteriores como volúmenes externos para reutilizar los datos existentes.
El nombre interno de la base de datos PostgreSQL también se conserva; cambiarlo
requiere una migración de base de datos, no solo recrear el contenedor.

La primera ejecución construye las imágenes y descarga PostgreSQL, Redis y
Ollama. El modelo de Ollama se guarda por separado en un volumen persistente;
descárgalo una sola vez:

```powershell
docker compose exec ollama ollama pull qwen2.5:7b-instruct-q4_K_M
```

Para desarrollar sin el contenedor frontend, arranca las dependencias desde
`orion-backend` y ejecuta API y Vite en terminales separadas:

```powershell
docker compose up -d postgres redis ollama
docker compose exec ollama ollama pull qwen2.5:7b-instruct-q4_K_M
npm ci
npm run prisma:deploy
npm run dev
```

```powershell
cd ..\orion-frontend
npm ci
npm run dev -- --host 127.0.0.1
```

Vite publica la interfaz en <http://localhost:5173> y reenvía API, salud y
documentación al backend local.

Al arrancar, la API aplica las migraciones pendientes antes de iniciar el
servidor; el worker espera a que la API esté preparada y el frontend a que la
API pase su comprobación de salud.
El modelo se descarga explícitamente con el comando anterior, no durante el
arranque normal.

## Aplicar cambios del frontend con Docker

El servicio `frontend` sirve el `dist` compilado dentro de su imagen; editar
archivos en `orion-frontend/src` no cambia una imagen existente. `--force-recreate`
por sí solo recrea el contenedor con esa misma imagen; no compila el código nuevo.
Después de cambiar el frontend, reconstruye y recrea ese servicio:

```powershell
cd ..\orion-backend
docker compose up --build -d frontend
```

Los servicios construidos desde este repositorio tienen `pull_policy: build`, por
lo que Compose vuelve a construirlos al ejecutar `up`, incluso si la imagen local
ya existe. Se mantiene `--build` en los comandos de actualización para que la
intención sea explícita.

Espera a que `docker compose ps` muestre `frontend` como `healthy` y recarga la
página con `Ctrl+F5`. El HTML de entrada se sirve sin caché y los recursos de
`/assets/` usan nombres con hash para que el navegador pueda almacenarlos sin
reutilizar una versión anterior tras una compilación nueva.

Para ver cambios mientras editas, usa el flujo de desarrollo con Vite descrito
arriba: deja PostgreSQL, Redis y Ollama en Docker, y ejecuta Vite en el host.
Vite aplica los cambios del frontend al guardar, sin reconstruir la imagen.

Para crear una migración nueva desde el host durante el desarrollo (no ejecutes
esto además de `prisma:deploy` para aplicar el mismo cambio):

```powershell
$env:DATABASE_URL = "postgresql://momentum:momentum@localhost:5432/momentum"
npm run prisma:migrate -- --name init
```

## Comprobar

- Frontend y API: <http://localhost:5173>
- Liveness: <http://localhost:5173/health>
- Preparación (PostgreSQL y Redis): <http://localhost:5173/ready>
- Documentación de la API: <http://localhost:5173/docs>

El frontend se enlaza a `127.0.0.1` para acceso local y a `LAN_BIND_IP` para
acceso desde otros dispositivos de la red doméstica. Sustituye el ejemplo de
`.env` por la dirección privada real del servidor; los clientes de la LAN
abren `http://<LAN_BIND_IP>:5173`. Nginx reenvía `/api`, `/health`, `/ready` y
`/docs` a la API interna. PostgreSQL, Redis y Ollama solo son accesibles en la
red de Docker y no publican puertos al host. Redis requiere contraseña también
dentro de esa red. Para ejecutar la API desde el host, configura `REDIS_URL` como
`redis://:<REDIS_PASSWORD>@localhost:6379` y `DATABASE_URL` con la contraseña
PostgreSQL actual y host `localhost`.

En PowerShell puedes consultar las direcciones privadas disponibles con
`Get-NetIPAddress -AddressFamily IPv4`. No uses direcciones `127.x.x.x` ni
públicas para `LAN_BIND_IP`. El acceso efectivo depende también del firewall
del host y del router; Compose no los modifica ni garantiza su aislamiento.

Para Telegram, configura `TELEGRAM_MODE=polling` y `TELEGRAM_BOT_TOKEN`.
`TELEGRAM_ALLOWED_USER_IDS` es opcional; cualquier usuario puede vincular su
cuenta desde Ajustes → Telegram y enviar su comando de un solo uso al bot. El worker
consulta la API oficial de Telegram saliendo desde casa; no se necesita URL
pública, túnel ni port forwarding. El envío y recepción de mensajes sí usa la
infraestructura de Telegram por Internet; la inferencia se ejecuta en Ollama
dentro de la red privada de Docker.

Si el bot todavía tiene un webhook, consulta su estado antes de iniciar el
polling:

```powershell
$token = (Get-Content .env | Where-Object { $_ -match '^TELEGRAM_BOT_TOKEN=' }) -replace '^TELEGRAM_BOT_TOKEN=', ''
Invoke-RestMethod "https://api.telegram.org/bot$token/getWebhookInfo"
```

Si `url` no está vacío, el worker se detendrá sin borrar el webhook ni sus
updates pendientes. Para migrar, elimina el webhook explícitamente conservando
las actualizaciones pendientes:

```powershell
Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$token/deleteWebhook" -Body @{ drop_pending_updates = $false }
```

Después vuelve a arrancar el worker. Telegram puede no conservar para siempre
las actualizaciones mientras ORION esté apagado; no se puede garantizar su
recuperación una vez que Telegram deja de ofrecerlas.

Comandos útiles:

```powershell
docker compose logs -f
docker compose ps
docker compose down
```

`docker compose down` conserva los datos. No añadas `-v` salvo que quieras
borrar los volúmenes y los datos locales.

## Estado actual de la integración

El backend ya expone rutas autenticadas para usuarios, proyectos, tareas,
hábitos, objetivos y recordatorios. La fase 4 añade persistencia PostgreSQL
para esas funciones, además de operaciones para completar tareas, consultar
tareas de hoy o vencidas, registrar hábitos y calcular rachas. Consulta
[docs/PROGRESS.md](docs/PROGRESS.md) para el alcance implementado y
[docs/API.md](docs/API.md) para los endpoints.

El frontend conserva cambios de tareas, hábitos, proyectos y objetivos en
`localStorage` y consulta periódicamente la instantánea de espacio del backend.
La creación de tareas recurrentes y el borrado de hábitos sincronizados sí se
envían a la API; la mayoría del CRUD normal desde la interfaz todavía no tiene
escritura remota ni cola offline. Por tanto, los cambios locales de esas
operaciones no se comparten aún entre dispositivos y una actualización remota
puede prevalecer sobre ellos. ORION todavía no satisface el criterio de
sincronización completa de la v0.
Los recordatorios se almacenan, pero su envío real por canal se implementará
en fases posteriores.

ORION ejecuta a Pepper con Ollama local (`qwen2.5:7b-instruct-q4_K_M` por defecto,
cuantización Q4, contexto de 8192 tokens, una inferencia simultánea y modelo residente hasta 30
minutos tras el último uso por defecto (`OLLAMA_KEEP_ALIVE`). La comprensión conversacional y
la selección de herramientas se delegan al modelo; el backend valida las herramientas con Zod y
aplica permisos y operaciones de negocio. No se envían mensajes a proveedores de LLM externos.
Telegram requiere conexión a Internet; la descarga
inicial de las imágenes y del modelo también requiere Internet. Ollama no
publica su puerto al host.

Compose exige que `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `POSTGRES_PASSWORD`
y `REDIS_PASSWORD` estén definidas en `.env`; no hay valores predeterminados.
Usa valores aleatorios, distintos y URL-safe para las contraseñas y no compartas
ni publiques el archivo `.env`.
