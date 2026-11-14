# TRADING_MODE.md — Modo Trading de Pepper (Orion)

Estado: **v4 — especificación de desarrollo** · 2026-11-14 (v3 + separación Forecast/Strategy, walk-forward anidado, Model Health Monitor, auditoría completa, comparación de horizontes, dashboard, criterios cuantitativos y pruebas de seguridad)

**Decisión de Sergio:** primero el bot solo hace pruebas (paper trading + señales) para comprobar si acierta. Después, las operaciones reales las ejecuta **él a mano** a partir de las señales. El bot **no ejecuta órdenes reales** ni necesita claves de trading de Bitvavo.

## 1. Objetivo

Un modo de Pepper que estima tendencias de criptomonedas (volumen como señal principal) y genera señales **con reglas fijas**: sin improvisar, sin que el LLM decida. Funciona en **paper trading** (cartera demo simulada) para medir si acierta. Si los resultados lo justifican (§9), Pepper te avisa de las señales y **tú decides y operas manualmente**.

Principios de diseño (no negociables):
- **Solo paper trading y, después, operación manual de Sergio.** Ninguna ejecución automática de órdenes reales, nunca.
- **El LLM no interviene en ninguna decisión de trading.** Solo explica datos ya calculados.
- **Todas las reglas son deterministas, versionadas y auditables.**
- **La rentabilidad histórica (backtest o paper) no es garantía de resultados futuros.** Ningún resultado de este sistema debe presentarse como tal.

Interpretación de "que no tome desviaciones": la estrategia está definida por reglas y parámetros en configuración; el bot no se sale de ellas (ni por "intuición" del LLM, ni por cambios en caliente). Si querías decir otra cosa, se ajusta.

## 2. Qué se ve en el vídeo

- Fuente de datos/exchange: **Bitvavo** ("Saldo real en Bitvavo"), pares en EUR (ADA, XRP y otro a ~80 €).
- Modelo: **Kronos-small** (aparece "Kronos-small" en la predicción).
- Genera **100 futuros simulados** a 24 h; dibuja las trayectorias, la **mediana**, el rango **p10–p90** y cuántos de los 100 acaban por encima del precio actual (el "93/100").
- Esa cifra se traduce a una acción de reglas: "Mantener", y compras marcadas con motivo "señal".
- Cartera demo de 1.000 €, con importes fijos por compra (200 €, 333 €), P&L **neto de comisiones** y stop.

Es decir: un modelo de series temporales produce una distribución, y unas reglas deterministas deciden. Ese es el patrón correcto y encaja con la Policy Layer de Pepper.

## 3. Modelo: qué usar

**Kronos** (open source, MIT): modelo base para velas financieras (OHLCV), decoder-only, preentrenado en datos de muchos mercados.

| Variante | Params | Contexto | Nota |
|---|---|---|---|
| Kronos-mini | 4,1 M | 2048 | Ligero, contexto largo |
| **Kronos-small** | 24,7 M | 512 | **Recomendado para empezar** (lo del vídeo) |
| Kronos-base | 102,3 M | 512 | Probar si small se queda corto |
| Kronos-large | 499 M | 512 | No es open source |

- Cabe de sobra en la RTX 4060: son modelos pequeños comparados con qwen2.5:7b.
- `predict(..., T, top_p, sample_count)`: `sample_count=100` da las 100 trayectorias. Entrada: open/high/low/close y opcionalmente volume/amount.
- **Sobre tu requisito de volumen**: Kronos acepta volumen como una entrada más, pero no está "basado principalmente en volumen". Por eso propongo dos capas:
  1. **Kronos** → distribución de precio futuro (incluye volumen en la entrada).
  2. **Capa propia de features de volumen** (determinista) → confirmación/filtro: z-score de volumen, OBV, VWAP, desequilibrio compra/venta si hay trades, picos anómalos.
- **Baseline obligatorio**: un modelo simple (LightGBM/regresión logística sobre features de volumen y precio). Si Kronos no le gana en backtest, no merece la complejidad.
- **No usar qwen2.5:7b para predecir precios.** Los LLM de texto son malos para series numéricas. Pepper (LLM) solo sirve de interfaz: explicar señales, estado, alertas.
- Fine-tuning de Kronos: opcional y posterior (hay pipeline en el repo, pero lo describen como ejemplo, no sistema de producción).

