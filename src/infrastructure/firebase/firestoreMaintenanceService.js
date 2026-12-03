/**
 * ============================================================================
 * Servicio de Mantenimiento Seguro de Firestore: firestoreMaintenanceService.js
 * Capa: Infrastructure / Firebase Maintenance
 * Descripción:
 *   Motor compartido (CLI + UI Administrativa) para auditar, limpiar colecciones
 *   huérfanas/obsoletas y compactar documentos de `sprints` sin perder jamás
 *   sprints válidos, tareas hidratadas ni `ingestionAudit`.
 *
 *   Garantías de Seguridad:
 *   1. Modo Dry-Run por defecto (`execute = false`): cero escrituras/borrados
 *      a menos que se invoque explícitamente con `execute: true`.
 *   2. Preservación estricta de `sprints`: NUNCA elimina sprints reales ni
 *      sprints con dataset CSV (`hasCsvDataset` / `compressedDatasetBase64`).
 *   3. Compactación sin pérdida: extrae primero versión (`appVersions`,
 *      `versionLabel`) y plataforma (`platform`) mediante `sanitizeAndPruneClickUpRow`
 *      antes de podar campos pesados residuales (`Task Content`, `Latest Comment`,
 *      `content`, `comment`, `Due Date`, CSV crudo), manteniendo intactos
 *      `prunedRows`, `newlyDetectedColumns` e `ingestionAudit`.
 * ============================================================================
 */

import {
  collection,
  deleteField,
  doc,
  getDocs,
  updateDoc,
  writeBatch,
} from 'firebase/firestore'
import {
  db as defaultDb,
  resolveFirestoreCollectionName,
} from './config.js'
import {
  compressForFirestore,
  decompressFromFirestore,
  measureUtf8Bytes,
} from '../compression/PayloadCompressionService.js'
import { sanitizeAndPruneClickUpRow } from '../csv/CsvIngestionAdapter.js'

/**
 * Colecciones activas legítimas mapeadas en `src/`.
 */
export const ACTIVE_FIRESTORE_COLLECTIONS = Object.freeze(
  [
    'epic_users_registry',
    'sprints',
    'squads',
    'areas',
    'users',
    'user_roles',
    'portfolio_settings',
    'portfolio_kpis',
  ].map((name) => resolveFirestoreCollectionName(name))
)

/**
 * Colecciones huérfanas, temporales o de esquemas deprecados auditables para limpieza.
 */
export const ORPHAN_AND_DEPRECATED_COLLECTIONS = Object.freeze([
  'test',
  'tests',
  'tmp',
  'temp',
  'debug',
  'demo',
  'sandbox',
  'tasks',
  'sprint_tasks',
  'sprint_datasets',
  'custom_recipes',
  'metrics',
])

/**
 * Campos pesados o crudos prohibidos en la raíz de un documento `sprints/{id}`.
 */
export const RESIDUAL_ROOT_SPRINT_FIELDS = Object.freeze([
  'rawCsv',
  'csvRaw',
  'rawCsvText',
  'Task Content',
  'Latest Comment',
  'content',
  'comment',
  'rawRows',
  'rows',
])

/**
 * Nombres de columnas pesadas residuales dentro de las filas hidratadas de un Sprint.
 */
const RESIDUAL_ROW_HEAVY_KEYS_LOWER = new Set([
  'task content',
  'content',
  'latest comment',
  'comment',
  'due date',
])

/**
 * Determina si un documento dentro de `sprints` es un cascarón de prueba/demo antiguo
 * sin ningún dataset CSV asociado. Jamás marca un sprint real o con CSV.
 *
 * @param {string} docId
 * @param {Object} data
 * @returns {boolean}
 */
export function isSafeObsoleteDemoSprintDoc(docId, data = {}) {
  if (!docId || !data || typeof data !== 'object') return false
  if (data.hasCsvDataset || data.compressedDatasetBase64) return false
  if (Number(data.rowCount || 0) > 0) return false

  return (
    data.isDefaultDemo === true ||
    String(docId).startsWith('demo-') ||
    String(docId).startsWith('test-tmp-')
  )
}

/**
 * Analiza y construye la versión compactada sin pérdida de un documento `sprints/{id}`.
 *
 * @param {string} sprintId
 * @param {Object} sprintData
 * @returns {{
 *   needsCompaction: boolean,
 *   rootResidualKeys: string[],
 *   rowResidualKeys: string[],
 *   rowsCount: number,
 *   preservedAudit: boolean,
 *   bytesBefore: number,
 *   bytesAfter: number,
 *   savedBytes: number,
 *   nextCompressedBase64: string|null,
 *   nextTelemetry: Object|null,
 *   error: string|null
 * }}
 */
