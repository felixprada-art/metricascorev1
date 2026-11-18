# EPIC Gestión de Métricas y Analítica Ágil — Clean Architecture v1.0.0

Plataforma corporativa de alta fidelidad para la auditoría, trazabilidad y analítica de rendimiento de Sprints de ingeniería a partir de exportaciones CSV de ClickUp. Diseñada bajo los principios rigurosos de **Clean Architecture** con **Vue.js 3**, **Vite**, **Pinia (`shallowRef` + `LRUCache(50)`)**, **Web Workers (`Comlink`)**, **Compresión LZW (~88%)**, **Apache ECharts / ApexCharts**, **Firebase Authentication (`@epicapp.io`)**, **Google Cloud Firestore**, y **Copiloto Agile EPIC** con narración hablada multimodal sincronizada (`Web Speech Synthesis` + `Stitch Neon Waves`).

---

## 1. Visión General y Reglas del Sistema

EPIC centraliza la salud operativa, velocidad de entrega, cuellos de botella y trazabilidad de los equipos técnicos (**Backend Core**, **Blockchain**, **App Mobile**, **App Web** y **Dinacode**). Opera sobre una interfaz ejecutiva oscura (`#0B0F17` / `#111827`) con acentos lima (`#BEF264`) y cian (`#22D3EE`).

### Las 7 Reglas de Oro del Sistema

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

3. **Aislamiento Estricto de Horas (`Time Logged`) Exclusivo para `App Web`:**
   El registro y consolidación de horas invertidas es exclusivo de la célula **`App Web`**. En **Backend Core**, **Blockchain** y **App Mobile**, las métricas de horas permanecen 100% ocultas para evitar desinformación derivada de imputaciones asimétricas.

4. **Candado `SIN_DATOS_CSV` para Gobernanza y Merge Requests:**
   Si la exportación CSV no contiene columnas de gobernanza (`Aprobador MR`, `Estado MR`), el sistema bloquea cualquier falso positivo (como mostrar *“MR al 100%”*) y emite el estado normativo `SIN_DATOS_CSV` (*“MR sin datos en este corte”*).

5. **Aislamiento de Incongruencias Fuera del Denominador:**
   Las tareas que pertenezcan a tableros externos, que carezcan de clasificación válida o que estén fuera del ciclo del sprint se aíslan en la categoría **Incongruencias**. Jamás alteran el denominador del cálculo del 100% de velocidad ni la entrega del sprint.

6. **Tiempo Real de Construcción Basado en Fechas de Ingeniería:**
   El tiempo de desarrollo se computa exclusivamente a partir de `Start Date` y `Fecha de Fin DES` en días calendario UTC. Se descarta terminantemente `Due Date` como métrica de esfuerzo para evitar distorsiones causadas por fechas límite administrativas.

7. **Detección Cruzada de Squad y Sincronización Bidireccional de Usuarios:**
   - **Alerta de Squad Cruzado:** Al subir un CSV perteneciente a otra célula (ej. CSV de `App Web` en `Backend Core`), el sistema emite una advertencia roja de alta visibilidad y bloquea la creación hasta confirmación manual explícita.
   - **Sincronización 100% de Asignados:** Se registran automáticamente en el Panel de Usuarios todas las personas presentes en `Assignee` (incluyendo dueños de Épicas con historias hijas sin asignar, subtareas y co-asignados) y `Aprobador MR`, asignándoles iniciales neutras sin avatares automáticos ficticios.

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
| └ Subcarpetas | `views`, `components`, `sprints`, `layouts`, `router`, `stores`, `composables`, `charts` | `light-green-400` | `components` | Componentes visuales, gráficos Apache ECharts / ApexCharts y navegación |
| **Dominio** | `src/domain/` | `purple-500` | `core` | Núcleo del negocio sin dependencias externas (reglas puras, entidades) |
| └ Subcarpetas | `schema`, `entities`, `models`, `rules`, `recipes`, `constants` | `deep-purple-300` | `core` | Vocabularios de estado ClickUp, políticas de fechas y contratos de entidad |
| **Aplicación** | `src/application/` | `blue-600` | `app` | Motores de cálculo de KPIs ágiles, casos de uso y pipeline dinámico |
| └ Subcarpetas | `metrics`, `services`, `useCases`, `dynamic-builder` | `light-blue-400` | `app` | Cálculo de los 7 KPIs Bento, carga de desarrolladores y analítica |
| **Estado y Cachés** | `src/state/` | `amber-500` | `store` | Estado reactivo transversal, profiling de esquemas y caché $O(1)$ LRU |
| **Transversales** | `src/utils/`, `src/infrastructure/workers/`, `functions/`, `scripts/` | `cyan-600` | `utils` / `functions` / `scripts` | Auditor de paridad dual, Web Worker off-thread, Cloud Functions y scripts DEV |