## 4. Datos

- **Bitvavo API** (velas OHLCV, pares EUR) — es donde ejecutarías, así que sus precios y comisiones son los relevantes. Vía `ccxt` o cliente oficial.
- Histórico más largo para backtest: Bitvavo si alcanza; si no, datos públicos de otro exchange grande como complemento (aclarando que el volumen no es idéntico).
- Timeframe inicial: **velas de 1 h**, horizonte 24 h (como el vídeo). Con 512 de contexto son ~21 días de lookback.
- Empezar con **3 pares** líquidos (BTC, ETH, uno más). La liquidez importa: volumen fiable y menos slippage.
- **Comparación experimental de horizontes**: el horizonte de producción es **24 h**. Se pueden comparar **4, 8, 12 y 24 h** con backtests **independientes** (cada horizonte con su propia config, sus propios umbrales congelados y su propio informe), nunca activados todos a la vez. Un horizonte distinto de 24 h solo pasa a ser el activo si cumple §7.4 por sí mismo. Cada horizonte probado cuenta en el registro de experimentos (§7.5), porque probar más variantes aumenta el riesgo de falsos positivos.

## 5. Arquitectura

Orion es Node/TS; Kronos es Python/PyTorch. No mezclar: **microservicio de inferencia aparte**.

```
Planning Engine (BullMQ, cron por cierre de vela)
        │ job: forecast(instrument, bar_close_ts, horizon)
        ▼
Data Quality Gate (§7.1) ── vela válida o se descarta (y se audita)
        ▼
Forecast Engine (Python, FastAPI) ── Kronos + features de volumen
        │ devuelve distribución: N trayectorias, seed, versión de modelo
        ▼
Strategy Engine (TS, determinista) ── rentabilidad esperada NETA (§6.2)
        │ + régimen (§7.2) + estado del modelo (§7.6) → BUY / SELL / HOLD
        ▼
Risk Guard (TS) ── límites, pausa de señales
        ▼
PaperBroker (cartera simulada) ── registra operaciones virtuales; sin ejecución real
        ▼
Memory Writer + Tool Orchestrator ── Pepper informa por Telegram / API de solo lectura (§8.1)

Decision Log (append-only, §7.7)  ◄── recibe TODA predicción, decisión y descarte de cada etapa
Model Health Monitor (§7.6)       ◄── proceso paralelo; puede bloquear el Strategy Engine
```

- Solo PaperBroker. Si algún día se quisiera automatizar, bastaría añadir otra implementación del mismo interface, pero **no está en el alcance**.
- Modelo de datos (Prisma): `TradingInstrument`, `Forecast` (seed, trayectorias, percentiles, features, versión de modelo), `Decision` (BUY/SELL/HOLD + `reason_codes`), `DecisionOutcome`, `PaperOrder`, `Position`, `ExperimentRun`, `BacktestRun`, `ModelHealthSnapshot`, `TradingConfig` (versionada y congelable).
- **Offline-first**: idempotencia por `(instrument, bar_close_ts)`; si el servidor estuvo apagado, no opera sobre datos atrasados (guard de "dato obsoleto"); recalcula con la última vela cerrada, no hace catch-up de órdenes viejas.
- **Auditoría**: ver §7.7. Toda predicción y toda decisión (incluidos los HOLD y los descartes) queda registrada con la versión de config y de modelo que la produjo, para poder explicarla y reproducirla.
- Despliegue: contenedor extra en Docker Compose con acceso a GPU, o CPU (Kronos-small a 1 h por 3 pares es ligero).

## 6. Forecast Engine y Strategy Engine (config, no hardcode)

Dos componentes separados. **Acertar la dirección no es obtener rentabilidad**: un modelo que acierta el 60 % de las veces con ganancias pequeñas y pérdidas grandes pierde dinero, y una "alta probabilidad de subida" que no supera costes no vale nada. Por eso el forecast se evalúa por precisión y el resultado económico solo se evalúa en el Strategy Engine.

