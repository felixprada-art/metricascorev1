/**
 * ============================================================================
 * Dominio / Schema: taskHierarchy.js
 * Descripción:
 *   Motor jerárquico de 2 fases y compuerta de alcance por Sprint para ClickUp:
 *   - Fase 1: Indexa el 100% de las filas por `Task ID` antes de cualquier filtro.
 *   - Fase 2: Construye el grafo ascendente con `Parent ID` (prioridad) y `Subtask ID's`.
 *   - Resolución recursiva con protección anti-ciclos:
 *     * Asocia `parentEpicId` y `parentEpicName` del Hito/Épica raíz.
 *     * Calcula `descendantCount` real (descendientes directos + anidados).
 *     * Hereda `Assignee` desde el ancestro entregable más cercano.
 *     * Hereda `Sprints` desde el ancestro más cercano.
 *   - Compuerta de Scoping: Aísla el universo estricto del Sprint objetivo
 *     (evita contaminación de tareas externas de otros sprints o backlog).
 * ============================================================================
 */

import {
  classifyClickUpTaskType,
  isEpicMilestoneTask
} from './clickupStatusVocabulary.js'

/**
 * Normaliza cualquier ID limpiando corchetes, comillas y '#'
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeTaskId(value) {
  if (value === null || value === undefined) return ''
  return String(value).replace(/[\[\]"'#]/g, '').trim()
}

/**
 * Verifica si un campo de texto o arreglo posee un valor significativo.
 * Descarta valores vacíos, nulos, marcadores de ausencia de valor (ej. "unassigned",
 * "sin asignar", "n/a", "none") y cadenas consistentes únicamente de guiones ("-", "—", "–").
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function hasMeaningfulValue(value) {
  if (value === null || value === undefined) return false
  if (Array.isArray(value)) return value.some(hasMeaningfulValue)
  const s = String(value).replace(/[\[\]"']/g, '').trim().toLowerCase()
  if (
    s === '' ||
    s === 'unassigned' ||
    s === 'sin asignar' ||
    s === 'n/a' ||
    s === 'none' ||
    s === 'null'
  ) {
    return false
  }
  // Descarta si solo contiene guiones simples, guiones medios/largos, espacios o puntos
  if (s.replace(/[-—–_.\s]/g, '') === '') {
    return false
  }
  return true
}

/**
 * Extrae el Task ID canónico de una fila.
 * @param {Object} row
 * @returns {string}
 */
export function extractRowTaskId(row) {
  return normalizeTaskId(row?.['Task ID'] ?? row?.task_id ?? row?.taskId ?? row?.id)
}

/**
 * Divide una cadena o arreglo de IDs en una lista normalizada.
 * @param {unknown} raw
 * @returns {Array<string>}
 */
export function splitNormalizedIds(raw) {
  if (Array.isArray(raw)) return raw.map(normalizeTaskId).filter(Boolean)
  const s = String(raw ?? '').trim()
  if (!s || s === '[]') return []
  return s.replace(/[\[\]]/g, '').split(',').map(normalizeTaskId).filter(Boolean)
}

/**
 * Normaliza el identificador de un Sprint para comparaciones insensibles a formato.
 * E.g. "Sprint 08", "Sprint 8", "sprint-8" -> "sprint-8"
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeSprintIdentifier(raw) {
  if (!raw) return ''
  const s = String(raw).trim().toLowerCase()
  const m = s.match(/\bsprint[-_\s]*0*(\d+)\b/i)
  if (m) return `sprint-${m[1]}`
  return s.replace(/[\[\]{}"']/g, '').trim()
}

/**
 * Construye la ruta jerárquica legible de ClickUp 'Space ➔ Folder ➔ List'
 * a partir de las columnas respectivas para facilitar la auditoría y corrección.
 *
 * @param {Object} row - Fila sanitizada de ClickUp
 * @returns {string} Ruta formateada
 */
export function buildClickUpPath(row) {
  if (!row || typeof row !== 'object') return 'ClickUp'
  const space = String(row['Space'] ?? row.space ?? '').trim()
  const folder = String(row['Folder'] ?? row.folder ?? '').trim()
  const list = String(row['List'] ?? row.list ?? '').trim()
  const parts = [space, folder, list].filter(Boolean)
  return parts.length > 0 ? parts.join(' ➔ ') : 'ClickUp'
}