---

## 3. Diagramas de Arquitectura (Mermaid)

### Diagrama 1: Capas y Módulos de Clean Architecture

```mermaid
flowchart TB
    subgraph PRESENTATION["PRESENTATION (Capa Verde: UI / Visualización)"]
        PV1["ProductSprintsView.vue<br/>(Subida en Lote / Comparador)"]
        PV2["SprintMetricsView.vue<br/>(Bento Grid / Métricas Dinámicas)"]
        PV3["UsersView.vue<br/>(Panel de Usuarios / Células)"]
        PC1["SprintModal.vue<br/>(Validador Pre-Ingesta + Alerta Squad)"]
        PC2["SprintParityVerdictModal.vue<br/>(Veredicto Inmediato Δ = 0)"]
        PC3["EpicCopilotAgent.vue<br/>(Copiloto Agile EPIC: Voz & Stitch Waves)"]
        PC4["MultiSprintComparisonModal.vue<br/>(Comparativa Multi-Sprint Paralela)"]
        PC5["SprintDeveloperCardsSection.vue<br/>(Fichas Dev + Apoyo Cruzado)"]
        PC6["DynamicCrossMetricBuilder.vue<br/>(Constructor Multidimensional)"]
        PST["presentation/stores/<br/>(sprintsStore, usersStore, portfolioStore)"]
    end

    subgraph STATE["STATE (Capa Ámbar: Estado Reactivo & Caché)"]
        ST1["useSchemaCatalogStore.js<br/>(Profiling de Esquema CSV)"]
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
        ADP["DynamicMetricPipeline.js<br/>(Motor de Agregación Multidimensional)"]
    end

    subgraph DOMAIN["DOMAIN (Capa Púrpura: Reglas Puras & Entidades)"]
        DE1["User.js / Sprint.js / Portfolio.js<br/>(Entidades Troncales)"]
        DS1["clickupStatusVocabulary.js<br/>(OFFICIAL_STATUS_PROGRESS_SCALE)"]
        DS2["clickupSchemaConstants.js<br/>(Aliases & Columnas Canónicas)"]
        DS3["dateResolutionPolicy.js<br/>(Fechas Start / Fin DES en UTC)"]
        DS4["taskHierarchy.js<br/>(HU, Bug, Task, Épica, Incongruencia)"]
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
        SF1["systemFlush.js<br/>(Refrescar Caché DEV: Purga Total)"]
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
├── package.json                      # Manifiesto de dependencias npm y scripts de build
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
│   │   │   └── CustomMetricRecipe.js # Modelo de especificación para cruces dinámicos
│   │   └── schema/
│   │       ├── clickupSchemaConstants.js # Mapeo de cabeceras CSV (corta vs extendida)
│   │       ├── clickupStatusVocabulary.js# OFFICIAL_STATUS_PROGRESS_SCALE y estados base
│   │       ├── dateResolutionPolicy.js   # Regla temporal: Start Date y Fin DES en UTC
│   │       ├── developerOrdering.js      # Criterios de ordenamiento y jerarquía de desarrolladores
│   │       └── taskHierarchy.js          # Jerarquía de tareas (HU, Bug, Épica, Incongruencia)
│   │
│   ├── application/                  # CAPA DE APLICACIÓN (Casos de uso y motores analíticos)
│   │   ├── dynamic-builder/
│   │   │   ├── DynamicMetricPipeline.js  # Motor funcional O(N) para agregación multidimensional
│   │   │   └── LocalMetricRecommendationEngine.js # Recomendaciones heurísticas de cruces
│   │   ├── metrics/
│   │   │   ├── bentoSprintAnalytics.js   # Generador de datos de los 9 KPIs Bento Grid
│   │   │   ├── CoreAgileMetricsCalculatorPart1.js # Avance ponderado, listo, valor y tiempo real
│   │   │   ├── CoreAgileMetricsCalculatorPart2.js # Merge Requests, candados de freno y cuellos
│   │   │   ├── developerWorkload.js      # Carga individual de trabajo y apoyo cruzado
│   │   │   └── MetricsEngineOrchestrator.js # Orquestador maestro de cálculo de métricas
│   │   └── useCases/
│   │       ├── getPortfolioDataUseCase.js   # Lectura y agregación de portafolios
│   │       ├── managePortfolioUseCases.js   # Creación, mutación y gestión de squads
│   │       └── metricUseCases.js            # Persistencia y recuperación de métricas
│   │
│   ├── infrastructure/               # CAPA DE INFRAESTRUCTURA (Adaptadores, persistencia y workers)
│   │   ├── auth/
│   │   │   └── FirebaseAuthAdapter.js       # Adaptador de sesión y login con Firebase Auth
│   │   ├── compression/
│   │   │   └── PayloadCompressionService.js # Compresión LZW (~88%) para payloads de sprints
│   │   ├── csv/
│   │   │   ├── csvAdapter.js                # Utilitarios de soporte CSV
│   │   │   ├── CsvIngestionAdapter.js       # Parseo PapaParse tolerante y normalización
│   │   │   ├── csvIngestionValidator.js     # Validador pre-ingesta y alerta de squad cruzado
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
│   │   ├── useDynamicMetricsStore.js # Estado reactivo de métricas personalizadas
│   │   └── useSchemaCatalogStore.js  # Catálogo reactivo de esquemas de columnas perfiladas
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
│   │   │   └── systemFlush.js        # Módulo maestro para refrescar caché DEV (purga total)
│   │   ├── views/
│   │   │   ├── CorporateAuthView.vue # Vista de inicio de sesión corporativo (@epicapp.io)
│   │   │   ├── DashboardView.vue     # Vista general y catálogo de Portafolios / Squads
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
│   │       ├── DynamicCrossMetricBuilder.vue    # Constructor visual multidimensional
│   │       ├── EnvironmentSafetyBadge.vue       # Insignia de entorno activo (DEV/PROD)
│   │       ├── EpicCopilotAgent.vue             # Copiloto Agile EPIC: Voz, ondas Stitch y chat
│   │       ├── EpicEChart.vue                   # Wrapper reactivo para gráficos Apache ECharts
│   │       ├── FirestoreMaintenanceModal.vue    # Modal de herramientas de mantenimiento
│   │       ├── MetricAdvisorChatModal.vue       # Asistente virtual de recomendación analítica
│   │       ├── MultiSprintComparisonModal.vue   # Comparativa Multi-Sprint paralela
│   │       ├── NeonTransitionSpinner.vue        # Spinner de carga estilizado en cian y lima
│   │       ├── PortfolioModal.vue               # Modal de creación y edición de portafolios
│   │       ├── ProjectStatusConfirmModal.vue    # Confirmación de cambios de estado en proyectos
│   │       ├── RegisteredUsersView.vue          # Vista modal de usuarios registrados
│   │       ├── RestrictedActionModal.vue        # Modal de acción restringida por permisos
│   │       ├── Sidebar.vue                      # Barra lateral con microinteracciones glow
│   │       ├── SprintModal.vue                  # Modal de ingesta CSV y validación pre-vuelo
│   │       ├── SprintParityLabModal.vue         # Laboratorio exhaustivo de paridad dual
│   │       ├── SprintParityVerdictModal.vue     # Modal de veredicto rápido Δ = 0
│   │       └── sprints/
│   │           ├── CsvAuditMatrixView.vue             # Matriz de consistencia de columnas CSV
│   │           ├── SprintBentoKpiDashboard.vue        # Dashboard Bento Grid con los 9 KPIs
│   │           ├── SprintChartsDropdownSection.vue    # Selector de gráficos interactivos
│   │           ├── SprintDeveloperCardsSection.vue    # Fichas individuales de desarrolladores
│   │           ├── SprintDistributionsSection.vue     # Desglose de tipos de tarea y complejidad
│   │           ├── SprintDynamicMetricsBuilderTab.vue # Pestaña para cruces dinámicos
│   │           ├── SprintIngestionAuditSection.vue    # Diagnóstico de higiene del archivo
│   │           └── SprintTraceabilityTableSection.vue # Tabla detallada de entregables
│   │
│   └── utils/
│       └── sprintParityComparator.js # Comparador matemático de paridad dual y gemelos
```

