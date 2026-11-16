/**
 * ============================================================================
 * Módulo: systemFlush.js
 * Capa: Presentation / Utils
 * Descripción:
 *   Reset Total de Caché, Sprints y Desarrolladores a Cero (`Refrescar Caché DEV`):
 *     1. Purga al 100% todos los Sprints previos o semilla (RAM, LocalStorage
 *        y Cloud Firestore), el listado completo de desarrolladores/usuarios
 *        en `usersStore`, payloads CSV comprimidos (`lz-string` UTF-16),
 *        instancias de `LRUCache`, recetas personalizadas, `localStorage`,
 *        `sessionStorage` e `IndexedDB` asociados.
 *     2. Deja los 5 proyectos del Portafolio en `0 Sprints` y el Panel Usuarios
 *        en `0 Usuarios`, conservando intactos únicamente los 5 Portafolios/Áreas
 *        base y la sesión corporativa activa (`admin@epicapp.io`).
 *     3. Garantiza que al recargar el navegador (`F5`) no se autoinyecten
 *        Sprints ni usuarios mock, demo, semilla ni residuales.
 * ============================================================================
 */

import { useSprintsStore } from '../stores/sprintsStore.js'
import { useUsersStore } from '../stores/usersStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import { flushDerivedCachesNow } from '../../infrastructure/storage/cacheVersion.js'
import { resetGlobalIngestionState } from '../../infrastructure/csv/CsvIngestionAdapter.js'
import { terminateMetricsWorker } from '../../infrastructure/workers/MetricsWorkerClient.js'

/**
 * Claves estrictamente protegidas (Sesión activa `admin@epicapp.io`, PIN,
 * 5 Portafolios/Áreas base y marcadores de sellado anti-reinyección en F5).
 */
const PROTECTED_EXACT_KEYS = new Set([
  'epic_sidebar_collapsed_v1',
  'epic_v1_derived_cache_version',
  'epic_v1_sprints_flushed_at',
  'epic_v1_users_flushed_at',
])

function isProtectedStorageKey(key) {
  if (!key || typeof key !== 'string') return false
  if (PROTECTED_EXACT_KEYS.has(key)) return true

  // Exclusiones y listados de desarrolladores de usersStore SIEMPRE deben purgarse
  if (
    /^epic_(?:users|deleted_user_names|sprint_exclusions|squad_display_order)/i.test(key) ||
    /excluded.*dev|sprint.*excluded|excluded.*sprint/i.test(key)
  ) {
    return false
  }

  // 1. Sesión activa (`admin@epicapp.io`), cuentas de acceso corporativo y PIN
  if (
    /^(?:firebase:authUser|firebase:host|epic_auth|epic_session|epic_corporate|epic_login|epic_registry_pin|epic_registered_users)/i.test(
      key
    ) ||
    /\b(?:auth|session|token)\b/i.test(key)
  ) {
    return true
  }

  // 2. Los 5 Portafolios base
  if (/^epic_(?:portfolio|products|projects|deleted_default_projects)(?!.*sprint)/i.test(key)) {
    return true
  }

  // 3. Catálogo base de Áreas y Roles técnicos (sin desarrolladores vinculados)
  if (/^epic_(?:engineering_areas|areas|deleted_default_areas|user_roles)(?!.*sprint)/i.test(key)) {
    return true
  }

  return false
}

function shouldPurgeSprintOrMetricKey(key) {
  if (!key || isProtectedStorageKey(key)) return false

  return (
    key === 'epic_sprints_v1' ||
    key === 'epic_users_v1' ||
    key === 'epic_deleted_user_names_v1' ||
    key === 'epic_sprint_exclusions_v1' ||
    key === 'epic_squad_display_order_v1' ||
    key.startsWith('epic_v1_sprint_utf16:') ||
    key.startsWith('epic_v1_metrics_utf16:') ||
    key === 'epic_v1_pinned_global_recipes_utf16' ||
    key === 'epic_v1_sprint_custom_recipes_utf16' ||
    /^epic_users/i.test(key) ||
    /sprint|metric|recipe|utf16|lz|csv|parity|incongruen|workload|dev_order|excluded_dev|user_avatar|avatar_cache/i.test(
      key
    )
  )
}

/**
 * Si los 5 proyectos base del Portafolio están persistidos en `localStorage` con
 * contadores cacheados de sprints, los normaliza a `0` conservando intactos los 5 proyectos.
 *
 * @param {Storage|undefined} storage
 */
