# EPIC Gestión de Métricas y Analítica Ágil — Clean Architecture v1.0.0

Plataforma corporativa de alta fidelidad para la auditoría, trazabilidad y analítica de rendimiento de Sprints de ingeniería a partir de exportaciones CSV de ClickUp. Diseñada bajo los principios rigurosos de **Clean Architecture** con **Vue.js 3**, **Vite**, **Pinia (`shallowRef` + `LRUCache(50)`)**, **Web Workers (`Comlink`)**, **Compresión LZW (~88%)**, **Apache ECharts (`echarts/core` + `charts/EpicEChart.vue`)**, **Firebase Authentication (`@epicapp.io`)**, **Google Cloud Firestore**, **Resumen Ejecutivo Semanal del Portafolio**, **Calidad QA Profunda** y **Copiloto Agile EPIC** con narración hablada multimodal sincronizada (`Web Speech Synthesis` + `Stitch Neon Waves`).

---

## 1. Visión General, Entorno Activo y Reglas del Sistema

EPIC centraliza la salud operativa, velocidad de entrega, cuellos de botella y trazabilidad de los equipos técnicos (**Backend Core**, **Blockchain**, **App Mobile**, **App Web** y **Dinacode**). Opera sobre una interfaz ejecutiva oscura (`#0B0F17` / `#111827`) con acentos lima (`#BEF264`) y cian (`#22D3EE`).

### Entorno Activo de Firebase y Control de Versiones