---

## 5. Catálogo Detallado de Archivos Medulares

### 5.1. Capa de Dominio (`src/domain/`)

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

#### [src/domain/entities/User.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/domain/entities/User.js)
* **Qué hace:** Modela la entidad de usuario del sistema (id, name, email, avatar, areaId, sprintIds, role, source, initials).
* **Entradas:** Datos crudos de sincronización CSV o creación manual en UI.
* **Salidas:** Utilizado por `usersStore.js`, `FirestorePortfolioRepository.js` y `UsersView.vue`.

---

### 5.2. Capa de Aplicación (`src/application/`)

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

#### [src/application/dynamic-builder/DynamicMetricPipeline.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/application/dynamic-builder/DynamicMetricPipeline.js)
* **Qué hace:** Motor de procesamiento funcional $O(N)$ para construir métricas dinámicas personalizadas sobre cualquier columna del CSV (agrupación, filtrado, agregación por recuento, suma o promedio).
* **Entradas:** Tareas crudas y receta de métrica `CustomMetricRecipe.js`.
* **Salidas:** Alimenta al constructor `DynamicCrossMetricBuilder.vue` y al store `useDynamicMetricsStore.js`.

---

### 5.3. Capa de Infraestructura (`src/infrastructure/`)

#### [src/infrastructure/csv/csvIngestionValidator.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/infrastructure/csv/csvIngestionValidator.js)
* **Qué hace:** Validador pre-ingesta que se ejecuta antes de procesar el archivo. Revisa columnas obligatorias, estructura de datos y compara la célula detectada en el CSV contra el squad activo para generar alertas de célula cruzada.
* **Entradas:** Archivo CSV crudo (`File` o `string`) y metadatos del Portafolio receptor.
* **Salidas:** Diagnóstico estructurado que alimenta a `SprintModal.vue` y al validador por lote de `ProductSprintsView.vue`.