function normalizePreservedPortfolioSprintCounters(storage) {
  if (!storage) return
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (!key || !/^epic_(?:portfolio|products|projects)(?!.*sprint)/i.test(key)) {
        continue
      }
      const raw = storage.getItem(key)
      if (!raw || (!raw.startsWith('[') && !raw.startsWith('{'))) continue
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) continue

      let touched = false
      const normalized = parsed.map((proj) => {
        if (!proj || typeof proj !== 'object') return proj
        const copy = { ...proj }
        for (const counterField of [
          'sprintsCount',
          'sprintCount',
          'activeSprintsCount',
          'totalSprints',
        ]) {
          if (counterField in copy && copy[counterField] !== 0) {
            copy[counterField] = 0
            touched = true
          }
        }
        if (Array.isArray(copy.sprints) && copy.sprints.length > 0) {
          copy.sprints = []
          touched = true
        }
        return copy
      })

      if (touched) {
        storage.setItem(key, JSON.stringify(normalized))
      }
    }
  } catch {
    // No alterar almacenamiento si el formato no es JSON estándar
  }
}

/**
 * Purga selectiva en `localStorage` y `sessionStorage` de todas las claves de
 * Sprints, CSVs comprimidos, métricas y recetas, preservando sesión, Portafolio y Usuarios/Áreas.
 *
 * @param {Storage|undefined} storage
 * @returns {number} Cantidad de claves eliminadas
 */
function purgeSprintAndMetricsStorageKeys(storage) {
  if (!storage) return 0
  try {
    const keysToRemove = []
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key && shouldPurgeSprintOrMetricKey(key)) {
        keysToRemove.push(key)
      }
    }
    keysToRemove.forEach((key) => storage.removeItem(key))
    return keysToRemove.length
  } catch {
    return 0
  }
}

/**
 * Elimina de forma no bloqueante una base de datos `IndexedDB` por nombre.
 *
 * @param {string} dbName
 * @returns {Promise<void>}
 */
function deleteIndexedDbSafely(dbName) {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined' || !dbName) {
      resolve()
      return
    }
    let settled = false
    const finish = () => {
      if (!settled) {
        settled = true
        resolve()
      }
    }
    const timer = setTimeout(finish, 300)
    try {
      const req = indexedDB.deleteDatabase(dbName)
      req.onsuccess = () => {
        clearTimeout(timer)
        finish()
      }
      req.onerror = () => {
        clearTimeout(timer)
        finish()
      }
      req.onblocked = () => {
        clearTimeout(timer)
        finish()
      }
    } catch {
      clearTimeout(timer)
      finish()
    }
  })
}

/**
 * Purga bases de datos `IndexedDB` asociadas a métricas, sprints o caché offline
 * de colecciones, protegiendo estrictamente `firebaseLocalStorageDb` (sesión activa).
 */
async function purgeMetricsAndSprintsIndexedDb() {
  if (typeof indexedDB === 'undefined') return

  const isAuthProtectedDb = (name) =>
    /firebaseLocalStorage|firebase-heartbeat|firebase-installations|auth/i.test(name)

  const isSprintOrMetricsDb = (name) =>
    /sprint|metric|user|csv|recipe|schema|cache|epic_v1|firestore/i.test(name)

  const candidates = new Set([
    'epic_metrics_db',
    'epic_sprints_db',
    'epic_users_db',
    'epic_csv_cache',
    'epic-metrics-cache',
  ])

  try {
    if (typeof indexedDB.databases === 'function') {
      const existingDbs = await indexedDB.databases()
      for (const dbInfo of existingDbs || []) {
        const name = String(dbInfo?.name || '').trim()
        if (name && !isAuthProtectedDb(name) && isSprintOrMetricsDb(name)) {
          candidates.add(name)
        }
      }
    }
  } catch {
    // Algunos navegadores no exponen indexedDB.databases(); se usan candidatos conocidos
  }

  await Promise.allSettled(
    Array.from(candidates)
      .filter((name) => name && !isAuthProtectedDb(name))
      .map((name) => deleteIndexedDbSafely(name))
  )
}

/**
 * Conserva intactas las Áreas base en `localStorage` dejando completamente vacío
 * su listado cacheado de desarrolladores (`developers: []`, `0 miembros`).
 *
 * @param {Storage|undefined} storage
 */
