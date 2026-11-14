/**
 * ============================================================================
 * Laboratorio Temporal QA: sprintParityComparator.js
 * Ruta: src/utils/sprintParityComparator.js
 * Descripción:
 *   Motor 100% aislado y de SOLO LECTURA en memoria para auditar la paridad A/B
 *   entre 2 Sprints cargados en el sistema (por ejemplo: exportación ClickUp
 *   "TODAS LAS COLUMNAS" vs. "SOLO COLUMNAS VISIBLES").
 *
 *   GARANTÍAS DE AISLAMIENTO (FÁCIL DESMONTAJE):
 *   - CERO escrituras en `localStorage` ni Cloud Firestore.
 *   - CERO mutaciones sobre `sprintsStore`, `useSchemaCatalogStore` o `useDynamicMetricsStore`.
 *   - Reutiliza directamente las reglas vigentes del core (`reprocessStoredSprintRows`,
 *     `runAllAdvancedMetrics`, `classifyClickUpTaskType`, `resolveClickUpStatusDescriptor`,
 *     `summarizeRowsByTaskType`, `parseClickUpDate`) sin duplicar ni alterar lógica de negocio.
 * ============================================================================
 */

import {
  decompressFromFirestore,
  decompressFromLocalCache,
} from '../infrastructure/compression/PayloadCompressionService.js'
import {
  CSV_EXPORT_MODES,
  COLUMN_AUDIT_STATES,
} from '../infrastructure/csv/csvIngestionValidator.js'
import {
  buildIngestionAuditFromRows,
  extractTaskPlatform,
  reprocessStoredSprintRows,
} from '../infrastructure/csv/CsvIngestionAdapter.js'
import { runAllAdvancedMetrics } from '../application/metrics/MetricsEngineOrchestrator.js'
import { normalizeComplexityLevel } from '../application/metrics/CoreAgileMetricsCalculatorPart1.js'
import {
  classifyClickUpTaskType,
  resolveClickUpStatusDescriptor,
  summarizeRowsByTaskType,
} from '../domain/schema/clickupStatusVocabulary.js'
import { extractRawTaskType } from '../domain/schema/clickupSchemaConstants.js'
import {
  extractRowTaskId,
  hasMeaningfulValue,
  normalizeTaskId,
} from '../domain/schema/taskHierarchy.js'
import {
  parseClickUpDate,
  resolveCreatedDate,
  resolveEffectiveEndDate,
  resolveExplicitStartDate,
} from '../domain/schema/dateResolutionPolicy.js'
import { splitAssignees } from '../domain/entities/User.js'

const LOCAL_CACHE_SPRINT_KEY_PREFIX = 'epic_v1_sprint_utf16:'

/**
 * Estados del Semáforo Superior de Paridad A/B.
 */
export const PARITY_SEMAPHORE_STATES = Object.freeze({
  FULL_PARITY: 'FULL_PARITY',
  EXPECTED_VARIATION: 'EXPECTED_VARIATION',
  DISCREPANCY: 'DISCREPANCY',
})

export const PARITY_SEMAPHORE_META = Object.freeze({
  [PARITY_SEMAPHORE_STATES.FULL_PARITY]: Object.freeze({
    key: PARITY_SEMAPHORE_STATES.FULL_PARITY,
    emoji: '🟢',
    label: '🟢 100% Paridad Funcional',
    tone: 'emerald',
  }),
  [PARITY_SEMAPHORE_STATES.EXPECTED_VARIATION]: Object.freeze({
    key: PARITY_SEMAPHORE_STATES.EXPECTED_VARIATION,
    emoji: '🟡',
    label: '🟡 Variación Esperada (Solo Metadatos Ausentes como Tags)',
    tone: 'amber',
  }),
  [PARITY_SEMAPHORE_STATES.DISCREPANCY]: Object.freeze({
    key: PARITY_SEMAPHORE_STATES.DISCREPANCY,
    emoji: '🔴',
    label: '🔴 Discrepancia en Conteos / Clasificación',
    tone: 'rose',
  }),
})

/**
 * Lectura segura y estrictamente de solo lectura desde `localStorage`.
 *
 * @param {string} key
 * @returns {string|null}
 */