#### [src/infrastructure/csv/CsvIngestionAdapter.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/infrastructure/csv/CsvIngestionAdapter.js)
* **Qué hace:** Adaptador maestro de parseo (PapaParse tolerante). Detecta automáticamente el formato (`SOLO COLUMNAS VISIBLES` vs `TODAS LAS COLUMNAS`), limpia espacios, normaliza nombres de columnas y genera la colección canónica de tareas.
* **Entradas:** Contenido del archivo CSV.
* **Salidas:** Entrega el dataset normalizado a `sprintsStore.js` y `useSchemaCatalogStore.js`.

#### [src/infrastructure/firebase/FirestorePortfolioRepository.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/infrastructure/firebase/FirestorePortfolioRepository.js)
* **Qué hace:** Repositorio seguro para la persistencia en Google Cloud Firestore. Gestiona la inicialización diferida (`resolveFirestoreDb`), compresión automática de payloads de sprints y transacciones de borrado seguro.
* **Entradas:** Entidades de Portafolio, Sprint y Usuario.
* **Salidas:** Comunicación asíncrona bidireccional con colecciones Firestore (`portfolios`, `sprints`, `users`).

#### [src/infrastructure/workers/MetricsEngine.worker.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/infrastructure/workers/MetricsEngine.worker.js)
* **Qué hace:** Web Worker expuesto a través de `Comlink` que traslada todo el procesamiento matemático pesado fuera del hilo principal del navegador, garantizando 60 FPS en la interfaz durante cargas masivas de datos.
* **Entradas:** Tareas del Sprint y configuración analítica.
* **Salidas:** Resultados analíticos serializados hacia `sprintsStore.js`.

---

### 5.4. Capa de Estado (`src/state/` y `src/presentation/stores/`)

#### [src/presentation/stores/sprintsStore.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/stores/sprintsStore.js)
* **Qué hace:** Store reactivo principal de Sprints. Almacena sprints por portafolio utilizando `shallowRef()` para máxima eficiencia de memoria, reconcilia actualizaciones semanales por `Task ID`, sincroniza con Firestore y dispara el comparador de paridad.
* **Entradas:** Sprints desde Firestore o desde `CsvIngestionAdapter.js`.
* **Salidas:** Alimenta a `ProductSprintsView.vue`, `SprintMetricsView.vue` y modales de comparación.

#### [src/presentation/stores/usersStore.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/stores/usersStore.js)
* **Qué hace:** Administra los usuarios y colaboradores de los squads. Ejecuta la sincronización bidireccional obligatoria desde el CSV, garantiza iniciales neutras sin avatares automáticos, vincula áreas y preserva ediciones manuales.
* **Entradas:** Tareas del CSV subido y documentos de usuarios en Firestore.
* **Salidas:** Alimenta a `UsersView.vue`, filtros de personas en métricas y tarjetas de desarrolladores.

#### [src/state/useSchemaCatalogStore.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/state/useSchemaCatalogStore.js)
* **Qué hace:** Almacena el perfilado dinámico de los esquemas CSV cargados: lista de columnas, tipos inferidos (fecha, número, texto, categoría) y valores únicos para el Constructor Dinámico de Métricas.
* **Entradas:** `DynamicSchemaProfiler.js` y tareas normalizadas.
* **Salidas:** Alimenta a `DynamicCrossMetricBuilder.vue` y `MetricAdvisorChatModal.vue`.

---

### 5.5. Capa de Presentación (`src/presentation/`)

#### [src/presentation/views/ProductSprintsView.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/views/ProductSprintsView.vue)
* **Qué hace:** Vista principal del ciclo de Sprints de cada Squad. Admite la carga y procesamiento de múltiples CSVs en lote (2, 4 o más simultáneos), mantiene la permanencia en la pantalla actual tras crear o editar (sin redirecciones forzadas), audita paridad y gestiona la selección múltiple para comparativa directa con `Comparar Sprints (N)` sin controles redundantes.
* **Entradas:** `sprintsStore.js`, `portfolioStore.js`.
* **Salidas:** Lista interactiva de Sprints, modales de creación, edición, veredicto y comparador multi-sprint.

