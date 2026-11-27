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
  const s = String(raw).replace(/[\[\]{}"']/g, '').trim().toLowerCase()
  const directMatch = s.match(/\bsprint[-_\s#]*0*(\d+)\b/i)
  if (directMatch && !/^(?:19|20)\d{2}$/.test(directMatch[1])) {
    return `sprint-${directMatch[1]}`
  }

  // Tolera alias de squad o conectores entre 'Sprint' y el número antes de paréntesis de fechas
  // (ej. "Sprint Blockchain - 11 (16/11 - 27/11)" -> "sprint-11")
  const headWithoutDates = s.replace(/\([^)]*\)/g, ' ').trim()
  const flexibleMatch = headWithoutDates.match(
    /\bsprint\b(?:[\s\-–—_#:]+|[a-záéíóúüñ]+){0,6}?\s+0*(\d{1,3})\b/i
  )
  if (flexibleMatch && !/^(?:19|20)\d{2}$/.test(flexibleMatch[1])) {
    return `sprint-${flexibleMatch[1]}`
  }

  return s
}

/**
 * Identifica la familia canónica del Squad (`backend`, `mobile`, `blockchain`, `web`, `dinacode`)
 * a partir de cualquier identificador de producto, nombre de tablero, carpeta, lista, épica o sprint.
 *
 * @param {unknown} rawText
 * @param {{ strictParentMode?: boolean }} [options={}]
 * @returns {'backend'|'mobile'|'blockchain'|'web'|'dinacode'|''}
 */
export function resolveSquadFamilyFromText(rawText, options = {}) {
  if (rawText === null || rawText === undefined) return ''
  const clean = String(rawText)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
  if (!clean) return ''

  const strictParentMode = Boolean(options?.strictParentMode)

  if (!strictParentMode) {
    if (clean === '001' || clean === 'prod-001' || clean === 'area-backend') return 'backend'
    if (clean === '002' || clean === 'prod-002' || clean === 'area-blockchain') return 'blockchain'
    if (
      clean === '003' ||
      clean === 'prod-003' ||
      clean === 'area-mobile' ||
      clean === 'area-movil' ||
      clean === 'area-app-mobile'
    ) {
      return 'mobile'
    }
    if (clean === '004' || clean === 'prod-004' || clean === 'area-web' || clean === 'area-app-web') {
      return 'web'
    }
    if (clean === '005' || clean === 'prod-005' || clean === 'area-dinacode') return 'dinacode'
  }

  if (
    /\bapp\s*movil\b|\bapp\s*mobile\b|\bmobile\s*app\b|\bfront(?:end)?\s*movil\b|\bfront(?:end)?\s*mobile\b|\bsprint\s*app\s*movil\b|\bepica\s*(?:front\s*)?movil\b|\bepica\s*(?:front\s*)?mobile\b/.test(
      clean
    )
  ) {
    return 'mobile'
  }
  if (!strictParentMode && /\bmovil\b|\bmobile\b/.test(clean)) {
    return 'mobile'
  }

  if (/\bblockchain\b|\bsmart\s*contracts?\b|\bweb3\b/.test(clean)) {
    return 'blockchain'
  }

  if (/\bdinacode\b|\bdina\s*code\b/.test(clean)) {
    return 'dinacode'
  }

  if (
    /\bapp\s*web\b|\bweb\s*app\b|\bfront(?:end)?\s*web\b|\bportal\s*web\b|\bepica\s*(?:front\s*)?web\b|\bsquad\s*web\b/.test(
      clean
    )
  ) {
    return 'web'
  }
  if (!strictParentMode && (/\bsprint\b[^,]*\bweb\b/.test(clean) || /^web$/.test(clean))) {
    return 'web'
  }

  if (/\bbackend(?:\s*core)?\b|\bback[\s_-]*end\b/.test(clean)) {
    return 'backend'
  }

  return ''
}

/**
 * Devuelve la etiqueta legible oficial de una familia de Squad.
 *
 * @param {string} family
 * @returns {string}
 */
export function formatSquadFamilyLabel(family) {
  switch (family) {
    case 'backend':
      return 'Backend Core'
    case 'mobile':
      return 'App Mobile'
    case 'blockchain':
      return 'Blockchain'
    case 'web':
      return 'App Web'
    case 'dinacode':
      return 'Dinacode'
    default:
      return family ? String(family) : 'Otro Squad'
  }
}

/**
 * Parsea la columna `Sprints` de ClickUp preservando el orden exacto del arreglo original (`sprintsList`).
 * Ejemplo: `"[Sprint 9 - App Mobile (11/16-11/27), Sprint 10 - Backend (9/11-20/11)]"`
 * -> `['Sprint 9 - App Mobile (11/16-11/27)', 'Sprint 10 - Backend (9/11-20/11)']`
 *
 * @param {unknown} rawSprints
 * @returns {Array<string>}
 */
export function extractSprintsListPreservingOrder(rawSprints) {
  if (rawSprints === null || rawSprints === undefined) return []
  if (Array.isArray(rawSprints)) {
    return rawSprints
      .map((item) => String(item ?? '').replace(/^[\[\]{}"']+|[\[\]{}"']+$/g, '').trim())
      .filter(Boolean)
  }
  const str = String(rawSprints).trim()
  if (!str || str === '[]' || str === '-' || str === '—') return []

  const inner = str.replace(/^\s*[\[\{]|[\]\}]\s*$/g, '').trim()
  if (!inner) return []

  return inner
    .split(',')
    .map((token) => token.replace(/^[\[\]{}"']+|[\[\]{}"']+$/g, '').trim())
    .filter((t) => Boolean(t) && t.replace(/[-—–_.\s]/g, '') !== '')
}

/**
 * Infiere la familia de squad dominante en un conjunto de filas CSV como respaldo automático.
 *
 * @param {Array<Object>} rows
 * @returns {'backend'|'mobile'|'blockchain'|'web'|'dinacode'|''}
 */
export function resolveDatasetDominantSquadFamily(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return ''
  const tally = new Map()
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const sprints = extractSprintsListPreservingOrder(
      row.rawSprintsCell !== undefined ? row.rawSprintsCell : row['Sprints'] ?? row.sprints ?? ''
    )
    for (const sp of sprints) {
      const fam = resolveSquadFamilyFromText(sp)
      if (fam) tally.set(fam, (tally.get(fam) || 0) + 2)
    }
    const folderFam = resolveSquadFamilyFromText(row['Folder'] ?? row.folder ?? '')
    if (folderFam && !/\bqa\b/i.test(String(row['Folder'] ?? row.folder ?? ''))) {
      tally.set(folderFam, (tally.get(folderFam) || 0) + 1)
    }
    const listFam = resolveSquadFamilyFromText(row['List'] ?? row.list ?? '')
    if (listFam && !/\bqa\b/i.test(String(row['List'] ?? row.list ?? ''))) {
      tally.set(listFam, (tally.get(listFam) || 0) + 1)
    }
  }
  let bestFam = ''
  let bestScore = 0
  for (const [fam, score] of tally.entries()) {
    if (score > bestScore) {
      bestScore = score
      bestFam = fam
    }
  }
  return bestFam
}

/**
 * Evalúa si una fila corresponde a una infiltración desde otro Squad o Épica externa.
 *
 * Reglas de Negocio:
 *  1. Infiltración Multi-Sprint entre Squads distintos:
 *     `sprintsList` tiene >= 2 sprints de distintos squads y `sprintsList[0]` (sprint de nacimiento)
 *     pertenece a un squad diferente al activo (`activeSquadFamily`).
 *  2. Infiltración por Contenedor / Épica Externa:
 *     `Parent Name` (o ancestro), `Folder` o `List` pertenece explícitamente a otro squad distinto al activo.
 *  3. Casos Válidos que JAMÁS se excluyen:
 *     - Subtareas con `Sprints: []` hijas de épicas propias del squad activo.
 *     - Tareas con un único sprint que sí corresponde al squad activo (incluyendo bugs de listas `QA - ...`
 *       reasignados cuyo único sprint pertenece al squad activo).
 *     - Tareas arrastradas entre sprints del MISMO squad (`[Sprint 9 - Backend, Sprint 10 - Backend]`).
 *
 * @param {Object} row
 * @param {{
 *   activeSquadFamily?: string,
 *   squadId?: string,
 *   productId?: string,
 *   squadName?: string,
 *   targetSprintName?: string,
 *   parentEpicName?: string,
 *   ancestorChain?: Array<Object>
 * }} [context={}]
 * @returns {{
 *   isForeignSquadTask: boolean,
 *   foreignSquadFamily: string,
 *   foreignSquadLabel: string,
 *   foreignOriginReason: string,
 *   sprintsList: Array<string>
 * }}
 */
export function detectForeignSquadInfiltration(row, context = {}) {
  if (!row || typeof row !== 'object') {
    return {
      isForeignSquadTask: false,
      foreignSquadFamily: '',
      foreignSquadLabel: '',
      foreignOriginReason: '',
      sprintsList: []
    }
  }

  const activeSquadFamily =
    context.activeSquadFamily ||
    resolveSquadFamilyFromText(context.squadId) ||
    resolveSquadFamilyFromText(context.productId) ||
    resolveSquadFamilyFromText(context.squadName) ||
    resolveSquadFamilyFromText(context.targetSprintName) ||
    ''

  const rawExplicitSprints =
    row.rawSprintsCell !== undefined
      ? row.rawSprintsCell
      : row.sprintInherited === true
        ? ''
        : Array.isArray(row.sprintsList) && row.sprintsList.length > 0
          ? row.sprintsList
          : row['Sprints'] ?? row['Sprint'] ?? row.sprints ?? row.sprint ?? ''

  const explicitSprintsList = extractSprintsListPreservingOrder(rawExplicitSprints)
  const effectiveSprintsList =
    explicitSprintsList.length > 0
      ? explicitSprintsList
      : extractSprintsListPreservingOrder(
          row['Sprints'] ?? row['Sprint'] ?? row.sprints ?? row.sprint ?? ''
        )

  if (!activeSquadFamily) {
    return {
      isForeignSquadTask: false,
      foreignSquadFamily: '',
      foreignSquadLabel: '',
      foreignOriginReason: '',
      sprintsList: effectiveSprintsList
    }
  }

  const sprintMeta = explicitSprintsList.map((s) => ({
    text: s,
    family: resolveSquadFamilyFromText(s)
  }))

  const rawParentName = String(
    row['Parent Name'] ??
      row.parent_name ??
      row.parentName ??
      context.parentEpicName ??
      row.parentEpicName ??
      ''
  ).trim()
  const rawFolder = String(row['Folder'] ?? row.folder ?? row['Space'] ?? row.space ?? '').trim()
  const rawList = String(row['List'] ?? row.list ?? '').trim()

  const ancestorNames = Array.isArray(context.ancestorChain)
    ? context.ancestorChain
        .map((a) => String(a?.['Task Name'] ?? a?.name ?? '').trim())
        .filter(Boolean)
    : []

  const parentFamily =
    resolveSquadFamilyFromText(rawParentName, { strictParentMode: true }) ||
    ancestorNames
      .map((name) => resolveSquadFamilyFromText(name, { strictParentMode: true }))
      .find(Boolean) ||
    ''

  const folderFamily = resolveSquadFamilyFromText(rawFolder)
  const listFamily = resolveSquadFamilyFromText(rawList)

  const isQaFolder = /\bqa\b/i.test(rawFolder)
  const isQaList = /\bqa\b/i.test(rawList)

  const singleSprintMatchesActiveSquad =
    explicitSprintsList.length === 1 && sprintMeta[0]?.family === activeSquadFamily

  let isForeign = false
  let foreignSquadFamily = ''
  const reasonParts = []

  // Regla A: Multi-Sprint con sprints de distintos squads donde sprintsList[0] nació en otro squad
  if (explicitSprintsList.length > 1) {
    const birthSprint = sprintMeta[0]
    const distinctFamilies = new Set(sprintMeta.map((item) => item.family).filter(Boolean))
    if (
      birthSprint?.family &&
      birthSprint.family !== activeSquadFamily &&
      (distinctFamilies.size > 1 || !distinctFamilies.has(activeSquadFamily))
    ) {
      isForeign = true
      foreignSquadFamily = birthSprint.family
      reasonParts.push(
        `Nació en «${birthSprint.text}» (${formatSquadFamilyLabel(birthSprint.family)}) con cruce Multi-Sprint [${explicitSprintsList.join(', ')}]`
      )
    }
  }

  // Regla A.2: Único sprint explícito que pertenece directamente a otro squad distinto al activo
  if (
    !isForeign &&
    explicitSprintsList.length === 1 &&
    sprintMeta[0]?.family &&
    sprintMeta[0].family !== activeSquadFamily
  ) {
    isForeign = true
    foreignSquadFamily = sprintMeta[0].family
    reasonParts.push(
      `Sprint de otro Squad «${sprintMeta[0].text}» (${formatSquadFamilyLabel(sprintMeta[0].family)})`
    )
  }

  // Regla B.1: Parent Name o Épica madre pertenece explícitamente a otro Squad
  if (parentFamily && parentFamily !== activeSquadFamily) {
    isForeign = true
    if (!foreignSquadFamily) foreignSquadFamily = parentFamily
    const parentDisplay = rawParentName || ancestorNames.join(' › ') || 'Épica externa'
    reasonParts.push(
      `Épica / Padre externo «${parentDisplay}» (${formatSquadFamilyLabel(parentFamily)})`
    )
  }

  // Regla B.2: Folder o List pertenece a otro Squad (excepto bugs reasignados desde listas QA con único sprint del squad activo)
  const folderConflicts =
    Boolean(folderFamily && folderFamily !== activeSquadFamily) &&
    !(isQaFolder && singleSprintMatchesActiveSquad && !parentFamily)
  const listConflicts =
    Boolean(listFamily && listFamily !== activeSquadFamily) &&
    !(isQaList && singleSprintMatchesActiveSquad && !parentFamily)

  if (folderConflicts || listConflicts) {
    isForeign = true
    if (!foreignSquadFamily) {
      foreignSquadFamily = folderConflicts ? folderFamily : listFamily
    }
    const locationSegments = [rawFolder, rawList].filter(Boolean).join(' / ')
    if (locationSegments) {
      reasonParts.push(
        `Ubicación ClickUp de otro Squad «${locationSegments}» (${formatSquadFamilyLabel(
          folderConflicts ? folderFamily : listFamily
        )})`
      )
    }
  }

  if (!isForeign) {
    return {
      isForeignSquadTask: false,
      foreignSquadFamily: '',
      foreignSquadLabel: '',
      foreignOriginReason: '',
      sprintsList: effectiveSprintsList
    }
  }

  const foreignSquadLabel = formatSquadFamilyLabel(foreignSquadFamily)
  const activeSquadLabel = formatSquadFamilyLabel(activeSquadFamily)
  const locationSummary = [
    rawParentName ? `Padre: «${rawParentName}»` : '',
    rawFolder || rawList ? `Ubicación: «${[rawFolder, rawList].filter(Boolean).join(' / ')}»` : '',
    effectiveSprintsList.length > 0 ? `Sprints: [${effectiveSprintsList.join(', ')}]` : ''
  ]
    .filter(Boolean)
    .join(' · ')

  const foreignOriginReason = `Infiltrada desde ${foreignSquadLabel} en tablero de ${activeSquadLabel} (${reasonParts.join(' · ')})${
    locationSummary ? ` — ${locationSummary}` : ''
  }. Aislada automáticamente de los KPIs del Sprint.`

  return {
    isForeignSquadTask: true,
    foreignSquadFamily,
    foreignSquadLabel,
    foreignOriginReason,
    sprintsList: effectiveSprintsList
  }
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
export function diagnoseSprintRowScope(row, targetSprintName, taskIndex = null, scopeContext = {}) {
  if (!row || typeof row !== 'object') {
    return {
      isOfficialSprintTask: false,
      isForeignSquadTask: false,
      foreignOriginReason: '',
      sprintsList: [],
      incongruenceType: 'SIN_SPRINT_ASIGNADO',
      incongruenceLabel: 'Sin Sprint en ClickUp',
    }
  }

  // 1. Tarea Archivada en ClickUp
  const isArchived = String(row['Archived'] ?? row.archived ?? '').trim().toLowerCase() === 'true'
  if (isArchived) {
    return {
      isOfficialSprintTask: false,
      isForeignSquadTask: false,
      foreignOriginReason: '',
      sprintsList: extractSprintsListPreservingOrder(row['Sprints'] ?? row.sprints ?? ''),
      incongruenceType: 'TAREA_ARCHIVADA',
      incongruenceLabel: 'Archivada',
    }
  }

  // 1.5. Aislamiento por Squad de Origen (Multi-Sprint cruzado o Épica / Carpeta externa)
  const foreignCheck = detectForeignSquadInfiltration(row, {
    ...scopeContext,
    targetSprintName: targetSprintName || scopeContext?.targetSprintName || ''
  })
  if (foreignCheck.isForeignSquadTask) {
    return {
      isOfficialSprintTask: false,
      isForeignSquadTask: true,
      foreignSquadFamily: foreignCheck.foreignSquadFamily,
      foreignSquadLabel: foreignCheck.foreignSquadLabel,
      foreignOriginReason: foreignCheck.foreignOriginReason,
      sprintsList: foreignCheck.sprintsList,
      incongruenceType: 'INFILTRACION_SQUAD_EXTERNO',
      incongruenceLabel: `Infiltrada de ${foreignCheck.foreignSquadLabel || 'otro Squad'}`,
    }
  }

  if (!targetSprintName) {
    return {
      isOfficialSprintTask: true,
      isForeignSquadTask: false,
      foreignOriginReason: '',
      sprintsList: foreignCheck.sprintsList,
      incongruenceType: null,
      incongruenceLabel: null,
    }
  }

  const targetKey = normalizeSprintIdentifier(targetSprintName)
  if (!targetKey) {
    return {
      isOfficialSprintTask: true,
      isForeignSquadTask: false,
      foreignOriginReason: '',
      sprintsList: foreignCheck.sprintsList,
      incongruenceType: null,
      incongruenceLabel: null,
    }
  }

  // 2. Evaluar columna 'Sprints' (#26) preservando orden de sprintsList
  const rawSprints = String(row['Sprints'] ?? row.sprints ?? '').trim()
  const tokens = extractSprintsListPreservingOrder(rawSprints)

  const activeSquadFamily =
    scopeContext?.activeSquadFamily ||
    resolveSquadFamilyFromText(scopeContext?.squadId) ||
    resolveSquadFamilyFromText(scopeContext?.productId) ||
    resolveSquadFamilyFromText(scopeContext?.squadName) ||
    resolveSquadFamilyFromText(targetSprintName) ||
    ''

  const matchesTarget = tokens.some((t) => {
    if (normalizeSprintIdentifier(t) !== targetKey) return false
    if (activeSquadFamily) {
      const tokenFamily = resolveSquadFamilyFromText(t)
      if (tokenFamily && tokenFamily !== activeSquadFamily) return false
    }
    return true
  })
  if (matchesTarget) {
    return {
      isOfficialSprintTask: true,
      isForeignSquadTask: false,
      foreignOriginReason: '',
      sprintsList: foreignCheck.sprintsList,
      incongruenceType: null,
      incongruenceLabel: null,
    }
  }

  // 3. Evaluar columna 'List' (#21)
  const rawList = String(row['List'] ?? row.list ?? '').trim()
  if (rawList && normalizeSprintIdentifier(rawList) === targetKey) {
    const listFam = resolveSquadFamilyFromText(rawList)
    if (!activeSquadFamily || !listFam || listFam === activeSquadFamily) {
      return {
        isOfficialSprintTask: true,
        isForeignSquadTask: false,
        foreignOriginReason: '',
        sprintsList: foreignCheck.sprintsList,
        incongruenceType: null,
        incongruenceLabel: null,
      }
    }
  }

  // 4. Evaluar columna 'Folder' (#20)
  const rawFolder = String(row['Folder'] ?? row.folder ?? '').trim()
  if (rawFolder && normalizeSprintIdentifier(rawFolder) === targetKey) {
    const folderFam = resolveSquadFamilyFromText(rawFolder)
    if (!activeSquadFamily || !folderFam || folderFam === activeSquadFamily) {
      return {
        isOfficialSprintTask: true,
        isForeignSquadTask: false,
        foreignOriginReason: '',
        sprintsList: foreignCheck.sprintsList,
        incongruenceType: null,
        incongruenceLabel: null,
      }
    }
  }

  // 5. Evaluar si heredó el sprint de un ancestro directo válido del mismo Squad
  if (row.sprintInherited && rawSprints && normalizeSprintIdentifier(rawSprints) === targetKey) {
    return {
      isOfficialSprintTask: true,
      isForeignSquadTask: false,
      foreignOriginReason: '',
      sprintsList: foreignCheck.sprintsList,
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
      isForeignSquadTask: false,
      foreignOriginReason: '',
      sprintsList: foreignCheck.sprintsList,
      incongruenceType: 'OTRO_SPRINT',
      incongruenceLabel: 'De otro Sprint',
    }
  }

  // 7. Evaluar subtareas con Parent ID
  const rawPid = normalizeTaskId(row['Parent ID'] ?? row.parent_id ?? row.parentTaskId)
  if (rawPid) {
    const parentRow = taskIndex ? taskIndex.get(rawPid) : null
    if (parentRow) {
      const parentDiagnosis = diagnoseSprintRowScope(
        parentRow,
        targetSprintName,
        taskIndex,
        scopeContext
      )
      if (parentDiagnosis.isForeignSquadTask) {
        return {
          isOfficialSprintTask: false,
          isForeignSquadTask: true,
          foreignSquadFamily: parentDiagnosis.foreignSquadFamily,
          foreignSquadLabel: parentDiagnosis.foreignSquadLabel,
          foreignOriginReason: parentDiagnosis.foreignOriginReason,
          sprintsList: foreignCheck.sprintsList,
          incongruenceType: 'INFILTRACION_SQUAD_EXTERNO',
          incongruenceLabel: parentDiagnosis.incongruenceLabel,
        }
      }
      if (parentDiagnosis.isOfficialSprintTask) {
        return {
          isOfficialSprintTask: true,
          isForeignSquadTask: false,
          foreignOriginReason: '',
          sprintsList: foreignCheck.sprintsList,
          incongruenceType: null,
          incongruenceLabel: null,
        }
      }
    }
    return {
      isOfficialSprintTask: false,
      isForeignSquadTask: false,
      foreignOriginReason: '',
      sprintsList: foreignCheck.sprintsList,
      incongruenceType: 'SUBTAREA_HUERFANA',
      incongruenceLabel: 'Subtarea Huérfana',
    }
  }

  // 8. Tarea sin sprint asignado y fuera del alcance
  return {
    isOfficialSprintTask: false,
    isForeignSquadTask: false,
    foreignOriginReason: '',
    sprintsList: foreignCheck.sprintsList,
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
      clone.primaryAssignee = 'Sin responsable'
      clone.coAssigneesCount = 0
      clone.allAssignees = []
      delete clone.assigneeInherited
    }
    if (options.resetInheritedSprint === true && clone.sprintInherited && clone.rawSprintsCell !== undefined) {
      clone['Sprints'] = clone.rawSprintsCell
      delete clone.sprintInherited
    } else if (clone.rawSprintsCell === undefined && !clone.sprintInherited) {
      clone.rawSprintsCell = String(clone['Sprints'] ?? clone.sprints ?? '').trim()
    }
    clone.sprintsList = extractSprintsListPreservingOrder(
      clone.rawSprintsCell !== undefined ? clone.rawSprintsCell : clone['Sprints'] ?? clone.sprints ?? ''
    )
    delete clone.isEpic
    delete clone.descendantIds
    delete clone.descendantCount
    delete clone.parentEpicId
    delete clone.parentEpicName
    delete clone.parentTaskId
    delete clone.hierarchyDepth
    delete clone.isOfficialSprintTask
    delete clone.isForeignSquadTask
    delete clone.foreignSquadFamily
    delete clone.foreignSquadLabel
    delete clone.foreignOriginReason
    delete clone.incongruenceType
    delete clone.incongruenceLabel
    delete clone.clickupPath
    return clone
  })

  const activeSquadFamily =
    options.activeSquadFamily ||
    resolveSquadFamilyFromText(options.squadId) ||
    resolveSquadFamilyFromText(options.productId) ||
    resolveSquadFamilyFromText(options.squadName) ||
    resolveSquadFamilyFromText(options.targetSprintName || options.sprintName) ||
    resolveDatasetDominantSquadFamily(out) ||
    ''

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
  const ancestorsByRowId = new Map()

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
      ancestorsByRowId.set(id, ancestorChain)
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

    // 2. Respetar estrictamente la columna Assignee real del CSV:
    // Si una tarea o subtarea viene vacía ('[]') en ClickUp, permanece como 'Sin responsable'
    // para evitar asignar tareas falsas desde padres/épicas y mantener paridad 1:1.

    // 3. Herencia de Sprints (desde el primer ancestro con valor propio del squad activo)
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
    const rowId = extractRowTaskId(row)
    const diagnosis = diagnoseSprintRowScope(row, targetSprint, index, {
      activeSquadFamily,
      squadId: options.squadId,
      productId: options.productId,
      squadName: options.squadName,
      targetSprintName: targetSprint,
      parentEpicName: row.parentEpicName,
      ancestorChain: rowId ? ancestorsByRowId.get(rowId) || [] : []
    })
    row.isOfficialSprintTask = diagnosis.isOfficialSprintTask
    row.isForeignSquadTask = Boolean(diagnosis.isForeignSquadTask)
    row.foreignSquadFamily = diagnosis.foreignSquadFamily || ''
    row.foreignSquadLabel = diagnosis.foreignSquadLabel || ''
    row.foreignOriginReason = diagnosis.foreignOriginReason || ''
    if (Array.isArray(diagnosis.sprintsList) && diagnosis.sprintsList.length > 0) {
      row.sprintsList = diagnosis.sprintsList
    }
    row.incongruenceType = diagnosis.incongruenceType
    row.incongruenceLabel = diagnosis.incongruenceLabel
    row.clickupPath = buildClickUpPath(row)
  }

  return out
}