### 6.1 Forecast Engine (Python)
- **Entrada**: velas validadas por el Data Quality Gate (§7.1) y features de volumen.
- **Salida**: distribución de N=100 trayectorias a horizonte H, `seed`, `model_version`, percentiles y `p_up_bruta` (fracción que termina por encima del precio de referencia, **sin costes**).
- **Se evalúa con métricas de precisión**: Brier, calibración (§7.1), acierto direccional. Nunca con métricas de dinero.
- **No conoce** costes, posiciones, reglas de entrada ni el estado de la cartera.
- **Reproducible**: guarda `seed`, versión del modelo y las N trayectorias de cierre (unos pocos miles de números por predicción). Aunque la GPU no garantice reproducir el muestreo bit a bit, la decisión del Strategy Engine siempre se puede reproducir a partir de las trayectorias guardadas.

### 6.2 Strategy Engine (TS, determinista)
- **Entrada**: distribución del Forecast Engine, costes, posición actual, régimen (§7.2), estado del modelo (§7.6) y límites del Risk Guard.
- **Rentabilidad esperada neta**: para cada trayectoria `i` se aplican las reglas de salida (stop, take-profit, tiempo máximo) sobre su camino y se calcula
  `r_neto_i = retorno_bruto_i − (comisión_entrada + comisión_salida + spread + slippage)`.
  - `E_net` = media de `r_neto_i` (expectativa neta).
  - `median_net` = mediana de `r_neto_i`.
  - `p_win_net` = fracción de trayectorias con `r_neto_i > 0` (**neta**, no la bruta).
  - `p10_net` y `CVaR10_net` = pérdida en la cola (el peor 10 %).
  - Relación rentabilidad/riesgo = `E_net` frente a la pérdida de cola.
- **Distribución usada**: solo se emiten alertas para operación manual si existe una calibración validada (§7.1). Sin ella, el sistema funciona en modo investigación (registra, no alerta).
- **Reglas** (todos los umbrales son parámetros de la config versionada, §7.8; este documento no fija ninguno):
  - **BUY** si: modelo en `HEALTHY` (§7.6) **y** datos válidos **y** `E_net > min_edge_net` **y** `p_win_net ≥ umbral_alto` **y** `p10_net`/`CVaR10_net` dentro del máximo de pérdida de cola **y** dispersión p10–p90 bajo el máximo **y** filtro de volumen OK (z-score de volumen y OBV acordes con la dirección) **y** el régimen lo permite **y** el Risk Guard lo permite **y** sin posición abierta en ese par **y** sin cooldown activo.
  - **SELL** si `p_win_net` cae bajo `umbral_bajo`, o por stop-loss, take-profit o tiempo máximo.
  - **HOLD** en el resto.
- Todo descarte por cualquiera de esas condiciones queda auditado con su motivo (§7.7).
- Los parámetros se **fijan en el procedimiento de §7.5/§7.8 y se congelan**; cambiarlos crea una nueva versión de config, no se modifican durante una sesión.

## 7. Risk Guard y protecciones estadísticas (innegociable)

**Principio absoluto: no se habilitará ejecución automática de operaciones reales bajo ninguna circunstancia.** Las órdenes reales las hace siempre Sergio a mano. Se refuerza por diseño, no solo por norma:
- No se guardan claves de trading en ningún sitio; solo endpoints **públicos** de mercado.
- El interface de Broker tiene una única implementación (PaperBroker).
- Tests en CI que fallan ante cualquier intento de incorporar ejecución real o credenciales privadas (§7.9).

### 7.0 Reglas base de riesgo
- Máximo % de cartera por posición y por día (importes fijos, como en el vídeo).
- Todo señal de compra incluye stop sugerido. (El bot no lo coloca: lo pones tú en Bitvavo si el exchange lo permite.)
- **Pausa de señales** por pérdida diaria/semanal máxima en la cartera simulada, o si el rendimiento en vivo se desvía del backtest. Aviso por Telegram.
- Sin apalancamiento ni futuros. Solo spot.