#### [src/presentation/components/EpicCopilotAgent.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/EpicCopilotAgent.vue)
* **Qué hace:** Asistente Ejecutivo Multi-Sprint con locución y narración hablada (`Web Speech Synthesis`). Ofrece un diagnóstico estructurado en 3 puntos clave (Avance y Ritmo, Cuellos de Botella y Calidad, Plan de Mejoras) con texto dinámico progresivo sincronizado palabra por palabra con el compás de la voz, visualizador dinámico de ondas de neón Stitch (`#00F5FF` Cyan y `#A3E635` Lima), avatar 3D con intercambio suave de video (`idle.mp4` / `talking.mp4`), desplegables de narrativa persistente por tarjeta, chat ejecutivo con scroll independiente y exportación a informe PDF.
* **Entradas:** Sprints comparados, métricas consolidadas, portafolio activo y catálogo de esquemas.
* **Salidas:** Modal panorámico ejecutivo interactivo, locución sintetizada, chat contextual y reporte en PDF.

#### [src/presentation/components/MultiSprintComparisonModal.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/MultiSprintComparisonModal.vue)
* **Qué hace:** Modal panorámico de comparativa Multi-Sprint que permite evaluar 2 o más sprints en paralelo dentro del mismo squad. Contrasta métricas troncales, tiempos de ciclo, volumen de bugs, desgloses de rendimiento y provee botón de lanzamiento directo al Copiloto Agile EPIC para una lectura ejecutiva automatizada.
* **Entradas:** Sprints seleccionados en `ProductSprintsView.vue`.
* **Salidas:** Matriz visual de contraste multi-ciclo con gráficas y puente hacia el Copiloto EPIC.

#### [src/presentation/components/Sidebar.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/Sidebar.vue)
* **Qué hace:** Barra lateral principal con microinteracciones de resplandor glow de neón en `:hover` (`#22D3EE` / `#A3E635`) para todos sus ítems (`Portafolios`, `Usuarios`, `Áreas`, `Refrescar Caché DEV`, `Usuarios Registrados`), acceso protegido por PIN de 4 dígitos con keypad virtual para la administración de usuarios registrados, y disparador de purga DEV.
* **Entradas:** `portfolioStore.js`, `useAuthStore.js`, rutas activas.
* **Salidas:** Enrutamiento principal, modales administrativos y activación de microinteracciones visuales.

#### [src/presentation/views/RegisteredUsersView.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/views/RegisteredUsersView.vue)
* **Qué hace:** Vista protegida para la auditoría, inspección y gestión de credenciales y roles de los usuarios registrados en Firebase Authentication pertenecientes a la organización.
* **Entradas:** Firebase Auth y Firestore (`users`).
* **Salidas:** Tabla interactiva de usuarios, estados de cuenta y opciones de desvinculación segura.

#### [src/presentation/components/SprintModal.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/SprintModal.vue)
* **Qué hace:** Modal de creación y edición de Sprints. Contiene la zona drag-and-drop de archivos CSV con soporte de selección múltiple, ejecuta el validador pre-ingesta, muestra el banner rojo ante discrepancia de Squad y homologa automáticamente la nomenclatura del Sprint (`Sprint {N} - {Área} ({Fechas})`).
* **Entradas:** Archivo CSV del usuario y Squad seleccionado.
* **Salidas:** Dispara la creación del Sprint hacia `sprintsStore.js`.

#### [src/presentation/components/SprintParityVerdictModal.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/SprintParityVerdictModal.vue)
* **Qué hace:** Modal de veredicto inmediato tras la ingesta de un Sprint. Compara automáticamente con el Sprint gemelo detectado en el mismo Squad y muestra una tarjeta visual grande: **Verde (`PARIDAD VERIFICADA · Δ 0`)** cuando los 7 KPIs coinciden con cero diferencias, o **Rojo (`SIN PARIDAD DETECTADA`)** detallando las discrepancias exactas.
* **Entradas:** Objeto `verdictSummary` generado por `sprintParityComparator.js`.
* **Salidas:** Presentación visual al usuario con botón para profundizar en la matriz detallada.

#### [src/presentation/components/sprints/SprintBentoKpiDashboard.vue](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/sprints/SprintBentoKpiDashboard.vue)
* **Qué hace:** Tablero ejecutivo Bento Grid modular con los indicadores analíticos (`KPI 01` al `KPI 09`) del Sprint:
  - `KPI 01`: Avance General Ponderado.
  - `KPI 02`: Listo para Entregar + En Proceso de Cierre.
  - `KPI 03`: Dificultad del Trabajo y Tiempos de Espera.
  - `KPI 04`: Frenos y Bloqueos Operativos / Horas Invertidas (`App Web`).
  - `KPI 05`: Tiempos de Espera y Dificultad por Complejidad.
  - `KPI 06`: Estado del Trabajo en el Flujo (Área suave por estado ClickUp y reescalado dinámico).
  - `KPI 07`: Tipos de Tareas (Historias, Tareas Técnicas, Errores).
  - `KPI 08`: Ritmo por Persona (Avance ponderado, sparklines, arrastre `⠿` e integración de "Sin Responsable").
  - `KPI 09`: Errores y Calidad de Entrega (Tasa de fallos y resolución con apoyo cruzado).
  - **Botón Flotante Fijo (FAB):** Despliegue Speed Dial con la Mascota 3D de Epic, alternador de formatos (`Torta`, `Barras`, `Área`), filtros de vista y auto-reset al formato predeterminado.
