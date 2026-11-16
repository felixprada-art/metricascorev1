# EPIC Gestión de Métricas y Recursos — Arquitectura VERSIÓN 1 (`v 1.0.0`)

Plataforma web corporativa modular de alto rendimiento para el monitoreo ejecutivo de Sprints, visualización multigráfica Bento Grid "2 en 1", cruces dinámicos multidimensionales de ClickUp, comparativa ejecutiva Multi-Sprint y gestión de células de ingeniería. Construida bajo **Clean Architecture** con **Vue.js 3**, **Pinia (`shallowRef` + `LRUCache(50)`)**, **Tailwind CSS v4**, **Web Workers (`Comlink`)**, **Compresión LZW al ~88% (`lz-string`)**, **ApexCharts + Chart.js**, **Firebase Authentication (`@epicapp.io`)**, **Cloud Functions (Gen 2)** y persistencia reactiva en **Google Cloud Firestore**.

---

## 1. Descripción General del Proyecto (Arquitectura VERSIÓN 1)

**EPIC (`Epic Technology Developers, C.A v 1.0.0`)** centraliza la salud operativa, velocidad de entrega, cuellos de botella y trazabilidad de los equipos técnicos (**Backend Core**, **Blockchain**, **App Mobile**, **App Web**, **QA** y **SAE**) sobre paleta oscura ejecutiva estricta (`#0B0F17` / `#111827`) con acentos lima (`#BEF264`) y cian (`#22D3EE`) — **0% tonos morados o violetas**.

### Pilares de la Arquitectura VERSIÓN 1
- **Clean Architecture + Web Worker (`Comlink`) + Compresión al ~88% (`lz-string`)**:
  - Separación estricta en 5 capas (`domain` ➔ `application` ➔ `infrastructure` ➔ `state` ➔ `presentation`) con `0%` dependencias externas en `src/domain/`.
  - Procesamiento pesado fuera del hilo principal (`MetricsEngine.worker.js` expuesto vía `Comlink`), Pinia con `shallowRef()` para no hacer *deep-proxy* sobre miles de filas CSV, `LRUCache(50)` $O(1)$ para conmutación instantánea de gráficas y compresión LZW Base64 (Firestore $< 1\text{ MB}$) + UTF-16 (`localStorage` a `0ms`).
- **Paridad Dual de CSV, Candados `SIN_DATOS_CSV` y Conciliación Semanal Viernes a Viernes**:
  - Paridad matemática idéntica entre exportaciones ClickUp **`SOLO COLUMNAS VISIBLES`** y **`TODAS LAS COLUMNAS`**, excluyendo estrictamente `'Due Date'` y aplicando escala oficial de avance (`PR Aprobado = 70%`, `Listo para QA = 90%`, `Aprobado = 100%`).
  - Candados de disponibilidad por columna (`columnAvailability` con estado `SIN_DATOS_CSV`): jamás muestra contradicciones como `'MR al 100%'` cuando el CSV carece de aprobadores (exhibe `'MR sin datos'`) ni donas grises mudas al faltar estimación (`'Complejidad no cargada en ClickUp'`).
  - Conciliación semanal no destructiva indexada por `'Task ID'` (`reconcileWeeklyCsvUpdate`), preservando metadatos previos y emitiendo el aviso ejecutivo: *`'Corte actualizado: X tareas cambiaron de estado, Y tareas nuevas agregadas (metadatos previos preservados)'`*.
- **Bento Grid "2 en 1" con los 7 KPIs Reales, Horas Exclusivas en App Web, Bugs con Apoyo Cruzado e Incongruencias**:
  - **Pestaña 1 (`Panel de Rendimiento y Salud — Bento 7 KPIs`)**: `KPI 01` Avance General, `KPI 02` Listo para Entregar + Estado del Trabajo (`Barras | Área | Torta`), `KPI 03` Tiempos de Espera y Dificultad, `KPI 04` Frenos y Urgencias / Horas Invertidas, `KPI 05` ¿En qué se trabaja? (`Historia de Usuario`, `Épica / Hito`, `Tarea Técnica`, `Bug / Error`), `KPI 06` Ritmo por Persona (100% altura derecha) y `KPI 07` Errores y Quién los Resuelve con detección de **`🤝 Apoyo cruzado`** vía `Parent ID`.
  - **Curvas Estilo Video con Glow SVG y Sombreado de Filtros**: Filtro `<feGaussianBlur>`, degradado vertical (`35%` a `0%`), 4 temas reactivos libres de morados (`Cyber Neón`, `Menta Limón`, `Sunset Fuego`, `Ice Oceano`) y leyendas interactivas (`100%` serie activa / `25%` resto).
  - **Regla Estricta de Horas (`Time Logged`) Exclusiva en `App Web`**: Consolidación inteligente padre/subtareas y píldora cian `'Horas invertidas: Xh Ym'` activa únicamente en `App Web` (oculta al 100% en `Backend`, `Blockchain` y `App Mobile`).
  - **Modales Auditables Blindados (`z-[9999]`, `max-w-6xl w-[95vw]`) + Bloque de Incongruencias**: Nunca son tapados por el badge de entorno, nunca cortan la columna `CLICKUP` (`Abrir ↗`), inicializan selectores desbloqueados en `'ALL'` y destacan el bloque ámbar **`'Incongruencias / Tareas de otros tableros o fuera del ciclo'`** junto a los 2 acordeones inferiores (Desarrolladores y Trazabilidad).
- **Comparador Multi-Sprint (`2+` Sprints), Constructor Dinámico por Tipo, Chat Recomendador (Pre-IA Fase 1) y Login Corporativo `@epicapp.io`**:
  - **Comparativa Ejecutiva Multi-Sprint (`MultiSprintComparisonModal.vue`)**: Selección múltiple en tarjetas de Sprints (`2+`), gráficas `Barras | Área | Torta`, variaciones porcentuales ($\Delta\%$) de los 7 KPIs y métricas globales fijadas, y botón `'Analizar Sprints Seleccionados'` (**100% ejecutivo: cero listas de tareas**).
  - **Pestaña 2 (`DynamicCrossMetricBuilder.vue` + `MetricAdvisorChatModal.vue`)**: Campos del CSV agrupados visualmente por tipo (`Fecha`, `Estado y Categoría`, `Numéricos y Tiempo`, `Usuarios`, `Etiquetas/Squads` y `Campos Nuevos`), acciones `'+ Crear y Pintar en el Sprint'` / `'Fijar como Métrica Global'` y Chat Recomendador local conectado a `askLocalMetricAdvisor` con contrato asíncrono `askAdvisor` listo para LLM en Fase 2.
  - **Login Corporativo `@epicapp.io` + SuperAdmin Invisible + `'Usuarios Registrados'` con PIN**: Formulario raíz unificado (`CorporateAuthView.vue`) donde `admin@epicapp.io` ingresa sin pestañas extras, mensajes exactos de `AUTH_MESSAGES` y padrón administrativo en el pie del Sidebar (`RegisteredUsersView.vue`) protegido por PIN para bloquear/desbloquear, reenviar reseteo y eliminar definitivamente vía Cloud Function (`deleteCorporateAuthUser`).

---

## 2. Stack Tecnológico

| Tecnología | Versión | Rol en el Sistema |
| :--- | :--- | :--- |
| **Vue.js** | `^3.5.13` | Framework reactivo principal utilizando **Composition API** (`<script setup>`) |
| **Vite** | `^6.2.0` | Bundler ESM, soporte nativo de Web Workers y servidor HMR con pre-empaquetado determinista |
| **Tailwind CSS** | `^4.0.9` | Sistema de diseño utilitario (`@tailwindcss/vite`) sobre paleta ejecutiva `#0B0F17` / `#111827` |
| **Pinia** | `^3.0.1` | Capa de estado reactivo blindada con `shallowRef()` y `LRUCache(50)` |
| **Vue Router** | `^4.5.0` | Enrutador SPA en 3 niveles con guards de sesión corporativa `@epicapp.io` |
| **Comlink** | `^4.4.2` | Puente RPC asíncrono con `MetricsEngine.worker.js` fuera del hilo principal |
| **LZ-String** | `^1.5.0` | Compresión LZW al ~88% en Base64 (Firestore $< 1\text{ MB}$) y UTF-16 (`localStorage` `0ms`) |
| **Papa Parse** | `^5.7.0` | Parseo tolerante y tipado de exportaciones CSV de ClickUp (Visibles vs Todas las Columnas) |
| **Lodash-es** | `^4.18.1` | Agrupación y reducción funcional $O(N)$ en el pipeline de métricas dinámicas |
| **ApexCharts & Vue3-ApexCharts** | `^5.8.2` / `^1.11.3` | Motor gráfico interactivo del Bento Grid y Constructor Dinámico con curvas suaves, Glow SVG y sombreado de series |
| **Chart.js & Vue-ChartJS** | `^4.5.1` / `^5.3.3` | Motor gráfico vectorial reactivo del Comparador Ejecutivo Multi-Sprint (`Barras | Área | Torta`) |
| **Firebase JS SDK** | `^11.4.0` | Integración con **Firebase Authentication**, **Cloud Firestore**, **Cloud Functions** y **Hosting** |
| **Firebase Admin & Functions** | `^12.7.0` / `^6.1.0` | Cloud Function Gen 2 (`deleteCorporateAuthUser`) para baja definitiva en Auth + Firestore |
| **Lucide Vue Next** | `^1.0.0` | Biblioteca de iconografía técnica vectorial |

---

## 3. Arquitectura Modular (Clean Architecture — VERSIÓN 1)

El sistema desacopla rigurosamente las reglas de negocio puras de los adaptadores externos, el hilo de cómputo en segundo plano y la capa visual:

```text
metricascorev1/
├── functions/                  # Cloud Functions Administrativas (Firebase Gen 2 / firebase-admin)
│   ├── index.js                # Callable deleteCorporateAuthUser (liberación definitiva de correo @epicapp.io)
│   └── package.json            # Manifiesto serverless (firebase-admin, firebase-functions)
├── public/                     # Activos estáticos públicos
├── src/
│   ├── domain/                 # CAPA 1: Reglas de Negocio Puras (0% dependencias externas)
│   │   ├── auth/
│   │   │   └── corporateAuthPolicy.js     # Dominio @epicapp.io, SuperAdmin invisible (admin@epicapp.io) y AUTH_MESSAGES
│   │   ├── constants/
│   │   │   └── sprintConstants.js         # Estados canónicos de ciclo (ACTIVE, CLOSED, PLANNED)
│   │   ├── entities/
│   │   │   ├── Metric.js                  # Entidad inmutable para métricas
│   │   │   ├── Portfolio.js               # Entidad de Squad/Proyecto (001-005) y reglas de ordenamiento
│   │   │   ├── Sprint.js                  # Entidad de Sprint por producto y sanitizadores
│   │   │   └── User.js                    # Entidad de integrante técnico, avatares DiceBear y normalización de nombres
│   │   ├── recipes/
│   │   │   └── CustomMetricRecipe.js      # Receta inmutable y validador de cruces dinámicos y métricas globales fijadas
│   │   └── schema/
│   │       ├── clickupSchemaConstants.js   # Esquema de 42 columnas ClickUp, moda de Sprint, rollovers, exclusión de Due Date y App Web
│   │       ├── clickupStatusVocabulary.js  # Escala oficial (PR Aprobado = 70%, Listo QA = 90%, Aprobado = 100%) y nomenclatura Agile
│   │       ├── dateResolutionPolicy.js     # Limpieza de sufijos ordinales ClickUp, Date Done como salida de dev y cero Due Date
│   │       ├── developerOrdering.js        # Ordenamiento determinista de carga operativa y alerta Sin responsable al pie
│   │       └── taskHierarchy.js            # Jerarquía padre/subtarea, apoyo cruzado por Parent ID e incongruencias ClickUp
│   │
│   ├── application/            # CAPA 2: Casos de Uso, Calculadoras O(N) y Motor Recomendador
│   │   ├── dynamic-builder/
│   │   │   ├── DynamicMetricPipeline.js           # Pipeline O(N) de 4 etapas (Filter, RowDerivation, MultiDimGrouper, Reducer)
│   │   │   └── LocalMetricRecommendationEngine.js # Asesor local basado en datos CSV (Pre-IA Fase 1) con interfaz async askAdvisor
│   │   ├── metrics/
│   │   │   ├── CoreAgileMetricsCalculatorPart1.js # Calculadora O(N) Parte 1 (Avance, Tiempos, Bugs con Apoyo Cruzado, Fricción MR e Incongruencias)
│   │   │   ├── CoreAgileMetricsCalculatorPart2.js # Calculadora O(N) Parte 2 (Dependencias, Retrabajo, Espera Post-Dev y Cola)
│   │   │   ├── MetricsEngineOrchestrator.js       # Orquestador de los 7 KPIs Core V1, candados SIN_DATOS_CSV y Comparativa Multi-Sprint
│   │   │   ├── bentoSprintAnalytics.js            # Analítica homologada Bento, consolidación padre/hijas de horas en App Web y URLs ClickUp
│   │   │   └── developerWorkload.js               # Fuente única de reparto por dev sin duplicar Épicas contenedoras
│   │   └── useCases/
│   │       ├── getPortfolioDataUseCase.js         # Consulta de portafolio y KPIs
│   │       ├── managePortfolioUseCases.js         # Mutaciones de portafolio y Drag & Drop
│   │       └── metricUseCases.js                  # Utilidades de exportación de métricas
│   │
│   ├── infrastructure/         # CAPA 3: Adaptadores, Compresión LZW, Auditoría CSV y Web Worker
│   │   ├── auth/
│   │   │   └── FirebaseAuthAdapter.js       # Firebase Auth + epic_users_registry + invocación a deleteCorporateAuthUser
│   │   ├── compression/
│   │   │   └── PayloadCompressionService.js # Compresión ~88% lz-string Base64 (Firestore) y UTF-16 (LocalCache 0ms)
│   │   ├── csv/
│   │   │   ├── CsvIngestionAdapter.js       # Ingesta PapaParse, paridad Visibles vs Todas, poda de Due Date y conciliación Viernes a Viernes
│   │   │   ├── csvIngestionValidator.js     # Matriz de auditoría de 15 campos clave, estados WITH_DATA/EMPTY/MISSING y anomalías
│   │   │   ├── DynamicSchemaProfiler.js     # Perfilador O(N*M), columnAvailability (SIN_DATOS_CSV) y groupedFieldsForUi
│   │   │   └── csvAdapter.js                # Serializador auxiliar CSV
│   │   ├── firebase/
│   │   │   ├── config.js                    # Configuración centralizada del SDK de Firebase
│   │   │   └── FirestorePortfolioRepository.js # Repositorio unificado Cloud Firestore
│   │   ├── storage/
│   │   │   ├── cacheVersion.js              # Versionado e invalidación selectiva de cachés derivadas
│   │   │   └── clientSessionHygiene.js      # Higiene automática de sesión al cerrar o cambiar entorno
│   │   └── workers/
│   │       ├── MetricsEngine.worker.js      # Web Worker con Comlink.expose (ingesta, conciliación viernes, recetas, multi-sprint y asesor)
│   │       └── MetricsWorkerClient.js       # Singleton Comlink.wrap con clonación estructurada segura
│   │
│   ├── state/                  # CAPA 4: Estado Reactivo Blindado (Pinia + shallowRef + LRUCache)
│   │   ├── lruCacheHelper.js         # Caché LRU O(1) (maxEntries = 50)
│   │   ├── useSchemaCatalogStore.js  # shallowRef para prunedRows, schemaCatalog, groupedFieldsForUi, columnAvailability e incongruentTasks
│   │   ├── useDynamicMetricsStore.js # shallowRef para coreKpisResult (7 KPIs), recetas globales, Multi-Sprint y askAdvisor
│   │   └── useAuthStore.js           # Sesión corporativa @epicapp.io, SuperAdmin silencioso y gobernanza por PIN
│   │
│   ├── presentation/           # CAPA 5: Vistas, Bento Grid, Modales Auditables y Componentes UI
│   │   ├── router/
│   │   │   └── index.js        # Enrutador SPA con guard de autenticación corporativa
│   │   ├── stores/
│   │   │   ├── portfolioStore.js  # Portafolio corporativo (`squads`)
│   │   │   ├── areasStore.js      # Células técnicas (`areas`)
│   │   │   ├── usersStore.js      # Integrantes técnicos y sincronización automática desde CSV
│   │   │   ├── sprintsStore.js    # Sprints por producto con re-hidratación instantánea UTF-16 / Base64
│   │   │   └── metricsStore.js    # Preferencias locales auxiliares
│   │   ├── utils/
│   │   │   └── systemFlush.js     # Refresco en caliente de cachés derivadas sin pérdida de datos
│   │   ├── components/
│   │   │   ├── sprints/
│   │   │   │   ├── SprintBentoKpiDashboard.vue        # Bento Grid "2 en 1" de los 7 KPIs reales, Glow SVG y modales auditables z-[9999]
│   │   │   │   ├── SprintDynamicMetricsBuilderTab.vue # Pestaña 2 integrada (Asistente Recomendador + Constructor Dinámico)
│   │   │   │   ├── SprintDeveloperCardsSection.vue    # Acordeón 1: Fichas y modales por desarrollador con horas exclusivas en App Web
│   │   │   │   ├── SprintTraceabilityTableSection.vue # Acordeón 2: Tabla de historias ClickUp con % oficial y enlace directo
│   │   │   │   ├── SprintIngestionAuditSection.vue    # Banner y modal de Auditoría de Campos e Inconsistencias del CSV
│   │   │   │   └── CsvAuditMatrixView.vue             # Matriz visual de ocupación de 15 campos clave y 42 columnas canónicas
│   │   │   ├── DynamicCrossMetricBuilder.vue    # Constructor multidimensional con campos agrupados por tipo y fijación global
│   │   │   ├── MetricAdvisorChatModal.vue       # Chat Recomendador basado en datos CSV (Pre-IA Fase 1) con chips rápidos
│   │   │   ├── MultiSprintComparisonModal.vue   # Comparador ejecutivo de 2+ Sprints (SOLO métricas, Δ% y gráficas)
│   │   │   ├── RegisteredUsersView.vue          # Padrón @epicapp.io protegido con PIN (oculta siempre a admin@epicapp.io)
│   │   │   ├── Sidebar.vue                      # Navegación lateral oscura con acceso inferior 'Usuarios Registrados' con PIN
│   │   │   ├── SprintModal.vue                  # Creación/edición de Sprint con autodetección de título/fechas y pre-ingesta CSV
│   │   │   ├── SprintParityLabModal.vue         # Laboratorio de paridad A/B (Solo Visibles vs Todas las Columnas)
│   │   │   ├── EnvironmentSafetyBadge.vue       # Badge discreto ENTORNO: DEV / STAGING sin colisión con modales z-[9999]
│   │   │   ├── FirestoreMaintenanceModal.vue    # Mantenimiento y compactación segura Dry-Run de Firestore
│   │   │   ├── AreaModal.vue / AreaTeamModal.vue / AreaAlertModal.vue
│   │   │   ├── PortfolioModal.vue / BaseProtectionConfirmModal.vue / ProjectStatusConfirmModal.vue
│   │   │   ├── RestrictedActionModal.vue        # Verificación de PIN administrativo
│   │   │   └── NeonTransitionSpinner.vue        # Spinner de transición corporativo bicolor (#BEF264 / #22D3EE)
│   │   └── views/
│   │       ├── CorporateAuthView.vue  # Login tradicional, Registro @epicapp.io y Recuperación (con entrada invisible de SuperAdmin)
│   │       ├── DashboardView.vue      # Nivel 1: Portafolio de proyectos y células técnicas
│   │       ├── UsersView.vue          # Gestión de personal técnico, roles y avatares
│   │       ├── ProductSprintsView.vue # Nivel 2: Sprints por producto con selección múltiple (2+) para comparar
│   │       └── SprintMetricsView.vue  # Nivel 3: Dashboard Bento Grid "2 en 1", Pestaña 2 Constructor, Corte Viernes e Incongruencias
│   │
│   ├── utils/
│   │   └── sprintParityComparator.js  # Comparador puro de paridad A/B entre exportaciones CSV
│   ├── constants/
│   │   └── accentConstants.js         # Paleta ejecutiva sin tonos morados e iconografía Lucide
│   ├── assets/                        # Logotipos institucionales EPIC
│   ├── App.vue                        # Raíz de montaje SPA
│   ├── main.js                        # Bootstrap Vue 3 + Pinia + Router + Higiene de caché
│   └── style.css                      # Variables globales y Tailwind CSS v4
│
├── scripts/
│   ├── firestoreCleanup.mjs           # Auditoría y compactación segura de documentos Firestore
│   └── purge-production-data.mjs      # Limpieza controlada (--dry-run / --execute)
├── .env                               # Credenciales de entorno Firebase
├── firebase.json                      # Reglas de despliegue SPA en Firebase Hosting
├── package.json                       # Manifiesto oficial v 1.0.0
└── vite.config.js                     # Configuración de Vite con optimizeDeps determinista
```

---

## 4. Descripción Detallada por Archivo y Función

### 4.1. Capa de Presentación (`src/presentation/`)

#### [`views/CorporateAuthView.vue`](file:///src/presentation/views/CorporateAuthView.vue)
- **Función**: Puerta única de entrada raíz (`'/'`) con tarjeta ejecutiva Dark Glassmorphism de acceso corporativo exclusivo `@epicapp.io` (libre al 100% de tonos morados y protegida contra fondos blancos de autocompletado `:-webkit-autofill`).
- **Características**:
  - **Dominio `@epicapp.io` como texto dentro del único campo de Correo Corporativo**: El cursor se ubica automáticamente antes del `@` para escribir p. ej. `felix.prada@epicapp.io` manteniendo el dominio fijo e imborrable, con foco/borde estandarizado en Azul Corporativo EPIC (`#0090FF`).
  - **Validación Fluida de Minúsculas sin Pérdida de Cursor**: Permite escribir libremente sin saltos intempestivos del cursor hacia el final del campo ante la pulsación de teclas mayúsculas o pegado de texto. Al detectar mayúsculas, el borde cambia a rojo advertencia (`border-red-500/80`) y muestra el mensaje instructivo *"No se admiten letras mayúsculas. Ingrese su correo únicamente en minúsculas."* bloqueando el envío hasta su corrección.
  - **Acceso Exclusivo por Credenciales Institucionales**: Flujo determinista correo/contraseña sin dependencias de proveedores OAuth externos de terceros.
  - **Identidad Original Verde Lima (`#BBF900`) + Glow Cyan (`#00E5FF`)**: Aplicada en los botones principales (**Iniciar Sesión**, **Registrar Cuenta @epicapp.io** y **Enviar Enlace de Recuperación**), en el acento `EPIC` / `@epicapp.io` de los títulos y en los banners centrados homologados.
  - **Avisos Homologados en Verde Lima (`#BBF900`) y Spam en Minúsculas**: Tanto el registro exitoso como el aviso de correo pendiente de verificar en Iniciar Sesión comparten el mismo contenedor verde centrado con píldora limpia en minúsculas (`verifica también tu carpeta de correo no deseado (spam)`), reservando el rojo para bloqueos administrativos o credenciales erróneas.
  - **UX de recuperación y validación en vivo**: Enlace `¿Olvidaste tu contraseña?` centrado encima del botón **Iniciar Sesión**; en **Registrarse**, checklist interactivo en tiempo real (8+ caracteres, mayúscula y minúscula, número y coincidencia) que ilumina los campos de clave en `#BBF900` al cumplirse.

#### [`components/EnvironmentSafetyBadge.vue`](file:///src/presentation/components/EnvironmentSafetyBadge.vue)
- **Función**: Indicador visual discreto de seguridad de entorno (`ENTORNO: DEV / STAGING`) que se renderiza condicionalmente en la barra superior únicamente cuando `VITE_APP_ENV !== 'production'`, previniendo la carga accidental de datos de prueba en producción.
- **Características y Posicionamiento**:
  - **Ubicación Homologada a la Esquina Superior Derecha**: Posicionado estratégicamente mediante utilidades responsivas (`right-14 sm:right-24 lg:right-36`, `top-7 sm:top-9 lg:top-[42px]`) para encajar en la esquina superior del contenedor principal (`max-w-[1440px]`), descansando con margen holgado justo sobre la línea divisoria horizontal (`border-b border-white/10`) y colineal con la tarjeta de acciones inferior (`Actualizar CSV`).
  - **Cero Interferencia con Migas de Pan**: Al estar anclado en la esquina derecha superior, deja completamente libre y legible la barra de navegación de migas de pan (*breadcrumbs*), sin riesgo de solapamiento visual en cualquier resolución.
  - **Identificador de Entorno y Proyecto en Tiempo Real**: Exhibe una píldora oscura con borde ámbar (`#F59E0B`), punto pulsante animado (`animate-ping`), etiqueta normalizada del entorno y el identificador `projectId` de Firebase activo o aviso de modo local.