export function analyzeAndCompactSprintDoc(sprintId, sprintData = {}) {
  const rootResidualKeys = RESIDUAL_ROOT_SPRINT_FIELDS.filter((key) =>
    Object.prototype.hasOwnProperty.call(sprintData, key)
  )

  const currentBase64 =
    typeof sprintData.compressedDatasetBase64 === 'string' &&
    sprintData.compressedDatasetBase64.trim() !== ''
      ? sprintData.compressedDatasetBase64
      : null

  const rootResidualBytes = rootResidualKeys.reduce((acc, key) => {
    try {
      return acc + measureUtf8Bytes(JSON.stringify(sprintData[key] ?? ''))
    } catch {
      return acc
    }
  }, 0)

  if (!currentBase64) {
    return {
      needsCompaction: rootResidualKeys.length > 0,
      rootResidualKeys,
      rowResidualKeys: [],
      rowsCount: Number(sprintData.rowCount || 0),
      preservedAudit: Boolean(sprintData.ingestionAuditSummary),
      bytesBefore: rootResidualBytes,
      bytesAfter: 0,
      savedBytes: rootResidualBytes,
      nextCompressedBase64: null,
      nextTelemetry: null,
      error: null,
    }
  }

  const base64BytesBefore = measureUtf8Bytes(currentBase64)

  try {
    const unpacked = decompressFromFirestore(currentBase64)
    const isLegacyRawArray = Array.isArray(unpacked)
    const sourceRows = isLegacyRawArray
      ? unpacked
      : Array.isArray(unpacked?.prunedRows)
        ? unpacked.prunedRows
        : null

    if (!sourceRows) {
      return {
        needsCompaction: rootResidualKeys.length > 0,
        rootResidualKeys,
        rowResidualKeys: [],
        rowsCount: Number(sprintData.rowCount || 0),
        preservedAudit: false,
        bytesBefore: base64BytesBefore + rootResidualBytes,
        bytesAfter: base64BytesBefore,
        savedBytes: rootResidualBytes,
        nextCompressedBase64: null,
        nextTelemetry: null,
        error: null,
      }
    }

    const detectedRowResidualSet = new Set()
    for (const row of sourceRows) {
      if (!row || typeof row !== 'object') continue
      for (const key of Object.keys(row)) {
        if (RESIDUAL_ROW_HEAVY_KEYS_LOWER.has(key.trim().toLowerCase())) {
          detectedRowResidualSet.add(key)
        }
      }
    }

    const rowResidualKeys = Array.from(detectedRowResidualSet)
    const hasResidualInPayload = rowResidualKeys.length > 0 || isLegacyRawArray

    if (!hasResidualInPayload && rootResidualKeys.length === 0) {
      return {
        needsCompaction: false,
        rootResidualKeys: [],
        rowResidualKeys: [],
        rowsCount: sourceRows.length,
        preservedAudit: Boolean(
          unpacked?.ingestionAudit || sprintData.ingestionAuditSummary
        ),
        bytesBefore: base64BytesBefore,
        bytesAfter: base64BytesBefore,
        savedBytes: 0,
        nextCompressedBase64: null,
        nextTelemetry: null,
        error: null,
      }
    }

    let nextCompressedBase64 = null
    let nextTelemetry = null
    let base64BytesAfter = base64BytesBefore

    if (hasResidualInPayload) {
      // Compactar cada tarea preservando 100% de metadatos, versiones, plataforma y banderas de jerarquía
      const compactedRows = sourceRows.map((row) => {
        if (!row || typeof row !== 'object') return row
        const sanitized = sanitizeAndPruneClickUpRow(row)
        const merged = {
          ...row,
          ...sanitized,
          appVersions:
            Array.isArray(sanitized.appVersions) && sanitized.appVersions.length > 0
              ? sanitized.appVersions
              : Array.isArray(row.appVersions)
                ? row.appVersions
                : [],
          versionLabel: sanitized.versionLabel || row.versionLabel || null,
          platform: sanitized.platform || row.platform || null,
        }

        for (const existingKey of Object.keys(merged)) {
          if (RESIDUAL_ROW_HEAVY_KEYS_LOWER.has(existingKey.trim().toLowerCase())) {
            delete merged[existingKey]
          }
        }
        return merged
      })

      const cleanNewlyDetectedColumns = Array.isArray(unpacked?.newlyDetectedColumns)
        ? unpacked.newlyDetectedColumns.filter(
            (col) =>
              !RESIDUAL_ROW_HEAVY_KEYS_LOWER.has(String(col || '').trim().toLowerCase())
          )
        : []

      const preservedIngestionAudit = isLegacyRawArray
        ? sprintData.ingestionAuditSummary || null
        : unpacked.ingestionAudit || null

      const nextEnvelope = {
        ...(isLegacyRawArray ? {} : unpacked),
        sprintId:
          (!isLegacyRawArray && unpacked.sprintId) || sprintData.id || sprintId,
        sprintName:
          (!isLegacyRawArray && unpacked.sprintName) ||
          sprintData.name ||
          sprintData.detectedSprintName ||
          sprintId,
        prunedRows: compactedRows,
        newlyDetectedColumns: cleanNewlyDetectedColumns,
        ingestionAudit: preservedIngestionAudit,
      }

      const compressedResult = compressForFirestore(nextEnvelope)
      nextCompressedBase64 = compressedResult.payloadBase64
      nextTelemetry = compressedResult.telemetry
      base64BytesAfter = measureUtf8Bytes(nextCompressedBase64)
    }

    const totalBefore = base64BytesBefore + rootResidualBytes
    const totalAfter = base64BytesAfter
    const savedBytes = Math.max(0, totalBefore - totalAfter)

    return {
      needsCompaction: true,
      rootResidualKeys,
      rowResidualKeys,
      rowsCount: sourceRows.length,
      preservedAudit: Boolean(
        (!isLegacyRawArray && unpacked?.ingestionAudit) ||
          sprintData.ingestionAuditSummary
      ),
      bytesBefore: totalBefore,
      bytesAfter: totalAfter,
      savedBytes,
      nextCompressedBase64,
      nextTelemetry,
      error: null,
    }
  } catch (err) {
    return {
      needsCompaction: false,
      rootResidualKeys,
      rowResidualKeys: [],
      rowsCount: Number(sprintData.rowCount || 0),
      preservedAudit: Boolean(sprintData.ingestionAuditSummary),
      bytesBefore: base64BytesBefore + rootResidualBytes,
      bytesAfter: base64BytesBefore + rootResidualBytes,
      savedBytes: 0,
      nextCompressedBase64: null,
      nextTelemetry: null,
      error: err?.message || 'Error descomprimiendo payload del sprint',
    }
  }
}