* **Entradas:** `bentoSprintAnalytics.js` y `sprintsStore.js`.
* **Salidas:** Interfaz gráfica reactiva con curvas de brillo SVG, gráficos ECharts/ApexCharts y temas ejecutivos.

---

### 5.6. Transversales (`src/utils/`, `src/presentation/utils/`, `functions/`)

#### [src/utils/sprintParityComparator.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/utils/sprintParityComparator.js)
* **Qué hace:** Motor matemático de comparación y auditoría de paridad dual. Identifica automáticamente Sprints gemelos dentro del mismo squad ($\ge 50\%$ de `Task ID`s coincidentes o nombres base compatibles) y genera el diagnóstico `verdictSummary` con deltas $\Delta$ de cada métrica troncal.
* **Entradas:** Dos Sprints normalizados (ej. corte corto vs corte extendido).
* **Salidas:** Alimenta a `SprintParityVerdictModal.vue` y `SprintParityLabModal.vue`.

#### [src/presentation/utils/systemFlush.js](file:///c:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/utils/systemFlush.js)
* **Qué hace:** Módulo maestro del reset administrativo **`Refrescar Caché DEV`**. Detiene suscripciones en tiempo real, purga el 100% de usuarios y sprints en Firestore, vacía IndexedDB, `localStorage` y `sessionStorage`, y restablece limpiamente los 5 Portafolios base con 0 sprints y 0 usuarios (preservando únicamente la sesión `admin@epicapp.io`).
* **Entradas:** Invocado desde el botón de flush en `Sidebar.vue` o `UsersView.vue`.
* **Salidas:** Reinicio atómico del estado del entorno DEV.

---

## 6. Experiencia de Usuario (UI/UX) y Tablero Interactivo

### 6.1. Botón Circular Flotante Fijo (FAB Speed Dial) con la Mascota 3D de Epic
Ubicado de forma permanente en la esquina inferior derecha (`position: fixed; bottom: 24px; right: 28px; z-index: 50`), el lanzador interactivo incorpora la mascota corporativa tridimensional de Epic:
- **Renderizado y Estilo Epic Glow:** Imagen PNG optimizada (`src/assets/epic-mascot-fab.png`, `96px x 96px`) recortada con canal alfa transparente y resplandor exterior permanente en Verde Limón Epic (`#A3E635`) y Azul Cyan Epic (`#00D4FF`).
- **Tooltip Informativo Flotante:** Al posar el cursor, despliega un cuadro de diálogo con tipografía nítida y legible que explica su propósito (*"Controles Rápidos del Sprint"*).
- **Menú Speed Dial Desplegable:** Al hacer clic, despliega un menú vertical hacia arriba con opciones de visualización rápida:
  - **Alternador de Modos de Gráficos:** `Torta` (Donut predeterminado), `Barras` y `Área Apilada`.
  - **Vistas Ejecutivas Filtradas:** `Panel Completo`, `Equipo`, `Complejidad` y `Panorama`.
  - **Navegación Rápida:** Botón `Ir arriba ↑` para retorno suave a la cabecera.
- **Exploración No Intrusiva y Auto-Reset:** El menú permanece abierto mientras el usuario alterna entre formatos de gráficos para permitir la evaluación visual. Al pulsar nuevamente la mascota 3D para cerrar el menú, el tablero **restablece automáticamente todas las gráficas a su formato predeterminado (`donut` / Torta)**. Al hacer clic fuera del menú, este se cierra conservando el modo seleccionado.

### 6.2. Sistema Global de Drag & Drop Modular (`⠿`)
Todas las secciones principales de la vista de métricas (`SprintMetricsView.vue`) han sido transformadas en módulos independientes con esquinas redondeadas (`12px`), bordes sutiles en `#1e293b` y sombras de alta fidelidad, permitiendo su libre reorganización:
1. **Dashboard Ejecutivo de Rendimiento y Salud de Sprint** (`header`).
2. **Módulos de Indicadores y Gráficas** (`KPI 01` al `KPI 09`).
3. **Control y Calidad de Datos del Tablero** (auditoría e higiene del tablero).
4. **Detalle Operativo Individual por Desarrollador** (`developers`).
5. **Tabla Detallada de Tareas y Entregables (ClickUp)** (sábana de trazabilidad).
6. **Creación de Nuevas Métricas (Cruces Dinámicos ClickUp)** (`builder`).
7. **Auditoría de Campos e Inconsistencias del CSV** (`csvAudit`).