### 7.1 Protecciones estadísticas y calidad de señales
El sistema no interpretará las trayectorias de Kronos como probabilidades reales sin validación estadística. Requisitos obligatorios:
1. Calibración histórica de las predicciones con datos fuera de muestra.
2. Registro de **todas** las predicciones, incluidas las señales descartadas.
3. Intervalos de incertidumbre para las probabilidades estimadas.
4. Comparación permanente contra modelos baseline.
5. Detección de cambios de régimen del mercado.
6. Identificación de datos incompletos, velas anómalas y posibles errores del proveedor.
7. Simulación conservadora de comisiones, spread y slippage.
8. Control de exposición correlacionada entre criptomonedas.
9. Evaluación de drawdown y riesgo agregado de cartera.
10. Prohibición de generar señales cuando la calidad de los datos o la fiabilidad del modelo no cumplan los mínimos establecidos.

Notas de implementación:
- **Calibración**: Brier score, diagrama de fiabilidad y ECE; recalibración (isotónica) entrenada solo con datos pasados.
- **Incertidumbre (punto 3)**: con 100 trayectorias, un "93/100" ya tiene solo por muestreo un margen de unos ±5 puntos (intervalo binomial/Wilson). Eso es ruido de muestreo, no incertidumbre del modelo; se añade además el intervalo empírico de la calibración por tramos de `p_up`.
- **Muestra efectiva**: horizontes de 24 h sobre velas de 1 h se solapan, así que las predicciones consecutivas no son independientes. Usar *block bootstrap* y contar señales independientes, no velas.
- **Correlación (punto 8)**: las altcoins se mueven mucho con BTC; tratar varias posiciones como una sola apuesta y limitar la exposición agregada por correlación móvil.
- **Datos (punto 6)**: huecos de velas, volumen cero, saltos de precio fuera de N desviaciones, desfase de timestamp → la vela se marca inválida y no se genera señal.
- **Señales para uso manual**: cada señal lleva `expires_at` y precio de referencia. Se registra si la seguiste y a qué precio real, para medir el coste de ejecutar a mano.

### 7.2 Market Regime Detection
Clasificación del contexto de mercado en: `BULLISH`, `BEARISH`, `SIDEWAYS`, `HIGH_VOLATILITY`, `EXTREME_VOLATILITY`.
- BTC es la referencia principal del mercado cripto.
- Reglas deterministas y versionadas (p. ej. pendiente de media móvil y percentil de volatilidad realizada); se fijan antes de evaluar resultados.
- El régimen puede **endurecer o bloquear** condiciones de entrada, pero **nunca saltarse el Risk Guard**.
- Los resultados se desglosan por régimen para comprobar estabilidad.

### 7.3 PaperBroker realista
Simula: comisiones maker/taker, spread bid/ask, slippage configurable, liquidez y profundidad disponible, ejecuciones parciales, stops y gaps, P&L realizado y no realizado, y registro completo de operaciones. **Los resultados se calculan siempre después de costes.**
- En backtest no hay histórico de profundidad de libro: se usa un modelo conservador (comisión + spread + slippage fijo). La profundidad y las ejecuciones parciales reales se aplican en paper en vivo, leyendo el libro de órdenes público.

### 7.4 Condiciones de aprobación
Ninguna estrategia pasa a la siguiente fase solo por mostrar rentabilidad positiva. Debe demostrar:
- Rentabilidad neta positiva fuera de muestra.
- Resultados competitivos frente a los baseline.
- Drawdown dentro de los límites establecidos.
- Calibración estadística aceptable.
- Expectativa positiva después de costes.
- Estabilidad en distintos regímenes de mercado.
- Resultados de paper trading coherentes con el backtest.

Cualquier incumplimiento mantiene la estrategia en investigación o la desactiva.
**Los umbrales numéricos se definen y congelan ANTES de ver resultados (§7.8).** Si no, se acaban ajustando a lo que salió. Ningún resultado positivo, histórico o de paper, se presenta como garantía de resultados futuros.