function normalizePreservedAreasDeveloperLists(storage) {
  if (!storage) return
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (!key || !/^epic_(?:engineering_areas|areas)(?!.*kpis)/i.test(key)) {
        continue
      }
      const raw = storage.getItem(key)
      if (!raw || !raw.startsWith('[')) continue
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) continue

      let touched = false
      const normalized = parsed.map((area) => {
        if (!area || typeof area !== 'object') return area
        const hasDevs = Array.isArray(area.developers) && area.developers.length > 0
        const hasTechLead = Boolean(area.techLead && area.techLead !== 'Sin asignar')
        const hasTechLeadRole = Boolean(area.techLeadRole)
        if (hasDevs || hasTechLead || hasTechLeadRole) {
          touched = true
          return {
            ...area,
            developers: [],
            techLead: 'Sin asignar',
            techLeadRole: ''
          }
        }
        return area
      })

      if (touched) {
        storage.setItem(key, JSON.stringify(normalized))
      }
    }
  } catch {}
}

export async function executeMasterSystemFlush(options = { showConfirmation: false }) {
  if (
    options?.showConfirmation &&
    typeof window !== 'undefined' &&
    typeof window.confirm === 'function'
  ) {
    const confirmed = window.confirm(
      '⚡ REFRESCAR CACHÉ DEV — RESET TOTAL DE SPRINTS, USUARIOS Y MÉTRICAS\n\n' +
        '• Se eliminarán al 100% todos los Sprints previos o semilla, el 100% de los usuarios (con o sin Área asignada), documentos en Firestore, payloads CSV comprimidos (lz-string), cachés LRU y recetas personalizadas.\n' +
        '• Las 5 Áreas / Portafolios base quedarán completamente vacíos (0 Sprints y 0 miembros).\n' +
        '• SE CONSERVARÁN INTACTOS ÚNICAMENTE: las 5 Áreas / Portafolios base y tu sesión activa (admin@epicapp.io).\n\n' +
        '¿Deseas ejecutar el reset total ahora?'
    )
    if (!confirmed) return false
  }

  try {
    const sprintsStore = useSprintsStore()
    const usersStore = useUsersStore()
    const schemaStore = useSchemaCatalogStore()
    const metricsStore = useDynamicMetricsStore()

    // 1. Detener Web Worker activo y limpiar inmediatamente datasets en RAM para impedir re-sincronización reactiva
    terminateMetricsWorker()
    resetGlobalIngestionState()

    if (typeof schemaStore.purgeAllPersistedSprintDatasets === 'function') {
      schemaStore.purgeAllPersistedSprintDatasets()
    } else {
      schemaStore.resetAllIngestionCaches()
    }
    metricsStore.resetAllDynamicMetricsState()

    // 2. Purgar al 100% todos los Sprints y el 100% de Usuarios (memoria + localStorage + sessionStorage + Firestore)
    await sprintsStore.flushAllSprints()
    await usersStore.flushAllUsers({ skipResubscribe: true })

    // 3. Barrido selectivo de cachés derivadas y residuales en localStorage / sessionStorage
    flushDerivedCachesNow()
    if (typeof localStorage !== 'undefined') {
      purgeSprintAndMetricsStorageKeys(localStorage)
      normalizePreservedPortfolioSprintCounters(localStorage)
      normalizePreservedAreasDeveloperLists(localStorage)
    }
    if (typeof sessionStorage !== 'undefined') {
      purgeSprintAndMetricsStorageKeys(sessionStorage)
      normalizePreservedPortfolioSprintCounters(sessionStorage)
      normalizePreservedAreasDeveloperLists(sessionStorage)
    }

    // 4. Purgar IndexedDB mientras las suscripciones onSnapshot están cerradas (evita bloqueo de BD)
    await purgeMetricsAndSprintsIndexedDb()

    // 5. Reabrir suscripciones limpias tras el vaciado completo
    if (typeof sprintsStore.initRealtimeSubscription === 'function') {
      sprintsStore.initRealtimeSubscription()
    }
    if (typeof usersStore.initRealtimeSubscription === 'function') {
      usersStore.initRealtimeSubscription()
    }

    return true
  } catch (err) {
    console.error('Error durante executeMasterSystemFlush (Reset Total DEV):', err)
    throw err
  }
}