/**
 * Determina si una fila pertenece legítimamente al alcance del Sprint objetivo
 * y diagnostica cualquier incongruencia de datos según la especificación técnica.
 *
 * Clasificación de Incongruencias:
 *   1. 'TAREA_ARCHIVADA' -> Archived es true en ClickUp.
 *   2. 'OTRO_SPRINT' -> Pertenece explícitamente a otro sprint y no incluye el actual.
 *   3. 'SUBTAREA_HUERFANA' -> Posee Parent ID pero el padre no está o no tiene sprint, y la subtarea no tiene sprint.
 *   4. 'SIN_SPRINT_ASIGNADO' -> Sprints vacío y está fuera del alcance (ej. Backlog o lista general).
 *
 * @param {Object} row - Fila enriquecida
 * @param {string} [targetSprintName] - Nombre del sprint objetivo
 * @param {Map<string, Object>} [taskIndex=null] - Índice opcional de tareas por ID para validar padres
 * @returns {{ isOfficialSprintTask: boolean, incongruenceType: string|null, incongruenceLabel: string|null }}
 */
export function diagnoseSprintRowScope(row, targetSprintName, taskIndex = null) {
  if (!row || typeof row !== 'object') {
    return {
      isOfficialSprintTask: false,
      incongruenceType: 'SIN_SPRINT_ASIGNADO',
      incongruenceLabel: 'Sin Sprint en ClickUp',
    }
  }

  // 1. Tarea Archivada en ClickUp
  const isArchived = String(row['Archived'] ?? row.archived ?? '').trim().toLowerCase() === 'true'
  if (isArchived) {
    return {
      isOfficialSprintTask: false,
      incongruenceType: 'TAREA_ARCHIVADA',
      incongruenceLabel: 'Archivada',
    }
  }

  if (!targetSprintName) {
    return {
      isOfficialSprintTask: true,
      incongruenceType: null,
      incongruenceLabel: null,
    }
  }

  const targetKey = normalizeSprintIdentifier(targetSprintName)
  if (!targetKey) {
    return {
      isOfficialSprintTask: true,
      incongruenceType: null,
      incongruenceLabel: null,
    }
  }

  // 2. Evaluar columna 'Sprints' (#26) (tolerando corchetes '[', llaves '{' y múltiples sprints por coma)
  const rawSprints = String(row['Sprints'] ?? row.sprints ?? '').trim()
  const tokens = rawSprints
    ? rawSprints
        .replace(/[\[\]{}]/g, '')
        .split(/[,;|]/)
        .map((t) => t.trim().replace(/^["']+|["']+$/g, '').trim())
        .filter((t) => Boolean(t) && t.replace(/[-—–_.\s]/g, '') !== '')
    : []

  const matchesTarget = tokens.some((t) => normalizeSprintIdentifier(t) === targetKey)
  if (matchesTarget) {
    return {
      isOfficialSprintTask: true,
      incongruenceType: null,
      incongruenceLabel: null,
    }
  }

  // 3. Evaluar columna 'List' (#21)
  const rawList = String(row['List'] ?? row.list ?? '').trim()
  if (rawList && normalizeSprintIdentifier(rawList) === targetKey) {
    return {
      isOfficialSprintTask: true,
      incongruenceType: null,
      incongruenceLabel: null,
    }
  }

  // 4. Evaluar columna 'Folder' (#20)
  const rawFolder = String(row['Folder'] ?? row.folder ?? '').trim()
  if (rawFolder && normalizeSprintIdentifier(rawFolder) === targetKey) {
    return {
      isOfficialSprintTask: true,
      incongruenceType: null,
      incongruenceLabel: null,
    }
  }

  // 5. Evaluar si heredó el sprint de un ancestro directo
  if (row.sprintInherited && rawSprints && normalizeSprintIdentifier(rawSprints) === targetKey) {
    return {
      isOfficialSprintTask: true,
      incongruenceType: null,
      incongruenceLabel: null,
    }
  }

  // 6. Si tiene tokens explícitos de otros sprints (ej. "sprint-7") y no incluye el target
  const hasOtherSprintTokens = tokens.some((t) => {
    const k = normalizeSprintIdentifier(t)
    return k.startsWith('sprint-') && k !== targetKey
  })
  if (hasOtherSprintTokens) {
    return {
      isOfficialSprintTask: false,
      incongruenceType: 'OTRO_SPRINT',
      incongruenceLabel: 'De otro Sprint',
    }
  }

  // 7. Evaluar subtareas con Parent ID
  const rawPid = normalizeTaskId(row['Parent ID'] ?? row.parent_id ?? row.parentTaskId)
  if (rawPid) {
    const parentRow = taskIndex ? taskIndex.get(rawPid) : null
    if (parentRow) {
      const parentDiagnosis = diagnoseSprintRowScope(parentRow, targetSprintName, taskIndex)
      if (parentDiagnosis.isOfficialSprintTask) {
        return {
          isOfficialSprintTask: true,
          incongruenceType: null,
          incongruenceLabel: null,
        }
      }
    }
    return {
      isOfficialSprintTask: false,
      incongruenceType: 'SUBTAREA_HUERFANA',
      incongruenceLabel: 'Subtarea Huérfana',
    }
  }

  // 8. Tarea sin sprint asignado y fuera del alcance
  return {
    isOfficialSprintTask: false,
    incongruenceType: 'SIN_SPRINT_ASIGNADO',
    incongruenceLabel: 'Sin Sprint en ClickUp',
  }
}

/**
 * Predicado de alcance que determina si una fila es oficial del Sprint.
 *
 * @param {Object} row - Fila enriquecida
 * @param {string} [targetSprintName] - Nombre del sprint objetivo
 * @returns {boolean}
 */
export function isRowInSprintScope(row, targetSprintName) {
  if (row && typeof row === 'object' && typeof row.isOfficialSprintTask === 'boolean') {
    return row.isOfficialSprintTask
  }
  return diagnoseSprintRowScope(row, targetSprintName).isOfficialSprintTask
}

/**
 * Enriquece las filas de ClickUp aplicando el motor jerárquico de 2 fases
 * y aislando el universo de datos mediante compuertas de Sprint.
 *
 * @param {Array<Object>} rows - Filas crudas/sanitizadas
 * @param {Object} [options={}] - Configuración opcional
 * @param {string} [options.targetSprintName] - Sprint objetivo para aislar alcance
 * @returns {Array<Object>} Filas enriquecidas con árbol resuelto
 */
export function enrichRowsWithHierarchy(rows, options = {}) {
  const source = Array.isArray(rows) ? rows : []
  if (source.length === 0) return []

  // Clonación superficial y limpieza de banderas sintéticas previas para re-hidratación pura en caliente
  const out = source.map((r) => {
    if (!r || typeof r !== 'object') return r
    const clone = { ...r }
    if (clone.assigneeInherited) {
      clone['Assignee'] = ''
      delete clone.assigneeInherited
    }
    if (clone.sprintInherited) {
      clone['Sprints'] = ''
      delete clone.sprintInherited
    }
    delete clone.isEpic
    delete clone.descendantIds
    delete clone.descendantCount
    delete clone.parentEpicId
    delete clone.parentEpicName
    delete clone.parentTaskId
    delete clone.hierarchyDepth
    delete clone.isOfficialSprintTask
    delete clone.incongruenceType
    delete clone.incongruenceLabel
    delete clone.clickupPath
    return clone
  })

  // ==========================================================================
  // FASE 1: INDEXACIÓN GLOBAL EN O(N)
  // ==========================================================================
  const index = new Map()
  for (const row of out) {
    if (!row || typeof row !== 'object') continue
    const id = extractRowTaskId(row)
    if (id) index.set(id, row)
  }

  // Construir mapa de paternidad: childId -> parentId
  // Prioridad 1: 'Parent ID' (columna explícita en cada subtarea de ClickUp)
  // Prioridad 2: 'Subtask ID\'s' (lista de hijos en la tarea padre)
  const parentOf = new Map()
  for (const row of out) {
    if (!row || typeof row !== 'object') continue
    const id = extractRowTaskId(row)
    if (!id) continue
    const pid = normalizeTaskId(row['Parent ID'] ?? row.parent_id ?? row.parentTaskId)
    if (pid && pid !== id && index.has(pid)) {
      parentOf.set(id, pid)
    }
  }

  for (const row of out) {
    if (!row || typeof row !== 'object') continue
    const id = extractRowTaskId(row)
    if (!id) continue
    const subtaskIds = splitNormalizedIds(row["Subtask ID's"] ?? row.subtask_ids ?? row['Subtasks'])
    for (const childId of subtaskIds) {
      if (childId !== id && index.has(childId) && !parentOf.has(childId)) {
        parentOf.set(childId, id)
      }
    }
  }

  // Pre-clasificar Épicas raíz
  const epicDescendantsMap = new Map()
  for (const row of out) {
    if (!row || typeof row !== 'object') continue
    row.isEpic = isEpicMilestoneTask(row)
    if (row.isEpic) {
      epicDescendantsMap.set(extractRowTaskId(row), new Set())
    }
  }

  // ==========================================================================
  // FASE 2: RESOLUCIÓN ASCENDENTE RECURSIVA (BOTTOM-UP) CON ANTI-CICLOS
  // ==========================================================================
  for (const row of out) {
    if (!row || typeof row !== 'object') continue
    const id = extractRowTaskId(row)

    const ancestorChain = []
    if (id) {
      const visited = new Set([id])
      let currentParentId = parentOf.get(id)
      while (currentParentId && !visited.has(currentParentId) && index.has(currentParentId)) {
        ancestorChain.push(index.get(currentParentId))
        visited.add(currentParentId)
        currentParentId = parentOf.get(currentParentId)
      }
    }

    row.parentTaskId = ancestorChain.length > 0 ? extractRowTaskId(ancestorChain[0]) : null
    row.hierarchyDepth = ancestorChain.length

    // 1. Resolver Hito / Épica Contenedora más cercana
    const epicAncestor = ancestorChain.find((a) => a.isEpic) || null
    if (epicAncestor) {
      row.parentEpicId = extractRowTaskId(epicAncestor)
      row.parentEpicName = String(epicAncestor['Task Name'] ?? epicAncestor.name ?? '').trim() || null
    } else if (!row.isEpic) {
      row.parentEpicId = row.parentEpicId ?? null
      row.parentEpicName = row.parentEpicName ?? null
    }

    // Registrar descendientes reales en todas las épicas ancestras
    if (id) {
      for (const ancestor of ancestorChain) {
        if (ancestor.isEpic) {
          const aid = extractRowTaskId(ancestor)
          epicDescendantsMap.get(aid)?.add(id)
        }
      }
    }

    // 2. Herencia de Assignee (desde el primer ancestro entregable con responsable)
    if (!hasMeaningfulValue(row['Assignee'])) {
      const deliverableWithAssignee = ancestorChain.find(
        (a) => !a.isEpic && hasMeaningfulValue(a['Assignee'])
      )
      if (deliverableWithAssignee) {
        row['Assignee'] = deliverableWithAssignee['Assignee']
        row.assigneeInherited = true
      }
    }

    // 3. Herencia de Sprints (desde el primer ancestro con valor)
    if (!hasMeaningfulValue(row['Sprints'])) {
      const ancestorWithSprint = ancestorChain.find((a) => hasMeaningfulValue(a['Sprints']))
      if (ancestorWithSprint) {
        row['Sprints'] = ancestorWithSprint['Sprints']
        row.sprintInherited = true
      }
    }
  }

  // 4. Calcular el total real de descendientes para cada Épica
  for (const row of out) {
    if (row && row.isEpic) {
      const descendantsSet = epicDescendantsMap.get(extractRowTaskId(row)) || new Set()
      row.descendantIds = Array.from(descendantsSet)
      row.descendantCount = descendantsSet.size
    }
  }

  // ==========================================================================
  // DIAGNÓSTICO E HIGIENE DE ALCANCE POR SPRINT (SIN DESCARTAR NINGUNA FILA)
  // ==========================================================================
  const rawTargetSprint = options.targetSprintName || options.sprintName || ''
  const datasetHasSprintOrContainerCols = out.some(
    (r) =>
      r &&
      typeof r === 'object' &&
      (hasMeaningfulValue(r['Sprints'] ?? r.sprints) ||
        hasMeaningfulValue(r['List'] ?? r.list) ||
        hasMeaningfulValue(r['Folder'] ?? r.folder))
  )
  const targetSprint = datasetHasSprintOrContainerCols ? rawTargetSprint : ''

  for (const row of out) {
    if (!row || typeof row !== 'object') continue
    const diagnosis = diagnoseSprintRowScope(row, targetSprint, index)
    row.isOfficialSprintTask = diagnosis.isOfficialSprintTask
    row.incongruenceType = diagnosis.incongruenceType
    row.incongruenceLabel = diagnosis.incongruenceLabel
    row.clickupPath = buildClickUpPath(row)
  }

  return out
}