### 7.5 Validación walk-forward anidada
Objetivo: que elegir parámetros y umbrales no contamine el resultado fuera de muestra.
- **Particiones cronológicas**, nunca aleatorias.
- **Hold-out final** reservado e intocable hasta el cierre del diseño; se evalúa **una sola vez** con la config congelada.
- **Bucle externo (walk-forward)**: ventanas sucesivas de entrenamiento/validación seguidas de un tramo de test. Los tramos de test no se solapan y avanzan en el tiempo.
- **Bucle interno (anidado)**: dentro de cada ventana externa, los umbrales (§6.2), la recalibración (§7.1) y la elección del baseline se seleccionan con validación temporal interna. **El tramo de test externo no se usa para decidir nada.**
- **Purga y embargo**: hueco de al menos el horizonte H entre entrenamiento, validación y test, porque las etiquetas a 24 h usan 24 velas futuras y, si se solapan, filtran información.
- **Presupuesto de test**: un tramo de test se evalúa una vez por config candidata final. Si se mira y luego se modifica la config, ese tramo pasa a ser validación y hace falta un tramo nuevo (el paper en vivo cumple ese papel).
- **Registro de experimentos** (`ExperimentRun`): cada config y horizonte probados se guarda con sus resultados. El informe final indica cuántas variantes se probaron, porque más pruebas implican más riesgo de falsos positivos.
- **Mismas reglas para todos**: Kronos, baseline y Buy & Hold se evalúan con el mismo Strategy Engine, los mismos costes y los mismos tramos.
- **Incertidumbre** de las métricas con *block bootstrap* (§7.1).
- **Posible contaminación del preentrenamiento**: Kronos se preentrenó con datos históricos de mercado. Hay que **comprobar el rango temporal y los activos de su preentrenamiento** (no verificado en esta especificación). Los tramos de test que caigan dentro pueden estar contaminados y el backtest histórico podría ser optimista. El único test limpio es el paper en vivo sobre datos posteriores.

### 7.6 Model Health Monitor
Proceso determinista que, en cada cierre de vela y diariamente, evalúa sobre ventana móvil (longitud en §7.8):

| Dimensión | Qué se mide |
|---|---|
| Precisión | Acierto direccional y Brier frente a la referencia del backtest y del baseline |
| Calibración | ECE por ventana y deriva del diagrama de fiabilidad |
| Datos | Deriva de la distribución de entradas (retornos, volatilidad realizada, volumen) frente al periodo de referencia (PSI o KS) y tasa de velas inválidas |
| Rendimiento | Expectativa neta y drawdown de la cartera simulada frente al rango esperado del backtest; comparación con baseline y Buy & Hold |

Estados:
- `HEALTHY`: todas las dimensiones cumplen los mínimos.
- `WARNING`: alguna dimensión se acerca a su mínimo. Se avisa; las señales siguen.
- `BLOCKED`: alguna dimensión incumple su mínimo.

Cuando el estado es `BLOCKED`:
- **No se generan nuevas señales de compra** y Pepper avisa por Telegram con el motivo.
- Se siguen emitiendo avisos de **salida/stop de posiciones ya abiertas**, porque tú operas a mano y no puedes quedarte sin ellos.
- La reactivación **no es automática**: exige que las métricas vuelvan a cumplir durante una ventana de recuperación (§7.8) **y** confirmación explícita de Sergio.
- Recalibrar o reentrenar crea una nueva versión de modelo, que debe volver a pasar §7.4.

### 7.7 Auditoría completa
- Tabla `Decision`, **append-only** (sin UPDATE ni DELETE a nivel de permisos de base de datos; una corrección es un registro nuevo).
- Se registra **cada** evaluación `(instrument, bar_close_ts, horizon)`: id de forecast, features, régimen, indicadores de calidad de datos, estado del modelo, `config_version`, `model_version`, valores intermedios del Strategy Engine (`E_net`, `p_win_net`, `CVaR10_net`…) y la decisión final **BUY / SELL / HOLD**.
- Los **descartes** se guardan con `reason_codes`: `DATA_QUALITY`, `STALE_DATA`, `VOLUME_FILTER`, `REGIME_BLOCK`, `NEGATIVE_NET_EDGE`, `TAIL_RISK`, `RISK_GUARD`, `COOLDOWN`, `POSITION_OPEN`, `MODEL_BLOCKED`.
- El resultado real (`DecisionOutcome`) se escribe aparte cuando se cumple el horizonte, para no modificar el registro original.
- Si la señal fue enviada a Sergio, se registra si la siguió y a qué precio real (§7.1).
- **Reproducibilidad**: con las trayectorias guardadas, la misma config y las mismas reglas, el Strategy Engine produce la misma decisión. Hay un test que lo comprueba sobre decisiones pasadas.