#### [`views/DashboardView.vue`](file:///src/presentation/views/DashboardView.vue)
- **Función**: Panel de control principal (Back Office) para la administración y visualización del portafolio técnico y squads.
- **Características**:
  - **Sidebar Inteligente**: Barra lateral con efecto *Glassmorphism* reflectante (`backdrop-filter: blur(24px)`), borde en verde lima (`#a3e635`) o azul neón y colapso fluido (`w-64` a `w-20`) con persistencia en `localStorage`.
  - **Centrado Geométrico del Logo**: Aislamiento del botón de colapso fuera del flujo flexbox para mantener el logotipo de EPIC centrado en todo momento.
  - **Estandarización de IDs Secuenciales (`001`-`005`)**: Cada tarjeta del portafolio exhibe su identificador correlativo formal `[ID 00X]` a la izquierda del nombre.
  - **Distintivo Oficial de Verificación**: Los proyectos base protegidos cuentan con la insignia oficial `BadgeCheck` en azul cian neón con resplandor (`#0090FF`).
  - **Representación Visual del Estado Pausado / Deshabilitado**: Proyectos inactivos se renderizan con sombreado atenuado (`opacity-65` con leve desaturación de color y borde ámbar), acompañados de una píldora ámbar con punto pulsante `● Pausado` y botón adaptativo `Ir a Sprints (Pausado)`.
  - **Botón de Acción "Ir a Sprints"**: Botón primario en verde lima neón (`#a3e635`) para navegación al nivel de gestión de sprints.
  - **Drag & Drop de Tarjetas**: Reordenamiento interactivo con respuesta háptica/visual y actualización en lote en Firestore.
  - **Cabecera Editable en Vivo**: Permite editar el título («Portafolio») y la descripción del panel con guardado automático hacia la base de datos.
  - **Modal de Creación y Configuración**: Formulario modal seguro (`@mousedown.self`) equipado con selector de íconos de Lucide y selectores de color de acento.
  - **Blindaje Estricto de Eliminación de Áreas con Usuarios Asignados**: Si una célula posee desarrolladores asignados (validado mediante `hasAssignedUsers()`), el sistema bloquea inmediatamente la acción y despliega [`AreaAlertModal.vue`](file:///src/presentation/components/AreaAlertModal.vue) con el mensaje de advertencia: *"No se puede eliminar un área con usuarios asignados. Por favor desasigne los usuarios para borrar el área."*
  - **Sincronización Reactiva de Miembros Asignados**: Refleja en tiempo real los integrantes provenientes de `usersStore` en cada tarjeta de célula y recalcula automáticamente el KPI consolidado `Ingenieros Asignados`.
  - **Adaptabilidad Móvil Estricta**: En pantallas $\le 768\text{px}$, el sidebar se convierte en un menú desplegable (*off-canvas*), la barra superior incluye un botón compacto de creación (`+`), y el grid aplica columnas elásticas `minmax(0, 1fr)` garantizando un padding lateral seguro de $16\text{px}$ sin desbordamientos horizontales.

#### [`views/UsersView.vue`](file:///src/presentation/views/UsersView.vue)
- **Función**: Módulo integral de gestión de personal técnico, alta rápida de ingenieros/QA/DevOps, administración de credenciales y asignación a células operativas EPIC.
- **Características UI/UX y Reglas Operativas**:
  - **Formulario de Alta Rápida de Usuarios**:
    - Campos obligatorios: *Nombre y Apellido*, *Área Asignada* (selector dinámico con las áreas activas) y *Rol / Especialidad* (ingreso manual ágil).
    - Email corporativo autogenerado defensivamente con dominios oficiales homologados (`@internal.io`, `@epicwallet.internal`, `@epicapp.io`, `@epic.io`).
    - Badges conmutables para asignación inmediata de privilegios: `Aprobador Código PR/MR` y `Certificador QA`.
    - Anillos de foco y contornos activos estandarizados con el resplandor verde neón corporativo (`#BBF900`).
  - **Caja Colapsable de Opciones de Avatar ("OPCIONES DE AVATAR")**:
    - Cabecera con título en mayúsculas y botón interactivo de flecha/chevron (`ChevronDown`) con rotación fluida de 180° para desplegar o contraer a demanda.
    - Estado por defecto: Cerrado y configurado en **"Sin Avatar (Solo Iniciales)"** (`avatarUrl: ''`), renderizando las iniciales calculadas de 2 letras en un avatar tipográfico estilizado.
    - Galería horizontal con 26 presets multirraciales y temáticos de DiceBear: Robots (`bottts`, `bottts-neutral`), Pájaros y criaturas pixel (`pixel-art`, `fun-emoji`), personas afrodescendientes (`avataaars`, `open-peeps`, `lorelei`), personas asiáticas/orientales (`personas`, `lorelei`) y perfiles de desarrolladores tech (`adventurer`, `micah`).
    - Supresión de botones de filtros por categoría para garantizar una navegación horizontal directa, fluida y sin fricción visual.
    - Controles directos: Botón `Aleatorio` con ícono de dados (`Dices`) para generar variaciones automáticas y botón verde resaltado `Sin Avatar (Solo Iniciales)` para restablecer al modo tipográfico.
  - **Modal de Edición de Datos de Usuario**:
    - Permite actualizar en caliente Nombre, Área Asignada, Rol y permisos de Aprobador / Certificador QA.
    - Permite modificar el avatar asignado, sortear uno nuevo o retirarlo para volver al modo solo iniciales.
    - Bloqueo de campos vacíos mediante validación estricta y retroalimentación modal.
  - **Selección Individual y Eliminación en Lote**:
    - Checkbox independiente en cada tarjeta de usuario para selección individual o en bloque por célula (`selectAllInGroup`).
    - Barra flotante inferior de acciones masivas con contador reactivo de seleccionados, botón para desmarcar y botón de borrado masivo seguro (`deleteMultipleUsers`) respaldado por un modal de advertencia.
  - **Sistema de Alertas y Modales Estandarizados**:
    - Todas las confirmaciones de eliminación (individual o masiva) despliegan el modal unificado de advertencia previa y, tras completarse con éxito, disparan el modal de confirmación en verde neón (`AreaAlertModal.vue`).
  - **Buscador Inteligente con Colapso Automático**:
    - Filtrado en tiempo real por nombre, rol o correo. Las células sin coincidencias se ocultan automáticamente, posicionando el resultado encontrado en la parte superior inmediata de la pantalla.
  - **Drag & Drop de Células en Zonas de Separación (Gaps)**:
    - Reordenamiento visual de squads mediante zonas de inserción intermedias señalizadas por líneas brillantes en verde neón `#BBF900` (`shadow-[0_0_20px_#BBF900] scale-y-125`), evitando el solapamiento o montaje indeseado sobre tarjetas adyacentes.
  - **Auto-Scroll Vertical Suave durante el Arrastre**:
    - Detección perimetral inteligente (umbral de $140\text{px}$ en los extremos superior e inferior de la ventana) que activa un scroll vertical continuo (`requestAnimationFrame`) adaptativo a la velocidad y distancia del cursor.
  - **Drag & Drop Intra-Área Estricto**:
    - Reordenamiento de tarjetas de ingenieros bloqueado entre células distintas (`draggedUserAreaId !== targetAreaId`), garantizando que los miembros solo puedan priorizarse dentro de su propio equipo de trabajo.
  - **Controles de Mantenimiento y Purga de Datos Demo**:
    - Botón **`Generar Demo (5 por Área)`**: Genera a demanda 5 perfiles por célula técnica para pruebas visuales y de carga.
    - Botón **`Limpiar BD (Flush)`**: Vacía de forma segura los usuarios de prueba respaldado por confirmación modal, protegiendo la base de datos de producción contra registros basura.

#### [`views/ProductSprintsView.vue`](file:///src/presentation/views/ProductSprintsView.vue)
- **Función**: Vista de Nivel 2 de navegación que administra, planifica y lista los ciclos de Sprints asociados a un producto específico del portafolio (`/proyecto/:productId/sprints`).
- **Arquitectura Visual en 2 Contenedores Independientes**:
  - **Contenedor 1 (Cabecera / Identidad Técnica del Producto - Estilo Jira / DevOps)**:
    - **Identificador Técnico Jira / DevOps**: Badges en fuente monoespaciada de alta legibilidad:
      - `KEY: #00X`: Clave correlativa formal del producto con resplandor neón cian (`border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,229,255,0.25)]`).
      - `TAG DE ARQUITECTURA`: Tag oficial de arquitectura del producto extraído reactivamente desde `portfolioStore` (ej: *ARQUITECTURA CORE & SERVICIOS DISTRIBUIDOS*).
      - `● En Vivo (Firebase)`: Indicador con punto pulsante verde neón `#BBF900` que valida sincronización en tiempo real.
    - **Cero Redundancia de Métricas**: Supresión de falsos KPIs (`Velocidad Prom.` y `Cumplimiento %`) que corresponden exclusivamente al Nivel 3. En su lugar, presenta **3 Cajas de Gestión Operativa**:
      - `TOTAL SPRINTS`: Conteo dinámico de sprints registrados para el producto.
      - `SPRINT ACTIVO`: Identificador del sprint en ejecución (`#02`, `#08`) o estado `—` si no hay activo.
      - `PLANIFICADOS`: Conteo de sprints en espera de inicio.
  - **Contenedor 2 (Espacio de Trabajo de Sprints / Workspace)**:
    - **Barra Superior**: Pestañas de filtrado con indicadores de estado circulares (`Todos` en cian, `En curso (Activo)` en verde neón, `Planificados` en ámbar y `Finalizados` en rojo neón), buscador en tiempo real y botón de acción primario `Nuevo Sprint` con resplandor neón verde/cian.
    - **Protección de Eliminación con PIN de Administrador (`123456`)**: Al eliminar cualquier ciclo desde `SprintModal.vue`, la acción se intercepta mediante `RestrictedActionModal.vue`, requiriendo la clave maestra `123456` para autorizar la eliminación permanente en Cloud Firestore.
    - **Reordenamiento Nativo por Drag & Drop**:
      - Cada tarjeta de sprint es arrastrable (`draggable="true"`) mediante el tirador `GripVertical`.
      - Efecto visual de arrastre: opacidad atenuada en la tarjeta en movimiento y marco iluminado `ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)]` sobre la posición destino.
      - El nuevo orden se persiste atómicamente mediante `sprintsStore.reorderSprints` tanto en `localStorage` como en Cloud Firestore con su campo `sortIndex`.
    - **Selección Múltiple (`2+` Sprints) y Comparador Ejecutivo (`MultiSprintComparisonModal.vue`)**:
      - Cada tarjeta de Sprint incluye el selector interactivo **`Seleccionar para comparar`**.
      - Al marcar **2 o más Sprints**, se activa la barra comparativa con el botón **`Comparar Sprints (N)`** que abre [`MultiSprintComparisonModal.vue`](file:///src/presentation/components/MultiSprintComparisonModal.vue).
      - Renderiza comparativa ejecutiva lado a lado de los 7 KPIs reales y métricas globales fijadas con variaciones porcentuales ($\Delta\%$), gráficas `Barras | Área | Torta` y botón `'Analizar Sprints Seleccionados'` (**regla inquebrantable: cero listas de tareas**).
    - **Tarjetas Ejecutivas de Sprint Limpias y Despejadas**:
      - Máxima amplitud visual para el nombre del sprint, rango de fechas autodetectado, badge del modo de exportación CSV (`SOLO COLUMNAS VISIBLES` vs `TODAS LAS COLUMNAS`) y botones directos `Ir al Sprint` y `Configurar Sprint`.
    - **Paginación Homologada a la Pantalla 3**:
      - Pie de paginación numérico con indicador `Mostrando X-Y de Z sprints`, botonera `← Anterior` / `Siguiente →` y selector `Sprints por página: [5, 10, 20]`.
    - **Control Condicional de Botones de Creación (UX Exclusiva)**:
      - Si `sprints.length === 0`: Muestra únicamente el Empty State central con el botón `+ Crear Sprint`.
      - Si `sprints.length > 0`: Muestra únicamente el botón `+ Nuevo Sprint` arriba a la derecha.
- **Modal Dinámico de Sprints con Dropzone CSV Integrada ([`SprintModal.vue`](file:///src/presentation/components/SprintModal.vue))**:
  - **Dropzone CSV de ClickUp, Autodetección de Título/Fechas y Pre-Ingesta**: Extrae el nombre y rango del ciclo desde la columna `'Sprints'` (o fallback limpio por nombre de archivo), audita los 15 campos clave y abre la vista hidratada en `0ms` al confirmar.
  - Eliminación protegida mediante PIN maestro de Administrador (`123456`) a través de `RestrictedActionModal.vue`.

#### [`views/SprintMetricsView.vue`](file:///src/presentation/views/SprintMetricsView.vue)
- **Función**: Vista de Nivel 3 (`/proyecto/:productId/sprints/:sprintId`) que conecta el **Bento Grid "2 en 1"** directamente al motor limpio (`useDynamicMetricsStore` y `useSchemaCatalogStore`) sin cálculos locales duplicados.
- **Características Clave (Arquitectura VERSIÓN 1)**:
  - **Banner Superior Intacto `"Auditoría de Campos e Inconsistencias del CSV"` (`SprintIngestionAuditSection.vue`)**: Exhibe si el corte corresponde a `SOLO COLUMNAS VISIBLES` o `TODAS LAS COLUMNAS` y despliega la matriz completa de 15 campos clave + anomalías.
  - **Botón `"🔄 Actualizar CSV (Corte Semanal / Viernes)"` y Conciliación No Destructiva por `'Task ID'`**: Al cargar el CSV de un viernes posterior sobre el mismo Sprint, ejecuta `reconcileWeeklyCsvUpdate` en el Web Worker, preserva metadatos previos, recalcula los 7 KPIs y despliega el aviso ejecutivo: *`'Corte actualizado: X tareas cambiaron de estado, Y tareas nuevas agregadas (metadatos previos preservados)'`*.
  - **Navegación en 2 Pestañas de Módulo**:
    1. **Pestaña Principal — `'Panel de Rendimiento y Salud (Bento 7 KPIs)'` (`SprintBentoKpiDashboard.vue`, abre siempre en Panel Completo)**:
       - **Fila Superior (4 cajas)**:
         - `KPI 01` **Avance General**: `%` ponderado oficial (`PR Aprobado = 70%`, `Listo para QA = 90%`, `Aprobado = 100%`), mediana, desviación estándar y activas/total.
         - `KPI 02` **Listo para Entregar**: `%` y cantidad de entregables aprobados + en QA/PR.
         - `KPI 03` **Tiempos de Espera (Días)**: Protegido con candado `mrCoverageStatus === 'SIN_DATOS_CSV'` mostrando badge ámbar/gris **`'MR sin datos'`** (jamás `'MR al 100%'` en columnas vacías).
         - `KPI 04` **Frenos y Urgencias** (o **`'Horas Invertidas'`** exclusivamente en `App Web`).
       - **Cuerpo Principal sin huecos vacíos (8 cols + 4 cols al 100% de altura)**:
         - Izquierda (`8 cols`): `KPI 02` **Estado del Trabajo** (`Barras | Área | Torta` + checkboxes de los 9 estados reales de ClickUp) + `KPI 05` **¿En qué se trabaja?** (4 píldoras `Historia de Usuario`, `Épica / Hito`, `Tarea Técnica`, `Bug / Error` con `Cant. (%)`).
         - Derecha (`4 cols` estirada al 100%): `KPI 06` **Ritmo por Persona** (horas visibles únicamente en `App Web` y alerta `'Sin responsable'` al pie).
       - **Fila Inferior (6 cols + 6 cols)**:
         - Izquierda (`6 cols`): `KPI 03` **Espera y Dificultad** (barras horizontales con Glow; si `complexityDataMissing === true`, muestra **`'Complejidad no cargada en ClickUp'`** en lugar de una dona gris vacía).
         - Derecha (`6 cols`): `KPI 07` **Errores y Quién los Resuelve** (abiertos vs resueltos, responsable asignado, módulo/tarea padre e insignia **`🤝 Apoyo cruzado`** cuando `Parent ID` pertenece a otro desarrollador).
       - **Gráficas con Glow SVG y Sombreado de Filtros**: Curvas suaves con `<feGaussianBlur>`, degradado vertical (`35%` a `0%`), 4 temas libres de morados (`Cyber Neón`, `Menta Limón`, `Sunset Fuego`, `Ice Oceano`) y leyendas interactivas (`100%` serie activa / `25%` resto).
    2. **Pestaña Secundaria — `'Creación de Nuevas Métricas (Cruces ClickUp)'` (`SprintDynamicMetricsBuilderTab.vue`)**:
       - Integra **`DynamicCrossMetricBuilder.vue`** (campos separados por grupo `groupedFieldsForUi`: Fecha, Estado y Categoría, Numéricos y Tiempo ocultando horas fuera de `App Web`, Usuarios, Etiquetas/Squads y Campos Nuevos; botones `'+ Crear y Pintar en el Sprint'` y `'Fijar como Métrica Global'` con selector `Barras | Área | Torta`) y **`MetricAdvisorChatModal.vue`** (`'Asistente de Métricas: ¿Qué puedo medir?'` conectado a `askLocalMetricAdvisor` con chips rápidos).
  - **Modales Auditables Blindados (`z-[9999]`, `max-w-6xl w-[95vw]`)**:
    - El badge `ENTORNO: DEV / STAGING` jamás tapa el botón `X` de cierre y la última columna `CLICKUP` (`Abrir ↗`) nunca se corta a la derecha (`min-w-[860px]`).
    - Inicializan siempre en `selectedStatus = 'ALL'` (`Todos los estados (N)`) y `selectedType = 'ALL'` (`Todos los tipos`) usando `.toLowerCase().trim()`, con pre-filtro removible con 1 clic cuando se ingresa desde un estado o sub-métrica puntual y píldora cian `'Horas invertidas: Xh Ym'` activa solo en `App Web`.
  - **Bloque Destacado de Incongruencias ClickUp + 2 Acordeones Operativos Inferiores**:
    - Bloque ámbar/coral **`'Incongruencias / Tareas de otros tableros o fuera del ciclo'`** alimentado por `incongruentTasks` con motivo exacto y enlace `Abrir en ClickUp ↗`.
    - Conserva intactos los 2 acordeones inferiores: **`👥 Detalle y Carga de Trabajo por Desarrollador`** (`SprintDeveloperCardsSection.vue`) y **`📋 Detalle de Lista de Historias de ClickUp Asociadas`** (`SprintTraceabilityTableSection.vue`).

#### [`router/index.js`](file:///src/presentation/router/index.js)
- **Función**: Configuración central del enrutador SPA con Vue Router en modo HTML5 History y control de acceso corporativo conectado a `useAuthStore`.
- **Rutas Registradas**:
  - `/`: Portal raíz único de Autenticación y Registro Corporativo (`CorporateAuthView.vue`, `requiresAuth: false`).
  - `/auth`: Redirección limpia hacia `/`.
  - `/dashboard`: Nivel 1 — Panel de portafolio corporativo y áreas de ingeniería (`DashboardView.vue`, `requiresAuth: true`).
  - `/users`: Módulo de gestión y asignación de personal técnico (`UsersView.vue`, `requiresAuth: true`).
  - `/registered-users`: Padrón de Usuarios Registrados `@epicapp.io` protegido con PIN `123456` (`RegisteredUsersView.vue`, `requiresAuth: true`).
  - `/proyecto/:productId/sprints`: Nivel 2 — Gestión de Sprints por Producto (`ProductSprintsView.vue`, `requiresAuth: true`).
  - `/proyecto/:productId/sprints/:sprintId`: Nivel 3 — Dashboard de Métricas y KPIs del Sprint (`SprintMetricsView.vue`, `requiresAuth: true`).
- **Guard Global de Autenticación (`router.beforeEach`)**:
  - Protege todas las rutas internas (`meta.requiresAuth`) redirigiendo a `'/'` (`corporate-auth`) cuando no existe sesión corporativa verificada activa.
  - Si el colaborador ya cuenta con sesión activa e ingresa a `'/'`, lo conduce automáticamente hacia `'/dashboard'`.
  - Actualiza dinámicamente el título de la pestaña del navegador mediante `router.afterEach`.

#### [`stores/portfolioStore.js`](file:///src/presentation/stores/portfolioStore.js)
- **Función**: Store central de Pinia que gobierna el estado del portafolio corporativo.
- **Regla Estricta**: Cloud Firestore es la **única fuente de verdad** para los proyectos (`squads`).
- **Características Clave**:
  - **Hidratación Instantánea Offline-First a 0ms (SWR)**: Pre-inicialización inmediata de proyectos, KPIs y encabezado mediante `localStorage` (`epic_portfolio_projects_v1`, `epic_portfolio_kpis_v1`, `epic_portfolio_header_v1`) y respaldos canónicos (`DEFAULT_PORTFOLIO_PROJECTS`, `DEFAULT_PORTFOLIO_KPIS` con tarjetas intermedias 2 y 4 en `POR DEFINIR` con valor en `0`), eliminando tiempos de espera, pantallas bloqueantes y parpadeos visuales al entrar al dashboard.
  - **Sincronización Silenciosa en Tiempo Real (`onSnapshot`)**: Escucha reactiva en segundo plano con Cloud Firestore que actualiza la UI y refresca la caché local sin interrumpir la experiencia del usuario.
  - **5 Proyectos Base Oficiales**: Gestión canónica de `Backend Core` (`001`), `Blockchain` (`002`), `App Mobile` (`003`), `App Web` (`004`) y `SAE` (`005`), protegidos y priorizados secuencialmente.
  - **Autogeneración de ID Secuencial (`getNextSequentialProjectId`)**: Cálculo automático del próximo correlativo de 3 dígitos (`006`, `007`...) al crear proyectos nuevos, evitando huecos y duplicados.
  - **Validación Estricta y Prevención de Duplicados**: Exige nombre obligatorio y bloquea registros homónimos (`trim().toLowerCase()`) mediante alertas estilizadas.
  - **Preservación Gráfica al Inhabilitar**: Las mutaciones de estado operativo conservan el color de acento, ícono y metadatos mediante actualizaciones quirúrgicas (`merge: true`).
  - **Deduplicación Semántica en Memoria**: Algoritmo defensivo (`normalizeProjectSemanticKey`) que previene duplicación de tarjetas en la interfaz.
- **Acciones Disponibles**:
  - `fetchDashboardData()`: Carga proyectos y cabecera desde Firestore con deduplicación y filtrado de exclusiones autorizadas de admin.
  - `updateHeaderTitle(newTitle)` y `updateHeaderDescription(newDesc)`: Actualización en caliente de los textos corporativos.
  - `createProject(payload)`: Alta de nuevos squads en la colección `squads` con ID formateado a 3 dígitos, validación estricta y control anti-duplicados.
  - `updateProject(payload)`: Modificación de metadatos, íconos y acentos, garantizando unicidad de nombre y persistencia de acentos.
  - `reorderProjects(reorderedList)`: Actualización optimista inmediata en la UI y sincronización por lote en la base de datos.
  - `deleteProject(projectId, adminOverride)`: Eliminación protegida en Firestore; si es un proyecto predeterminado o protegido, exige autorización de Administrador mediante PIN (`123456`).
  - `restoreDefaultPortfolio()`: Restaura determinísticamente los 5 proyectos base oficiales en Cloud Firestore (`001` a `005`), reinsertando los faltantes, corrigiendo códigos y purgando duplicados o squads obsoletos.

#### [`stores/areasStore.js`](file:///src/presentation/stores/areasStore.js)
- **Función**: Store de Pinia 100% independiente para el módulo de **Gestión de Áreas y Células Técnicas**.
- **Características Clave**:
  - **6 Células Esenciales Obligatorias**: Inicializa por defecto `Backend Core`, `Blockchain`, `Mobile App`, `Web App`, `QA` e `Infraestructura & DevOps`, marcadas con la bandera inmutable `isDefault: true`.
  - **Sincronización Bidireccional en Tiempo Real (`onSnapshot`)**: Conexión reactiva continua con Cloud Firestore que refleja cambios instantáneos entre dispositivos móviles y navegadores de escritorio sin recargar.
  - **Persistencia Local Inmediata (Anti-F5)**: Sincroniza al instante cada mutación en `localStorage` (`epic_engineering_areas_v1` y `epic_engineering_areas_kpis_v1`), blindando la vista contra pérdidas de datos al refrescar la página.
  - **Eliminación Protegida por Clave de Administrador (`123456`)**: Bloquea el borrado accidental de las células predeterminadas; solo un administrador con la clave maestra `123456` puede eliminarlas permanentemente con bypass tanto en el estado local como en Firestore (`adminOverride: true`), persistiendo el borrado sin re-inyecciones indebidas.
  - **Regla Estricta: Bloqueo de Borrado de Áreas con Usuarios Asignados**: Si una célula posee integrantes en su propiedad `developers`, la función `deleteArea()` interrumpe la operación arrojando un error descriptivo (*"No se puede eliminar un área con usuarios asignados. Por favor desasigne los usuarios para borrar el área."*), garantizando la integridad referencial del organigrama técnico.
  - **Sincronización Dinámica de Desarrolladores**: Sincroniza en caliente el array `developers` con la colección de usuarios de `usersStore`, actualizando avatares, nombres e insignias operativas de Aprobador de Código y Certificador QA.
  - **Validación de Nombre y Bloqueo Anti-Duplicados**: Exige nombre obligatorio y previene homónimos en altas y modificaciones (*case-insensitive*).
  - **Preservación Total de Personalizaciones al Inhabilitar**: Al pausar o activar una célula mediante el toggle switch, se transfieren todos sus atributos completos (`updated`), evitando que se sobreescriba el acento a verde lima.
  - **Restauración Confiable de Células Base (`restoreDefaultAreas()`)**: Botón interactivo reubicado en la barra de creación que reinserta únicamente las células base faltantes y reactiva las existentes sin pisar colores o íconos personalizados.
  - **2 KPIs Principales**: Gestiona de forma reactiva las métricas operativas (`Total Áreas Activas` e `Ingenieros Asignados`).

#### [`stores/usersStore.js`](file:///src/presentation/stores/usersStore.js)
- **Función**: Store central de Pinia que gobierna el catálogo de personal técnico, gestión de roles y asignaciones operativas en Cloud Firestore.
- **Características Clave**:
  - **Sincronización Bidireccional en Tiempo Real**: Escucha reactiva continua (`subscribeToUsers` y `subscribeToRoles`) mediante listeners `onSnapshot` conectados a las colecciones `users` y `user_roles`.
  - **Persistencia Local Inmediata Anti-Parpadeo**: Almacenamiento seguro e instantáneo en `localStorage` (`epic_users_v1` y `epic_user_roles_v1`), permitiendo un renderizado inmediato sin tiempos de espera.
  - **Siembra Canónica Automática (Seed)**: Inserta automáticamente en Cloud Firestore los 12 usuarios oficiales base y el catálogo homologado de roles técnicos si la colección se detecta vacía.
  - **Sincronización Transversal con Áreas (`syncUsersToAreasStore`)**: Tras cada mutación (alta, edición, reordenamiento o baja), actualiza de inmediato la lista de desarrolladores asignados en las células de `areasStore`, recalculando el total de ingenieros sin recargar la página.
  - **Acciones y Métodos Disponibles**:
    - `createUser(payload)`: Alta de nuevo miembro con validación de nombre, área y rol, autogeneración defensiva de email corporativo y persistencia en Firestore mediante `{ merge: true }`.
    - `updateUser(userId, payload)`: Modificación quirúrgica de credenciales, roles, permisos y avatares con propagación atómica.
    - `deleteUser(userId)`: Eliminación individual en Firestore y desvinculación reactiva del área.
    - `deleteMultipleUsers(userIds)`: Eliminación atómica en lote ejecutada mediante lotes de escritura de Firestore (`writeBatch.delete`), optimizando la red y eliminando múltiples registros de forma instantánea.
    - `reorderUsersWithinArea(areaId, orderedUserIds)`: Reordenamiento intra-área que actualiza los índices `sortIndex` en Firestore sin afectar otras células.
  - **Propiedades Computadas**:
    - `totalUsersCount`: Total global de ingenieros registrados.
    - `approversCount`: Conteo en vivo de miembros con permiso de Aprobador de Código PR/MR.
    - `qaCertifiersCount`: Conteo en vivo de certificadores QA autorizados para Staging.
    - `activeAreasCount`: Recuento de células técnicas habilitadas.
    - `groupedUsersByArea`: Agrupación reactiva de miembros por célula activa, aplicando simultáneamente el filtro de área y la búsqueda textual con auto-colapso de secciones vacías.

#### [`components/Sidebar.vue`](file:///src/presentation/components/Sidebar.vue)
- **Función**: Componente modular de barra lateral de navegación con estética Glassmorphism de alta fidelidad visual y arquitectura responsiva universal.
- **Características Clave**:
  - **Nomenclatura Unificada**: Ítem de navegación raíz renombrado formalmente a **`Portafolios`** (`/dashboard`), manteniendo **`Usuarios`** (`/users`), el anclaje a **`Áreas`** (`/dashboard?tab=areas`) y en la sección inferior **`Usuarios Registrados`** (`/registered-users`, protegido por PIN maestro `123456`).
  - **Sesión Corporativa Activa y Cierre Seguro**: Pie inferior con insignia del correo `@epicapp.io` autenticado y botón directo de cierre de sesión (`logoutSession`).
  - **Encapsulación Responsiva Autónoma**: Clases utilitarias Tailwind y scoped CSS autoportantes (`fixed inset-y-0 left-0 z-50 h-full w-[17.5rem] md:static md:inset-auto md:z-auto md:h-auto`), garantizando que el sidebar se comporte como un drawer flotante perfecto en móvil sin empujar el flujo estático en ninguna vista.
  - **Animación y Estado Off-Canvas**: En móvil (`< 768px`), permanece cerrado por defecto (`-translate-x-full invisible pointer-events-none`) y se abre fluidamente sobre el contenido (`translate-x-0 visible pointer-events-auto`) con sombra envolvente `shadow-[14px_0_36px_rgba(0,0,0,0.85)]`.
  - **Sincronización con Backdrop `z-40`**: Al situarse en `z-50`, el sidebar y su botón de cierre `X` quedan por encima del backdrop oscuro, evitando bloqueos o congelamientos de pantalla al cerrar.
  - **Persistencia de Colapso Global (Singleton)**: Implementa un singleton reactivo a nivel de módulo con persistencia en `localStorage` (`epic_sidebar_collapsed_v1`). Al colapsar o expandir la barra en escritorio (`md:w-64` a `md:w-20`), el estado permanece intacto entre rutas sin saltos visuales ni parpadeos. En móvil, el drawer siempre despliega el logotipo oficial completo y la botonera de cierre.
  - **Cierre Automático**: Al pulsar cualquier opción de navegación o tocar el botón `X`, el drawer se cierra inmediatamente.
  - **Resplandor Neón Azul Corporativo (`#0090FF`)**: Línea divisoria vertical con gradiente translúcido y resplandor neón reflectante (`shadow-[0_0_12px_rgba(0,144,255,0.5)]`).
  - **Centrado Geométrico del Logo**: Contenedor aislado para el logotipo oficial de EPIC que garantiza su centrado perfecto tanto en modo expandido como colapsado.
  - **Herramienta "Refrescar Caché DEV" No Destructiva**: Botón administrativo en el pie del Sidebar (`systemFlush.js`) que ejecuta `flushDerivedCachesNow()`. Invalida selectivamente cachés en memoria, índices derivados, catálogos sintéticos y métricas obsoletas forzando una re-evaluación en caliente de reglas analíticas, sin eliminar jamás usuarios corporativos, proyectos del portafolio ni datasets CSV ya almacenados.

#### [`components/RegisteredUsersView.vue`](file:///src/presentation/components/RegisteredUsersView.vue)
- **Función**: Módulo administrativo protegido por PIN maestro (`123456`) para auditar y gobernar las cuentas registradas en `epic_users_registry` (`@epicapp.io`).
- **Características Clave**:
  - **Invisibilidad Garantizada del SuperAdmin**: Filtra en todo momento `admin@epicapp.io` de listados, buscadores y KPIs.
  - **Modal Ejecutivo de Acciones por Cuenta**: Al clicar un usuario permite **Reenviar enlace de restablecimiento de clave**, **Bloquear / Desbloquear** acceso corporativo y **Eliminar Definitivamente** (liberando el correo al 100% en Firebase Auth vía Cloud Function `deleteCorporateAuthUser` y en Firestore).

#### [`components/PortfolioModal.vue`](file:///src/presentation/components/PortfolioModal.vue)
- **Función**: Modal especializado de alta gama con estética Dark Glassmorphism para la creación y configuración completa de proyectos del portafolio.
- **Características Clave**:
  - **Identificador de 3 Dígitos (`ID`)**: Campo estandarizado con tipografía monoespaciada (`font-mono`) que muestra el ID secuencial actual (`001`, `002`...) o el próximo correlativo precalculado.
  - **Título y Metadatos Homologados**: Título limpio *"Configurar Proyecto"* (o *"Crear Nuevo Proyecto"*), eliminando términos redundantes como "Squad".
  - **Campo de Descripción Ampliado**: Etiqueta *"Descripción"* para registrar el alcance o misión técnica del producto.
  - **Switches de Estado con Badges Dinámicos y Protección Interceptada**:
    - *Proyecto Habilitado / Operativo*: Conmuta el estado de visibilidad; exhibe badge `● Operativo` (verde) o `● Pausado` (ámbar), interceptando la acción mediante modal de confirmación y exigiendo PIN en proyectos base.
    - *Proyecto Base (Protegido con PIN)*: Exhibe badge `Protegido` (ámbar); intercepta el cambio exigiendo PIN `123456` para desproteger o desplegando advertencia explicativa para blindar.

#### [`components/BaseProtectionConfirmModal.vue`](file:///src/presentation/components/BaseProtectionConfirmModal.vue)
- **Función**: Modal de seguridad reforzado con estética Dark Glassmorphism para el blindaje y desprotección de proyectos base del portafolio.
- **Comportamiento Operativo**:
  - **Modo Desprotección (`disable`)**: Si un usuario intenta apagar la condición de Proyecto Base, despliega un aura ámbar de advertencia (`ShieldAlert`), explicando la pérdida del blindaje contra borrado y exigiendo obligatoriamente el **PIN de Administrador (`123456`)**.
  - **Modo Blindaje (`enable`)**: Si un usuario intenta convertir un proyecto estándar a Proyecto Base, despliega un aura azul cian de seguridad (`ShieldCheck`), detallando la asignación del sello de verificación y el blindaje permanente ante eliminaciones no autorizadas.

#### [`components/ProjectStatusConfirmModal.vue`](file:///src/presentation/components/ProjectStatusConfirmModal.vue)
- **Función**: Modal de seguridad y confirmación para pausar o reactivar proyectos en el portafolio corporativo.
- **Comportamiento Operativo**:
  - **Pausa en Proyecto Base Oficial**: Exige obligatoriamente el **PIN de Administrador (`123456`)** para autorizar la suspensión de un servicio oficial del sistema.
  - **Pausa en Proyecto Estándar**: Despliega confirmación previa advirtiendo que la tarjeta pasará a estado inactivo y atenuado.
  - **Reactivación Operativa**: Despliega confirmación en verde lima para restablecer el 100% de la operatividad del proyecto.

#### [`stores/sprintsStore.js`](file:///src/presentation/stores/sprintsStore.js)
- **Función**: Store de Pinia reactivo para la gestión de Sprints asociados a los productos del portafolio.
- **Características Clave**:
  - Filtrado dinámico por `productId` con fallback automático a array vacío `[]` para cualquier proyecto nuevo o sin sprints registrados.
  - Estado reactivo `isLoading` para gobernar transiciones fluidas de carga en la interfaz.
  - Métodos disponibles: `getSprintsByProduct(productId)`, `getSprintById(productId, sprintId)`, `loadSprintsForProduct(productId, delayMs)` y `registerSprint(rawSprint)`.

#### [`components/sprints/SprintDistributionsSection.vue`](file:///src/presentation/components/sprints/SprintDistributionsSection.vue)
- **Función**: Subcomponente desacoplado de Nivel 3 que renderiza la sección de Distribuciones del Sprint mediante 3 tarjetas gráficas con donas SVG concéntricas:
  1. *Distribución de Estados*: Desglose oficial de ClickUp con métricas de Por Hacer (13, 18%), En Progreso (2, 3%), Pausado (1, 1%), PR Aprobado (1, 1%) y Listo para QA (1, 1%).
  2. *Entregables vs. Bugs QA*: Comparativa entre 23 Entregables (11 Épicas y 12 HUs) vs. 48 Bugs de QA (28 resueltos y 20 abiertos).
  3. *Distribución de Complejidad*: Análisis de Story Points en complejidad Baja (2, 3%), Media (2, 3%), Alta (3, 4%) y Sin definir (64, 90%).
- **Cálculo SVG Matemático Limpio**: Función pura `computeDonutArcs` que genera arcos vectoriales precisos con suma total `71 TOTAL` en el núcleo sin dependencias de librerías externas de gráficos.

#### [`components/sprints/SprintDeveloperCardsSection.vue`](file:///src/presentation/components/sprints/SprintDeveloperCardsSection.vue)
- **Función**: Subcomponente desacoplado de Nivel 3 que renderiza el panel ejecutivo de **Carga de Trabajo por Desarrollador** y la grilla responsive de fichas individuales de ingeniería (`grid-cols-1 sm:grid-cols-2 lg:grid-cols-4`).
- **Características Clave**:
  - **Gráfica Ejecutiva "Carga de Trabajo por Desarrollador"**:
    - **Escalera Descendente Real de Carga**: Ordena de forma estricta de mayor a menor volumen de entregables asignados (HUs + Bugs, excluyendo Épicas contenedoras). Criterio de desempate determinista: mayor `% Terminado` y finalmente orden alfabético.
    - **Porcentaje de Carga sobre el Equipo (`workloadSharePct`)**: Arriba de cada cápsula de desarrollador real se exhibe en verde esmeralda su cuota porcentual sobre el total de entregables del equipo (`Math.round((dev.totalTasks / totalTeamAssignedTasks) * 100)`), logrando una progresión visual decreciente perfecta de izquierda a derecha.
    - **Cápsula Gris Uniforme de Referencia y Relleno Verde**: Contenedor gris de altura homogénea al 100% como capacidad máxima de referencia (`maxDeveloperTasks`, calculado exclusivamente entre integrantes reales con nombre para no distorsionar las escalas). La barra verde interior refleja el volumen asignado relativo a dicho techo.
    - **Nomenclatura y Leyenda Estandarizadas**: Título *"Carga de Trabajo por Desarrollador"*, badge superior *"Distribución de Carga (%)"* y leyenda explicativa inferior *"● Verde: % de Carga sobre el Equipo · Gris: Capacidad Máxima de Referencia"*.
  - **Diseño de Alerta de Gestión Amarilla para "Sin Asignar"**:
    - **Posicionamiento Inmutable**: Se ubica obligatoriamente al final (última columna a la extrema derecha de la gráfica y última tarjeta en la grilla inferior).
    - **Aislamiento y Estilo Visual de Alerta**: Separador vertical punteado (`border-l border-dashed border-amber-500/30`), altura visual controlada (65%), cápsula translúcida ámbar con borde discontinuo (`border-amber-400/60`), badge de advertencia superior `⚠️ [Total]` en ámbar brillante y avatar con icono `AlertTriangle` sobre fondo ámbar.
    - **Tarjeta Individual de Alerta de Gestión**: Muestra el badge `⚠️ Alerta de Gestión: Tareas Huérfanas`, botón directo `Verificar Asignación en ClickUp ↗` y desglose de historias/bugs pendientes por atribuir a un responsable.
  - **Fichas Individuales de Desarrolladores**:
    - Anillos de porcentaje circular de avance real (`% Terminado`), desglose de historias, bugs y épicas, horas reportadas e insignias operativas de `★ Aprobador MR` y `★ Certificador QA`.
    - Modal interactivo detallado con teletransporte (`<Teleport to="body">`) para auditar la lista completa de entregables al hacer clic en cualquier tarjeta.

#### [`components/sprints/SprintTraceabilityTableSection.vue`](file:///src/presentation/components/sprints/SprintTraceabilityTableSection.vue)
- **Función**: Subcomponente desacoplado de Nivel 3 que presenta la grilla interactiva y responsive de trazabilidad y pruebas del Sprint de alta fidelidad según el diseño oficial de ClickUp.
- **Características Clave**:
  - **10 Columnas Oficiales Homologadas**:
    1. *ÉPICA > HISTORIA (HU) > BUG*: Con carpetas vectoriales cyan para épicas e identación con ramas vectoriales (`↳`) para historias (HUs).
    2. *DEV*: Con píldoras de asignación y flecha desplegable chevron.
    3. *APROBADOR PR*: Con selector de aprobador y flecha desplegable chevron.
    4. *COMPLEJIDAD*: Indicador de Story Points (`-`).
    5. *ESTADO ↓*: Badge de estado `RECHAZADO` en tono carmesí oscuro con texto rosa neón.
    6. *INICIO*: Fecha de arranque (`24/08/2026`, `07/09/2026`...).
    7. *FIN*: Fecha límite del ciclo (`04/09/2026`, `30/09/2026`, `12/10/2026`...).
    8. *FECHA PR*: Registro de apertura de pull requests (`dd/mm/aaaa`).
    9. *FECHA QA*: Registro de certificación QA (`22/09/2026`, `25/09/2026`, `18/09/2026`...).
    10. *CLICKUP*: Enlace directo a la tarea en ClickUp (`https://... ↗`) en texto cian reflectante.
  - **Barra de Controles**: Buscador reactivo, selectores de desarrollador y tipo, y botón de ordenación.
  - **Paginación Homologada**: *Mostrando 1-15 de 71 filas*, indicador de paginación y selector de *Filas por página (15, 30, 50, 71)*.

#### [`components/NeonTransitionSpinner.vue`](file:///src/presentation/components/NeonTransitionSpinner.vue)
- **Función**: Componente de pantalla de carga Dark Mode de gran tamaño (`w-28 h-28`) con doble anillo concéntrico limpio, giro inverso veloz y marca de agua EPIC única.
- **Características Clave**:
  - **Posicionamiento a Pantalla Completa Real**: Contenedor raíz con cobertura total viewport `fixed inset-0 z-[9999] w-screen h-screen min-h-screen bg-[#111319]`, garantizando que cubra absolutamente todos los encabezados, barras móviles o sidebars durante la transición de ruta.
  - **Cierre Preventivo de Navegación**: Cualquier drawer móvil abierto se cierra automáticamente en el momento en que se activa la transición.
  - **Doble Anillo Limpio**: Sin círculos ni puntos laterales periféricos; únicamente 2 anillos concéntricos puros de alta velocidad visual.
  - **Anillo Exterior**: Verde Neón `#BBF900` con rotación horaria rápida a 0.85 segundos (`animation: spin 0.85s linear infinite`) y resplandor neón (`shadow-[0_0_30px_rgba(187,249,0,0.4)]`).
  - **Anillo Interior**: Azul Cian `#00E5FF` con rotación antihoraria inversa a 1.1 segundos (`animation: spin-reverse 1.1s linear infinite`) y resplandor cian (`shadow-[0_0_25px_rgba(0,229,255,0.35)]`).
  - **Marca de Agua Única de EPIC**: Exactamente un (1) logotipo oficial centrado detrás del spinner con opacidad controlada.
  - **Tiempo de Exposición Optimizado**: Temporizador de transición calibrado a velocidad ultrarrápida de **400ms (0.4 segundos)**, eliminando demoras perceptibles y asegurando transiciones instantáneas.
  - **Mensajería Dinámica**: Prop reactiva `text` que adapta el mensaje de carga según la vista y el proyecto destino (*"Cargando Sprints de [Nombre]..."* o *"Cargando Dashboard de KPIs del Sprint..."*).

#### [`components/AreaModal.vue`](file:///src/presentation/components/AreaModal.vue)
- **Función**: Modal estandarizado para la creación y configuración de células técnicas de ingeniería.
- **Características**:
  - **Entradas Manuales Directas para Líder de Área**: Campos de texto libre para "Líder / Coordinador de Área" (`techLead`) y "Rol del Líder" (`techLeadRole`), permitiendo asignar cualquier líder técnico de forma ágil y desacoplada sin restricciones rígidas de selección.
  - **Previsualización Reactiva**: Ícono dinámico superior que refleja en tiempo real el ícono seleccionado y el color de acento activo.
  - **Cuadrícula de Íconos y Paleta de Acentos**: Selector de 32 íconos técnicos de Lucide y selector de 11 variantes de color neón con resplandor (*glow*).
  - **Botón de Guardado Dinámico**: El botón primario de acción sincroniza su color de fondo y sombra con el acento seleccionado en tiempo real.

#### [`constants/accentConstants.js`](file:///src/constants/accentConstants.js)
- **Función**: Módulo transversal de constantes y tokens de diseño para garantizar consistencia visual y cumplimiento estricto del principio DRY (Don't Repeat Yourself).
- **Contenido Central**:
  - `ACCENT_PALETTE`: Diccionario con 11 variantes cromáticas de alto contraste (Verde Lima `#a3e635`, Cian/Celeste `#38bdf8`, Rosa Fucsia `#f43f5e`, Violeta `#a855f7`, Ámbar `#f59e0b`, Esmeralda `#10b981`, Índigo, Naranja, Púrpura, Rojo Carmesí y Slate), configurando sus clases de fondo, texto, bordes, resplandor neón (*glow*) y estilos de toggle switches.
  - `ICON_MAP` e `ICON_OPTIONS`: Mapeo exhaustivo de 32 componentes vectoriales de Lucide Vue Next clasificados semánticamente para ingeniería de software y operaciones (Server, Monitor, Smartphone, FlaskConical, Blocks, Database, Cpu, Code2, Rocket, Users, Activity, Zap, Bug, Terminal, GitBranch, Cloud, Boxes, Layers, etc.).
  - Funciones utilitarias `resolveAccentConfig()` y `resolveIconComponent()` con resolución defensiva a valores por defecto.

#### [`components/AreaAlertModal.vue`](file:///src/presentation/components/AreaAlertModal.vue)
- **Función**: Componente modal unificado de alta gama con estética Dark Glassmorphism para alertas, advertencias y confirmaciones del sistema.
- **Tipos de Notificación**:
  - `warning` (Ámbar `#F59E0B`): Para campos obligatorios faltantes (ej. "Nombre Obligatorio").
  - `error` (Rosa `#F43F5E`): Para bloqueos por elementos duplicados o errores de servidor.
  - `success` (Verde Corporativo `#BBF900` / `#10B981`): Confirmación visual estilizada en verde esmeralda y lima con resplandor neón para altas, modificaciones, eliminaciones autorizadas y restauraciones base exitosas.

#### [`components/RestrictedActionModal.vue`](file:///src/presentation/components/RestrictedActionModal.vue)
- **Función**: Modal de seguridad reforzado con estética Dark Glassmorphism para la autorización de acciones críticas mediante clave maestra de administrador.
- **Validación de Clave Maestra (`123456`)**:
  - Exige la clave maestra de administrador: **`123456`**.
  - Campo de contraseña con conmutador de visibilidad (`Eye`/`EyeOff`), autofoco y mensajes de error contextuales ante intentos inválidos.
  - Soporte multi-entidad polimórfico (`targetType`):
    - `area`: Protege las 6 células predeterminadas de ingeniería ante borrado accidental.
    - `project`: Protege los proyectos base oficiales del portafolio (`001` a `005`).
    - `sprint`: Protege **todos los sprints del sistema**, exigiendo PIN `123456` y desplegando advertencia previa de desvinculación de métricas de Cloud Firestore, con botón de confirmación `[ 🔒 Eliminar ]`.
  - Emite `@confirm-admin-delete` únicamente tras verificar satisfactoriamente la clave `123456`.

#### [`stores/metricsStore.js`](file:///src/presentation/stores/metricsStore.js)
- **Función**: Store de Pinia para la gestión reactiva de métricas cuantitativas, cálculos agregados (promedios, sumatorias) y filtros por categoría.

---

### 4.2. Capa de Infraestructura (`src/infrastructure/`)

#### Estructura y Esquema de Colecciones en Cloud Firestore

El modelo de persistencia en Google Cloud Firestore opera bajo una separación limpia de responsabilidades en colecciones independientes dentro de la base de datos `metricas-3ce6d`, garantizando atomicidad y cero sobrescrituras destructivas:

```text
🔥 Cloud Firestore (Database: metricas-3ce6d)
 ├── 📁 squads/                                  # Proyectos del Portafolio Corporativo
 │    └── [Document ID: autogenerado o canónico]
 │         ├── id: string                        # ID del documento (e.g. "squad-backend-core")
 │         ├── name: string                      # Nombre del proyecto (e.g. "Backend Core")
 │         ├── code: string                      # Código operativo (e.g. "SQUAD-697")
 │         ├── category: string                  # Dominio técnico ("backend" | "web" | "mobile" | ...)
 │         ├── accent: string                    # Clave de color ("lime" | "blue" | "rose" | ...)
 │         ├── icon: string                      # Nombre del ícono vectorial de Lucide
 │         ├── tag: string                       # Etiqueta descriptiva o subtítulo
 │         ├── description: string               # Resumen funcional del squad
 │         ├── active: boolean                   # Estado operativo (Habilitado / Pausado)
 │         ├── sortIndex: number                 # Posición en el ordenamiento visual
 │         ├── isDefault: boolean                # Bandera de proyecto base protegido
 │         ├── createdAt: timestamp | string     # Fecha de alta en el sistema
 │         └── updatedAt: string                 # Timestamp ISO 8601 de última modificación
 │
 ├── 📁 areas/                                   # Células Técnicas de Ingeniería
 │    └── [Document ID: determinístico por slug o generado]
 │         ├── id: string                        # ID del documento (e.g. "area-backend-core")
 │         ├── name: string                      # Nombre de la célula (e.g. "Backend Core")
 │         ├── category: string                  # Dominio ("backend" | "web" | "mobile" | "qa" | ...)
 │         ├── code: string                      # Código interno de célula (e.g. "AREA-3841")
 │         ├── tag: string                       # Subtítulo semántico (e.g. "BACKEND CORE")
 │         ├── description: string               # Descripción de alcance técnico
 │         ├── techLead: string                  # Nombre del Líder de Área (asignación manual)
 │         ├── techLeadRole: string              # Cargo o especialidad del líder (asignación manual)
 │         ├── developers: array<object>         # Lista de desarrolladores asignados:
 │         │    └── [item]
 │         │         ├── id: string              # ID referencial del usuario
 │         │         ├── name: string            # Nombre y apellido
 │         │         ├── role: string            # Especialidad técnica
 │         │         ├── initials: string        # Iniciales calculadas de 2 caracteres
 │         │         ├── avatarUrl: string       # URL de avatar ilustrado o vacío
 │         │         ├── isApprover: boolean     # Privilegio de Aprobador de PR
 │         │         └── isQaCertifier: boolean  # Privilegio de Certificador de QA
 │         ├── icon: string                      # Identificador de ícono Lucide
 │         ├── accent: string                    # Clave cromática de acento
 │         ├── active: boolean                   # Flag de área activa para KPIs
 │         ├── sortIndex: number                 # Posición ordinal en el tablero
 │         ├── isDefault: boolean                # Bandera de protección de borrado
 │         ├── createdAt: timestamp | string     # Registro de creación
 │         └── updatedAt: string                 # Timestamp ISO 8601 de actualización
 │
 ├── 📁 users/                                   # Catálogo Central de Personal Técnico
 │    └── [Document ID: canónico o generado]
 │         ├── id: string                        # Identificador del miembro (e.g. "user-lucas-aranda")
 │         ├── name: string                      # Nombre y apellido completo
 │         ├── email: string                     # Correo corporativo homologado (@internal.io, etc.)
 │         ├── areaId: string                    # Clave foránea hacia documento en `areas/`
 │         ├── areaName: string                  # Denominación textual de la célula asociada
 │         ├── role: string                      # Especialidad técnica (e.g. "Principal Architect")
 │         ├── isApprover: boolean               # Permiso de aprobación de Pull/Merge Requests
 │         ├── isQaCertifier: boolean            # Permiso de validación en entornos Staging
 │         ├── avatarStyle: string               # Estilo temático de DiceBear ("avataaars", etc.)
 │         ├── avatarUrl: string                 # Enlace al SVG de DiceBear o "" para solo iniciales
 │         ├── initials: string                  # Iniciales computadas de 2 letras (e.g. "LA")
 │         ├── sortIndex: number                 # Orden relativo dentro de su célula operativa
 │         └── updatedAt: string                 # Timestamp ISO 8601 de sincronización
 │
 ├── 📁 user_roles/                              # Especialidades y Cargos Técnicos Homologados
 │    └── [Document ID: canónico o generado]
 │         ├── id: string                        # ID de la especialidad (e.g. "role-principal-architect")
 │         ├── name: string                      # Denominación formal del cargo
 │         ├── areaId: string                    # Célula vinculada opcionalmente
 │         └── updatedAt: string                 # Timestamp ISO 8601 de actualización
 │
 ├── 📁 portfolio_settings/                      # Parametrizaciones Globales del Sistema
 │    ├── 📄 header                              # Configuración de cabecera del Dashboard
 │    │    ├── title: string                     # Título corporativo editable ("Portafolio")
 │    │    ├── description: string               # Resumen operativo editable
 │    │    └── updatedAt: string                 # Marca temporal de modificación
 │    │
 │    └── 📄 areas_kpis                          # Configuración de métricas superiores de áreas
 │         └── items: array<object>              # Arreglo de tarjetas KPI configurables
 │              └── [item]
 │                   ├── id: string              # Clave del indicador ("active_areas" | "total_devs")
 │                   ├── title: string           # Título visual de la tarjeta
 │                   ├── subtitle: string        # Explicación del indicador
 │                   ├── icon: string            # Ícono vectorial Lucide
 │                   └── accent: string          # Color de resplandor
 │
 ├── 📁 portfolio_kpis/                          # Indicadores Cuantitativos del Portafolio
 │    └── [Document ID: e.g. "kpi-squads-total"]
 │         ├── id: string                        # Clave de la métrica
 │         ├── label: string                     # Etiqueta descriptiva
 │         ├── value: string | number            # Valor cuantitativo formateado
 │         ├── subtitle: string                  # Glosa explicativa
 │         ├── icon: string                      # Ícono temático
 │         ├── iconTone: string                  # Tono visual del contenedor
 │         ├── valueTone: string                 # Tono tipográfico del guarismo
 │         └── sortIndex: number                 # Orden en la rejilla de KPIs
 │
 ├── 📁 epic_users_registry/                     # Padrón de Cuentas Corporativas @epicapp.io
 │    └── [Document ID: Firebase Auth UID]
 │         ├── uid: string                       # Identificador de Firebase Authentication
 │         ├── email: string                     # Correo exclusivo @epicapp.io (sin SuperAdmin)
 │         ├── role: string                      # Rol operativo ("USER")
 │         ├── status: string                    # Estado de acceso ("ACTIVE" | "BLOCKED")
 │         ├── emailVerified: boolean            # Confirmación del enlace de correo
 │         ├── createdAt: timestamp | string     # Fecha de alta corporativa
 │         └── lastLogin: timestamp | string     # Último acceso verificado
 │
 └── 📁 metrics/                                 # Registros Analíticos Importados (ClickUp)
      └── [Document ID: autogenerado]
           ├── id: string                        # Identificador del registro
           ├── name: string                      # Nombre de la tarea o métrica
           ├── value: number                     # Magnitud cuantitativa
           ├── category: string                  # Clasificación ágil
           ├── source: string                    # Origen ("ClickUp" | "Manual")
           └── recordedAt: string                # Timestamp ISO 8601 de ingesta
```

- **`squads`**: Fuente de verdad absoluta para el Portafolio Corporativo. Cada documento representa un squad de desarrollo con su metadato visual, estado operativo, índice de ordenamiento (`sortIndex`) y bandera `isDefault` para elementos protegidos.
- **`areas`**: Colección dedicada al módulo de Células Técnicas y Gestión de Áreas. Maneja identificadores canónicos determinísticos (`area-backend-core`, `area-blockchain`, `area-mobile-app`, `area-app-web`, `area-qa`, `area-infra-devops`) y documentos generados por el usuario, integrando listeners reactivos en tiempo real (`onSnapshot`).
- **`users`**: Catálogo central de personal de ingeniería. Almacena identidades técnicas, asignaciones a áreas, roles, permisos y avatares, sincronizado bidireccionalmente en tiempo real.
- **`user_roles`**: Catálogo de especialidades técnicas homologadas con soporte para adición manual ágil y filtrado opcional por célula.
- **`portfolio_settings`**: Almacena configuraciones globales del panel corporativo, como los títulos y descripciones editables de la cabecera (`document: header`) y la parametrización de KPIs de áreas (`document: areas_kpis`).
- **`portfolio_kpis`**: Tarjetas métricas superiores con recuentos globales de proyectos y salud operativa.
- **`epic_users_registry`**: Padrón auditable de cuentas autenticadas bajo `@epicapp.io` (ocultando siempre a `admin@epicapp.io`), gobernado desde `RegisteredUsersView.vue` mediante PIN `123456`.
- **`metrics`**: Registros de métricas cuantitativas importadas de ClickUp mediante el adaptador CSV.

#### [`csv/csvAdapter.js`](file:///src/infrastructure/csv/csvAdapter.js), [`csv/CsvIngestionAdapter.js`](file:///src/infrastructure/csv/CsvIngestionAdapter.js) y [`csv/DynamicSchemaProfiler.js`](file:///src/infrastructure/csv/DynamicSchemaProfiler.js)
- **Función**: Adaptadores desacoplados para la manipulación, poda de `Due Date` (#11), conciliación semanal ("Viernes a Viernes"), perfilado dinámico $O(N \times M)$ y re-hidratación en caliente de exportaciones CSV de ClickUp.
- **Características**:
  - `CsvIngestionAdapter.js`: Parseo tipado con `Papa.parse`, normalización de `tags`/`Assignee`/`Sprints`, enlaces directos a ClickUp corporativo (`90131576816`), conciliación `reconcileAndMergeWeeklyCsvRows` y función de re-hidratación `reprocessStoredSprintRows(rows)` que despoja banderas sintéticas obsoletas y re-evalúa la clasificación de bugs y jerarquías en memoria al montar cualquier sprint existente.
  - `DynamicSchemaProfiler.js`: Construcción de `schemaCatalog` y `groupedFieldsForUi` (`DATE`, `STATUS_AND_CATEGORY`, `NUMERIC`, `USER`, `TAGS`, `NEW_CUSTOM`).
  - `csvAdapter.js`: Métodos `parse(csvText)` y `serialize(rows, columns)` de compatibilidad.

#### [`storage/cacheVersion.js`](file:///src/infrastructure/storage/cacheVersion.js)
- **Función**: Mecanismo de gobernanza y control de versiones de caché en cliente (`CACHE_VERSION = '2026-11-14.2'`).
- **Características**:
  - `initCacheVersionControl()`: Compara la versión almacenada en el navegador contra la versión de la compilación activa. Si detecta obsolescencia, ejecuta una purga selectiva de cachés analíticas derivadas sin tocar credenciales ni datos persistentes de squads o sprints.
  - `flushDerivedCachesNow()`: Rutina no destructiva invocada desde el botón "Refrescar Caché DEV" del Sidebar, que limpia claves en `localStorage`/`sessionStorage` correspondientes a esquemas, órdenes temporales y catálogos sintéticos, forzando la re-computación inmediata en memoria.

#### [`firebase/config.js`](file:///src/infrastructure/firebase/config.js) y [`auth/FirebaseAuthAdapter.js`](file:///src/infrastructure/auth/FirebaseAuthAdapter.js)
- **Función**: Inicialización del cliente oficial de Firebase consumiendo de forma segura las variables de entorno de Vite (`import.meta.env.VITE_FIREBASE_*`) y adaptador de autenticación corporativa exclusiva `@epicapp.io`.
- **Instancias Exportadas**:
  - `db`: Instancia activa de Cloud Firestore.
  - `auth`: Instancia segura de Firebase Authentication (con idioma `'es'` y soporte de verificación resiliente).
  - `functions`: Instancia de Cloud Functions (`us-central1`) para invocar `deleteCorporateAuthUser`.
  - `firebaseApp`: Instancia principal de la aplicación.
  - `isFirebaseConfigured`: Booleano reactivo que verifica la presencia válida y no vacía de las credenciales de Firebase.
- **Blindaje y Resiliencia Anti-Pantalla Blanca**:
  - Incorpora una configuración de respaldo (*safe fallback*) que previene excepciones fatales en el SDK de Firebase (`FirebaseError: Invalid API Key` o `app/no-options`) cuando el proyecto se clona o actualiza en una máquina sin archivo `.env` configurado.
  - Inicialización protegida de Auth dentro de un bloque `try/catch` defensivo con advertencias descriptivas por consola en lugar de colapsar la aplicación.

#### [`firebase/FirestorePortfolioRepository.js`](file:///src/infrastructure/firebase/FirestorePortfolioRepository.js)
- **Función**: Repositorio de datos que encapsula todas las llamadas a la API de Firestore bajo una política estricta de actualización no destructiva:
  - **Actualizaciones Quirúrgicas y Seguras (`merge: true`)**: Todas las escrituras (`setDoc`, `updateArea`, `updateDashboardProject`, `createUser`, `updateUser`, `createRole`, `updateRole`, `saveDashboardHeader`) aplican `{ merge: true }` o `updateDoc`, garantizando que campos preexistentes no sean borrados o sobrescritos de forma involuntaria.
  - **Operaciones Atómicas por Lote (`writeBatch`)**: Emplea transacciones por lote (`writeBatch`) para reordenamientos (`updateUsersSortOrder`, `reorderAreas`, `reorderProjects`), eliminaciones masivas (`deleteMultipleUsers`) y siembras iniciales (`batchSeedUsers`, `batchSeedRoles`), garantizando consistencia ACID sin inconsistencias transitorias.
  - **Restauración Inteligente sin Duplicados**: `restoreDefaultAreas()` y `restoreDefaultPortfolio()` inspeccionan la base de datos para reinsertar exclusivamente los elementos faltantes, reactivando los existentes sin destruir personalizaciones previas y eliminando duplicados con IDs alternativos mediante lotes atómicos.
  - **Suscripciones Reactivas en Vivo**: Métodos `subscribeToAreas()`, `subscribeToSquads()`, `subscribeToUsers()` y `subscribeToRoles()` que aprovechan `onSnapshot` para sincronización bidireccional instantánea multiplataforma.
  - **Mapeo Defensivo y Blindaje**: Valida la integridad de datos, sanea líderes residuales cableados y descarta documentos incompletos/vacíos (`return null`) para evitar excepciones en tiempo de ejecución.

---

### 4.3. Capa de Dominio (`src/domain/`)

#### [`auth/corporateAuthPolicy.js`](file:///src/domain/auth/corporateAuthPolicy.js), [`schema/clickupSchemaConstants.js`](file:///src/domain/schema/clickupSchemaConstants.js), [`schema/clickupStatusVocabulary.js`](file:///src/domain/schema/clickupStatusVocabulary.js), [`schema/dateResolutionPolicy.js`](file:///src/domain/schema/dateResolutionPolicy.js), [`schema/developerOrdering.js`](file:///src/domain/schema/developerOrdering.js) y [`recipes/CustomMetricRecipe.js`](file:///src/domain/recipes/CustomMetricRecipe.js)
- **Función**: Reglas puras e inmutables de negocio sin dependencias externas:
  - `corporateAuthPolicy.js`: Dominio exclusivo `@epicapp.io`, SuperAdmin invisible (`admin@epicapp.io`) y mensajes oficiales (`AUTH_MESSAGES`).
  - `clickupSchemaConstants.js`: Catálogo de 42 columnas de ClickUp (10 activas + 32 complementarias), bloqueo taxativo de `Due Date` (#11) y pesos de complejidad (`Alta = 3`, `Media = 2`, `Baja = 1`).
  - `clickupStatusVocabulary.js`: Fuente única de verdad para los 9 estados reales de ClickUp (`por hacer`, `en progreso`, `pausado`, `en revision`, `pr aprobado` como transición técnica previa a QA pendiente de movimiento manual, `listo para qa`, `en qa`, `rechazado` y `aprobado` como único entregado final a producción) y separación estricta de `Milestone` (`EPIC`), `Historia de usua` (`USER_STORY`), `Error` (`BUG`) y `Task` (`TASK`).
  - `dateResolutionPolicy.js`: Parser determinista de fechas verbales ClickUp con día de semana, sufijos ordinales (`1st`, `2nd`, `3rd`, `22nd`), `am/pm` y offset (`-04:00`), pivote oficial de fin técnico en `Fecha de Fin (DES)` $\rightarrow$ `Date Done` (sin fallback a `Date Updated`), ancla reproducible de exportación (`resolveDatasetExportAnchorDate`) y retorno estricto de `null` (nunca `0`) ante fechas faltantes o cronología negativa.
  - `developerOrdering.js`: Lógica matemática pura para la jerarquía operativa del equipo técnico:
    - `sortDevelopersByWorkload(developers)`: Ordenamiento descendente estricto por volumen de entregables (`totalTasks = HUs + Bugs`), desempatando por mayor `% Terminado` y finalmente por nombre alfabético. Garantiza que `"Sin asignar"` ocupe invariablemente la última posición al final de la colección.
    - `computeTotalTeamAssignedTasks(developers)`: Suma determinista de entregables asignados únicamente a desarrolladores reales con nombre.
    - `computeWorkloadSharePct(developer, totalTeamAssignedTasks)`: Cálculo de la cuota porcentual del desarrollador sobre el esfuerzo total del equipo.
    - `computeWorkloadBarFillPct(developer, maxDeveloperTasks)`: Altura de la barra interior verde sobre el techo máximo de referencia de los integrantes reales.
    - `resolveBarHeightPct(developer, isUnassigned)`: Retorna `100%` para integrantes reales y altura fija controlada de `65%` para entregables sin asignar.
  - `CustomMetricRecipe.js`: Entidad y validador inmutable de recetas del Constructor Dinámico y métricas fijadas globalmente (`isPinnedGlobal`).

#### [`entities/Metric.js`](file:///src/domain/entities/Metric.js)
- **Función**: Entidad inmutable (`Object.freeze`) que modela registros individuales de métricas de rendimiento.
- **Validaciones**: Garantiza la obligatoriedad del nombre y el formato numérico del valor.
- **Funciones de Agregación**: Incluye `summarizeMetrics()` para calcular recuentos, promedios y categorías únicas.

#### [`entities/Portfolio.js`](file:///src/domain/entities/Portfolio.js)
- **Función**: Entidad de dominio que representa los Squads del portafolio y las Células de ingeniería.
- **Entidades y Utilidades**:
  - `createPortfolioProject(raw)`: Validación e instanciación de proyectos.
  - `createEngineeringArea(raw)`: Validación pura de células técnicas con control de nombres obligatorios.
  - `resolveAreaCategory(area)`: Algoritmo semántico que previene colisiones (ej. clasificación correcta de `Blockchain`/`Web3` vs `App Web`, `QA` y `DevOps`).
  - `AREA_CATEGORIES`: Catálogo oficial de categorías técnicas.
  - `sortEngineeringAreas(list)` y `sortPortfolioProjects(list)`: Algoritmos de ordenamiento estable por `sortIndex`.

#### [`entities/Sprint.js`](file:///src/domain/entities/Sprint.js)
- **Función**: Entidad de dominio pura inmutable (`Object.freeze`) que modela los ciclos de Sprint de un producto bajo Clean Architecture.
- **Constantes y Validadores**:
  - `SPRINT_STATUS`: Estados de ciclo homologados (`ACTIVE`, `CLOSED`, `PLANNED`).
  - `isValidSprintStatus(status)`: Validación de pertenencia al ciclo de vida del sprint.
  - `sanitizeProgress(value)`: Normalización numérica que acota el avance porcentual entre 0% y 100%.
  - `createSprint(raw)`: Factoría de dominio con validación obligatoria de nombre descriptivo y `productId`.

#### [`entities/User.js`](file:///src/domain/entities/User.js)
- **Función**: Entidad de dominio pura que modela al personal técnico (Ingenieros, QA, DevOps) vinculado a células operativas EPIC.
- **Utilidades y Constantes Exportadas**:
  - `ALLOWED_CORPORATE_DOMAINS`: Dominios oficiales permitidos (`@internal.io`, `@epicwallet.internal`, `@epicapp.io`, `@epiccapp.io`, `@epic.io`).
  - `isValidCorporateEmail(email)`: Validador booleano de pertenencia a dominios corporativos homologados.
  - `computeUserInitials(fullName)`: Algoritmo que extrae las 2 iniciales (primer nombre y último apellido en mayúsculas) con fallback seguro (`"EP"`).
  - `generateDiceBearAvatar(seed, style)`: Generador de URLs de avatar ilustrado de DiceBear con paletas corporativas integradas.
  - `AVATAR_PRESETS`: Catálogo con 26 avatares preconfigurados clasificados en 5 familias:
    1. *Robots & Mechas* (`bottts`, `bottts-neutral`): CyberBot v1, MechaPulse, RoboTech, Android Zero, Iron Core.
    2. *Pájaros & Criaturas Pixel / Emoji* (`pixel-art`, `fun-emoji`, `bottts`): Phoenix Bird, Falcon Sky, Eagle Eye, Birdy Bot, Raven Pixel.
    3. *Gente Negra / Afrodescendiente* (`avataaars`, `open-peeps`, `lorelei`): Malik, Aaliyah, Kofi, Zuri, Jamal.
    4. *Gente Asiática / China / Oriental* (`avataaars`, `lorelei`, `personas`): Mei Ling, Chen Wei, Kenji, Xiaolong, Sakura.
    5. *Tech Engineers & Devs* (`avataaars`, `lorelei`, `adventurer`, `micah`): Felix Dev, Lucas Arch, Valeria Core, Daniela UI, Joaquin Mobile, Carla QA.
  - `DEFAULT_USERS`: Catálogo canónico de los 12 miembros oficiales iniciales con distribución por célula (Backend Core: 6 miembros, Web App: 2 miembros, Mobile App: 1 miembro, QA: 1 miembro, DevOps: 1 miembro, Blockchain: 1 miembro).
  - `DEFAULT_ROLES`: Catálogo base de roles y especialidades técnicas vinculados por área.
  - `createUserEntity(raw)`: Fábrica inmutable y normalizador que garantiza campos obligatorios, iniciales calculadas, sanitización de correo e instanciación de identificadores seguros.

---

## 5. Operaciones y Despliegue (DevOps)

### 5.1. Variables de Entorno (`.env`)

Crea un archivo `.env` en la raíz del proyecto con las credenciales de tu proyecto de Firebase:

```env
VITE_FIREBASE_API_KEY="AIzaSyBe8jaE1bo_S8Bsigv9MI2A-huBWVuklkM"
VITE_FIREBASE_AUTH_DOMAIN="metricas-3ce6d.firebaseapp.com"
VITE_FIREBASE_PROJECT_ID="metricas-3ce6d"
VITE_FIREBASE_STORAGE_BUCKET="metricas-3ce6d.firebasestorage.app"
VITE_FIREBASE_MESSAGING_SENDER_ID="858989692475"
VITE_FIREBASE_APP_ID="1:858989692475:web:930a96daade63ff0d7fe1e"
VITE_FIREBASE_MEASUREMENT_ID="G-LL65W2HWLR"
```

### 5.2. Instalación de Dependencias

```bash
npm install
```

### 5.3. Servidor de Desarrollo Local

Inicia el entorno de desarrollo con recarga en caliente (HMR):

```bash
npm run dev
```

Por defecto, la aplicación estará disponible en `http://localhost:5173/` (o el puerto sucesivo asignado por Vite).

### 5.4. Compilación para Producción

Genera los archivos estáticos optimizados y minificados en el directorio `dist/`:

```bash
npm run build
```

Para previsualizar localmente el paquete de producción antes de desplegar:

```bash
npm run preview
```

### 5.5. Despliegue en Firebase Hosting y Cloud Functions

La configuración de funciones serverless y enrutamiento SPA se encuentra declarada en [firebase.json](file:///firebase.json):

```json
{
  "functions": {
    "source": "functions"
  },
  "hosting": {
    "public": "dist",
    "ignore": [
      "firebase.json",
      "**/.*",
      "**/node_modules/**"
    ],
    "rewrites": [
      {
        "source": "**",
        "destination": "/index.html"
      }
    ]
  }
}
```

Para publicar la versión de producción en Firebase:

```bash
# 1. Compilar el proyecto
npm run build

# 2. Desplegar el frontend en Firebase Hosting
firebase deploy --only hosting

# 3. (Opcional) Desplegar la Cloud Function administrativa deleteCorporateAuthUser
firebase deploy --only functions
```

---

## 6. Estándares de Código y Arquitectura

1. **Desacoplamiento Estricto**: Ningún componente de la vista (`presentation`) realiza llamadas directas a las funciones del SDK de Firestore; todas las peticiones se canalizan mediante Stores de Pinia que consumen Casos de Uso de la capa `application`.
2. **Inmutabilidad y Validación de Dominio**: Las entidades del dominio no dependen de librerías externas y se validan al momento de su instanciación.
3. **Resiliencia Responsiva**: El diseño visual evita anchos forzados o desbordamientos horizontales (`box-sizing: border-box`, `max-width: 100%`, `overflow-x: hidden`), asegurando una visualización nítida y uniforme en cualquier pantalla móvil o de escritorio.

---

## 7. Bitácora de Optimizaciones & Changelog Técnico (Módulo de Áreas & Portafolio)

### 7.1. Células Predeterminadas y Desacoplamiento Total
- **6 Células y Proyectos Oficiales Garantizados**: Integración canónica de `Backend Core`, `Blockchain`, `Mobile App` / `App Mobile`, `Web App` / `App Web`, `QA` / `QA & Testing Automatizado` e `Infraestructura & DevOps`, protegidas con `isDefault: true`.
- **Desacoplamiento Portafolio vs Áreas**: Separación arquitectónica completa entre las colecciones `squads` (Portafolio de proyectos) y `areas` (Células de ingeniería). Las acciones de creación, modificación o eliminación en un módulo no interfieren con el estado del otro.

### 7.2. Sincronización Bidireccional en Tiempo Real (Mobile <-> Web)
- **Listeners Reactivos (`onSnapshot`)**: Sustitución de lecturas estáticas por suscripciones directas de Firestore. Todo cambio efectuado en un teléfono móvil se refleja al instante en la vista de escritorio y viceversa sin recargar (`F5`).
- **Persistencia Híbrida Blindada**: Cada mutación se respalda en `localStorage` (`epic_engineering_areas_v1`), manteniendo el estado de la UI intacto frente a desconexiones o recargas manuales.
- **Blindaje ante Documentos Huérfanos**: Implementación de mapeo defensivo en [`FirestorePortfolioRepository.js`](file:///src/infrastructure/firebase/FirestorePortfolioRepository.js) (`mapAreaDocToItem`) que descarta registros corruptos o incompletos (`return null`) y utiliza `setDoc` con identificadores determinísticos basados en slug, eliminando excepciones por campos obligatorios faltantes.

### 7.3. Reactividad y Experiencia de Usuario (UI/UX)
- **Filtros Rápidos Dinámicos**: Los pills de filtrado rápido superior (`Todas`, `Backend Core`, etc.) se calculan reactivamente a partir del listado de áreas. Al crear una nueva célula, el filtro aparece de inmediato; al eliminarla, se remueve y restablece la selección a `Todas`.
- **Sincronización Dinámica de Acento en Toggles**: Los switches de activación (`Área Habilitada / Operativa`) adoptan dinámicamente el color de acento asignado a la tarjeta (esmeralda, lima, cian, rosa, ámbar, violeta) tanto en la tarjeta de célula como en el modal de configuración.
- **Nomenclatura Homogénea ("Líder de Área")**: Actualización de la nomenclatura técnica en cabeceras y modales a "Líder de Área" (removiendo referencias a "Squad").
- **Semántica Especializada en QA**: En la célula de QA & Testing, el indicador y mensaje vacío se adaptan semánticamente a `QA ASIGNADOS (N)` y `"Sin QA asignados en esta área."` (a diferencia del resto de áreas que muestran `DESARROLLADORES EN ÁREA (N)`).
- **Consolidación de Métricas (KPIs)**: Se redujeron las tarjetas superiores a los 2 indicadores críticos reales:
  - `Total Áreas Activas` (conteo de áreas operativas).
  - `Ingenieros Asignados` (suma consolidada de desarrolladores asignados).
  - Eliminación de KPIs redundantes (`Promedio por Célula` y `Áreas con Tech Lead`).
- **Preparación Modular para Módulo de Usuarios**: Retiro de botones inline redundantes (`+ Agregar dev` y `Agregar Squad`), dejando la capacidad y asignación de líderes y miembros lista para ser gestionada de forma centralizada desde el módulo de Usuarios.

### 7.4. Validación Estricta de Campos y Prevención de Duplicados
- **Nombres Obligatorios**: Bloqueo proactivo ante cadenas vacías o espacios en blanco al dar de alta o actualizar células o proyectos.
- **Prevención de Duplicados (*Case-Insensitive*)**: Algoritmo de comparación semántica (`trim().toLowerCase()`) que impide el registro de homónimos en ambos módulos.
- **Eliminación de Tooltips HTML5 Planos**: Adición del atributo `novalidate` en los formularios modales, derivando toda retroalimentación visual hacia modales estilizados en Dark Glassmorphism.

### 7.5. Seguridad y Permisos de Administrador (PIN Maestro `123456`)
- **Acción Restringida por Clave Maestra**: Las 6 células base y proyectos predeterminados están blindados contra borrado accidental. Si un usuario intenta eliminarlos, se despliega [`RestrictedActionModal.vue`](file:///src/presentation/components/RestrictedActionModal.vue) solicitando el PIN maestro (`123456`).
- **Bypass Autorizado y Persistencia Segura**: Una vez autenticado el administrador, la operación se ejecuta en Firestore (`adminOverride: true`) y en el almacenamiento local, evitando que el elemento reaparezca automáticamente al recargar la página (`F5`).
- **Modales de Confirmación de Éxito en Verde Corporativo**: Todas las acciones exitosas de creación, edición, eliminación autorizada y restauración despliegan [`AreaAlertModal.vue`](file:///src/presentation/components/AreaAlertModal.vue) estilizado en verde lima y esmeralda (`#BBF900` / `#10B981`) con resplandor neón.

### 7.6. Sistema de Restauración Canónica y Manejo Defensivo
- **Restauración sin Duplicados (Solo Faltantes)**: Los botones interactivos *"Restaurar Áreas Base"* y *"Restaurar Portafolio Base"* consultan Firestore para reinsertar exclusivamente los documentos faltantes, reactivando los existentes (`active: true, isDefault: true`) sin destruir colores o íconos personalizados por el usuario.
- **Purga Atómica de Duplicados Huérfanos**: Elimina de forma atómica (`batch.delete`) cualquier documento redundante con identificadores alternativos.
- **Reubicación Ergonómica en Cabecera**: El botón de restauración de áreas se integró armónicamente en la barra de creación horizontal, al lado del botón verde `+ CREAR Y HABILITAR ÁREA`, optimizando los anchos del input y garantizando adaptabilidad móvil completa.

### 7.7. Preservación Gráfica al Inhabilitar / Pausar
- **Actualizaciones Quirúrgicas (`merge: true`)**: Al pausar o reactivar un área o proyecto mediante su switch, el sistema transfiere la entidad completa y ejecuta una actualización quirúrgica en Firestore, evitando que las propiedades omitidas restablezcan el color de acento o ícono al valor por defecto verde lima.

### 7.8. Módulo Integral de Gestión de Personal y Asignación de Roles (`UsersView.vue` & `usersStore.js`)
- **Formulario de Alta Rápida Optimizado**:
  - **Eliminación de Correo Manual**: Se retiró el campo de correo electrónico manual de los formularios de creación y edición, generando de forma automática y defensiva el email corporativo homologado a partir del nombre completo (`@internal.io`, `@epicwallet.internal`, `@epicapp.io`, `@epic.io`).
  - **Validación Proactiva de Campos Obligatorios**: Exige obligatoriedad en *Nombre y Apellido*, *Área Asignada* y *Rol / Especialidad*, canalizando los errores hacia modales de advertencia en lugar de alertas nativas del navegador.
  - **Asignación Manual Directa de Roles**: Ingreso de roles y especialidades técnicas como campo de texto libre desacoplado, permitiendo tipificar y registrar cualquier cargo sin fricción ni selectores estáticos.
  - **Estandarización Visual Neón Verde Lima (`#BBF900`)**: Ajuste de los anillos de enfoque y bordes activos a verde lima neón (`focus:border-[#BBF900]/70`, `focus:ring-[#BBF900]/30`) en todos los inputs, selects y barra de búsqueda.
- **Caja Colapsable de Opciones de Avatar ("OPCIONES DE AVATAR")**:
  - **Control Plegable con Chevron Animado**: Cabecera estructurada con título en mayúsculas y botón interactivo de flecha/chevron (`ChevronDown`) con rotación suave de 180° para contraer o desplegar a demanda.
  - **Modo Predeterminado "Sin Avatar (Solo Iniciales)"**: Estado inicial cerrado y configurado en `avatarUrl: ''`, renderizando por defecto las 2 iniciales calculadas del nombre en un badge tipográfico de alto contraste.
  - **Catálogo de 26 Presets Multirraciales y Temáticos**: Galería horizontal con avatares de DiceBear clasificados en Robots (`bottts`, `bottts-neutral`), Criaturas y pájaros pixel (`pixel-art`, `fun-emoji`), personas afrodescendientes (`avataaars`, `open-peeps`, `lorelei`), personas asiáticas/orientales (`personas`, `lorelei`) y perfiles tech (`adventurer`, `micah`).
  - **Eliminación de Filtros de Categoría**: Supresión de los pills de filtrado por categoría a favor de una barra horizontal directa y limpia con scroll ergonómico.
  - **Generador Aleatorio y Reseteo Rápido**: Botón `Aleatorio` con ícono de dados (`Dices`) para sortear avatares dinámicos y botón `Sin Avatar (Solo Iniciales)` resaltado para volver al modo tipográfico en un clic.
- **Modal de Edición de Usuario Homologado**:
  - Edición en caliente de Nombre, Área Asignada, Rol y permisos de Aprobador de PR y Certificador QA.
  - Selector y conmutador de avatar integrado: permite alternar entre avatares ilustrados, sortear uno nuevo o regresar al modo solo iniciales.
- **Selección Individual y Eliminación Masiva en Lote**:
  - Checkboxes en cada tarjeta de usuario para selección individual o grupal por célula (`selectAllInGroup`).
  - Barra flotante inferior de acciones masivas con contador reactivo, botón de desmarcar y botón de borrado masivo seguro (`deleteMultipleUsers`).
  - Eliminación atómica en Firestore mediante lotes de escritura (`writeBatch.delete`), ejecutando la purga y desvinculación en tiempo real.
- **Modales de Advertencia y Confirmación Estandarizados ([`AreaAlertModal.vue`](file:///src/presentation/components/AreaAlertModal.vue))**:
  - Todo flujo de eliminación (individual o en lote) presenta un modal previo de advertencia y, tras ejecutarse, un modal de confirmación en verde neón (`#BBF900`) con el estándar visual corporativo.
- **Buscador Inteligente Reactivo con Auto-Colapso**:
  - Filtro por texto en tiempo real. Las células técnicas sin miembros coincidentes se ocultan automáticamente, llevando los resultados encontrados a la parte superior de la vista sin obligar al usuario a desplazarse manualmente hacia abajo.
- **Drag & Drop de Células en Zonas de Separación (Gaps)**:
  - Reordenamiento visual de squads mediante zonas de inserción intermedias señalizadas por líneas brillantes en verde neón `#BBF900` (`shadow-[0_0_20px_#BBF900] scale-y-125`), evitando el solapamiento o montaje indeseado sobre tarjetas adyacentes.
- **Auto-Scroll Vertical Suave durante el Arrastre**:
  - Detección perimetral inteligente (umbral de $140\text{px}$ en los extremos superior e inferior de la ventana) que activa un scroll vertical continuo (`requestAnimationFrame`) adaptativo a la velocidad y distancia del cursor.
- **Drag & Drop Intra-Área Estricto**:
  - Reordenamiento de tarjetas de ingenieros bloqueado entre células distintas (`draggedUserAreaId !== targetAreaId`), garantizando que los miembros solo puedan priorizarse dentro de su propio equipo de trabajo.
- **Blindaje Estricto de Eliminación de Áreas con Usuarios Asignados**:
  - Prohíbe terminantemente borrar células que contengan usuarios vinculados (tanto en el Dashboard como en `areasStore`), desplegando una alerta preventiva: *"No se puede eliminar un área con usuarios asignados. Por favor desasigne los usuarios para borrar el área."*
- **Persistencia de Colapso del Sidebar**:
  - Singleton reactivo con sincronización en `localStorage` (`epic_sidebar_collapsed_v1`), manteniendo el sidebar contraído o expandido durante la navegación entre Dashboard y Usuarios.

### 7.9. Estandarización de IDs Secuenciales, Protección de Proyectos Base y Gestión Operativa / Pausada
- **5 Proyectos Base Oficiales Priorizados**:
  - `001` — **Backend Core** (Arquitectura Core & Servicios Distribuidos | Ícono: `code` | Color: Lime | `sortIndex: 0`).
  - `002` — **Blockchain** (Smart Contracts & Infraestructura Web3 | Ícono: `blocks` | Color: Blue | `sortIndex: 1`).
  - `003` — **App Mobile** (Aplicaciones Nativas iOS & Android | Ícono: `mobile` | Color: Blue | `sortIndex: 2`).
  - `004` — **App Web** (Portal Web Clientes & Experiencia Desktop | Ícono: `monitor` | Color: Blue | `sortIndex: 3`).
  - `005` — **SAE** (Sistema Administrativo / Backoffice | Ícono: `server` | Color: Lime | `sortIndex: 4`).
- **Formato Secuencial de 3 Dígitos y Auto-Generación**:
  - Función de normalización `formatSequentialId` que garantiza que todos los identificadores se formateen como cadenas numéricas de 3 dígitos con ceros a la izquierda (`001`, `002`, `003`...).
  - Cálculo automático del siguiente correlativo disponible (`getNextSequentialProjectId`): al pulsar `+ Crear Proyecto`, el sistema evalúa los IDs existentes y precarga el siguiente disponible (`006`, `007`...), impidiendo colisiones o duplicidades.
- **Insignia Oficial de Verificación (`BadgeCheck`)**:
  - Los proyectos con `isDefault: true` renderizan un distintivo de verificación oficial en azul cian corporativo (`#0090FF`) con resplandor neón directo en la cabecera de la tarjeta.
- **Validaciones de Seguridad con PIN para Proteger / Desproteger ([`BaseProtectionConfirmModal.vue`](file:///src/presentation/components/BaseProtectionConfirmModal.vue))**:
  - **Desproteger Proyecto Base**: Apagar el switch de proyecto base despliega un modal de advertencia con aura ámbar exigiendo obligatoriamente el **PIN de Administrador (`123456`)**.
  - **Blindar como Proyecto Base**: Encender el switch despliega un modal con aura azul cian explicando las restricciones de seguridad y el blindaje permanente ante eliminaciones no autorizadas.
- **Validaciones de Seguridad y Estado Operativo / Pausado ([`ProjectStatusConfirmModal.vue`](file:///src/presentation/components/ProjectStatusConfirmModal.vue))**:
  - **Pausar Proyecto Base**: Exige el **PIN de Administrador (`123456`)** para autorizar la suspensión de un servicio oficial del sistema.
  - **Pausar Proyecto Estándar**: Despliega confirmación previa advirtiendo sobre el paso a estado inactivo.
  - **Reactivación**: Modal de confirmación en verde lima para restablecer la operatividad total.
- **Efectos Visuales de Tarjeta Pausada**:
  - Las tarjetas en estado inactivo aplican un sombreado opaco (`opacity-65` con leve desaturación de colores y borde ámbar).
  - Exhiben una píldora ámbar con punto pulsante: **`● Pausado`**.
  - El botón primario de acción se atenúa y adapta su texto a **`Ir a Sprints (Pausado)`**.

---

### 7.10. Arquitectura de Navegación Dinámica en 3 Niveles (Portafolio -> Sprints -> Métricas), Doble Spinner Bicolor, Modo Data Demo y Módulo Inferior de Trazabilidad
- **Módulo Inferior de Rendimiento, Carga de Equipo y Trazabilidad (Nivel 3 con Scroll Down)**:
  - Diseñado bajo **Clean Architecture** y **Single Responsibility Principle (SRP)**, dividiendo la sección complementaria inferior de `SprintMetricsView.vue` en 3 subcomponentes especializados en `src/presentation/components/sprints/`:
    1. **Detalles en Gráficos (`SprintChartsDropdownSection.vue`)**: Acordeón colapsable con 4 vistas interactivas SVG de complejidad, carga de trabajo, flujo de tickets y matriz de rendimiento.
    2. **Fichas de Desarrollador (`SprintDeveloperCardsSection.vue`)**: Grilla responsive de fichas por desarrollador con entregables, horas, complejidad y un **bloque colapsable interno de Tareas Inconclusas / Fuera de Sprint** (`⚠️ X Inconclusa(s) / Fuera de Sprint`) que detalla las tareas con su motivo de incongruencia y su ruta `Folder ➔ List` para que el desarrollador las corrija en ClickUp.
    3. **Grilla de Trazabilidad & Pruebas (`SprintTraceabilityTableSection.vue`)**: Tabla de 11 columnas con buscador reactivo, ordenamiento, paginación, **píldoras de filtro rápido de higiene** (`Todas`, `✅ Solo Oficiales del Sprint`, `⚠️ Solo Inconclusas / Con Incongruencia`) y la columna oficial **`HIGIENE / RUTA CLICKUP`** que expone el estado oficial o la alerta con la ruta `Space ➔ Folder ➔ List`.
- **Ajuste del Doble Spinner Bicolor Limpio y Giro Inverso**:
  - Eliminación total de puntos laterales o artefactos periféricos, dejando exclusivamente los 2 anillos concéntricos limpios.
  - **Giro en Sentido Opuesto Visible**: Anillo exterior verde neón (`#BBF900`) rotando en sentido horario a 0.85s (`spin`) y anillo interior azul cian (`#00E5FF`) rotando en sentido antihorario a 1.1s (`spin-reverse`).
  - **Tiempo de Exposición**: Elevado a **2400ms (2.4 segundos)** en Nivel 2 y Nivel 3.
  - **Marca de Agua Única Exclusiva en el Spinner**: Un solo logo corporativo de EPIC centrado detrás del spinner; las pantallas de contenido quedan 100% limpias al culminar la transición.
- **Banner "DATA DEMO" Centrado, Ampliado y Sin Botones Periféricos**:
  - En ambas vistas (`ProductSprintsView.vue` y `SprintMetricsView.vue`), el texto **`⚠️ DATA DEMO — PANTALLAS EN CONSTRUCCIÓN`** se presenta completamente centrado y con tipografía de alto impacto (`text-xl sm:text-2xl md:text-3xl font-black text-[#BBF900] drop-shadow-[0_0_15px_rgba(187,249,0,0.4)]`).
  - Se eliminó el botón periférico `DASHBOARD KPI EN VIVO` de la cabecera del banner en Nivel 3 y la píldora derecha en Nivel 2, logrando un balance visual perfectamente centrado y simétrico.
- **Botón "Cargar CSV" en Cabecera de Nivel 3**:
  - Incorporado en la cabecera principal de `SprintMetricsView.vue` junto a los controles de sprint, enlazado a un input de archivo oculto para la subida directa de archivos `.csv`.
- **Estructura Exhaustiva de 11 Columnas en la Grilla de Trazabilidad**:
  - Ampliación de `SprintTraceabilityTableSection.vue` con las 11 columnas oficiales: *Épica > HU > Bug*, *Dev*, *Aprobador PR*, *Complejidad*, *Estado*, *Inicio*, *Fin*, *Fecha PR*, *Fecha QA*, *Higiene / Ruta ClickUp* y *ClickUp*.
- **Limpieza de Textos del Pie de Página**:
  - Se removieron los textos de flujo intermedio y avisos legales en los pies de página de Nivel 2 y Nivel 3 para un acabado minimalista y limpio.
- **Flujo de Navegación Dinámico en 3 Niveles Desacoplados**:
  - **Nivel 1 (Portafolio General)**: El botón **`"Ir a Sprints ->"`** de cada tarjeta del portafolio (`/` o `/dashboard`) resuelve dinámicamente el `id` real del proyecto (`001` a `005` o cualquier proyecto recién creado por el usuario) y navega a `/proyecto/:productId/sprints`.
  - **Nivel 2 (Sprints del Producto — `ProductSprintsView.vue`)**: Muestra la cabecera dinámica con el nombre, código y squad del producto, 3 cajas de métricas clave y las tarjetas de sprint organizadas estrictamente en 3 columnas horizontales. El botón **`"Abrir Dashboard de KPIs ->"`** conduce al Nivel 3.
  - **Nivel 3 (Dashboard de Métricas del Sprint — `SprintMetricsView.vue`)**: Despliega el análisis exhaustivo del sprint mediante 9 KPIs organizados en 3 bloques con colapsadores, modo compacto individual, Drag & Drop (`⠿`) y caja de incongruencias ClickUp.
- **Generación Dinámica Instantánea al Crear Proyectos Nuevos (`+ Crear Proyecto` -> `"Ir a Sprints ->"`)**:
  - **Resolución Reactiva de Pantallas sin Código Estático**: Al crear cualquier nuevo proyecto en el portafolio (asignándole por ejemplo el correlativo auto-generado `006`, `007`..., nombre personalizado, color de acento e ícono técnico):
    1. **Botón Activo Inmediato**: El botón verde **`"Ir a Sprints ->"`** de esa tarjeta recién creada resuelve instantáneamente la ruta dinámica `/proyecto/${project.id}/sprints` sin recargar la página ni requerir archivos estáticos o mocks.
    2. **Transición con Identidad Real**: El **Doble Spinner Bicolor** se inicializa en tiempo real mostrando el nombre exacto del nuevo proyecto creado: *"Cargando Sprints de [Nombre del Nuevo Proyecto]..."*.
    3. **Construcción Automática de la Pantalla (Nivel 2)**: `ProductSprintsView.vue` obtiene en caliente los metadatos desde `portfolioStore` y monta la cabecera completa con el identificador correlativo, el badge de squad (*`Squad: [Nombre] Core`*) y los colores neón seleccionados.
    4. **Aprovisionamiento Limpio de Sprints**: El store de dominio (`sprintsStore.js`) invoca `getSprintsByProduct(productId)`, retornando un array limpio `[]` para el nuevo proyecto de forma nativa, o presentando la estructura interactiva en modo Demo adaptada a su identidad.
    5. **Continuidad hacia el Nivel 3**: Al pulsar **`"Abrir Dashboard de KPIs ->"`**, el sistema navega a `/proyecto/:productId/sprints/:sprintId`, heredando dinámicamente la identidad completa del proyecto creado en las migas de pan y paneles analíticos.
- **Doble Spinner Bicolor Corporativo (`NeonTransitionSpinner.vue`)**:
  - Anillo exterior en Verde Neón `#BBF900` con resplandor neón girando en sentido horario (`animate-spin`).
  - Anillo interior en Azul Cian `#00E5FF` con contra-rotación fluida y resplandor cian (`animate-[spin_1.5s_linear_infinite_reverse]`).
  - Núcleo central con punto neón pulsante y marca de agua EPIC en el fondo.
  - Transición fluida de 1.5 segundos (`1500ms`) tanto al ingresar a Sprints como al abrir el Dashboard de KPIs.
  - Mensajes dinámicos contextualizados (*"Cargando Sprints de [Nombre del Proyecto]..."* y *"Cargando Dashboard de KPIs del Sprint..."*).
- **Marca de Agua Fija EPIC**:
  - Logotipo oficial de EPIC centrado en el fondo (`opacity-[0.035]`), presente en las pantallas de carga y en las vistas de Sprints y Métricas sin entorpecer la interacción del usuario.
- **Aviso Destacado "Data Demo"**:
  - Banner superior visible y estilizado en gradiente oscuro y borde reflectante neón:
    `⚠️ DATA DEMO — PANTALLAS EN CONSTRUCCIÓN (VISUALIZACIÓN DE ESTRUCTURA Y FLUJO DINÁMICO)`.
- **Estructura Estricta de Filas y Columnas**:
  - **Nivel 2 (`ProductSprintsView.vue`)**: Tarjetas de sprint con arquitectura amplia y despejada (`flex-1` Metadatos, Título, Fechas y Badge CSV a la izquierda, `w-[220px]` Botones de acción directos a la derecha con separación fluida `lg:gap-8`).
  - **Nivel 3 (`SprintMetricsView.vue`)**: 8 filas de ancho completo (`w-full`), cada una dividida internamente en 3 columnas horizontales (`4/12` Configuración/Metadatos, `4/12` Métricas principales y barras/alertas, `4/12` Desgloses y matrices analíticas).
- **Layout Oficial Unificado**:
  - Integración estricta y exclusiva con `Sidebar.vue` del sistema, preservando la barra lateral colapsable corporativa y eliminando cualquier cabecera o sidebar foráneo.

---

### 7.11. Estandarización de Botones con Glow Azul, Paginación Numérica y Navegación Exclusiva por Migas de Pan
- **Navegación 100% Nativa por Migas de Pan (Breadcrumbs)**:
  - En ambas vistas de Sprints y Métricas (Nivel 2 y Nivel 3), se eliminaron los botones periféricos de retorno (`← Volver a Proyectos` y `← Volver a Sprints`).
  - La navegación se realiza de forma directa mediante las migas de pan superiores interactivas:
    - Clic en `Portafolio / Proyectos` conduce al Dashboard (`/dashboard`).
    - Clic en `[Nombre del Proyecto]` conduce a la vista de Sprints (`/proyecto/:productId/sprints`).
- **Estandarización de Botones Primarios con Hover Glow Azul**:
  - En `ProductSprintsView.vue` y `SprintMetricsView.vue`, los botones de acción primarios (`+ Nuevo Sprint`, `Abrir Dashboard de KPIs ->`, `Cargar CSV`, `+ Nueva Métrica`):
    - **Base**: Verde neón corporativo (`bg-[#BBF900] text-black font-bold`).
    - **Hover**: Resplandor neón azul cian de alta intensidad (`hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] hover:border-[#00E5FF] transition-all duration-200`).
- **Paginación Numérica Homologada en Grilla de Trazabilidad**:
  - Reemplazo del deslizador previo en `SprintTraceabilityTableSection.vue` por la botonera numérica clásica: `← Anterior`, `1` (activo con fondo cian `#00E5FF` y texto negro), `2`, `3`, `4`, `5`, `Siguiente →` y selector de `Filas por página: [15, 30, 50, 71]`.
- **Unificación Visual en Fichas de Desarrollador**:
  - Removido el borde verde neón en la ficha de Mariannys Calzadilla en `SprintDeveloperCardsSection.vue`, unificando su estilo con el borde de cristal oscuro estándar del resto del squad.
- **Focalización en Sprint Actual**:
  - Eliminado el botón `Histórico` en la cabecera de `SprintMetricsView.vue`, manteniendo la píldora limpia de `Sprint Actual`.
- **Simplificación de Menú en Sidebar**:
  - En `Sidebar.vue`, se homologó el acceso directo de personal técnico bajo el rótulo conciso **`"Usuarios"`** (reemplazando *"Crear Usuarios"*).

---

### 7.12. Refinamiento de Cabecera en Métricas, Paginado en 3 Columnas, Logo EPIC Gigante y Efecto Glow en Dashboard
- **Logo EPIC de Gran Formato en el Spinner Corporativo**:
  - En `NeonTransitionSpinner.vue`, la marca de agua única de EPIC se amplió a un formato de alto impacto (`w-[520px] sm:w-[620px] md:w-[720px] max-w-[88vw]`), garantizando presencia visual de la marca detrás del doble anillo bicolor neón sin interferir con la legibilidad del texto de carga.
- **Cabecera Depurada en Dashboard de KPIs (`SprintMetricsView.vue`)**:
  - Removidos de forma definitiva los elementos redundantes `[Sprint Actual]` y `[↻ Actualizar]`.
  - Distribución armónica de las dos acciones clave:
    - **`Cargar CSV`**: Botón primario verde neón con input reactivo para subida de archivos de métricas.
    - **`+ Nueva Métrica`**: Botón de creación rápida con ícono de suma y glow cian.
- **Paginación Estructurada en 3 Secciones Horizontales (`SprintTraceabilityTableSection.vue`)**:
  - Alineación exacta según diseño corporativo:
    - **Extremo Izquierdo**: Contador informativo `Mostrando 1-15 de 71 filas`.
    - **Centro**: Bloque simétrico de navegación numérica `[← Anterior] [1] [2] [3] [4] [5] [Siguiente →]`, destacando la página activa en cian sólido `#00E5FF`.
    - **Extremo Derecho**: Selector de registros por bloque `Filas por página: [15 ⌄]`.
- **Efecto Hover Glow Azul Neón en Toda la Página 1 (`DashboardView.vue`)**:
  - Extensión del feedback visual holográfico (`hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] hover:border-[#00E5FF] transition-all duration-200`) a todos los botones de acción del Dashboard:
    - Botón principal `+ Crear Proyecto`.
    - Botón `+ CREAR Y HABILITAR ÁREA`.
    - Todos los botones de acceso `Ir a Sprints ->` en las tarjetas de portafolio.
    - Botón de estado vacío `Crear Primer Proyecto`.
    - Botones de restauración técnica (`Restaurar Portafolio Base` y `Restaurar Áreas Base`).

---

### 7.13. Estandarización de Migas de Pan (Breadcrumbs) en 3 Niveles Limpios
- **Eliminación de Píldoras/Chips Inconsistentes**:
  - Se removió la píldora tipo badge con borde y fondo azul cian que rompía el flujo visual en el segundo nivel (`• [Proyecto]`).
- **Mapeo Estricto 1:1 con la Arquitectura de 3 Niveles**:
  - **Nivel 2 (`ProductSprintsView.vue`)**:
    - `Portafolio` (enlace interactivo a `/dashboard`) › `[Nombre del Proyecto]` (página actual activa en texto blanco nítido, sin enlace redundante y con `aria-current="page"`).
  - **Nivel 3 (`SprintMetricsView.vue`)**:
    - `Portafolio` (enlace interactivo a `/dashboard`) › `[Nombre del Proyecto]` (enlace interactivo a `/proyecto/:productId/sprints`) › `Sprint 08: Cripto Checkout & Biometría` (hoja activa en verde neón `#BBF900` con `aria-current="page"`).
- **Truncamiento Responsivo y Accesibilidad (A11y)**:
  - Incorporación de `max-w-[200px] sm:max-w-md truncate` y atributo semántico `title="..."` en los nombres de proyecto y sprint, evitando rupturas de línea en pantallas móviles o intermedias.
- **Punto de Restauración Seguro**:
  - Etiqueta Git local dedicada `respaldo-migas-de-pan` disponible para rollback instantáneo (`git reset --hard respaldo-migas-de-pan`).

---

### 7.14. Muñeco de Construcción con Conos, Migas en Etiquetas con Separador `/` y Optimización del Spinner a 1.7s
- **Iconografía Temática de Obra en Construcción**:
  - En los banners de advertencia de Nivel 2 y Nivel 3 (`ProductSprintsView.vue` y `SprintMetricsView.vue`), se reemplazaron los íconos de alerta convencionales por una insignia compuesta de alta fidelidad:
    - Casco de seguridad para ingeniería (`HardHat` en `#BBF900` verde neón con resplandor neón pulsante).
    - Conos de tráfico reflectantes (`TrafficCone` en color ámbar de seguridad con sombreado difuminado).
    - Título limpio y destacado: `DATA DEMO — PANTALLAS EN CONSTRUCCIÓN`.
- **Migas de Pan Estilo Etiquetas con Separador `/` y Glow Azul**:
  - Aumento tipográfico a `text-xs sm:text-sm` en fuente monoespaciada con separador `/`.
  - Estructuración como etiquetas interactivas individuales con efecto hover glow azul cian (`hover:shadow-[0_0_18px_rgba(0,229,255,0.7)] hover:border-[#00E5FF]`).
  - La etiqueta de la página activa destaca en verde neón corporativo `#BBF900` con resplandor neón integrado.
- **Reducción de Tiempo del Doble Spinner Corporativo**:
  - Ajuste de la duración de transición de `2400ms` (2.4 seg) a **`1700ms` (1.7 seg)** para un balance óptimo entre apreciación de marca EPIC y fluidez de navegación.
- **Pestañas de Filtrado de Sprints con Glow Azul**:
  - En `ProductSprintsView.vue`, los botones de filtro (`Todos (8)`, `En curso`, `Finalizados / Histórico`, `Planificados`) incorporan feedback neón cian al pasar el cursor y espaciado protegido (`whitespace-nowrap px-4 py-2`).
- **Punto de Restauración de Construcción**:
  - Etiqueta Git local `respaldo-construccion` disponible para reversión mediante el comando acordado (`rollback construccion`).

---

### 7.15. Pantalla 2: Modal Dinámico de Sprints, Identificador Técnico Jira/DevOps, Drag & Drop, Paginación y Cero Redundancia de Métricas
- **Modal Dinámico de Sprints (`SprintModal.vue`)**:
  - Incorporación de selector de fechas nativo (`<input type="date">` con `[color-scheme:dark]`).
  - Validación estricta que prohíbe la creación de sprints con fechas pasadas (`startDate >= hoy`).
  - Cálculo automático de duración en días y semanas, e inicialización estricta de métricas base en `0`.
- **Identificador Técnico Jira / DevOps en Cabecera**:
  - Reemplazo de badges genéricos/redundantes por identificación técnica estandarizada: `KEY: #00X`, Tag de arquitectura y estado `● En Vivo (Firebase)`.
- **Estructura en 2 Contenedores Independientes**:
  - *Contenedor 1 (Cabecera / Identidad Técnica)*: Contexto del producto y 3 cajas de gestión operativa (`TOTAL SPRINTS`, `SPRINT ACTIVO`, `PLANIFICADOS`) sin redundancia de KPIs del Nivel 3.
  - *Contenedor 2 (Espacio de Trabajo / Workspace)*: Barra de filtros, lista interactiva de sprints y paginación inferior.
- **Drag & Drop Nativo para Sprints**:
  - Reordenamiento visual mediante tirador `GripVertical`, feedback luminoso cian y persistencia atómica en Firestore y `localStorage` con `sortIndex`.
- **Paginación Homologada a Nivel 3**:
  - Implementación del pie de paginación con selector de densidad `[5, 10, 20]`, contador de elementos y botonera numérica con acento `#00E5FF`.
- **Inicialización de Métricas en Cero Estricto**:
  - Cajas de `Entregables`, `QA Activo` y `Git Flow` inician en `0` (`0 HUs planificadas`, `0 Bugs reportados`, `0 Capacidad estimada`), preparadas para recibir la ingesta real del Nivel 3.
- **Efectos de Resplandor Neón (Glow) Generalizados**:
  - Acentos `#BBF900` y `#00E5FF` con sombras difuminadas de alta intensidad en todos los botones primarios, secundarios, pestañas y paginador.
- **Puntos de Restauración en Git**:
  - Etiquetas locales `respaldo-pre-ajustes-pantalla2`, `checkpoint-pantalla2-limpia`, `checkpoint-pantalla2-contenedores-dnd-paginacion` y `respaldo-boton-arrastrar` para rollback en cualquier momento.

---

### 7.16. Botón de Arrastre junto a Pestaña Todos y Alineación Estética Derecha de Botones de Sprint
- **Botón `[ ⠿ Arrastrar ]` junto a `[ Todos ]`**:
  - Integración del botón de reordenamiento directamente en la barra superior de pestañas al lado de `Todos (X)`, con icono `GripVertical` y resplandor neón azul cian `#00E5FF`.
  - Permite activar o desactivar visualmente el modo de arrastre, eliminando el icono solitario que aparecía pegado a los badges de estado dentro de la tarjeta.
- **Alineación Estética de Botones a la Derecha (`ml-auto`)**:
  - En las tarjetas de sprint (Nivel 2), los botones de acción (`Abrir Dashboard de KPIs` y `Configurar Sprint`) se ajustaron hacia el extremo derecho (`ml-auto lg:items-end max-w-[240px]`), eliminando el espacio muerto lateral derecho y logrando una alineación simétrica y profesional.
- **Limpieza de Rótulo en Botón de Nuevo Sprint**:
  - Se normalizó el texto a `Nuevo Sprint` junto al icono `<Plus />`, eliminando el signo `+` duplicado en el renderizado.
- **Punto de Restauración**:
  - Etiqueta local `respaldo-boton-arrastrar`.

### 7.17. Homologación de Badges con Triple Glow Pulsante de 3s, Fechas Agrandadas, Títulos POR DEFINIR y Cajas Temáticas por Estatus
- **Homologación de Cápsulas con Triple Glow Neón Dinámico (3s)**:
  - **Tipografía Refinada**: Letras más compactas y elegantes (`text-[10px] font-medium uppercase tracking-wider`) sin saturación de negritas.
  - **Sprint Activo**: Rótulo `SPRINT ACTIVO`, fondo verde lima `#BBF900` con resplandor neón pulsante azul cian (`#00E5FF`) cada 3 segundos (`@keyframes glow-pulse-cyan`).
  - **En Planificación**: Rótulo `EN PLANIFICACIÓN`, fondo y borde ámbar con resplandor pulsante ámbar cada 3 segundos (`@keyframes glow-pulse-amber`).
  - **Sprint Cerrado**: Rótulo `SPRINT CERRADO`, fondo y borde rojo con resplandor pulsante rojo cada 3 segundos (`@keyframes glow-pulse-red`).
- **Fechas Agrandadas y Destacadas**:
  - Se incrementó el tamaño de las fechas junto a los badges a `text-sm sm:text-base font-semibold text-slate-200` con icono `Calendar` de `18px` (`h-4.5 w-4.5`), garantizando legibilidad inmediata de los periodos de ejecución.
- **Cajas de Resumen: Títulos POR DEFINIR Arriba y Eliminación de Subtítulos**:
  - Los 3 títulos superiores (`ENTREGABLES`, `QA ACTIVO`, `GIT FLOW`) se reemplazaron uniformemente por la directriz técnica **`POR DEFINIR`** en mayúsculas.
  - Se eliminó completamente la palabra redundante inferior `Por definir` y el sufijo `pts`, dejando las cajas limpias y centradas verticalmente con sus valores base numéricos `0` y acentos verde neón `#BBF900`.
- **Caja de Sprint Cerrado en Rojo y Sincronización Cromática por Estatus**:
  - La tarjeta contenedora del sprint cerrado adoptó un borde neón rojo sólido `border-2 border-rose-500/80` y sombra roja `shadow-[0_0_30px_rgba(244,63,94,0.18)]`, homologando su presencia frente al verde lima del sprint activo y el ámbar discontinuo de planificación.
  - Botones de acción, indicadores de progreso y cajas de métricas se sincronizan automáticamente con la paleta de color correspondiente a cada estatus al transicionar.
- **Botón de Arrastre Directo en la Caja de Sprint con Auto-Scroll Inteligente (Subir / Bajar Página)**:
  - Se retiró el botón del menú de pestañas superior y se integró un **manejador dedicado `[ ⠿ ]` (`GripVertical`) directamente en cada tarjeta/caja de sprint**.
  - **Auto-Scroll al Arrastrar**: Al desplazar una caja de sprint hacia los bordes superior o inferior del viewport durante el arrastre, la página se desplaza automáticamente arriba o abajo (`auto-scroll` proporcional a la proximidad del borde), permitiendo reubicar sprints con total fluidez a lo largo de listas extensas sin interrupciones.
- **4 Cajas Numéricas Estandarizadas en Cabecera Operacional**:
  - La cabecera despliega los 4 estados canónicos en formato estrictamente numérico reactivo:
    - **Total Sprints**: Blanco (`counts.all`) | Subtítulo: `Registrados`.
    - **Sprint Activo**: Verde lima neón `#BBF900` (`counts.active`) | Subtítulo: `En ejecución`.
    - **Planificados**: Azul cian `#00E5FF` (`counts.planned`) | Subtítulo: `En espera`.
    - **Sprint Cerrado**: Rojo neón rose `#f43f5e` (`counts.closed`) | Subtítulo: `Finalizados`.
- **Punto de Respaldo Local**:
  - Tag local de seguridad: `respaldo-deshaz-todo` (palabra clave de reversión inmediata: `deshaz todo` o `desaz todo`).

---

### 7.18. Unificación de Sidebar Móvil, Corrección de Bug Responsivo y Spinner Fullscreen
- **Arquitectura Responsiva Autónoma en `Sidebar.vue`**:
  - Corrección del bug en móvil (`< 768px`) donde el `<aside>` se renderizaba de forma estática en la parte superior empujando el contenido y duplicando el logo en `UsersView.vue` y `ProductSprintsView.vue`.
  - Encapsulación directa de clases Tailwind: `fixed inset-y-0 left-0 z-50 h-full w-[17.5rem] md:static md:inset-auto md:z-auto md:h-auto` con transición de traslación `-translate-x-full` a `translate-x-0`.
  - Corrección de z-index: Al ubicarse el sidebar en `z-50`, el botón `X` y el menú quedan sobre el backdrop (`z-40`), evitando el congelamiento de pantalla con fondo borroso al cerrar.
  - Cierre automático del drawer móvil al hacer tap en cualquier elemento de navegación.
- **Spinner de Transición a Pantalla Completa Real**:
  - `NeonTransitionSpinner.vue` actualizado con `fixed inset-0 z-[9999] w-screen h-screen min-h-screen bg-[#111319]` para cubrir completamente la pantalla durante la navegación a Sprints y KPIs.
  - Cierre preventivo de cualquier sidebar abierto al comenzar la transición de ruta.
- **Nomenclatura Unificada: "Dashboard" → "Portafolios"**:
  - Reemplazo generalizado de etiquetas visibles al usuario de *"Dashboard"* a *"Portafolios"*:
    - Menú lateral principal: `Portafolios`.
    - Botón de bienvenida: `Ingresar a Portafolios`.
    - Migas de pan de todas las vistas secundarias actualizadas a `Portafolios`.

---

### 7.19. Homologación de Migas de Pan (Pills Neón), Dots en Filtros y Protección de Sprints con PIN 123456
- **Homologación Visual de Migas de Pan (Estilo Badges / Pills)**:
  - Las migas de pan de `UsersView.vue` (Gestión de Personal) y `DashboardView.vue` (Configuración de Áreas) se homologaron al diseño de píldoras interactivas con tipografía monoespaciada `font-mono text-xs sm:text-sm`, separadores `/`, borde `border-white/10 bg-white/[0.04]`, hover glow cian `#00E5FF` y badge activo con indicador de punto neón brillante (`#0090FF` para usuarios y `#BBF900` para áreas).
- **Pestañas de Filtrado de Sprints con Indicadores Neón**:
  - Reordenamiento canónico: `1. Todos`, `2. En curso (Activo)`, `3. Planificados`, `4. Finalizados`.
  - Puntos indicadores circulares (`rounded-full`) en cada pestaña:
    - *Todos*: Azul Cian (`bg-[#00E5FF]`).
    - *En curso (Activo)*: Verde Neón (`bg-[#BBF900]`).
    - *Planificados*: Ámbar (`bg-amber-400`).
    - *Finalizados*: Rojo Neón (`bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.7)]`).
  - Dinámica de selección: Al activarse una pestaña, el punto conmuta a `bg-black` para contraste visual con el fondo activo.
- **Eliminación de Sprints Restringida con PIN de Administrador (`123456`)**:
  - Se eliminó el borrado inmediato directo en `SprintModal.vue`.
  - Al pulsar *Eliminar Sprint*, se despliega `RestrictedActionModal.vue` con mensaje de advertencia sobre la desvinculación de métricas en Cloud Firestore.
  - Exige obligatoriamente el PIN maestro **`123456`** para autorizar la eliminación permanente del sprint.
  - Botón de confirmación simplificado y homologado a `[ 🔒 Eliminar ]`.

---

### 7.20. Modal Interactivo de Equipo de Célula, Corrección Definitiva de Sidebar Responsive, Footer Global y Limpieza Terminológica
- **Modal Interactivo de Detalle de Equipo (`AreaTeamModal.vue`)**:
  - Modal en Dark Glassmorphism accesible al hacer clic sobre cualquier célula del Dashboard o en el enlace *"Ver detalle →"*.
  - Despliega la relación completa del personal técnico asignado: avatares DiceBear, nombre y apellido, especialidad técnica y correo corporativo con botón de copiado rápido al portapapeles.
  - Distintivos visuales para Líder de Célula (👑 en ámbar), Aprobadores de PR/MR (★) y Certificadores QA (◆).
  - Buscador reactivo en vivo por nombre, rol o email y botón de acceso directo a *Gestión de Personal*.
- **Corrección Definitiva del Sidebar Móvil (Responsive Puro con Tailwind)**:
  - Solución de raíz del bug de solapamiento en resoluciones móviles eliminando reglas CSS conflictivas con `!important` y estandarizando las clases utilitarias de Tailwind:
    `fixed inset-y-0 left-0 z-50 transform transition-transform duration-300 flex flex-col`.
  - Homologación del fondo oscuro (overlay) en todas las vistas con cierre automático al interactuar:
    `<div v-if="isMobileMenuOpen" class="fixed inset-0 z-40 bg-black bg-opacity-50" @click="isMobileMenuOpen = false"></div>`.
- **Identificación Corporativa y Pie de Página Global (`Epic Technology Developers, C.A v 1.0.0`)**:
  - Integración obligatoria de la firma de empresa y versión al fondo del menú lateral (`Sidebar.vue`) y en todas las vistas del sistema (`WelcomeView.vue`, `DashboardView.vue`, `UsersView.vue`, `ProductSprintsView.vue`, `SprintMetricsView.vue`).
  - Implementación con `flex flex-col` y `mt-auto` para asegurar que el pie de página permanezca empujado limpiamente hacia el fondo sin interferir con el contenido.
- **Estandarización y Depuración de Terminología Técnica**:
  - Eliminación absoluta de términos coloquiales o ajenos al dominio de ingeniería en comentarios, JSDocs y plantillas, consolidando conceptos técnicos formales: *"Equipo de Célula"*, *"Personal Asignado"* y *"Headcount Técnico"*.

---

### 7.21. Validación Estricta Anti-Duplicados en Sprints y Rediseño Minimalista de Bienvenida (WelcomeView)
- **Validación Estricta Anti-Duplicados por Nombre en Sprints (`SprintModal.vue`)**:
  - Implementación de control preventivo en la creación y edición de sprints por producto.
  - Comprobación insensible a mayúsculas, minúsculas y espacios en blanco (`trim().toLowerCase()`) contra la lista reactiva de sprints del producto en `sprintsStore.js`.
  - Bloqueo preventivo de envíos duplicados con feedback inmediato en el formulario antes de interactuar con Cloud Firestore.
- **Liberación Estética del Logotipo Corporativo de EPIC**:
  - Se eliminó el contenedor/caja de cristal que encerraba el logo en `WelcomeView.vue`.
  - El logotipo oficial PNG transparente flota libremente con escala visual ampliada y adaptable (`w-56 sm:w-72 md:w-80`), sombra de elevación limpia (`drop-shadow-[0_16px_32px_rgba(0,0,0,0.7)]`) y microinteracción de elevación al hover (`hover:scale-[1.03]`).
- **Homologación de Efecto Glow Neón Pulsante de 3s en Botón Principal**:
  - El botón *"Ingresar a Portafolios"* adopta la animación `@keyframes glow-pulse-cyan` sincronizada a un ciclo continuo de 3 segundos, igualando con total precisión el comportamiento del badge de `SPRINT ACTIVO` de la suite.
- **Unificación de Título y Subtítulo en una Sola Línea Continua**:
  - Fusión de *"Bienvenido a EPIC"* y *"Gestión de Métricas y recursos"* en un único bloque de encabezado horizontal (`h1`), escalando armónicamente la jerarquía tipográfica:
    - *"Bienvenido a"* en texto blanco bold.
    - *"EPIC"* destacado en verde neón lima (`#BBF900`) con sutil resplandor óptico.
    - *"Gestión de Métricas y recursos"* calibrado proporcionalmente al tamaño del título en peso ligero (`font-light text-slate-400`), sin guiones ni caracteres distractores.
  - Adaptabilidad responsiva con contenedor ampliado (`max-w-4xl lg:max-w-5xl`) para evitar quiebres forzados de línea en pantallas de escritorio y tablets.
- **Fondo Negro Profundo y Limpio**:
  - Estética minimalista con fondo oscuro plano de alta fidelidad (`bg-[#090c10]`), libre de sobrecargas visuales, artefactos o gradientes invasivos.

---

### 7.22. Simetría Equidistante en Tarjetas de Sprint, Supresión de 'pts' y Resiliencia de Firebase
- **Arquitectura Horizontal Simétrica Equidistante (`ProductSprintsView.vue`)**:
  - Reestructuración del layout de la tarjeta de sprint a 3 bloques independientes directos (`flex flex-col lg:flex-row items-center justify-between gap-6 lg:gap-8`):
    - *Bloque 1 (Izquierda)*: Metadatos, badges, fechas, título y barra de progreso elástica (`w-full lg:flex-1 min-w-0`).
    - *Bloque 2 (Centro)*: 3 cajas métricas compactas (`w-full sm:w-[350px] md:w-[380px] shrink-0`) centradas con precisión equidistante (`lg:gap-8` = 32px a ambos lados).
    - *Bloque 3 (Derecha)*: Botonera de acciones (`Abrir Dashboard de KPIs` y `Configurar Sprint`) en bloque compacto (`w-full sm:w-[210px] md:w-[220px] shrink-0`).
  - Eliminación de la asimetría previa que desplazaba las cajas hacia la derecha o las emparejaba de forma forzada contra los botones.
- **Limpieza de Formato Numérico y Color Temático en Caja 3 (Capacidad / Git Flow)**:
  - Se eliminó el sufijo de texto `pts`, dejando el valor en formato numérico puro `0`.
  - El valor numérico `0` y la directriz `POR DEFINIR` se sincronizan con la paleta de estado: verde neón `#BBF900` para sprints activos, rosa para cerrados y ámbar para planificados.
- **Resiliencia de Firebase en Entornos Locales / Nuevos Clones (`firebase/config.js`)**:
  - Implementación de configuración de respaldo segura (*safe fallback*) para prevenir fallos críticos o pantallas en blanco si el archivo `.env` local no se encuentra configurado inicialmente tras un `git clone` o `git pull`.
  - Inicialización protegida de Firebase Auth con manejo de excepciones defensivo por consola.

---

### 7.23. Dashboard de Métricas de Sprint (Nivel 3): 8 Bloques de KPIs Analíticos, Modo Data Demo y Tarjetas Limpias sin Sobrecarga Técnica
- **8 Bloques de KPIs Analíticos de Alto Impacto (`SprintMetricsView.vue`)**:
  1. *Lead Time Real del Desarrollo Segmentado por Complejidad*: Detección de desviaciones entre la dificultad técnica y la duración real constructiva.
  2. *Métrica Integral de Bugs (General, por Desarrollador y Ciclo de Resolución)*: Evaluación de volumen, carga asignada y velocidad MTTR de incidencias.
  3. *Impacto de Calidad y Esfuerzo por Desarrollador Ponderado por Complejidad*: Balance de historias de usuario frente a bugs ponderados por complejidad (Alta, Media, Baja).
  4. *Cuellos de Botella y Fricción en Revisiones de Código (MR Retention & Rejection)*: Tiempo de retención y tasa de rechazo por aprobador de Merge Requests.
  5. *Esfuerzo Transversal y Dependencias Inter-Squads por Etiquetas (tags)*: Proporción de capacidad consumida en plataformas cruzadas (iOS, Android, QA, SAE).
  6. *Índice de Retrabajo y Rechazo Funcional/Técnico por Complejidad*: Densidad de rechazos según nivel de dificultad para aislar deuda técnica de especificación funcional.
  7. *Brecha de Validación Post-Desarrollo (Desfase Fin DES vs. Cierre Definitivo)*: Separación matemática entre tiempo de codificación y pipeline de certificación QA/MR.
  8. *Latencia de Reacción Operativa (Queue Time) y Matriz de Origen de Demanda*: Tiempo en espera de tickets desde su creación hasta el arranque real del desarrollo.
- **Tarjetas Visualmente Limpias (Retiro de Píldoras Técnicas Crudas)**:
  - Se eliminaron las etiquetas de mapeo técnico crudo de ClickUp de todas las cajas de KPIs, conservando un diseño oscuro estilizado, minimalista y enfocado en el nombre de la métrica, su descripción funcional, su meta/SLA y sus gráficos y desgloses analíticos.
- **Controles Reactivos de Cabecera para Métricas Demo**:
  - Botón **`[ ↺ Restaurar Data Demo ]`**: Resalta con glow cian `#00E5FF` para poblar instantáneamente las 8 métricas con datos y desgloses simulados.
  - Botón **`[ 🗑 Limpiar Métricas ]`**: Destaca con glow rojo `#EF4444` para reiniciar todos los valores numéricos y barras a cero (`0`).
  - Banner informativo condicional cuando los datos se encuentran en modo limpio, ofreciendo restauración en un clic.
- **Optimización Ultrarrápida de Transición del Spinner a 400ms**:
  - Reducción unificada de latencia a **400ms** tanto en `ProductSprintsView.vue` (Nivel 2) como en `SprintMetricsView.vue` (Nivel 3), logrando transiciones visuales instantáneas y sumamente ágiles sin demoras perceptibles.

---

### 7.24. Refactorización UI/UX Ejecutiva para Dashboards de KPIs: Eliminación de Ruido Visual, Jerarquía de 3 Segundos y Paleta Estricta sin Morados
- **Lenguaje Ejecutivo y Títulos Directos (Columna Izquierda)**:
  - Reducción del texto denso a un título de 1 sola línea y un subtítulo ejecutivo de 1 línea para lectura instantánea (< 3 segundos):
    1. *TIEMPO DE CICLO* › **Lead Time de Desarrollo**: Duración real de construcción según el nivel de dificultad.
    2. *CALIDAD Y ESTABILIDAD* › **Densidad y Resolución de Bugs**: Volumen de incidencias activas vs. velocidad de corrección.
    3. *RENDIMIENTO PONDERADO* › **Balance Esfuerzo vs. Calidad**: Historias entregadas frente a bugs ponderados por complejidad.
    4. *FLUJO DE REVISIÓN* › **Fricción en Merge Requests**: Tiempo de espera y tasa de rechazo en revisiones de código.
    5. *DEPENDENCIAS* › **Acoplamiento entre Equipos**: Capacidad del sprint consumida por dependencias entre plataformas.
    6. *CONTROL DE RETRABAJO* › **Índice de Retrabajo en QA**: Proporción de tickets devueltos por fallos técnicos o funcionales.
    7. *BRECHA DE ENTREGA* › **Tiempo Muerto Post-Desarrollo**: Espera desde fin de código hasta aprobación final en QA/MR.
    8. *LATENCIA OPERATIVA* › **Tiempo de Espera en Cola**: Días que un ticket espera en el backlog antes de iniciarse.
  - **Tooltips Interactivos Sutiles `(i)`**: La explicación técnica y fundamentación matemática completa se trasladó a tooltips flotantes con backdrop blur (`#0B0F17]/95`) accesibles al hacer hover sobre el icono informativo `(i)` al lado del título.
- **Eliminación del Botón Repetitivo "Configurar" y Reubicación de Metas / SLAs**:
  - Se eliminó el botón con borde `"⚙ Configurar"` del pie de las 8 tarjetas para suprimir ruido visual repetitivo.
  - Se incorporó un **engranaje discreto (`⚙`) en la esquina superior derecha** de cada tarjeta con opacidad al 40% (`opacity-40 hover:opacity-100`).
  - La meta o SLA de referencia (`Meta: < 4,5d`, `SLA MTTR: < 1,5d`, `Meta: > 90%`, etc.) se reubicó en la **Columna Central** justo al lado del número principal dentro de una cápsula de referencia limpia.
- **Badges Semánticos de Estado (Cero Datos Duplicados)**:
  - Se reemplazó el badge superior derecho de la columna central (que antes duplicaba el mismo número de abajo) por un **Semáforo Semántico de Estado**:
    - **`● EN META` / `● ÓPTIMO`**: Verde Esmeralda (`bg-emerald-500/15 border-emerald-500/40 text-emerald-400`).
    - **`▲ ATENCIÓN` / `▲ FRICCIÓN`**: Ámbar (`bg-amber-400/15 border-amber-400/40 text-amber-300`).
    - **`● SIN DATOS`**: Modo limpio desactivado (`bg-slate-800 border-white/10 text-slate-400`).
- **Jerarquía Tipográfica Reforzada y Sub-Cajas de Alto Contraste**:
  - Número principal ampliado (`font-mono text-4xl font-bold tracking-tight text-white`), separando la unidad de medida (`días prom.`, `bugs totales`, `horas retención`, `% transversal`) en texto sutil (`text-sm font-medium text-slate-400`).
  - Sub-cajas de la columna derecha con contraste optimizado (`bg-slate-900/80 border border-slate-800`), etiquetas superiores centradas (`BAJA`, `MEDIA`, `ALTA`, `CRÍTICA`) y textos numéricos legibles.
- **Paleta Ejecutiva Estricta (Cero Morados o Púrpuras)**:
  - Eliminación absoluta de tonos morados o violetas. La etiqueta y barra `#qa` del KPI 05 adoptó color ámbar cálido (`bg-amber-400` / `text-amber-400`) y `#sae` esmeralda (`bg-emerald-400`), consolidando una paleta ejecutiva coherente en Verde Esmeralda, Azul Cian Técnico, Ámbar y Rojo Coral.

---

### 7.25. Carga Instantánea de Portafolios: Caché SWR (Stale-While-Revalidate) a 0ms y Supresión de Parpadeos
- **Diagnóstico de Latencia de Entrada (`DashboardView.vue`)**:
  - Al ingresar al sistema por primera vez o refrescar la pantalla de Portafolios (`/dashboard`), existía un retraso de 1 a 3 segundos en el renderizado de la sección de KPIs superiores y de la grilla de proyectos.
  - La causa raíz residía en que `portfolioStore.js` inicializaba sus listas en vacío (`ref([])`) y activaba de inmediato `loading = true`, mientras que `DashboardView.vue` condicionaba los KPIs con `v-if="kpis.length > 0"` (ocultando completamente el bloque hasta recibir respuesta de red) y mostraba una caja de bloqueo con el mensaje *"Consultando proyectos en Firebase Firestore..."*.
- **Arquitectura de Hidratación Instantánea Offline-First (SWR - 0ms)**:
  - Se replicó el patrón de resiliencia y caché local ya activo en `areasStore.js` y `sprintsStore.js`:
    1. **Pre-hidratación Inmediata**: Al instanciar el store, `projects`, `kpis` y `header` se pueblan instantáneamente en 0ms desde `localStorage` (`readLocalProjects`, `readLocalKpis`, `readLocalHeader`) o desde los valores predeterminados canónicos (`DEFAULT_PORTFOLIO_PROJECTS` y `DEFAULT_PORTFOLIO_KPIS`).
    2. **Cero Pantallas Bloqueantes**: La bandera `loading.value` se inicializa en `false` si ya existen datos cacheados o por defecto, asegurando que el DOM se dibuje en el primer milisegundo de renderizado sin saltos de maquetación (*layout shift*).
    3. **Sincronización en Segundo Plano**: El listener `onSnapshot` de Cloud Firestore se enlaza en segundo plano de manera transparente; cuando llegan datos remotos actualizados, se sincronizan silenciosamente en la interfaz reactiva y se actualiza el almacenamiento local.
- **Optimización de Condiciones de Carga en Plantilla**:
  - En `DashboardView.vue`, se actualizaron las directivas condicionales a `v-if="portfolioLoading && projects.length === 0"` y `v-if="areasLoading && areas.length === 0"`, evitando que se muestren placeholders de espera innecesarios cuando los datos ya están en memoria.

---

### 7.26. Reordenamiento Nativo por Drag & Drop en Tarjetas de KPIs (Auto-Scroll Vertical) y Mejora Tipográfica de Títulos
- **Reubicación del Botón Estándar de Drag & Drop (`GripVertical`) al Lado Izquierdo**:
  - En lugar de la esquina superior derecha, el tirador estándar corporativo `GripVertical` se integró en el **extremo izquierdo** de la cabecera de cada una de las 8 tarjetas de KPIs (`SprintMetricsView.vue`), inmediatamente antes del identificador `[KPI 0X]`:
    - Caja contenedora (`h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing`).
- **Regla Estricta de Auto-Scroll Vertical Continuo (Subir y Bajar la Web)**:
  - Implementación del detector perimetral de cursor (`handleAutoScroll`) sincronizado con `dragover`:
    - Al arrastrar una tarjeta hacia la zona superior del viewport ($y < 140\text{px}$), la página se desplaza fluidamente hacia arriba (`window.scrollBy({ top: -speed })`).
    - Al arrastrarla hacia la zona inferior ($y > \text{windowHeight} - 140\text{px}$), la página se desplaza hacia abajo en tiempo real, permitiendo ordenar métricas entre extremos distantes sin cortes ni interrupciones.
- **Feedback Visual de Arrastre y Persistencia Local**:
  - Tarjeta en movimiento: Atenuación y escala reducida (`opacity-40 scale-[0.99]`).
  - Tarjeta destino (*drop target*): Anillo neón cian brillante (`ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)] border-[#00E5FF] bg-[#161922]`).
  - El orden resultante se almacena en `localStorage` (`epic_sprint_kpi_order_v1`) y se restablece al orden canónico al pulsar **`Restaurar Data Demo`**.
- **Jerarquía y Estética Mejorada en Títulos de Métricas**:
  - Se incrementó el tamaño, peso y presencia visual del título de las métricas (`text-lg sm:text-xl font-extrabold text-white tracking-tight leading-snug drop-shadow-sm`), evitando que luzcan pequeñas frente a los valores cuantitativos centrales.
  - Se calibraron los badges de categoría (`KPI 01` al `KPI 08`) con mejor padding y resplandor neón (`px-2.5 py-0.5 text-xs font-mono font-bold shadow-sm`), y el botón flotante de información técnica `(i)` recibió mayor área de interacción y contraste.
- **Respaldo Local Git para Rollback Inmediato**:
  - Se creó la rama local de respaldo `backup-before-kpi-drag-drop` preservando el estado previo exacto para permitir cualquier reversión instantánea sin riesgo.

---

### 7.27. Refactorización Integral de Métricas Ejecutivas: Títulos de Alto Impacto en Español, Grilla 4+3+5 y Desglose Ampliado
- **Eliminación del Botón `+ Nueva Métrica`**:
  - Se removió el botón redundante de la cabecera superior derecha de `SprintMetricsView.vue`, depurando el área de acciones para concentrar la atención en `Cargar CSV`, `Limpiar Métricas` y `Restaurar Data Demo`.
- **Efecto Neón Pulsante en la Insignia del Ciclo Activo**:
  - La etiqueta `ciclo Activo #08` fue enriquecida visualmente con el mismo estilo y resplandor activo que las insignias de estado de sprints (`shadow-[0_0_14px_rgba(187,249,0,0.35)] bg-[#BBF900]/10 border border-[#BBF900]/40 text-[#BBF900]`), incluyendo un punto con animación pulsante (`animate-ping`).
- **Nomenclatura 100% en Español Ejecutivo e Intuitivo**:
  - Se reemplazaron términos técnicos anglosajones y jergas ambiguas por nombres de métricas orientados a toma de decisiones de negocio:
    1. **KPI 01**: `Tiempo Real de Construcción` (Categoría: `● TIEMPO DE CICLO`)
    2. **KPI 02**: `Volumen y Corrección de Errores` (Categoría: `● CALIDAD Y ESTABILIDAD`)
    3. **KPI 03**: `Rendimiento de Entrega vs. Calidad` (Categoría: `● EFICIENCIA PONDERADA`)
    4. **KPI 04**: `Fricción en Revisiones de Código` (Categoría: `● FLUJO DE MERGE REQUESTS`)
    5. **KPI 05**: `Bloqueos por Dependencias de Plataforma` (Categoría: `● DEPENDENCIAS`)
    6. **KPI 06**: `Tasa de Retrabajo en Pruebas QA` (Categoría: `● CONTROL DE RETRABAJO`)
    7. **KPI 07**: `Tiempo Muerto Post-Desarrollo` (Categoría: `● VELOCIDAD DE CERTIFICACIÓN`)
    8. **KPI 08**: `Tiempo de Espera en el Backlog` (Categoría: `● LATENCIA EN BACKLOG`)
- **Jerarquía Tipográfica Agrandada para Mayor Impacto Visual**:
  - Títulos principales aumentados a `text-xl sm:text-2xl font-black text-white tracking-tight leading-snug drop-shadow-sm`.
  - Cifras cuantitativas principales escaladas a `font-mono text-5xl font-black text-white drop-shadow-sm`, con separación de unidades en texto sutil (`text-xs font-semibold text-slate-400 uppercase tracking-wider`).
- **Nueva Arquitectura de Grilla `4 + 3 + 5` con Desglose Derecho 25% más Amplio y Legible**:
  - **Columna Izquierda (`lg:col-span-4`)**: Contiene el botón drag & drop a la izquierda, identificador de KPI con resplandor neón, título grande en español, tooltip interactivo `(i)` con fundamento técnico detallado y subtítulo ejecutivo.
  - **Columna Central (`lg:col-span-3`)**: Muestra la métrica principal en tamaño 5xl, indicador semafórico de estado en pastilla sólida (`● EN META`, `● ÓPTIMO`, `▲ ATENCIÓN`, `▲ CRÍTICO`) y la meta o SLA en píldora ejecutiva (`Meta: < 4,5d`).
  - **Columna Derecha (`lg:col-span-5`)**: Se rediseñó por completo el contenedor de desglose (previamente comprimido e ilegible), otorgándole 5 columnas de ancho (`rounded-2xl border border-slate-700/60 bg-gradient-to-b from-[#111622] to-[#0c0f17] shadow-xl`), con sub-tarjetas amplias (`bg-[#0f1420] border-slate-700/70 p-2.5 sm:p-3`), cifras numéricas grandes (`font-mono text-xl sm:text-2xl font-bold`) y etiquetas de contexto claras y legibles.
- **Paleta de Colores Estricta (Cero Tonos Morados)**:
  - Eliminación absoluta de tonos morados o púrpuras en todas las barras y badges (plataformas de KPI 05 estandarizadas en Cian `#00E5FF`, Neón Lima `#BBF900`, Ámbar y Esmeralda).

---

### 7.28. Corrección de Referencia en Restauración de Portafolio (`ReferenceError`) y Blindaje de Ciclo de Borrado
- **Diagnóstico y Corrección de la Excepción (`ReferenceError`)**:
  - Al eliminar un proyecto del portafolio y pulsar el botón **`[ ↺ Restaurar Portafolio Base ]`**, la interfaz arrojaba el modal de alerta:
    `Error de Restauración: LOCAL_STORAGE_PORTFOLIO_KEY is not defined`.
  - La causa raíz residía en una discrepancia de nomenclatura dentro del método `restoreDefaultPortfolio()` en [`portfolioStore.js`](file:///src/presentation/stores/portfolioStore.js), donde se invocaba `localStorage.removeItem(LOCAL_STORAGE_PORTFOLIO_KEY)` en lugar de la constante declarada `LOCAL_STORAGE_PROJECTS_KEY`.
- **Blindaje del Ciclo de Eliminación y Restauración**:
  - Se vinculó el registro de bajas predeterminadas con `addDeletedDefaultProjectId(projectId)` dentro de `deleteProject()` para evitar que la hidratación local reviva un proyecto eliminado durante una recarga rápida.
  - Al ejecutar `restoreDefaultPortfolio()`, se ejecuta la purga ordenada de la lista negra (`clearDeletedDefaultProjectIds()`), se remueven las claves de caché de proyectos, KPIs y encabezado, y se actualiza de inmediato `projects.value` con las entidades canónicas restauradas antes de la sincronización en segundo plano con Cloud Firestore.

---

### 7.29. Estandarización de Cajas de KPIs de Portafolio: Transición a "POR DEFINIR" con Valor en Cero
- **Desactivación de Métricas no Vinculadas**:
  - Se modificaron las tarjetas superiores 2 y 4 del panel de Portafolio (`kpi-squads-salud` previamente *"Salud Operativa"* y `kpi-alertas-criticas` previamente *"Alertas Críticas"*), dado que no consumían aún datos dinámicos directos desde los sprints.
- **Nomenclatura y Valores Neutros**:
  - **Título/Etiqueta**: Actualizado a `POR DEFINIR` (`label: 'Por Definir'`).
  - **Valor Numérico**: Establecido en `0` (`value: '0'`).
  - **Subtítulo**: Ajustado a `Por definir`.
  - **Tono Visual**: Estandarizado en blanco ejecutivo neutro (`valueTone: 'white'`).
- **Mapeo Defensivo y Resiliencia en Almacenamiento**:
  - Actualización sincronizada en `DEFAULT_PORTFOLIO_KPIS`, en el lector defensivo de caché local `readLocalKpis()` y en el pipeline de sincronización de `fetchDashboardData()`, garantizando que tanto en modo offline como tras la sincronización con Firestore, las dos tarjetas permanezcan de forma determinista en `POR DEFINIR` y `0`.

---

### 7.30. Homologación Visual del Estado "Cerrado" en Modal de Sprints (`SprintModal.vue`)
- **Simplificación de Nomenclatura**:
  - En el selector de "Estado del Ciclo" del modal de creación y edición de sprints ([`SprintModal.vue`](file:///src/presentation/components/SprintModal.vue)), se eliminó la coletilla `"/ Histórico"`, estandarizando la etiqueta a **`Cerrado`**.
- **Consistencia Cromática en Rojo Coral**:
  - Se sustituyó el color verde esmeralda previo al seleccionar la píldora por el color rojo/rose corporativo (`border-rose-500 bg-rose-500/15 text-rose-300 shadow-[0_0_15px_rgba(244,63,94,0.3)]`), alineándolo cromáticamente con las insignias de estado `badge-sprint-closed` y el indicador de sprints finalizados en [`ProductSprintsView.vue`](file:///src/presentation/views/ProductSprintsView.vue).

---

### 7.31. Motor Analítico v1: Infraestructura de Compresión, Procesamiento Asíncrono y Visualización Multigráfica
- **Instalación de Dependencias de Alto Rendimiento**:
  - `lodash-es` (`^4.18.1`): Operaciones funcionales inmutables y agregación vectorizada $O(N)$ optimizada para tree-shaking en ESM.
  - `lz-string` (`^1.5.0`): Motor de compresión y descompresión ultrarrápido para reducción de hasta un 88% en el peso de payloads analíticos en Base64 y UTF-16.
  - `comlink` (`^4.4.2`): Enlace RPC basado en `postMessage` para delegar procesamiento pesado y cómputo de métricas a Web Workers sin congelar el hilo principal de renderizado (UI thread).
  - `chart.js` (`^4.6.1`) y `vue-chartjs` (`^5.3.4`): Librería reactiva para gráficos de alta fidelidad, habilitando conmutación dinámica entre Burndown (líneas), Doughnut (tortas) y Barras comparativas multi-sprint.
- **Estructuración Arquitectónica Clean Architecture en `src/`**:
  - Se crearon los directorios modulares dedicados a la Fase 1 del motor analítico:
    - `src/domain/schema/`: Definición de esquemas, validadores y contratos de datos.
    - `src/domain/recipes/`: Fórmulas matemáticas de negocio y recetas de KPIs ágiles.
    - `src/domain/auth/`: Entidades de seguridad, permisos y roles de usuario.
    - `src/application/metrics/`: Casos de uso de agregación analítica y cómputo vectorial.
    - `src/application/dynamic-builder/`: Orquestador de cruces multidimensionales y constructores de gráficas.
    - `src/infrastructure/csv/`: Ingesta y conciliación tipada de reportes CSV.
    - `src/infrastructure/compression/`: Adaptadores de compresión LZ-String.
    - `src/infrastructure/workers/`: Web Workers con puente Comlink para trabajo asíncrono.
    - `src/infrastructure/auth/`: Adaptadores de autenticación y tokens.
    - `src/state/`: Gestión de estado reactivo desacoplado en Pinia con `shallowRef`.

---

### 7.32. Capa de Dominio: Esquema Oficial de ClickUp (42 Columnas), Políticas de Resolución de Fechas y Entidad de Receta
- **Esquema Oficial y Reglas Inquebrantables ([`clickupSchemaConstants.js`](file:///src/domain/schema/clickupSchemaConstants.js))**:
  - **10 Columnas Activas Principales**: `'Task Type'`, `'Task Name'`, `'Status'`, `'Assignee'`, `'Start Date'`, `'tags'`, `'Sprints'`, `'Aprobador MR (users)'`, `'Complejidad (drop down)'`, `'Fecha de Fin (DES) (date)'`.
  - **32 Columnas Complementarias de Respaldo y Trazabilidad**: Incluye `'Task ID'`, `'Date Created'`, `'Date Updated'`, `'Date Closed'`, `'Date Done'`, `'Created By'`, `'Space'`, `'Folder'`, `'List'`, etc.
  - **Exclusión Administrativa Estricta**: `EXCLUDED_DOMAIN_COLUMNS = ['Due Date']` (Columna #11 bloqueada taxativamente para prevenir distorsiones en el cálculo real de entrega).
  - **Ponderación de Complejidad por Defecto**: `{ 'Alta': 3, 'Media': 2, 'Baja': 1, 'Sin especificar': 1 }`.
  - **Grupos Visuales de UI (`FIELD_UI_GROUPS`)**: Clasificación determinista para el Constructor de Métricas (`DATE_FIELDS`, `STATUS_CATEGORY_FIELDS`, `NUMERIC_FIELDS`, `USER_FIELDS`, `TAG_FIELDS`, `NEW_CUSTOM_FIELDS`).
  - **Extracción de Nombre de Sprint (`extractSprintNameFromClickUpRows`)**: Búsqueda priorizada en `'Sprints'` con fallback inteligente en `'List'` y `'Folder'`.
  - **Validación Estructural Flexible (`validateCsvIntegrity`)**: Acepta columnas dinámicas nuevas y celdas vacías; únicamente rechaza CSVs nulos, sin cabeceras o con 0 registros.
- **Vocabulario Unificado de Estados y Tipos ([`clickupStatusVocabulary.js`](file:///src/domain/schema/clickupStatusVocabulary.js))**:
  - `CLICKUP_FLOW_STAGE_CATALOG` & `resolveClickUpStatusDescriptor`: Mapeo exacto O(1) sin colisiones de subcadenas para las 9 etapas (`BACKLOG`, `IN_DEVELOPMENT`, `PAUSED`, `CODE_REVIEW`, `PR_APPROVED_WAITING_QA`, `READY_FOR_QA`, `IN_QA`, `REJECTED`, `APPROVED`), garantizando que `'aprobado'` sea el único estado de entrega final a producción y que `'pr aprobado'`, `'listo para qa'` y `'pausado'` jamás caigan en Backlog.
  - `classifyClickUpTaskType`: Separa estrictamente `'Milestone'` (`EPIC`), `'Historia de usua'` (`USER_STORY`), `'Error'` (`BUG`) y `'Task'` (`TASK`).
- **Política de Resolución Temporal ([`dateResolutionPolicy.js`](file:///src/domain/schema/dateResolutionPolicy.js))**:
  - `parseClickUpDate(rawValue)`: Soporta fechas verbales de ClickUp en inglés y español con día de semana, sufijos ordinales (`st`, `nd`, `rd`, `th`), reloj `am/pm` y offset (`-04:00`), fechas de solo día a medianoche local, epochs acotados e ISO 8601.
  - `resolveEffectiveEndDate(row)`: Resuelve la salida técnica de desarrollo con prioridad estricta: `'Fecha de Fin (DES) (date)'` (#40) $\rightarrow$ `'Date Done'` (#17), suprimiendo `'Date Updated'` (#15) como respaldo de cierre e ignorando de forma absoluta `'Due Date'` (#11).
  - `resolveDatasetExportAnchorDate(rows)`: Calcula `max(Date Updated)` del archivo CSV como ancla fija reproducible para antigüedad y espera en cola.
  - `calculateDiffInDays` / `calculateExactDiffInDays`: Devuelven estrictamente `null` (jamás `0`) si alguna fecha es inválida o si `endDate < startDate` (excluyendo colas negativas).
- **Modelo de Receta de Métrica Personalizada ([`CustomMetricRecipe.js`](file:///src/domain/recipes/CustomMetricRecipe.js))**:
  - Fábrica inmutable `createCustomMetricRecipe` y validador `validateCustomMetricRecipe`.
  - Soporte nativo para fijación en tablero global (`isPinnedGlobal: boolean`) y preferencia de renderizado multigráfico (`preferredChartType: 'bar' | 'doughnut' | 'line'`).

---

### 7.33. Capa de Dominio: Política de Autenticación Corporativa y Superusuario Invisible ([`corporateAuthPolicy.js`](file:///src/domain/auth/corporateAuthPolicy.js))
- **Dominio Corporativo Estricto y Exclusivo**:
  - `ALLOWED_CORPORATE_DOMAIN = 'epicapp.io'`: Regla de negocio inquebrantable que exige la terminación institucional `@epicapp.io` para todas las cuentas del sistema, eliminando cualquier dominio o correo externo obsoleto.
- **Superusuario Invisible (Stealth Super Admin)**:
  - Cuenta maestra única autorizada: `STEALTH_SUPER_ADMIN_EMAILS = ['admin@epicapp.io']`.
  - Contraseña predeterminada: `STEALTH_SUPER_ADMIN_DEFAULT_PASS = '123456'` (configurable mediante `VITE_SUPER_ADMIN_PASS`).
  - Acceso unificado por el formulario de inicio de sesión estándar sin requerir vistas, pestañas o selectores adicionales.
- **Reglas y Filtros de Dominio**:
  - `isStealthSuperAdminEmail(email)`: Identifica la cuenta maestra `admin@epicapp.io` y permite ocultarla de listados de nómina o usuarios públicos.
  - `isValidCorporateEmail(email)`: Exige de forma estricta y universal la pertenencia al dominio `@epicapp.io`.
  - `validateStealthSuperAdminCredentials(email, password)`: Comprueba la correspondencia de credenciales para el superadministrador (`admin@epicapp.io` con clave `123456`).
  - `filterStealthSuperAdminsFromList(users)`: Función purificadora para remover superusuarios de vistas públicas de la suite.
- **Catálogo Canónico de Mensajes (`AUTH_MESSAGES`)**:
  - `USER_BLOCKED`: Alerta informativa para cuentas inhabilitadas.
  - `USER_NOT_FOUND_OR_DELETED`: Notificación para invitar al registro si la cuenta no existe.
  - `UNVERIFIED_EMAIL`: Advertencia de verificación pendiente para cuentas del dominio `@epicapp.io`.

---

### 7.34. Capa de Infraestructura CSV: Ingesta Tipada, Conciliación "Viernes a Viernes" y Perfilador Dinámico $O(N \times M)$
- **Adaptador de Ingesta y Reconciliación ([`CsvIngestionAdapter.js`](file:///src/infrastructure/csv/CsvIngestionAdapter.js))**:
  - `parseAndPruneCsv(csvInput)`:
    - Ejecuta `Papa.parse` con `{ header: true, skipEmptyLines: 'greedy' }` soportando tanto cadenas CSV en memoria como instancias `File`/`Blob`.
    - Audita la integridad estructural mediante `validateCsvIntegrity` rechazando únicamente archivos corruptos o sin registros.
    - Poda temprana de columnas excluidas (`Due Date` #11) empleando `omit` de `lodash-es`.
    - Normaliza la columna `tags` (#24) en un arreglo deduplicado de tokens limpios (`string[]`) y remueve corchetes residuales en usuarios (`Assignee`, `Aprobador MR (users)`, `Created By`) y `Sprints` (#26) preservando paréntesis de fechas.
    - Extrae `detectedSprintName` y construye el enlace directo de trazabilidad `clickupUrl` (`https://app.clickup.com/t/{Task ID}`) usando `Task ID` (#13).
  - `reconcileAndMergeWeeklyCsvRows(previousRows, newFridayRows)`:
    - Implementa la **Regla de Actualización Viernes a Viernes** indexando en $O(N)$ por `Task ID` (#13).
    - Para tareas preexistentes, sobrescribe sus campos con la fotografía más reciente (nuevos `Status` #4 como transición de `EN CURSO` a `EN PROGRESO` o `APROBADO`, nuevas `Fecha de Fin (DES) (date)` #40, `Date Done` #17, nuevos `Assignee` #6 y columnas personalizadas emergentes).
    - Inyecta metadatos de auditoría (`previousStatus`, `statusChangedOnUpdate: boolean`, `lastReconciledAt`) sin contaminar el esquema de ClickUp.
    - Incorpora automáticamente las tareas nuevas del corte semanal y retorna `{ mergedRows, updatedTasksCount, newTasksAddedCount, statusChangedCount }`.
- **Perfilador Dinámico de Esquema ([`DynamicSchemaProfiler.js`](file:///src/infrastructure/csv/DynamicSchemaProfiler.js))**:
  - `profileDynamicSchema(input)`:
    - Recorre las tareas en un **único pase $O(N \times M)$** construyendo `schemaCatalog` con tasas de llenado (`fillRatePercent`), rangos numéricos/temporales y el conjunto ordenado de valores/estados únicos por columna.
    - Clasifica cada campo dentro de su grupo visual exacto (`uiFieldGroup`) en `groupedFieldsForUi` para el Constructor Dinámico de Métricas:
      - `'DATE'`: Campos de fecha (`Start Date`, `Fecha de Fin (DES) (date)`, `Date Created`, `Date Done`, etc.).
      - `'STATUS_AND_CATEGORY'`: Estados y categorías (`Status`, `Task Type`, `Complejidad (drop down)`, `Folder`, `List`, etc.) con sus valores únicos detectados.
      - `'NUMERIC'`: Conteos, duraciones, estimaciones y puntos.
      - `'USER'`: Responsables y aprobadores (`Assignee`, `Aprobador MR (users)`, `Created By`) desglosando actores individuales.
      - `'TAGS'`: Etiquetas tokenizadas (`tags`).
      - `'NEW_CUSTOM'`: Columnas recién agregadas en ClickUp fuera de las 42 columnas base (`isNewCustomColumn: true`), infiriendo además su `analyticalType` subyacente.
    - Retorna `{ prunedRows, detectedSprintName, schemaCatalog, groupedFieldsForUi, newlyDetectedColumns }`.

---

### 7.35. Capa de Infraestructura: Servicio de Compresión LZW Extrema ([`PayloadCompressionService.js`](file:///src/infrastructure/compression/PayloadCompressionService.js))
- **Compresión Remota para Cloud Firestore (`compressForFirestore` / `decompressFromFirestore`)**:
  - Serializa objetos JSON analíticos y los comprime con `LZString.compressToBase64`, garantizando transporte seguro en texto plano sobre documentos Firestore.
  - Emite telemetría exacta e inmutable de ahorro: `rawBytes`, `compressedBytes`, `savedBytes`, `compressionRatioPercent`, `withinFirestoreLimit` (límite físico de `1,048,576` bytes / 1 MiB) y `withinSafeThreshold` (`921,600` bytes).
  - Descompresión resiliente capaz de hidratar tanto cadenas Base64 crudas como envolturas completas `{ payloadBase64, telemetry }`.
- **Compresión Local de Alta Densidad (`compressForLocalCache` / `decompressFromLocalCache`)**:
  - Codifica en UTF-16 (`LZString.compressToUTF16`) aprovechando los 15 bits útiles por carácter en cadenas JavaScript nativas, multiplicando la capacidad efectiva dentro de la cuota de 5 MB de `localStorage` para hidratación a 0ms.
- **Compatibilidad Isomórfica (ESM / UMD)**:
  - Resolución automática de exportaciones `lz-string` compatible con Vite, Rollup, Web Workers y Node.js.

---

### 7.36. Capa de Infraestructura: Adaptador de Autenticación Corporativa y Registro Auditable ([`FirebaseAuthAdapter.js`](file:///src/infrastructure/auth/FirebaseAuthAdapter.js))
- **Colección `epic_users_registry` en Cloud Firestore**:
  - Persiste `{ uid, email, role: 'USER', status: 'ACTIVE' | 'BLOCKED', emailVerified, createdAt, lastLogin }` reutilizando las instancias `auth` y `db` configuradas desde `.env`.
  - Filtra y oculta en todo momento a las cuentas de superadministración (`STEALTH_SUPER_ADMIN_EMAILS`).
- **Inicio de Sesión Unificado (`loginWithForm(email, password)`)**:
  - **Superusuario Invisible (`admin@epicapp.io`)**: Valida silenciosamente contra la clave maestra (`123456`) y otorga acceso inmediato con `isSuperAdmin: true` sin figurar en registros públicos.
  - **Usuarios Corporativos (`@epicapp.io`)**:
    - Si `status === 'BLOCKED'`, cierra la sesión preventiva y retorna exactamente: `'Usuario bloqueado, ponte en contacto con el administrador.'`
    - Si no existe en `epic_users_registry` o en Auth (o fue eliminado permanentemente), retorna exactamente: `'Usuario no existe, por favor, regístrese en la plataforma.'` (incluyendo discriminación determinista frente a `auth/invalid-credential` de Firebase v11).
    - Valida en vivo `emailVerified` (`reload`) antes de autorizar la sesión y actualiza `lastLogin`.
- **Registro y Recuperación Corporativa (`registerWithForm`, `recoverPassword`, `resendVerificationEmail`)**:
  - Restringe altas exclusivamente a cuentas `@epicapp.io`, despacha `sendEmailVerification` y habilita recuperación mediante `sendPasswordResetEmail`.
- **Operaciones Administrativas para Sección Protegida por PIN**:
  - `fetchRegisteredCorporateUsers()`: Lista cuentas corporativas excluyendo siempre al superusuario invisible.
  - `adminSendPasswordResetLink(email)`: Envía enlace directo de restablecimiento de clave.
  - `adminToggleBlockUser(uid, shouldBlock)`: Conmuta el estado entre `'BLOCKED'` y `'ACTIVE'`.
  - `adminPermanentlyDeleteUser(uid, email)`: Elimina permanentemente la ficha de `epic_users_registry`.

---

### 7.37. Backend Serverless: Cloud Function Callable `deleteCorporateAuthUser` ([`functions/index.js`](file:///functions/index.js))
- **Estructura Raíz `functions/` ([`functions/package.json`](file:///functions/package.json) y [`firebase.json`](file:///firebase.json))**:
  - Configurada para runtime Node.js 20 con `firebase-admin` (`^12.7.0`) y `firebase-functions` (`^6.1.0` Gen 2 `onCall`).
- **Liberación Integral de Identidad Corporativa (`deleteCorporateAuthUser`)**:
  - Verifica autorización administrativa y protege taxativamente la cuenta maestra `admin@epicapp.io` frente a cualquier borrado accidental o malintencionado.
  - Ejecuta `await admin.auth().deleteUser(uid)` (resolviendo cruce por `uid` y `email`) para erradicar el registro en Firebase Authentication.
  - Elimina atómicamente mediante `batch.delete` el documento en `epic_users_registry` de Cloud Firestore, dejando el correo `@epicapp.io` **100% libre** para registrarse desde cero si el colaborador se reincorpora a la empresa.
  - Integrado en [`FirebaseAuthAdapter.js`](file:///src/infrastructure/auth/FirebaseAuthAdapter.js) dentro de `adminPermanentlyDeleteUser` vía `httpsCallable` con fallback resiliente a Firestore.

---

### 7.38. Capa de Aplicación: Calculadora de Métricas Ágiles Parte 1 ([`src/application/metrics/CoreAgileMetricsCalculatorPart1.js`](file:///src/application/metrics/CoreAgileMetricsCalculatorPart1.js))
- **Propósito Arquitectónico**:
  - Orquesta el procesamiento estadístico vectorial `O(N)` de los primeros 4 KPIs maestros del motor analítico EPIC empleando `lodash-es` (`groupBy`, `meanBy`, `sumBy`, `orderBy`, `round`, `minBy`, `maxBy`) sin mutar arreglos de entrada.
  - Delega toda resolución cronológica en [`dateResolutionPolicy.js`](file:///src/domain/schema/dateResolutionPolicy.js), garantizando la exclusión absoluta de `'Due Date'` (#11).
- **Funciones Implementadas**:
  1. **`calculateAdv01LeadTimeByComplexity(rows)`**:
     - Calcula el Lead Time Real (`Fecha_Fin_Efectiva - Start Date #12`) en días calendario evitando falsos cierres sobre tareas abiertas sin hito de finalización.
     - Particiona por `'Complejidad (drop down)'` (#39) (`Alta`, `Media`, `Baja`, `Crítica`, `Sin especificar`) entregando promedio, mediana, mínimo, máximo, cuota porcentual y semáforo SLA.
  2. **`calculateAdv02IntegralBugMetrics(rows)`**:
     - Cuantifica el volumen total de Bugs (`Task Type === 'Error'`), incidencias resueltas vs. abiertas, densidad porcentual, tasa `bugs/dev`, velocidad global de resolución (MTTR) y desglose individual de carga y tiempo de resolución por desarrollador (`Assignee` #6, soportando asignaciones múltiples).
  3. **`calculateAdv03WeightedDeveloperImpact(rows, complexityWeights)`**:
     - Contrasta Historias entregadas en estado `'APROBADO'` frente a Bugs (`Task Type === 'Error'`) por desarrollador, ponderando estrictamente cada ítem según su complejidad (`Alta = 3`, `Media = 2`, `Baja = 1`, `Sin especificar = 1` desde [`clickupSchemaConstants.js`](file:///src/domain/schema/clickupSchemaConstants.js)).
     - Retorna efectividad global ponderada (`%`), puntos limpios netos, matriz de puntos por nivel de esfuerzo y ranking por ingeniero.
  4. **`calculateAdv04MrBottlenecks(rows)`**:
     - Evalúa la retención de revisiones de código en horas (frente al SLA `< 24h`) y en días, así como el conteo y porcentaje de rechazo (`RECHAZADO` actual o auditado vía `previousStatus` en conciliaciones viernes a viernes) agrupado por `'Aprobador MR (users)'` (#38).
  5. **`calculateAdv09IncongruenceMetrics(rows)`**:
     - Cuantifica y clasifica en tiempo real todas las filas del CSV que no pertenecen legítimamente al Sprint actual sin descartarlas:
       - **`TAREA_ARCHIVADA`**: Tareas con la bandera de archivo en `true`.
       - **`OTRO_SPRINT`**: Tareas que declaran explícitamente otro ciclo sin incluir el actual.
       - **`SUBTAREA_HUERFANA`**: Subtareas con `Parent ID` cuyo ticket padre no fue exportado o carece de sprint.
       - **`SIN_SPRINT_ASIGNADO`**: Tareas con la columna `Sprints` vacía ubicadas fuera de las listas de sprint (ej. Backlog).
     - Retorna total de incongruencias, porcentaje sobre el archivo exportado, conteo de tareas oficiales y colecciones indexadas por causa para su resolución en ClickUp.

---

### 7.39. Capa de Aplicación: Calculadora Parte 2 y Orquestador Multi-Sprint ([`CoreAgileMetricsCalculatorPart2.js`](file:///src/application/metrics/CoreAgileMetricsCalculatorPart2.js) y [`MetricsEngineOrchestrator.js`](file:///src/application/metrics/MetricsEngineOrchestrator.js))
- **[`src/application/metrics/CoreAgileMetricsCalculatorPart2.js`](file:///src/application/metrics/CoreAgileMetricsCalculatorPart2.js)**:
  1. **`calculateAdv05CrossSquadDependencies(rows)`**: Mide el esfuerzo transversal vs. foco core y el acoplamiento cruzado entre plataformas mediante `'tags'` (#24: `ios`, `android`, `qa`, `sae`), generando pares acoplados (`ios <-> sae`).
  2. **`calculateAdv06ReworkIndexByComplexity(rows)`**: Calcula el índice de retrabajo (`RECHAZADO` actual o auditado en `previousStatus` sobre el total evaluado en tubería QA) particionado por Complejidad, distinguiendo deuda de definición funcional frente a defectos base.
  3. **`calculateAdv07PostDevValidationGap(rows)`**: Cuantifica la brecha post-desarrollo entre `'Fecha de Fin (DES) (date)'` (#40) y `'Date Done'` (#17) / `'Date Closed'` (#16), más entregables en espera activa de validación.
  4. **`calculateAdv08QueueTimeAndOriginMatrix(rows)`**: Calcula la espera real en cola (`'Start Date'` #12 menos `'Date Created'` #14), el cumplimiento de agilidad (`< 4.0d`) y la matriz relacional Originador (`Created By`) vs. Ejecutor (`Assignee`).
  5. **`buildSprintMultiChartDatasets(rows, options)`**: Genera las series reactivas listas para `Chart.js` (`vue-chartjs`) en sus 3 modalidades oficiales (**Burndown / Línea**, **Torta / Doughnut** y **Barras**) con paleta corporativa EPIC libre de tonos morados.
- **[`src/application/metrics/MetricsEngineOrchestrator.js`](file:///src/application/metrics/MetricsEngineOrchestrator.js)**:
  1. **`runAllAdvancedMetrics(prunedRows, config)`**:
     - Realiza la partición de datos entre **`officialRows`** (`isOfficialSprintTask !== false`) y el dataset completo (`safeRows`).
     - Calcula los **8 KPIs maestros y los gráficos oficiales exclusivamente sobre las tareas oficiales** para proteger la veracidad del rendimiento del equipo.
     - Computa en paralelo **`adv09Incongruences`** sobre el total de filas, consolidando el KPI 09 en el paquete analítico y en el Resumen Ejecutivo.
     - Procesa recetas personalizadas fijadas globalmente (`isPinnedGlobal`).
  2. **`buildMultiSprintComparisonSummary(sprintsPacketsArray, config)`**: Procesa 2 o más Sprints seleccionados devolviendo **exclusivamente** el Resumen Ejecutivo Comparativo (promedios consolidados, variaciones porcentuales Sprint vs. Sprint, evolución histórica de los 8 KPIs y métricas fijadas), `multiSprintCharts: { burndownComparison, pieConsolidated, barComparisonBySprint }` y el contexto `aiAgentContextPhase2` listo para la Fase 2, **omitiendo al 100% cualquier listado detallado de tareas crudas de ClickUp**.

---

### 7.40. Capa de Aplicación: Pipeline del Constructor Dinámico de Métricas ([`src/application/dynamic-builder/DynamicMetricPipeline.js`](file:///src/application/dynamic-builder/DynamicMetricPipeline.js))
- **Arquitectura Declarativa en 4 Etapas Vectorizadas (`lodash-es`)**:
  1. **`FilterResolver`**: Evalúa `filterCriteria` (`equals`, `not_equals`, `contains`, `greater_than`, `less_than`, `in`, `not_in`), acota comparativas directas de estados (`compareValues` / `comparisonStates`, ej. `'EN CURSO'` vs `'EN PROGRESO'`), homologa truncamientos típicos de ClickUp CSV (`'Historia de usua'` <-> `'Historia de Usuario'`) y bloquea administrativamente `'Due Date'` (#11).
  2. **`RowDerivation`**: Deriva de manera inmutable claves 1D/2D, pesos de `'Complejidad (drop down)'`, diferencias en días entre cualquier par de columnas de Fecha válidas (`startDateField` -> `endDateField` aplicando [`dateResolutionPolicy.js`](file:///src/domain/schema/dateResolutionPolicy.js)), tokens multi-valor (`tags`, multi-usuario) y conversión numérica sobre Campos Nuevos añadidos durante el Sprint.
  3. **`MultiDimensionalGrouper`**: Agrupa en `O(N)` en 1D (`dimensionField`) o cruce 2D (`dimensionField` × `secondaryDimensionField`), preservando explícitamente cubetas en `0` durante comparativas directas de estados.
  4. **`AggregationReducer`**: Aplica `count`, `sum`, `average` o `percentage` calculando diferencial automático (`directComparisonDelta`) en contrastes de 2 estados y emitiendo las 3 modalidades de `Chart.js` (`bar`, `doughnut`, `line`).
- **Punto de Entrada Exportado (`executeCustomMetricRecipe(prunedRows, recipe, options)`)**:
  - Retorna `{ summaryValue, comparisonBreakdown, chartSeries, matchedClickUpTasks }` con enlaces directos de trazabilidad a ClickUp (`https://app.clickup.com/t/<Task ID>`).

---

### 7.41. Capa de Aplicación: Asistente Inteligente de Recomendaciones Basado en Datos ([`src/application/dynamic-builder/LocalMetricRecommendationEngine.js`](file:///src/application/dynamic-builder/LocalMetricRecommendationEngine.js))
- **Inspección Diagnóstica en Tiempo Real (`analyzeSprintDataDiagnostics(schemaCatalog, prunedRows)`)**:
  - Cuantifica estados distintos en `'Status'` (`'EN CURSO'`, `'EN PROGRESO'`, `'RECHAZADO'`, `'APROBADO'`, etc.), cobertura temporal de `'Start Date'` y `'Fecha de Fin (DES) (date)'`, concentración de carga en `'Assignee'` / `'Aprobador MR (users)'` y aparición automática de **Campos Nuevos** (`isNewCustomColumn: true`) o columnas complementarias densas.
- **Generador Conversacional Accionable (`generateDataDrivenRecommendation(queryText, schemaCatalog, prunedRows)`)**:
  - Clasifica la intención de la consulta (`GENERAL`, `STATUS_FLOW`, `DATES_AND_SPEED`, `DEVELOPERS_AND_BOTTLENECKS`, `NEW_CUSTOM_FIELDS`) y responde como analista ágil detallando los hallazgos reales del CSV cargado.
  - Entrega `suggestedRecipes`, donde cada tarjeta recomendada incluye un objeto `recipe` validado por [`CustomMetricRecipe.js`](file:///src/domain/recipes/CustomMetricRecipe.js) y 100% ejecutable en [`DynamicMetricPipeline.js`](file:///src/application/dynamic-builder/DynamicMetricPipeline.js) con un clic.
- **Contrato Asíncrono Preparado para Fase 2 (`askAdvisor(userPrompt, sprintContext)`)**:
  - Resuelve en memoria sin llamadas externas durante la Fase 1 (`PHASE_1_LOCAL_DATA_DRIVEN`) y admite inyectar `sprintContext.externalAiProvider` en la Fase 2 (`PHASE_2_EXTERNAL_AI`) sin modificar ningún componente Vue del Chat Modal.

---

### 7.42. Capa de Infraestructura: Web Worker Dedicado y Cliente RPC `comlink` ([`MetricsEngine.worker.js`](file:///src/infrastructure/workers/MetricsEngine.worker.js) y [`MetricsWorkerClient.js`](file:///src/infrastructure/workers/MetricsWorkerClient.js))
- **[`src/infrastructure/workers/MetricsEngine.worker.js`](file:///src/infrastructure/workers/MetricsEngine.worker.js)** (`comlink.expose`):
  1. **`processRawCsvFullPipeline(csvText, config, activeCustomRecipes)`**: Ejecuta en segundo plano la ingesta inicial en creación de Sprint (parseo y poda de `'Due Date'` #11, perfilado `schemaCatalog`, cálculo de los 8 KPIs, series `Chart.js`, recetas personalizadas y compresión LZW Base64/UTF-16).
  2. **`reconcileWeeklyCsvUpdate(previousRows, newCsvText, config, activeCustomRecipes)`**: Ejecuta `reconcileAndMergeWeeklyCsvRows` conciliando tareas viernes a viernes por `'Task ID'` (#13), actualizando estados, incorporando tareas y Campos Nuevos, re-perfilando el esquema y recalculando los 8 KPIs y métricas personalizadas.
  3. **`evaluateCustomRecipe(prunedRows, recipe, options)`**: Ejecuta un cruce dinámico o comparativa directa de estados en segundo plano.
  4. **`computeMultiSprintComparison(sprintsPacketsArray, config)`**: Ejecuta `buildMultiSprintComparisonSummary` para el modal comparativo de 2 o más Sprints (sin listados crudos de tareas).
  5. **`askLocalMetricAdvisor(queryText, schemaCatalog, prunedRows)`**: Ejecuta `LocalMetricRecommendationEngine` fuera del hilo principal.
- **[`src/infrastructure/workers/MetricsWorkerClient.js`](file:///src/infrastructure/workers/MetricsWorkerClient.js)** (`comlink.wrap`):
  - Exporta el Singleton perezoso `getMetricsWorker()` y `terminateMetricsWorker()`, incorporando sanitización automática contra Proxies reactivos (`sanitizeForWorkerClone`) para evitar errores `DataCloneError` en `postMessage`.

---

### 7.43. Capa de Estado Blindado (`src/state/`): Stores Pinia con `shallowRef()` y `LRUCache`
- **[`src/state/lruCacheHelper.js`](file:///src/state/lruCacheHelper.js)**:
  - Implementa `LRUCache(maxEntries = 50)` en `O(1)` sobre `Map` con soporte de invalidación selectiva por prefijo (`invalidateByPrefix`) y telemetría de `hitRatePercent`.
- **[`src/state/useSchemaCatalogStore.js`](file:///src/state/useSchemaCatalogStore.js)**:
  - Gestiona `prunedRows`, `schemaCatalog`, `groupedFieldsForUi` (`DATE`, `STATUS_AND_CATEGORY`, `NUMERIC`, `USER`, `TAGS`, `NEW_CUSTOM`), `detectedSprintName` y `sprintsDatasetMap` mediante `shallowRef()` + persistencia local UTF-16.
  - Expone `ingestCsvForSprintCreation(csvText, config)` para ingesta inicial y `updateActiveSprintCsvMidSprint(sprintId, newFridayCsvText)` para conciliación viernes a viernes actualizando estados existentes e incorporando Campos Nuevos.
- **[`src/state/useDynamicMetricsStore.js`](file:///src/state/useDynamicMetricsStore.js)**:
  - Gestiona `advancedMetricsResult` (priorizando siempre datos reales del CSV vía `hasRealCsvMetrics`), `sprintCustomRecipes` y `pinnedGlobalRecipes`.
  - Administra la selección de 2 o más Sprints (`selectedSprintIdsForComparison`, `multiSprintComparisonSummary`) ejecutando `generateMultiSprintSummaryModal(sprintIds)` sin exponer listados crudos de tareas, así como el historial del Chat Recomendador (`advisorChatMessages`, `sendPromptToMetricAdvisor`).
- **[`src/state/useAuthStore.js`](file:///src/state/useAuthStore.js)**:
  - Conecta el ciclo de sesión corporativa exclusiva `@epicapp.io`, la entrada silenciosa del SuperAdmin (`admin@epicapp.io`), el candado en memoria `isRegistryPinUnlocked` y el gobierno administrativo de `epic_users_registry` (listado depurado, reseteo de clave, bloqueo/desbloqueo y eliminación permanente).

---

### 7.44. Capa de Presentación: Autenticación Corporativa `@epicapp.io` y Gobernanza de Usuarios Registrados con PIN
- **[`src/presentation/views/CorporateAuthView.vue`](file:///src/presentation/views/CorporateAuthView.vue)**:
  - Formulario tradicional HTML5 (`type="email"`) con vistas integradas de **Iniciar Sesión**, **Registro (`@epicapp.io`)** y **Recuperar Contraseña** bajo paleta oscura ejecutiva EPIC (`#090c10`, `#0e1217`, `#0090FF`, `#00E5FF`, `#BBF900`) **libre al 100% de tonos morados**.
  - **SuperAdmin Silencioso**: `admin@epicapp.io` inicia sesión en este mismo formulario estándar sin pestañas, selectores ni distintivos adicionales visibles.
  - **Avisos Exactos de Dominio**: Renderiza textualmente `"Usuario bloqueado, ponte en contacto con el administrador."` y `"Usuario no existe, por favor, regístrese en la plataforma."`, además de permitir reenviar el enlace de verificación de correo cuando la cuenta aún está pendiente de confirmar.
- **[`src/presentation/components/RegisteredUsersView.vue`](file:///src/presentation/components/RegisteredUsersView.vue)** + **[`src/presentation/components/Sidebar.vue`](file:///src/presentation/components/Sidebar.vue)**:
  - Añade en la sección inferior del Sidebar el ítem **"Usuarios Registrados"** protegido con el **PIN maestro del sistema** (`unlockRegistryWithPin` / `lockRegistryPin`), acompañado del indicador de sesión corporativa activa y cierre de sesión.
  - Oculta siempre al SuperAdmin (`admin@epicapp.io`) en todas las vistas y contadores.
  - Al clicar cualquier usuario corporativo registrado despliega el modal ejecutivo con las 3 acciones oficiales: **Reenviar correo de reseteo de clave**, **Bloquear / Desbloquear** y **Eliminar Definitivamente** (liberando el correo `@epicapp.io` al 100% mediante la Cloud Function `deleteCorporateAuthUser` y limpieza en Firestore).
- **[`src/presentation/router/index.js`](file:///src/presentation/router/index.js)**:
  - Registra `'/'` (`corporate-auth`), el alias `'/auth'` y `'/registered-users'`, protegiendo todas las vistas internas mediante `meta.requiresAuth` conectado a `useAuthStore`.
- **Blindaje de Pre-Bundling en [`vite.config.js`](file:///vite.config.js)**:
  - Se declaró explícitamente `optimizeDeps.include` para todos los módulos activos (`firebase/functions`, `comlink`, `lodash-es`, `lz-string`, `papaparse`, `chart.js`, `vue-chartjs`, `vue`, `vue-router`, `pinia`, `lucide-vue-next`) y se purgó la caché obsoleta `node_modules/.vite` que conservaba referencias residuales a `three`.

### 7.45. Refinamiento Ejecutivo de [`CorporateAuthView.vue`](file:///src/presentation/views/CorporateAuthView.vue) Respetando la Identidad Verde Lima (`#BBF900`) + Glow Cyan (`#00E5FF`)
- **Unificación de Entrada Raíz**: Se retiró `WelcomeView.vue`, estableciendo [`CorporateAuthView.vue`](file:///src/presentation/views/CorporateAuthView.vue) como ruta raíz (`'/'`) limpia sin botones ni píldoras superiores.
- **Estética Original EPIC (`#BBF900` + `#0090FF` + `#00E5FF`) y UX**:
  - **Botones principales, marca `EPIC`, validaciones y banners homologados en Verde Lima (`#BBF900`)**: Se conserva el **Verde Lima Neón Original (`#BBF900`)** con **Glow Pulsante Cyan (`#00E5FF`)** en los botones principales, el acento `EPIC` / `@epicapp.io` del título, los parámetros validados de clave y todos los banners de registro, correo pendiente de verificar y cuenta inexistente **100% homologados en Verde Lima (`#BBF900`)** (con ícono superior iluminado, tipografía centrada con `text-balance` y botón de acción redondeado sólido, dejando el rojo únicamente para bloqueos o errores críticos).
  - **Campo único de Correo Corporativo**: `@epicapp.io` viene escrito como texto directo dentro del input (sin recuadros laterales), posicionando automáticamente el cursor antes del `@` y manteniendo su foco/borde estandarizado en **Azul Corporativo EPIC (`#0090FF`)**.
  - **`¿Olvidaste tu contraseña?` centrado**: Alineado al centro horizontal justo encima del botón **Iniciar Sesión**.
  - **Protección contra fondo blanco de autocompletado (`:-webkit-autofill`)**: Reglas globales en [`src/style.css`](file:///src/style.css) y locales en [`CorporateAuthView.vue`](file:///src/presentation/views/CorporateAuthView.vue) que mantienen el fondo oscuro `#090c10` / `#111708` y texto blanco.
  - **Verificación de correo resiliente y píldora centrada en minúsculas para Spam**: En [`FirebaseAuthAdapter.js`](file:///src/infrastructure/auth/FirebaseAuthAdapter.js) se configuró `auth.languageCode = 'es'` con URL de retorno y detección automática cuando un escáner corporativo de spam ya pre-validó el enlace (`emailVerified === true`), incorporando una píldora verde centrada y en minúsculas (`verifica también tu carpeta de correo no deseado (spam)`) tanto en el aviso de Registro como en el de Iniciar Sesión.

### 7.46. Preparación para Pase a Producción: Higiene de Estado Local (`clientSessionHygiene.js`) y Script Quirúrgico de Purga (`purge-production-data.mjs`)
- **Higiene Automática de Entorno y Cierre Forzado ([`src/infrastructure/storage/clientSessionHygiene.js`](file:///src/infrastructure/storage/clientSessionHygiene.js), [`src/main.js`](file:///src/main.js), [`src/state/useAuthStore.js`](file:///src/state/useAuthStore.js))**:
  - `enforceEnvironmentHygieneOnBoot()`: Ejecutado en [`src/main.js`](file:///src/main.js) antes de montar Pinia y Vue Router. Calcula la huella del entorno (`MODE` + `VITE_FIREBASE_PROJECT_ID` + `origin` + `PROD_RELEASE_EPOCH`) y, ante cualquier cambio de entorno (ej. de desarrollo a producción), purga automáticamente todas las claves `epic_*` y `firebase:authUser:*` en `localStorage` y `sessionStorage` para que ningún cliente herede sesiones de desarrollo.
  - `forceInvalidateCorporateSession()` y `verifyPersistedCorporateSession()`: En cada navegación protegida valida en vivo contra `epic_users_registry` que la sesión siga activa (preservando siempre al SuperAdmin silencioso `admin@epicapp.io`); si una cuenta fue eliminada o bloqueada, limpia `localStorage`, `sessionStorage`, cachés LRU de Pinia y Web Worker, redirigiendo al Login.
- **Script Quirúrgico de Limpieza de Firestore ([`scripts/purge-production-data.mjs`](file:///scripts/purge-production-data.mjs))**:
  - Soporta modo simulación (`npm run purge:prod:dry`) y ejecución (`npm run purge:prod`), purgando exclusivamente datos de prueba (`epic_users_registry`, `sprints`, `metrics`/`tasks`, squads no oficiales `isDefault !== true` y perfiles fantasma `demo-user-*`) mientras protege estrictamente `areas`, `user_roles`, los 5 proyectos base de `squads`, `portfolio_settings` y el SuperAdmin `admin@epicapp.io`.

### 7.47. Capa de Presentación: Dropzone CSV en Creación de Sprint (`'Ir al Sprint'`) y Conciliación Semanal (`"🔄 Actualizar CSV (Corte Semanal / Viernes)"`)
- **Dropzone CSV Integrada en [`SprintModal.vue`](file:///src/presentation/components/SprintModal.vue) y [`ProductSprintsView.vue`](file:///src/presentation/views/ProductSprintsView.vue) + [`sprintsStore.js`](file:///src/presentation/stores/sprintsStore.js)**:
  - Al arrastrar o seleccionar un reporte `.csv` de ClickUp durante la creación del Sprint, invoca en segundo plano `useSchemaCatalogStore.ingestCsvForSprintCreation(rawCsvText, { sprintId: draftSprintId, sprintName })` a través del Web Worker.
  - Detecta y muestra de forma destacada el nombre del Sprint presente en la columna `'Sprints'` (#26) de ClickUp (`detectedSprintName`), auto-completando el nombre del formulario (con opción `"Usar nombre detectado"` si se escribió otro), mostrando telemetría de filas/campos/compresión LZW y habilitando el botón primario **`Ir al Sprint →`** (`openAfterSave: true`) para abrir [`SprintMetricsView.vue`](file:///src/presentation/views/SprintMetricsView.vue) **ya hidratado a `0ms`**.
  - En [`sprintsStore.js`](file:///src/presentation/stores/sprintsStore.js) se sincroniza el mismo `sprintId` entre memoria, `localStorage` y Cloud Firestore, preservando `hasCsvDataset`, `detectedSprintName`, `rowCount`, `compressedDatasetBase64`, `csvTelemetry`, `lastCsvUpdatedAt`, `lastReconciliationSummary` y `metrics`.
- **Botón `"🔄 Actualizar CSV (Corte Semanal / Viernes)"` y Hidratación Integral en [`SprintMetricsView.vue`](file:///src/presentation/views/SprintMetricsView.vue)**:
  - Al cargar el CSV del viernes siguiente dentro del mismo Sprint, ejecuta `useSchemaCatalogStore.updateActiveSprintCsvMidSprint(sprintId, rawCsvText)`, conciliando las tareas existentes por `'Task ID'` (#13), actualizando sus nuevos estados, incorporando tareas y columnas nuevas, recalculando los 8 KPIs (`k01`–`k08`), persistiendo el nuevo payload LZW Base64 en Firestore y mostrando el resumen rápido en Verde Lima (`#BBF900`): *"Corte actualizado: X tareas cambiaron de estado y Y tareas/columnas nuevas fueron incorporadas"*.
  - Conecta reactivamente las filas reales (`activeSprintRows`) hacia los 3 subcomponentes inferiores libres al 100% de tonos morados: [`SprintDistributionsSection.vue`](file:///src/presentation/components/sprints/SprintDistributionsSection.vue), [`SprintDeveloperCardsSection.vue`](file:///src/presentation/components/sprints/SprintDeveloperCardsSection.vue) y [`SprintTraceabilityTableSection.vue`](file:///src/presentation/components/sprints/SprintTraceabilityTableSection.vue) (con distintivo de auditoría `← ESTADO_ANTERIOR` en las tareas cuyo estado cambió durante el corte semanal).

### 7.48. Refinamiento UX y Extracción Automática por Regex en [`SprintModal.vue`](file:///src/presentation/components/SprintModal.vue) y [`ProductSprintsView.vue`](file:///src/presentation/views/ProductSprintsView.vue)
- **Limpieza de Cabecera y Badges en [`SprintModal.vue`](file:///src/presentation/components/SprintModal.vue)**:
  - Se eliminó el texto secundario `"Opcional · Hidrata los 8 KPIs al instante"` de la cabecera del Dropzone y se retiró únicamente el badge `"LZW listo para Ir al Sprint"`, conservando intactos los badges dinámicos reales (`tareas listas`, `% avance` y `columnas dinámicas`).
- **Extracción Directa de Título y Fechas desde la Columna `'Sprints'` (#26)**:
  - Mediante `extractExactSprintsColumnString` + `parseClickUpSprintMetadata` (`CLICKUP_SPRINT_COLUMN_REGEX`), el modal toma el string exacto de la columna `'Sprints'` (ej. `[Sprint 9 - Backend (19/10-6/11)]`), separa **Nombre Base** (`"Sprint 9 - Backend"`), **Fecha de Inicio** (`"19/10"`) y **Fecha de Cierre** (`"6/11"`), asigna al input del nombre `"Sprint 9 - Backend (19/10 al 6/11)"` y convierte ambas fechas agregando el año actual en objetos `Date` válidos para autocompletar `FECHA INICIO` y `FECHA CIERRE`.
- **Renderizado Condicional de Botones en [`ProductSprintsView.vue`](file:///src/presentation/views/ProductSprintsView.vue)**:
  - Cuando `sprints.length === 0`: se oculta el botón superior derecho `+ Nuevo Sprint` y se muestra únicamente el Empty State central con el botón `+ Crear Sprint`.
  - Cuando `sprints.length > 0`: se oculta el Empty State central y se muestra únicamente el botón `+ Nuevo Sprint` arriba a la derecha.

### 7.49. Auditoría y Refactorización de Métricas Ágiles: Parser Verbal de Fechas, Vocabulario Canónico y Resiliencia Estadística (Pasos 1, 2 y 3)
- **Paso 1: Parser Verbal Robusto de Fechas ClickUp ([`src/domain/schema/dateResolutionPolicy.js`](file:///src/domain/schema/dateResolutionPolicy.js))**:
  - Resuelve cadenas verbales completas en inglés con días de semana (`Thursday, October 22nd 2026`), sufijos ordinales (`1st`, `2nd`, `3rd`, `4th`, `22nd`), reloj de 12 horas con am/pm y desplazamiento de zona horaria (`-04:00`).
  - Normaliza fechas puras sin hora (`Start Date`) a la medianoche local para preservar cálculos calendario estables.
  - Implementa nulidad estricta (`calculateExactDiffInDays` / `calculateDiffInDays` retornan `null` ante fechas inválidas, ausentes o cronología invertida `fin < inicio`), erradicando valores artificiales en `0`.
  - Fija la fecha ancla de exportación del CSV (`resolveDatasetExportAnchorDate`) para cálculos reproducibles de antigüedad en tickets no finalizados.
- **Paso 2: Vocabulario Unificado de Estados y Separación de Épicas ([`src/domain/schema/clickupStatusVocabulary.js`](file:///src/domain/schema/clickupStatusVocabulary.js))**:
  - **Fuente Única de Verdad**: 9 etapas canónicas (`FLOW_STAGE_KEYS`, `CLICKUP_FLOW_STAGE_CATALOG`) con tokens cromáticos ejecutivos libres de morados.
  - **Integración de Estados Clave**: `'pr aprobado'` (revisión aprobada aguardando pase manual a QA), `'listo para qa'` (cola de espera QA) y `'pausado'` (trabajo suspendido) poseen etapas dedicadas y jamás caen en Backlog ni inflan tareas aprobadas.
  - **Entrega Ratificada**: `'aprobado'` es el único estado que acredita entrega final a producción (`isProductionDeliveredStatus`).
  - **Separación de Épicas**: Las tareas con `Task Type === 'Milestone'` se tratan estrictamente como Épicas (`isEpicMilestoneTask: true`) y se excluyen de los conteos y tiempos de entrega unitarios de Historias de Usuario (`USER_STORY`) y Tareas (`TASK`).
- **Paso 3: Blindaje Estadístico, Mediana Estricta y Detección de Muestra No Fidedigna ([`CoreAgileMetricsCalculatorPart1.js`](file:///src/application/metrics/CoreAgileMetricsCalculatorPart1.js), [`CoreAgileMetricsCalculatorPart2.js`](file:///src/application/metrics/CoreAgileMetricsCalculatorPart2.js), [`MetricsEngineOrchestrator.js`](file:///src/application/metrics/MetricsEngineOrchestrator.js), [`SprintMetricsView.vue`](file:///src/presentation/views/SprintMetricsView.vue))**:
  - **Eliminación del Salto a 536+ Horas en KPI 04 (Fricción de Revisiones)**:
    - Se eliminó el fallback que sustituía la retención de MR por el ciclo de vida completo de la tarea (`Start Date -> Date Done`). Si `'Fecha de Fin (DES)'` está vacía en el CSV, la retención es `null` y no se inventan horas.
    - Se excluyen las Épicas (`Milestone`) de la retención de código individual.
    - **Política de Representatividad Muestral (`dataReliability`)**: Cuando la columna `'Aprobador MR (users)'` carece de registros suficientes (< 5 tareas o < 20% de cobertura), el sistema cataloga la muestra como `LOW_CONFIDENCE` (`● MUESTRA NO FIDEDIGNA`), muestra `—` en horas y no dispara falsas alarmas de SLA.
    - **Visibilidad Real del Pipeline de PR**: Mapea directamente los tickets en flujo de revisión según los estados de ClickUp (`prPipelineSummary`: 14 tickets en flujo de PR, 12 PR aprobado y 2 en revisión).
  - **Uso de Medianas Estrictas en KPIs 01, 02, 04, 07 y 08**: Emplea `medianDays`, `medianResolutionDays`, `medianRetentionHours`, `medianGapDays` y `medianQueueDays` para inmunizar las métricas ejecutivas frente a valores atípicos y columnas parcialmente vacías.

### 7.50. Sistema Integral de Auditoría e Incongruencias ClickUp, 9 KPIs en 3 Bloques, Colapsadores y Trazabilidad de Rutas

Para garantizar la máxima confiabilidad operativa y resolver la presencia de tareas no pertenecientes al Sprint (rollovers, tareas archivadas, subtareas huérfanas o tickets sin sprint asignado en ClickUp), se implementó un motor de auditoría exhaustiva no destructivo junto con una renovación visual completa de la hoja del Sprint ([`SprintMetricsView.vue`](file:///src/presentation/views/SprintMetricsView.vue)):

```mermaid
flowchart TD
    CSV["Archivo CSV Exportado de ClickUp"] --> MODA["Detección Moda de Sprint Objetivo (Soporte Rollover 'Sprint 7, Sprint 8')"]
    MODA --> DIAG["diagnoseSprintRowScope (taskHierarchy.js)"]
    
    DIAG -->|row.isOfficialSprintTask === true| OFF["officialRows (Dataset Oficial del Sprint)"]
    DIAG -->|row.isOfficialSprintTask === false| INC["incongruentRows (Tareas con Incongruencia Etiquetadas)"]
    
    OFF --> KPI8["Cálculo de los 8 KPIs Oficiales (01 al 08)\n(Velocidad, Calidad, Fricción sin Distorsión)"]
    
    OFF & INC --> KPI9["KPI 09: Data Inconclusa / Incongruencias ClickUp\n(Total, % Relativo, Desglose por Causa)"]
    OFF & INC --> TRACE["Tabla de Trazabilidad Unificada (11 Columnas)\n(Filtros: Todas | Solo Oficiales | Solo Inconclusas)"]
    OFF & INC --> DEVS["Fichas de Desarrollador\n(Métricas Oficiales + Bloque 'X Inconclusas / Fuera de Sprint')"]
    INC --> AUDITBOX["Caja Ejecutiva de Incongruencias con Drag & Drop\n(Task ID, Assignee, Causa, Ruta Space ➔ Folder ➔ List)"]
```

#### 1. Detección Inteligente del Sprint Objetivo y Soporte Multi-Sprint / Rollover
- **Soporte de Rollover ([`src/domain/schema/clickupSchemaConstants.js`](file:///src/domain/schema/clickupSchemaConstants.js))**: La función `extractSprintNameFromClickUpRows(rows)` analiza todas las filas y divide los valores de la columna `Sprints` delimitados por comas (ej. `"Sprint 7, Sprint 8"`).
- **Moda Estadística con Desempate Jerárquico**: Identifica el sprint de mayor concurrencia en el archivo. En caso de empate en frecuencia entre dos sprints, prioriza automáticamente el número ordinal más alto (ej. `Sprint 8` sobre `Sprint 7`).

#### 2. Ingesta No Destructiva y Diagnóstico de Filas ([`src/domain/schema/taskHierarchy.js`](file:///src/domain/schema/taskHierarchy.js), [`src/infrastructure/csv/CsvIngestionAdapter.js`](file:///src/infrastructure/csv/CsvIngestionAdapter.js))
- En lugar de descartar silenciosamente las filas que no encajan en el sprint, el motor preserva el 100% de los datos y enriquece cada registro con atributos de auditoría:
  - `row.isOfficialSprintTask`: Booleano estricto (`true` si contiene el token del sprint objetivo en `Sprints`, o coincide en `List`/`Folder`, o es subtarea de una historia válida y no está archivada; `false` en caso contrario).
  - `row.incongruenceType`: Tipificación canónica del motivo de exclusión:
    1. `'TAREA_ARCHIVADA'`: Si la columna `Archived` es afirmativa.
    2. `'OTRO_SPRINT'`: Si tiene explícitamente asignado otro sprint que no contiene al objetivo.
    3. `'SUBTAREA_HUERFANA'`: Si posee `Parent ID` pero su tarea padre no existe en el CSV o carece de sprint, y la subtarea no declara sprint propio.
    4. `'SIN_SPRINT_ASIGNADO'`: Si `Sprints` está vacío y la tarea reside en Backlog o listas generales.
  - `row.incongruenceLabel`: Etiqueta legible en español para el usuario (`"Sin Sprint en ClickUp"`, `"Subtarea Huérfana"`, `"De otro Sprint"`, `"Tarea Archivada"`).
  - `row.clickupPath`: Ruta jerárquica formateada `Space ➔ Folder ➔ List` obtenida de las columnas de ClickUp para que los líderes técnicos y desarrolladores corrijan la ubicación del ticket de inmediato.

#### 3. Partición de Datos y Nuevo KPI 09 ([`CoreAgileMetricsCalculatorPart1.js`](file:///src/application/metrics/CoreAgileMetricsCalculatorPart1.js), [`MetricsEngineOrchestrator.js`](file:///src/application/metrics/MetricsEngineOrchestrator.js))
- **Aislamiento de KPIs 01 al 08**: Se calculan estrictamente sobre `officialRows` para que la velocidad, el lead time, la tasa de retrabajo y el flujo de PR reflejen únicamente el trabajo comprometido del sprint.
- **KPI 09: Data Inconclusa / Incongruencias ClickUp**:
  - Función `calculateAdv09IncongruenceMetrics(safeRows)`.
  - Mide el volumen total de tareas incongruentes y el porcentaje respecto al total de filas exportadas.
  - Desglosa el conteo por causa (`unassignedCount`, `orphanCount`, `otherSprintCount`, `archivedCount`).
  - Semáforo cromático: Verde esmeralda (`EXCELLENT`, 0 incongruencias), Ámbar (`WARNING`, 1 a 3 incongruencias o < 5%), Coral/Rojo (`CRITICAL`, > 3 incongruencias o ≥ 5%).

#### 4. Caja Ejecutiva de Incongruencias del Sprint ([`SprintMetricsView.vue`](file:///src/presentation/views/SprintMetricsView.vue))
- Panel interactivo colapsable y arrastrable (manija `⠿`), situado en la misma vista de métricas.
- Expone la lista detallada de tareas inconclusas con:
  - Enlace directo a ClickUp (`https://app.clickup.com/t/{taskId}`).
  - Nombre del ticket, Assignee, badge cromático de causa y ruta completa `Space ➔ Folder ➔ List`.
  - Paginación integrada para grandes volúmenes de incidencias.

#### 5. Integración en Fichas de Desarrollador ([`SprintDeveloperCardsSection.vue`](file:///src/presentation/components/sprints/SprintDeveloperCardsSection.vue))
- Cada desarrollador mantiene sus métricas de rendimiento basadas en tareas oficiales.
- Si el desarrollador posee tareas asignadas con incongruencia en el CSV, la tarjeta muestra una alerta visual destacada `⚠️ X Inconclusa(s) / Fuera de Sprint`.
- Al desplegar el acordeón interno, lista las tareas afectadas con su motivo y su ruta de carpetas (`Folder ➔ List`) para corrección autónoma.

#### 6. Tabla de Trazabilidad con 11 Columnas y Filtros Rápidos ([`SprintTraceabilityTableSection.vue`](file:///src/presentation/components/sprints/SprintTraceabilityTableSection.vue))
- Se incorporó la columna **HIGIENE / RUTA CLICKUP**, mostrando el badge verde `✅ Oficial del Sprint` o el badge de alerta ámbar/coral con la causa y la ruta ClickUp.
- Píldoras de filtrado instantáneo en la cabecera:
  - `Todas`: Muestra el dataset íntegro exportado.
  - `✅ Solo Oficiales`: Filtra exclusivamente las tareas que computan para los KPIs 01 al 08.
  - `⚠️ Solo Inconclusas`: Aísla las tareas que requieren subsanación en ClickUp.

#### 7. Organización Visual: 3 Bloques de 3 KPIs, Doble Nivel de Colapsadores y Drag & Drop
- **Estructura Matricial**:
  - **Bloque 1 (KPIs 1 al 3)**: *Cumplimiento y Velocidad de Entrega* (KPI 01, KPI 02, KPI 03).
  - **Bloque 2 (KPIs 4 al 6)**: *Eficiencia y Flujo de Calidad* (KPI 04, KPI 05, KPI 06).
  - **Bloque 3 (KPIs 7 al 9)**: *Fricción, Retrabajo y Diagnóstico* (KPI 07, KPI 08, KPI 09).
- **Colapsadores de Grupo por Bloque**: Cada bloque de 3 KPIs posee una barra de cabecera con botón colapsador (`−` / `+`) idéntico al estilo de las secciones de Usuarios y Auditoría.
- **Colapsadores Individuales en KPIs**: Cada tarjeta dispone de su propio botón colapsador para conmutar a modo compacto sin perder de vista el valor principal.
- **Soporte Drag & Drop (`⠿`)**: Cada tarjeta de KPI y la caja de incongruencias incluyen una manija táctil que permite reordenar dinámicamente los elementos en la pantalla.
- **Regla Estricta Libre de Morados**: Paleta cromática ejecutiva compuesta por Ámbar (`#F59E0B`), Coral (`#EF4444`), Cian (`#0EA5E9`), Verde Esmeralda (`#10B981`) y Neutros Oscuros (`#0F172A`, `#1E293B`, `#334155`).

### 7.51. Aislamiento Total en Memoria de Ingesta CSV y Prevención de Contaminación Cruzada de Estados y Filtros

Para evitar la contaminación de estado en memoria al alternar entre Sprints o Células Técnicas (ej. pasar del Sprint 8 al Sprint 9 o a Blockchain), se implementó un protocolo de purga automatizada y desacoplada que garantiza que ningún diccionario de usuarios, caché LRU o estructura global persista entre cargas de archivos CSV:

```mermaid
flowchart TD
    NEWCSV["Carga de Nuevo Archivo CSV (UI / Worker / Modal)"] --> RESET["resetGlobalIngestionState() (CsvIngestionAdapter.js)"]
    
    subgraph PURGA["Ejecución de Hooks de Limpieza Automatizados"]
        RESET --> H1["useSchemaCatalogStore.resetAllIngestionCaches()\n(Vacía datasetLruCache, sprintsDatasetMap y catálogo)"]
        RESET --> H2["useDynamicMetricsStore.resetAllDynamicMetricsCaches()\n(Limpia sprintMetricsLruCache, recetas y métricas activas)"]
        RESET --> H3["usersStore: Aislamiento por AreaId\n(Elimina bucle en listener y desvinculación cruzada)"]
        RESET --> H4["SprintTraceabilityTableSection & DeveloperCards\n(Reseteo de filtros seleccionados a 'all' y elimina 'Sprint 8' fallback)"]
    end
    
    PURGA --> PARSE["parseAndPruneCsv() / reconcileWeeklyCsvUpdate()"]
    PARSE --> CLEAN["Dataset Fresco, Puro e Inmune a Contaminación Cruzada"]
```

#### 1. Orquestador de Purga Centralizado ([`CsvIngestionAdapter.js`](file:///src/infrastructure/csv/CsvIngestionAdapter.js))
- **Registro Desacoplado de Hooks (`registerIngestionResetHook`)**: Permite a los módulos del cliente y del Worker registrar sus propias subrutinas de reinicio de memoria sin acoplamientos circulares.
- **Invocación Obligatoria y Automatizada (`resetGlobalIngestionState`)**: Se ejecuta de forma mandataria al comienzo de `parseAndPruneCsv` y `reconcileAndMergeWeeklyCsvRows` antes de procesar cualquier fila o cabecera.
- **Liberación de Maps Temporales**: Los diccionarios y conjuntos de conciliación (`previousMap`, `resultMap`, `processedKeys`) se purgan explícitamente (`.clear()`) al concluir el ciclo.

#### 2. Reinicio de Stores de Esquema y Métricas ([`useSchemaCatalogStore.js`](file:///src/state/useSchemaCatalogStore.js), [`useDynamicMetricsStore.js`](file:///src/state/useDynamicMetricsStore.js))
- **Acciones Nativas de Reseteo**: Se incorporaron `resetAllIngestionCaches()` y `resetAllDynamicMetricsCaches()`.
- **Inmunidad a Cruces de Sprints**: Al iniciar una nueva ingesta, `sprintsDatasetMap`, `datasetLruCache`, `sprintMetricsLruCache` y las referencias `shallowRef` activas se restablecen a cero, impidiendo que datos de ciclos previos alimenten las vistas del nuevo sprint.

#### 3. Aislamiento en el Roster de Usuarios y Eliminación de Bucles ([`usersStore.js`](file:///src/presentation/stores/usersStore.js))
- **Remoción del Bucle en el Listener de Firestore**: Se eliminó la invocación automática de `syncAllSprintsWithDatasets()` dentro de la suscripción reactiva de usuarios, erradicando re-hidrataciones infinitas en segundo plano.
- **Aislamiento por Célula Técnica (`areaId`)**: La sincronización de desarrolladores desde el CSV solo vincula usuarios que correspondan al producto o área técnica activa, impidiendo que desarrolladores de una célula (ej. Blockchain) se mezclen con el sprint de otra célula.

#### 4. Reseteo Reactivo de Filtros en Componentes de Presentación ([`SprintMetricsView.vue`](file:///src/presentation/views/SprintMetricsView.vue), [`SprintTraceabilityTableSection.vue`](file:///src/presentation/components/sprints/SprintTraceabilityTableSection.vue), [`SprintDeveloperCardsSection.vue`](file:///src/presentation/components/sprints/SprintDeveloperCardsSection.vue))
- **Detección de Cambio de Ruta**: En `SprintMetricsView.vue`, el cambio de parámetros de URL (`productId` / `sprintId`) desencadena la purga del estado previo antes de iniciar la hidratación del nuevo ciclo.
- **Reseteo de Filtros en la Grilla**: La tabla de trazabilidad vigila reactivamente `props.rows` y las opciones de desarrolladores; si se carga un nuevo corte, los filtros de desarrollador, tipo e higiene se reajustan automáticamente a `'all'`.
- **Erradicación del Fallback 'Sprint 8'**: Se eliminó el valor por defecto que forzaba `'Sprint 8'` en `SprintDeveloperCardsSection.vue` cuando el nombre del ciclo aún no había cargado, protegiendo las tarjetas de falsas pre-siembras.

---

### 7.30. Lanzamiento Oficial Versión 2.0.0 (Producción y Gobernanza Avanzada)
- **Migración Integral a Entorno Oficial `metricasv2`**:
  - Transición completa y despliegue del entorno productivo oficial en Google Cloud Firestore, Firebase Authentication y Firebase Hosting bajo el identificador de proyecto `metricasv2`.
  - Configuración modular desacoplada mediante [`src/firebase.js`](file:///src/firebase.js) y [`src/infrastructure/firebase/config.js`](file:///src/infrastructure/firebase/config.js) sincronizados con el archivo de despliegue oficial [`.firebaserc`](file:///src/.firebaserc).
- **Identificación Corporativa Global v 1.0.0**:
  - Actualización de la firma institucional y control de versiones a **`Epic Technology Developers, C.A v 1.0.0`** en todos los pies de página globales, menú lateral colapsable (`Sidebar.vue`) y vistas principales del sistema.
- **Rediseño Ejecutivo del Panel Multigráfico del Sprint (`SprintChartsDropdownSection.vue`)**:
  - Reorganización visual y estructurada en 5 vistas gráficas interactivas ejecutivas: Panorama General del Sprint (Dona Principal), Carga y Participación por Desarrollador, Distribución de Complejidad y Valor, Distribución de Calidad y Bugs, y Avance Temporal frente a Épicas Contenedoras.
  - Consumo directo y optimizado de la data procesada por `MetricsEngineOrchestrator.js` sin alterar las fórmulas ni métricas base.
- **Validación Manual de Cuentas Corporativas por Administrador**:
  - Incorporación en el padrón protegido por PIN (`RegisteredUsersView.vue`) de la acción administrativa **`[🛡️ Validar Correo y Autorizar Acceso]`**.
  - Permite a los administradores activar de forma inmediata a colaboradores cuyo correo de verificación presente demoras o caiga en spam en servidores de correo corporativo, actualizando la ficha en Firestore e integrando el bypass directo en `FirebaseAuthAdapter.js`.
- **Motor Anti-Duplicados Global de Desarrolladores en Carga Multiciclo**:
  - Erradicación de duplicación de perfiles al procesar múltiples CSVs entre distintos productos y sprints en `usersStore.js`.
  - Búsqueda global por identidad única (`normalizePersonName`), acumulación de historial en `assignedSprints` y deduplicación reactiva en tiempo real al sincronizar con Cloud Firestore.
- **Regla Estricta de Cajas y Acordeones Colapsados por Defecto (`SprintMetricsView.vue`)**:
  - Al acceder a cualquier sprint desde cualquier proyecto o portafolio, todas las secciones analíticas (Bloque 1, Bloque 2, Bloque 3, Detalles en Gráficos, Detalle y Carga por Desarrollador y Trazabilidad ClickUp) inician obligatoriamente **plegadas y colapsadas por defecto** (`ref(false)`).
  - La interfaz se despliega a voluntad del usuario mediante interacción directa con cada encabezado con botón desplegable (`▾`), optimizando el rendimiento visual y ofreciendo una vista ejecutiva limpia y compacta.
  - Sincronización en el vigilante de rutas (`route.params`) para garantizar que al alternar entre sprints o proyectos, todas las cajas se restablezcan automáticamente a su estado cerrado inicial.

---

### 7.31. Refactorización Ejecutiva de Gráficos de Sprint: Dona Imponente y Torta de Asignación Compacta
- **Gráfica 1: Panorama General del Sprint (Dona Imponente + Tarjetas con Micro-Barras)**:
  - **Estabilidad del Centro Dinámico**: Eliminación de saltos visuales y jitter de layout al fijar dimensiones exactas del contenedor central (`w-28 h-28`), alturas de línea fijas (`h-8` y `h-4`) y animación fluida con `<transition name="fade" mode="out-in">` con fundido de opacidad y sutil escalado (`scale(0.95)` a `scale(1.05)`).
  - **Sectores SVG Polares de Alta Definición**: Erradicación de extremos redondeados (`stroke-linecap="round"`) que distorsionaban proporciones y solapaban colores; reemplazados por arcos vectoriales precisos delimitados por separadores oscuros de 2.5px (`stroke="#171a22"`).
  - **Efecto Hover "Pop-Out" Dinámico**: Al interactuar con cada sector, este se desplaza 5px radialmente hacia afuera en su ángulo polar (`transform: translate(popX, popY)`), emite un resplandor neón coloreado (`drop-shadow`) y atenúa los sectores inactivos al 35% de opacidad para máximo enfoque.
  - **4 Tarjetas de Estado con Micro-Barras de Progreso**: Sustitución de botones planos por tarjetas analíticas enriquecidas que muestran indicador luminoso, nombre de estado, conteo de HUs, badge porcentual, micro-barra de proporción y badge contextual (`Completadas`, `En Validación`, `Impedimento`, `Pendiente`).
  - **Sincronización Bidireccional**: Pasar el cursor por cualquier tarjeta de estado activa el pop-out y glow del sector correspondiente en la dona y viceversa.
- **Gráfica 2: Carga y Participación por Desarrollador (Torta Multipolar + Lista Compacta)**:
  - **Reducción Drástica de Altura del Modal**: Se transformó la lista vertical de desarrolladores (que generaba más de 1.200px de scroll vertical cuando el equipo superaba los 10 integrantes) en una **Torta / Dona SVG interactiva** combinada con un panel de lista con scrollbar fino (`custom-dev-scrollbar`), reduciendo la altura total a solo **~420px**.
  - **Equilibrio Estético y Proporcional**: Al reducir la altura de la Gráfica 2, la Gráfica 1 adyacente mantiene un equilibrio perfecto de altura en paralelo (`lg:col-span-5` vs `lg:col-span-7`), eliminando vacíos negros o estiramientos desproporcionados.
  - **Paleta Cromática Cyberpunk de 12 Colores**: Sistema de asignación de colores vibrantes para hasta 12 integrantes en paralelo (`#00E5FF`, `#A855F7`, `#EC4899`, `#3B82F6`, `#10B981`, etc.) con gris pizarra (`#64748B`) asignado a entregables sin asignar (`Sin asignar`).
  - **Centro Dinámico de Asignación**: Muestra en reposo el consolidado (`HUs Asignadas` y cantidad de desarrolladores activos), y en hover el nombre del desarrollador, total de historias asignadas, porcentaje de carga y entregas aprobadas.

---

### 7.32. Blindaje de Lectura Local de Bugs y Clasificación Semántica de Incidencias
- **Normalización Exhaustiva de Tipos de Defecto (`clickupStatusVocabulary.js`)**:
  - Homologación de la función de dominio `isBugTask(row)` para identificar con precisión cualquier variante reportada por ClickUp: `Defecto`, `Bug`, `Error`, `Incidencia`, `Issue`, `Fallo`, `Fix` y `Hotfix`.
  - Tratamiento estricto para evitar falsos positivos derivados de Épicas (`Milestone`), subtareas estructurales o tareas documentales.
- **Métricas de Calidad y Defectos de Alta Fidelidad en KPI 02**:
  - Diferenciación exacta entre bugs resueltos (`isProductionDeliveredStatus` / `aprobado`) y bugs abiertos/activos en fases previas (`por hacer`, `en progreso`, `en revision`, `en qa`, `rechazado`).
  - Cálculo fiable del porcentaje de resolución y tasa de defectos sobre el total de entregables, previniendo divisiones por cero o valores `NaN`.
- **Integración con Gráfica 4 (Distribución de Bugs y Calidad)**:
  - Consumo directo del dataset de bugs clasificados para renderizar el desglose porcentual, estado de criticidad y ratio de resolución dentro del panel multigráfico.

---

### 7.33. Estandarización de Vista Compacta y Colapso Inicial Total en Dashboard de KPIs
- **Carga Limpia y Foco Ejecutivo (`SprintMetricsView.vue`)**:
  - Al ingresar a cualquier sprint, todos los contenedores analíticos inician **100% plegados y colapsados por defecto** (`ref(false)`):
    - `isKpiGroup1Open = false`: Bloque 1 (Velocidad, Calidad y Avance de Historias - KPIs 01 a 03).
    - `isKpiGroup2Open = false`: Bloque 2 (Flujo Técnico, Plataformas y Rechazos QA - KPIs 04 a 06).
    - `isKpiGroup3Open = false`: Bloque 3 (Carga de Validación, Tiempos de Espera e Higiene de Datos - KPIs 07 a 09).
    - `isChartsDropdownOpen = false`: Panel Multigráfico del Sprint (5 vistas SVG).
    - `isDevelopersDropdownOpen = false`: Carga de Trabajo y Rendimiento por Desarrollador.
    - `isTasksDropdownOpen = false`: Detalle de Historias y Trazabilidad ClickUp.
    - `isIncongruencesBoxOpen = false`: Caja de Incongruencias ClickUp (KPI 09).
- **Colapsadores Individuales por Tarjeta de KPI**:
  - Cada tarjeta de KPI cuenta con su control de colapso individual persistido (`collapsedKpiCards`), permitiendo transformar cualquier métrica en un resumen de una sola línea con su guarismo principal.
- **Drag & Drop con Auto-Scroll Vertical Continuo**:
  - Persistencia del orden de tarjetas en `localStorage` (`epic_sprint_kpi_order_v1`) y soporte para auto-desplazamiento suave al arrastrar una tarjeta hacia los bordes superior o inferior de la ventana.

---

### 7.34. Homologación de Enlaces Directos a ClickUp y Sanitización de Textos con Corchetes
- **Workspace ID Corporativo Oficial (`90131576816`)**:
  - Estandarización en `CsvIngestionAdapter.js` de la constante `CLICKUP_DEFAULT_WORKSPACE_ID = '90131576816'` y la URL canónica `https://app.clickup.com/t/90131576816/`.
  - Construcción unificada del enlace `clickupUrl` mediante `buildClickUpTaskUrl(taskId)` en todas las tablas, modales de auditoría de KPIs y listas de tareas del sistema, garantizando apertura directa en el workspace institucional sin errores de enrutamiento.
- **Sanitización de Corchetes Residuales en ClickUp (`cleanBracketedClickUpText`)**:
  - Eliminación automática de corchetes envolventes o duplicados generados por ClickUp en campos como `Assignee`, `Aprobador MR (users)`, `Created By` y `Sprints`.
- **Aislamiento e Inmunidad de Memoria en Cargas Sucesivas**:
  - Implementación de `registerIngestionResetHook` y `resetGlobalIngestionState` para purgar diccionarios de usuarios, cachés de tags y mapas de IDs en cada nueva ingesta de CSV, evitando contaminación cruzada entre cortes semanales.

---

### 7.35. Panel Multigráfico del Sprint en 5 Vistas SVG Nativas y Auditoría Profunda
- **Evolución Integral de `SprintChartsDropdownSection.vue`**:
  - Transformación del antiguo acordeón en un panel ejecutivo de **5 Gráficas Globales Vectoriales SVG nativas** acopladas a Tailwind CSS (0ms de latencia, cero dependencias pesadas de canvas):
    1. **Gráfica 1 (Panorama General del Sprint)**: Dona SVG de alta fidelidad con sectores polares de precisión, efecto hover "pop-out" (desplazamiento radial de 5px con resplandor neón), centro dinámico estabilizado con `<transition name="fade">` y 4 tarjetas analíticas de estado con micro-barras sincronizadas bidireccionalmente.
    2. **Gráfica 2 (Carga y Participación por Desarrollador)**: Dona multipolar interactiva con lista compacta de scroll fino (`custom-dev-scrollbar`), optimizada a ~420px de altura para mantener perfecta simetría horizontal con la Gráfica 1.
    3. **Gráfica 3 (Distribución de Complejidad y Esfuerzo de Valor)**: Representación de barras vectoriales por nivel de complejidad (`Baja`, `Media`, `Alta`, `Sin Asignar`) con leyenda analítica inferior.
    4. **Gráfica 4 (Distribución de Bugs y Calidad)**: Segunda dona analítica con ratio de resolución, conteo de bugs abiertos vs. resueltos y categorización de incidencias.
    5. **Gráfica 5 (Avance Temporal y Estado de Cierre del Sprint)**: Discriminación matemática estricta entre Entregables de Valor (Historias de Usuario y Épicas Huérfanas medidas como entregables de valor en KPI) frente a Épicas Contenedoras puramente estructurales (`containerEpicRows`).
- **Selector de Herramientas de Auditoría Profunda**:
  - Interruptor (*Toggle*) complementario para alternar entre la vista de **Pipeline Lineal de Ingeniería** (Revisión técnica ➔ PR aprobado ➔ Cola QA ➔ Pruebas QA ➔ Aprobado) y la **Matriz de Cruce** de estado frente a asignación.

---

### 7.36. Rediseño Ejecutivo y Escalera Descendente en "Carga de Trabajo por Desarrollador"
- **Desacoplamiento Estricto entre Carga de Trabajo y Porcentaje de Avance**:
  - En versiones anteriores, la gráfica de cápsulas verticales exhibía en el guarismo superior y en el relleno verde el `% Terminado` individual (`completionPct`), produciendo una apariencia visual desordenada y contra-intuitiva (`27% -> 10% -> 17% -> 40%`) en una sección concebida para evaluar la carga de trabajo asignada.
  - Se rediseñó la experiencia analítica en `SprintDeveloperCardsSection.vue` y `developerOrdering.js` alineando títulos, leyendas y métricas con el volumen de esfuerzo:
    - **Título**: `"Carga de Trabajo por Desarrollador"`.
    - **Subtítulo**: *"Mide la distribución de carga operativa del sprint por desarrollador (ordenada de mayor a menor volumen de entregables asignados)."*.
    - **Badge Superior**: `"Distribución de Carga (%)"`.
    - **Leyenda**: `● Verde: % de Carga sobre el Equipo · Gris: Capacidad Máxima de Referencia`.
- **Escalera Visual Descendente Perfecta de Izquierda a Derecha**:
  - **Métrica Superior (`workloadSharePct`)**: Para cada integrante real se calcula de forma reactiva su participación sobre el total de entregables asignados al equipo (`Math.round((dev.totalTasks / totalTeamAssignedTasks) * 100)`), garantizando una progresión decreciente continua y sin saltos incongruentes.
  - **Cápsula Gris de Referencia Homogénea**: Contenedor vertical gris fijado al 100% de altura en base a `maxDeveloperTasks` (determinado exclusivamente entre desarrolladores con nombre), eliminando distorsiones provocadas por tareas huérfanas masivas.
  - **Relleno Verde Proporcional**: Barra interior esmeralda escalada a `(dev.totalTasks / maxDeveloperTasks) * 100%`.
  - **Desempate Determinista**: Mayor cantidad de entregables ➔ mayor `% Terminado` en caso de empate ➔ orden alfabético.
  - **Eliminación del Drag & Drop Manual**: Se retiraron los controladores de arrastre manual en este bloque para salvaguardar la regla maestra de ordenamiento automático por carga en todos los sprints del portafolio.

---

### 7.37. Diseño de Alerta de Gestión Amarilla para Entregables Sin Asignar
- **Aislamiento Visual y Posición Fija al Final**:
  - Los entregables que carecen de responsable asignado en ClickUp se agrupan bajo `"Sin asignar"`, situándose obligatoriamente en la **última posición** (extrema derecha de la gráfica y última tarjeta de la grilla), sin importar si su volumen supera al de los desarrolladores reales.
- **Tratamiento Gráfico de Advertencia de Gestión**:
  - **Separador Vertical Punteado**: Línea divisoria discreta (`border-l border-dashed border-amber-500/30 pl-4`) que aísla visualmente a `"Sin asignar"` del resto del equipo.
  - **Altura Visual Controlada**: Cápsula vertical restringida al 65% de altura máxima con fondo translúcido ámbar (`bg-amber-500/15`) y borde discontinuo (`border-dashed border-amber-400/60`).
  - **Badge de Advertencia**: Indicador `⚠️ [Total]` en ámbar brillante (#FBBF24) en reemplazo de guarismos porcentuales incongruentes.
  - **Avatar de Alerta**: Círculo inferior con ícono de advertencia (`AlertTriangle`) sobre fondo ámbar.
  - **Tarjeta Individual**: Encabezado con badge `⚠️ Alerta de Gestión: Tareas Huérfanas`, botón directo `Verificar Asignación en ClickUp ↗` y desglose de tickets huérfanos para auditoría inmediata.

---

### 7.38. Re-Hidratación Dinámica en Caliente y Control de Caché Derivada No Destructivo (CACHE_VERSION 2026-11-14.2)
- **Fin a la Dependencia de Re-subida de Archivos CSV**:
  - Anteriormente, al refactorizar reglas de negocio, heurísticas de bugs o lógicas de ordenamiento, los sprints previamente guardados en `localStorage`/Firestore mostraban métricas congeladas en caché, obligando al usuario a borrar y re-cargar los archivos CSV.
- **Re-Procesamiento en Caliente al Montar Sprints (`reprocessStoredSprintRows`)**:
  - En `CsvIngestionAdapter.js`, `taskHierarchy.js`, `sprintsStore.js` y `SprintMetricsView.vue`, se implementó una rutina que toma las filas crudas almacenadas, purga propiedades sintéticas obsoletas (`isBug`, `isSubtask`, `isMilestone`) y re-ejecuta en memoria `classifyClickUpTaskType`, reconstruyendo jerarquías, clasificaciones y contadores de KPIs en tiempo real al ingresar al sprint o pulsar `F5`.
- **Versionado Automático y Purga Selectiva (`cacheVersion.js`)**:
  - Incorporación de `CACHE_VERSION = '2026-11-14.2'` con inicialización al arranque de la SPA (`initCacheVersionControl()`).
  - Purga selectiva de índices derivados y catálogos sintéticos al detectar cambios de versión sin tocar credenciales de usuario, portafolios ni datasets de sprints.
  - **Herramienta "Refrescar Caché DEV" en Sidebar**: Botón administrativo no destructivo que ejecuta `flushDerivedCachesNow()`, recargando de inmediato la aplicación con las reglas vigentes de código.

---

### 7.39. Ingesta Resiliente de CSV: Autocompletado de Respaldo por Nombre de Archivo
- **Mitigación de Exportaciones ClickUp sin Columna "Sprints" (#26)**:
  - En sprints de productos como *App Mobile*, las exportaciones de ClickUp en ocasiones carecen de la columna `#26` (`Sprints`), omitiendo la etiqueta de sprint explícita (`Sin etiqueta explícita en columna Sprints (#26)`). Esto dejaba el campo de nombre del sprint vacío y bloqueaba el botón de acción principal `Ir al Sprint →`.
- **Extractor Inteligente de Respaldo (`buildFallbackSprintName`)**:
  - En `SprintModal.vue`, se implementó una heurística de saneamiento que analiza el nombre del archivo subido:
    - Remueve prefijos de marcas de tiempo en formato ISO generados por ClickUp (`YYYY-MM-DDTHH_MM_SS.sssZ_` o variantes con guiones bajos).
    - Remueve la extensión `.csv`.
    - Sanitiza espacios redundantes y caracteres especiales (ej. `2026-11-14T14_15_39.113Z Epic - Desarrollo De...csv` ➔ `Epic - Desarrollo De...`).
  - Asigna automáticamente dicho nombre limpio a `formData.name`, o en su defecto `Sprint - [Nombre del Portafolio]`.
  - Mantiene el campo 100% editable por el usuario y habilita de forma inmediata el botón **`Ir al Sprint →`**, permitiendo crear y navegar al sprint en 0ms sin fricciones operativas.

---

### 7.40. Validador Pre-Ingesta CSV en Modal Independiente de Alto Contraste
- **Detección Automática del Formato ClickUp (`csvIngestionValidator.js`)**:
  - Clasificación de exportaciones en `TODAS LAS COLUMNAS` ($\ge 25$ columnas) vs `SOLO COLUMNAS VISIBLES` ($< 25$ columnas), contabilizando cuántas columnas brutas corresponden a las 42 canónicas del esquema oficial.
- **Diseño Panorámico Widescreen 16:9 (`SprintModal.vue`)**:
  - Modal superpuesto amplio (`w-[96vw] max-w-[1660px] min-h-[82vh] max-h-[92vh]`) optimizado para monitores de escritorio con arquitectura de cero scroll vertical general.
  - Escala tipográfica agrandada de alta legibilidad (mínimo `text-sm`, erradicando tamaños diminutos como `text-[10px]` o `text-[11px]`).
  - Banda superior compacta con KPIs preliminares (`Filas Leídas`, `Bugs Detectados`, `HUs / Tareas`, `Épicas / Hitos`), badge de formato y detección automática del nombre del Sprint limpiando corchetes `[` `]`.
- **Matriz Funcional en 4 Columnas de Categorización**:
  - Mapeo organizado de los 15 campos operativos clave en 4 categorías: *Identidad y Clasificación*, *Pipeline y Flujo de Estados*, *Responsables y Gobernanza*, y *Calidad, Complejidad y Fechas*.
  - Chips semánticos de estado por campo: `🟢 Con datos`, `🟡 Columna presente pero vacía` y `🔴 Columna no incluida en este CSV`, reportando la tasa de ocupación real `(X/Total filas)`.
- **Acción Directa de Ingesta (`✓ Aceptar y Crear/Actualizar Sprint`)**:
  - Permite procesar el archivo, hidratar tareas, persistir el objeto `ingestionAudit` y guardar el Sprint en un solo clic sin necesidad de pasos intermedios.
- **Homologación Visual de Badges CSV**:
  - Estandarización de badges de formato CSV en tarjetas y modales con fondo translúcido, tipografía blanca en negrita (`font-bold font-mono text-white`) y borde blanco reforzado (`border-2 border-white bg-white/10`).

---

### 7.41. Laboratorio QA: Sistema de Comparación de Data según Tipo de CSV Descargado (Ventana Dividida 50% / 50%)
- **Selección Interfazada en Tarjetas de Sprint (`ProductSprintsView.vue`)**:
  - Casilla de selección compacta ubicada en la esquina superior izquierda de cada tarjeta (`✓ #1` y `✓ #2`).
  - Iluminación unificada en color rojo de alto contraste (`border-2 !border-rose-500 ring-2 ring-rose-500/70 bg-[#221319]/95 shadow-[0_0_34px_rgba(244,63,94,0.35)]`) para ambos Sprints seleccionados, manteniendo la columna derecha limpia para `Ir al Sprint →` y `Configurar Sprint` y el botón de acción `🧪 Comparativa (2/2)` en su estilo cian original.
  - **Atajo inteligente para 2 Sprints**: Si el portafolio tiene exactamente 2 Sprints cargados, al pulsar `🧪 Comparativa` se seleccionan automáticamente colocando `SOLO VISIBLES` a la izquierda (Parte 1) y `TODAS LAS COLUMNAS` a la derecha (Parte 2), abriendo el comparador directo.
- **Motor Analítico Puro en Memoria de Solo Lectura (`sprintParityComparator.js`)**:
  - Opera sobre clones en memoria (`loadSprintParitySnapshotReadOnly`) con **cero escrituras** en `localStorage` o Cloud Firestore y sin mutar stores globales.
  - Reutiliza directamente las fórmulas analíticas del core (`reprocessStoredSprintRows`, `runAllAdvancedMetrics`, `classifyClickUpTaskType`, `resolveClickUpStatusDescriptor`, `summarizeRowsByTaskType`).
  - Evalúa la paridad global en un semáforo de 3 estados:
    - `🟢 100% Paridad Funcional`: Métricas y clasificaciones idénticas.
    - `🟡 Variación Esperada`: Diferencias explicadas exclusivamente por metadatos ausentes en el CSV (ej. Tags, Fechas secundarias).
    - `🔴 Discrepancia en KPIs / Clasificación`: Incongruencias en conteos o asignación de categorías de tareas.
- **Modal Panorámico con Acordeones Desplegables y Jerarquía Tipográfica Estilizada (`SprintParityLabModal.vue`)**:
  - Vista sincronizada 50% / 50% Lado a Lado (`Parte 1` vs. `Parte 2`).
  - **Jerarquía tipográfica ligera y limpia**: Títulos de tarjetas, subtítulos y números de KPIs estilizados con pesos ligeros (`font-medium` y `font-normal`) y tonos suaves (`text-slate-300` y `text-slate-400`) sobre escala mínima `text-sm`, evitando números recargados o saturación de negritas.
  - **Siempre visible arriba**: Semáforo global, cabecera de ambos Sprints y el bloque completo de los **9 KPIs Calculados** con badges de variación `Δ Delta` y filtro `"Ver Solo Diferencias"` vs `"Ver Todos"`.
  - **Acordeones colapsables (cerrados por defecto)**:
    1. `1. Cobertura de Campos Operativos del CSV` (mostrando conteo de diferencias y ocupación exacta `X/Total filas`).
    2. `3. Distribución de Carga por Desarrollador` (con detalle de desarrolladores y variaciones en tareas, HUs, bugs o puntos limpios).
    3. `4. Desglose Paralelo de Tareas por Task ID` (alineadas por ID o título normalizado de respaldo, con buscador reactivo al expandir).
- **Exportación Directa en Archivo Markdown Dividido (`.md`)**:
  - Botón único de exportación `📥 Descargar Markdown Dividido (.md)` (sin botón redundante de portapapeles) que genera y descarga el archivo directamente.
  - Estructura del reporte en 3 partes completas para auditoría técnica:
    - `# PARTE 1: REPORTE SPRINT 1 — [Nombre] ([Formato])`
    - `# PARTE 2: REPORTE SPRINT 2 — [Nombre] ([Formato])`
    - `# PARTE 3: CRUCE DE DIFERENCIAS E INCONGRUENCIAS (PARTE 1 vs. PARTE 2)` (tabla comparativa de KPIs con causas detectadas, listado de `Task ID` con discrepancia de clasificación y listado de `Task ID` con variaciones en `Status`, `Assignee`, `Parent ID`, `Complejidad`, `Fechas` o `Tags`).
- **Puntos de Respaldo Local en Git**:
  - Etiquetas y ramas locales de respaldo: `sistema-comparacion-data-tipo-csv-listo` (`backup/sistema-comparacion-data-tipo-csv-listo`), `readme-actualizado-comparativa-csv-descarga` y `comparativas-auditoria-sprints-tipo-csv-funcionando`.

---

### 7.42. Separación de Ambientes Firebase, Seguridad de Firestore e Higiene de Sesión
- **Variables de Entorno Dinámicas y Multi-Ambiente (`src/firebase.js`)**:
  - Eliminación absoluta de credenciales fijas (*hardcoded*) en el código fuente, delegando toda la parametrización en tiempo de construcción a variables Vite (`import.meta.env.VITE_FIREBASE_*` y `VITE_APP_ENV`).
  - Definición de plantillas y ambientes:
    - [`.env.example`](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/.env.example): Plantilla documentada con llaves estándar.
    - [`.env.production`](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/.env.production): Configuración del proyecto oficial `metricasv2` con `VITE_APP_ENV=production`.
    - [`.env.development`](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/.env.development): Configuración de desarrollo/staging con `VITE_APP_ENV=development`.
  - Configuración de alias en [`.firebaserc`](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/.firebaserc) (`prod` y `dev`).
- **Badge Visual de Seguridad de Entorno (`EnvironmentSafetyBadge.vue`)**:
  - Indicador flotante en la esquina superior que exhibe discretamente `ENTORNO: DESARROLLO / STAGING` únicamente cuando `VITE_APP_ENV !== 'production'`, previniendo la carga accidental de datos de prueba en la base de producción.
- **Endurecimiento de Reglas en Cloud Firestore (`firestore.rules`)**:
  - Clausura de accesos públicos anónimos exigiendo obligatoriamente `request.auth != null`.
  - Colección `sprints`: Validación de esquemas y límite estricto de tamaño a nivel de documento ($\le 950\text{ KB}$) para salvaguardar la cuota de 1 MB de Firestore.
  - Colección `epic_users_registry`: Acceso de lectura/escritura gobernado por autenticación institucional y operaciones administrativas de superusuario.
  - Bloqueo por omisión (`allow read, write: if false;`) de cualquier colección huérfana o no reconocida.
- **Herramienta de Mantenimiento y Compactación Segura (`scripts/firestoreCleanup.mjs` y `FirestoreMaintenanceModal.vue`)**:
  - Modal administrativo y script CLI con modo **Dry-Run por defecto** para inspeccionar la base de datos sin riesgo destructivo.
  - Detecta documentos de prueba obsoletos y compacta sprints históricos eliminando campos pesados residuales de ingestas anteriores (`Task Content`, `Latest Comment`, CSV bruto sin comprimir), preservando al 100% las tareas hidratadas y el objeto de auditoría `ingestionAudit`.
- **Higiene de Sesión en el Cliente (`clientSessionHygiene.js`)**:
  - Al ejecutar `logoutCorporateUser()`, además de `signOut(auth)`, se ejecuta la purga integral de tokens en `localStorage` y `sessionStorage`, así como la terminación limpia de workers en segundo plano.

---

### 7.43. Depuración de Autenticación Corporativa, Validación en Vivo de Correo en Minúsculas y Control de Versión v 1.0.0
- **Depuración Integral de Firebase Auth (Flujo Institucional Exclusivo)**:
  - Eliminación completa de Google OAuth (`GoogleAuthProvider`, popup y redirecciones externas).
  - Flujo unificado y determinista: Correo Corporativo `@epicapp.io` + Contraseña con persistencia explícita en el cliente (`browserLocalPersistence`).
- **Validación Fluida en Vivo de Correo sin Desplazamiento de Cursor (`CorporateAuthView.vue`)**:
  - Campo único con dominio fijo `@epicapp.io` al final utilizando `type="text" inputmode="email"`.
  - Permite escribir libremente sin saltos intempestivos del cursor hacia el final del campo ante la pulsación de teclas mayúsculas o pegado de texto.
  - **Indicador de advertencia visual en rojo de alto contraste**: Al detectar cualquier letra mayúscula en el correo, el marco del input se ilumina en rojo (`border-red-500/80` con halo `rgba(239,68,68,0.22)`), el ícono de correo cambia a rojo y se despliega la advertencia:
    > *"No se admiten letras mayúsculas. Ingrese su correo únicamente en minúsculas."*
  - Bloqueo preventivo en el envío del formulario si el campo de correo contiene mayúsculas.
- **Blindaje en Capa de Dominio y Adaptador**:
  - En [corporateAuthPolicy.js](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/src/domain/auth/corporateAuthPolicy.js) y [FirebaseAuthAdapter.js](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/src/infrastructure/auth/FirebaseAuthAdapter.js), las funciones `isValidCorporateEmail`, `loginWithForm`, `registerWithForm` y `recoverPassword` rechazan explícitamente caracteres en mayúscula (`UPPERCASE_NOT_ALLOWED`).
  - Preservación íntegra de las reglas estrictas de contraseñas (mínimo 8 caracteres, al menos 1 mayúscula, 1 minúscula, 1 número y confirmación coincidente).
- **Estandarización de Identificación Institucional a Versión `v 1.0.0`**:
  - Firma institucional actualizada a **`Epic Technology Developers, C.A v 1.0.0`** en todos los componentes globales del sistema ([Sidebar.vue](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/components/Sidebar.vue), [CorporateAuthView.vue](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/views/CorporateAuthView.vue), [DashboardView.vue](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/views/DashboardView.vue), [ProductSprintsView.vue](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/views/ProductSprintsView.vue), [SprintMetricsView.vue](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/views/SprintMetricsView.vue), [UsersView.vue](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/src/presentation/views/UsersView.vue)).
  - Sincronización oficial del manifiesto [`package.json`](file:///C:/Users/Felix%20Prada/Downloads/metricascorev1/package.json) a `"version": "1.0.0"`.

---

### 7.44. Homologación Geométrica del Badge de Seguridad de Entorno y Auditoría Técnica de Ingesta CSV
- **Reubicación y Homologación Geométrica del Badge de Entorno (`EnvironmentSafetyBadge.vue`)**:
  - Se eliminó el centrado absoluto superior que colisionaba con los enlaces de migas de pan (*breadcrumbs*).
  - Posicionamiento calibrado y holgado en la esquina superior derecha (`right-14 sm:right-24 lg:right-36`, `top-7 sm:top-9 lg:top-[42px]`).
  - Alineación colineal sobre la línea de separación horizontal (`border-b border-white/10`) y con el margen de la tarjeta ejecutiva del dashboard (`Actualizar CSV`), asegurando que no se corte ni sobresalga de la grilla en pantallas de cualquier resolución.
  - Altura y padding homologados (`px-3.5 py-1.5`) para integrarse armónicamente con la botonera de navegación superior.
- **Auditoría Técnica Exhaustiva del Parseador CSV de Tareas (`AUDITORIA_TECNICA_PARSEADOR_CSV.md`)**:
  - Ejecución de auditoría de arquitectura e ingesta bajo el marco EGM, inspeccionando las 42 columnas oficiales de ClickUp, expresiones regulares delimitadoras, rollovers multilínea, jerarquías de subtareas y políticas de nulidad estricta.
  - Clasificación de hallazgos en niveles Blocker, Major y Nit con plan de mitigación preventiva documentado en el directorio de auditorías.
- **Etiquetado y Respaldo Git Local `prueba-EGM`**:
  - Creación de la etiqueta de respaldo `prueba-EGM` y rama local `backup/prueba-EGM` para congelar el estado estable del sistema antes de intervenciones estructurales de ingesta.

---

### 7.45. Consolidación Oficial — Arquitectura VERSIÓN 1 (`v 1.0.0`)
Consolidación integral de las 5 capas de **Clean Architecture** (`domain`, `application`, `infrastructure`, `state`, `presentation`) para la **VERSIÓN 1** del Proyecto EPIC:

1. **Clean Architecture con Web Worker (`Comlink`), Compresión al ~88% (`lz-string`) y Stores con `shallowRef`**:
   - **`src/domain/` (`0%` dependencias externas)**: Vocabulario y escala oficial de ClickUp (`PR Aprobado = 70%`, `Listo para QA = 90%`, `Aprobado = 100%`), exclusión estricta de `'Due Date'`, jerarquía padre/subtarea con no duplicación de Épicas contenedoras, recetas inmutables (`CustomMetricRecipe.js`) y política de acceso corporativo (`corporateAuthPolicy.js`).
   - **`src/infrastructure/workers/` (`MetricsEngine.worker.js` + `MetricsWorkerClient.js`)**: Expone vía `Comlink` el pipeline completo fuera del hilo principal: `processRawCsvFullPipeline`, `reconcileWeeklyCsvUpdate`, `evaluateCustomRecipe`, `computeMultiSprintComparison` y `askLocalMetricAdvisor`.
   - **`PayloadCompressionService.js` (`lz-string`)**: Compresión LZW al ~88% en Base64 para documentos Cloud Firestore ($< 1\text{ MB}$) y UTF-16 para hidratación instantánea en `0ms` desde `localStorage`.
   - **`src/state/` (`useSchemaCatalogStore.js` + `useDynamicMetricsStore.js` + `lruCacheHelper.js`)**: Uso estricto de `shallowRef()` para `prunedRows`, `schemaCatalog`, `groupedFieldsForUi`, `columnAvailability`, `incongruentTasks`, `coreKpisResult` y `multiSprintComparisonSummary`, respaldado por `LRUCache(50)` $O(1)$.

2. **Paridad Dual de CSV (`SOLO VISIBLES` vs `TODAS LAS COLUMNAS`), Candados `SIN_DATOS_CSV` y Conciliación Semanal**:
   - Paridad exacta entre exportaciones de columnas visibles y exportaciones completas de 42 columnas de ClickUp.
   - Candados `SIN_DATOS_CSV` en `DynamicSchemaProfiler.js` / `MetricsEngineOrchestrator.js`: cuando una columna crítica viene vacía o ausente en el CSV, el dashboard muestra estados explícitos (**`'MR sin datos'`** en `KPI 03` y **`'Complejidad no cargada en ClickUp'`** en Espera y Dificultad) eliminando falsos `'MR al 100%'` o donas grises mudas.
   - Conciliación semanal **Viernes a Viernes** no destructiva indexada por `'Task ID'` (`updateActiveSprintCsvMidSprint`), preservando metadatos previos y mostrando el aviso ejecutivo: *`'Corte actualizado: X tareas cambiaron de estado, Y tareas nuevas agregadas (metadatos previos preservados)'`*.

3. **Bento Grid "2 en 1" con los 7 KPIs Reales, Horas Exclusivas en `App Web`, Bugs con Apoyo Cruzado, Modales `z-[9999]` e Incongruencias**:
   - **`SprintBentoKpiDashboard.vue`**: Renderiza sin huecos vacíos `KPI 01` Avance General, `KPI 02` Listo para Entregar + Estado del Trabajo (`Barras | Área | Torta`), `KPI 03` Tiempos de Espera y Dificultad, `KPI 04` Frenos y Urgencias (u Horas Invertidas en `App Web`), `KPI 05` ¿En qué se trabaja? (`Historia de Usuario`, `Épica / Hito`, `Tarea Técnica`, `Bug / Error`), `KPI 06` Ritmo por Persona (100% altura derecha) y `KPI 07` Errores y Quién los Resuelve con insignia **`🤝 Apoyo cruzado`** (`Parent ID`).
   - **Curvas con Glow SVG y Sombreado de Filtros**: Filtro `<feGaussianBlur>`, degradado vertical `35%` a `0%`, temas libres de tonos morados sobre fondo `#0B0F17` / `#111827` con acentos lima `#BEF264` y cian `#22D3EE`, y sombreado interactivo en leyendas (`100%` serie activa / `25%` resto).
   - **Horas (`Time Logged`) Exclusivas en `App Web`**: Visibles únicamente en `App Web` (tarjetas, `KPI 04`, `KPI 06` y píldora cian `'Horas invertidas: Xh Ym'` en modales) y ocultas al 100% en `Backend`, `Blockchain` y `App Mobile`.
   - **Modales Auditables Blindados (`z-[9999]`, `max-w-6xl w-[95vw]`)**: Jamás quedan cubiertos por `ENTORNO: DEV / STAGING`, nunca cortan la columna `CLICKUP` (`Abrir ↗`), inician desbloqueados en `selectedStatus = 'ALL'` / `selectedType = 'ALL'` (`.toLowerCase().trim()`) y admiten pre-filtro removible con 1 clic.
   - **Bloque Operativo de Incongruencias + 2 Acordeones Inferiores**: Bloque destacado **`'Incongruencias / Tareas de otros tableros o fuera del ciclo'`** junto a `SprintDeveloperCardsSection.vue` y `SprintTraceabilityTableSection.vue`.

4. **Comparador Multi-Sprint (`2+` Sprints), Constructor Dinámico por Tipo, Chat Recomendador (Pre-IA Fase 1) y Login Corporativo `@epicapp.io`**:
   - **`MultiSprintComparisonModal.vue`**: Comparación lado a lado de `2+` Sprints con gráficas `Barras | Área | Torta`, variaciones porcentuales ($\Delta\%$) de los 7 KPIs y métricas fijadas globales, y análisis ejecutivo (**cero listas de tareas**).
   - **Pestaña 2 (`DynamicCrossMetricBuilder.vue` + `MetricAdvisorChatModal.vue`)**: Campos agrupados visualmente por tipo (`groupedFieldsForUi`), selector propio `Barras | Área | Torta`, botones `'+ Crear y Pintar en el Sprint'` / `'Fijar como Métrica Global'` y Chat Recomendador conectado a `askLocalMetricAdvisor` con interfaz asíncrona `askAdvisor` lista para conectar un LLM en Fase 2 sin tocar la UI.
   - **Autenticación Corporativa `@epicapp.io` (`CorporateAuthView.vue` + `RegisteredUsersView.vue`)**: Login tradicional unificado con ingreso silencioso de SuperAdmin (`admin@epicapp.io` sin pestañas extras), mensajes canónicos `AUTH_MESSAGES`, acceso `'Usuarios Registrados'` al pie del Sidebar protegido por PIN (ocultando siempre al SuperAdmin) y borrado definitivo liberando el correo vía Cloud Function (`deleteCorporateAuthUser`).

---

## 8. Control de Versiones, Respaldo y Protocolo de Despliegue

### 8.1. Scripts de Compilación y Ejecución Local
Antes de enviar cambios al repositorio remoto o desplegar a los ambientes cloud, ejecute los comandos oficiales parametrizados en `package.json`:

```bash
# Servidor de desarrollo local Vite
npm run dev

# Comprobación de compilación de producción (cero errores de capas / bundles)
npm run build

# Compilación dirigida por ambiente
npm run build:dev       # Modo development
npm run build:prod      # Modo production

# Servidor local de previsualización del build
npm run preview

# Mantenimiento y auditoría de Firestore (modo Dry-Run seguro)
npm run firestore:cleanup

# Ejecución efectiva de mantenimiento en Firestore (escrituras reales)
npm run firestore:cleanup:execute
```

### 8.2. Protocolo de Despliegue Multi-Ambiente (Firebase Hosting)
Despliegue automatizado por entorno con compilación en el modo respectivo:

```bash
# Despliegue al ambiente de desarrollo / staging (alias 'dev')
npm run deploy:dev

# Despliegue al ambiente oficial de producción (alias 'prod')
npm run deploy:prod

# (Opcional) Publicar la Cloud Function deleteCorporateAuthUser
firebase deploy --only functions
```

### 8.3. Protocolo de Verificación y Respaldo Oficial — Arquitectura VERSIÓN 1 (`v1.0.0-epic-clean-arch`)
Para validar el empaquetado de producción y congelar el punto de respaldo oficial de la **VERSIÓN 1** en Git local (y copia comprimida opcional):

```powershell
# 1. Ubicarse en la raíz del proyecto y verificar compilación limpia
cd "C:\Users\Felix Prada\Downloads\metricascorev1"
npm run build

# 2. Registrar commit consolidado y etiqueta inmutable de respaldo en Git
git add -A
git commit -m "release(v1.0.0): consolidacion Arquitectura VERSION 1 EPIC (Clean Arch + Worker + Bento 7 KPIs)"
git tag -a v1.0.0-epic-clean-arch -m "Respaldo Oficial Arquitectura VERSION 1 Proyecto EPIC"
git branch -f backup/v1.0.0-epic-clean-arch

# 3. (Opcional) Generar archivo .zip de respaldo fuera de node_modules y dist
Compress-Archive -Path src, public, functions, scripts, index.html, package.json, package-lock.json, vite.config.js, firebase.json, firestore.rules, README.md -DestinationPath "..\respaldo-metricascorev1-v1.0.0.zip" -Force
```