/**
 * Ejecuta en lote eliminaciones seguras respetando el límite de 450 operaciones por `writeBatch`.
 *
 * @param {import('firebase/firestore').Firestore} targetDb
 * @param {Array<import('firebase/firestore').DocumentReference>} refs
 */
async function commitBatchedDeletes(targetDb, refs = []) {
  const CHUNK_SIZE = 400
  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const slice = refs.slice(i, i + CHUNK_SIZE)
    const batch = writeBatch(targetDb)
    for (const ref of slice) {
      batch.delete(ref)
    }
    await batch.commit()
  }
}

/**
 * Audita y opcionalmente ejecuta la limpieza de colecciones huérfanas y la
 * compactación sin pérdida de documentos `sprints`.
 *
 * IMPORTANTE: Por defecto opera en modo **Dry-Run (`execute = false`)**.
 *
 * @param {Object} [options={}]
 * @param {import('firebase/firestore').Firestore} [options.targetDb]
 * @param {boolean} [options.execute=false] - `false` = Dry-Run (solo lectura), `true` = aplica cambios
 * @param {boolean} [options.cleanOrphans=true] - Eliminar colecciones huérfanas / docs demo vacíos
 * @param {boolean} [options.compactSprints=true] - Compactar sprints con campos residuales pesados
 * @returns {Promise<Object>} Reporte estructurado de auditoría / ejecución
 */