### 7.8 Criterios cuantitativos (a definir y congelar antes del backtest)
Este documento **no inventa valores**. Cada parámetro tiene un cómo se justifica y un estado. Todos están **PENDIENTES** hasta que se decidan y se congelen.

| Id | Parámetro | Cómo se fija | Estado |
|---|---|---|---|
| C1 | Drawdown máximo tolerado de la cartera simulada | Decisión de riesgo de Sergio, no se deriva de los datos | PENDIENTE |
| C2 | Pérdida diaria/semanal máxima (pausa de señales) | Decisión de riesgo de Sergio | PENDIENTE |
| C3 | ECE y Brier máximos | Referencia: no peor que el baseline calibrado, fijado antes del test | PENDIENTE |
| C4 | Mínimo de señales independientes en test | Cálculo de potencia con la varianza observada en validación, no un número redondo | PENDIENTE |
| C5 | Mejora mínima neta sobre baseline y sobre Buy & Hold | Límite inferior del intervalo de confianza por encima de 0 | PENDIENTE |
| C6 | Expectativa neta mínima por operación | Mayor que 0 con intervalo; margen para el coste de ejecutar a mano | PENDIENTE |
| C7 | Costes: comisiones maker/taker, spread, slippage | Tarifas oficiales de Bitvavo para tu tier (no se asumen), spread medido en libro público, slippage conservador derivado de spread y profundidad medidos | PENDIENTE |
| C8 | Parámetros de estrategia: `min_edge_net`, `umbral_alto`, `umbral_bajo`, `max_tail_loss`, dispersión máxima, cooldown, tamaño por operación, % máximo de cartera, tiempo máximo, stop, take-profit | Se eligen con el bucle interno de §7.5, nunca sobre el test | PENDIENTE |
| C9 | Reglas de régimen (§7.2): definiciones y umbrales de tendencia y volatilidad | Definidos antes de evaluar; sin ajustar sobre resultados | PENDIENTE |
| C10 | Calidad de datos: N desviaciones para vela anómala, huecos y desfase máximos | Calibrados sobre el histórico limpio del proveedor | PENDIENTE |
| C11 | Model Health Monitor: ventana, umbrales de `WARNING` y `BLOCKED`, ventana de recuperación | Derivados de la variabilidad observada en validación | PENDIENTE |
| C12 | Estabilidad por régimen: mínimo de muestras por régimen y variación permitida | Según muestras disponibles por régimen; los regímenes extremos pueden no tener suficientes | PENDIENTE |
| C13 | Duración mínima del paper en vivo y mínimo de señales | Debe satisfacer C4; las 4–8 semanas de §9 son orientativas | PENDIENTE |
| C14 | Correlación: umbral y límite de exposición agregada | A partir de la correlación móvil medida entre pares | PENDIENTE |

**Congelación** (determinista y auditable):
- Los valores viven en `trading-criteria.v1.json`, validado con un esquema Zod estricto.
- El runner de backtest **se niega a ejecutarse** si algún parámetro sigue en `PENDIENTE`, o si el hash del fichero difiere del hash congelado.
- Cambiar un criterio crea `v2` y exige un tramo de evaluación nuevo, porque el anterior ya se ha visto.