function readLocalStorageReadOnly(key) {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/**
 * Normaliza texto de título de tarea para cruce de respaldo cuando el Task ID difiere o falta.
 *
 * @param {unknown} rawTitle
 * @returns {string}
 */
export function normalizeTaskTitleForMatch(rawTitle) {
  return String(rawTitle ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Extrae el título legible de una fila de ClickUp.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractTaskTitle(row) {
  if (!row || typeof row !== 'object') return 'Sin título'
  const raw =
    row['Task Name'] ??
    row.task_name ??
    row.name ??
    row.title ??
    ''
  return String(raw).trim() || 'Sin título'
}

/**
 * Convierte el modo de exportación canónico a etiqueta corta legible.
 *
 * @param {string} exportType
 * @returns {string}
 */
export function formatShortExportMode(exportType) {
  if (!exportType) return 'SIN FORMATO'
  if (exportType === CSV_EXPORT_MODES.ALL_COLUMNS) return 'TODAS LAS COLUMNAS'
  if (exportType === CSV_EXPORT_MODES.VISIBLE_COLUMNS) return 'SOLO VISIBLES'
  return String(exportType).toUpperCase()
}

/**
 * Mapea un descriptor de `classifyClickUpTaskType` al bucket funcional macro que gobierna
 * los KPIs del Dashboard (`BUG`, `HU_TASK` o `EPIC`).
 *
 * @param {Object} typeDescriptor
 * @returns {{ macroKey: 'BUG'|'HU_TASK'|'EPIC', macroLabel: string, granularKey: string, granularLabel: string }}
 */
function resolveTaskCategoryProfile(row) {
  const desc = classifyClickUpTaskType(row)
  const rawExplicit = String(extractRawTaskType(row) ?? '').trim()
  const isExplicit = hasMeaningfulValue(rawExplicit)

  let macroKey = 'HU_TASK'
  let macroLabel = 'HU / Tarea'
  if (desc.isBug) {
    macroKey = 'BUG'
    macroLabel = 'Bug'
  } else if (desc.isEpic) {
    macroKey = 'EPIC'
    macroLabel = 'Épica'
  }

  return {
    macroKey,
    macroLabel,
    granularKey: desc.key,
    granularLabel: desc.displayLabel || desc.key,
    isExplicit,
    rawExplicitValue: isExplicit ? rawExplicit : '',
    originLabel: isExplicit ? `Explícito (${rawExplicit})` : 'Heurística',
  }
}

/**
 * Convierte una fecha cruda o `Date` a clave calendario `YYYY-MM-DD` comparable
 * independientemente de si ClickUp la exportó en epoch ms o texto verbal.
 *
 * @param {unknown} rawOrDate
 * @returns {string}
 */
function toComparableDateKey(rawOrDate) {
  if (!rawOrDate) return ''
  const dt = rawOrDate instanceof Date ? rawOrDate : parseClickUpDate(rawOrDate)
  if (!dt || Number.isNaN(dt.getTime())) return ''
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * Extrae una huella normalizada de fechas clave de una tarea para comparación A/B.
 *
 * @param {Object} row
 * @returns {{ start: string, devEnd: string, created: string, closed: string, summary: string }}
 */
function extractComparableDates(row) {
  const startDt = resolveExplicitStartDate(row)
  const devEndRaw =
    row?.['Fecha de Fin (DES) (date)'] ??
    row?.['Fecha de Fin (DES)'] ??
    ''
  const devEndDt = hasMeaningfulValue(devEndRaw) ? parseClickUpDate(devEndRaw) : null
  const createdDt = resolveCreatedDate(row)
  const closedRaw =
    row?.['Date Closed'] ??
    row?.['Date Closed Text'] ??
    row?.['Date Done'] ??
    row?.['Date Done Text'] ??
    ''
  const closedDt = hasMeaningfulValue(closedRaw)
    ? parseClickUpDate(closedRaw)
    : resolveEffectiveEndDate(row)

  const start = toComparableDateKey(startDt)
  const devEnd = toComparableDateKey(devEndDt)
  const created = toComparableDateKey(createdDt)
  const closed = toComparableDateKey(closedDt)

  const parts = []
  if (start) parts.push(`Inicio: ${start}`)
  if (devEnd) parts.push(`Fin DES: ${devEnd}`)
  if (closed && closed !== devEnd) parts.push(`Cierre: ${closed}`)
  if (!start && !devEnd && !closed && created) parts.push(`Creada: ${created}`)

  return {
    start,
    devEnd,
    created,
    closed,
    summary: parts.length > 0 ? parts.join(' · ') : 'Sin fechas',
  }
}

/**
 * Extrae una huella normalizada de Tags, Versiones y Plataforma de una tarea.
 *
 * @param {Object} row
 * @returns {{ signature: string, summary: string, hasAny: boolean }}
 */
function extractComparableTagsAndVersions(row) {
  const rawTags = Array.isArray(row?.tags)
    ? row.tags
    : typeof row?.tags === 'string' && row.tags.trim()
      ? row.tags.split(',')
      : []
  const cleanTags = Array.from(
    new Set(
      rawTags
        .map((t) => String(t ?? '').replace(/[\[\]"']/g, '').trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort()

  const versions = Array.from(
    new Set(
      (Array.isArray(row?.appVersions) ? row.appVersions : [])
        .map((v) => String(v ?? '').trim())
        .filter(Boolean)
    )
  ).sort()

  const platform = String(row?.platform || extractTaskPlatform(row) || '').trim()

  const sigParts = [
    `tags:${cleanTags.join('|')}`,
    `ver:${versions.map((v) => v.toLowerCase()).join('|')}`,
    `plat:${platform.toLowerCase()}`,
  ]
  const displayParts = []
  if (versions.length > 0) displayParts.push(versions.join(', '))
  if (platform) displayParts.push(platform)
  if (cleanTags.length > 0 && versions.length === 0) {
    displayParts.push(cleanTags.slice(0, 3).join(', '))
  }

  const hasAny = cleanTags.length > 0 || versions.length > 0 || Boolean(platform)
  return {
    signature: sigParts.join(';'),
    summary: hasAny ? displayParts.join(' · ') : 'Sin tags / versión',
    hasAny,
  }
}

/**
 * Extrae la huella jerárquica (`Parent ID`, Épica raíz y estado de subtarea huérfana).
 *
 * @param {Object} row
 * @returns {{ parentId: string, parentEpicId: string, isOrphanSubtask: boolean, signature: string, summary: string }}
 */
function extractComparableHierarchy(row) {
  const parentId = normalizeTaskId(row?.['Parent ID'] ?? row?.parentTaskId ?? '')
  const parentEpicId = normalizeTaskId(row?.parentEpicId ?? '')
  const isOrphanSubtask = row?.incongruenceType === 'SUBTAREA_HUERFANA'

  const parts = []
  if (parentId) parts.push(`Padre: #${parentId}`)
  else parts.push('Raíz (sin Parent ID)')
  if (parentEpicId && parentEpicId !== parentId) parts.push(`Épica: #${parentEpicId}`)
  if (isOrphanSubtask) parts.push('⚠ Subtarea huérfana')

  return {
    parentId,
    parentEpicId,
    isOrphanSubtask,
    signature: `p:${parentId}|e:${parentEpicId}|o:${isOrphanSubtask ? '1' : '0'}`,
    summary: parts.join(' · '),
  }
}

/**
 * Extrae la lista ordenada de responsables (`Assignee`) e indica si provino de herencia jerárquica.
 *
 * @param {Object} row
 * @returns {{ key: string, summary: string, inherited: boolean }}
 */
function extractComparableAssignees(row) {
  const raw = row?.['Assignee'] ?? row?.assignee ?? row?.['Personas asignadas'] ?? ''
  const list = splitAssignees(raw)
    .map((a) => String(a ?? '').trim())
    .filter(Boolean)
  const normalized = (list.length > 0 ? list : ['Sin asignar'])
    .map((n) => n.toLowerCase())
    .sort()
    .join('|')
  const inherited = Boolean(row?.assigneeInherited)
  const label = list.length > 0 ? list.join(', ') : 'Sin asignar'
  return {
    key: normalized,
    summary: inherited ? `${label} (heredado)` : label,
    inherited,
  }
}

/**
 * Consulta si un campo canónico (`tags`, `parentId`, `complexity`, `startDate`, etc.)
 * estuvo ausente (`MISSING`) en el CSV de un Sprint según su `ingestionAudit`.
 *
 * @param {Object|null} audit
 * @param {string} fieldKey
 * @returns {boolean}
 */
function isFieldMissingInAudit(audit, fieldKey) {
  if (!audit || !Array.isArray(audit.fieldInventory)) return false
  const entry = audit.fieldInventory.find((item) => item && item.key === fieldKey)
  return entry?.state === COLUMN_AUDIT_STATES.MISSING
}

/**
 * Lista todos los Sprints cargados en el sistema que cuentan con dataset CSV disponible
 * para comparación en memoria (sin mutar ningún store ni escribir en disco).
 *
 * @param {Object} params
 * @param {Array<Object>} params.sprints - Lista de `sprintsStore.sprints`
 * @param {Array<Object>} [params.projects=[]] - Lista de `portfolioStore.projects`
 * @param {Object} [params.schemaStore=null] - Instancia de `useSchemaCatalogStore` (lectura pura)
 * @returns {Array<Object>} Catálogo enriquecido de Sprints elegibles para A/B QA
 */
export function resolveAvailableSprintsForParity({
  sprints = [],
  projects = [],
  schemaStore = null,
} = {}) {
  const projectMap = new Map()
  if (Array.isArray(projects)) {
    for (const proj of projects) {
      if (proj && proj.id) {
        projectMap.set(String(proj.id).trim(), proj.name || proj.id)
      }
    }
  }

  const safeSprints = Array.isArray(sprints) ? sprints : []
  const candidates = []

  for (const sprint of safeSprints) {
    if (!sprint || !sprint.id) continue
    const cleanId = String(sprint.id).trim()

    const inActiveRam =
      schemaStore?.activeSprintId === cleanId &&
      Array.isArray(schemaStore?.prunedRows) &&
      schemaStore.prunedRows.length > 0
    const inMapRam =
      Array.isArray(schemaStore?.sprintsDatasetMap?.[cleanId]?.prunedRows) &&
      schemaStore.sprintsDatasetMap[cleanId].prunedRows.length > 0
    const hasLocalUtf16 = Boolean(
      readLocalStorageReadOnly(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${cleanId}`)
    )
    const hasCompressedFirestore = Boolean(sprint.compressedDatasetBase64)

    if (
      !sprint.hasCsvDataset &&
      !inActiveRam &&
      !inMapRam &&
      !hasLocalUtf16 &&
      !hasCompressedFirestore
    ) {
      continue
    }

    const productId = String(sprint.productId || '').trim()
    const portfolioName =
      projectMap.get(productId) ||
      productId
        .replace(/^squad-/, '')
        .replace(/-/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase()) ||
      'Portafolio'

    const ramAudit =
      inActiveRam
        ? schemaStore.ingestionAudit
        : schemaStore?.sprintsDatasetMap?.[cleanId]?.ingestionAudit || null

    const exportType =
      sprint.csvExportType ||
      sprint.ingestionAuditSummary?.exportType ||
      ramAudit?.exportType ||
      ''
    const rawColumnCount = Number(
      sprint.csvColumnCount ||
        sprint.ingestionAuditSummary?.rawColumnCount ||
        ramAudit?.rawColumnCount ||
        0
    )
    const rowCount = Number(
      sprint.rowCount ||
        sprint.metrics?.total ||
        (inActiveRam ? schemaStore.prunedRows.length : 0) ||
        schemaStore?.sprintsDatasetMap?.[cleanId]?.rowCount ||
        0
    )

    const shortFormat = formatShortExportMode(exportType)
    const displayName = sprint.name || sprint.detectedSprintName || cleanId

    candidates.push({
      id: cleanId,
      name: displayName,
      productId,
      portfolioName,
      status: sprint.status || 'active',
      startDate: sprint.startDate || '',
      endDate: sprint.endDate || '',
      exportType,
      shortFormat,
      rawColumnCount,
      rowCount,
      sprintRef: sprint,
      optionLabel: `[${portfolioName}] ${displayName} — ${shortFormat} (${rowCount} filas)`,
    })
  }

  return candidates
}

/**
 * Carga y evalúa en MODO LECTURA PURA EN MEMORIA la instantánea completa de un Sprint
 * (filas re-evaluadas, `ingestionAudit`, conteos por tipo y métricas `runAllAdvancedMetrics`).
 *
 * PROHIBIDO escribir en `localStorage`, Firestore o mutar stores de Pinia.
 *
 * @param {Object} sprintOption - Elemento retornado por `resolveAvailableSprintsForParity` o entidad Sprint
 * @param {Object} [options={}]
 * @param {Object} [options.schemaStore=null] - Store de esquema para lectura pura si ya reside en RAM
 * @returns {Object|null} Instantánea en memoria lista para `compareSprintsParity`
 */
export function loadSprintParitySnapshotReadOnly(sprintOption, { schemaStore = null } = {}) {
  const sprint = sprintOption?.sprintRef || sprintOption
  if (!sprint || !sprint.id) return null

  const cleanId = String(sprint.id).trim()
  let sourceRows = null
  let savedAudit = null
  let sprintLabel =
    sprint.detectedSprintName || sprint.name || sprintOption?.name || cleanId

  // 1. Lectura pura desde RAM activa si coincide
  if (
    schemaStore?.activeSprintId === cleanId &&
    Array.isArray(schemaStore?.prunedRows) &&
    schemaStore.prunedRows.length > 0
  ) {
    sourceRows = schemaStore.prunedRows
    savedAudit = schemaStore.ingestionAudit || null
    sprintLabel = schemaStore.detectedSprintName || sprintLabel
  }

  // 2. Lectura pura desde mapa en memoria
  if (!sourceRows && schemaStore?.sprintsDatasetMap?.[cleanId]) {
    const mapEntry = schemaStore.sprintsDatasetMap[cleanId]
    if (Array.isArray(mapEntry.prunedRows) && mapEntry.prunedRows.length > 0) {
      sourceRows = mapEntry.prunedRows
      savedAudit = mapEntry.ingestionAudit || null
      sprintLabel = mapEntry.detectedSprintName || mapEntry.sprintName || sprintLabel
    }
  }

  // 3. Lectura pura desde caché UTF-16 de localStorage (SOLO getItem, CERO setItem)
  if (!sourceRows) {
    const rawUtf16 = readLocalStorageReadOnly(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${cleanId}`)
    if (rawUtf16) {
      const unpacked = decompressFromLocalCache(rawUtf16)
      if (unpacked && Array.isArray(unpacked.prunedRows) && unpacked.prunedRows.length > 0) {
        sourceRows = unpacked.prunedRows
        savedAudit = unpacked.ingestionAudit || null
        sprintLabel = unpacked.sprintName || sprintLabel
      }
    }
  }

  // 4. Lectura pura desde payload comprimido en memoria de la entidad Sprint
  if (!sourceRows && sprint.compressedDatasetBase64) {
    const unpacked = decompressFromFirestore(sprint.compressedDatasetBase64)
    if (unpacked && Array.isArray(unpacked.prunedRows) && unpacked.prunedRows.length > 0) {
      sourceRows = unpacked.prunedRows
      savedAudit = unpacked.ingestionAudit || null
      sprintLabel = unpacked.sprintName || sprintLabel
    }
  }

  if (!Array.isArray(sourceRows) || sourceRows.length === 0) {
    return null
  }

  // Reprocesamiento puro en memoria sobre clones superficiales (no muta sourceRows)
  const freshRows = reprocessStoredSprintRows(sourceRows, {
    targetSprintName: sprintLabel,
    previousAudit: savedAudit,
  })

  const resolvedAudit =
    freshRows.ingestionAudit ||
    savedAudit ||
    buildIngestionAuditFromRows(freshRows, {
      detectedSprintName: sprintLabel,
    })

  const advanced = runAllAdvancedMetrics(freshRows, {
    sprintId: cleanId,
    sprintName: sprintLabel,
  })

  const typeSummary = summarizeRowsByTaskType(freshRows)
  const exportType =
    resolvedAudit?.exportType ||
    sprint.csvExportType ||
    sprint.ingestionAuditSummary?.exportType ||
    ''
  const rawColumnCount = Number(
    resolvedAudit?.rawColumnCount ||
      sprint.csvColumnCount ||
      sprint.ingestionAuditSummary?.rawColumnCount ||
      0
  )

  return {
    id: cleanId,
    name: sprint.name || sprintLabel,
    portfolioName: sprintOption?.portfolioName || 'Portafolio',
    exportType,
    shortFormat: formatShortExportMode(exportType),
    rawColumnCount,
    rowCount: freshRows.length,
    rows: freshRows,
    audit: resolvedAudit,
    typeSummary,
    advanced,
    executiveSummary: advanced?.executiveSummary || {},
    kpis: advanced?.kpis || {},
  }
}

/**
 * Formatea un delta numérico con signo explícito (`+` / `-` / `0`).
 *
 * @param {number} delta
 * @param {string} [unit='']
 * @param {number} [decimals=0]
 * @returns {string}
 */
function formatSignedDelta(delta, unit = '', decimals = 0) {
  const num = Number(delta || 0)
  if (Math.abs(num) < 0.0001) {
    return unit ? `0 ${unit}`.trim() : '0'
  }
  const rounded =
    decimals > 0 ? Number(num.toFixed(decimals)) : Math.round(num)
  const sign = rounded > 0 ? '+' : ''
  return unit ? `${sign}${rounded} ${unit}`.trim() : `${sign}${rounded}`
}

/**
 * Ejecuta el cruce completo de Paridad QA entre el Sprint Base (A) y el Sprint Comparado (B)
 * evaluando exactamente los 4 bloques de certificación:
 *   1. Paridad de KPIs Principales (Tabla Lado a Lado A vs B | Delta Δ)
 *   2. Cuadre de Filas y Presencia
 *   3. Incongruencias de Clasificación (Oficial vs Heurística)
 *   4. Diferencias de Campos y Jerarquía por Tarea
 *
 * @param {Object} snapshotA - Instantánea de `loadSprintParitySnapshotReadOnly` (Base A)
 * @param {Object} snapshotB - Instantánea de `loadSprintParitySnapshotReadOnly` (Comparado B)
 * @returns {Object|null} Reporte estructurado completo de paridad A/B
 */
export function compareSprintsParity(snapshotA, snapshotB) {
  if (!snapshotA || !snapshotB) return null

  const rowsA = Array.isArray(snapshotA.rows) ? snapshotA.rows : []
  const rowsB = Array.isArray(snapshotB.rows) ? snapshotB.rows : []
  const auditA = snapshotA.audit || null
  const auditB = snapshotB.audit || null

  // Detectar columnas operativas presentes en un Sprint pero ausentes en el otro
  const METADATA_KEYS = [
    { key: 'tags', label: 'Tags / Versiones' },
    { key: 'complexity', label: 'Complejidad' },
    { key: 'parentId', label: 'Parent ID' },
    { key: 'taskType', label: 'Task Type' },
    { key: 'sprints', label: 'Sprints' },
    { key: 'startDate', label: 'Start Date' },
    { key: 'devEndDate', label: 'Fecha de Fin (DES)' },
    { key: 'dateClosed', label: 'Date Closed' },
    { key: 'mrApprover', label: 'Aprobador MR' },
  ]

  const asymmetricMissingColumns = []
  for (const meta of METADATA_KEYS) {
    const missA = isFieldMissingInAudit(auditA, meta.key)
    const missB = isFieldMissingInAudit(auditB, meta.key)
    if (missA !== missB) {
      asymmetricMissingColumns.push({
        key: meta.key,
        label: meta.label,
        missingIn: missA ? 'A' : 'B',
      })
    }
  }

  const isColAsymmetric = (fieldKey) =>
    isFieldMissingInAudit(auditA, fieldKey) !== isFieldMissingInAudit(auditB, fieldKey)

  // ==========================================================================
  // FASE 1: CRUCE DE TAREAS POR `Task ID` + RESPALDO POR TÍTULO NORMALIZADO
  // ==========================================================================
  const unmatchedB = new Set(rowsB.map((_, idx) => idx))
  const idIndexB = new Map()

  rowsB.forEach((row, idx) => {
    const tid = extractRowTaskId(row)
    if (tid && !idIndexB.has(tid)) {
      idIndexB.set(tid, idx)
    }
  })

  const matchedPairs = []
  const unmatchedIndicesA = []

  // Pasada 1: Coincidencia exacta por `Task ID`
  rowsA.forEach((rowA, idxA) => {
    const tidA = extractRowTaskId(rowA)
    if (tidA && idIndexB.has(tidA)) {
      const idxB = idIndexB.get(tidA)
      if (unmatchedB.has(idxB)) {
        unmatchedB.delete(idxB)
        matchedPairs.push({
          matchMode: 'TASK_ID',
          taskId: tidA,
          taskIdA: tidA,
          taskIdB: tidA,
          rowA,
          rowB: rowsB[idxB],
        })
        return
      }
    }
    unmatchedIndicesA.push(idxA)
  })

  // Pasada 2: Coincidencia de respaldo por título normalizado para filas sin match de ID
  const stillOnlyInA = []
  for (const idxA of unmatchedIndicesA) {
    const rowA = rowsA[idxA]
    const normTitleA = normalizeTaskTitleForMatch(extractTaskTitle(rowA))
    let matchedIdxB = -1

    if (normTitleA) {
      for (const candidateIdxB of unmatchedB) {
        const normTitleB = normalizeTaskTitleForMatch(
          extractTaskTitle(rowsB[candidateIdxB])
        )
        if (normTitleB && normTitleA === normTitleB) {
          matchedIdxB = candidateIdxB
          break
        }
      }
    }

    if (matchedIdxB !== -1) {
      unmatchedB.delete(matchedIdxB)
      const rowB = rowsB[matchedIdxB]
      const tidA = extractRowTaskId(rowA) || 'SIN-ID-A'
      const tidB = extractRowTaskId(rowB) || 'SIN-ID-B'
      matchedPairs.push({
        matchMode: 'NORMALIZED_TITLE',
        taskId: `${tidA} ↔ ${tidB}`,
        taskIdA: tidA,
        taskIdB: tidB,
        rowA,
        rowB,
      })
    } else {
      stillOnlyInA.push(rowA)
    }
  }

  const onlyInA = stillOnlyInA.map((r) => {
    const cat = resolveTaskCategoryProfile(r)
    const st = resolveClickUpStatusDescriptor(r)
    return {
      side: 'ONLY_IN_A',
      taskId: extractRowTaskId(r) || 'SIN-ID',
      title: extractTaskTitle(r),
      categoryLabel: cat.granularLabel,
      statusLabel: st.displayLabel,
      assigneeLabel: extractComparableAssignees(r).summary,
      clickupUrl: r.clickupUrl || '',
    }
  })

  const onlyInB = Array.from(unmatchedB).map((idxB) => {
    const r = rowsB[idxB]
    const cat = resolveTaskCategoryProfile(r)
    const st = resolveClickUpStatusDescriptor(r)
    return {
      side: 'ONLY_IN_B',
      taskId: extractRowTaskId(r) || 'SIN-ID',
      title: extractTaskTitle(r),
      categoryLabel: cat.granularLabel,
      statusLabel: st.displayLabel,
      assigneeLabel: extractComparableAssignees(r).summary,
      clickupUrl: r.clickupUrl || '',
    }
  })

  // ==========================================================================
  // FASE 2: EVALUACIÓN TAREA POR TAREA (CLASIFICACIÓN + CAMPOS + JERARQUÍA)
  // ==========================================================================
  const classificationMismatches = []
  const fieldAndHierarchyMismatches = []
  const allCrossedTasks = []

  let macroClassificationMismatchCount = 0
  let subtypeOnlyMismatchCount = 0
  let unexpectedFieldDiscrepancyCount = 0
  let expectedMetadataFieldDiffCount = 0

  for (const pair of matchedPairs) {
    const { rowA, rowB, matchMode, taskId, taskIdA, taskIdB } = pair
    const title = extractTaskTitle(rowA) || extractTaskTitle(rowB)
    const clickupUrl = rowA.clickupUrl || rowB.clickupUrl || ''

    // 1. Clasificación Oficial vs Heurística
    const catA = resolveTaskCategoryProfile(rowA)
    const catB = resolveTaskCategoryProfile(rowB)
    const hasMacroTypeDiff = catA.macroKey !== catB.macroKey
    const hasGranularTypeDiff = catA.granularKey !== catB.granularKey

    if (hasGranularTypeDiff) {
      if (hasMacroTypeDiff) {
        macroClassificationMismatchCount += 1
      } else {
        subtypeOnlyMismatchCount += 1
      }
      classificationMismatches.push({
        taskId,
        taskIdA,
        taskIdB,
        title,
        clickupUrl,
        matchMode,
        severity: hasMacroTypeDiff ? 'CRITICAL' : 'SUBTYPE_EQUIVALENT',
        severityLabel: hasMacroTypeDiff
          ? 'Altera KPI (Categoría distinta)'
          : 'Subtipo equivalente (Ambos HU/Tarea)',
        categoryA: catA.granularLabel,
        macroA: catA.macroLabel,
        originA: catA.originLabel,
        categoryB: catB.granularLabel,
        macroB: catB.macroLabel,
        originB: catB.originLabel,
      })
    }

    // 2. Diferencias de Campos y Jerarquía
    const taskFieldDiffs = []

    // 2.a Si se cruzó por título porque el Task ID difería
    if (matchMode === 'NORMALIZED_TITLE' && taskIdA !== taskIdB) {
      taskFieldDiffs.push({
        field: 'Task ID',
        valueA: taskIdA,
        valueB: taskIdB,
        isExpectedMetadata: false,
        note: 'Emparejada por título normalizado (IDs distintos)',
      })
    }

    // 2.b Status homologado
    const statusA = resolveClickUpStatusDescriptor(rowA)
    const statusB = resolveClickUpStatusDescriptor(rowB)
    if (statusA.key !== statusB.key) {
      taskFieldDiffs.push({
        field: 'Status homologado',
        valueA: statusA.displayLabel,
        valueB: statusB.displayLabel,
        isExpectedMetadata: false,
        note: 'Etapa de flujo distinta',
      })
    }

    // 2.c Assignee (considerando herencia por Parent ID)
    const assigneeA = extractComparableAssignees(rowA)
    const assigneeB = extractComparableAssignees(rowB)
    if (assigneeA.key !== assigneeB.key) {
      const dueToParentInheritance =
        isColAsymmetric('parentId') &&
        ((assigneeA.inherited && assigneeB.key === 'sin asignar') ||
          (assigneeB.inherited && assigneeA.key === 'sin asignar'))
      const dueToMissingAssigneeCol = isColAsymmetric('assignee')
      taskFieldDiffs.push({
        field: 'Assignee',
        valueA: assigneeA.summary,
        valueB: assigneeB.summary,
        isExpectedMetadata: dueToParentInheritance || dueToMissingAssigneeCol,
        note: dueToParentInheritance
          ? 'Heredado desde tarea padre cuando existe Parent ID'
          : 'Asignación distinta',
      })
    }

    // 2.d Relación Parent ID / Subtarea huérfana
    const hierA = extractComparableHierarchy(rowA)
    const hierB = extractComparableHierarchy(rowB)
    if (hierA.signature !== hierB.signature) {
      const expectedParent = isColAsymmetric('parentId')
      taskFieldDiffs.push({
        field: 'Parent ID / Jerarquía',
        valueA: hierA.summary,
        valueB: hierB.summary,
        isExpectedMetadata: expectedParent,
        note: expectedParent
          ? 'Columna Parent ID ausente en uno de los CSV'
          : 'Vínculo padre/subtarea distinto',
      })
    }

    // 2.e Complejidad
    const compA = normalizeComplexityLevel(
      rowA['Complejidad (drop down)'] ?? rowA['Complejidad'] ?? rowA.complexity
    )
    const compB = normalizeComplexityLevel(
      rowB['Complejidad (drop down)'] ?? rowB['Complejidad'] ?? rowB.complexity
    )
    if (compA !== compB) {
      const expectedComp = isColAsymmetric('complexity')
      taskFieldDiffs.push({
        field: 'Complejidad',
        valueA: compA,
        valueB: compB,
        isExpectedMetadata: expectedComp,
        note: expectedComp
          ? 'Columna Complejidad ausente en uno de los CSV'
          : 'Complejidad distinta',
      })
    }

    // 2.f Fechas clave
    const datesA = extractComparableDates(rowA)
    const datesB = extractComparableDates(rowB)
    const startDiff = datesA.start !== datesB.start
    const devEndDiff = datesA.devEnd !== datesB.devEnd
    const closedDiff = datesA.closed !== datesB.closed
    if (startDiff || devEndDiff || closedDiff) {
      const onlyExpectedDateCols =
        (!startDiff || isColAsymmetric('startDate')) &&
        (!devEndDiff || isColAsymmetric('devEndDate')) &&
        (!closedDiff || isColAsymmetric('dateClosed') || isColAsymmetric('devEndDate'))
      taskFieldDiffs.push({
        field: 'Fechas de Ciclo',
        valueA: datesA.summary,
        valueB: datesB.summary,
        isExpectedMetadata: onlyExpectedDateCols,
        note: onlyExpectedDateCols
          ? 'Columna(s) de cierre/inicio no exportadas en uno de los CSV'
          : 'Fechas registradas difieren',
      })
    }

    // 2.g Tags / Versiones / Plataforma
    const tagsA = extractComparableTagsAndVersions(rowA)
    const tagsB = extractComparableTagsAndVersions(rowB)
    if (tagsA.signature !== tagsB.signature) {
      const expectedTags = isColAsymmetric('tags')
      taskFieldDiffs.push({
        field: 'Tags / Versiones',
        valueA: tagsA.summary,
        valueB: tagsB.summary,
        isExpectedMetadata: expectedTags,
        note: expectedTags
          ? 'Columna Tags no incluida en exportación recortada'
          : 'Etiquetas o versión difieren',
      })
    }

    const hasUnexpectedFieldDiff = taskFieldDiffs.some((d) => !d.isExpectedMetadata)
    if (taskFieldDiffs.length > 0) {
      if (hasUnexpectedFieldDiff) {
        unexpectedFieldDiscrepancyCount += 1
      } else {
        expectedMetadataFieldDiffCount += 1
      }
      fieldAndHierarchyMismatches.push({
        taskId,
        title,
        clickupUrl,
        matchMode,
        hasUnexpectedFieldDiff,
        diffs: taskFieldDiffs,
      })
    }

    const hasAnyIncongruence =
      hasGranularTypeDiff || taskFieldDiffs.length > 0 || matchMode !== 'TASK_ID'

    const hasCriticalDiscrepancy =
      hasMacroTypeDiff || hasUnexpectedFieldDiff || matchMode !== 'TASK_ID'

    allCrossedTasks.push({
      taskId,
      taskIdA,
      taskIdB,
      title,
      clickupUrl,
      matchMode,
      categoryA: catA.granularLabel,
      originA: catA.originLabel,
      categoryB: catB.granularLabel,
      originB: catB.originLabel,
      statusA: statusA.displayLabel,
      statusB: statusB.displayLabel,
      assigneeA: assigneeA.summary,
      assigneeB: assigneeB.summary,
      hasMacroTypeDiff,
      hasGranularTypeDiff,
      fieldDiffs: taskFieldDiffs,
      hasAnyIncongruence,
      hasCriticalDiscrepancy,
    })
  }

  // ==========================================================================
  // FASE 3: TABLA DE PARIDAD DE LOS 7 KPIS PRINCIPALES (LADO A LADO + DELTA Δ)
  // ==========================================================================
  const execA = snapshotA.executiveSummary || {}
  const execB = snapshotB.executiveSummary || {}
  const typeA = snapshotA.typeSummary
  const typeB = snapshotB.typeSummary

  const leadA = snapshotA.kpis?.adv01LeadTime || {}
  const leadB = snapshotB.kpis?.adv01LeadTime || {}
  const leadDaysA =
    leadA.evaluatedTasksCount > 0
      ? Number(leadA.globalMedianDays ?? leadA.globalAverageDays ?? 0)
      : 0
  const leadDaysB =
    leadB.evaluatedTasksCount > 0
      ? Number(leadB.globalMedianDays ?? leadB.globalAverageDays ?? 0)
      : 0

  const husTasksA = Number(typeA.userStoriesCount || 0) + Number(typeA.tasksCount || 0)
  const husTasksB = Number(typeB.userStoriesCount || 0) + Number(typeB.tasksCount || 0)

  const bugsKpiA = Number(execA.totalBugsCount ?? typeA.bugsCount ?? 0)
  const bugsKpiB = Number(execB.totalBugsCount ?? typeB.bugsCount ?? 0)

  const buildKpiRow = ({
    key,
    label,
    numA,
    numB,
    displayA,
    displayB,
    subA = '',
    subB = '',
    unit = '',
    decimals = 0,
    expectedWhenAsymmetricCols = [],
  }) => {
    const rawDelta = Number((numB - numA).toFixed(decimals > 0 ? decimals : 2))
    const isZero = Math.abs(rawDelta) < 0.001
    const isExpectedMetaVariation =
      !isZero &&
      expectedWhenAsymmetricCols.length > 0 &&
      expectedWhenAsymmetricCols.some((colKey) => isColAsymmetric(colKey))

    return {
      key,
      label,
      numA,
      numB,
      displayA,
      displayB,
      subA,
      subB,
      deltaNumeric: rawDelta,
      deltaFormatted: formatSignedDelta(rawDelta, unit, decimals),
      status: isZero
        ? 'MATCH'
        : isExpectedMetaVariation
          ? 'EXPECTED_META'
          : 'MISMATCH',
    }
  }

  const kpiParityRows = [
    buildKpiRow({
      key: 'totalTasks',
      label: 'Total Tareas',
      numA: snapshotA.rowCount,
      numB: snapshotB.rowCount,
      displayA: `${snapshotA.rowCount}`,
      displayB: `${snapshotB.rowCount}`,
      subA: `${execA.totalTasksCount ?? typeA.nonEpicRowsCount} entregables`,
      subB: `${execB.totalTasksCount ?? typeB.nonEpicRowsCount} entregables`,
    }),
    buildKpiRow({
      key: 'totalBugs',
      label: 'Total Bugs',
      numA: bugsKpiA,
      numB: bugsKpiB,
      displayA: `${bugsKpiA}`,
      displayB: `${bugsKpiB}`,
      subA: `${snapshotA.kpis?.adv02Bugs?.resolvedBugsCount ?? 0} resueltos`,
      subB: `${snapshotB.kpis?.adv02Bugs?.resolvedBugsCount ?? 0} resueltos`,
    }),
    buildKpiRow({
      key: 'husAndTasks',
      label: 'HUs / Tareas',
      numA: husTasksA,
      numB: husTasksB,
      displayA: `${husTasksA}`,
      displayB: `${husTasksB}`,
      subA: `${typeA.userStoriesCount} HUs · ${typeA.tasksCount} Tasks`,
      subB: `${typeB.userStoriesCount} HUs · ${typeB.tasksCount} Tasks`,
    }),
    buildKpiRow({
      key: 'epics',
      label: 'Épicas',
      numA: typeA.epicsCount,
      numB: typeB.epicsCount,
      displayA: `${typeA.epicsCount}`,
      displayB: `${typeB.epicsCount}`,
      subA: 'Hitos / Contenedores',
      subB: 'Hitos / Contenedores',
    }),
    buildKpiRow({
      key: 'completionRate',
      label: '% Avance General',
      numA: Number(execA.completionRatePercent || 0),
      numB: Number(execB.completionRatePercent || 0),
      displayA: `${Number(execA.completionRatePercent || 0)}%`,
      displayB: `${Number(execB.completionRatePercent || 0)}%`,
      subA: `${execA.completedTasksCount || 0}/${execA.totalTasksCount || 0} aprobadas`,
      subB: `${execB.completedTasksCount || 0}/${execB.totalTasksCount || 0} aprobadas`,
      unit: '%',
      decimals: 1,
    }),
    buildKpiRow({
      key: 'cleanValuePoints',
      label: 'Valor Limpio (pts)',
      numA: Number(execA.netCleanWeightedPoints || 0),
      numB: Number(execB.netCleanWeightedPoints || 0),
      displayA: `${Number(execA.netCleanWeightedPoints || 0)} pts`,
      displayB: `${Number(execB.netCleanWeightedPoints || 0)} pts`,
      subA: `Aprob: ${execA.approvedWeightedPoints || 0} · Bugs: ${execA.bugsWeightedPoints || 0}`,
      subB: `Aprob: ${execB.approvedWeightedPoints || 0} · Bugs: ${execB.bugsWeightedPoints || 0}`,
      unit: 'pts',
      decimals: 1,
      expectedWhenAsymmetricCols: ['complexity'],
    }),
    buildKpiRow({
      key: 'constructionLeadTime',
      label: 'Tiempo Real de Construcción',
      numA: leadDaysA,
      numB: leadDaysB,
      displayA: `${Number(leadDaysA.toFixed(1))} días`,
      displayB: `${Number(leadDaysB.toFixed(1))} días`,
      subA: `${leadA.evaluatedTasksCount || 0} tareas medidas`,
      subB: `${leadB.evaluatedTasksCount || 0} tareas medidas`,
      unit: 'días',
      decimals: 1,
      expectedWhenAsymmetricCols: ['startDate', 'devEndDate', 'dateClosed'],
    }),
  ]

  // ==========================================================================
  // FASE 4: SEMÁFORO SUPERIOR DE PARIDAD
  // ==========================================================================
  const hasCoreKpiMismatch = kpiParityRows.some((r) => r.status === 'MISMATCH')
  const hasPresenceDiscrepancy = onlyInA.length > 0 || onlyInB.length > 0

  let semaphoreState = PARITY_SEMAPHORE_STATES.FULL_PARITY
  let semaphoreReason =
    'Ambos Sprints coinciden al 100% en filas, clasificación funcional, estados, KPIs y campos operativos.'

  if (
    hasPresenceDiscrepancy ||
    macroClassificationMismatchCount > 0 ||
    hasCoreKpiMismatch ||
    unexpectedFieldDiscrepancyCount > 0
  ) {
    semaphoreState = PARITY_SEMAPHORE_STATES.DISCREPANCY
    const reasons = []
    if (hasPresenceDiscrepancy) {
      reasons.push(
        `${onlyInA.length + onlyInB.length} fila(s) sin paridad de presencia`
      )
    }
    if (macroClassificationMismatchCount > 0) {
      reasons.push(
        `${macroClassificationMismatchCount} incongruencia(s) de clasificación funcional (Bug ↔ HU/Tarea/Épica)`
      )
    }
    if (hasCoreKpiMismatch) {
      const badKpis = kpiParityRows
        .filter((k) => k.status === 'MISMATCH')
        .map((k) => k.label)
      reasons.push(`variación en KPI(s): ${badKpis.join(', ')}`)
    }
    if (unexpectedFieldDiscrepancyCount > 0) {
      reasons.push(
        `${unexpectedFieldDiscrepancyCount} tarea(s) con discrepancias de campos presentes`
      )
    }
    semaphoreReason = `Se detectó: ${reasons.join(' · ')}.`
  } else if (
    kpiParityRows.some((r) => r.status === 'EXPECTED_META') ||
    expectedMetadataFieldDiffCount > 0 ||
    subtypeOnlyMismatchCount > 0 ||
    asymmetricMissingColumns.length > 0
  ) {
    semaphoreState = PARITY_SEMAPHORE_STATES.EXPECTED_VARIATION
    const omittedColsText =
      asymmetricMissingColumns.length > 0
        ? asymmetricMissingColumns.map((c) => c.label).join(', ')
        : 'columnas extendidas de ClickUp'
    semaphoreReason = `Conteos de Tareas, Bugs, HUs/Tareas, Épicas y % Avance cuadran al 100%. Las variaciones responden únicamente a columnas omitidas por exportación (${omittedColsText}).`
  }

  const matchedByIdCount = matchedPairs.filter(
    (p) => p.matchMode === 'TASK_ID'
  ).length
  const matchedByTitleCount = matchedPairs.filter(
    (p) => p.matchMode === 'NORMALIZED_TITLE'
  ).length

  return {
    generatedAt: new Date().toISOString(),
    sprintA: {
      id: snapshotA.id,
      name: snapshotA.name,
      portfolioName: snapshotA.portfolioName,
      shortFormat: snapshotA.shortFormat,
      rawColumnCount: snapshotA.rawColumnCount,
      rowCount: snapshotA.rowCount,
    },
    sprintB: {
      id: snapshotB.id,
      name: snapshotB.name,
      portfolioName: snapshotB.portfolioName,
      shortFormat: snapshotB.shortFormat,
      rawColumnCount: snapshotB.rawColumnCount,
      rowCount: snapshotB.rowCount,
    },
    semaphore: {
      ...PARITY_SEMAPHORE_META[semaphoreState],
      reason: semaphoreReason,
    },
    asymmetricMissingColumns,
    kpiParityRows,
    presenceSummary: {
      rowsInA: rowsA.length,
      rowsInB: rowsB.length,
      matchedTotal: matchedPairs.length,
      matchedByIdCount,
      matchedByTitleCount,
      onlyInACount: onlyInA.length,
      onlyInBCount: onlyInB.length,
      onlyInA,
      onlyInB,
    },
    classificationSummary: {
      totalMismatches: classificationMismatches.length,
      macroMismatchCount: macroClassificationMismatchCount,
      subtypeOnlyCount: subtypeOnlyMismatchCount,
      items: classificationMismatches,
    },
    fieldDiffSummary: {
      totalTasksWithDiffs: fieldAndHierarchyMismatches.length,
      unexpectedCount: unexpectedFieldDiscrepancyCount,
      expectedMetadataCount: expectedMetadataFieldDiffCount,
      items: fieldAndHierarchyMismatches,
    },
    allCrossedTasks,
    incongruentCrossedTasks: allCrossedTasks.filter((t) => t.hasAnyIncongruence),
  }
}

/**
 * Construye un reporte compacto y estructurado en Markdown listo para copiar al portapapeles
 * durante sesiones de auditoría y certificación QA.
 *
 * @param {Object} report - Objeto retornado por `compareSprintsParity`
 * @returns {string} Resumen ejecutivo en Markdown
 */
export function buildParityMarkdownReport(report) {
  if (!report) return ''

  const lines = [
    `# 🧪 Reporte QA — Paridad A/B entre Sprints`,
    `- **Resultado:** ${report.semaphore.label}`,
    `- **Diagnóstico:** ${report.semaphore.reason}`,
    `- **Sprint Base (A):** [${report.sprintA.portfolioName}] ${report.sprintA.name} · \`${report.sprintA.shortFormat}\` (${report.sprintA.rawColumnCount} cols · ${report.sprintA.rowCount} filas)`,
    `- **Sprint Comparado (B):** [${report.sprintB.portfolioName}] ${report.sprintB.name} · \`${report.sprintB.shortFormat}\` (${report.sprintB.rawColumnCount} cols · ${report.sprintB.rowCount} filas)`,
    ``,
    `## 1. Paridad de KPIs Principales`,
    `| KPI | Sprint A | Sprint B | Delta (Δ) | Estado |`,
    `| :--- | :---: | :---: | :---: | :---: |`,
  ]

  for (const row of report.kpiParityRows) {
    const stText =
      row.status === 'MATCH'
        ? '✓ Paridad'
        : row.status === 'EXPECTED_META'
          ? '≈ Esperado (Metadato)'
          : '⚠ Discrepancia'
    lines.push(
      `| **${row.label}** | ${row.displayA} | ${row.displayB} | \`${row.deltaFormatted}\` | ${stText} |`
    )
  }

  const p = report.presenceSummary
  lines.push(
    ``,
    `## 2. Cuadre de Filas y Presencia`,
    `- Cruzadas por \`Task ID\`: **${p.matchedByIdCount}** · Por Título Normalizado: **${p.matchedByTitleCount}**`,
    `- Faltantes en B (Solo en A): **${p.onlyInACount}** · Faltantes en A (Solo en B): **${p.onlyInBCount}**`
  )

  for (const item of p.onlyInA) {
    lines.push(`  - [Solo en A] \`#${item.taskId}\` ${item.title} (${item.categoryLabel} · ${item.statusLabel})`)
  }
  for (const item of p.onlyInB) {
    lines.push(`  - [Solo en B] \`#${item.taskId}\` ${item.title} (${item.categoryLabel} · ${item.statusLabel})`)
  }

  lines.push(
    ``,
    `## 3. Incongruencias de Clasificación (${report.classificationSummary.totalMismatches})`
  )
  if (report.classificationSummary.items.length === 0) {
    lines.push(`- ✓ 0 discrepancias de clasificación entre A y B.`)
  } else {
    for (const c of report.classificationSummary.items) {
      lines.push(
        `- \`#${c.taskId}\` **${c.title}**: A = **${c.categoryA}** _(${c.originA})_ ↔ B = **${c.categoryB}** _(${c.originB})_ [${c.severityLabel}]`
      )
    }
  }

  lines.push(
    ``,
    `## 4. Diferencias de Campos y Jerarquía (${report.fieldDiffSummary.totalTasksWithDiffs} tareas)`
  )
  if (report.fieldDiffSummary.items.length === 0) {
    lines.push(`- ✓ 0 diferencias de campos o jerarquía en tareas cruzadas.`)
  } else {
    for (const f of report.fieldDiffSummary.items.slice(0, 40)) {
      const detail = f.diffs
        .map(
          (d) =>
            `${d.field}: "${d.valueA}" → "${d.valueB}"${d.isExpectedMetadata ? ' (esperado por columna ausente)' : ''}`
        )
        .join(' | ')
      lines.push(`- \`#${f.taskId}\` **${f.title}**: ${detail}`)
    }
    if (report.fieldDiffSummary.items.length > 40) {
      lines.push(
        `- ... y ${report.fieldDiffSummary.items.length - 40} tarea(s) adicional(es) con variaciones de metadatos.`
      )
    }
  }

  return lines.join('\n')
}