| Parámetro de Infraestructura | Configuración Oficial Activa | Detalle y Propósito Operativo |
| :--- | :--- | :--- |
| **Proyecto Cloud Firebase** | `metricasv3-d6c3a` | Proyecto unificado en Google Cloud y `.firebaserc` (`default`, `dev`, `prod`). |
| **Hosting URL Oficial** | [`https://metricasv3-d6c3a.web.app`](https://metricasv3-d6c3a.web.app) | URL de acceso productivo y auditoría directiva en tiempo real. |
| **Rama Git de Trabajo** | `desarrollo` | Rama activa de desarrollo continuo, validación de paridad y despliegues oficiales. |
| **Autenticación Corporativa** | Dominio `@epicapp.io` | Firebase Auth con bypass local 100% en memoria para el backdoor administrativo `admin@epicapp.io`. |
| **Base de Datos NoSQL** | Google Cloud Firestore | Persistencia en la nube con soporte de sincronización reactiva, auto-siembra y transacciones en lote. |

### Stack Tecnológico y Librerías del Sistema

| Librería / Tecnología | Versión | Qué hace en el sistema |
| :--- | :---: | :--- |
| **`vue`** | `^3.5.13` | Framework frontend principal (Vue 3 Composition API `<script setup>`). Construye toda la interfaz reactiva, protege listas grandes de tareas con `shallowRef` y monta modales/tooltips en `<Teleport to="body">`. |
| **`vue-router`** | `^4.5.0` | Enrutador SPA sin recarga entre Login, Portafolios, Sprints por Producto, Tablero Bento, Estudio `/crear-kpi` y Panel de Usuarios, con guardianes de sesión corporativa `@epicapp.io`. |
| **`pinia`** | `^3.0.1` | Gestión global de estado reactivo (stores de Sprints, Portafolios, Áreas, Usuarios, Autenticación, Esquema CSV y Métricas Dinámicas) con soporte de *Optimistic UI* a `0 ms`. |
| **`tailwindcss`** + **`@tailwindcss/vite`** | `^4.0.9` | Framework CSS *utility-first* (v4) integrado directamente en Vite para todo el diseño oscuro corporativo (`#0B0F17`, acentos `#BEF264` y `#22D3EE`), grillas Bento y tipografía `tabular-nums`. |
| **`vite`** + **`@vitejs/plugin-vue`** | `^6.2.0` / `^5.2.1` | Servidor de desarrollo instantáneo (ESM + HMR), compilador de componentes `.vue`, empaquetador del Web Worker y generador del build de producción (`/dist`). |
| **`lucide-vue-next`** | `^1.0.0` | Catálogo de iconografía SVG vectorial ligera (*tree-shakable*) usada en todos los botones, tarjetas KPI, modales, badges y navegación (33 archivos en `src/`). |
| **`papaparse`** | `^5.7.0` | Motor de parseo CSV (RFC-4180) para leer exportaciones de ClickUp (*Solo Visibles* y *Todas las Columnas*) soportando cabeceras, BOM UTF-8 y descripciones/comentarios multilínea entrecomillados. |
| **`comlink`** | `^4.4.2` | Puente RPC para Web Workers (`MetricsEngine.worker.js`). Permite ejecutar la ingesta CSV y el cálculo de los KPIs en segundo plano como promesas normales sin congelar la pantalla. |
| **`lz-string`** | `^1.5.0` | Compresión LZW (~88% de ahorro). Empaqueta cada Sprint en **UTF-16** para caché instantáneo en `localStorage` y en **Base64** para almacenarlo en Firestore bajo el límite de `1 MiB`. |
| **`lodash-es`** | `^4.18.1` | Utilidades funcionales modulares con *tree-shaking* para sanitización de filas (`omit` para podar `Due Date`) y operaciones de agregación (`meanBy`, `round`) en motores KPI y servicio ejecutivo semanal. |
| **`echarts`** | `^6.1.0` | Motor principal de visualización de datos (**Apache ECharts** modular `echarts/core` con *tree-shaking* en `echartsKit.js` + wrapper nativo `charts/EpicEChart.vue` con `ResizeObserver` y `replaceMerge`). Renderiza gráficas interactivas de Dona, Barras y Área con temas corporativos y resaltado bidireccional (reemplazó por completo a `vue-echarts`, `apexcharts` y `chart.js`). |
| **`firebase`** (SDK Web v11) | `^11.10.0` | Integración Cloud en cliente: **Auth** (`@epicapp.io`), **Cloud Firestore** (`onSnapshot`, `writeBatch`), **Analytics**, invocación de **Cloud Functions** y despliegue en **Firebase Hosting**. |
| **`firebase-functions`** + **`firebase-admin`** | `^6.1.0` / `^12.7.0` | Backend Serverless (Node.js 20 en `functions/index.js`) con privilegios administrativos para dar de baja cuentas de forma definitiva en Firebase Authentication y Firestore (`deleteCorporateAuthUser`). |
| **Node.js Test Runner (`node --test`)** | Nativo (Node 20+) | Suite de pruebas unitarias e integración sin dependencias externas (`npm run test` → `node --test tests/*.test.js`), cubriendo paridad dual, calidad QA, resumen ejecutivo semanal, protección de identidad y cachés. |

#### APIs Nativas del Navegador y Motores Cero-Dependencias

| Tecnología / Motor Nativo | Qué hace en el sistema |
| :--- | :--- |
| **Web Workers API** | Ejecuta fuera del hilo UI el parseo de CSVs y los cálculos analíticos para sostener fluidez a 60 FPS. |
| **Motor Gráfico Único (`charts/EpicEChart.vue` + `echartsKit.js`)** | Único motor visual oficial sobre `echarts/core` (`buildClassicSolidPieSeries` + `buildSliceInteractiveChartOption`) reutilizado en Bento, Calidad QA y `PortfolioFlowDonut.vue`: dona limpia sin bordes oscuros (`borderWidth: 0`, `padAngle: 2`, centro despejado, `radius: ['38%', '56%']`), líneas guía coloreadas por tajada con etiquetas en 2 líneas (`minShowLabelAngle: 0`), vistas `Torta \| Barras \| Área`, unidades `% \| Cant. \| Días`, chips compactos, `↻ Reset` y tooltip oscuro flotante. |
| **`<Teleport to="body">` + `PortfolioFixedTooltip.vue`** | Sistema global de tooltips ejecutivos oscuros inmunes a `overflow` con soporte *Hover + Click-to-Pin* (`pinned`), exclusión mutua reactiva y cierre por clic externo o `Escape`. |
| **Exportador Nativo Excel (`.xls`) y PDF 1.4** | Genera libros SpreadsheetML UTF-8 y PDFs binarios A4 horizontales con enlaces clicables a ClickUp (`appWebMonthlyAuditExporter.js`, exclusivo App Web) sin librerías pesadas externas. |
| **Web Speech API (`speechSynthesis`)** | Locución hablada sincronizada palabra por palabra del Copiloto Agile EPIC (`EpicCopilotAgent.vue`). |
| **SVG Nativo + `requestAnimationFrame` (FLIP)** | Gráficos de tubos de carga, sparklines, ondas *Stitch Neon Waves* y **Drag & Drop físico a 60 FPS** sin librerías DnD externas. |
| **`localStorage`, `IndexedDB` y `LRUCache(50)`** | Caché multinivel en el navegador para rehidratación instantánea (`0 ms`), orden personalizado de tarjetas y respaldo offline. |

### Reglas Medulares

> [!IMPORTANT]
> Toda ingesta, cálculo analítico o visualización en la plataforma debe cumplir estrictamente estas 7 reglas invariantes:

1. **Paridad Dual Absoluta $\Delta = 0$ (`Solo Columnas Visibles` vs `Todas las Columnas`):**
   El sistema garantiza paridad matemática exacta entre la exportación corta (`Solo Columnas Visibles`, ~14-22 columnas) y la exportación extendida (`Todas las Columnas`, $\ge 28$ columnas o con `Date Created` + `Date Closed`). Ambas exportaciones producen exactamente los mismos KPIs de negocio: Total Tareas, Total Bugs, HUs, Épicas, % Avance General, % Listo para Entregar, Valor Limpio y Tiempo Real de Construcción.

2. **Escala Oficial de Progreso (`OFFICIAL_STATUS_PROGRESS_SCALE`):**
   El avance no se calcula por porcentajes arbitrarios. Se rige por la escala normativa:
   - `PR Aprobado` = **70%**
   - `Listo para QA` / `En QA` = **90%**
   - `Aprobado` / `Closed` = **100%**
   - Estados intermedios (`In Progress`, `En Desarrollo`) se ponderan según la definición de flujo del squad.

3. **Aislamiento Estricto de Horas (`Time Logged`) Exclusivo para `App Web` (ID 004):**
   El cómputo, auditoría y consolidación de horas invertidas opera exclusivamente bajo el motor puro en memoria `appWebHoursConsolidator.js` (sincronizado con `consolidateHierarchyAndAppWebHours` en `CsvIngestionAdapter.js`) para la célula **`App Web`** (`isAppWebSquad === true`). Rige la política de **Cero Doble Conteo**: en ClickUp, la columna `Time Logged` de Épicas y padres refleja únicamente sus horas propias directas, mientras que el subtotal con hijas viene aparte en `Time Logged Rolled Up`; por ello el motor preserva íntegro `Time Logged` propio sin restar subtareas ni sumar `Time Logged Rolled Up`, deduplica por `Task ID` calculando horas netas y carry-over cronológico entre sprints, ordena meses descendentemente (`YYYY-MM`), unifica la barra `Corte del Sprint` con su modal auditor mensual aislado y habilita la comparativa horaria multi-sprint. En **Backend Core**, **Blockchain**, **App Mobile** y **Dinacode / SAE**, todas las métricas, tarjetas, filtros y bloques comparativos de horas permanecen 100% ocultos e inactivados (`effectiveTimeLoggedMinutes = 0`).

4. **Candado `SIN_DATOS_CSV` para Gobernanza y Merge Requests:**
   Si la exportación CSV no contiene columnas de gobernanza (`Aprobador MR`, `Estado MR`), el sistema bloquea cualquier falso positivo (como mostrar *“MR al 100%”*) y emite el estado normativo `SIN_DATOS_CSV` (*“MR sin datos en este corte”*).

5. **Aislamiento de Incongruencias Fuera del Denominador:**
   Las tareas que pertenezcan a tableros externos, que carezcan de clasificación válida o que estén fuera del ciclo del sprint se aíslan en la categoría **Incongruencias**. Jamás alteran el denominador del cálculo del 100% de velocidad ni la entrega del sprint.

6. **Tiempo Real de Construcción Basado en Fechas de Ingeniería:**
   El tiempo de desarrollo se computa exclusivamente a partir de `Start Date` y `Fecha de Fin DES` en días calendario UTC. Se descarta terminantemente `Due Date` como métrica de esfuerzo para evitar distorsiones causadas por fechas límite administrativas.

7. **Detección Jerárquica de Squad, Alerta Multi-Lista y Sincronización Bidireccional de Usuarios:**
   - **Jerarquía de Detección de Squad (Tolerante a QA):** Prioriza el nombre explícito del archivo CSV (Prioridad 1) y las listas de producto por encima de `QA` (`QA - App Web` → `App Web`, ignorando `Shared with me` y `hidden`, Prioridad 2), evaluando asignados como apoyo y degradando a `QA` únicamente como último recurso. El bloqueo rojo persiste estricto ante discrepancia real de Squad.
   - **Alerta Informativa No Bloqueante (ClickUp Multi-Lista):** Detecta filas provenientes de otros espacios o listas (`Space !== Desarrollo de Software`, carpetas `hidden`, listas `QA -` / `Shared with me`) desplegando en la misma fila superior de `<CsvSchemaBadge />` una píldora ámbar compacta no bloqueante (`⚠ Anidado: N/Total · K ruta(s)`) con popover de rutas (`Space › Folder › List`) e ícono explicativo `ⓘ`.
   - **Aislamiento Estricto CSV-Only y Sincronización Fiel de Asignados:** Los desarrolladores y métricas individuales en cada Sprint se construyen al 100% desde la columna `Assignee` real del CSV (sin heredar asignados sintéticos `assigneeInherited` desde padres/épicas, sin mezclar registros de otros stores/seeds, excluyendo al `Aprobador MR` como ejecutor en tareas co-asignadas y omitiendo Épicas contenedoras sin trabajo ni horas propias). En el Panel de Usuarios se registran únicamente los colaboradores reales descubiertos en el CSV con iniciales neutras sin avatares automáticos ficticios.

---

## 🧠 Motor, Cerebro de Ingesta CSV y Blindaje de Datos

### ⚙️ Arquitectura del Motor, Cerebro e Ingesta CSV (Pipeline PapaParse)

Todos los Portafolios y Squads del sistema (**Backend Core**, **Blockchain**, **App Mobile**, **App Web**, **SAE** y **Epic 2.0 Dinacode**) atraviesan un único embudo transversal en memoria antes de comprimir datos en `localStorage`/Firestore o alimentar los motores de KPIs. Esta tubería combina el tokenizador léxico **`PapaParse`** con una aduana de integridad estructural que bloquea de forma estricta exportaciones aplastadas o desplazadas desde Excel, filtra filas desplazadas puntuales y frena archivos corruptos en `0 ms`:

| Componente / Archivo | Rol en el Motor ("Cerebro") | Cómo funciona e interactúa con PapaParse |
| :--- | :--- | :--- |
| **`papaparse`** (`^5.7.0` — librería npm) | **Tokenizador Léxico RFC-4180** | Recibe el string o `Blob` del `.csv` (`header: true`, `skipEmptyLines: 'greedy'`, `transformHeader`) y entrega la matriz cruda `parsedResult.data`, las cabeceras detectadas en `parsedResult.meta.fields` y la bitácora de errores léxicos en `parsedResult.errors` (`Quotes` / `MissingQuotes` y `FieldMismatch` / `TooManyFields` / `TooFewFields` con índice de fila). |
| **`src/domain/schema/clickupSchemaConstants.js`** | **Aduana de Esquema y ADN Mínimo** | Define `CSV_CORRUPTION_CODES`, `isValidClickUpTaskIdFormat`, `inspectCoreClickUpColumns` y `validateCsvIntegrity(parsedResult)`. Inspecciona la salida de `PapaParse` verificando el ADN obligatorio de ClickUp (`Task ID`, `Task Name`, `Status`), detecta columnas colapsadas en 1 solo campo por Excel (`CORRUPT_COLLAPSED_COLUMNS`), detecta cabeceras fantasma (`""`, `_1`) o errores `FieldMismatch` por corrimiento horizontal post-`Task Content` (`CORRUPT_SHIFTED_COLUMNS`), comillas sin cerrar o truncamiento EOF, y clasifica el corte en `SOLO_VISIBLES` vs `TODAS_LAS_COLUMNAS`. |
| **`src/infrastructure/csv/csvIngestionValidator.js`** | **Validador Pre-Ingesta y Mapeador de Corrupción** | Ejecuta `analyzeCsvPreIngestion(rawCsvText)` en memoria antes de tocar los stores. Invoca `Papa.parse`, escanea comillas multilínea desbalanceadas (`detectUnclosedMultilineQuotes`), audita la integridad semántica de columnas ancla posteriores a `Task Content` (`Priority`, `Assignee`, fechas nativas de ClickUp —incluyendo formatos largos con ordinales y zona horaria como `Monday, September 14th 2026...`— y tiempos en `evaluateRowStructuralCorruption`), bloqueando el archivo si existe contaminación estructural (`CORRUPT_SHIFTED_COLUMNS`) o purgando filas puntuales dañadas, deduplica `Task ID` repetidos (`mergeDuplicateTaskRowInMemory`), calcula la diferencia de tareas contra cortes previos y emite `ingestionAudit` (o el diagnóstico bloqueado `buildBlockedCorruptIngestionAudit` con `0` heurísticas falsas). |
| **`src/infrastructure/csv/CsvIngestionAdapter.js`** | **Orquestador de Sanitización y Conciliador Semanal** | Ejecuta `parseAndPruneCsv` y `processParsedCsvResult` dentro del Web Worker (`MetricsEngine.worker.js`). Aplica `sanitizeAndPruneClickUpRow` (poda administrativa de `Due Date`, normalización de `Status`, `Assignee` y `Task Type`), aplica la purga quirúrgica de filas corruptas, bloquea archivos con desplazamiento horizontal masivo, deduplica por `Task ID`, exige `officialSprintRows.length > 0`, y en actualizaciones ejecuta `reconcileAndMergeWeeklyCsvRows` respetando la decisión explícita sobre tareas ausentes (`removeMissingPreviousTasks`). |
| **`src/domain/schema/taskHierarchy.js`** | **Motor de Jerarquía Ágil y Aislamiento de Squad** | Recibe de `CsvIngestionAdapter` y `csvIngestionValidator` las filas ya sanitizadas (`enrichRowsWithHierarchy`), reconstruye en 2 fases el árbol Padre/Hija (`Parent ID` / `Subtask ID's`), clasifica Épicas, Historias, Tareas Técnicas y Bugs, y aísla tareas infiltradas de otros Squads fuera del denominador oficial del Sprint. |
| **`src/presentation/components/SprintModal.vue`** | **Compuerta UI, Semáforo de Lote y Matriz Comparativa** | Consume `analyzeCsvPreIngestion` para renderizar el **Validador Pre-Ingesta Widescreen** (1 archivo) y la **Validación de Lote CSV** (2+ archivos) basada en **Tarjetas Fijas Semáforo** (sin desplegables) con **Nombre Completo del Sprint + Fechas en solo lectura (`readonly`)**. Cada tarjeta válida expone un resumen en 1 línea (Desarrolladores, Estados, Jerarquía y cobertura de los 15 campos), mientras cada tarjeta corrupta muestra su causa fija en 1 línea con `Válidas: 0/X`. Incluye un botón **`Comparar los 15 Campos (Lado a Lado)`** para auditar todos los Sprints del lote en tabla, limpieza masiva **`Quitar N corrupto(s) en 1 clic`** y el selector de decisión explícita ante baja de tareas al actualizar un Sprint. |

---

### 🛡️ Reglas de Validación e Ingesta de Archivos Corruptos

Esta aduana transversal intercepta manipulaciones manuales, guardados defectuosos desde Excel o descargas incompletas por microcortes de red antes de que puedan contaminar KPIs, comparativas o consolidados mensuales:

| Regla y Severidad | ¿Cómo luce o se genera el CSV dañado? | Respuesta Automática del Sistema |
| :--- | :--- | :--- |
| **Regla 1 — Columnas Aplastadas o Desplazadas por Excel**<br>`🔴 Bloqueo Estricto Directo` | Al abrir un CSV de ClickUp en Excel en español, editar o borrar filas y guardar, Excel aplasta toda la fila en 1 sola columna entrecomillada (`1 campo`) o rompe los saltos de línea y comas internas de `Task Content`, desplazando las columnas hacia la derecha (generando `46+` campos, cabeceras vacías `""` / `_1` y empujando textos a `Priority` o prioridades como `"High"` dentro de `Assignee`). | **Bloqueo inmediato sin auto-reparación (`CORRUPT_COLLAPSED_COLUMNS` / `CORRUPT_SHIFTED_COLUMNS`)** con `Válidas: 0/X`, `0/15 campos clave` y botón deshabilitado. Valida semánticamente las columnas posteriores a `Task Content` (`Priority`, `Assignee`, fechas nativas de ClickUp —incluyendo formatos largos en inglés/español— y tiempos) para impedir falsos positivos en CSVs sanos y frenar valores desplazados que crearían desarrolladores fantasma (como `"High"`) o distorsionarían horas. |
| **Regla 2 — Falta del ADN Mínimo o Cabecera Destruida**<br>`🔴 Bloqueo` | Se borró por accidente la fila 1 de títulos al editar el archivo, se subió un CSV ajeno a ClickUp, o se eliminó cualquiera de las **3 columnas estructurales obligatorias**: **`Task ID`**, **`Task Name`** o **`Status`**. *(Las demás columnas opcionales conservan su advertencia amarilla normal).* | Bloquea como `CORRUPT_MISSING_CORE_HEADERS`, desactiva toda heurística de tipos (`0` HUs, `0` Bugs, `0` Épicas) e informa en el banner rojo exactamente cuál de las 3 columnas base falta o si la fila 1 de encabezados fue destruida. |
| **Regla 3 — Corte Abrupto por Timeout o Comillas Rotas**<br>`🔴 Bloqueo` | Un microcorte de internet al exportar desde ClickUp o borrar a mano media tarea con comentarios multilínea deja comillas dobles abiertas sin cerrar (`MissingQuotes` / comillas impares) o trunca abruptamente la última fila en EOF con menos columnas que la cabecera. | Evalúa `detectUnclosedMultilineQuotes` y los errores estructurales de `PapaParse`, bloqueando como `CORRUPT_BROKEN_QUOTES_OR_EOF` e indicando la línea exacta: *"Descarga incompleta o estructura CSV rota cerca de la línea #X"*. |
| **Regla 4 — Sprint Fantasma (0 Tareas Válidas) y Purga de Fallback**<br>`🔴 Bloqueo` | El archivo conserva cabeceras válidas pero trae `0` filas de datos, o el `100%` de sus registros carece de identidad/estado válidos (`DATA_INCONCLUSA`). | Exige `officialSprintRows.length > 0` en pre-ingesta y worker (bloqueando como `CORRUPT_EMPTY_VALID_TASKS`). Además, en `appWebHoursConsolidator.js` (`resolveSprintRows`) retorna estrictamente `validRows` sin fallback a `rawRows`, impidiendo que Sprints vacíos pinten `0h 0m · Sin responsable` o secuestren el mes activo. |
| **Regla 5 — Filas Puntuales Desplazadas o Basura Intermedia**<br>`🟡 Purga Quirúrgica` | El CSV general es sano (`officialSprintRows.length > 0`), pero 1 o más líneas intermedias tienen columnas corridas por un salto de línea mal editado (ej. un fragmento de comentario cayó en `Task ID`, o falta `Task Name` / `Status`, o `Status` contiene una URL/fecha desplazada). | Clasifica esas líneas como `ROW_CORRUPT_SHIFTED`, las excluye al **100%** de `prunedRows`, KPIs, horas, conteos y persistencia, y muestra la pastilla ámbar desplegable `⚠ X filas corruptas omitidas (líneas #14, #39)` con el detalle por línea. |
| **Regla 6 — Tareas Duplicadas por Manipulación Manual**<br>`🟡 Deduplicación` | Al copiar/pegar o editar manualmente el CSV se duplicaron filas repitiendo el mismo `Task ID` dentro del mismo archivo. | Consolida en memoria (`mergeDuplicateTaskRowInMemory`) conservando **1 sola instancia válida por `Task ID`** para no inflar conteos de tareas ni horas, mostrando el aviso `⚠ X Task ID duplicados consolidados`. |
| **Regla 7 — Pérdida de Tareas al Actualizar un Sprint Existente**<br>`🔵 Decisión Explícita` | El CSV es sano, pero al subirlo sobre un Sprint ya creado trae menos `Task ID` que la versión guardada (descarga parcial, filtro activo en ClickUp o baja manual intencional de filas). | Detecta cuántos `Task ID` previos faltan y muestra en `SprintModal.vue` un selector explícito con 2 opciones:<br>1. **`Mantener X tareas anteriores (Corte parcial / Seguro)`** *(por defecto)*.<br>2. **`Eliminar las X tareas ausentes (Reemplazar lista)`** *(aplica la baja real)*. |

---

## 2. Arquitectura Limpia (Clean Architecture) y Guía Visual de Colores

El repositorio implementa una estricta separación de responsabilidades en capas concéntricas donde las capas internas no conocen a las capas externas:

```
                    ┌─────────────────────────────────────────┐
                    │       PRESENTATION (Vistas / UI)        │
                    │   ┌─────────────────────────────────┐   │
                    │   │   APPLICATION (Orquestación)    │   │
                    │   │   ┌─────────────────────────┐   │   │
                    │   │   │     DOMAIN (Reglas)     │   │   │
                    │   │   └─────────────────────────┘   │   │
                    │   │      ▲                   ▲      │   │
                    │   └──────┼───────────────────┼──────┘   │
                    │          │                   │          │
                    │   INFRASTRUCTURE          STATE         │
                    └──────────┴───────────────────┴──────────┘
```

### Guía Visual de Colores en el IDE (`Material Icon Theme`)

Para facilitar la navegación visual inmediata en VS Code / Cursor, las carpetas están mapeadas en `.vscode/settings.json` con los siguientes colores e íconos temáticos oficiales:

| Capa / Módulo | Carpeta en Proyecto | Color Asignado | Ícono Base | Responsabilidad en Clean Architecture |
| :--- | :--- | :--- | :--- | :--- |
| **Infraestructura** | `src/infrastructure/` | `red-600` | `server` | Adaptadores externos, APIs, Firebase y parseo de bajo nivel |
| └ Subcarpetas | `csv`, `firebase`, `repositories`, `compression`, `storage` | `orange-400` | `database` | Implementaciones concretas de persistencia, compresión y parseo CSV |
| **Presentación** | `src/presentation/` | `green-600` | `views` | Interfaz gráfica interactiva, vistas ejecutivas y modales |
| └ Subcarpetas | `views`, `components`, `sprints`, `layouts`, `router`, `stores`, `composables`, `charts` | `light-green-400` | `components` | Componentes visuales, motor gráfico único Apache ECharts (`charts/EpicEChart.vue` + `echartsKit.js`) y navegación |
| **Dominio** | `src/domain/` | `purple-500` | `core` | Núcleo del negocio sin dependencias externas (reglas puras, entidades) |
| └ Subcarpetas | `schema`, `entities`, `models`, `rules`, `recipes`, `constants` | `deep-purple-300` | `core` | Vocabularios de estado ClickUp, políticas de fechas y contratos de entidad |
| **Aplicación** | `src/application/` | `blue-600` | `app` | Motores de cálculo de KPIs ágiles, casos de uso y utilidades |
| └ Subcarpetas | `metrics`, `services`, `utils`, `useCases`, `dynamic-builder` | `light-blue-400` | `app` | Cálculo de los KPIs Bento, servicio ejecutivo semanal, sanitización de títulos y analítica |
| **Estado y Cachés** | `src/state/` | `amber-500` | `store` | Estado reactivo transversal, profiling de esquemas y caché $O(1)$ LRU |
| **Transversales** | `src/utils/`, `src/infrastructure/workers/`, `functions/`, `scripts/`, `tests/` | `cyan-600` | `utils` / `functions` / `scripts` | Auditor de paridad dual, Web Worker off-thread, Cloud Functions, scripts DEV y suite `node --test` |

---

## 3. Diagramas de Arquitectura (Mermaid)

### Diagrama 1: Capas y Módulos de Clean Architecture

```mermaid
flowchart TB
    subgraph PRESENTATION["PRESENTATION (Capa Verde: UI / Visualización)"]
        PV1["ProductSprintsView.vue<br/>(Subida en Lote / Comparador)"]
        PV2["SprintMetricsView.vue<br/>(Bento Grid / Métricas Dinámicas)"]
        PV3["UsersView.vue<br/>(Panel de Usuarios / Células)"]
        PV4["DashboardView.vue<br/>(Portafolios & Resumen Semanal)"]
        PC1["SprintModal.vue<br/>(Validador Pre-Ingesta + Alerta Squad)"]
        PC2["SprintParityVerdictModal.vue<br/>(Veredicto Inmediato Δ = 0)"]
        PC3["EpicCopilotAgent.vue<br/>(Copiloto Agile EPIC: Voz & Stitch Waves)"]
        PC4["MultiSprintComparisonModal.vue<br/>(Comparativa Multi-Sprint Paralela)"]
        PC5["SprintDeveloperCardsSection.vue<br/>(Fichas Dev + Apoyo Cruzado)"]
        PC6["DynamicCrossMetricBuilder.vue<br/>(Constructor Multidimensional)"]
        PC7["CsvSchemaBadge.vue<br/>(Cápsula Glassmorphism Tipo CSV)"]
        PC8["PortfolioWeeklySummaryModal.vue<br/>(Resumen Ejecutivo Semanal Global)"]
        PC9["charts/EpicEChart.vue + echartsKit.js<br/>(Motor Gráfico Único Apache ECharts)"]
        PST["presentation/stores/<br/>(sprintsStore, usersStore, portfolioStore)"]
    end

    subgraph STATE["STATE (Capa Ámbar: Estado Reactivo & Caché)"]
        ST1["useSchemaCatalogStore.js<br/>(Profiling de Esquema CSV & peek O(1))"]
        ST2["useDynamicMetricsStore.js<br/>(Fórmulas & Métricas Globales)"]
        ST3["useAuthStore.js<br/>(Sesión @epicapp.io)"]
        ST4["lruCacheHelper.js<br/>(LRU Cache de Capacidad 50)"]
    end

    subgraph APPLICATION["APPLICATION (Capa Azul: Motores de Cálculo & Orquestación)"]
        AO["MetricsEngineOrchestrator.js<br/>(Orquestador Central de Métricas)"]
        AC1["CoreAgileMetricsCalculatorPart1.js<br/>(Avance, Listo para Entregar, Valor Limpio)"]
        AC2["CoreAgileMetricsCalculatorPart2.js<br/>(Gobernanza MR, Frenos & Candados)"]
        AC3["bentoSprintAnalytics.js<br/>(7 KPIs Bento + Horas App Web)"]
        AC4["developerWorkload.js<br/>(Carga Dev & Apoyo Cruzado)"]
        AC5["appWebHoursConsolidator.js<br/>(Horas Netas, Carry-Over & Consolidado Mensual)"]
        AC6["BugQualityDeepIndicatorsCalculator.js<br/>(3 Indicadores Profundos Calidad QA)"]
        AS1["PortfolioWeeklyExecutiveService.js<br/>(Resumen Semanal & Snapshots < 4 KB)"]
        AU1["sprintTitleFormatter.js<br/>(Limpieza de Títulos & Datos Badge CSV)"]
        ADP["DynamicMetricPipeline.js<br/>(Motor de Agregación Multidimensional)"]
    end

    subgraph DOMAIN["DOMAIN (Capa Púrpura: Reglas Puras & Entidades)"]
        DE1["User.js / Sprint.js / Portfolio.js<br/>(Entidades Troncales)"]
        DS1["clickupStatusVocabulary.js<br/>(OFFICIAL_STATUS_PROGRESS_SCALE)"]
        DS2["clickupSchemaConstants.js<br/>(Aliases & Columnas Canónicas)"]
        DS3["dateResolutionPolicy.js<br/>(Fechas Start / Fin DES en UTC)"]
        DS4["taskHierarchy.js<br/>(HU, Bug, Task, Épica, Incongruencia)"]
        DS5["bugQualityFieldsDictionary.js<br/>(Diccionario 6 Campos QA ClickUp)"]
    end

    subgraph INFRASTRUCTURE["INFRASTRUCTURE (Capa Roja: Adaptadores & Persistencia)"]
        IC1["csvIngestionValidator.js<br/>(Validación Pre-Ingesta & Squad Mismatch)"]
        IC2["CsvIngestionAdapter.js<br/>(PapaParse, Normalización & Detección de Formato)"]
        IF1["FirestorePortfolioRepository.js<br/>(CRUD Seguro en Firestore)"]
        IF2["config.js<br/>(Lazy Init de Firestore & Auth)"]
        ICM["PayloadCompressionService.js<br/>(Compresión LZW ~88%)"]
        IW1["MetricsEngine.worker.js<br/>(Cómputo en Segundo Plano vía Comlink)"]
    end

    subgraph TRANSVERSAL["TRANSVERSALES (Capa Cian: Auditoría & Serverless)"]
        UT1["sprintParityComparator.js<br/>(Comparador Dual Δ = 0 & Sprints Gemelos)"]
        SF1["systemFlush.js<br/>(Limpiar Caché & Purgar Data)"]
        CF1["functions/index.js<br/>(Cloud Function deleteCorporateAuthUser)"]
    end

    %% Relaciones de dependencia limpia
    PRESENTATION --> APPLICATION
    PRESENTATION --> STATE
    PRESENTATION --> DOMAIN
    APPLICATION --> DOMAIN
    INFRASTRUCTURE --> DOMAIN
    INFRASTRUCTURE --> APPLICATION
    STATE --> DOMAIN
    TRANSVERSAL --> DOMAIN
    TRANSVERSAL --> INFRASTRUCTURE
```

---

### Diagrama 2: Flujo Integral de Ingesta, Conciliación y Renderizado

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Usuario / Gestor
    participant Modal as SprintModal.vue
    participant Validator as csvIngestionValidator.js
    participant Adapter as CsvIngestionAdapter.js
    participant SStore as sprintsStore.js
    participant UStore as usersStore.js
    participant Worker as MetricsEngine.worker.js
    participant Comp as sprintParityComparator.js
    participant VModal as SprintParityVerdictModal.vue
    participant UI as ProductSprintsView / Bento

    Dev->>Modal: Selecciona o arrastra 1 o más CSVs (ClickUp)
    Modal->>Validator: validateCsvPreIngestion(file, activeSquad)
    Note over Validator: Analiza columnas mínimas,<br/>rango de fechas y célula de origen
    alt CSV pertenece a otro Squad
        Validator-->>Modal: squadMismatchInfo (hasMismatch = true)
        Modal-->>Dev: Muestra Banner Rojo de Advertencia
        Dev->>Modal: Marca checkbox de confirmación obligatoria
    end
    Validator-->>Modal: Reporte de pre-ingesta exitoso

    Dev->>Modal: Clic en "Aceptar y Crear Sprint"
    Modal->>Adapter: parseCsv(content, formatDetection)
    Note over Adapter: Detecta: Solo Visibles vs Todas las Columnas.<br/>Normaliza campos e indexa por Task ID
    Adapter-->>SStore: Payload normalizado de tareas

    par Sincronización de Usuarios
        SStore->>UStore: syncUsersFromSprintCsv(tasks, squadId, sprintId)
        Note over UStore: Registra 100% personas distintas<br/>(dueños de Épicas, hijas, co-asignados, MR).<br/>Asigna iniciales neutras sin avatares.
    end
    par Cómputo Analítico Off-Thread
        SStore->>Worker: calculateAllSprintMetrics(tasks, sprintMetadata)
        Note over Worker: Ejecuta Part1, Part2, Bento<br/>y Workload fuera del hilo UI
        Worker-->>SStore: Métricas calculadas consolidadas
    end

    SStore->>Comp: findAndCompareTwinSprintReadOnly(newSprint, squadSprints)
    alt Existe Sprint Gemelo (>= 50% tareas compartidas)
        Comp-->>VModal: verdictSummary (Δ = 0 / isParityOk = true|false)
        VModal-->>Dev: Abre modal con veredicto Verde (OK) o Rojo (Alerta)
    end

    SStore-->>UI: Actualiza reactivamente la lista de Sprints
    Note over UI: Permanece en la pantalla actual del Portafolio<br/>(sin redirecciones automáticas forzadas)
```

---

## 4. Estructura de Directorios del Proyecto (Markdown Tree)

La estructura del código fuente refleja con precisión la segregación de responsabilidades de **Clean Architecture**, aislando reglas de dominio, casos de uso de aplicación, infraestructura externa y componentes de presentación:

```text
metricascorev1/
├── .env.development                  # Variables de entorno para desarrollo local
├── .env.example                      # Plantilla de variables de entorno requeridas
├── .env.production                   # Variables de entorno para despliegue productivo
├── .firebaserc                       # Configuración del proyecto en Firebase CLI
├── firebase.json                     # Reglas de enrutamiento SPA y hosting de Firebase
├── firestore.rules                   # Reglas de seguridad y control de acceso en Firestore
├── index.html                        # Punto de entrada HTML5 y viewport de la app
├── iniciar.ps1                       # Script PowerShell de inicio rápido (git pull, npm install, vite)
├── package.json                      # Manifiesto de dependencias npm y scripts de build/purga
├── vite.config.js                    # Configuración de compilación Vite (Vue, alias, proxy)
│
├── functions/                        # Cloud Functions de Firebase (Backend Serverless)
│   ├── index.js                      # Función deleteCorporateAuthUser (borrado seguro en Auth)
│   └── package.json                  # Dependencias del entorno Node.js de Firebase Functions
│
├── public/                           # Recursos multimedia y estáticos públicos
│   ├── idle.mp4                      # Video de la mascota en reposo (respiración continua)
│   └── talking.mp4                   # Video de la mascota hablando en locución activa
│
├── scripts/                          # Scripts CLI de inspección, auditoría y purga en Firestore
│   ├── analyze-backend-sprints.mjs   # Análisis de consistencia de sprints del squad Backend
│   ├── firestoreCleanup.mjs          # Limpieza controlada de documentos en Cloud Firestore
│   ├── inspect-backend-sprints.mjs   # Inspección diagnóstica de sprints almacenados
│   └── purge-production-data.mjs     # Purga selectiva en producción (--dry-run / --execute)
│
├── src/                              # Código fuente principal de la aplicación
│   ├── App.vue                       # Componente raíz y contenedor de enrutamiento
│   ├── firebase.js                   # Configuración del SDK de Firebase
│   ├── main.js                       # Montaje de Vue 3, Pinia, Vue Router y directivas globales
│   ├── style.css                     # Directivas Tailwind CSS y utilidades globales
│   │
│   ├── assets/                       # Logotipos corporativos y assets gráficos
│   │   ├── epic-logo.png             # Logotipo corporativo de EPIC
│   │   └── epic-mascot-fab.png       # Mascota 3D con canal alfa transparente para el FAB
│   │
│   ├── constants/                    # Constantes visuales transversales
│   │   └── accentConstants.js        # Paleta oficial de acentos neón cian/lima
│   │
│   ├── domain/                       # CAPA DE DOMINIO (Reglas puras, contratos y entidades)
│   │   ├── auth/
│   │   │   └── corporateAuthPolicy.js# Validación y restricción de dominio @epicapp.io
│   │   ├── constants/
│   │   │   └── sprintConstants.js    # Estados canónicos del ciclo de vida de Sprints
│   │   ├── entities/
│   │   │   ├── Metric.js             # Entidad de métrica analítica
│   │   │   ├── Portfolio.js          # Entidad de Portafolio / Squad técnico
│   │   │   ├── Sprint.js             # Entidad troncal de Sprint y metadatos
│   │   │   └── User.js               # Entidad de Usuario / Colaborador
│   │   ├── recipes/
│   │   │   └── CustomMetricRecipe.js # Contrato de recetas KPI, secciones destino (1..4), gráficas y PIN
│   │   └── schema/
│   │       ├── bugQualityFieldsDictionary.js # Diccionario de campos QA y severidad de origen ClickUp
│   │       ├── clickupSchemaConstants.js # Mapeo maestro de cabeceras CSV (15 visibles vs 46 todas)
│   │       ├── clickupStatusVocabulary.js# OFFICIAL_STATUS_PROGRESS_SCALE y estados base
│   │       ├── dateResolutionPolicy.js   # Regla temporal: Start Date y Fin DES en UTC
│   │       ├── developerOrdering.js      # Criterios de ordenamiento y jerarquía de desarrolladores
│   │       └── taskHierarchy.js          # Jerarquía de tareas (HU, Bug, Épica, Incongruencia)
│   │
│   ├── application/                  # CAPA DE APLICACIÓN (Casos de uso y motores analíticos)
│   │   ├── dynamic-builder/
│   │   │   ├── DynamicMetricPipeline.js  # Motor funcional O(N), paridad 15/46 cols y detección de origen
│   │   │   ├── kpiStudioCatalogAndDemo.js# Catálogo homologado ES, validador exacto y Demo desde Data 0
│   │   │   └── LocalMetricRecommendationEngine.js # Recomendaciones heurísticas de cruces
│   │   ├── metrics/
│   │   │   ├── appWebHoursConsolidator.js# Motor puro de horas netas, carry-over y consolidado mensual
│   │   │   ├── bentoSprintAnalytics.js   # Generador de datos de los KPIs fijos Bento Grid
│   │   │   ├── BugQualityDeepIndicatorsCalculator.js # Motor de indicadores profundos de calidad QA
│   │   │   ├── CoreAgileMetricsCalculatorPart1.js # Avance ponderado, listo, valor y tiempo real
│   │   │   ├── CoreAgileMetricsCalculatorPart2.js # Merge Requests, candados de freno y cuellos
│   │   │   ├── developerWorkload.js      # Carga individual de trabajo y apoyo cruzado
│   │   │   └── MetricsEngineOrchestrator.js # Orquestador maestro de cálculo de métricas
│   │   ├── services/
│   │   │   └── PortfolioWeeklyExecutiveService.js # Servicio ejecutivo semanal global y snapshots (< 4 KB)
│   │   ├── useCases/
│   │   │   ├── getPortfolioDataUseCase.js   # Lectura y agregación de portafolios
│   │   │   ├── managePortfolioUseCases.js   # Creación, mutación y gestión de squads
│   │   │   └── metricUseCases.js            # Persistencia y recuperación de métricas
│   │   └── utils/
│   │       └── sprintTitleFormatter.js      # Sanitizador de títulos de Sprint y datos de badge CSV
│   │
│   ├── infrastructure/               # CAPA DE INFRAESTRUCTURA (Adaptadores, persistencia y workers)
│   │   ├── auth/
│   │   │   └── FirebaseAuthAdapter.js       # Adaptador de sesión y login con Firebase Auth
│   │   ├── compression/
│   │   │   └── PayloadCompressionService.js # Compresión LZW (~88%) para payloads de sprints
│   │   ├── csv/
│   │   │   ├── csvAdapter.js                # Utilitarios de soporte CSV
│   │   │   ├── CsvIngestionAdapter.js       # Parseo PapaParse tolerante y normalización
│   │   │   ├── csvIngestionValidator.js     # Validador pre-ingesta, jerarquía Squad y auditoría multi-lista
│   │   │   └── DynamicSchemaProfiler.js     # Perfilador dinámico de tipos y columnas
│   │   ├── firebase/
│   │   │   ├── config.js                    # Inicialización diferida (lazy) de Firestore y Auth
│   │   │   ├── firestoreMaintenanceService.js # Auditoría y saneamiento de colecciones
│   │   │   └── FirestorePortfolioRepository.js# Repositorio CRUD en Cloud Firestore
│   │   ├── repositories/
│   │   │   └── metricRepository.js          # Persistencia en IndexedDB / localStorage
│   │   ├── storage/
│   │   │   ├── cacheVersion.js              # Versionamiento y compatibilidad de esquema de caché
│   │   │   └── clientSessionHygiene.js      # Sanitización y verificación de sesión
│   │   └── workers/
│   │       ├── MetricsEngine.worker.js      # Web Worker off-thread expuesto vía Comlink
│   │       └── MetricsWorkerClient.js       # Envoltorio cliente para invocar el Web Worker
│   │
│   ├── state/                        # CAPA DE ESTADO (Pinia global y cachés LRU)
│   │   ├── lruCacheHelper.js         # Estructura LRU Cache de tamaño fijo (50 slots)
│   │   ├── useAuthStore.js           # Estado global de autenticación corporativa
│   │   ├── useDynamicMetricsStore.js # Store global/contextual de KPIs personalizados, secciones y PIN
│   │   └── useSchemaCatalogStore.js  # Catálogo reactivo de esquemas, LRU y peek O(1) en memoria
│   │
│   ├── presentation/                 # CAPA DE PRESENTACIÓN (UI, Vistas, Componentes y Stores)
│   │   ├── charts/
│   │   │   ├── chartThemes.js        # Configuración de temas oscuros para Apache ECharts
│   │   │   └── echartsKit.js         # Registrador de módulos Tree-Shaken de Apache ECharts
│   │   ├── composables/
│   │   │   └── useActiveChartTheme.js# Composable reactivo de tema visual para gráficas
│   │   ├── layouts/
│   │   │   └── MainLayout.vue        # Layout estructural con Sidebar, Header y Contenido
│   │   ├── router/
│   │   │   └── index.js              # Rutas de la aplicación y guardianes de navegación
│   │   ├── stores/
│   │   │   ├── areasStore.js         # Store reactivo de áreas técnicas y células
│   │   │   ├── metricsStore.js       # Store de métricas estándar de visualización
│   │   │   ├── portfolioStore.js     # Store de selección y ciclo de vida de portafolios
│   │   │   ├── sprintsStore.js       # Store reactivo maestro de Sprints (shallowRef)
│   │   │   └── usersStore.js         # Store de colaboradores y sincronización desde CSV
│   │   ├── utils/
│   │   │   ├── appWebMonthlyAuditExporter.js # Exportador Excel (.xls) y PDF (.pdf) con contexto HU, comentarios e hipervínculos ClickUp (App Web)
│   │   │   └── systemFlush.js        # Limpiar Caché (no destructivo) y Purgar Data (reset total)
│   │   ├── views/
│   │   │   ├── CorporateAuthView.vue # Vista de inicio de sesión corporativo (@epicapp.io)
│   │   │   ├── CreateKpiView.vue     # Estudio autónomo de creación y catálogo de KPIs (/crear-kpi)
│   │   │   ├── DashboardView.vue     # Vista general de Portafolios y disparador del Resumen Semanal
│   │   │   ├── ProductSprintsView.vue# Vista de ciclo de Sprints, carga por lote y comparador
│   │   │   ├── RegisteredUsersView.vue# Auditoría y administración de usuarios en Firebase
│   │   │   ├── SprintMetricsView.vue # Vista analítica modular con Bento Grid y Drag & Drop
│   │   │   └── UsersView.vue         # Panel de colaboradores y gestión de células
│   │   └── components/
│   │       ├── AppBreadcrumbBar.vue             # Barra superior de navegación por migas de pan
│   │       ├── AreaAlertModal.vue               # Modal de alerta para operaciones en áreas
│   │       ├── AreaModal.vue                    # Modal de creación y edición de áreas
│   │       ├── AreaTeamModal.vue                # Modal de gestión de equipo por área
│   │       ├── BaseProtectionConfirmModal.vue   # Modal de confirmación para acciones críticas
│   │       ├── CsvSchemaBadge.vue               # Cápsula visual dark glassmorphism para tipo CSV
│   │       ├── DynamicCrossMetricBuilder.vue    # Constructor visual multidimensional (EpicEChart)
│   │       ├── EnvironmentSafetyBadge.vue       # Insignia de entorno activo (DEV/PROD)
│   │       ├── EpicCopilotAgent.vue             # Copiloto Agile EPIC: Voz, ondas Stitch y chat
│   │       ├── FirestoreMaintenanceModal.vue    # Modal de herramientas de mantenimiento
│   │       ├── MetricAdvisorChatModal.vue       # Asistente virtual de recomendación analítica
│   │       ├── MultiSprintComparisonModal.vue   # Comparativa Multi-Sprint paralela
│   │       ├── NeonTransitionSpinner.vue        # Spinner de carga estilizado en cian y lima
│   │       ├── PortfolioFixedTooltip.vue        # Tooltips ejecutivos fijables (Hover + Click-to-Pin)
│   │       ├── PortfolioFlowDonut.vue           # Dona interactiva de Flujo Activo del Portafolio
│   │       ├── PortfolioModal.vue               # Modal de creación y edición de portafolios
│   │       ├── PortfolioWeeklySummaryModal.vue  # Lámina ejecutiva semanal global del Portafolio EPIC
│   │       ├── ProjectStatusConfirmModal.vue    # Confirmación de cambios de estado en proyectos
│   │       ├── RegisteredUsersView.vue          # Vista modal de usuarios registrados
│   │       ├── RestrictedActionModal.vue        # Modal de seguridad por PIN maestro (Portafolios, Áreas, KPIs)
│   │       ├── Sidebar.vue                      # Barra lateral con acceso directo a Crear KPI
│   │       ├── SprintModal.vue                  # Modal de ingesta CSV y validación pre-vuelo
│   │       ├── SprintParityLabModal.vue         # Laboratorio exhaustivo de paridad dual
│   │       ├── SprintParityVerdictModal.vue     # Modal de veredicto rápido Δ = 0
│   │       ├── charts/
│   │       │   └── EpicEChart.vue               # Motor gráfico único Apache ECharts (Torta | Barras | Área)
│   │       └── sprints/
│   │           ├── CsvAuditMatrixView.vue             # Matriz de consistencia de columnas CSV
│   │           ├── CustomSectionKpiCards.vue          # Tarjetas Bento dinámicas por sección con filtros vivos
│   │           ├── SprintBentoKpiDashboard.vue        # Dashboard Bento Grid (KPIs 01-08, QA profunda y DnD 60fps)
│   │           ├── SprintChartsDropdownSection.vue    # Selector de gráficos interactivos
│   │           ├── SprintDeveloperCardsSection.vue    # Gráfica de carga + tarjetas Dev con DnD 60fps
│   │           ├── SprintDistributionsSection.vue     # Desglose de tipos de tarea y complejidad
│   │           ├── SprintDynamicMetricsBuilderTab.vue # Pestaña para cruces dinámicos
│   │           ├── SprintIngestionAuditSection.vue    # Diagnóstico de higiene del archivo
│   │           └── SprintTraceabilityTableSection.vue # Tabla detallada de entregables
│   │
│   └── utils/
│       └── sprintParityComparator.js # Comparador matemático de paridad dual y gemelos
│
└── tests/                            # Suite de pruebas automatizadas (node --test)
    ├── bugQualityIndicatorsAndAudit.test.js      # Indicadores profundos QA y auditoría de campos origen
    ├── customKpiSectionsAndPin.test.js           # Estudio /crear-kpi, paridad 15/46 y borrado por PIN
    ├── identityAndCacheProtection.test.js        # Protección de identidad corporativa y Purgar Data seguro
    ├── portfolioWeeklyExecutiveSummary.test.js   # Cronología, anti-inversión y resumen semanal global
    ├── sprintPersistenceAndPerformance.test.js   # Persistencia, cuotas localStorage, compresión LZW y Worker
    └── sprintVisualBadgesAndParityGrouping.test.js # Sanitización de títulos, badges CSV y agrupación por paridad
```

---

## 5. Estructura y Esquema de Cloud Firestore (Base de Datos NoSQL)

La capa de persistencia en la nube se ejecuta sobre **Google Cloud Firestore** (instancia del proyecto oficial `metricasv3-d6c3a`). Opera bajo un modelo documental NoSQL fuertemente tipado en código mediante contratos de entidad en `src/domain/entities/`, con soporte de transacciones atómicas en bloque (`writeBatch` hasta 450 documentos por lote), listeners en tiempo real (`onSnapshot`) y resiliencia local con `localStorage` como fallback transparente.

### 5.1. Árbol Estructural de la Base de Datos (Markdown Tree)

La jerarquía completa de colecciones, documentos semilla, documentos dinámicos y sub-esquemas de Cloud Firestore se organiza bajo el siguiente árbol técnico:

```text
Google Cloud Firestore (metricasv3-d6c3a)
│
├── 📁 areas/                                 # Catálogo maestro de áreas y células técnicas
│   ├── 📄 backend-core                       # Área Backend Core (isDefault: true, color: #3B82F6)
│   ├── 📄 blockchain                         # Área Blockchain (isDefault: true, color: #8B5CF6)
│   ├── 📄 app-mobile                         # Área App Mobile (isDefault: true, color: #10B981)
│   ├── 📄 app-web                            # Área App Web (isDefault: true, color: #F59E0B)
│   ├── 📄 dinacode                           # Área Dinacode (isDefault: true, color: #EC4899)
│   ├── 📄 area-general                       # Área General comodín (isDefault: false)
│   └── 📄 {customAreaId}/                    # Áreas dinámicas creadas por el usuario
│       ├── id: string                        # Slug canónico del área
│       ├── name: string                      # Nombre visual descriptivo
│       ├── description: string               # Alcance técnico del área
│       ├── color: string                     # Código HEX distintivo
│       ├── icon: string                      # Glifo Lucide ('server', 'link', etc.)
│       ├── isDefault: boolean                # Candado de protección contra eliminación
│       └── createdAt / updatedAt: string     # Marcas temporales UTC ISO 8601
│
├── 📁 squads/                                # Portafolio de proyectos (Auto-Siembra Inmortal)
│   ├── 📄 backend-core                       # Proyecto Semilla 1 (sortIndex: 0, isDefault: true)
│   ├── 📄 blockchain                         # Proyecto Semilla 2 (sortIndex: 1, isDefault: true)
│   ├── 📄 app-mobile                         # Proyecto Semilla 3 (sortIndex: 2, isDefault: true)
│   ├── 📄 app-web                            # Proyecto Semilla 4 (sortIndex: 3, isDefault: true)
│   ├── 📄 dinacode                           # Proyecto Semilla 5 (sortIndex: 4, isDefault: true)
│   └── 📄 {customSquadId}/                   # Proyectos creados dinámicamente
│       ├── id: string                        # ID canónico del squad
│       ├── name: string                      # Título del proyecto en el Dashboard
│       ├── description: string               # Propósito o iniciativa
│       ├── color: string                     # Color temático del portafolio
│       ├── status: "active" | "archived"     # Estado operativo
│       ├── sortIndex: number                 # Posición relativa de renderizado
│       ├── isDefault: boolean                # Garantiza regeneración automática (Self-Healing)
│       └── createdAt / updatedAt: string     # Trazabilidad temporal UTC ISO 8601
│
├── 📁 users/ (alias: epic_users_registry)    # Directorio corporativo de colaboradores
│   ├── 🚫 admin@epicapp.io                   # [EXCLUIDO POR BACKDOOR - CERO PERSISTENCIA EN BD]
│   ├── 📄 {userEmailOrUid}/                  # Registro de usuario (desde Auth o CSV)
│   │   ├── id: string                        # Email normalizado o UID de Firebase Auth
│   │   ├── email: string                     # Correo corporativo (@epicapp.io)
│   │   ├── displayName: string               # Nombre y apellido (extraído de ClickUp)
│   │   ├── initials: string                  # Iniciales neutras de 2 letras (sin avatar falso)
│   │   ├── areaId: string                    # Clave foránea referenciando a areas/{areaId}
│   │   ├── role: "admin"|"lead"|"developer"  # Rol funcional asignado
│   │   ├── status: "active" | "inactive"     # Estado del acceso corporativo
│   │   ├── sprintsCount: number              # Sprints acumulados con asignación activa
│   │   ├── lastAssignedSprint: string        # Nombre del último sprint detectado
│   │   └── createdAt / updatedAt: string     # Marcas de auditoría
│   │
│   └── 📁 user_roles/                        # Colección de roles de seguridad y control RBAC
│       └── 📄 {userId}/                      # Mapeo por ID de usuario
│           ├── role: "admin" | "member"      # Rol para acciones críticas (Flush / Borrado)
│           └── permissions: string[]         # Lista de capacidades autorizadas
│
└── 📁 sprints/                               # Registro histórico de Sprints y KPIs analíticos
    ├── 📄 {sprintId}/                        # Documento por Sprint (ej. 'sprint-10-backend-core')
    │   ├── id: string                        # Identificador único del sprint
    │   ├── name: string                      # Nomenclatura 'Sprint {N} - {Área} ({Fechas})'
    │   ├── productId: string                 # ID foráneo referenciando a squads/{squadId}
    │   ├── startDate: string (UTC ISO)       # Inicio real de desarrollo en ingeniería
    │   ├── endDate: string (UTC ISO)         # Fecha de Fin DES oficial
    │   ├── durationDays: number              # Duración neta en días calendario UTC
    │   ├── durationText: string              # Resumen legible (ej. '12 días')
    │   ├── status: "planned"|"active"|...    # Ciclo de vida del sprint
    │   ├── sortIndex: number                 # Orden manual en lista (Drag & Drop)
    │   ├── hasCsvDataset: boolean            # true si cuenta con tareas procesadas
    │   ├── metrics: { ... }                  # Resumen ejecutivo de los 7 KPIs Bento
    │   │   ├── total: number                 # Entregables netos del sprint
    │   │   ├── totalSubtitle: string         # 'X completadas'
    │   │   ├── qa: number                    # Bugs e incidencias de calidad
    │   │   ├── qaSubtitle: string            # 'Bugs detectados'
    │   │   ├── gitFlow: string               # Puntos de esfuerzo limpios (pts)
    │   │   ├── gitFlowSubtitle: string       # '% efectividad'
    │   │   └── velocity: number              # Velocidad aprobada oficial
    │   ├── ingestionAuditSummary: { ... }    # Diagnóstico de higiene y paridad del CSV
    │   │   ├── exportType: "visible"|"all"   # Corte detectado (corta vs extendida)
    │   │   ├── rawRowCount: number           # Total de filas analizadas en el CSV
    │   │   ├── rawColumnCount: number        # Columnas detectadas en la cabecera
    │   │   ├── canonicalMatchedCount: number # Columnas canónicas alineadas (42 estándar)
    │   │   ├── detectedHeaders: string[]     # Cabeceras detectadas
    │   │   └── missingCanonicalHeaders: []   # Cabeceras omitidas
    │   ├── clickupUrl?: string               # Enlace al tablero/lista de ClickUp vinculado
    │   ├── executiveWeeklySummary?: { ... }  # Resumen ejecutivo semanal v4 (< 4 KB, 8 estados, QA y responsables)
    │   ├── weeklySnapshots?: [ ... ]         # Hasta 6 cortes históricos compactos para comparativas semanales
    │   ├── compressedDatasetBase64?: string  # Payload CSV comprimido LZW/Base64 (< 1 MiB)
    │   └── updatedAt: string                 # Marca temporal UTC ISO 8601
    │
    └── 💾 [localStorage: epic_v1_sprint_utf16] # Caché local comprimido LZW/UTF-16 (~88% ahorro)
```

---

### 5.2. Matriz de Colecciones Activas en Firestore

| Colección en Firestore | Tipo de Almacén | Propósito en el Sistema | Políticas de Mutación y Protección |
| :--- | :--- | :--- | :--- |
| **`areas`** | Documental | Catálogo maestro de áreas técnicas y especialidades. | 5 áreas normativas protegidas (`isDefault: true`); borrado condicionado a clave maestra. |
| **`squads`** | Documental | Portafolio de proyectos y células de desarrollo. | **Auto-Siembra Inmortal**: si la colección queda vacía, se auto-generan de inmediato los 5 proyectos base. |
| **`users`** / **`epic_users_registry`** | Documental | Registro oficial de colaboradores y asignaciones. | Poblado automático desde CSV; bloqueo total de persistencia para el backdoor `admin@epicapp.io`. |
| **`user_roles`** | Documental | Asignación de privilegios de acceso y roles (`admin`, `lead`, etc.). | Mapeo de credenciales de usuario con reglas de seguridad estrictas. |
| **`sprints`** | Documental | Registros históricos de Sprints, metadatos y KPIs consolidados. | Sincronización asíncrona no bloqueante (Optimistic UI: 0ms); purga masiva en bloques de 450 docs. |

---

### 5.3. Especificación Detallada de Colecciones

#### 1. Colección `areas` (Áreas de Ingeniería)
Gestiona la taxonomía de especialidades técnicas del portafolio. Permite clasificar colaboradores y organizar el flujo de trabajo corporativo.

```typescript
interface AreaDocument {
  id: string            // Slug único canónico (ej. 'backend-core', 'blockchain')
  name: string          // Nombre visual del área (ej. 'Backend Core', 'App Mobile')
  description: string   // Alcance y funciones de la célula técnica
  color: string         // Código hexadecimal distintivo (ej. '#3B82F6', '#10B981')
  icon: string          // Nombre del glifo Lucide ('server', 'link', 'smartphone', etc.)
  isDefault: boolean    // true para las 5 áreas protegidas del sistema
  createdAt: string     // Marca temporal UTC en formato ISO 8601
  updatedAt: string     // Fecha de última mutación UTC en formato ISO 8601
}
```

* **Documentos Semilla Protegidos (`isDefault: true`):**
  - `backend-core`: *Backend Core* (`#3B82F6`, ícono `server`).
  - `blockchain`: *Blockchain* (`#8B5CF6`, ícono `link`).
  - `app-mobile`: *App Mobile* (`#10B981`, ícono `smartphone`).
  - `app-web`: *App Web* (`#F59E0B`, ícono `globe`).
  - `dinacode`: *Dinacode* (`#EC4899`, ícono `code`).
  - `area-general`: *Área General* (`#64748B`, ícono `folder` — comodín para asignaciones no clasificadas).
* **Regla de Integridad de Áreas:** El repositorio `FirestorePortfolioRepository.js` bloquea cualquier intento de eliminación sobre documentos con `isDefault: true`, requiriendo explícitamente el parámetro `adminOverride = true` validado mediante el PIN maestro `123456`.

---

#### 2. Colección `squads` (Portafolio de Proyectos y Auto-Siembra Inmortal)
Centraliza los 5 portafolios técnicos de EPIC. Los sprints creados por los equipos se enlazan jerárquicamente a uno de estos squads.

```typescript
interface SquadDocument {
  id: string            // ID canónico del proyecto (ej. 'backend-core', 'dinacode')
  name: string          // Nombre oficial del Squad (ej. 'Backend Core')
  description: string   // Descripción de la iniciativa o producto
  color: string         // Color temático asignado al portafolio
  status: 'active' | 'archived' // Estado operativo del portafolio
  sortIndex: number     // Posición relativa en pantalla (0 a 4)
  isDefault: boolean    // true para los 5 proyectos semilla inmortales
  createdAt: string     // Marca temporal UTC ISO 8601
  updatedAt: string     // Marca temporal UTC ISO 8601
}
```

* **Mecanismo de Auto-Siembra Inmortal (Self-Healing Seeding):**
  - **Problema de origen:** En entornos limpios de Firebase (`metricasv3-d6c3a`) o inmediatamente después de ejecutar un *Flush Data*, la colección en Firestore se encontraba vacía (`snapshot.empty`), lo que provocaba que el listener devolviera `[]` y borrara visualmente los 5 proyectos.
  - **Garantía Inmortal en `FirestorePortfolioRepository.js`:** Si al invocar `getPortfolioProjects()` o inicializar el listener reactivo `subscribeToPortfolioProjects()` la colección arroja 0 documentos, **está terminantemente prohibido retornar `[]`**. El repositorio siembra de inmediato los 5 proyectos base en Firestore mediante un `writeBatch`, los respalda en `localStorage` y los devuelve instantáneamente a la interfaz reactiva.
  - **Protección en `systemFlush.js`:** Durante el proceso de purga maestra (`Purgar Data` / `executeMasterSystemFlush`), se eliminan sprints, tareas, usuarios y roles, pero se re-siembran de forma atómica y obligatoria los 5 proyectos base en `squads` y las áreas semilla vacías, garantizando que el portafolio jamás quede desierto.

---

#### 3. Colecciones `users` / `epic_users_registry` y `user_roles`
Almacenan el censo unificado de desarrolladores y líderes de ingeniería. Se alimentan de dos vías: autenticación corporativa y sincronización automática bidireccional desde los archivos CSV de ClickUp.

```typescript
interface UserDocument {
  id: string            // ID de documento (email sanitizado o UID de Firebase Auth)
  uid?: string          // UID único si proviene de Firebase Auth
  email: string         // Correo corporativo (@epicapp.io)
  displayName: string   // Nombre y apellido completos del colaborador
  initials: string      // Iniciales neutras de 2 letras en alta (ej. 'FP', 'JD')
  areaId: string        // Referencia foránea a 'areas' (ej. 'backend-core')
  role: 'admin' | 'lead' | 'developer' | 'viewer' // Rol funcional asignado
  status: 'active' | 'inactive' // Estado del acceso en el sistema
  sprintsCount: number  // Total acumulado de Sprints con asignación activa
  lastAssignedSprint?: string // Nombre del Sprint más reciente donde participó
  createdAt: string     // Fecha de alta en el sistema
  updatedAt: string     // Fecha de última sincronización
}
```

* **Colección `user_roles`:** Almacena la relación de control de acceso basada en roles (RBAC) para la ejecución de acciones restringidas (eliminación de sprints, purga de datos DEV y configuración del sistema).
* **Backdoor Puro en Código para `admin` / `admin@epicapp.io` (Bypass Total de Firebase Auth):**
  - **Problema de origen:** Con Firebase activo, el usuario administrativo `admin` / `admin@epicapp.io` intentaba crearse o autenticarse en Firebase Authentication, lo que generaba registros residuales en Firestore y exponía una cuenta técnica en el panel público de colaboradores.
  - **Bypass en `src/state/useAuthStore.js`:** Al iniciar sesión, si las credenciales coinciden con `admin` o `admin@epicapp.io`, el store **intercepta el flujo antes de ejecutar cualquier llamada de red a Firebase Auth** (`signInWithEmailAndPassword`, `createUserWithEmailAndPassword` o listeners de `onAuthStateChanged`). Resuelve la sesión 100% en memoria con privilegios de Administrador Supremo (`role: 'admin'`).
  - **Invisibilidad y Bloqueo en Firestore:** Se bloquea estrictamente cualquier escritura (`setDoc`, `updateDoc`) del usuario `admin` o `admin@epicapp.io` hacia la colección de Firestore. Tanto `usersStore.js` como `RegisteredUsersView.vue` filtran de forma permanente dicha cuenta de la interfaz visual y eliminan silenciosamente cualquier documento histórico previo que coincida con dicho correo.

---

#### 4. Colección `sprints` (Sprints, Entregables y KPIs Consolidados)
Almacena la cabecera y el resumen ejecutivo analítico de cada Sprint ingestador por los equipos técnicos.

```typescript
interface SprintDocument {
  id: string            // Identificador único (ej. 'sprint-10-backend-core')
  name: string          // Nombre homologado: 'Sprint {N} - {Área} ({Fechas})'
  productId: string     // Slug foráneo del Squad propietario (ej. 'backend-core')
  squadId?: string      // Alias del Squad
  startDate: string     // Fecha de inicio de desarrollo en formato ISO (UTC)
  endDate: string       // Fecha de fin de desarrollo en formato ISO (UTC)
  durationDays: number  // Días calendario computados (Start Date -> Fin DES)
  durationText: string  // Representación textual legible (ej. '12 días')
  status: 'planned' | 'active' | 'completed' | 'archived'
  metrics: {
    total: number       // Conteo de entregables oficiales (HUs, Bugs, Tasks)
    totalSubtitle: string // Texto de entregables completados
    qa: number          // Cantidad de bugs e incidencias de QA detectadas
    qaSubtitle: string  // 'Bugs detectados'
    gitFlow: string     // Puntos de esfuerzo limpios consolidados (ej. '74 pts')
    gitFlowSubtitle: string // '% efectividad'
    velocity: number    // Velocidad de puntos aprobados
  }
  hasCsvDataset: boolean // true si cuenta con sábana CSV asociada
  clickupUrl?: string    // URL validada del tablero/lista en ClickUp
  executiveWeeklySummary?: Record<string, unknown> | null // Resumen ejecutivo v4 (< 4 KB, cero filas crudas)
  weeklySnapshots?: Array<Record<string, unknown>> // Historial compacto de hasta 6 cortes semanales
  compressedDatasetBase64?: string | null // Dataset comprimido LZW/Base64 (< 1 MiB)
  lastCsvUpdatedAt?: string | null // Marca temporal del último corte CSV
  lastReconciliationSummary?: string | null // Resumen legible de última conciliación semanal
  ingestionAuditSummary?: {
    exportType: 'visible_only' | 'all_columns'
    rawColumnCount: number
    canonicalMatchedCount: number
    validRowCount: number
    rawRowCount: number
    detectedHeaders: string[]
    missingCanonicalHeaders: string[]
  }
  sortIndex: number     // Posición secuencial manual (Drag & Drop)
  updatedAt: string     // Marca temporal UTC ISO 8601
}
```

---

## 6. Catálogo Detallado de Archivos Medulares

### 6.1. Capa de Dominio (`src/domain/`)

#### [src/domain/schema/clickupStatusVocabulary.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/domain/schema/clickupStatusVocabulary.js)
* **Qué hace:** Define la norma universal de interpretación de estados ClickUp en el sistema. Aloja la escala oficial `OFFICIAL_STATUS_PROGRESS_SCALE` (`PR Aprobado = 70%`, `Listo para QA = 90%`, `Aprobado / Closed = 100%`) y agrupa estados en categorías canónicas (`COMPLETED`, `IN_PROGRESS`, `BLOCKED`, `BACKLOG`).
* **Entradas:** Ninguna dependencia externa (módulo de negocio puro).
* **Salidas:** Importado por `CoreAgileMetricsCalculatorPart1.js`, `bentoSprintAnalytics.js`, `CsvIngestionAdapter.js` y `sprintParityComparator.js`.

#### [src/domain/schema/dateResolutionPolicy.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/domain/schema/dateResolutionPolicy.js)
* **Qué hace:** Aplica la política estricta de fechas para cálculo de tiempo real de construcción: utiliza exclusivamente `Start Date` y `Fecha de Fin DES` en días calendario UTC. Ignora `Due Date` como métrica de esfuerzo de desarrollo.
* **Entradas:** Textos o marcas de tiempo de fechas desde el CSV.
* **Salidas:** Consumido por `CoreAgileMetricsCalculatorPart1.js`, `bentoSprintAnalytics.js` y el auditor de paridad dual `sprintParityComparator.js`.

#### [src/domain/schema/clickupSchemaConstants.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/domain/schema/clickupSchemaConstants.js)
* **Qué hace:** Contiene el diccionario de equivalencias de cabeceras de columnas entre la exportación corta (`Solo Columnas Visibles`) y extendida (`Todas las Columnas`), columnas obligatorias, formatos de exportación y umbrales de detección.
* **Entradas:** Constantes nativas.
* **Salidas:** Utilizado por `csvIngestionValidator.js`, `CsvIngestionAdapter.js` y `DynamicSchemaProfiler.js`.

#### [src/domain/schema/bugQualityFieldsDictionary.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/domain/schema/bugQualityFieldsDictionary.js)
* **Qué hace:** Fuente única de verdad (JS puro, cero dependencias externas) para homologar de forma flexible los 6 campos oficiales de Calidad QA en ClickUp (`Fecha Inicio QA`, `Fecha Fin QA`, `Reincidencia Bug QA`, `Impacto QA`, `Version`/`Versión` y `Plataforma`), clasificar el perfil de exportación CSV (`ALL_COLUMNS` vs `VISIBLE_ONLY`) y auditar sin bloqueo la higiene de campos (`QUALITY_ORIGIN_FIELD_STATUS`: `READY`, `EMPTY_IN_CLICKUP`, `MISSING_IN_CLICKUP`).
* **Entradas:** Cabeceras y filas crudas de tareas/bugs del CSV.
* **Salidas:** Consumido por `BugQualityDeepIndicatorsCalculator.js`, `CsvIngestionAdapter.js` y `kpiStudioCatalogAndDemo.js`.

#### [src/domain/entities/User.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/domain/entities/User.js)
* **Qué hace:** Modela la entidad de usuario del sistema (id, name, email, avatar, areaId, sprintIds, role, source, initials).
* **Entradas:** Datos crudos de sincronización CSV o creación manual en UI.
* **Salidas:** Utilizado por `usersStore.js`, `FirestorePortfolioRepository.js` y `UsersView.vue`.

---

### 6.2. Capa de Aplicación (`src/application/`)

#### [src/application/metrics/MetricsEngineOrchestrator.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/metrics/MetricsEngineOrchestrator.js)
* **Qué hace:** Orquestador analítico maestro. Recibe las tareas normalizadas del Sprint y coordina secuencialmente la ejecución de `CoreAgileMetricsCalculatorPart1`, `Part2`, `bentoSprintAnalytics` y `developerWorkload`, entregando el objeto final de métricas consolidadas.
* **Entradas:** Tareas del Sprint, metadatos del squad y políticas de cálculo.
* **Salidas:** Alimenta al Web Worker (`MetricsEngine.worker.js`) y a `sprintsStore.js`.

#### [src/application/metrics/CoreAgileMetricsCalculatorPart1.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/metrics/CoreAgileMetricsCalculatorPart1.js)
* **Qué hace:** Calcula los KPIs troncales del Sprint: Total Tareas, Total Bugs, HUs, Tareas Técnicas, Épicas, % Avance General ponderado, % Listo para Entregar, Valor Limpio y Tiempo Real de Construcción en días calendario UTC.
* **Entradas:** Tareas del Sprint, `clickupStatusVocabulary.js` y `dateResolutionPolicy.js`.
* **Salidas:** Devuelve métricas troncales al orquestador `MetricsEngineOrchestrator.js`.

#### [src/application/metrics/CoreAgileMetricsCalculatorPart2.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/metrics/CoreAgileMetricsCalculatorPart2.js)
* **Qué hace:** Gestiona la gobernanza de Merge Requests (MRs), candados `SIN_DATOS_CSV` ante columnas faltantes, detección de frenos, cuellos de botella y tareas bloqueadas.
* **Entradas:** Tareas del Sprint y disponibilidad de columnas de gobernanza.
* **Salidas:** Integra métricas de gobernanza y riesgos en `MetricsEngineOrchestrator.js`.

#### [src/application/metrics/bentoSprintAnalytics.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/metrics/bentoSprintAnalytics.js)
* **Qué hace:** Computa las estructuras analíticas avanzadas para los bloques del Bento Grid. Aplica la regla de horas invertidas (`Time Logged`) exclusiva para `App Web` y estructura los datos para las curvas de rendimiento con Glow SVG.
* **Entradas:** Métricas consolidadas, tareas e identificador del Squad.
* **Salidas:** Alimenta a `SprintBentoKpiDashboard.vue` y `SprintDeveloperCardsSection.vue`.

#### [src/application/metrics/developerWorkload.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/metrics/developerWorkload.js)
* **Qué hace:** Modela la carga de trabajo individual por desarrollador, desglose de estados por persona, bugs resueltos y detección automática de **Apoyo Cruzado** cuando un desarrollador resuelve subtareas de historias asignadas a otro compañero.
* **Entradas:** Tareas del Sprint indexadas por `Parent ID` y `Assignee`.
* **Salidas:** Alimenta las tarjetas interactivas de `SprintDeveloperCardsSection.vue`.

#### [src/application/metrics/appWebHoursConsolidator.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/metrics/appWebHoursConsolidator.js)
* **Qué hace:** Motor matemático puro en memoria para el cómputo, deduplicación y auditoría de horas invertidas exclusivo para **App Web (ID 004)**. Implementa las siguientes capacidades troncales:
  1. **Regla Cero Doble Conteo y Horas Propias Directas sin Resta Padre-Hijo (Mejora 06B):** `extractTaskOwnTimeLoggedMs` retorna directamente `parseRawOwnTimeLoggedMs(row)` sobre `Time Logged`, descartando `Time Logged Rolled Up` de épicas contenedoras y **sin restar subtareas a tareas padre** (respetando la semántica real de ClickUp donde `Time Logged` ya excluye subtareas). Formatea uniformemente los minutos a 2 dígitos (`formatHoursMinutesPadded`, `formatMsAsHoursMinutes` → `42h 02m`, `51h 04m`).
  2. **Horas Netas y Carry-Over por Sprint (Mejora 02):** Deduplica por `Task ID` y evalúa el historial cronológico de sprints previos (`prior.endDate < current.startDate`), computando $\text{Horas Netas} = \max(0, \text{actual} - \text{previo})$ y $\text{Carry-Over} = \min(\text{actual}, \text{previo})$.
  3. **Consolidado Mensual Descendente sin Tareas Repetidas (Mejora 01 + 06B):** `consolidateAppWebMonthlyHours` agrupa Sprints por mes calendario (`YYYY-MM`), deduplica rígidamente por `Task ID` reteniendo el corte más reciente/máximo, calcula deltas netos frente a meses precedentes y ordena los meses de **más reciente a más antiguo** (`latestMonthKey` primero, p. ej. `2026-11` antes que `2026-10`).
  4. **Fix de Doble Corte CSV del Mismo Sprint y Etiqueta de Período (Mejora 06 + 06B):** Identifica la firma del período (`resolveSprintPeriodSignature`). Si se cargan ambos cortes del mismo sprint (`Visibles` + `Todas las Columnas`), **no se restan entre sí**, conservando cada uno sus horas reales íntegras y deduplicándose en agregados mensuales o multi-sprint. `formatSprintPeriodBadgeLabel` genera la etiqueta oficial fija del ciclo (`09 Nov – 20 Nov 2026`).
  5. **Rango Real de Fechas Cubierto (`coveredDateRange`):** Determina el intervalo real cubierto por los sprints del mes (`coveredStartDate` a `coveredEndDate`), cantidad de sprints quincenales únicos (`uniqueSprintPeriodsCount`) y semanas estimadas (`coveredWeeksApprox`), generando cabeceras como `"Noviembre 2026 · 09 Nov – 20 Nov (1 sprint · 2 semanas)"`.
  6. **Consolidación Horaria Multi-Sprint (`consolidateAppWebMultiSprintComparison`):** Agrega múltiples ciclos seleccionados deduplicando cortes gemelos del mismo período, calculando total neto consolidado, promedio por ciclo, delta neto con signo y coma decimal (`formatSignedMinutesAsHoursMinutes`, `formatSignedPctComma`), Carry-Over total y matriz comparativa por desarrollador.
  7. **Extracción Documental de Contexto HU y Comentarios (`extractCleanHuContextAndComments` + `mergeTaskRowPreservingRichFields`):** Conserva el texto de contexto y comentarios al fusionar cortes `TODAS_LAS_COLUMNAS` y `SOLO_VISIBLES`, separa conteos numéricos (`Comments` / `Comment Count`) del texto del último comentario (`Latest Comment`), detecta comentarios con solo adjuntos/imágenes y clasifica el respaldo documental de horas en 3 niveles (Verde completo, Amarillo parcial, Rojo horas sin respaldo) para el exportador Excel y PDF de App Web.
  8. **Candado Inviolable de Squad (`isAppWebContext`):** Valida `code === '004'` o `app-web`, bloqueando al 100% cualquier cálculo en Backend Core, Blockchain, App Mobile y SAE.
* **Entradas:** Lista de Sprints de App Web o tareas individuales del sprint activo, metadatos del squad, `schemaStore` e identificador opcional de exclusión (`isDeveloperExcludedFromSprint`).
* **Salidas:** Estructuras de horas netas, carry-over, desglose por desarrollador, metadatos mensuales ordenados descendentemente y consolidación multi-sprint consumidos por `ProductSprintsView.vue`, `SprintBentoKpiDashboard.vue`, `SprintDeveloperCardsSection.vue` y `MultiSprintComparisonModal.vue`.

#### [src/application/utils/sprintTitleFormatter.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/utils/sprintTitleFormatter.js)
* **Qué hace:** Helper puro transversal encargado de limpiar automáticamente títulos redundantes y resolver metadatos del badge CSV para los 5 squads:
  - `formatCleanSprintTitle(rawTitle, hasDateRangeBadge)`: remueve sufijos de modo CSV (`— SOLO COLUMNAS VISIBLES`, `- TODAS LAS COLUMNAS`, etc.) y paréntesis de fechas duplicadas (`(09 Nov – 20 Nov)`, `(09/11 – 20/11)`) cuando ya existe un badge oficial de fechas, conservando índices de desambiguación como `(2)`.
  - `resolveSprintCsvBadgeData(options)`: resuelve unificadamente tipo de exportación, conteo de campos y etiqueta con separador `·` (`TODAS LAS COLUMNAS · 46 campos` vs `SOLO COLUMNAS VISIBLES · 17 campos`).
* **Entradas:** Nombre crudo del sprint, objeto sprint, auditoría de ingesta o props directas.
* **Salidas:** Título normalizado y objeto descriptor para `CsvSchemaBadge.vue`, vistas y modales.

#### [src/application/dynamic-builder/DynamicMetricPipeline.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/dynamic-builder/DynamicMetricPipeline.js)
* **Qué hace:** Motor de procesamiento funcional $O(N)$ para construir métricas dinámicas personalizadas sobre cualquier columna del CSV (agrupación, filtrado, agregación por recuento, suma o promedio).
* **Entradas:** Tareas crudas y receta de métrica `CustomMetricRecipe.js`.
* **Salidas:** Alimenta al constructor `DynamicCrossMetricBuilder.vue` y al store `useDynamicMetricsStore.js`.

#### [src/application/metrics/BugQualityDeepIndicatorsCalculator.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/metrics/BugQualityDeepIndicatorsCalculator.js)
* **Qué hace:** Motor determinista para los 3 Indicadores Ejecutivos de Análisis Profundo de Calidad QA en `SECCIÓN 2 · CALIDAD, INCIDENCIAS Y BALANCE DE CONSTRUCCIÓN`:
  1. **Bugs Resueltos:** Distingue bugs resueltos/aprobados en primera intervención (`Reincidencia <= 1` o vacía) frente a los que requirieron retrabajo o siguen en QA.
  2. **Tiempo de Resolución y Complejidad:** Mide el ciclo de desarrollo del bug (`Start Date` → `Fecha de Fin DES`) junto con la validación QA (`Fecha Inicio QA` → `Fecha Fin QA`), desglosado por complejidad `Alta`, `Media`, `Baja` y `Sin estimar`.
  3. **Reincidencia e Impacto QA:** Identifica bugs reiterativos (`Reincidencia >= 2`) y clasifica su impacto (`Funcionalidad`, `Flujo`, `Regla de Negocio`), vinculando `Version` y `Plataforma`. Ante columnas ausentes emite `'Falta campo en origen'` sin falsos positivos.
* **Entradas:** Filas de tareas del Sprint y `bugQualityFieldsDictionary.js`.
* **Salidas:** Consumido por `SprintBentoKpiDashboard.vue` (`charts/EpicEChart.vue` + `echartsKit.js`) y `PortfolioWeeklyExecutiveService.js` (`calculateVisibleQaIndicators`).

#### [src/application/services/PortfolioWeeklyExecutiveService.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/services/PortfolioWeeklyExecutiveService.js)
* **Qué hace:** Servicio puro de aplicación, determinista y serializable (`< 4 KB` por Sprint en Firestore, `EXECUTIVE_SUMMARY_VERSION = 4`), que alimenta el **Resumen Ejecutivo Semanal · Portafolio EPIC**:
  - Ordena Sprints por cronología real del período (`endDate` → `startDate` → número secuencial), jamás por fecha de subida ni badge `active`.
  - Aplica bloqueo anti-inversión temporal (`buildPriorComparisonCandidates`) permitiendo contrastar únicamente contra Sprints o cortes cronológicamente previos (`vs_previous_sprint` o `vs_previous_week`, almacenando hasta 6 `weeklySnapshots` por Sprint).
  - Construye lectura comparativa gerencial (`buildExecutiveComparisonInsight`), radiografía de 8 estados oficiales (`OFFICIAL_8_STATUS_SPECS`), desglose por responsables y `Sin asignar` (`computeSprintAssigneesSummary`), indicadores de calidad QA (`computeSprintQaIndicatorsSummary`) y validación de enlaces de auditoría ClickUp (`validateClickUpAuditUrl`).
* **Entradas:** Sprints del portafolio, payloads descomprimidos, métricas core y filas sanitizadas.
* **Salidas:** Reporte consolidado consumido por `PortfolioWeeklySummaryModal.vue` y persistido vía `syncSprintExecutiveSummaryUseCase` (`metricUseCases.js`).

---

### 6.3. Capa de Infraestructura (`src/infrastructure/`)

#### [src/infrastructure/csv/csvIngestionValidator.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/infrastructure/csv/csvIngestionValidator.js)
* **Qué hace:** Validador pre-ingesta ejecutado antes de consolidar el sprint. Evalúa columnas obligatorias, genera la auditoría de esquema y ejecuta:
  - `detectCsvOriginSquad`: aplica jerarquía estricta (Prioridad 1 nombre de archivo -> Prioridad 2 producto sobre `QA` en `Folder`/`List`/`Space`/`Lists` ignorando `Shared with me` y `hidden` -> Prioridad 2.5 mayoría de `Assignee`s -> Prioridad 3 fallback `QA`), manteniendo el bloqueo rojo ante discrepancia real de Squad.
  - `detectNestedMultiListLevel`: audita filas anidadas en ClickUp provenientes de otros espacios o listas (`Space !== Desarrollo de Software`, `Folder === hidden` o `List` iniciando por `QA -` / `Shared with me`) construyendo rutas jerárquicas (`routePath`: `Space › Folder › List`) dentro de `sourceBreakdown` para el popover no bloqueante de rutas de origen.
* **Entradas:** Archivo CSV crudo (`File` o `string`), filas normalizadas y metadatos del Portafolio receptor.
* **Salidas:** Diagnóstico estructurado con `squadDetection` y `nestedLevelAudit` que alimenta a `SprintModal.vue` y `ProductSprintsView.vue`.

#### [src/infrastructure/csv/CsvIngestionAdapter.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/infrastructure/csv/CsvIngestionAdapter.js)
* **Qué hace:** Adaptador maestro de parseo, limpieza y enriquecimiento (PapaParse tolerante). Detecta automáticamente el formato (`SOLO COLUMNAS VISIBLES` vs `TODAS LAS COLUMNAS`), normaliza columnas/asignados y ejecuta `consolidateHierarchyAndAppWebHours(enrichedRows, options)` en $O(N)$:
  - Resuelve jerarquía padre/hija (`Parent Name`, `Parent URL`, `moduleName`) e identifica `incongruentTasks` (`DATA_INCONCLUSA`).
  - En **App Web (ID 004)** (`isWebHoursEnabled`), asigna `timeLoggedMinutes` (propio directo), preserva `timeLoggedRolledUpMinutes` aparte y calcula `effectiveTimeLoggedMinutes = Math.round(directMin * 100) / 100` directamente sobre `Time Logged`, **sin restar horas de subtareas hijas a Épicas/padres** ni hacer fallback a `Rolled Up` (corrigiendo pérdidas artificiales como `-10h 28m`). En los otros 4 squads fija las propiedades horarias en `0`.
  - **Preservación Acotada de Contexto HU y Comentarios Exclusiva de `App Web` (Sin Perder Optimización LZW):** Justo antes de ejecutar la poda original de columnas crudas pesadas (`Task Content`, `content`, `Latest Comment`, `comment`), extrae únicamente para **App Web** los campos sintéticos internos `webHuContext`, `webLatestComment` (acotados a `<= 4,000` caracteres, `0 bytes` si están vacíos) y `webCommentCount` (conteo entero de comentarios), todos registrados en `INTERNAL_SYNTHETIC_ROW_FIELDS` para no alterar `DynamicSchemaProfiler`, los KPIs, el peso en otros squads ni la compactación de Firestore.
  - Soporta fusión semanal incremental (`reconcileAndMergeWeeklyCsvRows`) preservando metadatos históricos (`tags`, `Parent ID`, `Date Created` y campos `webHuContext`/`webLatestComment`/`webCommentCount`) al combinar cortes completos y cortes visibles.
* **Entradas:** Contenido del archivo CSV y opciones de contexto de Squad (`productId`, `squadId`, `squadName`).
* **Salidas:** Entrega el dataset normalizado y auditado (`allRows`, `officialSprintRows`, `incongruentTasks`) a `sprintsStore.js` y `useSchemaCatalogStore.js`.

#### [src/infrastructure/firebase/FirestorePortfolioRepository.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/infrastructure/firebase/FirestorePortfolioRepository.js)
* **Qué hace:** Repositorio seguro para la persistencia en Google Cloud Firestore. Gestiona la inicialización diferida (`resolveFirestoreDb`), compresión automática de payloads de sprints y transacciones de borrado seguro.
* **Entradas:** Entidades de Portafolio, Sprint y Usuario.
* **Salidas:** Comunicación asíncrona bidireccional con colecciones Firestore (`squads`, `areas`, `sprints`, `users`, `epic_users_registry`, `user_roles`).

#### [src/infrastructure/workers/MetricsEngine.worker.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/infrastructure/workers/MetricsEngine.worker.js)
* **Qué hace:** Web Worker expuesto a través de `Comlink` que traslada todo el procesamiento matemático pesado fuera del hilo principal del navegador, garantizando 60 FPS en la interfaz durante cargas masivas de datos.
* **Entradas:** Tareas del Sprint y configuración analítica.
* **Salidas:** Resultados analíticos serializados hacia `sprintsStore.js`.

---

### 6.4. Capa de Estado (`src/state/` y `src/presentation/stores/`)

#### [src/presentation/stores/sprintsStore.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/stores/sprintsStore.js)
* **Qué hace:** Store reactivo principal de Sprints. Almacena sprints por portafolio utilizando `shallowRef()` para máxima eficiencia de memoria, reconcilia actualizaciones semanales por `Task ID`, sincroniza con Firestore y dispara el comparador de paridad.
* **Entradas:** Sprints desde Firestore o desde `CsvIngestionAdapter.js`.
* **Salidas:** Alimenta a `ProductSprintsView.vue`, `SprintMetricsView.vue` y modales de comparación.

#### [src/presentation/stores/usersStore.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/stores/usersStore.js)
* **Qué hace:** Administra los usuarios reales, roles y exclusiones por Sprint sin semillas mock/demo ni mezclas artificiales. Ejecuta la sincronización estricta desde la columna `Assignee` real del CSV (ignorando `assigneeInherited`, excluyendo al `Aprobador MR` en tareas co-asignadas y omitiendo Épicas contenedoras sin horas propias), garantiza iniciales neutras sin avatares automáticos, vincula áreas y gestiona la desvinculación/reincorporación individual por Sprint (`excludeDeveloperFromSprint`, `includeDeveloperInSprint`).
* **Entradas:** Tareas reales del CSV subido y documentos de usuarios en Firestore.
* **Salidas:** Alimenta a `UsersView.vue`, gestión de desvinculados en `SprintDeveloperCardsSection.vue` y filtros de personas.

#### [src/state/useSchemaCatalogStore.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/state/useSchemaCatalogStore.js)
* **Qué hace:** Almacena el perfilado dinámico de los esquemas CSV cargados: lista de columnas, tipos inferidos (fecha, número, texto, categoría) y valores únicos para el Constructor Dinámico de Métricas. Incorpora `peekSprintDatasetById(sprintId)` para lecturas puras `O(1)` en memoria dentro de propiedades `computed` sin disparar descompresión LZW ni escrituras en `localStorage`.
* **Entradas:** `DynamicSchemaProfiler.js` y tareas normalizadas.
* **Salidas:** Alimenta a `DynamicCrossMetricBuilder.vue`, `PortfolioWeeklySummaryModal.vue` y `MetricAdvisorChatModal.vue`.

---

### 6.5. Capa de Presentación (`src/presentation/`)

#### [src/presentation/views/ProductSprintsView.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/views/ProductSprintsView.vue)
* **Qué hace:** Vista principal del ciclo de Sprints de cada Squad. Admite la carga y procesamiento de múltiples CSVs en lote (2, 4 o más simultáneos), renderiza tarjetas alineadas con títulos sanitizados (`formatCleanSprintTitle`) y la cápsula unificada `<CsvSchemaBadge>`, mantiene la permanencia en la pantalla actual tras crear o editar (sin redirecciones forzadas), audita paridad y gestiona la selección múltiple para comparativa directa con `Comparar Sprints (N)`. En **App Web (ID 004)**, incorpora la **Barra de Consolidado Mensual de Horas** deduplicada por `Task ID` con tooltips ejecutivos fijables (`📌 Fijo en pantalla` / `💡 Clic en ⓘ para fijar` en el encabezado y en el recuadro `Horas Netas del Mes · Auditar ↗`), meses ordenados estrictamente de forma descendente (`sortedConsolidatedMonths`: p. ej. `Noviembre 2026` primero y `Octubre 2026` después) y preselección automática del mes más reciente disponible (`hasManualConsolidatedMonthSelection`), visualización del rango real de fechas cubierto (`09 Nov – 20 Nov · 1 sprint · 2 semanas`), píldoras de horas netas por colaborador y el modal auditor mensual interactivo equipado con descarga directa en **`Descargar PDF`** y **`Descargar Excel`** del listado filtrado activo.
* **Entradas:** `sprintsStore.js`, `portfolioStore.js`, `appWebHoursConsolidator.js`, `appWebMonthlyAuditExporter.js`, `sprintTitleFormatter.js`.
* **Salidas:** Lista interactiva de Sprints, modales de creación, edición, veredicto, comparador multi-sprint, modal auditor mensual de horas y reportes descargables Excel/PDF.

#### [src/presentation/views/SprintMetricsView.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/views/SprintMetricsView.vue)
* **Qué hace:** Vista analítica integral del Sprint activo con módulos reorganizables por Drag & Drop (`⠿`). Presenta la cabecera ejecutiva (`Dashboard Ejecutivo de Rendimiento y Salud de Sprint`) con insignia `<CsvSchemaBadge>`, título limpio en breadcrumb mediante `formatCleanSprintTitle`, botón de conciliación semanal viernes a viernes y orquestación completa de `SprintBentoKpiDashboard.vue`, `SprintDeveloperCardsSection.vue`, `SprintTraceabilityTableSection.vue` y `SprintIngestionAuditSection.vue`.
* **Entradas:** `sprintsStore.js`, `schemaStore`, `usersStore.js`, `sprintTitleFormatter.js`.
* **Salidas:** Tablero interactivo de KPIs, fichas de desarrolladores, matriz de trazabilidad y auditoría de esquema CSV.

#### [src/presentation/components/EpicCopilotAgent.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/EpicCopilotAgent.vue)
* **Qué hace:** Asistente Ejecutivo Multi-Sprint con locución y narración hablada (`Web Speech Synthesis`). Ofrece un diagnóstico estructurado en 3 puntos clave (Avance y Ritmo, Cuellos de Botella y Calidad, Plan de Mejoras) con texto dinámico progresivo sincronizado palabra por palabra con el compás de la voz, visualizador dinámico de ondas de neón Stitch (`#00F5FF` Cyan y `#A3E635` Lima), avatar 3D con intercambio suave de video (`idle.mp4` / `talking.mp4`), desplegables de narrativa persistente por tarjeta, chat ejecutivo con scroll independiente y exportación a informe PDF.
* **Entradas:** Sprints comparados, métricas consolidadas, portafolio activo y catálogo de esquemas.
* **Salidas:** Modal panorámico ejecutivo interactivo, locución sintetizada, chat contextual y reporte en PDF.

#### [src/presentation/components/MultiSprintComparisonModal.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/MultiSprintComparisonModal.vue)
* **Qué hace:** Modal panorámico de comparativa Multi-Sprint que permite evaluar 2 o más sprints en paralelo dentro del mismo squad. Contrasta los 7 KPIs Core, tiempos de ciclo, volumen de bugs, gráficos (`Barras`, `Área`, `Torta` con shell `.donut-chart-shell` de `overflow: visible` para evitar recortes), tooltips ejecutivos flotantes inmunes a overflow mediante `<Teleport to="body">` (`execHoverTip` + `PR_APPROVED_EXEC_TOOLTIP`) y botón de lanzamiento directo al Copiloto Agile EPIC. En **App Web (ID 004)** (`isCurrentSquadWeb && webMultiSprintHours.isAppWeb`), integra métricas horarias vía `consolidateAppWebMultiSprintComparison`: 5.ª tarjeta KPI superior (`HORAS NETAS CONSOLIDADAS`), 3.ª agrupación gráfica (`Por Horas Invertidas (Time Logged)` con distribución por desarrollador en Torta), fila destacada `Horas Netas Invertidas (Time Logged)` en la comparativa lado a lado (con pill de Carry-Over descontado) y subtabla colapsable `Horas por Desarrollador Lado a Lado` (`isWebDevHoursTableOpen`), manteniendo los otros 4 squads con las 4 tarjetas y 7 KPIs originales.
* **Entradas:** Sprints seleccionados en `ProductSprintsView.vue`, `useSchemaCatalogStore`, `usersStore`, `appWebHoursConsolidator.js`.
* **Salidas:** Matriz visual de contraste multi-ciclo con gráficas ECharts/SVG y puente hacia el Copiloto EPIC.

#### [src/presentation/components/Sidebar.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/Sidebar.vue)
* **Qué hace:** Barra lateral principal con microinteracciones de resplandor glow de neón en `:hover` (`#22D3EE` / `#A3E635`) para sus accesos (`Portafolios`, `Usuarios`, `Crear KPI`, `Áreas`, `Usuarios Registrados`), acceso protegido por PIN de 4 dígitos con keypad virtual, y dos acciones diferenciadas de mantenimiento: **`Limpiar Caché`** (botón cian no destructivo que limpia solo la caché del navegador y rehidrata desde Firestore) y el botón rojo **`Purgar Data`** (acción destructiva con modal de confirmación que transiciona limpiamente a `/dashboard` vía `onBeforeResubscribe` antes de reabrir suscripciones Firestore sin recarga brusca).
* **Entradas:** `portfolioStore.js`, `useAuthStore.js`, `systemFlush.js`, rutas activas.
* **Salidas:** Enrutamiento principal, modales administrativos, limpieza de caché local y purga controlada de datos.

#### [src/presentation/components/PortfolioWeeklySummaryModal.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/PortfolioWeeklySummaryModal.vue)
* **Qué hace:** Lámina Ejecutiva Semanal global del Portafolio EPIC invocada desde `DashboardView.vue` (*Resumen Ejecutivo Semanal*) bajo estética Dark-UI sobria (superficies `rgba(15, 23, 42, 0.65)`, bordes sutiles y acento superior `border-top` esmeralda/coral). Presenta Hero global en 2 columnas (`PortfolioFlowDonut.vue` horizontal con dona a la izquierda y chips a la derecha junto a `Freno Operativo Global` en grid `auto-fit` y filas ejecutivas compactas `.ew-exec-row`), cuadrícula 2×2 ocultando squads con `0` sprints, cabeceras alineadas (`Nombre + Badge + Vincular Tablero ↗` / `Anterior → Actual`), selectores de `35px` con chevron y bloqueo anti-inversión temporal, comparativa *vs. Sprint anterior* / *vs. Corte semanal previo*, chips de responsables de `26px` (`Sin asignar` en ámbar tenue), 3 tarjetas QA simétricas con badge neutro `Sin datos QA` ante ausencia de datos QA, tooltips fijables (`PortfolioFixedTooltip.vue`) y mini-modal para vincular la URL de ClickUp (`validateClickUpAuditUrl`).
* **Entradas:** `portfolioStore.js`, `sprintsStore.js`, `useSchemaCatalogStore.js`, `PortfolioWeeklyExecutiveService.js`.
* **Salidas:** Modal panorámico de estado semanal multi-squad y auditoría comparativa en tiempo real.

#### [src/presentation/components/PortfolioFlowDonut.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/PortfolioFlowDonut.vue) y [PortfolioFixedTooltip.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/PortfolioFixedTooltip.vue)
* **Qué hace:** `PortfolioFlowDonut.vue` estandariza la dona interactiva de *Flujo Activo* reutilizando directamente `buildClassicSolidPieSeries` y `formatSliceDecimal` de `echartsKit.js` (cero bordes oscuros `borderWidth: 0`, centro despejado, `radius: ['38%', '56%']`, `minShowLabelAngle: 0` para mostrar indicador coloreado y etiqueta en 2 líneas en todas las tajadas) con los 7 estados activos completos (`Aprobado`, `Listo QA`, `PR Aprob.`, `En Revisión`, `En Progreso`, `Por Hacer`, `Rechazado`), modo vertical (`236px`) para tarjetas de escuadra y modo horizontal invertido (`246px`, dona a la izquierda y controles `% | Cant.` + `↻ Reset` + chips de `26px` a la derecha) para el Hero global. `PortfolioFixedTooltip.vue` provee tooltips ejecutivos oscuros montados en `<Teleport to="body">` con soporte *Hover + Click-to-Pin* (`pinned`), cierre con `×`, clic externo o `Escape` y exclusión mutua global.
* **Entradas:** Segmentos de flujo activo desde `PortfolioWeeklySummaryModal.vue` y slots de disparador/contenido.
* **Salidas:** Visualización interactiva de flujo activo y tooltips ejecutivos fijables libres de recortes por `overflow`.

#### [src/presentation/components/charts/EpicEChart.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/charts/EpicEChart.vue) y [src/presentation/charts/echartsKit.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/charts/echartsKit.js)
* **Qué hace:** Único motor gráfico oficial de la aplicación basado en `echarts/core` (cero dependencias heredadas de `vue-echarts`, `apexcharts` o `chart.js`):
  - `charts/EpicEChart.vue`: Wrapper reactivo sobre `echarts/core` con `ResizeObserver` + `requestAnimationFrame`, transiciones limpias vía `replaceMerge` (`PieChart`, `BarChart`, `LineChart`), soporte directo de contratos de slices (`slices`, `activeKey`, `chartType`, `unitSymbol`, `@select`, `@select-key`) y `dispose()` seguro en desmontaje.
  - `echartsKit.js`: Exporta `buildEChartOption`, `buildClassicSolidPieSeries`, `buildSliceInteractiveChartOption` y `formatSliceDecimal` para vistas `Torta | Barras | Área`, centro despejado, anillo limpio sin líneas negras (`borderWidth: 0`, `padAngle: 2`, `radius: ['38%', '56%']`), `glow` contenido por tajada, líneas guía coloreadas con etiquetas envolventes de 2 líneas (`wrapPieLabelTitle` + `minShowLabelAngle: 0`), estado gráfico vacío neutro (`buildEmptySlicePieOption`, sin aro ámbar/marrón falso) y tooltip oscuro flotante (usado en Bento, Calidad QA, `PortfolioFlowDonut.vue`, `DynamicCrossMetricBuilder.vue` y `MultiSprintComparisonModal.vue`).
* **Entradas:** Series/ítems normalizados o configuración ECharts y tema activo.
* **Salidas:** Gráficos canvas de alta fidelidad a 60 FPS en Bento, Calidad QA, `PortfolioFlowDonut.vue`, Constructor Dinámico y Modales Ejecutivos.

#### [src/presentation/views/RegisteredUsersView.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/views/RegisteredUsersView.vue)
* **Qué hace:** Vista protegida para la auditoría, inspección y gestión de credenciales y roles de los usuarios registrados en Firebase Authentication pertenecientes a la organización.
* **Entradas:** Firebase Auth y Firestore (`users`).
* **Salidas:** Tabla interactiva de usuarios, estados de cuenta y opciones de desvinculación segura.

#### [src/presentation/components/CsvSchemaBadge.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/CsvSchemaBadge.vue)
* **Qué hace:** Cápsula unificada bajo tema oscuro glassmorphism (`#0B0F19` / `#111827`) para identificar visualmente el esquema del CSV en tarjetas de Sprint, cabecera analítica de `SprintMetricsView.vue`, modal de pre-ingesta `SprintModal.vue` y laboratorio `SprintParityLabModal.vue`:
  - **Todas las Columnas (`TODAS LAS COLUMNAS · N campos`):** Cristal cian (`bg-cyan-500/12 border border-cyan-400/50 text-cyan-100`).
  - **Solo Columnas Visibles (`SOLO COLUMNAS VISIBLES · N campos`):** Cristal slate/blanco (`bg-white/10 border border-slate-300/50 text-slate-100`).
* **Entradas:** Objeto `sprint`, `audit`, o props directas (`exportType`, `columnCount`, `label`, `size`).
* **Salidas:** Píldora legible con icono `<FileSpreadsheet />` y separador limpio `·`.

#### [src/presentation/components/SprintModal.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/SprintModal.vue)
* **Qué hace:** Modal de creación y edición de Sprints. Contiene la zona drag-and-drop de archivos CSV con soporte de selección múltiple, ejecuta el validador pre-ingesta (`detectCsvOriginSquad` + `detectNestedMultiListLevel`), muestra el banner rojo ante discrepancia de Squad, alinea en una fila única `<CsvSchemaBadge>` junto a la píldora compacta no bloqueante (`⚠ Anidado: N/Total · K ruta(s)`) con dos zonas interactivas mutuamente excluyentes (popover minimalista de rutas `Space › Folder › List` vía `toggleNestedRoutesPopover` e ícono circular `ⓘ` para tooltip explicativo `nestedTooltipState`), y autogenera títulos limpios sin sufijos de exportación CSV mediante `formatCleanSprintTitle`.
* **Entradas:** Archivo CSV del usuario y Squad seleccionado.
* **Salidas:** Dispara la creación del Sprint hacia `sprintsStore.js`.

#### [src/presentation/components/SprintParityVerdictModal.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/SprintParityVerdictModal.vue)
* **Qué hace:** Modal de veredicto inmediato tras la ingesta de un Sprint. Compara automáticamente con el Sprint gemelo detectado en el mismo Squad y muestra una tarjeta visual grande: **Verde (`PARIDAD VERIFICADA · Δ 0`)** cuando los 7 KPIs coinciden con cero diferencias, o **Rojo (`SIN PARIDAD DETECTADA`)** detallando las discrepancias exactas.
* **Entradas:** Objeto `verdictSummary` generado por `sprintParityComparator.js`.
* **Salidas:** Presentación visual al usuario con botón para profundizar en la matriz detallada.

#### [src/presentation/components/SprintParityLabModal.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/SprintParityLabModal.vue)
* **Qué hace:** Laboratorio exhaustivo de paridad dual dividido en dos paneles (`PARTE 1 · LADO IZQUIERDO` vs `PARTE 2 · LADO DERECHO`) para contrastar cortes CSV (`Solo Columnas Visibles` vs `Todas las Columnas`) o cualquier par de Sprints dentro del squad. Integra `<CsvSchemaBadge>`, títulos limpios (`formatCleanSprintTitle`), delta de filas y exportación del reporte técnico en Markdown.
* **Entradas:** `schemaStore`, `sprintParityComparator.js`, `sprintTitleFormatter.js`.
* **Salidas:** Comparación fila a fila de KPIs y discrepancias, junto con informe descargable `.md`.

#### [src/presentation/components/sprints/SprintBentoKpiDashboard.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/sprints/SprintBentoKpiDashboard.vue)
* **Qué hace:** Tablero ejecutivo Bento Grid modular con los indicadores analíticos (`KPI 01` al `KPI 09`) del Sprint:
  - `KPI 01`: Avance General Ponderado.
  - `KPI 02`: Listo para Entregar + En Proceso de Cierre.
  - `KPI 03`: Dificultad del Trabajo y Tiempos de Espera.
  - `KPI 04`: Frenos y Bloqueos Operativos / Horas Invertidas (`App Web`): Muestra la barra unificada de **Horas Reales Invertidas** con Horas Netas deduplicadas al minuto y pastilla informativa de **`Carry-Over: Xh Ym`** (horas previas ya registradas).
  - `KPI 05`: Tiempos de Espera y Dificultad por Complejidad.
  - `KPI 06`: Estado del Trabajo en el Flujo (Área suave por estado ClickUp y reescalado dinámico).
  - `KPI 07`: Tipos de Tareas (Historias, Tareas Técnicas, Errores).
  - `KPI 08`: Ritmo por Persona: Sincronizado en tiempo real con las horas netas deduplicadas por desarrollador (sin doble conteo de carry-over), selector de unidades (`Horas` predeterminado en `App Web`, `%`, `Cant.`, `Días`), leyenda de pesos oficiales (`Progreso 25% · Rev. 50% · PR 70% · QA 90%`), sparklines SVG, Drag & Drop físico a 60 FPS (`⋮⋮`) habilitado para todos los integrantes e inclusive `Sin asignar` (`__unassigned__`), y sub-panel ejecutivo `RESUMEN OPERATIVO DEL SQUAD` (grilla 2×2 cuando hay `<= 3` filas).
  - `KPI 09` / **Calidad QA Profunda**: Errores y calidad de entrega con apoyo cruzado + los 3 módulos homologados (`Calidad QA · Bugs Resueltos`, `Tiempo y Complejidad` y `Reincidencia e Impacto`) sobre lienzo de `255px` con `charts/EpicEChart.vue` + `echartsKit.js` (`buildClassicSolidPieSeries` + `buildSliceInteractiveChartOption`), conectados a `BugQualityDeepIndicatorsCalculator.js`. Ante ausencia de datos en origen oculta controles y chips muertos mostrando un Empty State ejecutivo (`Sin columnas QA en este CSV`), bloquea `Días` manteniendo `%` cuando no hay fechas QA y presenta pie nivelado con pastilla ámbar compacta de recomendación ClickUp (`.bento-qa-rec-pill`).
  - **Drag & Drop Físico en Paneles Bento (`startBentoPointerDnd`):** Clon flotante a 60 FPS (`requestAnimationFrame`), hueco punteado (`.epic-dnd-placeholder`), transiciones FLIP (`epic-dnd`) y persistencia de paneles en `localStorage` (`metricasv2_bento_panels_*`).
  - **Barra de Filtro `Corte del Sprint` y Modal Auditor Mensual (Mejora 06B):** Reemplaza el selector de meses cruzados por la píldora fija del período oficial del Sprint (`sprintPeriodCutLabel`, p. ej. `Corte del Sprint · 09 Nov – 20 Nov 2026`), filtro opcional `Desde` — `Hasta` con restablecimiento al universo completo del ciclo, y botón cian `#00D4FF` a la derecha (`Ver Consolidado Mensual ({Mes})`) que abre el modal auditor mensual aislado mediante `<Teleport to="body">` (`isMonthlyConsolidationModalOpen`).
  - **Botón Flotante Fijo (FAB):** Despliegue Speed Dial con la Mascota 3D de Epic, alternador de formatos (`Torta`, `Barras`, `Área`), filtros de vista y auto-reset al formato predeterminado.
* **Entradas:** `bentoSprintAnalytics.js`, `BugQualityDeepIndicatorsCalculator.js`, `sprintsStore.js`, `appWebHoursConsolidator.js`.
* **Salidas:** Interfaz gráfica reactiva con curvas de brillo SVG y gráficos Apache ECharts unificados (`charts/EpicEChart.vue` + `echartsKit.js`), modales de auditoría y temas ejecutivos.

#### [src/presentation/components/sprints/SprintDeveloperCardsSection.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/sprints/SprintDeveloperCardsSection.vue)
* **Qué hace:** Sección de `Carga Operativa y Avance Individual por Desarrollador` en grilla de 5 columnas (`bento-five-col-grid`) construida 100% desde la columna `Assignee` real del CSV (`distributeRowsToDevelopers`, cero mezcla con otros stores). Integra:
  1. **Panel "Distribución de Carga Operativa"** (span dinámico de 2, 3 o 4 columnas): cápsulas verticales de `175px` con línea de `Equilibrio ideal · {X}%`, columna ámbar separada para `Sin asignar`, toggle `[Horas | %]` en **App Web** y sub-panel **`DIAGNÓSTICO DE BALANCE`** (*Pico de Concentración*, *Promedio Asignado* y *Bolsa Sin Asignar*).
  2. **Tarjetas Uniformes con Drag & Drop Físico (60 FPS + FLIP):** Tirador de 6 puntos (`.dev-card-drag-grip`) habilitado en **todas** las tarjetas incluyendo **`Sin asignar`**, con clon flotante, hueco punteado, persistencia por Squad (`metricasv2_dev_order_*`), botón `Restablecer orden`, avatar con badge `★ Aprobador MR`, desglose de tipos (`Hist.`, `Ép.`, `Tar.`, `Bug`/`Bugs`), horas propias (`App Web`, reloj Lucide único `<Clock />`), desvinculación/reincorporación por Sprint (`Trash2` + modal `integrantes desvinculados`), dona de avance ponderado, filas de estado clicables y desplegable `fuera de ciclo`.
* **Entradas:** Tareas reales del Sprint, desglose `developerWorkload.js` y consolidación neta de `appWebHoursConsolidator.js`.
* **Salidas:** Gráfica de balance operativo, cuadrícula reordenable de tarjetas por desarrollador (incluyendo `Sin asignar`) y modal auditor de tareas asignadas.

---

### 6.6. Transversales (`src/utils/`, `src/presentation/utils/`, `functions/`)

#### [src/utils/sprintParityComparator.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/utils/sprintParityComparator.js)
* **Qué hace:** Motor matemático de comparación y auditoría de paridad dual. Identifica automáticamente Sprints gemelos dentro del mismo squad ($\ge 50\%$ de `Task ID`s coincidentes o nombres base compatibles) y genera el diagnóstico `verdictSummary` con deltas $\Delta$ de cada métrica troncal.
* **Entradas:** Dos Sprints normalizados (ej. corte corto vs corte extendido).
* **Salidas:** Alimenta a `SprintParityVerdictModal.vue` y `SprintParityLabModal.vue`.

#### [src/presentation/utils/appWebMonthlyAuditExporter.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/utils/appWebMonthlyAuditExporter.js)
* **Qué hace:** Motor de exportación directa **exclusivo para App Web (ID 004)** sin librerías externas pesadas que toma exactamente la lista activa del modal *Auditoría Mensual de Horas* (`filteredMonthlyAuditTasks`, respetando el mes/sprint seleccionado en el dropdown, integrante bloqueado y búsqueda):
  - `exportAppWebMonthlyAuditToExcel`: Genera un libro Excel nativo SpreadsheetML UTF-8 (`.xls`) con bloque de resumen ejecutivo (horas netas, tareas únicas, duplicadas omitidas, resumen por integrante y conteo de auditoría documental de HUs), tabla de 12 columnas con ajuste de texto (`WrapText`), altura de fila auto-calculada, semáforo de color en `JUSTIFICACIÓN / RESPALDO DE HORAS`, texto íntegro de `CONTEXTO / DESCRIPCIÓN DE LA HU` y `COMENTARIOS EN CLICKUP` (o `"No posee contexto"` / `"No posee comentarios"`), fila de totales e hipervínculos clicables (`ss:HRef`) hacia ClickUp.
  - `exportAppWebMonthlyAuditToPdf`: Genera un archivo binario PDF 1.4 nativo en formato **A4 Horizontal** con paginación automática, resumen ejecutivo y documental, píldora de respaldo de horas por tarea, bloque documental de 2 columnas (`Contexto HU` | `Comentarios ClickUp`) debajo de cada HU y anotaciones `/URI` clicables sobre `#TaskID` y el botón `Abrir ->` hacia ClickUp.
* **Entradas:** `activeMonthlySummary`, `filteredMonthlyAuditTasks`, `resolvedLockedDevSummary`, `activeMonthlyDevelopersWithHours` y `monthlyAuditSearch` desde `ProductSprintsView.vue`.
* **Salidas:** Descarga directa en navegador de archivos `.xls` y `.pdf` con nombre normalizado por período/sprint e integrante.

#### [src/presentation/utils/systemFlush.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/utils/systemFlush.js)
* **Qué hace:** Módulo maestro de mantenimiento y saneamiento desde `Sidebar.vue`:
  - `executeBrowserCacheOnlyFlush` (**`Limpiar Caché`**): Purga únicamente cachés locales del navegador (`localStorage`, `sessionStorage`, cachés en memoria y worker) y rehidrata los datos desde Cloud Firestore sin eliminar registros remotos.
  - `executeMasterSystemFlush` (**`Purgar Data`**): Detiene suscripciones en tiempo real, purga en lotes (`writeBatch`) las colecciones `sprints` (y subcolecciones `tasks`, `rows`, `items`), `users`, `epic_users_registry`, `user_roles`, esquemas y métricas dinámicas en Firestore, vacía IndexedDB/`localStorage`/`sessionStorage`, re-siembra limpiamente los 5 Portafolios base en `squads` y las 6 `areas` base vacías (preservando la sesión `admin@epicapp.io` y cuentas registradas protegidas), y soporta los hooks `onBeforeResubscribe` y `skipResubscribe` para navegar a una ruta limpia antes de reabrir listeners `onSnapshot`.
* **Entradas:** Invocado desde los botones **`Limpiar Caché`** o **`Purgar Data`** en `Sidebar.vue` (y acciones administrativas en `UsersView.vue`).
* **Salidas:** Rehidratación limpia local o reinicio atómico completo en Firestore y navegador.

---

## 7. Experiencia de Usuario (UI/UX) y Tablero Interactivo

### 7.1. Mascota Decorativa Inerte, Botón `↑` Auto-Visible y Selectores Locales de Gráfica
- **Mascota 100% Inerte (`position: fixed; bottom: 20px; right: 16px; z-index: 50`):** Renderiza la mascota corporativa 3D (`src/assets/epic-mascot-fab.png`) con resplandor Epic Glow (`#A3E635` / `#00D4FF`) como elemento puramente decorativo sin clics ni tooltips flotantes, evitando cualquier solapamiento con tarjetas o botones.
- **Botón Circular `↑` Auto-Visible al Bajar:** Ubicado directamente sobre el eje vertical de la mascota (`epic-fab-option-idle`); permanece oculto en la zona superior de KPIs (`scrollY <= 400px`), aparece automáticamente al descender hacia las secciones inferiores (`scrollY > 400px`) y retorna de golpe al inicio (`behavior: 'instant'`) ocultándose al llegar arriba.
- **Selectores Independientes `Dona | Barras | Área` en Cada Tarjeta KPI:** Cada módulo gráfico (`KPI 06 Estado del Trabajo`, `KPI 03 Espera Post-Desarrollo` y `KPI 07 Errores / Bugs`) administra su estado local (`chartTypeByKpi`) iniciando en `Dona` y alternando en tiempo real mediante `EpicEChart.vue` con cabeceras alineadas en una sola línea (`flex-nowrap`), resaltado interactivo (`100% / 25%`) y respaldos activos cuando falta columna de `Complejidad` o existen `0h 00m` en bugs.

### 7.2. Orden Canónico (`KPI 01`–`KPI 08` + `ANEXO OPERATIVO`), `Drag & Drop` (`⠿`) y Separación Modular (`Squad` vs. `Auditoría`)
Las tarjetas y secciones de la vista de métricas (`SprintMetricsView.vue` y `SprintBentoKpiDashboard.vue`) mantienen un flujo ejecutivo secuencial y dividen las barras colapsables inferiores en dos bloques visualmente diferenciados mediante separadores sutiles (`border-slate-800/80`):
1. **Bloque A (Grilla de 4 columnas, `KPI 01` – `KPI 04`):** *Avance Real del Sprint*, *Listo para Entregar*, *Demora en Revisión y QA* y *Tareas Detenidas o Críticas*, acompañado debajo por la banda condicional de *Horas Reales Invertidas en el Sprint* exclusiva para **App Web**.
2. **Bloque B (Grilla uniforme `2×2`, `KPI 05` – `KPI 08`):**
   - *KPI 05 · Tareas de Valor vs. Bugs del Sprint:* Comparador simétrico (`Tareas de Construcción` vs. `Bugs del Sprint`) y 4 tarjetas de tipo (`Épica directa`, `Historia de usuario`, `Tarea técnica`, `Bug / Error`) distribuidas de forma compacta (`flex-1` / `auto-rows-fr` y `tabular-nums`) sin huecos vacíos entre `Horas`, `Cantidad` y `%`.
   - *KPI 06 · Estado del Trabajo en el Flujo* y *KPI 07 · Errores / Bugs*.
   - *KPI 08 · Ritmo por Persona*, con lista interna desplazable y *Resumen Operativo del Squad* integrado en el pie de la misma tarjeta.
3. **Bloque C (`ANEXO OPERATIVO · Espera Post-Desarrollo y Complejidad`):** Banda horizontal de ancho completo (`3 × 4` columnas) con gráfica local, *Frenos en cola post-desarrollo* y *Desglose por complejidad* (con subtítulo claro *"Nivel de dificultad o estimación de las tareas que están en espera."*, cifras `tabular-nums` y avisos humanos diferenciados cuando falta la columna o todas las tareas están sin estimar).
4. **Grupo Inferior 1 — `OPERACIÓN Y ENTREGABLES DEL SQUAD`:** `Detalle Operativo Individual por Desarrollador` (`Equipo Activo`) y `Tabla Detallada de Tareas y Entregables (ClickUp)`.
5. **Grupo Inferior 2 — `AUDITORÍA Y CALIDAD DE DATOS`:** `Control y Calidad de Datos del Tablero` (`Ver Revisión de Datos` + tooltip ejecutivo fijable `ⓘ`) y `Auditoría de Campos e Inconsistencias del CSV` (`Ver Auditoría de Campos e Inconsistencias (Modal)`).

*Gobernanza del Arrastre, Restauración Canónica y Flags de Control:* El reordenamiento interno de tarjetas KPI (`topKpisOrder` y `middleKpisOrder`, con intercambio 2D desde `⠿` o cabecera no interactiva) persiste en `metricas_kpi_order_v3_` y habilita el botón **`↺ Restaurar orden (01–08)`** en la cabecera de `SprintMetricsView.vue` cuando existe un orden personalizado; el orden inferior se guarda bajo `epic_sprint_lower_sections_order_v2`. Todos los íconos `ⓘ` cuentan con tooltips ejecutivos fijables (`📌 Fijo en pantalla`, cierre con `✕`, clic fuera o `Escape`), y los controles de ocultar KPIs / constructor dinámico quedan preservados detrás de los flags `ENABLE_KPI_VISIBILITY_CONTROLS = false` y `ENABLE_CUSTOM_METRICS_SECTION = false`.

### 7.3. Claridad de Lenguaje y Simplificación de Títulos
Se sustituyó la jerga técnica o ambigua por terminología transparente y directa:
- **"Tabla Detallada de Tareas y Entregables (ClickUp)":** Con subtítulo explicativo de búsqueda y filtros rápidos en vivo.
- **"Control y Calidad de Datos del Tablero":** Enfocado en el estado de tareas registradas y detección de datos faltantes.
- Subtítulos claros en todos los módulos de indicadores (`KPI 01`–`KPI 08` y `ANEXO OPERATIVO`) para facilitar la comprensión directiva.

### 7.4. Modernización de KPI 06 (`Estado del Trabajo en el Flujo` · `[Ranking | Embudo]`)
- **Controles Rotulados y Modos Gráficos Independientes:** Controles separados visualmente mediante rótulos sutiles para **Unidad** (`Horas | Cantidad | %`), **Forma de gráfica** (`[Dona | Barras | Área]`) y **Vista lateral** (`[Ranking | Embudo]`), con reescalado dinámico en vivo y sincronización bidireccional hover/selección mediante `EpicEChart.vue` (`hover` / `hover-out` y foco `100% / 25%` en dona, barras y área).
- **Aislamiento de Filtros y Etiqueta Visible `Mostrando: ...`:** Al seleccionar una agrupación de `Embudo` (*Entrega / Cierre*, *Retenido en Revisión*, *Ejecución Activa*, *Cola y Fricción*), una porción/barra/punto en la gráfica o activar/desactivar estados en `Ranking`, se muestra junto a **`↺ Reset`** la etiqueta **`Mostrando: <Filtro>`**; al pulsar **`↺ Reset`** se limpia el filtro y se oculta la etiqueta.
- **Prioridad Horaria en `App Web`:** En **`App Web`** prioriza `Horas` por defecto (barras, orden descendente y porcentajes sobre `Time Logged` neto sin Rollup, ej. `116h 03m · 60,6% (5)` y pie `Horas propias del Sprint`); en el resto de squads opera sobre `%` y cantidad de entregables (`Universo entregable`), manteniendo el tooltip explicativo fijable (`ⓘ`) para perfiles directivos y no técnicos.

### 7.5. Optimización de KPI 08 (Ritmo por Persona)
- **Fichas Compactas en Una Sola Línea:** Distribución optimizada (`72%` barra segmentada / `28%` sparkline) con los contadores de estado y promedio de días (`0d prom.`) compactados en una única línea horizontal continua sin saltos de renglón (`whitespace-nowrap`), además de selector de unidades (`Horas` predeterminado en `App Web`, `%`, `Cant.`, `Días`) y leyenda de pesos (`Progreso 25% · Rev. 50% · PR 70% · QA 90%`).
- **Desacoplamiento de Arrastre Físico (60 FPS) y Auditoría:** Arrastrar desde el tirador `⋮⋮` genera un clon flotante (`Floating Ghost` con `requestAnimationFrame`) y reordena libremente la posición de cualquier integrante —incluyendo la tarjeta **`Sin asignar` / `Sin responsable`**— mediante intercambio de punto medio y animación FLIP; hacer clic sobre la tarjeta abre inmediatamente la **Auditoría de tareas asignadas**.
- **Integración de "Sin asignar" y Sub-Panel Ejecutivo:** Inclusión nativa de la tarjeta ámbar `⚠️ Sin asignar` con barra segmentada, sparkline, tirador drag & drop y clic de auditoría, además del sub-panel **`RESUMEN OPERATIVO DEL SQUAD`** (grilla 2×2 con Avance Equipo, Volumen/Horas Netas, En Revisión/PR/QA y Ciclo Medio) cuando hay hasta 3 filas visibles.

### 7.6. Copiloto Agile EPIC: Asistente Ejecutivo con Locución Sincronizada y Ondas Stitch
El Copiloto Agile EPIC (`EpicCopilotAgent.vue`) constituye el centro multimodal de diagnóstico inteligente del sistema:
- **Locución y Prosodia Sincronizada:** Utiliza `window.speechSynthesis` con colas de oraciones optimizadas para eliminar silencios inter-frase. El streaming palabra por palabra en pantalla se sincroniza con el motor de voz mediante ponderación fonética proporcional a la longitud de cada vocablo.
- **Expresión Dual Numérica / Fonética:** Las cifras y porcentajes se muestran en la interfaz en formato numérico limpio (`10.7%`, `204 entregables`, `6.0 d`), mientras que el sintetizador de voz los pronuncia de manera natural y desglosada (*"diez punto siete por ciento"*, *"doscientos cuatro entregables"*).
- **Ondas Dinámicas de Neón Stitch:** Visualizador SVG con dos cintas sinusoidales continuas de neón en Azul Cyan (`#00F5FF`) y Verde Lima (`#A3E635`), acompañadas de una armónica punteada en `#22D3EE` y nodos de amplitud pulsantes con filtro Gaussian Glow (`vectorNeonGlow`).
- **Avatar 3D y Transición de Video:** Intercambio fluido entre el video en reposo (`public/idle.mp4`) y el video de locución (`public/talking.mp4`) con recorte esférico completo en la cúpula superior de la cabeza y badge interactivo `HABLANDO EN VIVO`.
- **Desplegables de Narrativa Persistente:** Cada tarjeta ejecutiva (Punto 1: Avance y Ritmo, Punto 2: Cuellos de Botella, Punto 3: Plan de Mejoras) incluye un control `"Ver narrativa"` / `"Ocultar narrativa"` interactivo y persistente que no se resetea al alternar entre tarjetas o consultar el chat.
- **Interrupción Segura y Cambio de Foco:** Al seleccionar otra tarjeta mientras el asistente habla, la síntesis se cancela de forma controlada (`speechSynthesis.cancel()`) con un intervalo de estabilización de 150 ms para evitar que Web Speech se congele o pierda el foco en navegadores basados en Chromium.
- **Chat Ejecutivo con Scroll Independiente:** La columna derecha del chat dispone de flexbox estricto (`overflow-y: auto; flex: 1; min-height: 0;`), manteniendo siempre visibles los chips rápidos de consulta y la barra de entrada de texto inferior sin desbordar el modal.

### 7.7. Microinteracciones de Neón Glow en Barra Lateral (Sidebar)
Todos los accesos y botones de la barra lateral (`Sidebar.vue`) cuentan con efectos hover de resplandor neón:
- Acentos reactivos con fondo cian atenuado (`hover:bg-[#22D3EE]/10`) y borde iluminado (`hover:border-[#22D3EE]/45`).
- Sombra volumétrica de alta fidelidad (`hover:shadow-[0_0_18px_rgba(34,211,238,0.35)]`).
- Íconos con filtro de brillo `drop-shadow-[0_0_8px_rgba(34,211,238,0.6)]`.
- Acceso a **Usuarios Registrados** protegido por un PIN de seguridad de 4 dígitos con teclado numérico virtual.

### 7.8. Comparativa Multi-Sprint y Limpieza de Barra de Selección
En `ProductSprintsView.vue`, la barra de selección flotante fue simplificada:
- Se removió el botón redundante de apertura, concentrando la acción de comparar en el botón superior destacado `Comparar Sprints (N)`.
- Se conservó la acción de deselección inmediata `Limpiar selección`.
- El modal comparativo multi-sprint (`MultiSprintComparisonModal.vue`) permite evaluar en paralelo el progreso, los cuellos de botella y la estabilidad de entregables de múltiples sprints del squad de forma simultánea; en **App Web (ID 004)** añade además el bloque horario comparativo descrito en la [Sección 8.7](#87-integración-horaria-en-comparativa-multi-sprint-exclusivo-app-web--mejora-06b).

### 7.9. Limpieza Transversal de Títulos y Cápsula Unificada `CsvSchemaBadge.vue`
Para eliminar ruido visual en todos los portafolios (**Backend Core**, **Blockchain**, **App Mobile**, **App Web** y **Dinacode / SAE**):
- **Sanitización Automática (`sprintTitleFormatter.js`):** La función pura `formatCleanSprintTitle` remueve sufijos redundantes de exportación CSV (`— SOLO COLUMNAS VISIBLES`, `- TODAS LAS COLUMNAS`) y rangos de fechas entre paréntesis cuando el componente ya renderiza el badge oficial (`📅 DD/MM/YYYY — DD/MM/YYYY`), conservando marcadores válidos como `(2)` o `(Corte 2)` y respetando sin alteración los documentos previos en Firestore.
- **Cápsula Visual `CsvSchemaBadge.vue`:** Estandariza la identificación de archivos CSV en tarjetas (`ProductSprintsView.vue`), cabecera analítica (`SprintMetricsView.vue`), validación/lote (`SprintModal.vue`) y paridad (`SprintParityLabModal.vue`) mediante estilo cristal oscuro (`TODAS LAS COLUMNAS · 46 campos` en cian sutil y `SOLO COLUMNAS VISIBLES · 17 campos` en slate/blanco), icono `<FileSpreadsheet />` y separador limpio `·`.

### 7.10. Jerarquía de Detección de Squad e Ingesta Multi-Lista ClickUp
Con el fin de evitar falsos bloqueos cuando los bugs de un sprint se alojan en carpetas o listas compartidas de QA en ClickUp:
- **Jerarquía de Precedencia (`detectCsvOriginSquad`):** Prioridad 1 por nombre explícito del archivo CSV; Prioridad 2 por lista de producto encima de `QA` (`QA - App Web` → `App Web`, `QA - App Móvil` → `App Mobile`, `QA - Backend` → `Backend Core`, `QA - Blockchain` → `Blockchain`, omitiendo `Shared with me` y `hidden`); Prioridad 2.5 por mayoría de `Assignee`s; y `QA` únicamente como último recurso. El candado bloqueante rojo permanece estricto ante discrepancia real entre squads.
- **Fila Única de Badges + Píldora Compacta "Anidado" con Popover de Rutas e Ícono `ⓘ` (`SprintModal.vue`):**
  - **Alineación Limpia:** La píldora ámbar se renderiza junto a `<CsvSchemaBadge />` en la misma fila superior sin saltos forzados ni líneas amarillas redundantes debajo de la tarjeta.
  - **Zona Interactiva Izquierda (`toggleNestedRoutesPopover`):** Presenta `⚠ Anidado: N/Total · K ruta(s)` (`text-xs`, fondo ámbar oscuro Epic) y despliega al hacer clic un popover minimalista (`nestedRoutesPopoverState`, `<Teleport to="body">`) con el conteo por ruta jerárquica `Space › Folder › List` extraída de `sourceBreakdown`.
  - **Zona Interactiva Derecha (`ⓘ` + `nestedTooltipState`):** Botón circular separado para explicar el origen del aviso (*¿Qué significa este aviso?*), con exclusión mutua respecto al popover de rutas y cierre limpio ante clic externo, scroll o tecla `Escape`, manteniendo la ingesta 100% no bloqueante.

### 7.11. Carga Operativa por Desarrollador, Aislamiento CSV-Only y Drag & Drop Completo (Incluido `Sin asignar`)
- **Gráfica Integrada de Distribución de Carga (`SprintDeveloperCardsSection.vue`):** En la grilla de 5 columnas (`bento-five-col-grid`), la primera tarjeta se adapta automáticamente en 2, 3 o 4 columnas (`workloadChartColSpan`), mostrando tubos verticales de `175px` con línea punteada `Equilibrio ideal · {X}%`, columna ámbar separada para `Sin asignar`, toggle `[Horas | % Participación]` en **App Web** y el sub-panel **`DIAGNÓSTICO DE BALANCE`** (*Pico de Concentración*, *Promedio Asignado* y *Bolsa Sin Asignar*).
- **Fidelidad Estricta de Asignados (CSV-Only):** Las tarjetas se construyen exclusivamente desde la columna `Assignee` real del CSV (`distributeRowsToDevelopers`), sin heredar `assigneeInherited` desde tareas padre/épicas, sin mezclar usuarios de otros stores/seeds, excluyendo al `Aprobador MR` como ejecutor en tareas co-asignadas y omitiendo Épicas contenedoras sin horas propias.
- **Drag & Drop Físico 60 FPS en Todas las Tarjetas (Incluida `Sin asignar`):** Todas las tarjetas de la grilla —incluida **`Sin asignar`**— incorporan el tirador de 6 puntos (`.dev-card-drag-grip`) a la izquierda del avatar para reordenar libremente con clon flotante (`Floating Ghost` vía `requestAnimationFrame`), hueco punteado (`.epic-dnd-placeholder`), transición FLIP, cancelación con `Escape`, persistencia en `localStorage` (`metricasv2_dev_order_*`) y botón **`Restablecer orden`** para volver al ordenamiento automático (con `Sin asignar` al final).
- **Tooltips Inmunes a Overflow en Comparativa Multi-Sprint (`MultiSprintComparisonModal.vue`):** Los avisos ejecutivos (como `PR_APPROVED_EXEC_TOOLTIP`) se montan mediante `<Teleport to="body">` (`execHoverTip`) y las donas usan `.donut-chart-shell` (`overflow: visible !important`) para evitar recortes en contenedores con scroll horizontal.

---

## 8. Motor de Horas Exclusivo para App Web (Deduplicación por Task ID, Carry-Over, Consolidado Mensual y Fix Doble Corte)

Para satisfacer la necesidad de imputación y auditoría horaria de la célula **App Web (ID 004)** sin distorsionar las métricas del resto de los equipos de ingeniería, EPIC implementa un motor puro de cálculo en memoria (`src/application/metrics/appWebHoursConsolidator.js`). Este motor opera bajo una estricta política de **Cero Doble Conteo**, resolviendo deduplicación de tareas, transferencias entre sprints (Carry-Over), consolidación mensual y compatibilidad con dobles cortes CSV.

### 8.1. Candado Inviolable de Squad (`isAppWebContext`)

> [!IMPORTANT]
> Toda la lógica, componentes visuales, filtros y modales de horas aplican **únicamente** cuando el proyecto activo es **App Web (ID 004)** (`isAppWebSquad === true`).
> En **Backend Core**, **Blockchain**, **App Mobile** y **Dinacode / SAE**, las horas permanecen 100% inactivadas y ocultas para evitar desinformación por imputaciones asimétricas.

El evaluador `isAppWebContext(context)` verifica:
* Identificador o código de squad (`code === '004'`, `id === 'app-web'`, `productId === 'app-web'`).
* Nombre normalizado (`name` que incluya `"app web"` o `"web"`).
* Rechazo categórico de contextos pertenecientes a `mobile`, `backend`, `blockchain` o `sae`.

---

### 8.2. Reglas Base: Cero Doble Conteo y Horas Propias Directas sin Resta Padre-Hijo ni Rollup (Fix 06B)

1. **Horas Propias Directas sin Resta Padre-Hijo ni `Time Logged Rolled Up`:**
   En las exportaciones CSV de ClickUp, la columna `Time Logged` de una Épica o tarea padre contiene **exclusivamente** su tiempo propio directo (no incluye el tiempo de sus subtareas), mientras que el acumulado jerárquico viene separado en `Time Logged Rolled Up`.
   - Para eliminar pérdidas artificiales (como el descuento de `-10h 28m` observado al restar la subtarea `17tnjrapk9t` a la Épica `17tnjrapk53`, donde `Time Logged = 31h 34m` y `Rolled Up = 42h 02m`), **tanto el extractor del motor (`extractTaskOwnTimeLoggedMs` en `appWebHoursConsolidator.js`) como el normalizador del parser (`consolidateHierarchyAndAppWebHours` en `CsvIngestionAdapter.js`)** preservan íntegramente `Time Logged` directo sin restar hijos y descartando terminantemente `Time Logged Rolled Up` en las sumas.
   - Con ello, casos reales como Sprint 6 conservan el desglose exacto (`Adriana Alfonzo 42h 02m`, `Carlos González 51h 04m`, `Ludwins Robles 31h 46m`, Total **`124h 52m`**, listas finales `82h 38m` / `66,2%`).
2. **Formateo Uniforme de Minutos a Dos Dígitos (`Xh YYm`):**
   `formatHoursMinutesPadded` y `formatMsAsHoursMinutes` normalizan la presentación visual en barras, tarjetas, modales y comparativas (`42h 02m`, `51h 04m`, `84h 05m`, `115h 08m`).
3. **Orden Cronológico Invariante:**
   Los sprints de App Web se ordenan temporalmente según su fecha de cierre (`endDate`), con fallback a fecha de inicio (`startDate`) o marca de creación (`createdAt`).

---

### 8.3. Nivel Sprint: Horas Netas y Carry-Over Deduplicado (Mejora 02)

Cuando una tarea se extiende a lo largo de varios sprints o se arrastra como deuda técnica (Carry-Over), ClickUp exporta el tiempo acumulado histórico total de la tarea. Para reflejar el esfuerzo real realizado dentro del Sprint activo:

* **Ecuación de Horas Netas del Sprint:**
  $$\text{netMs} = \max(0, \text{currentSprintMs} - \text{previousSprintMs})$$
* **Ecuación de Horas de Arrastre (Carry-Over):**
  $$\text{carryOverMs} = \min(\text{currentSprintMs}, \text{previousSprintMs})$$
* **Deduplicación interna por `Task ID`:** Si un mismo `Task ID` aparece repetido dentro del mismo dataset de un sprint (ej. cortes duplicados o subidas mixtas), el motor unifica las filas mediante `Math.max` antes de agregarlas al total.
* **Sincronización al Minuto en 3 Bloques UI:**
  1. **Barra "Horas Reales Invertidas en el Sprint":** Muestra `Total registrado: Xh Ym` correspondiente a las **Horas Netas** del sprint, y añade la pastilla informativa interactiva **`Carry-Over: Xh Ym`** con tooltip explicativo.
  2. **KPI 08 ("Ritmo por Persona"):** Sincroniza al minuto las horas netas deduplicadas por cada colaborador.
  3. **Tarjetas de Desarrolladores (`SprintDeveloperCardsSection.vue`):** Presenta las horas netas individuales por desarrollador y por tarea, garantizando que la suma cuadre exactamente con la barra principal.

---

### 8.4. Nivel Mensual: Consolidación Descendente sin Tareas Repetidas (Mejora 01 + 06B)

El consolidado mensual agrupa los Sprints por mes calendario (`YYYY-MM`, ej. `2026-11` → `Noviembre 2026`):

* **Deduplicación Estricta por `Task ID`:** Si una tarea aparece en múltiples sprints del mismo mes (por quincenas consecutivas o por cargar ambos cortes del mismo sprint), **se cuenta exactamente una sola vez**. El motor conserva la entrada del sprint más reciente del mes (o el valor máximo de horas en empate).
* **Deltas contra Meses Precedentes:** Si la tarea ya registraba horas en meses anteriores (`prevMonthMaxMs`), las horas imputadas al mes activo corresponden exclusivamente al delta:
  $$\text{monthlyNetMs} = \max(0, \text{currentMonthMs} - \text{prevMonthMaxMs})$$
* **Orden Descendente Estricto y Preselección del Mes Más Reciente:** `consolidateAppWebMonthlyHours` ordena `months` de más reciente a más antiguo (`b.monthKey.localeCompare(a.monthKey)`) y expone `latestMonthKey`. En `ProductSprintsView.vue`, `sortedConsolidatedMonths` y `hasManualConsolidatedMonthSelection` preseleccionan automáticamente el ciclo mensual más reciente con sprints cargados (ej. `Noviembre 2026 · 124h 52m` antes que `Octubre 2026 · 191h 37m`).
* **Salida Analítica Mensual:**
  * `totalNetHoursMs` y `formattedHours` (`Xh Ym`).
  * `uniqueTasksWithHours`: tareas únicas con tiempo registrado.
  * `omittedDuplicateTaskCount`: volumen de instancias duplicadas neutralizadas.
  * `sprintsIncludedCount`: cantidad de sprints que aportaron datos al mes.
  * `byDeveloper`: desglose deduplicado por colaborador (`name`, `netHoursMs`, `formattedHours`, `uniqueTasksCount`, `sharePercent`).

---

### 8.5. Fix de Doble Corte CSV, Rango Real de Fechas y Simplificación de `Corte Web` (Mejora 06 + 06B)

#### A) Solución al Bug del `0` en Doble Corte (`Visibles` + `Todas las Columnas`)
* **Problema identificado:** Al cargar ambas exportaciones del mismo sprint quincenal (`09/11/2026 – 20/11/2026`), un ordenamiento cronológico ciego colocaba un corte después del otro, restando sus horas idénticas (`0h 0m`) y dejando en cero las horas del segundo sprint y sus tarjetas.
* **Firma de Período y Salto Preventivo:**
  El consolidador incorpora `resolveSprintPeriodSignature(sprint)` y la política `shouldSkipAsSameOrNonPriorPeriod(priorSprint, targetSprint)`:
  - Dos cortes que comparten el mismo rango de fechas (`startDate` y `endDate`) pertenecen al **mismo período de sprint**.
  - Al calcular las horas netas de un sprint, **únicamente se restan sprints cuyos períodos hayan cerrado estrictamente antes del inicio del sprint evaluado** (`priorEndDate < targetStartDate`).
  - **Resultado:** Tanto el corte de `Solo Columnas Visibles` como el de `Todas las Columnas` conservan íntegramente sus horas reales (ej. **`124h 52m`** en Sprint 6) en Total Registrado, Promedio por tarea, Horas en listas y Tarjetas de Desarrolladores, mientras que los agregados mensuales y multi-sprint los unifican en una sola suma limpia sin duplicar horas.

#### B) Rango Real de Fechas Cubierto (`coveredDateRange`)
* En lugar de asumir un mes completo artificial de 30 días, el motor analiza las fechas extremas reales entre los sprints únicos del mes:
  * `coveredStartDate`: Fecha mínima de inicio (ej. `09 Nov 2026`).
  * `coveredEndDate`: Fecha máxima de fin (ej. `20 Nov 2026`).
  * `uniqueSprintPeriodsCount`: Períodos quincenales únicos (sin contar duplicados técnicos).
  * `coveredWeeksApprox`: Semanas estimadas cubiertas ($\max(1, \text{round}(\Delta\text{días} / 7))$).
  * `fullMonthHeaderLabel`: Etiqueta legible generada automáticamente:
    - Con 1 Sprint quincenal: **`Noviembre 2026 · 09 Nov – 20 Nov (1 sprint · 2 semanas)`**
    - Con 2 Sprints del mes: **`Noviembre 2026 · 09 Nov – 04 Dic (2 sprints · 4 semanas)`**

#### C) Simplificación de `Corte Web` a `Corte del Sprint` y Modal Auditor Mensual Aislado (Mejora 06B)
* Para erradicar meses heredados o cruzados dentro de la vista individual de un Sprint (como ver meses de otro ciclo en un `<select>`), `SprintBentoKpiDashboard.vue` reemplaza el selector desplegable de meses en la barra superior por:
  - **Píldora Fija del Período Oficial del Sprint:** Generada por `formatSprintPeriodBadgeLabel` (`Corte del Sprint · 09 Nov – 20 Nov 2026` / `21 Sep – 23 Oct 2026`).
  - **Filtro Opcional por Rango Dentro del Ciclo (`Desde` — `Hasta`):** Permite acotar manualmente fechas internas y restablecer rápidamente al 100% de las tareas del Sprint deduplicadas por `Task ID`.
  - **Botón Cian `#00D4FF` (`Ver Consolidado Mensual ({Mes})`):** Lanza un modal auditor mensual independiente montado en `<Teleport to="body">` (`isMonthlyConsolidationModalOpen`), con selector ordenado descendentemente, búsqueda de tareas y cierre accesible con `Escape`.

---

### 8.6. Fix Visual en Tarjetas de Desarrolladores (Reloj Único)

En `SprintDeveloperCardsSection.vue`, se eliminó el emoji redundante `⏱` que se renderizaba junto al componente `<Clock />` de Lucide, asegurando que cada tarjeta de desarrollador presente **un solo icono limpio de reloj** junto a sus horas imputadas.

---

### 8.7. Integración Horaria en Comparativa Multi-Sprint (Exclusivo App Web · Mejora 06B)

`consolidateAppWebMultiSprintComparison` (`appWebHoursConsolidator.js`) alimenta el modo exclusivo de horas dentro de `MultiSprintComparisonModal.vue`, bloqueado estrictamente mediante `isCurrentSquadWeb && webMultiSprintHours.isAppWeb` (sin alterar las 4 tarjetas ni los 7 KPIs del resto de los squads):

1. **Deduplicación de Períodos Gemelos:** Si el usuario selecciona cortes equivalentes del mismo ciclo (ej. `Visibles` + `Todas las Columnas` del mismo período), el total consolidado no duplica horas y conserva el monto único del período (`124h 52m`).
2. **5.ª Tarjeta KPI Ejecutiva (`HORAS NETAS CONSOLIDADAS`):** La cuadrícula superior se expande a 5 columnas (`md:grid-cols-5`) mostrando el total neto consolidado en `#00D4FF` (ej. Sprint 4 `191h 37m` + Sprint 6 `124h 52m` → **`316h 29m`**), media por ciclo (**`158h 14m / ciclo`**) y variación con signo y coma decimal (**`Δ -34,8%`**).
3. **3.ª Agrupación Gráfica (`Por Horas Invertidas (Time Logged)`):** Habilita en **Barras / Área** la serie comparativa por Sprint y en **Torta** la distribución acumulada por desarrollador con tooltip exacto en `Xh Ym`.
4. **Fila Destacada y Subtabla Lado a Lado por Desarrollador:** Añade en `Comparativa Lado a Lado` la fila `Horas Netas Invertidas (Time Logged)` (con badge opcional `Carry-Over descontado: Xh Ym` y delta neto `-66h 45m · -34,8%`) junto a la subtabla desplegable `Horas por Desarrollador Lado a Lado` (`isWebDevHoursTableOpen`, ej. `Ludwins Robles 84h 05m → 31h 46m | Total 115h 51m`, `Carlos González 64h 04m → 51h 04m | Total 115h 08m`, `Adriana Alfonzo 43h 28m → 42h 02m | Total 85h 30m`).

---

### 8.8. Auditoría Documental de HUs y Exportación a Excel / PDF con Enlaces a ClickUp (Exclusivo App Web)

Para validar rápidamente si las horas invertidas en cada Historia de Usuario (HU) cuentan con respaldo documental real en ClickUp **sin recargar visualmente el Dashboard ni la tabla del modal**, el flujo de **App Web (ID 004)** incorpora un sistema de auditoría y exportación directa desde el modal **Auditoría Mensual de Horas** (`ProductSprintsView.vue`):

1. **Captura Optimizada y Acotada Sin Perder Compresión LZW (`CsvIngestionAdapter.js`):**
   - Mantiene intacta la poda original de las columnas crudas pesadas (`Task Content`, `content`, `Latest Comment`, `comment`) para proteger el límite de `1 MiB` de Firestore y la cuota de `localStorage`.
   - Exclusivamente en **App Web**, justo antes de la poda, almacena únicamente si existe contenido real (`0 bytes` cuando está vacío) hasta **`4,000` caracteres** por campo en las propiedades sintéticas internas `webHuContext`, `webLatestComment` y `webCommentCount` (registradas en `INTERNAL_SYNTHETIC_ROW_FIELDS`, invisibles para `DynamicSchemaProfiler` y el resto de los squads).
   - Separa explícitamente el **conteo numérico de comentarios** (`Comments` / `Comment Count`) del **texto del último comentario** (`Latest Comment`), evitando falsos negativos cuando el último comentario en ClickUp contiene solo una captura de pantalla/adjunto (`Posee N comentario(s) en ClickUp (con adjunto/imagen; ver hilo en enlace)`) e informando el volumen completo cuando existen múltiples mensajes (`[N comentarios en ClickUp — Último registrado]: ...`).
2. **Semáforo de 3 Niveles de Respaldo Documental (`appWebHoursConsolidator.js`):**
   - **Verde (`Posee contexto y comentarios`):** La HU cuenta con descripción funcional/técnica y trazabilidad de comentarios.
   - **Amarillo (`Posee contexto (Sin comentarios)` / `Posee comentarios (Sin contexto HU)`):** Respaldo parcial útil para detectar mejoras de proceso (ej. tareas extensas con comentarios pero sin alcance escrito en la HU, o HUs definidas sin actualizaciones en comentarios).
   - **Rojo (`No posee contexto ni comentarios (Horas sin respaldo)`):** Alerta crítica cuando existen horas cargadas (`> 0h`) en una tarea completamente vacía.
   - **Gris (`No posee contexto ni comentarios (0h)`):** Tareas sin horas imputadas ni descripción.
3. **Exportación Directa Excel y PDF Sincronizada con el Selector del Modal (`appWebMonthlyAuditExporter.js`):**
   - **Descargar Excel (`.xls` SpreadsheetML UTF-8):** Exporta el consolidado del mes/sprint seleccionado (respetando integrante y buscador) con resumen superior de horas y auditoría documental, 12 columnas organizadas (`#`, `Task ID`, `Tarea / HU`, `Sprint`, `Responsable`, `Estado`, `Horas Netas`, `Minutos Netos`, `Justificación / Respaldo de Horas`, `Contexto / Descripción de la HU`, `Comentarios en ClickUp`, `Enlace ClickUp`), ajuste de texto (`WrapText`), altura automática por fila, fila final de `TOTAL CONSOLIDADO` e hipervínculos clicables (`ss:HRef`) hacia ClickUp.
   - **Descargar PDF (`.pdf` Binario A4 Horizontal):** Genera el reporte ejecutivo paginado automáticamente sin abrir diálogos emergentes, incluyendo el semáforo de respaldo por fila, bloque documental de 2 columnas (`Contexto HU` | `Comentarios ClickUp`) bajo cada tarea y enlaces clicables reales (`/URI`) tanto en `#TaskID` como en el botón `Abrir ->`.
4. **Tooltips Fijables y Claridad en la Barra Mensual (`ProductSprintsView.vue`):**
   - Los íconos `ⓘ` de `Consolidado Mensual de Horas (Sin Tareas Repetidas)` y `Horas Netas del Mes · Auditar ↗` incorporan fijado interactivo (`📌 Fijo en pantalla` / `💡 Clic en ⓘ para fijar` + botón `✕`) con capa `relative z-30` y explicación clara de consolidación sin tareas repetidas.

---

## 9. Optimizaciones de Rendimiento: Optimistic UI a 0ms de Latencia Percibida

Para erradicar cualquier congelamiento, bloqueo o latencia de red al operar en la nube sobre Firebase (`https://metricasv3-d6c3a.web.app`), la plataforma incorpora una arquitectura integral de **Optimistic UI (0ms en interfaz)** en todos los flujos de creación, modificación, reordenamiento y eliminación de Sprints:

### 9.1. Principios del Modelo Optimista en EPIC

```
[ACCIÓN DEL USUARIO] ────► [MUTACIÓN EN MEMORIA + Pinia + localStorage] (0ms)
                                       │
                                       ├─► [Cierre de Modales & Renderizado UI] (0ms)
                                       ├─► [Apertura Modal Paridad / Feedback] (0ms)
                                       │
                                       ▼ (Segundo Plano / Non-blocking)
                     [Cloud Firestore: writeBatch / deleteDoc]
                     [Sincronización Asíncrona de Desarrolladores]
```

1. **Mutación Instantánea en Estado Reactivo (0ms):**
   - En `src/presentation/stores/sprintsStore.js`, las operaciones `createNewSprint`, `updateSprint`, `reorderSprints` y `deleteSprint` actualizan **primero e inmediatamente** el array reactivo `sprints.value` y el almacenamiento local `localStorage`.
   - La vista (`ProductSprintsView.vue`) repinta las tarjetas y cierra los modales correspondientes en 0ms, sin esperar respuestas de red.

2. **Apertura Inmediata del Modal de Paridad Verificada:**
   - La comparación matemática entre la exportación corta (`Solo Columnas Visibles`) y extendida (`Todas las Columnas`) se computa en memoria local. Al detectarse un Sprint gemelo con $\Delta = 0$, el modal `SprintParityVerdictModal.vue` (`PARIDAD VERIFICADA`) se abre al instante sin esperar el guardado remoto en Firestore.

3. **Persistencia Asíncrona en Segundo Plano (Non-Blocking Sync):**
   - Las escrituras en Firestore (`setDoc`, `updateDoc`) y la sincronización de colaboradores desde el CSV (`usersStore.syncDevelopersFromCsv`) se despachan como promesas desacopladas en segundo plano (`Promise.resolve().then(...)` o `Promise.allSettled(...)`), liberando por completo el hilo principal de JavaScript.

4. **Borrado Instantáneo en Lote (`writeBatch`) y Protección Anti-Rebote:**
   - **Cierre y Eliminación a 0ms:** En `ProductSprintsView.vue` (`handleAdminDeleteSprint`), el modal de confirmación con PIN maestro se cierra en 0ms y la tarjeta del Sprint desaparece inmediatamente de pantalla.
   - **Lotes Atómicos:** `FirestorePortfolioRepository.js` implementa `deleteSprintsBatch` utilizando `writeBatch` en bloques de hasta 450 documentos (respetando holgadamente el límite de 500 operaciones de Firestore).
   - **Inmunidad contra Rebotes en Tiempo Real:** `sprintsStore.js` gestiona el registro reactivo `pendingDeletedSprintIds = new Set()`. Si un evento `onSnapshot` de Firestore llega antes de que el borrado remoto se asiente en el servidor, los identificadores en proceso de eliminación son filtrados automáticamente, impidiendo que el Sprint reaparezca fugazmente en pantalla (cero parpadeo o flickering).

---

## 10. Operación Local, Panel PowerShell y Despliegue en Firebase

### 10.1. Parámetros del Entorno Oficial Activo

* **Proyecto Firebase:** `metricasv3-d6c3a`
* **Hosting URL:** [`https://metricasv3-d6c3a.web.app`](https://metricasv3-d6c3a.web.app)
* **Rama Git Activa:** `desarrollo`
* **Node.js:** Versión `>= 18.0.0` (recomendado `>= 20.0.0`).
* **NPM:** `>= 9.0.0`.

### 10.2. Panel Interactivo de Control en PowerShell (Opciones 1 a 6)

Para estandarizar el ciclo de desarrollo, pruebas y despliegue dentro del equipo de ingeniería, se utiliza el menú de operaciones en PowerShell:

```text
====================================================================
           EPIC METRICAS - PANEL DE CONTROL Y DESPLIEGUE
         Proyecto: metricasv3-d6c3a | Rama: desarrollo
====================================================================
 [1] Iniciar Servidor de Desarrollo Local (Vite HMR - http://localhost:5173)
 [2] Compilar Proyecto para Producción (Vite Build)
 [3] Previsualizar Compilación Local (Vite Preview)
 [4] Desplegar a Firebase Hosting (metricasv3-d6c3a.web.app)
 [5] Mantenimiento y Purga de Caché / Firestore
 [6] Sincronizar Rama de Desarrollo con Git (git pull origin desarrollo)
====================================================================
```

* **[Opción 1] Iniciar Servidor de Desarrollo Local:**
  ```bash
  npm run dev
  # Levanta el entorno con recarga rápida en http://localhost:5173
  ```
* **[Opción 2] Compilar Proyecto (Build):**
  ```bash
  npm run build
  # Genera el bundle optimizado y auditado en la carpeta /dist
  ```
* **[Opción 3] Previsualizar Compilación Local:**
  ```bash
  npm run preview
  # Simula el servidor de producción sobre los archivos empaquetados en /dist
  ```
* **[Opción 4] Desplegar a Firebase Hosting (`metricasv3-d6c3a`):**
  ```bash
  npm run deploy:prod
  # Compila para producción y despliega directamente a https://metricasv3-d6c3a.web.app
  ```
* **[Opción 5] Mantenimiento y Purga de Caché / Firestore:**
  ```bash
  npm run firestore:cleanup
  # Ejecuta scripts/firestoreCleanup.mjs en modo auditoría (o firestore:cleanup:execute para purga)
  npm run purge:prod:dry
  # Previsualiza purga en producción vía scripts/purge-production-data.mjs (o npm run purge:prod para ejecutar)
  ```
* **[Opción 6] Sincronizar Rama de Desarrollo / Inicio Rápido:**
  ```bash
  git pull origin desarrollo
  # Actualiza el árbol local asegurando paridad con los últimos commits del equipo
  # También disponible el arranque asistido en PowerShell: .\iniciar.ps1
  ```

### 10.3. Mantenimiento en Barra Lateral: `Limpiar Caché` vs `Purgar Data`

Para distinguir entre recarga limpia desde la nube y borrado total de datos de prueba:

1. **`Limpiar Caché` (botón cian, no destructivo):**
   - Invoca `executeBrowserCacheOnlyFlush` (`systemFlush.js`).
   - Limpia únicamente `localStorage`, `sessionStorage`, worker y cachés volátiles del navegador, y vuelve a hidratar los datos desde Cloud Firestore sin eliminar nada de la base de datos.
2. **`Purgar Data` (botón rojo, acción destructiva confirmada en modal):**
   - Invoca `executeMasterSystemFlush` tras confirmar en el modal de advertencia de `Sidebar.vue`.
   - Detiene los listeners `onSnapshot` activos en Firestore.
   - Purga en lotes (`writeBatch`) las colecciones `sprints` (incluyendo subcolecciones `tasks`, `rows`, `items`), `users`, `epic_users_registry`, `user_roles`, esquemas y métricas dinámicas.
   - Limpia `localStorage` (`epic_v1_*`), `sessionStorage` e `IndexedDB`.
   - **Re-siembra automáticamente** los 5 Portafolios semilla inmortales en `squads` (`Backend Core`, `Blockchain`, `App Mobile`, `App Web`, `Dinacode`) y las 6 `areas` base vacías (preservando la sesión `admin@epicapp.io`).
   - Registra las marcas anti-reinyección `epic_v1_sprints_flushed_at` / `epic_v1_users_flushed_at` y recarga limpiamente la aplicación.

---

## 11. Convenciones de Desarrollo y Buenas Prácticas

- **Cero Morados:** La paleta ejecutiva de la aplicación prohíbe terminantemente tonalidades moradas o violetas (`indigo`, `violet`, `purple`) en componentes de métricas o fondos, reservando los acentos exclusivamente para verde lima (`#BEF264`) y cian (`#22D3EE`).
- **Inmutabilidad del Dominio:** Los archivos en `src/domain/` jamás deben importar módulos de `src/presentation/` o `src/infrastructure/`.
- **Protección contra Deep-Proxy:** Los arrays grandes de tareas de Sprints deben mantenerse en referencias `shallowRef()` dentro de Pinia para evitar que Vue intente hacer reactiva cada propiedad de miles de filas CSV.
- **Sincronización Segura de Audio:** Todo módulo con síntesis de voz (`SpeechSynthesis`) debe implementar cancelación preventiva de cola antes de emitir nuevos mensajes para mitigar el recolector de basura de Chrome que silencia utterances no referenciados globalmente.
- **Optimistic First:** Toda mutación en stores de Sprints y usuarios debe impactar el estado local de Pinia a 0ms antes de disparar persistencia en red hacia Cloud Firestore.

---

## 12. Estudio Autónomo de Creación y Gestión de KPIs por Sección (`/crear-kpi`)

El módulo **Crear KPI** (`/crear-kpi`), accesible directamente desde la barra lateral (`Sidebar.vue`, debajo de **Usuarios**), provee un estudio autónomo de diseño, simulación, validación de origen y gobierno de indicadores personalizados para el Dashboard Bento de Sprints.

### 12.1. Capacidades Clave y Reglas de Negocio

- **Simulación Autónoma desde `Data 0` (Cero Dependencia de Sprints):** El estudio funciona al 100 % incluso con la base de datos vacía. La vista previa inicia en estado neutro (`0`) y construye dinámicamente la distribución sobre el dataset sintético homologado (`STUDIO_DEMO_ROWS`) únicamente cuando el usuario selecciona o tilda campos.
- **Homologación 1:1 con el Motor de Ingesta y Diccionario en Español:** El catálogo de campos se alimenta directamente de las constantes canónicas del dominio (`VISIBLE_BASE_COLUMNS`, `HIERARCHY_AND_AUDIT_COLUMNS`, `EXTENDED_CANONICAL_COLUMNS`, `WEB_EXCLUSIVE_TIME_COLUMNS` y `BUG_QUALITY_CLICKUP_FIELDS`). La interfaz traduce cada encabezado al español ejecutivo (`SPANISH_DATA_DICTIONARY_BY_COLUMN`, p. ej. `Estado de Tarea`, `Tipo de Tarea`, `Aprobador MR`, `Lista / Tablero`) mientras guarda internamente la clave técnica exacta de ClickUp para garantizar compatibilidad total con cualquier CSV real (`SOLO_VISIBLES` de 15 cols. o `TODAS_LAS_COLUMNAS` de 46 cols.).
- **Validación Exacta de Campos Manuales y Tolerancia en Origen:** Al registrar un campo personalizado desde los selectores (`+ Crear / escribir campo...`), `inspectFieldOriginStatus()` ejecuta coincidencia exacta sobre los nombres canónicos y etiquetas oficiales (evitando falsos positivos por coincidencia parcial como escribir `Aprobador` en lugar de `Aprobador MR`). Si un KPI usa una columna aún inexistente en el CSV de un Sprint, `DynamicMetricPipeline.js` marca `isOriginColumnMissing: true` (`isEvaluated: false`) y la tarjeta muestra el estado **`Falta campo en origen`** sin interrumpir el resto del tablero.
- **Creador Rápido Multidimensional sin Límite de 3 Campos:** La barra de selección rápida permite encadenar en orden ilimitado:
  1. **1° Principal (Cian):** Eje o dimensión primaria de agrupación (`groupByField`).
  2. **2° Cruce (Lima):** Sub-dimensión opcional de desglose (`secondaryCrossField`).
  3. **Fechas (Ámbar):** Acotación temporal `Desde` / `Hasta` (`startDateField` y `endDateField`).
  4. **3°, 4°... Filtros Acumulables (Esmeralda):** Reglas encadenadas `AND` sobre cualquier cantidad adicional de columnas (`filterRules`).
- **Multi-Gráfica, Sección Destino y Gobernanza por PIN:** Cada receta permite habilitar **1, 2 o las 3 visualizaciones** (`Torta`, `Barras`, `Área`), se asigna por defecto a **`Sección 1 · Ejecutivos Generales`** (reubicable en caliente entre `Sección 1` y `Sección 4`), separa claramente **Mis KPIs Personalizados Creados** de los **KPIs Existentes Fijos del Sistema**, y exige el **PIN maestro `123456`** para su eliminación.

> [!IMPORTANT]
> **Integridad Estructural con el Motor CSV:** Los nombres técnicos almacenados en `CustomMetricRecipe` nunca se traducen ni alteran en capa de persistencia. La traducción al español ocurre exclusivamente en la capa de presentación mediante `formatSpanishFieldLabel()`, preservando paridad matemática exacta (`Δ = 0`) entre los esquemas `SOLO_VISIBLES` (15 columnas) y `TODAS_LAS_COLUMNAS` (46 columnas).

### 12.2. Inventario de Archivos del Módulo (Por Capa de Clean Architecture)

| Capa | Archivo | Responsabilidad Principal | Artefactos / Funciones Clave |
| :--- | :--- | :--- | :--- |
| **Dominio** | `src/domain/recipes/CustomMetricRecipe.js` | Contrato inmutable de recetas KPI, catálogo de las 4 secciones del Dashboard, tipos de gráfica válidos y PIN administrativo. | `createCustomMetricRecipe`, `KPI_DASHBOARD_SECTIONS`, `resolveValidTargetSection`, `resolveValidEnabledChartTypes`, `KPI_ADMIN_DELETE_PIN` |
| **Dominio** | `src/domain/schema/clickupSchemaConstants.js` | Fuente única de verdad de encabezados oficiales ClickUp (`15` visibles, `46` extendidas y `Horas App Web`). | `VISIBLE_BASE_COLUMNS`, `HIERARCHY_AND_AUDIT_COLUMNS`, `EXTENDED_CANONICAL_COLUMNS`, `WEB_EXCLUSIVE_TIME_COLUMNS` |
| **Dominio** | `src/domain/schema/bugQualityFieldsDictionary.js` | Diccionario oficial de columnas de calidad/QA en origen ClickUp (`Reopened Count`, `Bug Origin`, `Severity`). | `BUG_QUALITY_CLICKUP_FIELDS` |
| **Aplicación** | `src/application/dynamic-builder/kpiStudioCatalogAndDemo.js` | Puente entre el diccionario de dominio y el Estudio: homologación al español, validador exacto de campos manuales, dataset Demo y catálogo de KPIs fijos. | `SPANISH_DATA_DICTIONARY_BY_COLUMN`, `formatSpanishFieldLabel`, `getStudioFieldsBySchemaMode`, `inspectFieldOriginStatus`, `buildDemoRowsForStudio`, `NATIVE_DASHBOARD_KPIS_CATALOG` |
| **Aplicación** | `src/application/dynamic-builder/DynamicMetricPipeline.js` | Motor funcional `O(N)` que evalúa recetas sobre filas Demo o filas reales de un Sprint, resolviendo alias 15/46 cols., filtros encadenados y ausencia de columna en origen. | `executeCustomMetricRecipe`, `evaluateRecipeCollection`, `resolveRowFieldValue` |
| **Estado** | `src/state/useDynamicMetricsStore.js` | Store Pinia que persiste recetas personalizadas (compresión LZW en `localStorage`), gestiona cambio de sección en caliente y valida borrado con PIN `123456`. | `allSavedCustomRecipes`, `saveAndEvaluateCustomRecipe`, `updateCustomRecipeSection`, `deleteCustomRecipeWithPin` |
| **Presentación** | `src/presentation/views/CreateKpiView.vue` | Estudio autónomo `/crear-kpi`: selector de esquema CSV, creador rápido multidimensional, tutorial interactivo de 4 pasos, ejemplos en 1 clic, Demo vivo desde `0` y catálogos separados. | Vista principal `CreateKpiView` |
| **Presentación** | `src/presentation/components/sprints/CustomSectionKpiCards.vue` | Sub-grid Bento reutilizable que inyecta los KPIs personalizados dentro de cada sección (`1..4`) con popover `(i)`, conmutador de gráficas, filtros vivos + `↺ Todos`, drill-down y botón `🗑`. | Componente `CustomSectionKpiCards` |
| **Presentación** | `src/presentation/components/sprints/SprintBentoKpiDashboard.vue` | Orquestador de las 4 secciones del Dashboard de Sprints que evalúa en tiempo real `allSavedCustomRecipes` contra las tareas del Sprint activo y despacha tarjetas a `Sección 1..4`. | `liveEvaluatedCustomMetrics`, `customCardsSection1..4`, `buildCustomBentoChartModel` |
| **Presentación** | `src/presentation/views/SprintMetricsView.vue` | Vista contenedora de analítica de Sprint que conecta los Sprints cargados y métricas dinámicas con `SprintBentoKpiDashboard.vue`. | `effectiveEvaluatedCustomMetrics` |
| **Presentación** | `src/presentation/components/RestrictedActionModal.vue` | Modal de autorización administrativa (`target-type="kpi"`) que exige la clave maestra `123456` antes de eliminar cualquier KPI creado. | Evento `confirm-admin-delete` |
| **Presentación** | `src/presentation/components/Sidebar.vue` y `src/presentation/router/index.js` | Entrada de navegación principal **Crear KPI** (debajo de **Usuarios**) y registro lazy-loaded de la ruta protegida `/crear-kpi`. | Ruta `/crear-kpi` (`name: 'CreateKpi'`) |
| **Pruebas** | `tests/customKpiSectionsAndPin.test.js` | Suite automatizada de pruebas unitarias e integración para creación desde cero, paridad dual 15/46 cols., detección de campo ausente, cambio de sección y PIN `123456`. | 4 escenarios de verificación (`node --test`) |

### 12.3. Cómo Interactúan los Archivos (Flujo End-to-End)

1. **Carga del Catálogo Homologado y Validación de Origen (`Dominio -> Aplicación -> Estudio`):**
   - Al abrir `/crear-kpi`, `CreateKpiView.vue` consulta `getStudioFieldsBySchemaMode()` en `kpiStudioCatalogAndDemo.js`, que une las columnas oficiales de `clickupSchemaConstants.js` y `bugQualityFieldsDictionary.js` y las rotula en español mediante `formatSpanishFieldLabel()`.
   - Cuando el usuario alterna entre **CSV: Solo columnas visibles (15 cols.)** y **CSV: Todas las columnas (46 cols.)**, el catálogo habilita o atenúa campos automáticamente, marcando con insignia `★ Todas` las columnas exclusivas de exportación completa.
   - Si el usuario escribe un campo manual desde cualquier selector (`+ Crear / escribir campo...`), `inspectFieldOriginStatus()` verifica coincidencia exacta contra el vocabulario canónico y dictamina en vivo si el campo ya existe en ClickUp o si requerirá crearse en el CSV (`No existe en origen · Crear en CSV`).

2. **Simulación Interactiva desde `Data 0` y Guardado (`Estudio -> Pipeline -> Store`):**
   - Mientras no haya un eje principal (`hasActiveSelection === false`), `CreateKpiView.vue` mantiene la gráfica en estado `0` (`Esperando selección`).
   - Al tildar `1° Principal`, `2° Cruce`, `Fechas` o `3°+ Filtros` (o elegir un ejemplo guiado en 1 clic), `CreateKpiView.vue` construye una instancia temporal con `createCustomMetricRecipe()` (`CustomMetricRecipe.js`) y la ejecuta en memoria con `executeCustomMetricRecipe()` (`DynamicMetricPipeline.js`) sobre `buildDemoRowsForStudio()`.
   - Al pulsar **Guardar KPI**, `useDynamicMetricsStore.saveAndEvaluateCustomRecipe()` normaliza la sección destino (`section_1` por defecto), persiste las gráficas habilitadas (`enabledChartTypes`) y comprime el catálogo en `localStorage` (`epic_v1_dynamic_recipes_lzw`).

3. **Renderizado Reactivo por Sección en Sprints Reales (`Store -> Pipeline -> Dashboard Bento`):**
   - Al inspeccionar cualquier Sprint en `SprintMetricsView.vue`, `SprintBentoKpiDashboard.vue` lee `metricsStore.allSavedCustomRecipes` y ejecuta `executeCustomMetricRecipe(recipe, sprintTasks)` contra las filas reales del CSV cargado.
   - Si el Sprint proviene de un CSV corto (`15 cols.`) y la receta pide una columna extendida o manual inexistente, `DynamicMetricPipeline.js` retorna `isOriginColumnMissing: true` y `CustomSectionKpiCards.vue` renderiza la tarjeta con aviso preventivo **`Falta campo en origen`**.
   - Si las columnas existen, `SprintBentoKpiDashboard.vue` inyecta cada tarjeta en el bloque `<CustomSectionKpiCards>` correspondiente (`SECCIÓN 1` a `SECCIÓN 4`), habilitando filtros interactivos de categorías en vivo (`↺ Todos`), cambio entre las gráficas permitidas y drill-down de tareas (`Detalle ↗`).

4. **Reubicación en Caliente y Eliminación con PIN `123456` (`UI -> Modal -> Store`):**
   - Cambiar el selector de sección en el catálogo de `CreateKpiView.vue` invoca `metricsStore.updateCustomRecipeSection(recipeId, newSection)`, moviendo instantáneamente el indicador entre `Sección 1..4` sin recrearlo.
   - Pulsar el ícono de papelera (`🗑`) tanto en `CreateKpiView.vue` como en `CustomSectionKpiCards.vue` abre `RestrictedActionModal.vue` (`target-type="kpi"`). Solo tras validar el PIN `123456`, el store ejecuta `deleteCustomRecipeWithPin()` y purga la receta de memoria y `localStorage`.

### 12.4. Diagramas Estandarizados de Arquitectura e Interacción

#### A. Diagrama de Dependencias por Capa (Clean Architecture)

```mermaid
flowchart TB
    subgraph Presentation["Capa de Presentación (Vue 3 + Apache ECharts)"]
        NAV["Sidebar.vue + router/index.js (/crear-kpi)"]
        STUDIO["CreateKpiView.vue (Estudio en 0, Tutorial y Catálogo)"]
        VIEW["SprintMetricsView.vue (Vista Analítica de Sprint)"]
        BENTO["SprintBentoKpiDashboard.vue (Orquestador Secciones 1 a 4)"]
        CARDS["CustomSectionKpiCards.vue (Tarjetas Bento y Filtros Vivos)"]
        PINMODAL["RestrictedActionModal.vue (Validación PIN 123456)"]
    end

    subgraph State["Capa de Estado Reactivo (Pinia + Compresión LZW)"]
        STORE["useDynamicMetricsStore.js (Recetas Globales, Secciones y Borrado)"]
    end

    subgraph Application["Capa de Aplicación (Motores Analíticos Puros)"]
        CATALOG["kpiStudioCatalogAndDemo.js (Diccionario ES, Validador Exacto y Demo)"]
        PIPELINE["DynamicMetricPipeline.js (Agregación O(N), Filtros AND y Origen CSV)"]
    end

    subgraph Domain["Capa de Dominio (Contratos y Esquema ClickUp)"]
        RECIPE["CustomMetricRecipe.js (Contrato KPI, Secciones 1-4 y Gráficas)"]
        SCHEMA["clickupSchemaConstants.js (15 Visibles vs 46 Todas las Columnas)"]
        QADICT["bugQualityFieldsDictionary.js (Campos de Calidad y Bugs QA)"]
    end

    NAV --> STUDIO
    VIEW --> BENTO
    BENTO --> CARDS
    STUDIO --> PINMODAL
    BENTO --> PINMODAL

    STUDIO --> STORE
    STUDIO --> CATALOG
    STUDIO --> PIPELINE
    BENTO --> STORE
    BENTO --> PIPELINE
    BENTO --> CATALOG
    CARDS --> CATALOG

    STORE --> PIPELINE
    STORE --> RECIPE
    CATALOG --> SCHEMA
    CATALOG --> QADICT
    CATALOG --> RECIPE
    PIPELINE --> SCHEMA
    PIPELINE --> RECIPE
```

#### B. Diagrama de Secuencia del Ciclo de Vida de un KPI Personalizado

```mermaid
sequenceDiagram
    autonumber
    actor User as "Usuario"
    participant Studio as "CreateKpiView.vue"
    participant Catalog as "kpiStudioCatalogAndDemo.js"
    participant Pipeline as "DynamicMetricPipeline.js"
    participant Store as "useDynamicMetricsStore.js"
    participant Bento as "SprintBentoKpiDashboard.vue"
    participant Cards as "CustomSectionKpiCards.vue"
    participant Modal as "RestrictedActionModal.vue"

    Note over User,Studio: Fase 1 - Diseño autónomo desde Data 0 y validación exacta
    User->>Studio: Abre /crear-kpi (Gráfica inicia en 0)
    Studio->>Catalog: getStudioFieldsBySchemaMode(mode)
    Catalog-->>Studio: Campos oficiales homologados al español
    User->>Studio: Tilda 1° Principal, 2° Cruce, Fechas y 3°+ Filtros (o campo manual)
    Studio->>Catalog: inspectFieldOriginStatus(customFieldName)
    Catalog-->>Studio: Estado exacto en origen (Disponible vs Crear en CSV)
    Studio->>Pipeline: executeCustomMetricRecipe(draftRecipe, demoRows)
    Pipeline-->>Studio: Serie recalculada en vivo + filtros interactivos

    Note over User,Store: Fase 2 - Persistencia con Sección 1 por defecto
    User->>Studio: Pulsa Guardar KPI (Sección 1..4 + Gráficas Torta/Barras/Área)
    Studio->>Store: saveAndEvaluateCustomRecipe(payload)
    Store-->>Studio: Receta persistida en localStorage (LZW)

    Note over User,Cards: Fase 3 - Evaluación real por Sección en Dashboard de Sprint
    User->>Bento: Abre métricas de un Sprint con CSV (15 o 46 columnas)
    Bento->>Store: Lee allSavedCustomRecipes
    Bento->>Pipeline: executeCustomMetricRecipe(recipe, sprintTasks)
    alt Columna existe en el CSV del Sprint
        Pipeline-->>Bento: Distribución real evaluada (Δ = 0 entre 15 y 46 cols)
        Bento->>Cards: Renderiza tarjeta en Sección destino con filtros vivos
    else Columna ausente en el CSV del Sprint
        Pipeline-->>Bento: isOriginColumnMissing = true (isEvaluated = false)
        Bento->>Cards: Muestra insignia preventiva "Falta campo en origen"
    end

    Note over User,Modal: Fase 4 - Eliminación protegida con PIN maestro
    User->>Cards: Pulsa ícono papelera (🗑)
    Cards->>Modal: Solicita autorización administrativa (target-type = kpi)
    User->>Modal: Ingresa PIN maestro 123456
    Modal-->>Bento: Emite confirm-admin-delete
    Bento->>Store: deleteCustomRecipeWithPin(recipeId, "123456")
    Store-->>Bento: Elimina KPI y actualiza Sección al instante
```

> [!TIP]
> **Verificación Automatizada del Módulo:** Para validar en cualquier momento el contrato de recetas, la paridad entre esquemas de 15 y 46 columnas, la detección de `Falta campo en origen` y el candado de seguridad con PIN `123456`, ejecuta `npm run test` (`tests/customKpiSectionsAndPin.test.js`).

---

## 13. Resumen Ejecutivo Semanal del Portafolio EPIC, Calidad QA Profunda y Suite de Pruebas

### 13.1. Resumen Ejecutivo Semanal Global (`PortfolioWeeklySummaryModal.vue` + `PortfolioWeeklyExecutiveService.js`)

Accesible desde `DashboardView.vue` mediante el botón **`Resumen Ejecutivo Semanal`**, consolida en una lámina ejecutiva oscura (`#0b111e`) el estado de avance, flujo, responsables y calidad QA de todos los portafolios con Sprints cargados:

- **Orden Cronológico Real y Bloqueo Anti-Inversión Temporal:** `compareUniqueSprintsChronologicalDesc` ordena los Sprints estrictamente por `effectiveEndDate` → `effectiveStartDate` → número secuencial (jamás por fecha de subida ni badge `active`). `buildPriorComparisonCandidates` impide comparar contra ciclos futuros o posteriores (`candidateIndex > currentIndex`), evitando falsas caídas en rojo al comparar un Sprint recién iniciado contra un cierre previo.
- **Comparativa Dual Flexible (`vs_previous_sprint` / `vs_previous_week`):** Cada Sprint almacena en Firestore un resumen compacto v4 (`executiveWeeklySummary`, `< 4 KB`, cero filas crudas) y hasta 6 cortes históricos (`weeklySnapshots`) sincronizados mediante `syncSprintExecutiveSummaryUseCase` (`metricUseCases.js`), permitiendo seleccionar el corte de referencia en modo automático o manual.
- **Visualización Homologada, Hero Invertido y Estética Dark-UI:** Integra `PortfolioFlowDonut.vue` montado sobre `buildClassicSolidPieSeries` (`charts/EpicEChart.vue` + `echartsKit.js`, `radius: ['38%', '56%']`, centro despejado, `borderWidth: 0`, `padAngle: 2`, líneas guía coloreadas en 2 líneas y `minShowLabelAngle: 0` para que todas las tajadas muestren su indicador). En el Hero global organiza un layout horizontal invertido (dona de `246px` a la izquierda y controles/chips de `26px` a la derecha) junto a `Freno Operativo` (`Pausadas`/`Bloqueadas` en grid `auto-fit` y filas ejecutivas compactas `.ew-exec-row`), bordes sobrios `border-top` esmeralda/coral, selectores de `35px`, responsables homologados (`26px`, `Sin asignar` en ámbar tenue), pie QA uniforme con badge neutro `Sin datos QA` ante ausencia de columnas QA y tooltips fijables mediante `PortfolioFixedTooltip.vue`.

### 13.2. Calidad QA Profunda y Motor Gráfico Único (`BugQualityDeepIndicatorsCalculator.js` + `charts/EpicEChart.vue`)

Las tarjetas de Calidad QA en `SprintBentoKpiDashboard.vue` (homologadas también en el Resumen Semanal) se unifican sobre el constructor único `buildClassicSolidPieSeries` + `buildSliceInteractiveChartOption` (`charts/EpicEChart.vue` + `echartsKit.js`, `radius: ['38%', '56%']`, lienzo de `255px`, líneas guía coloreadas de 2 líneas sin invadir el anillo y `minShowLabelAngle: 0`) conectado 1:1 a los 6 campos oficiales de ClickUp declarados en `bugQualityFieldsDictionary.js`:

| Indicador QA | Campos ClickUp Conectados | Qué mide en el Sprint |
| :--- | :--- | :--- |
| **1. Bugs Resueltos** | `Reincidencia Bug QA`, `Version` / `Versión`, `Status` | Separa bugs aprobados en primera intervención (`reincidencia <= 1` o vacía) frente a retrabajo (`>= 2`), en QA o pendientes/rechazados, con pie limpio centrado en `Aprobados`. |
| **2. Tiempo de Resolución y Complejidad** | `Complejidad`, `Start Date`, `Fecha de Fin DES`, `Fecha Inicio QA`, `Fecha Fin QA` | Promedio de ciclo Dev (`Start Date` → `Fin DES`) y ciclo QA (`Inicio QA` → `Fin QA`) segmentado por `Alta`, `Media`, `Baja` y `Sin estimar`, deshabilitando `Días` en favor de `%` si no hay fechas cerradas. |
| **3. Reincidencia e Impacto QA** | `Reincidencia Bug QA`, `Impacto QA`, `Plataforma` | Identifica bugs reabiertos (`>= 2`) y clasifica su impacto operativo (`Funcionalidad`, `Flujo`, `Regla de Negocio`). |

> [!NOTE]
> Si una exportación CSV no incluye aún las columnas QA en origen, `bugQualityFieldsDictionary.js` y `BugQualityDeepIndicatorsCalculator.js` reportan **`Falta campo en origen`** / **`Pendiente campo QA`** sin bloquear la ingesta; en la tarjeta UI se ocultan controles y chips en `0% (0)` mostrando únicamente el Empty State sobrio **`Sin columnas QA en este CSV`** junto a la pastilla compacta `.bento-qa-rec-pill` (`ⓘ Recomendación ClickUp`) alineada en las 3 columnas.

### 13.3. Suite de Pruebas Automatizadas (`npm run test` · `node --test`)

El repositorio utiliza el runner nativo de **Node.js (`node --test tests/*.test.js`)** sin dependencias externas de testing:

| Archivo de Prueba (`tests/`) | Alcance Verificado |
| :--- | :--- |
| `bugQualityIndicatorsAndAudit.test.js` | Cálculo determinista de los 3 indicadores QA profundos, campos faltantes en origen y paridad en bugs. |
| `customKpiSectionsAndPin.test.js` | Estudio `/crear-kpi`, simulación desde `Data 0`, paridad 15 vs 46 cols., secciones `1..4` y borrado con PIN `123456`. |
| `identityAndCacheProtection.test.js` | Protección de cuentas corporativas registradas, roles RBAC, sesión `@epicapp.io` y `systemFlush.js`. |
| `portfolioWeeklyExecutiveSummary.test.js` | Orden cronológico real, bloqueo anti-inversión temporal, `weeklySnapshots` e insight ejecutivo semanal. |
| `sprintPersistenceAndPerformance.test.js` | Resiliencia de `localStorage` (`QuotaExceededError`), compresión LZW (`PayloadCompressionService`), `peek` $O(1)$ y `MetricsEngine.worker.js`. |
| `sprintVisualBadgesAndParityGrouping.test.js` | Limpieza de títulos (`sprintTitleFormatter.js`), etiquetas `<CsvSchemaBadge />` y agrupación por paridad. |


#   m e t r i c a s d e m o  
 