### 7.9 Pruebas de seguridad (CI)
Objetivo: demostrar que Pepper **no puede** ejecutar órdenes reales y que no hay credenciales privadas de trading. La fase 2 no se cierra si alguna falla.
1. **Análisis estático**: falla si aparece código que llame a endpoints privados o autenticados del exchange (órdenes, balance, retiradas, cuenta) o que construya cabeceras/firmas de autenticación del exchange. Lista de denegación mantenida en el repo.
2. **Escaneo de secretos** (pre-commit y CI): falla ante claves o secretos de exchange. Además, el validador de config (Zod estricto) rechaza al arrancar cualquier variable de entorno de claves de trading.
3. **Cliente de mercado de solo lectura**: todo acceso al exchange pasa por un `PublicMarketDataClient` que solo expone consulta de velas, libro y ticker. Test que comprueba que cualquier petición que no sea GET a una ruta pública de la allowlist lanza error. Si se usa `ccxt`, se instancia sin `apiKey`/`secret` y detrás de ese wrapper; un test comprueba que no hay credenciales y que los métodos de creación de órdenes no son accesibles.
4. **Contrato del Broker**: test que enumera las implementaciones de `Broker` y falla si hay alguna distinta de `PaperBroker`.
5. **Frontera del LLM**: el esquema del Tool Orchestrator no contiene ninguna tool que cree órdenes. Tests con mensajes tipo "compra X ahora" o con inyección de instrucciones: el resultado es, como mucho, información, y nunca un `PaperOrder` ni una llamada al exchange originada por el LLM.
6. **Red**: el servicio de trading corre con salida de red limitada a los hosts de datos públicos. Un test de integración falla ante cualquier petición con cabeceras de autenticación.
7. **Dependencias**: auditoría del lockfile y lista de paquetes prohibidos (SDKs de trading con ejecución de órdenes).
8. **Propiedad del código**: `CODEOWNERS` sobre los módulos de broker y de acceso al exchange, para que cualquier cambio exija tu revisión.
9. **Comprobación manual**: la API key de Bitvavo de Sergio, si existe, no está en el servidor doméstico ni en el repositorio.

## 8. Integración con Pepper

- Intents nuevos: `trading_status`, `trading_pause/resume`, `explain_last_signal`, `trading_report`, `trading_model_health`.
- Autonomía (tabla de Policy Layer): consultar estado → automática; pausar → automática; **reanudar o cambiar parámetros → siempre confirma**. Pepper nunca opera.
- Alerta de señal para operación manual: par, precio, `p_up`, rango p10–p90, motivo y stop sugerido.
- Planning Engine: resumen diario (P&L, señales, posiciones) y alertas por señal, pausa de señales y estado del modelo.
- **El LLM no interviene en decisiones de trading.** Solo redacta explicaciones a partir de datos estructurados ya calculados por los motores deterministas. No emite órdenes, no modifica parámetros y no puede reactivar un modelo bloqueado. El Tool Orchestrator no expone ninguna tool que cree órdenes (§7.9).
- Avisos obligatorios de `BLOCKED` y de salida/stop de posiciones abiertas (§7.6).

### 8.1 Dashboard de trading (solo lectura)
Especificación de la interfaz. Primero como **API de solo lectura** (`GET /api/trading/*`) y comandos de Telegram, en línea con el alcance actual de backend; la interfaz web se construye cuando se retome el frontend. Sin botones de operar ni de ejecutar nada.

| Bloque | Contenido |
|---|---|
| Capital virtual | Equity de la cartera simulada y su curva en el tiempo |
| Resultado | P&L neto de costes, realizado y no realizado |
| Riesgo | Drawdown actual y máximo frente al límite C1; exposición agregada y correlación |
| Operaciones | Tabla con entrada, salida, costes, motivo y resultado |
| Estadísticas | Win rate y expectancy neta por operación, con intervalo |
| Señales | Activas, caducadas y **descartadas con su motivo** (`reason_codes`) |
| Calibración | Diagrama de fiabilidad, Brier y ECE por ventana |
| Estado del modelo | `HEALTHY` / `WARNING` / `BLOCKED` con las dimensiones que fallan |
| Comparación | Kronos frente a baseline y frente a Buy & Hold (BTC y cartera equiponderada), con los mismos costes |
| Filtros | Por par, horizonte, régimen, `config_version` y `model_version` |

Reglas de presentación:
- Se distingue siempre entre **backtest**, **paper en vivo** y **señales seguidas manualmente**.
- Aviso fijo y visible: "La rentabilidad histórica no garantiza resultados futuros".
- Toda cifra va con su intervalo o muestra mínima; sin ella se muestra "datos insuficientes".

## 9. Plan por fases