export async function runFirestoreMaintenance({
  targetDb = defaultDb,
  execute = false,
  cleanOrphans = true,
  compactSprints = true,
} = {}) {
  if (!targetDb) {
    throw new Error(
      'Firestore no está inicializado en el ambiente actual. Configure las variables .env correspondientes.'
    )
  }

  const startedAt = new Date().toISOString()
  const activeInventory = []
  const orphanCollectionsReport = []
  const orphanRefsToDelete = []

  // 1. Inventario de colecciones activas (solo lectura)
  for (const colName of ACTIVE_FIRESTORE_COLLECTIONS) {
    try {
      const snap = await getDocs(collection(targetDb, colName))
      activeInventory.push({
        collection: colName,
        count: snap.size,
        accessible: true,
      })
    } catch (err) {
      activeInventory.push({
        collection: colName,
        count: 0,
        accessible: false,
        note: err?.code || err?.message || 'sin acceso',
      })
    }
  }

  // 2. Escaneo de colecciones huérfanas, temporales o deprecadas
  for (const orphanCol of ORPHAN_AND_DEPRECATED_COLLECTIONS) {
    try {
      const snap = await getDocs(collection(targetDb, orphanCol))
      if (!snap.empty) {
        orphanCollectionsReport.push({
          collection: orphanCol,
          count: snap.size,
          docIds: snap.docs.slice(0, 20).map((d) => d.id),
          skippedByRule: false,
        })
        snap.docs.forEach((d) => orphanRefsToDelete.push(d.ref))
      }
    } catch (err) {
      // Si las reglas de seguridad ya bloquean la colección obsoleta para no-superadmin, se registra limpiamente
      orphanCollectionsReport.push({
        collection: orphanCol,
        count: 0,
        docIds: [],
        skippedByRule: true,
        note: err?.code || 'bloqueada por firestore.rules',
      })
    }
  }

  // 3. Auditoría y compactación sin pérdida de la colección `sprints` (o `dev_sprints` en desarrollo)
  const sprintsCollectionName = resolveFirestoreCollectionName('sprints')
  const sprintsSnap = await getDocs(collection(targetDb, sprintsCollectionName))
  const sprintReports = []
  const demoSprintRefs = []
  let validSprintsCount = 0
  let sprintsNeedingCompactionCount = 0
  let sprintsCompactedCount = 0
  let totalBytesBefore = 0
  let totalBytesAfter = 0
  let totalSavedBytes = 0

  for (const sprintDoc of sprintsSnap.docs) {
    const sData = sprintDoc.data() || {}
    const sId = sprintDoc.id

    if (isSafeObsoleteDemoSprintDoc(sId, sData)) {
      demoSprintRefs.push(sprintDoc.ref)
      sprintReports.push({
        id: sId,
        name: sData.name || sId,
        productId: sData.productId || '—',
        status: 'OBSOLETE_DEMO_SHELL',
        rowsCount: 0,
        needsCompaction: false,
        rootResidualKeys: [],
        rowResidualKeys: [],
        bytesBefore: 0,
        bytesAfter: 0,
        savedBytes: 0,
      })
      continue
    }

    validSprintsCount += 1
    const analysis = analyzeAndCompactSprintDoc(sId, sData)
    totalBytesBefore += analysis.bytesBefore
    totalBytesAfter += analysis.bytesAfter
    totalSavedBytes += analysis.savedBytes

    if (analysis.needsCompaction) {
      sprintsNeedingCompactionCount += 1

      if (execute && compactSprints) {
        const updatePayload = {
          lastCompactedAt: new Date().toISOString(),
        }
        for (const rootKey of analysis.rootResidualKeys) {
          updatePayload[rootKey] = deleteField()
        }
        if (analysis.nextCompressedBase64) {
          updatePayload.compressedDatasetBase64 = analysis.nextCompressedBase64
        }
        if (analysis.nextTelemetry) {
          updatePayload.csvTelemetry = analysis.nextTelemetry
        }

        await updateDoc(doc(targetDb, sprintsCollectionName, sId), updatePayload)
        sprintsCompactedCount += 1
      }
    }

    sprintReports.push({
      id: sId,
      name: sData.name || sData.detectedSprintName || sId,
      productId: sData.productId || '—',
      status: analysis.error
        ? 'ERROR'
        : analysis.needsCompaction
          ? execute && compactSprints
            ? 'COMPACTED'
            : 'NEEDS_COMPACTION'
          : 'OPTIMAL',
      rowsCount: analysis.rowsCount,
      preservedAudit: analysis.preservedAudit,
      needsCompaction: analysis.needsCompaction,
      rootResidualKeys: analysis.rootResidualKeys,
      rowResidualKeys: analysis.rowResidualKeys,
      bytesBefore: analysis.bytesBefore,
      bytesAfter: analysis.bytesAfter,
      savedBytes: analysis.savedBytes,
      error: analysis.error,
    })
  }

  let deletedOrphanDocsCount = 0
  let deletedDemoShellsCount = 0

  if (execute && cleanOrphans) {
    if (orphanRefsToDelete.length > 0) {
      await commitBatchedDeletes(targetDb, orphanRefsToDelete)
      deletedOrphanDocsCount = orphanRefsToDelete.length
    }
    if (demoSprintRefs.length > 0) {
      await commitBatchedDeletes(targetDb, demoSprintRefs)
      deletedDemoShellsCount = demoSprintRefs.length
    }
  }

  return {
    mode: execute ? 'EXECUTE' : 'DRY_RUN',
    startedAt,
    completedAt: new Date().toISOString(),
    activeInventory,
    orphanCollections: orphanCollectionsReport.filter((c) => !c.skippedByRule),
    orphanDocsDetectedCount: orphanRefsToDelete.length,
    demoShellsDetectedCount: demoSprintRefs.length,
    deletedOrphanDocsCount,
    deletedDemoShellsCount,
    validSprintsCount,
    sprintsNeedingCompactionCount,
    sprintsCompactedCount,
    totalBytesBefore,
    totalBytesAfter,
    totalSavedBytes,
    sprintReports,
  }
}