*Gobernanza del Arrastre:* El evento de Drag & Drop se activa **exclusivamente** desde el tirador `⠿` (`cursor: grab`), evitando cualquier conflicto con botones internos, selectores, campos de búsqueda o interacción en tablas.

### 6.3. Claridad de Lenguaje y Simplificación de Títulos
Se sustituyó la jerga técnica o ambigua por terminología transparente y directa:
- **"Tabla Detallada de Tareas y Entregables (ClickUp)":** Con subtítulo explicativo de búsqueda y filtros rápidos en vivo.
- **"Control y Calidad de Datos del Tablero":** Enfocado en el estado de tareas registradas y detección de datos faltantes.
- Subtítulos claros en todos los módulos de indicadores para facilitar la comprensión directiva.

### 6.4. Modernización de KPI 06 (Estado del Trabajo en el Flujo)
- **Eje X con Estados Reales:** Sustitución de los hitos artificiales de "% Flujo" por los nombres oficiales de ClickUp (`Aprobado`, `Listo para QA`, `PR Aprobado`, `En Revisión`, `En Progreso`, `Por Hacer`, etc.).
- **Curva Suave (Spline Area) y Tooltip Interactivo:** Área degradada bajo la curva con puntos de referencia en cada estado y tooltip flotante con conteos y porcentajes exactos.
- **Reescalado Dinámico por Filtros:** Al desmarcar cualquier estado en la lista lateral (por ejemplo, omitir tareas masivas en `Por Hacer`), el eje vertical (Y) se reescala automáticamente en tiempo real al valor máximo de los estados visibles.

### 6.5. Optimización de KPI 08 (Ritmo por Persona)
- **Fichas Compactas en Una Sola Línea:** Distribución optimizada (`72%` barra segmentada / `28%` sparkline) con los contadores de estado y promedio de días (`0d prom.`) compactados en una única línea horizontal continua sin saltos de renglón (`whitespace-nowrap`).
- **Desacoplamiento de Arrastre y Auditoría:** Arrastrar desde `⠿` reordena la posición del integrante; hacer clic sobre la tarjeta abre inmediatamente la **Auditoría de tareas asignadas**.
- **Integración de "Sin Responsable":** Inclusión nativa de la tarjeta `⚠️ Sin responsable` dentro de la lista de desarrolladores con barra de progreso, sparkline y clic de auditoría, indicando de forma explícita que no altera el promedio del equipo.

### 6.6. Copiloto Agile EPIC: Asistente Ejecutivo con Locución Sincronizada y Ondas Stitch
El Copiloto Agile EPIC (`EpicCopilotAgent.vue`) constituye el centro multimodal de diagnóstico inteligente del sistema:
- **Locución y Prosodia Sincronizada:** Utiliza `window.speechSynthesis` con colas de oraciones optimizadas para eliminar silencios inter-frase. El streaming palabra por palabra en pantalla se sincroniza con el motor de voz mediante ponderación fonética proporcional a la longitud de cada vocablo.
- **Expresión Dual Numérica / Fonética:** Las cifras y porcentajes se muestran en la interfaz en formato numérico limpio (`10.7%`, `204 entregables`, `6.0 d`), mientras que el sintetizador de voz los pronuncia de manera natural y desglosada (*"diez punto siete por ciento"*, *"doscientos cuatro entregables"*).
- **Ondas Dinámicas de Neón Stitch:** Visualizador SVG con dos cintas sinusoidales continuas de neón en Azul Cyan (`#00F5FF`) y Verde Lima (`#A3E635`), acompañadas de una armónica punteada en `#22D3EE` y nodos de amplitud pulsantes con filtro Gaussian Glow (`vectorNeonGlow`).
- **Avatar 3D y Transición de Video:** Intercambio fluido entre el video en reposo (`public/idle.mp4`) y el video de locución (`public/talking.mp4`) con recorte esférico completo en la cúpula superior de la cabeza y badge interactivo `HABLANDO EN VIVO`.
- **Desplegables de Narrativa Persistente:** Cada tarjeta ejecutiva (Punto 1: Avance y Ritmo, Punto 2: Cuellos de Botella, Punto 3: Plan de Mejoras) incluye un control `"Ver narrativa"` / `"Ocultar narrativa"` interactivo y persistente que no se resetea al alternar entre tarjetas o consultar el chat.
- **Interrupción Segura y Cambio de Foco:** Al seleccionar otra tarjeta mientras el asistente habla, la síntesis se cancela de forma controlada (`speechSynthesis.cancel()`) con un intervalo de estabilización de 150 ms para evitar que Web Speech se congele o pierda el foco en navegadores basados en Chromium.
- **Chat Ejecutivo con Scroll Independiente:** La columna derecha del chat dispone de flexbox estricto (`overflow-y: auto; flex: 1; min-height: 0;`), manteniendo siempre visibles los chips rápidos de consulta y la barra de entrada de texto inferior sin desbordar el modal.