| Fase | Contenido | Criterio para pasar |
|---|---|---|
| **0 — Spike** (1–2 días) | Script Python: Kronos-small + velas de 1 par, 100 trayectorias, gráfica. Medir tiempo en la 4060. Registra seed y trayectorias de cada predicción desde el primer día | Corre estable y rápido |
| **1 — Backtest honesto** | Forecast y Strategy Engine separados (§6). Walk-forward anidado con purga y hold-out (§7.5), costes conservadores (§7.3), Kronos vs baseline vs Buy & Hold con las mismas reglas, calidad de datos y calibración (§7.1), régimen (§7.2). Horizonte de 24 h; comparación de 4/8/12 h como experimento aparte (§4). **`trading-criteria.v1.json` congelado antes de empezar (§7.8)** | Cumplir §7.4 en backtest. Si no, parar o cambiar enfoque |
| **2 — Servicio + persistencia** | FastAPI, tablas Prisma, jobs BullMQ, `Broker` + PaperBroker, Decision Log append-only (§7.7), Model Health Monitor (§7.6), **pruebas de seguridad §7.9** | Tests (Vitest) de reglas, idempotencia, stale-data y reproducibilidad de decisiones; **todas las pruebas de §7.9 en verde** |
| **3 — Paper en vivo** | Cartera demo; duración y mínimo de señales según C13; Telegram informando | Cumplir §7.4 incluyendo coherencia con el backtest |
| **4 — Pepper + dashboard** | Intents, alertas, informes, API de solo lectura del dashboard (§8.1) | Funciona en el flujo actual sin romper `assistant-reliability.test.ts`; el LLM no puede originar ninguna orden |
| **5 — Operación manual (opcional)** | Pepper envía la señal; tú decides y ejecutas en Bitvavo con capital que puedas perder; registras si la seguiste (para medir) | Solo si fase 3 cumple y tú decides |

## 10. Riesgos y expectativas honestas

- Predecir cripto a 24 h es muy difícil. Una distribución "93/100 sube" **no es una probabilidad real** salvo que se compruebe la calibración (fase 1). Los modelos de este tipo pueden verse bien en gráficas y dar poco tras comisiones.
- **La rentabilidad histórica, ya sea de backtest o de paper trading, no garantiza resultados futuros.** Los mercados cambian de régimen y un modelo que funcionó puede dejar de hacerlo (de ahí el Model Health Monitor).
- Backtest ≠ futuro: cuidado con fuga de datos (lookahead), solapamiento de etiquetas, sobreajuste de umbrales, supervivencia de pares y posible contaminación del preentrenamiento de Kronos (§7.5).
- Operar a mano añade retraso y errores de ejecución que el simulador no ve; por eso se registra el seguimiento real de cada señal.
- Esto no es asesoramiento financiero; la decisión de operar en real es tuya.
- **Fiscalidad (España)**: cada venta o permuta de cripto puede generar ganancia/pérdida patrimonial. Un bot que opera mucho genera muchas operaciones: guardar un registro exportable de cada una desde el principio. Revisar con un gestor cuestiones como el modelo 721 (exchanges extranjeros).

## 11. Decisiones pendientes

1. **Parámetros C1–C14 de §7.8**: todos pendientes; deben definirse y congelarse antes de la fase 1. Los de riesgo (C1, C2) son decisión tuya.
2. Pares iniciales (propuesta: BTC, ETH y uno más).
3. Capital de la cartera demo.
4. ¿Servicio Python en el mismo Compose y en el portátil con GPU, o CPU?
5. Comprobar el rango temporal y los activos del preentrenamiento de Kronos (§7.5).
6. Tarifas de Bitvavo aplicables a tu tier (C7).
7. Qué horizontes (4/8/12 h) se comparan, si alguno, tras terminar el backtest de 24 h.
8. (Resuelto) Solo paper trading y, después, operación manual por Sergio.
9. (Resuelto) Timeframe inicial 1 h y horizonte de producción 24 h.

## 12. Historial de versiones

- v1: propuesta inicial a partir del vídeo (Kronos-small sobre Bitvavo).
- v2: solo paper trading y operación manual; sin claves de trading.
- v3: protecciones estadísticas, régimen de mercado, PaperBroker realista y condiciones de aprobación (§7.1–7.4).
- v4: separación Forecast/Strategy Engine, walk-forward anidado, Model Health Monitor, auditoría completa, comparación de horizontes, dashboard, criterios cuantitativos congelables y pruebas de seguridad (§6, §7.5–7.9, §8.1).
