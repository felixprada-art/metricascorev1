import test, { beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { computed, nextTick, watch } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

import {
  useSprintsStore,
  writeLocalSprints,
  getRehydrateMetricsExecutionCount,
  resetRehydrateMetricsExecutionCount,
} from '../src/presentation/stores/sprintsStore.js'
import { useUsersStore } from '../src/presentation/stores/usersStore.js'
import { useAreasStore } from '../src/presentation/stores/areasStore.js'
import {
  resolveIncongruentTasksFromBundle,
  useSchemaCatalogStore,
} from '../src/state/useSchemaCatalogStore.js'
import { useDynamicMetricsStore } from '../src/state/useDynamicMetricsStore.js'
import {
  FIRESTORE_PROGRESSIVE_TRIM_THRESHOLD,
  FIRESTORE_SAFE_PAYLOAD_BYTES,
  compressForFirestore,
  decompressFromFirestore,
} from '../src/infrastructure/compression/PayloadCompressionService.js'
import { metricsWorkerApi } from '../src/infrastructure/workers/MetricsEngine.worker.js'

/**
 * Crea un mock de `localStorage` compatible con la interfaz Web Storage API
 * y con límite opcional de caracteres para simular `QuotaExceededError`.
 */
function createMockLocalStorage({ maxTotalChars = Infinity } = {}) {
  const map = new Map()
  return {
    _map: map,
    setMaxTotalChars(limit) {
      maxTotalChars = limit
    },
    get length() {
      return map.size
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null
    },
    getItem(k) {
      return map.has(String(k)) ? map.get(String(k)) : null
    },
    setItem(k, v) {
      const keyStr = String(k)
      const valStr = String(v)
      let projectedSize = keyStr.length + valStr.length
      for (const [ek, ev] of map.entries()) {
        if (ek !== keyStr) {
          projectedSize += ek.length + ev.length
        }
      }
      if (projectedSize > maxTotalChars) {
        const quotaErr = new Error('The quota has been exceeded.')
        quotaErr.name = 'QuotaExceededError'
        quotaErr.code = 22
        throw quotaErr
      }
      map.set(keyStr, valStr)
    },
    removeItem(k) {
      map.delete(String(k))
    },
    clear() {
      map.clear()
    },
  }
}

let originalLocalStorage

beforeEach(() => {
  originalLocalStorage = globalThis.localStorage
  globalThis.localStorage = createMockLocalStorage()
  setActivePinia(createPinia())
  resetRehydrateMetricsExecutionCount()
})

afterEach(() => {
  if (originalLocalStorage === undefined) {
    delete globalThis.localStorage
  } else {
    globalThis.localStorage = originalLocalStorage
  }
})

test('sprintsStore onSnapshot preserva sprints en pendingWriteSprintIds y con syncError sin auto-borrarlos', async () => {
  const sprintsStore = useSprintsStore()

  let snapshotCallback = null
  const deferredResolvers = new Map()
  const createSprintCalls = []

  sprintsStore.setRepository({
    subscribeToSprints(onUpdate) {
      snapshotCallback = onUpdate
      return () => {}
    },
    createSprint(docPayload) {
      createSprintCalls.push(docPayload)
      if (docPayload.id === 'sprint-batch-fail') {
        const permErr = new Error('Missing or insufficient permissions.')
        permErr.code = 'permission-denied'
        return Promise.reject(permErr)
      }
      return new Promise((resolve) => {
        deferredResolvers.set(docPayload.id, resolve)
      })
    },
    deleteSprint() {
      return Promise.resolve()
    },
  })

  sprintsStore.initRealtimeSubscription()
  assert.equal(typeof snapshotCallback, 'function')

  // Pre-registrar todo el lote ANTES del primer setDoc (tal como hace handleSaveBatchSprints)
  const batchIds = ['sprint-batch-1', 'sprint-batch-2', 'sprint-batch-fail']
  sprintsStore.registerPendingWriteSprintIds(batchIds)

  await sprintsStore.createNewSprint(
    {
      id: 'sprint-batch-1',
      productId: 'squad-backend',
      name: 'Sprint 21 - Backend',
      status: 'active',
      hasCsvDataset: true,
      rowCount: 18,
      compressedDatasetBase64: 'B64_SPRINT_1',
      lastCsvUpdatedAt: '2026-11-24T10:00:00.000Z',
      metrics: { total: 18, qa: 2, gitFlow: '30 pts', velocity: 30 },
    },
    { skipDeveloperSync: true }
  )

  await sprintsStore.createNewSprint(
    {
      id: 'sprint-batch-2',
      productId: 'squad-backend',
      name: 'Sprint 22 - Backend',
      status: 'active',
      hasCsvDataset: true,
      rowCount: 24,
      compressedDatasetBase64: 'B64_SPRINT_2',
      lastCsvUpdatedAt: '2026-11-24T10:05:00.000Z',
      metrics: { total: 24, qa: 1, gitFlow: '42 pts', velocity: 42 },
    },
    { skipDeveloperSync: true }
  )

  await sprintsStore.createNewSprint(
    {
      id: 'sprint-batch-fail',
      productId: 'squad-backend',
      name: 'Sprint 23 - Backend',
      status: 'active',
      hasCsvDataset: true,
      rowCount: 12,
      compressedDatasetBase64: 'B64_SPRINT_3',
      lastCsvUpdatedAt: '2026-11-24T10:10:00.000Z',
      metrics: { total: 12, qa: 0, gitFlow: '20 pts', velocity: 20 },
    },
    { skipDeveloperSync: true }
  )

  // Permitir que la microtarea de createSprint se dispare (sprint-batch-1 y 2 siguen en vuelo, sprint-batch-fail rechazado con syncError)
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(sprintsStore.pendingWriteSprintIds.has('sprint-batch-1'), true)
  assert.equal(sprintsStore.pendingWriteSprintIds.has('sprint-batch-2'), true)
  assert.equal(sprintsStore.pendingWriteSprintIds.has('sprint-batch-fail'), false)

  // Llega un onSnapshot intermedio donde Firestore todavía solo conoce sprint-batch-1 (o incluso vacío)
  snapshotCallback([
    {
      id: 'sprint-batch-1',
      productId: 'squad-backend',
      name: 'Sprint 21 - Backend',
      status: 'active',
      hasCsvDataset: true,
      rowCount: 18,
      compressedDatasetBase64: 'B64_SPRINT_1',
      lastCsvUpdatedAt: '2026-11-24T10:00:00.000Z',
      createdAt: new Date().toISOString(),
      metrics: { total: 18, qa: 2, gitFlow: '30 pts', velocity: 30 },
    },
  ])

  const idsAfterIntermediateSnapshot = sprintsStore.sprints.map((s) => s.id)
  assert.ok(
    idsAfterIntermediateSnapshot.includes('sprint-batch-1'),
    'Debe conservar sprint-batch-1 presente en el snapshot remoto'
  )
  assert.ok(
    idsAfterIntermediateSnapshot.includes('sprint-batch-2'),
    'Debe preservar sprint-batch-2 porque sigue en pendingWriteSprintIds'
  )
  assert.ok(
    idsAfterIntermediateSnapshot.includes('sprint-batch-fail'),
    'Debe preservar sprint-batch-fail porque quedó marcado con syncError=true tras rechazo remoto'
  )

  // Completar escrituras remotas pendientes
  deferredResolvers.get('sprint-batch-1')?.()
  deferredResolvers.get('sprint-batch-2')?.()
  await new Promise((r) => setTimeout(r, 10))

  assert.equal(sprintsStore.pendingWriteSprintIds.has('sprint-batch-1'), false)
  assert.equal(sprintsStore.pendingWriteSprintIds.has('sprint-batch-2'), false)

  // Solo un deleteSprint explícito debe eliminar un sprint local
  sprintsStore.deleteSprint('sprint-batch-fail')
  assert.equal(
    sprintsStore.sprints.some((s) => s.id === 'sprint-batch-fail'),
    false,
    'deleteSprint explícito debe remover el sprint inmediatamente'
  )
})

test('writeLocalSprints excluye compressedDatasetBase64, prunedRows, rawRows y rows de epic_sprints_v1 y maneja QuotaExceededError limpiando cachés UTF-16 antiguos', () => {
  const sampleSprints = [
    {
      id: 'sprint-light-1',
      productId: 'squad-web',
      name: 'Sprint 10 - App Web',
      status: 'active',
      hasCsvDataset: true,
      rowCount: 35,
      lastCsvUpdatedAt: '2026-11-24T12:00:00.000Z',
      compressedDatasetBase64: 'A'.repeat(250_000),
      prunedRows: [{ 'Task ID': 't1', 'Task Name': 'HU-1' }],
      rawRows: [{ 'Task ID': 't1' }],
      rows: [{ 'Task ID': 't1' }],
      ingestionAuditSummary: {
        exportType: 'TODAS_LAS_COLUMNAS',
        rawColumnCount: 46,
        validRowCount: 35,
      },
      metrics: {
        total: 35,
        totalSubtitle: '28 completadas',
        qa: 3,
        qaSubtitle: 'Bugs detectados',
        gitFlow: '54 pts',
        gitFlowSubtitle: '90% efectividad',
        velocity: 54,
      },
      createdAt: '2026-11-24T12:00:00.000Z',
    },
  ]

  writeLocalSprints(sampleSprints)

  const rawStored = globalThis.localStorage.getItem('epic_sprints_v1')
  assert.ok(rawStored, 'epic_sprints_v1 debe haberse persistido en localStorage')
  assert.equal(
    rawStored.includes('compressedDatasetBase64'),
    false,
    'epic_sprints_v1 NO debe incluir compressedDatasetBase64'
  )

  const parsed = JSON.parse(rawStored)
  assert.equal(parsed.length, 1)
  assert.equal('compressedDatasetBase64' in parsed[0], false)
  assert.equal('prunedRows' in parsed[0], false)
  assert.equal('rawRows' in parsed[0], false)
  assert.equal('rows' in parsed[0], false)
  assert.equal(parsed[0].metrics.total, 35)
  assert.equal(parsed[0].ingestionAuditSummary.exportType, 'TODAS_LAS_COLUMNAS')
  assert.equal(parsed[0].compressedDatasetLength, 250_000)

  // Simular cuota agotada con entradas epic_v1_sprint_utf16:* antiguas
  globalThis.localStorage.clear()
  globalThis.localStorage.setItem('epic_v1_sprint_utf16:sprint-orphan-old', 'X'.repeat(2000))
  globalThis.localStorage.setItem('epic_v1_sprint_utf16:sprint-light-1', 'Y'.repeat(2000))
  globalThis.localStorage.setMaxTotalChars(3500)

  writeLocalSprints(sampleSprints)

  const storedAfterEviction = JSON.parse(globalThis.localStorage.getItem('epic_sprints_v1'))
  assert.equal(storedAfterEviction.length, 1, 'No debe truncar epic_sprints_v1 ante QuotaExceededError')
  assert.equal(
    globalThis.localStorage.getItem('epic_v1_sprint_utf16:sprint-orphan-old'),
    null,
    'Debe desalojar primero la caché UTF-16 más antigua/huérfana'
  )
})

test('onSnapshot omite rehydrateSprintSummaryMetricsInPlace cuando lastCsvUpdatedAt y compressedDatasetBase64 no cambiaron', () => {
  const sprintsStore = useSprintsStore()

  let snapshotCallback = null
  sprintsStore.setRepository({
    subscribeToSprints(onUpdate) {
      snapshotCallback = onUpdate
      return () => {}
    },
    deleteSprint() {
      return Promise.resolve()
    },
  })

  const compressedPacket = compressForFirestore({
    sprintId: 'sprint-cached-1',
    sprintName: 'Sprint 15 - Core',
    prunedRows: [
      {
        'Task ID': '86abc1',
        'Task Name': 'HU-500 - Conciliación',
        Status: 'aprobado',
        'Task Type': 'Historia de usua',
        Sprints: '[Sprint 15 (01/11 - 14/11)]',
      },
    ],
  })

  const nowIso = new Date().toISOString()
  sprintsStore.sprints = [
    {
      id: 'sprint-cached-1',
      productId: 'squad-backend',
      name: 'Sprint 15 - Core',
      status: 'active',
      hasCsvDataset: true,
      rowCount: 42,
      progress: 88,
      lastCsvUpdatedAt: '2026-11-24T15:00:00.000Z',
      compressedDatasetBase64: compressedPacket.payloadBase64,
      metrics: {
        total: 42,
        totalSubtitle: '37 completadas',
        qa: 4,
        qaSubtitle: 'Bugs detectados',
        gitFlow: '95 pts',
        gitFlowSubtitle: '92% efectividad',
        velocity: 95,
      },
      createdAt: nowIso,
    },
  ]

  resetRehydrateMetricsExecutionCount()
  sprintsStore.initRealtimeSubscription()

  // Snapshot entrante con el mismo lastCsvUpdatedAt y el mismo compressedDatasetBase64
  snapshotCallback([
    {
      id: 'sprint-cached-1',
      productId: 'squad-backend',
      name: 'Sprint 15 - Core',
      status: 'active',
      hasCsvDataset: true,
      rowCount: 42,
      progress: 88,
      lastCsvUpdatedAt: '2026-11-24T15:00:00.000Z',
      compressedDatasetBase64: compressedPacket.payloadBase64,
      metrics: { total: 1, qa: 0, gitFlow: '0 pts', velocity: 0 },
      createdAt: nowIso,
    },
  ])

  assert.equal(
    getRehydrateMetricsExecutionCount(),
    0,
    'NO debe ejecutar rehydrateSprintSummaryMetricsInPlace cuando lastCsvUpdatedAt y compressedDatasetBase64 no cambiaron'
  )
  assert.equal(
    sprintsStore.sprints[0].metrics.total,
    42,
    'Debe reutilizar las métricas válidas ya presentes en memoria'
  )

  // Ahora llega un snapshot con un nuevo lastCsvUpdatedAt (corte CSV actualizado)
  snapshotCallback([
    {
      id: 'sprint-cached-1',
      productId: 'squad-backend',
      name: 'Sprint 15 - Core',
      status: 'active',
      hasCsvDataset: true,
      rowCount: 1,
      lastCsvUpdatedAt: '2026-11-24T18:30:00.000Z',
      compressedDatasetBase64: compressedPacket.payloadBase64,
      metrics: { total: 1, qa: 0, gitFlow: '0 pts', velocity: 0 },
      createdAt: nowIso,
    },
  ])

  assert.equal(
    getRehydrateMetricsExecutionCount(),
    1,
    'Sí debe ejecutar rehydrateSprintSummaryMetricsInPlace cuando lastCsvUpdatedAt cambia'
  )
})

test('Worker desduplica incongruentTasks en compressForFirestore y PayloadCompressionService recorta sprints gigantes bajo 900 KB', async () => {
  const csvContent = [
    'Task ID,Task Name,Assignee,Status,Task Type,Sprints',
    't-100,HU-100 - Login OAuth,[Ana López],aprobado,Historia de usua,[Sprint 18 (02/11 - 13/11)]',
    't-101,Tarea infiltrada otro sprint,[Luis Pérez],en progreso,Task,[Sprint 02 (01/02 - 14/02)]',
  ].join('\n')

  const workerBundle = await metricsWorkerApi.processRawCsvFullPipeline(csvContent, {
    sprintId: 'sprint-dedup-18',
    sprintName: 'Sprint 18 (02/11 - 13/11)',
    squadId: 'squad-backend',
    productId: 'squad-backend',
  })

  const unpackedFirestore = decompressFromFirestore(
    workerBundle.compression.firestorePayloadBase64
  )
  assert.equal(
    'incongruentTasks' in unpackedFirestore,
    false,
    'El paquete comprimido de Firestore no debe duplicar el arreglo incongruentTasks'
  )

  const reconstructed = resolveIncongruentTasksFromBundle(unpackedFirestore.prunedRows)
  assert.equal(
    reconstructed.length,
    workerBundle.incongruentTasks.length,
    'resolveIncongruentTasksFromBundle debe reconstruir el 100% de tareas incongruentes desde prunedRows'
  )

  const schemaStore = useSchemaCatalogStore()
  const hydrated = await schemaStore.hydrateSprintFromFirestorePayload(
    'sprint-dedup-18',
    workerBundle.compression.firestorePayloadBase64,
    {
      sprintName: 'Sprint 18 (02/11 - 13/11)',
      squadId: 'squad-backend',
      productId: 'squad-backend',
    }
  )
  assert.equal(hydrated.incongruentTasks.length, workerBundle.incongruentTasks.length)

  // Generar un sprint sintético extremo cuyo Base64 supere 900,000 caracteres sin recorte
  const pseudoRandomChunk = (seed) => {
    let out = ''
    let x = seed + 1234567
    for (let i = 0; i < 1600; i += 1) {
      x = (x * 1103515245 + 12345) & 0x7fffffff
      out += String.fromCharCode(48 + (x % 74))
    }
    return out
  }

  const giantRows = Array.from({ length: 700 }, (_, i) => ({
    'Task ID': `giant-${i}`,
    'Task Name': `HU-${i} Flujo transaccional`,
    Status: 'aprobado',
    webHuContext: pseudoRandomChunk(i * 31 + 7),
    webLatestComment: pseudoRandomChunk(i * 97 + 13),
  }))
  const giantAnomalies = Array.from({ length: 400 }, (_, i) => ({
    taskId: `giant-${i}`,
    detail: pseudoRandomChunk(i * 53 + 19),
  }))

  const giantSource = {
    sprintId: 'sprint-giant-900k',
    sprintName: 'Sprint Gigante',
    prunedRows: giantRows,
    ingestionAudit: {
      exportType: 'TODAS_LAS_COLUMNAS',
      rawColumnCount: 46,
      validRowCount: 700,
      taskAnomalies: giantAnomalies,
    },
  }

  const compressedGiant = compressForFirestore(giantSource)
  assert.equal(compressedGiant.telemetry.trimmedForFirestoreLimit, true)
  assert.ok(
    compressedGiant.payloadBase64.length <= FIRESTORE_PROGRESSIVE_TRIM_THRESHOLD,
    `El payload Base64 recortado (${compressedGiant.payloadBase64.length}) debe quedar <= ${FIRESTORE_PROGRESSIVE_TRIM_THRESHOLD}`
  )
  assert.ok(compressedGiant.payloadBase64.length <= FIRESTORE_SAFE_PAYLOAD_BYTES)
  assert.ok(
    giantSource.prunedRows[0].webHuContext.length === 1600,
    'No debe mutar las filas originales en memoria'
  )
})

test('usersStore evita ping-pong en subscribeToUsers y omite setDoc/updateDoc redundantes en syncDevelopersFromCsv', async () => {
  const areasStore = useAreasStore()
  areasStore.areas = [
    {
      id: 'area-backend-core',
      name: 'Backend Core',
      category: 'backend',
      active: true,
      developers: [],
    },
  ]

  const usersStore = useUsersStore()
  let usersSnapshotCb = null
  let updateUserWrites = 0
  let batchSeedWrites = 0
  let updateAreaWrites = 0

  usersStore.setRepository({
    subscribeToUsers(onUpdate) {
      usersSnapshotCb = onUpdate
      return () => {}
    },
    subscribeToRoles() {
      return () => {}
    },
    async batchSeedUsers(list) {
      batchSeedWrites += list.length
      return list
    },
    async updateUser() {
      updateUserWrites += 1
      return {}
    },
    async updateArea() {
      updateAreaWrites += 1
      return {}
    },
  })

  usersStore.rehydrateFromFirestore()
  assert.equal(typeof usersSnapshotCb, 'function')

  const csvRows = [
    {
      'Task ID': 't-1',
      'Task Name': 'HU-10',
      Assignee: '[Carlos Ruiz]',
      Status: 'en progreso',
      'Task Type': 'Historia de usua',
    },
  ]

  // 1ra sincronización: crea el desarrollador nuevo (1 escritura esperada)
  await usersStore.syncDevelopersFromCsv(
    csvRows,
    'Sprint 30 - Backend Core',
    'area-backend-core',
    { sprintId: 'sp-30', forceRegisterFromCsv: true }
  )
  assert.equal(batchSeedWrites, 1)
  assert.equal(updateUserWrites, 0)
  const areaWritesAfterFirstSync = updateAreaWrites

  // 2da sincronización idéntica con el mismo CSV: 0 escrituras redundantes a Firestore
  await usersStore.syncDevelopersFromCsv(
    csvRows,
    'Sprint 30 - Backend Core',
    'area-backend-core',
    { sprintId: 'sp-30', forceRegisterFromCsv: true }
  )
  assert.equal(batchSeedWrites, 1, 'No debe volver a sembrar desarrolladores existentes')
  assert.equal(updateUserWrites, 0, 'No debe disparar updateDoc cuando el desarrollador no cambió')
  assert.equal(
    updateAreaWrites,
    areaWritesAfterFirstSync,
    'No debe disparar updateArea cuando areasStore ya está sincronizado en memoria'
  )

  // Si llega una ráfaga de snapshots en subscribeToUsers, tampoco debe entrar en bucle de escrituras
  if (typeof usersSnapshotCb === 'function') {
    usersSnapshotCb([...usersStore.users])
    usersSnapshotCb([...usersStore.users])
    await new Promise((r) => setTimeout(r, 15))
    assert.equal(updateUserWrites, 0)
  }
})

test('abrir e hidratar un sprint en modo local (db === null) con useSchemaCatalogStore + sprintsStore no produce recursión infinita ni deja pendingWriteSprintIds colgados', async () => {
  const sprintsStore = useSprintsStore()
  const usersStore = useUsersStore()
  const schemaStore = useSchemaCatalogStore()
  const metricsStore = useDynamicMetricsStore()

  // Simular entorno LOCAL · SIN CREDENCIALES DEV (db === null: repositorio resuelve en local sin Firestore)
  sprintsStore.setRepository({
    subscribeToSprints() {
      return () => {}
    },
    async createSprint(payload) {
      return payload
    },
    async updateSprint(id, updates) {
      return { id, ...updates }
    },
    async deleteSprint() {
      return true
    },
  })

  const csvContent = [
    'Task ID,Task Name,Assignee,Status,Task Type,Sprints',
    'loc-1,HU-301 Flujo pagos,[María Gómez],aprobado,Historia de usua,[Sprint 6 (09/11 - 20/11)]',
    'loc-2,Bug validación,[Pedro Díaz],en progreso,Bug,[Sprint 6 (09/11 - 20/11)]',
  ].join('\n')

  await schemaStore.ingestCsvForSprintCreation(csvContent, {
    sprintId: 'sprint-local-open-6',
    sprintName: 'Sprint 6 – App Web',
    squadId: '004',
    squadName: 'App Web',
    productId: '004',
  })

  sprintsStore.registerPendingWriteSprintIds(['sprint-local-open-6'])
  await sprintsStore.createNewSprint(
    {
      id: 'sprint-local-open-6',
      productId: '004',
      name: 'Sprint 6 – App Web',
      status: 'active',
      hasCsvDataset: true,
      rowCount: 2,
      lastCsvUpdatedAt: '2026-11-24T20:00:00.000Z',
      metrics: {
        total: 2,
        totalSubtitle: '1 completadas',
        qa: 1,
        qaSubtitle: 'Bugs detectados',
        gitFlow: '3 pts',
        gitFlowSubtitle: '60% efectividad',
        velocity: 3,
      },
    },
    { skipDeveloperSync: true }
  )

  await new Promise((r) => setTimeout(r, 15))
  assert.equal(
    sprintsStore.pendingWriteSprintIds.size,
    0,
    'pendingWriteSprintIds debe quedar vacío en finally incluso cuando Firestore está inactivo (db === null)'
  )

  // Simular recarga completa de pestaña: Pinia nueva leyendo epic_sprints_v1 (sin compressedDatasetBase64) + caché UTF-16
  setActivePinia(createPinia())
  const freshSprintsStore = useSprintsStore()
  const freshUsersStore = useUsersStore()
  const freshSchemaStore = useSchemaCatalogStore()
  const freshMetricsStore = useDynamicMetricsStore()

  let computedMapReads = 0
  const mapConsumerComputed = computed(() => {
    computedMapReads += 1
    void freshSchemaStore.sprintsDatasetMap
    return freshSchemaStore.getSprintDatasetById('sprint-local-open-6', {
      squadId: '004',
      productId: '004',
    })
  })
  const datasetFromComputed = mapConsumerComputed.value
  assert.ok(datasetFromComputed, 'Debe recuperar el dataset desde caché UTF-16 local')
  assert.equal(
    computedMapReads,
    1,
    'getSprintDatasetById invocado dentro de un computed NO debe re-disparar recursivamente sprintsDatasetMap'
  )

  // Reproducir el patrón exacto de SprintMetricsView.vue: activeSprintRows (computed con isDeveloperExcludedFromSprint) + watch -> syncSprintLiveExecutiveSummary
  let activeRowsEvalCount = 0
  const activeSprintRows = computed(() => {
    activeRowsEvalCount += 1
    if (freshSchemaStore.activeSprintId !== 'sprint-local-open-6') return []
    return (freshSchemaStore.prunedRows || []).filter(
      (row) =>
        !freshUsersStore.isDeveloperExcludedFromSprint(
          row.primaryAssignee || 'Sin asignar',
          'Sprint 6 – App Web',
          'sprint-local-open-6'
        )
    )
  })

  let watcherExecutionCount = 0
  let isHydrating = true
  const stopWatcher = watch(
    () => activeSprintRows.value,
    async (rows) => {
      if (isHydrating) return
      watcherExecutionCount += 1
      if (watcherExecutionCount > 5) {
        throw new Error('Bucle reactivo infinito detectado en activeSprintRows <-> sprintsStore')
      }
      const res = await freshMetricsStore.recalculateMetricsFromRows(rows, {
        sprintId: 'sprint-local-open-6',
        sprintName: 'Sprint 6 – App Web',
        productId: '004',
        squadId: '004',
      })
      freshSprintsStore.syncSprintLiveExecutiveSummary(
        'sprint-local-open-6',
        res.executiveSummary,
        rows.length
      )
    },
    { deep: false }
  )

  try {
    const activated = freshSchemaStore.activateSprintDataset('sprint-local-open-6', {
      squadId: '004',
      productId: '004',
      skipAutoRecalculate: true,
    })
    assert.equal(activated, true)

    const initialCalc = await freshMetricsStore.recalculateMetricsFromRows(
      activeSprintRows.value,
      {
        sprintId: 'sprint-local-open-6',
        sprintName: 'Sprint 6 – App Web',
        productId: '004',
        squadId: '004',
      }
    )
    freshSprintsStore.syncSprintLiveExecutiveSummary(
      'sprint-local-open-6',
      initialCalc.executiveSummary,
      activeSprintRows.value.length
    )
  } finally {
    await nextTick()
    isHydrating = false
  }

  await new Promise((r) => setTimeout(r, 30))
  assert.equal(
    watcherExecutionCount,
    0,
    'Hidratar y sincronizar el resumen ejecutivo NO debe disparar un bucle en watch(activeSprintRows)'
  )

  const evalsBeforeNoopSync = activeRowsEvalCount
  const didMutateOnRepeat = freshSprintsStore.syncSprintLiveExecutiveSummary(
    'sprint-local-open-6',
    freshMetricsStore.advancedMetricsResult.executiveSummary,
    activeSprintRows.value.length
  )
  await nextTick()
  assert.equal(didMutateOnRepeat, false, 'syncSprintLiveExecutiveSummary debe ser idempotente si no cambió nada')
  assert.equal(activeRowsEvalCount, evalsBeforeNoopSync, 'No debe invalidar activeSprintRows en sincronizaciones sin cambios')

  // Simular sprint huérfano en modo local (sin compressedDatasetBase64 y sin epic_v1_sprint_utf16:*)
  const missingActivated = freshSchemaStore.activateSprintDataset('sprint-missing-dataset', {
    squadId: '004',
    productId: '004',
    skipAutoRecalculate: true,
  })
  assert.equal(missingActivated, false, 'Un sprint sin dataset local ni remoto debe retornar false en O(1) sin colgarse')

  stopWatcher()
})