### 6.7. Microinteracciones de Neón Glow en Barra Lateral (Sidebar)
Todos los accesos y botones de la barra lateral (`Sidebar.vue`) cuentan con efectos hover de resplandor neón:
- Acentos reactivos con fondo cian atenuado (`hover:bg-[#22D3EE]/10`) y borde iluminado (`hover:border-[#22D3EE]/45`).
- Sombra volumétrica de alta fidelidad (`hover:shadow-[0_0_18px_rgba(34,211,238,0.35)]`).
- Íconos con filtro de brillo `drop-shadow-[0_0_8px_rgba(34,211,238,0.6)]`.
- Acceso a **Usuarios Registrados** protegido por un PIN de seguridad de 4 dígitos con teclado numérico virtual.

### 6.8. Comparativa Multi-Sprint y Limpieza de Barra de Selección
En `ProductSprintsView.vue`, la barra de selección flotante fue simplificada:
- Se removió el botón redundante de apertura, concentrando la acción de comparar en el botón superior destacado `Comparar Sprints (N)`.
- Se conservó la acción de deselección inmediata `Limpiar selección`.
- El modal comparativo multi-sprint permite evaluar en paralelo el progreso, los cuellos de botella y la estabilidad de entregables de múltiples sprints del squad de forma simultánea.

---

## 7. Operación Local, Despliegue y Herramientas DEV

### 7.1. Requisitos Previos
- **Node.js:** Versión `>= 18.0.0` (recomendado `>= 20.0.0`).
- **NPM:** `>= 9.0.0`.
- **Firebase CLI:** Opcional para despliegue de hosting y cloud functions (`npm i -g firebase-tools`).

### 7.2. Instalación y Ejecución Local

```bash
# 1. Instalar dependencias del proyecto
npm install

# 2. Iniciar servidor de desarrollo con Vite (HMR)
npm run dev
# Servidor local disponible por defecto en http://localhost:5173

# 3. Compilar para producción (validación de tipos y empaquetado)
npm run build

# 4. Previsualizar la compilación de producción localmente
npm run preview
```

### 7.3. Procedimiento del Reset Maestro: `Refrescar Caché DEV`

Para sanitizar el entorno de desarrollo y eliminar cualquier inconsistencia de datos generada durante pruebas de ingesta:

1. Abrir la barra lateral izquierda (**Sidebar**) o acceder al **Panel de Usuarios**.
2. Hacer clic en el botón con ícono de refresco: **`Refrescar Caché DEV`**.
3. Confirmar en el modal de advertencia.
4. El sistema ejecuta:
   - Cancelación de todos los `onSnapshot` activos de Firestore.
   - Eliminación de documentos en las colecciones `sprints` y `users`.
   - Limpieza completa de `localStorage` (`epic_v1_*`), `sessionStorage` e `IndexedDB`.
   - Re-inicialización de los 5 Portafolios normativos (`Backend Core`, `Blockchain`, `App Mobile`, `App Web`, `Dinacode`).
   - Registro de la marca anti-reinyección `flushed_at`.
   - Recarga automática limpia de la aplicación.

### 7.4. Despliegue en Firebase

```bash
# Iniciar sesión en Firebase (si aplica)
firebase login

# Desplegar Hosting y Cloud Functions
firebase deploy --only hosting,functions
```

---

## 8. Convenciones de Desarrollo y Buenas Prácticas

- **Cero Morados:** La paleta ejecutiva de la aplicación prohíbe terminantemente tonalidades moradas o violetas (`indigo`, `violet`, `purple`) en componentes de métricas o fondos, reservando los acentos exclusivamente para verde lima (`#BEF264`) y cian (`#22D3EE`).
- **Inmutabilidad del Dominio:** Los archivos en `src/domain/` jamás deben importar módulos de `src/presentation/` o `src/infrastructure/`.
- **Protección contra Deep-Proxy:** Los arrays grandes de tareas de Sprints deben mantenerse en referencias `shallowRef()` dentro de Pinia para evitar que Vue intente hacer reactiva cada propiedad de miles de filas CSV.
- **Sincronización Segura de Audio:** Todo módulo con síntesis de voz (`SpeechSynthesis`) debe implementar cancelación preventiva de cola antes de emitir nuevos mensajes para mitigar el recolector de basura de Chrome que silencia utterances no referenciados globalmente.
