/**
 * ============================================================================
 * Store de Pinia: usersStore.js
 * Capa: Presentation / Stores
 * Descripción:
 *   Gestión reactiva centralizada para Usuarios, Roles y Asignaciones Técnicas.
 *   - Sincronización en tiempo real con Cloud Firestore (colecciones `users` y `user_roles`).
 *   - Persistencia local anti-parpadeo en LocalStorage.
 *   - Siembra automática de los 12 usuarios base si la colección está vacía.
 *   - Vinculación bidireccional con areasStore para reflejar desarrolladores y badges.
 * ============================================================================
 */

import { ref, computed } from 'vue'
import { defineStore } from 'pinia'
import {
  DEFAULT_ROLES,
  createUserEntity,
  isProtectedUserIdentity,
  normalizePersonName,
  normalizeSprintKey,
  isUserAssignedToSprint,
  assignSprintToUser,
  removeSprintFromUser,
  splitAssignees
} from '../../domain/entities/User.js'
import { normalizeProjectSemanticKey } from '../../domain/entities/Portfolio.js'
import {
  detectForeignSquadInfiltration,
  resolveDatasetDominantSquadFamily,
  resolveSquadFamilyFromText,
} from '../../domain/schema/taskHierarchy.js'
import { FirestorePortfolioRepository } from '../../infrastructure/firebase/FirestorePortfolioRepository.js'
import { useAreasStore } from './areasStore.js'
import { getNonReactiveSprintsSnapshot, useSprintsStore } from './sprintsStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useAuthStore } from '../../state/useAuthStore.js'

const LOCAL_STORAGE_USERS_KEY = 'epic_users_v1'
const LOCAL_STORAGE_ROLES_KEY = 'epic_user_roles_v1'
const LOCAL_STORAGE_DELETED_USERS_KEY = 'epic_deleted_user_names_v1'
const LOCAL_STORAGE_SPRINT_EXCLUSIONS_KEY = 'epic_sprint_exclusions_v1'
const LOCAL_STORAGE_USERS_FLUSHED_AT_KEY = 'epic_v1_users_flushed_at'
const LOCAL_STORAGE_AREAS_KEY = 'epic_engineering_areas_v1'

const LOWERCASE_NAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y'])

function formatCleanPersonDisplayName(rawName = '') {
  const clean = String(rawName || '')
    .replace(/[\[\]{}"']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return ''
  return clean
    .split(' ')
    .map((word, idx) => {
      const low = word.toLowerCase()
      if (idx > 0 && LOWERCASE_NAME_PARTICLES.has(low)) return low
      return low.charAt(0).toUpperCase() + low.slice(1)
    })
    .join(' ')
}

function readLastUsersFlushTimestampMs() {
  let maxTs = 0
  try {
    if (typeof localStorage !== 'undefined') {
      const parsed = Number(localStorage.getItem(LOCAL_STORAGE_USERS_FLUSHED_AT_KEY))
      if (Number.isFinite(parsed) && parsed > maxTs) maxTs = parsed
    }
  } catch { }
  try {
    if (typeof sessionStorage !== 'undefined') {
      const parsed = Number(sessionStorage.getItem(LOCAL_STORAGE_USERS_FLUSHED_AT_KEY))
      if (Number.isFinite(parsed) && parsed > maxTs) maxTs = parsed
    }
  } catch { }
  return maxTs
}

/**
 * Determina si una entidad corresponde al usuario backdoor admin o admin@epicapp.io,
 * garantizando su total invisibilidad en listas y bloqueando su persistencia en users.
 */
export function isDisallowedAdminUser(u) {
  if (!u) return false
  const email = String(u.email || u.userEmail || '').trim().toLowerCase()
  const name = String(u.name || u.displayName || '').trim().toLowerCase()
  const id = String(u.id || u.uid || '').trim().toLowerCase()
  return (
    email === 'admin' ||
    email === 'admin@epicapp.io' ||
    name === 'admin' ||
    name === 'admin@epicapp.io' ||
    id === 'admin' ||
    id === 'stealth-super-admin'
  )
}

function collectRegisteredIdentitySets() {
  const registeredEmails = new Set()
  const registeredUids = new Set()

  try {
    const authStore = useAuthStore()
    if (authStore?.currentUser?.email) {
      const currEmail = String(authStore.currentUser.email).trim().toLowerCase()
      if (currEmail && currEmail !== 'admin' && currEmail !== 'admin@epicapp.io') {
        registeredEmails.add(currEmail)
      }
      if (authStore.currentUser.uid && authStore.currentUser.uid !== 'stealth-super-admin') {
        registeredUids.add(String(authStore.currentUser.uid).trim())
      }
    }
    if (Array.isArray(authStore?.registeredUsers)) {
      for (const ru of authStore.registeredUsers) {
        if (!ru) continue
        const rEmail = String(ru.email || '').trim().toLowerCase()
        const rUid = String(ru.uid || ru.id || '').trim()
        if (rEmail) registeredEmails.add(rEmail)
        if (rUid) registeredUids.add(rUid)
      }
    }
  } catch {
    // Pinia puede no tener useAuthStore activo aún durante inicialización temprana
  }

  for (const storage of [
    typeof localStorage !== 'undefined' ? localStorage : null,
    typeof sessionStorage !== 'undefined' ? sessionStorage : null
  ]) {
    if (!storage) continue
    try {
      const raw = storage.getItem('epic_registered_users')
      if (!raw) continue
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        for (const ru of parsed) {
          const rEmail = String(ru?.email || '').trim().toLowerCase()
          const rUid = String(ru?.uid || ru?.id || '').trim()
          if (rEmail) registeredEmails.add(rEmail)
          if (rUid) registeredUids.add(rUid)
        }
      }
    } catch { }
  }

  return { registeredEmails, registeredUids }
}

/**
 * Valida que un registro de usuario no sea demo, semilla, mock, admin ni residual efímero previo
 * al último `Purgar Data`, protegiendo SIEMPRE al 100% cualquier cuenta registrada/aprobada/manual.
 */
function isLegitimateRegisteredUser(u, flushedAtMs = 0, identitySets = null) {
  if (!u || !u.id || !String(u.name || '').trim()) return false
  if (isDisallowedAdminUser(u)) return false
  const strId = String(u.id)
  if (
    u.isDefaultDemo ||
    u.isSeed ||
    u.isMock ||
    u.isDemo ||
    strId.startsWith('seed-') ||
    strId.startsWith('mock-') ||
    strId.startsWith('demo-')
  ) {
    return false
  }

  const resolvedIdentitySets = identitySets || collectRegisteredIdentitySets()
  if (isProtectedUserIdentity(u, resolvedIdentitySets)) {
    return true
  }

  if (flushedAtMs > 0) {
    const createdMs = u.createdAt ? Date.parse(u.createdAt) : NaN
    if (!Number.isFinite(createdMs) || createdMs <= flushedAtMs) {
      return false
    }
  }

  return true
}

function readSprintExclusions() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_SPRINT_EXCLUSIONS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeSprintExclusions(obj = {}) {
  try {
    localStorage.setItem(LOCAL_STORAGE_SPRINT_EXCLUSIONS_KEY, JSON.stringify(obj))
  } catch (e) {
    console.warn('Error guardando exclusiones de sprint en localStorage:', e)
  }
}

function readDeletedUserNames() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_DELETED_USERS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeDeletedUserNames(list = []) {
  try {
    localStorage.setItem(LOCAL_STORAGE_DELETED_USERS_KEY, JSON.stringify(list))
  } catch (e) {
    console.warn('Error guardando exclusiones en localStorage:', e)
  }
}

function readLocalUsers() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_USERS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) {
      const flushedAtMs = readLastUsersFlushTimestampMs()
      const fallbackNowIso = new Date().toISOString()
      const seenNames = new Set()
      const result = []
      for (const u of parsed) {
        if (!isLegitimateRegisteredUser(u, flushedAtMs)) continue
        const norm = normalizePersonName(u.name)
        if (!norm || seenNames.has(norm)) continue
        seenNames.add(norm)
        result.push(
          createUserEntity({
            ...u,
            createdAt: u.createdAt || fallbackNowIso
          })
        )
      }
      return result
    }
    return []
  } catch {
    return []
  }
}

function writeLocalUsers(usersList = []) {
  try {
    const sanitized = (Array.isArray(usersList) ? usersList : []).filter(
      (u) => !isDisallowedAdminUser(u)
    )
    localStorage.setItem(LOCAL_STORAGE_USERS_KEY, JSON.stringify(sanitized))
  } catch (e) {
    console.warn('Error guardando usuarios en localStorage:', e)
  }
}

function readLocalRoles() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_ROLES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (r) => r && r.id && !String(r.id).startsWith('role-') && !isDisallowedAdminUser(r)
      )
    }
    return []
  } catch {
    return []
  }
}

function writeLocalRoles(rolesList = []) {
  try {
    const sanitized = (Array.isArray(rolesList) ? rolesList : []).filter(
      (r) => !isDisallowedAdminUser(r)
    )
    localStorage.setItem(LOCAL_STORAGE_ROLES_KEY, JSON.stringify(sanitized))
  } catch (e) {
    console.warn('Error guardando roles en localStorage:', e)
  }
}

export const useUsersStore = defineStore('users', () => {
  let repository = new FirestorePortfolioRepository()
  const areasStore = useAreasStore()

  function setRepository(customRepo) {
    if (customRepo && typeof customRepo === 'object') {
      repository = customRepo
    }
  }

  // 1. Inicialización inmediata limpia (sin mocks ni auto-seeding de usuarios ni roles de prueba)
  const initialUsers = readLocalUsers()
  writeLocalUsers(initialUsers)

  const initialRoles = readLocalRoles()
  writeLocalRoles(initialRoles)

  const users = ref(Array.isArray(initialUsers) ? initialUsers : [])
  const roles = ref(Array.isArray(initialRoles) ? initialRoles : [])
  const deletedUserNames = ref(Array.isArray(readDeletedUserNames()) ? readDeletedUserNames() : [])
  const sprintExclusions = ref(readSprintExclusions() || {})
  const loading = ref(false)
  const error = ref(null)

  // Filtros de navegación y búsqueda
  const selectedAreaFilter = ref('all') // 'all' o areaId
  const searchQuery = ref('')

  function persistLocally() {
    writeLocalUsers(users.value)
  }

  function persistDeletedNamesLocally() {
    writeDeletedUserNames(deletedUserNames.value)
  }

  function persistSprintExclusionsLocally() {
    writeSprintExclusions(sprintExclusions.value)
  }

  function persistRolesLocally() {
    writeLocalRoles(roles.value)
  }

  const LOCAL_STORAGE_SQUAD_ORDER_KEY = 'epic_squad_display_order_v1'

  function readStoredSquadOrder() {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_SQUAD_ORDER_KEY)
      return raw ? JSON.parse(raw) : ['area-general']
    } catch {
      return ['area-general']
    }
  }

  const customSquadOrder = ref(readStoredSquadOrder())

  function persistSquadOrderLocally() {
    try {
      localStorage.setItem(LOCAL_STORAGE_SQUAD_ORDER_KEY, JSON.stringify(customSquadOrder.value))
    } catch { }
  }

  /**
   * Resuelve bidireccionalmente un ID de Portafolio (`squad-*`) o Área (`area-*`)
   * hacia la entidad Área activa correspondiente (ej. `squad-app-mobile` <-> `area-mobile-app`).
   */
  function resolvePortfolioAreaTarget(rawAreaOrProductId = '') {
    const cleanInput = String(rawAreaOrProductId || '').trim()
    if (!cleanInput || cleanInput === 'area-general') {
      return { areaId: 'area-general', areaName: 'General (Sin Célula)' }
    }

    const targetSem = normalizeProjectSemanticKey(cleanInput)
    const activeAreas = Array.isArray(areasStore?.areas) ? areasStore.areas : []

    const matched = activeAreas.find((a) => {
      if (!a) return false
      if (a.id === cleanInput) return true
      const aSemId = normalizeProjectSemanticKey(a.id)
      const aSemName = normalizeProjectSemanticKey(a.name)
      const aSemCat = normalizeProjectSemanticKey(a.category)
      return Boolean(
        targetSem &&
        (aSemId === targetSem || aSemName === targetSem || aSemCat === targetSem)
      )
    })

    if (matched) {
      return { areaId: matched.id, areaName: matched.name }
    }

    return { areaId: 'area-general', areaName: 'General (Sin Célula)' }
  }

  function doesUserBelongToArea(u, area) {
    if (!u || !area?.id) return false
    if (u.areaId === area.id) return true
    if (u.areaId === 'area-general') return false

    const uSem = normalizeProjectSemanticKey(u.areaId || u.areaName)
    const aSem = normalizeProjectSemanticKey(area.id || area.name || area.category)
    if (uSem && aSem && uSem === aSem) return true

    const uAreaName = String(u.areaName || '').trim().toLowerCase()
    const aName = String(area.name || '').trim().toLowerCase()
    return Boolean(uAreaName && aName && (uAreaName === aName || aName.includes(uAreaName)))
  }

  /**
   * Sincroniza la lista de miembros asignados dentro de las áreas de areasStore
   * para que la vista de Áreas y Dashboard reflejen los desarrolladores en tiempo real.
   */
  function syncUsersToAreasStore() {
    if (!areasStore.areas || areasStore.areas.length === 0) return

    let hasChanges = false
    const changedAreasForFirestore = []
    const updatedAreas = areasStore.areas.map((area) => {
      // Sincronizar hacia areas[].developers únicamente desarrolladores detectados desde CSV con sprints activos
      const areaUsers = users.value
        .filter(
          (u) =>
            doesUserBelongToArea(u, area) &&
            u.manuallyEdited === false &&
            Array.isArray(u.assignedSprints) &&
            u.assignedSprints.length > 0
        )
        .sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0))

      const currentDevs = area.developers || []
      const newDevs = areaUsers.map((u) => ({
        id: u.id,
        name: u.name,
        role: u.role,
        initials: u.initials,
        avatar: u.avatar || '',
        avatarUrl: u.avatar || u.avatarUrl || '',
        isApprover: u.isApprover,
        isQaCertifier: u.isQaCertifier
      }))

      const isDiff =
        currentDevs.length !== newDevs.length ||
        newDevs.some((nd, idx) => {
          const cd = currentDevs[idx]
          return (
            !cd ||
            cd.id !== nd.id ||
            cd.name !== nd.name ||
            (cd.role || '') !== (nd.role || '') ||
            (cd.avatarUrl || cd.avatar || '') !== (nd.avatarUrl || nd.avatar || '') ||
            Boolean(cd.isApprover) !== Boolean(nd.isApprover) ||
            Boolean(cd.isQaCertifier) !== Boolean(nd.isQaCertifier)
          )
        })

      if (isDiff) {
        hasChanges = true
        const updatedArea = {
          ...area,
          developers: newDevs
        }
        changedAreasForFirestore.push(updatedArea)
        return updatedArea
      }
      return area
    })

    if (hasChanges) {
      areasStore.areas = updatedAreas
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LOCAL_STORAGE_AREAS_KEY, JSON.stringify(updatedAreas))
        }
      } catch { }

      if (!isFlushingUsers && changedAreasForFirestore.length > 0) {
        for (const changedArea of changedAreasForFirestore) {
          if (changedArea?.id && typeof repository.updateArea === 'function') {
            Promise.resolve(
              repository.updateArea(changedArea.id, { developers: changedArea.developers })
            ).catch(() => { })
          }
        }
      }
    }
  }

  // ==========================================================================
  // SINCRONIZACIÓN EN TIEMPO REAL CON FIRESTORE
  // ==========================================================================
  let unsubscribeUsers = null
  let unsubscribeRoles = null
  let isFlushingUsers = false
  let hasRunInitialSync = false

  function initRealtimeSubscription() {
    if (!unsubscribeUsers) {
      loading.value = true
      error.value = null

      unsubscribeUsers = repository.subscribeToUsers(
        (remoteUsers) => {
          if (isFlushingUsers) return
          loading.value = false
          error.value = null

          const flushedAtMs = readLastUsersFlushTimestampMs()
          const staleRemoteIds = []

          for (const item of (Array.isArray(remoteUsers) ? remoteUsers : [])) {
            if (isDisallowedAdminUser(item) && item?.id) {
              staleRemoteIds.push(String(item.id))
            }
          }

          const validRemote = (Array.isArray(remoteUsers) ? remoteUsers : []).filter((item) => {
            if (isDisallowedAdminUser(item)) return false
            const ok = isLegitimateRegisteredUser(item, flushedAtMs)
            if (!ok && item?.id) {
              staleRemoteIds.push(String(item.id))
            }
            return ok
          })

          // Limpiar silenciosamente en Firestore cualquier usuario admin, demo o previo al último flush DEV
          if (staleRemoteIds.length > 0) {
            if (typeof repository.deleteMultipleUsers === 'function') {
              Promise.resolve(repository.deleteMultipleUsers(staleRemoteIds)).catch(() => { })
            } else if (typeof repository.deleteUser === 'function') {
              for (const staleId of staleRemoteIds) {
                Promise.resolve(repository.deleteUser(staleId)).catch(() => { })
              }
            }
          }

          const currentLocal = Array.isArray(users.value)
            ? users.value.filter((u) => isLegitimateRegisteredUser(u, flushedAtMs))
            : []

          if (validRemote.length === 0) {
            // Si hubo un flush o no había registros locales legítimos, mantener en 0;
            // si existen ediciones locales post-flush aún no replicadas, conservarlas.
            users.value = currentLocal
            persistLocally()
            syncUsersToAreasStore()
            return
          }

          const localByNormName = new Map()
          const localById = new Map()
          for (const lu of currentLocal) {
            if (lu?.id) localById.set(lu.id, lu)
            const lNorm = normalizePersonName(lu?.name)
            if (lNorm) localByNormName.set(lNorm, lu)
          }

          // Deduplicación por id y por identidad única de persona preservando ediciones manuales locales
          const seenIds = new Set()
          const seenNames = new Set()
          const cleanUsers = []
          for (const item of validRemote) {
            const normName = normalizePersonName(item.name)
            if (!normName || deletedUserNames.value.includes(normName)) {
              continue
            }

            if (item.id && !seenIds.has(item.id)) {
              if (seenNames.has(normName)) {
                const existing = cleanUsers.find((cu) => normalizePersonName(cu.name) === normName)
                if (existing && Array.isArray(item.assignedSprints)) {
                  for (const sp of item.assignedSprints) {
                    if (!existing.assignedSprints.includes(sp)) {
                      existing.assignedSprints.push(sp)
                    }
                  }
                }
                continue
              }

              seenIds.add(item.id)
              seenNames.add(normName)

              const localMatch = localById.get(item.id) || localByNormName.get(normName)
              const localUpdatedMs = localMatch?.updatedAt ? Date.parse(localMatch.updatedAt) : 0
              const remoteUpdatedMs = item?.updatedAt ? Date.parse(item.updatedAt) : 0
              const preferLocal =
                Boolean(localMatch) &&
                ((localMatch.manuallyEdited && !item.manuallyEdited) || localUpdatedMs >= remoteUpdatedMs)

              const mergedRaw = preferLocal
                ? {
                  ...item,
                  ...localMatch,
                  assignedSprints: Array.isArray(localMatch.assignedSprints)
                    ? [...localMatch.assignedSprints]
                    : []
                }
                : item

              cleanUsers.push(createUserEntity(mergedRaw))
            }
          }

          // Conservar usuarios creados localmente tras el último flush que aún no hayan subido a Firestore
          for (const lu of currentLocal) {
            const lNorm = normalizePersonName(lu?.name)
            if (!lNorm || deletedUserNames.value.includes(lNorm)) continue
            if (!seenIds.has(lu.id) && !seenNames.has(lNorm)) {
              seenIds.add(lu.id)
              seenNames.add(lNorm)
              cleanUsers.push(createUserEntity(lu))
            }
          }

          cleanUsers.sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0))
          users.value = cleanUsers
          persistLocally()
          syncUsersToAreasStore()
          if (!hasRunInitialSync) {
            hasRunInitialSync = true
            if (cleanUsers.length === 0) {
              Promise.resolve().then(() => {
                syncAllSprintsWithDatasets().catch(() => {})
              })
            }
          }
        },
        (err) => {
          console.warn('Error en listener de usuarios:', err)
          unsubscribeUsers = null
          loading.value = false
        }
      )
    }

    if (!unsubscribeRoles) {
      unsubscribeRoles = repository.subscribeToRoles(
        (remoteRoles) => {
          if (!Array.isArray(remoteRoles) || remoteRoles.length === 0) {
            roles.value = []
            persistRolesLocally()
            return
          }

          const seenIds = new Set()
          const cleanRoles = []
          for (const r of remoteRoles) {
            if (!r || isDisallowedAdminUser(r)) continue
            if (r.id && !seenIds.has(r.id)) {
              seenIds.add(r.id)
              cleanRoles.push(r)
            }
          }

          roles.value = cleanRoles
          persistRolesLocally()
        },
        (err) => {
          console.warn('Error en listener de roles:', err)
          unsubscribeRoles = null
        }
      )
    }
  }

  // Autoinicio de suscripción
  initRealtimeSubscription()

  // ==========================================================================
  // KPIs Y PROPIEDADES COMPUTADAS
  // ==========================================================================
  const totalUsersCount = computed(() => (Array.isArray(users.value) ? users.value.length : 0))

  const approversCount = computed(() => {
    return Array.isArray(users.value) ? users.value.filter((u) => Boolean(u?.isApprover)).length : 0
  })

  const qaCertifiersCount = computed(() => {
    return Array.isArray(users.value) ? users.value.filter((u) => Boolean(u?.isQaCertifier)).length : 0
  })

  const activeAreasCount = computed(() => {
    return Array.isArray(areasStore?.areas) ? areasStore.areas.filter((a) => a?.active).length : 0
  })

  /**
   * Catálogo de áreas para el selector y filtros
   */
  const availableAreas = computed(() => {
    const active = Array.isArray(areasStore?.areas) ? areasStore.areas.filter((a) => a?.active) : []
    return [
      {
        id: 'area-general',
        name: 'General (Sin Célula)',
        category: 'general',
        tag: 'GENERAL',
        color: '#00E5FF',
        active: true,
        isDefault: false
      },
      ...active
    ]
  })

  /**
   * Agrupación de usuarios por área activa, aplicando filtros y búsqueda.
   * Incluye la sección General para usuarios sin célula técnica asignada o auto-importados de CSV.
   * Blindado con validación de nulos y fallback a arreglo vacío ([]).
   */
  const groupedUsersByArea = computed(() => {
    const q = (searchQuery.value || '').trim().toLowerCase()
    const allUsers = Array.isArray(users.value) ? users.value : []
    const activeAreas = Array.isArray(areasStore?.areas) ? areasStore.areas.filter((a) => a?.active) : []

    const groups = activeAreas
      .map((area) => {
        const members = allUsers
          .filter((u) => doesUserBelongToArea(u, area))
          .sort((a, b) => ((a?.sortIndex ?? 0) - (b?.sortIndex ?? 0)))

        const filteredMembers = members.filter((u) => {
          if (!u) return false
          if (!q) return true
          const matchName = String(u.name || '').toLowerCase().includes(q)
          const matchRole = String(u.role || '').toLowerCase().includes(q)
          const matchEmail = String(u.email || '').toLowerCase().includes(q)
          return matchName || matchRole || matchEmail
        })

        return {
          area: area || {},
          totalCount: members.length || 0,
          users: Array.isArray(filteredMembers) ? filteredMembers : []
        }
      })

    // Usuarios en General / Sin célula técnica asignada
    const generalMembers = allUsers
      .filter((u) => {
        if (!u) return false
        if (!u.areaId || u.areaId === 'area-general') return true
        return !activeAreas.some((a) => doesUserBelongToArea(u, a))
      })
      .sort((a, b) => ((a?.sortIndex ?? 0) - (b?.sortIndex ?? 0)))

    const filteredGeneral = generalMembers.filter((u) => {
      if (!u) return false
      if (!q) return true
      const matchName = String(u.name || '').toLowerCase().includes(q)
      const matchRole = String(u.role || '').toLowerCase().includes(q)
      const matchEmail = String(u.email || '').toLowerCase().includes(q)
      return matchName || matchRole || matchEmail
    })

    groups.unshift({
      area: {
        id: 'area-general',
        name: 'General (Sin Célula)',
        category: 'general',
        tag: 'GENERAL',
        description: 'Integrantes importados automáticamente desde ClickUp o sin célula técnica asignada.',
        techLead: 'Sin asignar',
        techLeadRole: '',
        active: true,
        developers: [],
        icon: 'users',
        accent: 'cyan',
        sortIndex: 0,
        isDefault: false
      },
      totalCount: generalMembers.length || 0,
      users: Array.isArray(filteredGeneral) ? filteredGeneral : []
    })

    const orderMap = new Map((customSquadOrder.value || []).map((id, idx) => [id, idx]))
    groups.sort((a, b) => {
      const aId = a?.area?.id
      const bId = b?.area?.id
      const idxA = orderMap.has(aId) ? orderMap.get(aId) : (aId === 'area-general' ? -1 : 999)
      const idxB = orderMap.has(bId) ? orderMap.get(bId) : (bId === 'area-general' ? -1 : 999)
      return idxA - idxB
    })

    return groups.filter((group) => {
      if (q && (!group?.users || group.users.length === 0)) {
        return false
      }
      if (selectedAreaFilter.value !== 'all') {
        return group?.area?.id === selectedAreaFilter.value
      }
      return true
    })
  })

  // ==========================================================================
  // ACCIONES CRUD PARA USUARIOS
  // ==========================================================================
  async function createUser(payload) {
    error.value = null

    if (isDisallowedAdminUser(payload)) {
      console.warn('Bloqueado intento de crear usuario admin en la colección de usuarios.')
      return null
    }

    const name = String(payload.name || '').trim()
    if (!name) {
      throw new Error('El Nombre y Apellido es un campo obligatorio.')
    }

    const email =
      String(payload.email || '').trim().toLowerCase() ||
      `${name.toLowerCase().replace(/[^a-z0-9]/g, '.')}@internal.io`

    const rawAreaId = String(payload.areaId || '').trim()
    if (!rawAreaId) {
      throw new Error('Debes seleccionar un Área Asignada.')
    }

    const role = String(payload.role || '').trim()
    if (!role) {
      throw new Error('Debes asignar un Rol / Especialidad.')
    }

    const resolvedArea = resolvePortfolioAreaTarget(rawAreaId)
    const areaId = resolvedArea.areaId
    const areaName = resolvedArea.areaName || payload.areaName || 'Área Técnica'

    const normalizedNewName = normalizePersonName(name)
    if (deletedUserNames.value.includes(normalizedNewName)) {
      deletedUserNames.value = deletedUserNames.value.filter((n) => n !== normalizedNewName)
      persistDeletedNamesLocally()
    }

    if (Array.isArray(payload.assignedSprints)) {
      for (const sp of payload.assignedSprints) {
        const sKey = normalizeSprintKey(sp) || String(sp).trim().toLowerCase()
        if (sprintExclusions.value[sKey]) {
          const exList = sprintExclusions.value[sKey]
          if (exList.includes(normalizedNewName)) {
            sprintExclusions.value = {
              ...sprintExclusions.value,
              [sKey]: exList.filter((n) => n !== normalizedNewName)
            }
          }
        }
      }
      persistSprintExclusionsLocally()
    }

    const areaUsers = users.value.filter((u) => u.areaId === areaId)
    const maxSort = areaUsers.reduce((max, u) => Math.max(max, u.sortIndex ?? 0), -1)

    const explicitAvatar =
      typeof payload.avatar === 'string'
        ? payload.avatar.trim()
        : typeof payload.avatarUrl === 'string'
          ? payload.avatarUrl.trim()
          : ''

    const minValidTimestamp = readLastUsersFlushTimestampMs() + 1
    const nowIso = new Date(Math.max(Date.now(), minValidTimestamp)).toISOString()

    const newUser = createUserEntity({
      name,
      email,
      areaId,
      areaName,
      role,
      isApprover: Boolean(payload.isApprover),
      isQaCertifier: Boolean(payload.isQaCertifier),
      manuallyEdited: payload.manuallyEdited !== undefined ? Boolean(payload.manuallyEdited) : true,
      avatarStyle: payload.avatarStyle || '',
      avatar: explicitAvatar,
      avatarUrl: explicitAvatar,
      sortIndex: maxSort + 1,
      assignedSprints: payload.assignedSprints,
      createdAt: nowIso,
      updatedAt: nowIso
    })

    users.value = [...users.value, newUser]
    persistLocally()
    syncUsersToAreasStore()

    try {
      await repository.createUser(newUser)
    } catch (err) {
      console.warn('Error guardando usuario en Firestore:', err)
    }

    return newUser
  }

  async function updateUser(userId, payload) {
    error.value = null

    if (isDisallowedAdminUser({ id: userId, ...payload })) {
      console.warn('Bloqueado intento de actualizar usuario admin en la colección de usuarios.')
      return null
    }

    const current = users.value.find((u) => u.id === userId)
    if (!current) throw new Error('Usuario no encontrado.')

    const name = String(payload.name || current.name).trim()
    const email = String(payload.email || current.email).trim().toLowerCase()

    if (!name) throw new Error('El nombre no puede estar vacío.')

    const normalizedName = normalizePersonName(name)
    if (deletedUserNames.value.includes(normalizedName)) {
      deletedUserNames.value = deletedUserNames.value.filter((n) => n !== normalizedName)
      persistDeletedNamesLocally()
    }

    const rawAreaId = payload.areaId || current.areaId
    const resolvedArea = resolvePortfolioAreaTarget(rawAreaId)
    const areaId = resolvedArea.areaId
    const areaName = resolvedArea.areaName || payload.areaName || current.areaName

    const nextAvatar =
      typeof payload.avatar === 'string'
        ? payload.avatar.trim()
        : typeof payload.avatarUrl === 'string'
          ? payload.avatarUrl.trim()
          : current.avatar || current.avatarUrl || ''

    const minValidTimestamp = readLastUsersFlushTimestampMs() + 1
    const nowIso = new Date(Math.max(Date.now(), minValidTimestamp)).toISOString()

    const updated = createUserEntity({
      ...current,
      ...payload,
      id: userId,
      name,
      email,
      areaId,
      areaName,
      role: payload.role || current.role,
      isApprover: typeof payload.isApprover === 'boolean' ? payload.isApprover : current.isApprover,
      isQaCertifier: typeof payload.isQaCertifier === 'boolean' ? payload.isQaCertifier : current.isQaCertifier,
      manuallyEdited: payload.manuallyEdited !== undefined ? Boolean(payload.manuallyEdited) : true,
      avatar: nextAvatar,
      avatarUrl: nextAvatar,
      assignedSprints: payload.assignedSprints !== undefined ? payload.assignedSprints : current.assignedSprints,
      createdAt: current.createdAt || nowIso,
      updatedAt: nowIso
    })

    if (Array.isArray(payload.assignedSprints)) {
      const newSprints = payload.assignedSprints
      const oldSprints = Array.isArray(current.assignedSprints) ? current.assignedSprints : []

      for (const oldSp of oldSprints) {
        const oldKeys = getAllKeysForSprint(oldSp)
        const isStillAssigned = newSprints.some((ns) => {
          const nsKeys = getAllKeysForSprint(ns)
          return nsKeys.some((nk) => oldKeys.includes(nk))
        })
        if (!isStillAssigned) {
          for (const k of oldKeys) {
            const currentList = Array.isArray(sprintExclusions.value[k]) ? sprintExclusions.value[k] : []
            if (!currentList.includes(normalizedName)) {
              sprintExclusions.value = {
                ...sprintExclusions.value,
                [k]: [...currentList, normalizedName]
              }
            }
          }
        }
      }

      for (const sp of newSprints) {
        const allKeys = getAllKeysForSprint(sp)
        for (const k of allKeys) {
          if (Array.isArray(sprintExclusions.value[k])) {
            sprintExclusions.value = {
              ...sprintExclusions.value,
              [k]: sprintExclusions.value[k].filter((n) => n !== normalizedName)
            }
          }
        }
      }

      persistSprintExclusionsLocally()
    }

    users.value = users.value.map((u) => (u.id === userId ? updated : u))
    persistLocally()
    syncUsersToAreasStore()

    try {
      await repository.updateUser(userId, updated)
    } catch (err) {
      console.warn('Error actualizando usuario en Firestore:', err)
    }

    return updated
  }

  async function deleteUser(userId) {
    const cleanId = String(userId ?? '').trim()
    if (!cleanId) return false

    error.value = null
    const targetUser = users.value.find((u) => String(u?.id || '').trim() === cleanId)
    if (targetUser && targetUser.name) {
      const norm = normalizePersonName(targetUser.name)
      if (norm && !deletedUserNames.value.includes(norm)) {
        deletedUserNames.value = [...deletedUserNames.value, norm]
        persistDeletedNamesLocally()
      }
    }

    users.value = users.value.filter((u) => String(u?.id || '').trim() !== cleanId)
    persistLocally()
    syncUsersToAreasStore()

    try {
      await repository.deleteUser(cleanId)
    } catch (err) {
      console.warn('Error eliminando usuario en Firestore (eliminación local completada):', err)
    }
    return true
  }

  /**
   * Elimina múltiples usuarios simultáneamente en memoria, LocalStorage y Firestore
   */
  async function deleteMultipleUsers(userIds) {
    const cleanIds = (Array.isArray(userIds) ? userIds : [])
      .map((id) => String(id ?? '').trim())
      .filter(Boolean)
    if (cleanIds.length === 0) return []

    error.value = null
    const idSet = new Set(cleanIds)
    const toDeleteUsers = users.value.filter((u) => idSet.has(String(u?.id || '').trim()))
    const newNorms = toDeleteUsers.map((u) => normalizePersonName(u.name)).filter(Boolean)
    if (newNorms.length > 0) {
      const set = new Set([...deletedUserNames.value, ...newNorms])
      deletedUserNames.value = Array.from(set)
      persistDeletedNamesLocally()
    }

    users.value = users.value.filter((u) => !idSet.has(String(u?.id || '').trim()))
    persistLocally()
    syncUsersToAreasStore()

    try {
      if (typeof repository.deleteMultipleUsers === 'function') {
        await repository.deleteMultipleUsers(cleanIds)
      } else {
        await Promise.allSettled(cleanIds.map((id) => repository.deleteUser(id)))
      }
    } catch (err) {
      console.warn('Error eliminando lote de usuarios en Firestore:', err)
    }
    return cleanIds
  }

  /**
   * Asigna un sprint a un usuario de forma reactiva e inmutable.
   * @param {string} userId
   * @param {string} sprintIdentifier
   * @returns {Promise<Object|null>}
   */
  async function assignUserToSprint(userId, sprintIdentifier) {
    const user = users.value.find((u) => u.id === userId)
    if (!user) return null
    const updated = assignSprintToUser(user, sprintIdentifier)
    users.value = users.value.map((u) => (u.id === userId ? updated : u))
    persistLocally()

    // Sincronización bidireccional: Purga de exclusiones activas
    const normDev = normalizePersonName(user.name)
    const sKey = normalizeSprintKey(sprintIdentifier) || String(sprintIdentifier).trim().toLowerCase()
    if (sprintExclusions.value[sKey]) {
      const exList = sprintExclusions.value[sKey]
      if (exList.includes(normDev)) {
        sprintExclusions.value = {
          ...sprintExclusions.value,
          [sKey]: exList.filter((n) => n !== normDev)
        }
        persistSprintExclusionsLocally()
      }
    }
    if (deletedUserNames.value.includes(normDev)) {
      deletedUserNames.value = deletedUserNames.value.filter((n) => n !== normDev)
      persistDeletedNamesLocally()
    }

    try {
      await repository.updateUser(userId, { assignedSprints: updated.assignedSprints })
    } catch (err) {
      console.warn('Error actualizando asignación de sprint en Firestore:', err)
    }
    return updated
  }

  /**
   * Desasigna un sprint de un usuario de forma reactiva e inmutable.
   * @param {string} userId
   * @param {string} sprintIdentifier
   * @returns {Promise<Object|null>}
   */
  async function unassignUserFromSprint(userId, sprintIdentifier) {
    const user = users.value.find((u) => u.id === userId)
    if (!user) return null
    const updated = removeSprintFromUser(user, sprintIdentifier)
    users.value = users.value.map((u) => (u.id === userId ? updated : u))
    persistLocally()

    // Sincronización bidireccional: Registrar en exclusiones de este sprint
    const normDev = normalizePersonName(user.name)
    const sKey = normalizeSprintKey(sprintIdentifier) || String(sprintIdentifier).trim().toLowerCase()
    const currentList = Array.isArray(sprintExclusions.value[sKey]) ? sprintExclusions.value[sKey] : []
    if (!currentList.includes(normDev)) {
      sprintExclusions.value = {
        ...sprintExclusions.value,
        [sKey]: [...currentList, normDev]
      }
      persistSprintExclusionsLocally()
    }

    try {
      await repository.updateUser(userId, { assignedSprints: updated.assignedSprints })
    } catch (err) {
      console.warn('Error actualizando desasignación de sprint en Firestore:', err)
    }
    return updated
  }

  /**
   * Alterna la asignación de un sprint para un usuario.
   * @param {string} userId
   * @param {string} sprintIdentifier
   * @returns {Promise<Object|null>}
   */
  async function toggleUserSprint(userId, sprintIdentifier) {
    const user = users.value.find((u) => u.id === userId)
    if (!user) return null
    if (isUserAssignedToSprint(user, sprintIdentifier)) {
      return unassignUserFromSprint(userId, sprintIdentifier)
    }
    return assignUserToSprint(userId, sprintIdentifier)
  }

  /**
   * Obtiene todos los usuarios activos asignados a un sprint específico.
   * @param {string} sprintIdentifier
   * @returns {Array<Object>}
   */
  function getUsersForSprint(sprintIdentifier) {
    if (!sprintIdentifier) return []
    return users.value.filter((u) => isUserAssignedToSprint(u, sprintIdentifier))
  }

  /**
   * Determina si un desarrollador por nombre o email está excluido/eliminado deliberadamente.
   * @param {string} name
   * @returns {boolean}
   */
  function isUserDeletedOrExcluded(name) {
    if (!name) return false
    const norm = normalizePersonName(name)
    return deletedUserNames.value.includes(norm)
  }

  /**
   * Limpia el registro de exclusión para un desarrollador.
   * @param {string} name
   */
  function restoreDeletedDeveloper(name) {
    if (!name) return
    const norm = normalizePersonName(name)
    deletedUserNames.value = deletedUserNames.value.filter((n) => n !== norm)
    persistDeletedNamesLocally()
  }

  /**
   * Helper unificado que extrae TODAS las claves y variantes posibles de un sprint
   * (ID, nombre completo, clave canónica sprint-N, minúsculas, etc.) cruzando con los sprints registrados.
   */
  function getAllKeysForSprint(sprintIdentifier, altIdentifier = '') {
    const keys = new Set()
    const addKey = (val) => {
      if (!val) return
      if (Array.isArray(val)) {
        val.forEach(addKey)
        return
      }
      const clean = String(val).trim()
      if (!clean) return
      keys.add(clean)
      keys.add(clean.toLowerCase())
      const nKey = normalizeSprintKey(clean)
      if (nKey) {
        keys.add(nKey)
        keys.add(nKey.toLowerCase())
      }
    }

    addKey(sprintIdentifier)
    addKey(altIdentifier)

    const primaryAlt = Array.isArray(altIdentifier) ? altIdentifier[0] || '' : altIdentifier
    const targetNorm = normalizeSprintKey(sprintIdentifier) || normalizeSprintKey(primaryAlt)

    // Cruzar con la instantánea NO reactiva de sprints en memoria y fallback a localStorage
    // (evita acoplar computeds de vistas como activeSprintRows a mutaciones de sprintsStore.sprints)
    try {
      let sprintCandidates = getNonReactiveSprintsSnapshot()
      if ((!Array.isArray(sprintCandidates) || sprintCandidates.length === 0) && typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('epic_sprints_v1')
        if (raw) {
          const parsed = JSON.parse(raw)
          if (Array.isArray(parsed)) {
            sprintCandidates = parsed
          }
        }
      }
      for (const s of sprintCandidates) {
        const sName = s?.name ? String(s.name).trim() : ''
        const sId = s?.id ? String(s.id).trim() : ''
        const sDetected = s?.detectedSprintName ? String(s.detectedSprintName).trim() : ''
        const sNorm = normalizeSprintKey(sName) || normalizeSprintKey(sDetected) || normalizeSprintKey(sId)

        const targetHasDisc =
          targetNorm.includes('-backend') ||
          targetNorm.includes('-blockchain') ||
          targetNorm.includes('-mobile') ||
          targetNorm.includes('-web') ||
          targetNorm.includes('-visibles') ||
          targetNorm.includes('-todas') ||
          targetNorm.includes('(') ||
          targetNorm.includes('/')
        const sHasDisc =
          sNorm.includes('-backend') ||
          sNorm.includes('-blockchain') ||
          sNorm.includes('-mobile') ||
          sNorm.includes('-web') ||
          sNorm.includes('-visibles') ||
          sNorm.includes('-todas') ||
          sNorm.includes('(') ||
          sNorm.includes('/')
        if (targetHasDisc && sHasDisc && targetNorm !== sNorm) {
          continue
        }

        const matches =
          (targetNorm && sNorm && targetNorm === sNorm) ||
          (sId && (keys.has(sId) || keys.has(sId.toLowerCase()))) ||
          (sName && (keys.has(sName) || keys.has(sName.toLowerCase())))

        if (matches) {
          addKey(sId)
          addKey(sName)
          if (sDetected && (!sName || normalizeSprintKey(sDetected) === normalizeSprintKey(sName))) {
            addKey(sDetected)
          }
        }
      }
    } catch { }

    return Array.from(keys).filter(Boolean)
  }

  /**
   * Desvincula y excluye a un desarrollador de un sprint específico de forma inmediata.
   * Regla de negocio: NO borra al usuario del sistema, únicamente le desasigna el sprint.
   */
  async function excludeDeveloperFromSprint(devName, sprintIdentifier, altIdentifier = '') {
    if (!devName || !sprintIdentifier) return
    const normDev = normalizePersonName(devName)
    const allKeys = getAllKeysForSprint(sprintIdentifier, altIdentifier)

    if (normDev !== 'sin asignar') {
      const matchedUser = users.value.find((u) => normalizePersonName(u.name) === normDev)

      if (matchedUser) {
        const prevSprints = Array.isArray(matchedUser.assignedSprints) ? matchedUser.assignedSprints : []
        const updatedSprints = prevSprints.filter((sp) => {
          const spNorm = normalizeSprintKey(sp)
          const spLower = String(sp).trim().toLowerCase()
          return !allKeys.some((k) => k === sp || k === spLower || (spNorm && k === spNorm))
        })
        const nowIso = new Date(Math.max(Date.now(), readLastUsersFlushTimestampMs() + 1)).toISOString()
        matchedUser.assignedSprints = updatedSprints
        matchedUser.updatedAt = nowIso
        users.value = users.value.map((u) =>
          u.id === matchedUser.id ? { ...u, assignedSprints: updatedSprints, updatedAt: nowIso } : u
        )
        persistLocally()
        try {
          await repository.updateUser(matchedUser.id, { assignedSprints: updatedSprints, updatedAt: nowIso })
        } catch (e) {
          console.warn('Error actualizando desasignación en Firestore:', e)
        }
      }
    }

    let updatedEx = { ...sprintExclusions.value }
    for (const key of allKeys) {
      const currentList = Array.isArray(updatedEx[key]) ? updatedEx[key] : []
      if (!currentList.includes(normDev)) {
        updatedEx[key] = [...currentList, normDev]
      }
    }
    sprintExclusions.value = updatedEx
    persistSprintExclusionsLocally()
  }

  /**
   * Reincorpora o incluye a un desarrollador previamente excluido en un sprint.
   */
  async function includeDeveloperInSprint(devName, sprintIdentifier, altIdentifier = '') {
    if (!devName || !sprintIdentifier) return
    const normDev = normalizePersonName(devName)
    const allKeys = getAllKeysForSprint(sprintIdentifier, altIdentifier)

    let updatedExclusions = { ...sprintExclusions.value }
    for (const key of allKeys) {
      if (Array.isArray(updatedExclusions[key])) {
        updatedExclusions[key] = updatedExclusions[key].filter((n) => n !== normDev)
      }
    }
    sprintExclusions.value = updatedExclusions
    persistSprintExclusionsLocally()

    if (normDev === 'sin asignar') return

    if (deletedUserNames.value.includes(normDev)) {
      deletedUserNames.value = deletedUserNames.value.filter((n) => n !== normDev)
      persistDeletedNamesLocally()
    }

    const matchedUser = users.value.find((u) => normalizePersonName(u.name) === normDev)

    if (matchedUser) {
      const prevSprints = Array.isArray(matchedUser.assignedSprints) ? matchedUser.assignedSprints : []
      const hasSprint = prevSprints.some((sp) => {
        const spNorm = normalizeSprintKey(sp)
        const spLower = String(sp).trim().toLowerCase()
        return allKeys.some((k) => k === sp || k === spLower || (spNorm && k === spNorm))
      })
      if (!hasSprint) {
        const nowIso = new Date(Math.max(Date.now(), readLastUsersFlushTimestampMs() + 1)).toISOString()
        const updatedSprints = [...prevSprints, sprintIdentifier]
        matchedUser.assignedSprints = updatedSprints
        matchedUser.updatedAt = nowIso
        users.value = users.value.map((u) =>
          u.id === matchedUser.id ? { ...u, assignedSprints: updatedSprints, updatedAt: nowIso } : u
        )
        persistLocally()
        try {
          await repository.updateUser(matchedUser.id, { assignedSprints: updatedSprints, updatedAt: nowIso })
        } catch (e) {
          console.warn('Error actualizando asignación en Firestore:', e)
        }
      }
    }
  }

  /**
   * Determina reactivamente si un desarrollador o las tareas no asignadas están excluidas de un sprint.
   */
  function isDeveloperExcludedFromSprint(devName, sprintIdentifier, altIdentifier = '') {
    if (!devName || !sprintIdentifier) return false
    const normDev = normalizePersonName(devName)
    if (!normDev) return false

    if (normDev === 'sin asignar') {
      const allKeys = getAllKeysForSprint(sprintIdentifier, altIdentifier)
      return allKeys.some((k) => Array.isArray(sprintExclusions.value[k]) && sprintExclusions.value[k].includes('sin asignar'))
    }

    if (deletedUserNames.value.includes(normDev)) return true

    const allKeys = getAllKeysForSprint(sprintIdentifier, altIdentifier)
    for (const k of allKeys) {
      const list = sprintExclusions.value[k]
      if (Array.isArray(list) && list.includes(normDev)) {
        return true
      }
    }

    return false
  }

  /**
   * Resetea en desarrollo el almacenamiento local de usuarios y exclusiones (preservando roles de áreas).
   */
  function devFlushLocalUsers() {
    try {
      localStorage.removeItem(LOCAL_STORAGE_USERS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_DELETED_USERS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_SPRINT_EXCLUSIONS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_SQUAD_ORDER_KEY)
    } catch { }
    deletedUserNames.value = []
    sprintExclusions.value = {}
  }

  /**
   * Obtiene la lista de nombres excluidos de un sprint.
   */
  function getExcludedDevelopersForSprint(sprintIdentifier) {
    if (!sprintIdentifier) return []
    const allKeys = getAllKeysForSprint(sprintIdentifier)
    const excludedSet = new Set()
    for (const k of allKeys) {
      const list = sprintExclusions.value[k]
      if (Array.isArray(list)) {
        for (const name of list) excludedSet.add(name)
      }
    }
    return Array.from(excludedSet)
  }

  /**
   * Sincronización Automática `CSV → Panel Usuarios + Áreas + Firestore`:
   *   1. Extrae al 100% de los desarrolladores reales presentes en las tareas del CSV cargado
   *      (leyendo todas las variantes del parser: `task.assignee`, `task.assignees`,
   *      `task.developer`, `task.assignedTo`, `allAssignees`, `primaryAssignee`,
   *      columna `Assignee` y `Aprobador MR`), excluyendo únicamente celdas vacías o `"Sin asignar"`.
   *   2. Vincula automáticamente cada desarrollador con el Área correspondiente (`areas[].developers`)
   *      y el Sprint cargado, y lo persiste en segundo plano (Optimistic UI) en `usersStore` y Cloud Firestore.
   *   3. Conserva intacta cualquier edición manual previa realizada en el Panel Usuarios.
   *
   * @param {Array<Object>} rows - Filas de tareas del CSV
   * @param {string} sprintIdentifier - Nombre o identificador del sprint cargado
   * @param {string} [areaId=''] - ID del área o portafolio (`squad-*` / `area-*`)
   * @param {Object} [options={}] - `{ sprintId, forceRegisterFromCsv }`
   */
  async function syncDevelopersFromCsv(rows, sprintIdentifier, areaId = '', options = {}) {
    if (isFlushingUsers) return []
    if (!Array.isArray(rows) || rows.length === 0 || !sprintIdentifier) return []

    hasRunInitialSync = true
    const forceRegisterFromCsv = Boolean(options?.forceRegisterFromCsv)
    const altSprintId = String(options?.sprintId || '').trim()

    const discoveredPeopleByNorm = new Map()

    const registerDiscoveredPerson = (rawCandidate, isApproverSource = false) => {
      if (Array.isArray(rawCandidate)) {
        for (const item of rawCandidate) {
          registerDiscoveredPerson(item, isApproverSource)
        }
        return
      }
      const candidateStr =
        rawCandidate && typeof rawCandidate === 'object'
          ? rawCandidate.name || rawCandidate.displayName || rawCandidate.username || rawCandidate.email || ''
          : rawCandidate
      const cleanDisplay = formatCleanPersonDisplayName(candidateStr)
      if (!cleanDisplay) return
      const norm = normalizePersonName(cleanDisplay)
      if (
        !norm ||
        norm === 'admin' ||
        norm === 'admin@epicapp.io' ||
        norm === 'sin asignar' ||
        norm === 'sin responsable' ||
        norm === 'unassigned' ||
        norm === 'none' ||
        norm === 'null' ||
        norm === 'n/a'
      ) {
        return
      }

      if (!discoveredPeopleByNorm.has(norm)) {
        discoveredPeopleByNorm.set(norm, {
          displayName: cleanDisplay,
          appearedInAssignee: !isApproverSource,
          appearedInApprover: Boolean(isApproverSource)
        })
      } else {
        const entry = discoveredPeopleByNorm.get(norm)
        if (isApproverSource) entry.appearedInApprover = true
        else entry.appearedInAssignee = true
      }
    }

    const validRows = rows.filter((r) => r && typeof r === 'object')
    const activeSquadFamily =
      resolveSquadFamilyFromText(areaId) ||
      resolveSquadFamilyFromText(sprintIdentifier) ||
      resolveDatasetDominantSquadFamily(validRows) ||
      ''

    const officialRows = validRows.filter((r) => {
      if (
        r.isForeignSquadTask === true ||
        r.isOfficialSprintTask === false ||
        r.incongruenceType === 'INFILTRACION_SQUAD_EXTERNO' ||
        r.incongruenceType === 'TAREA_ARCHIVADA'
      ) {
        return false
      }
      if (activeSquadFamily) {
        const foreignCheck = detectForeignSquadInfiltration(r, {
          activeSquadFamily,
          squadId: areaId,
          targetSprintName: sprintIdentifier,
        })
        if (foreignCheck.isForeignSquadTask) return false
      }
      return true
    })
    const effectiveRows = officialRows

    const datasetApproverNorms = new Set()
    const soloAssignedNorms = new Set()

    for (const row of effectiveRows) {
      const rawApproverCell =
        row['Aprobador MR (users)'] ??
        row['Aprobador MR'] ??
        row['Aprobador'] ??
        row.approver ??
        ''
      for (const approver of splitAssignees(rawApproverCell)) {
        const normAp = normalizePersonName(formatCleanPersonDisplayName(approver))
        if (normAp && normAp !== 'sin asignar' && normAp !== 'sin responsable') {
          datasetApproverNorms.add(normAp)
        }
      }

      const isContainerEpic =
        Boolean(row.hasSubtasksInCsv) &&
        (row.isEpic === true || row.agileTaskType === 'Épica / Hito')
      if (isContainerEpic) continue

      const rawAssigneeSource =
        row.assigneeInherited === true
          ? ''
          : row['Assignee'] ??
          row['Assignees'] ??
          row['Personas asignadas'] ??
          row['assignee'] ??
          row.assignees ??
          row.developer ??
          row.developers ??
          row.assignedTo ??
          (Array.isArray(row.allAssignees) && row.allAssignees.length > 0 ? row.allAssignees : null) ??
          row.primaryAssignee ??
          row['Persona asignada'] ??
          row['Asignado a'] ??
          row['Asignado'] ??
          row['Asignados'] ??
          row['Responsable'] ??
          ''
      const named = splitAssignees(rawAssigneeSource).filter(
        (p) => p && p !== 'Sin asignar' && p !== 'Sin responsable'
      )
      if (named.length === 1) {
        const normSolo = normalizePersonName(formatCleanPersonDisplayName(named[0]))
        if (normSolo) soloAssignedNorms.add(normSolo)
      }
    }

    for (const row of effectiveRows) {
      const isContainerEpic =
        Boolean(row.hasSubtasksInCsv) &&
        (row.isEpic === true || row.agileTaskType === 'Épica / Hito')
      const hasOwnMinutes =
        Number(row.effectiveTimeLoggedMinutes ?? row.timeLoggedMinutes ?? 0) > 0
      if (isContainerEpic && !hasOwnMinutes) continue

      // Extraer única y exclusivamente desde la columna Assignee real de la fila (ignorando herencias artificiales)
      const rawAssigneeSource =
        row.assigneeInherited === true
          ? ''
          : row['Assignee'] ??
          row['Assignees'] ??
          row['Personas asignadas'] ??
          row['assignee'] ??
          row.assignees ??
          row.developer ??
          row.developers ??
          row.assignedTo ??
          (Array.isArray(row.allAssignees) && row.allAssignees.length > 0 ? row.allAssignees : null) ??
          row.primaryAssignee ??
          row['Persona asignada'] ??
          row['Asignado a'] ??
          row['Asignado'] ??
          row['Asignados'] ??
          row['Responsable'] ??
          ''

      const rowAssignees = splitAssignees(rawAssigneeSource).filter(
        (p) => p && p !== 'Sin asignar' && p !== 'Sin responsable'
      )
      if (rowAssignees.length === 0) continue

      const rawApproverCell =
        row['Aprobador MR (users)'] ??
        row['Aprobador MR'] ??
        row['Aprobador'] ??
        row.approver ??
        ''
      const rowApprovers = splitAssignees(rawApproverCell)
        .map((a) => normalizePersonName(formatCleanPersonDisplayName(a)))
        .filter((a) => a && a !== 'sin asignar' && a !== 'sin responsable')

      const hasNonApproverExecutorOnRow =
        rowAssignees.length > 1 &&
        rowAssignees.some((candidate) => {
          const normCand = normalizePersonName(formatCleanPersonDisplayName(candidate))
          return (
            normCand &&
            !rowApprovers.includes(normCand) &&
            !(datasetApproverNorms.has(normCand) && !soloAssignedNorms.has(normCand))
          )
        })

      for (const person of rowAssignees) {
        const normP = normalizePersonName(formatCleanPersonDisplayName(person))
        if (!normP) continue
        // En tareas co-asignadas (>1 persona), el Aprobador MR no cuenta como desarrollador ejecutor
        if (rowAssignees.length > 1 && rowApprovers.includes(normP)) continue
        if (
          rowAssignees.length > 1 &&
          rowApprovers.length === 0 &&
          hasNonApproverExecutorOnRow &&
          datasetApproverNorms.has(normP) &&
          !soloAssignedNorms.has(normP)
        ) {
          continue
        }
        registerDiscoveredPerson(person, false)
      }
    }

    // Marcar isApprover solo para quienes ya están como Assignee ejecutor en el CSV
    for (const row of effectiveRows) {
      const rawApproverCell =
        row['Aprobador MR (users)'] ??
        row['Aprobador MR'] ??
        row['Aprobador'] ??
        row.approver ??
        ''
      for (const approver of splitAssignees(rawApproverCell)) {
        const normAp = normalizePersonName(formatCleanPersonDisplayName(approver))
        if (normAp && discoveredPeopleByNorm.has(normAp)) {
          discoveredPeopleByNorm.get(normAp).appearedInApprover = true
        }
      }
    }

    const { areaId: targetAreaId, areaName: targetAreaName } = resolvePortfolioAreaTarget(areaId)
    const allSprintKeys = getAllKeysForSprint(sprintIdentifier, altSprintId)
    const minValidTimestamp = readLastUsersFlushTimestampMs() + 1
    const nowIso = new Date(Math.max(Date.now(), minValidTimestamp)).toISOString()

    const matchesCurrentSprintKey = (sp) => {
      const spNorm = normalizeSprintKey(sp)
      const spLower = String(sp || '').trim().toLowerCase()
      return allSprintKeys.some((k) => k === sp || k === spLower || (spNorm && k === spNorm))
    }

    const mapSquadFamilyToProductId = (fam) => {
      if (fam === 'backend') return '001'
      if (fam === 'blockchain') return '002'
      if (fam === 'mobile') return '003'
      if (fam === 'web') return '004'
      if (fam === 'dinacode') return '005'
      return ''
    }

    // Limpiar de este sprint (o de este squad si quedó huérfano/infiltrado) a quienes NO son ejecutores válidos en el CSV
    const staleGhostIds = []
    let hasCleanupUpdates = false
    users.value = users.value.filter((u) => {
      if (!u) return false
      const uNorm = normalizePersonName(u.name)
      if (discoveredPeopleByNorm.has(uNorm)) return true

      const currentAssigned = Array.isArray(u.assignedSprints) ? u.assignedSprints : []
      const wasAssignedToThisSprint = currentAssigned.some(matchesCurrentSprintKey)
      const belongsToTargetArea =
        targetAreaId && targetAreaId !== 'area-general' && u.areaId === targetAreaId

      if (!belongsToTargetArea && !wasAssignedToThisSprint) {
        return true
      }

      // Desvincular únicamente el sprint actual si ya no tiene tareas válidas aquí
      const remainingSprints = wasAssignedToThisSprint
        ? currentAssigned.filter((sp) => !matchesCurrentSprintKey(sp))
        : currentAssigned

      // Verificar si le quedan otros sprints válidos pertenecientes a este mismo squad o a otro squad
      const remainingSameSquadSprints = activeSquadFamily
        ? remainingSprints.filter((sp) => {
            const fam = resolveSquadFamilyFromText(sp)
            return !fam || fam === activeSquadFamily
          })
        : remainingSprints

      const remainingOtherSquadSprint = activeSquadFamily
        ? remainingSprints.find((sp) => {
            const fam = resolveSquadFamilyFromText(sp)
            return Boolean(fam && fam !== activeSquadFamily)
          })
        : null

      // Si aún tiene otros sprints válidos del mismo squad (ej. otro sprint activo de este mismo tablero), conservarlo
      if (belongsToTargetArea && remainingSameSquadSprints.length > 0 && !wasAssignedToThisSprint) {
        return true
      }

      // Si solo le quedan sprints de OTRO squad (ej. Jorge Arenas / Otoniel Marquez de App Mobile infiltrados antes en Backend/Blockchain), reubicarlos a su squad real
      if (remainingOtherSquadSprint) {
        const realFam = resolveSquadFamilyFromText(remainingOtherSquadSprint)
        const realProdId = mapSquadFamilyToProductId(realFam)
        const resolvedRealArea = realProdId ? resolvePortfolioAreaTarget(realProdId) : null
        const nextAreaId =
          resolvedRealArea && resolvedRealArea.areaId !== 'area-general'
            ? resolvedRealArea.areaId
            : u.areaId
        const nextAreaName =
          resolvedRealArea && resolvedRealArea.areaId !== 'area-general'
            ? resolvedRealArea.areaName
            : u.areaName

        const didChangeCleanup =
          remainingSprints.length !== currentAssigned.length ||
          u.areaId !== nextAreaId ||
          u.areaName !== nextAreaName

        if (!didChangeCleanup) {
          return true
        }

        u.assignedSprints = remainingSprints
        u.areaId = nextAreaId
        u.areaName = nextAreaName
        u.updatedAt = nowIso
        hasCleanupUpdates = true
        if (u.id) {
          try {
            repository
              .updateUser(u.id, {
                assignedSprints: u.assignedSprints,
                areaId: u.areaId,
                areaName: u.areaName,
                updatedAt: nowIso,
              })
              .catch(() => {})
          } catch {}
        }
        return true
      }

      if (remainingSprints.length > 0) {
        if (remainingSprints.length === currentAssigned.length) {
          return true
        }
        u.assignedSprints = remainingSprints
        u.updatedAt = nowIso
        hasCleanupUpdates = true
        if (u.id) {
          try {
            repository
              .updateUser(u.id, { assignedSprints: remainingSprints, updatedAt: nowIso })
              .catch(() => {})
          } catch {}
        }
        return true
      }

      // Si se quedó con 0 sprints válidos en este squad (y no tiene sprints en otro squad), eliminarlo para no contaminar el área
      if (u.id) staleGhostIds.push(u.id)
      return false
    })
    if (staleGhostIds.length > 0 && typeof repository.deleteMultipleUsers === 'function') {
      repository.deleteMultipleUsers(staleGhostIds).catch(() => { })
    }

    if (discoveredPeopleByNorm.size === 0) {
      if (staleGhostIds.length > 0 || hasCleanupUpdates) {
        persistLocally()
        syncUsersToAreasStore()
      }
      return []
    }

    const isUserInMemorySyncedWithArea = (userObj, checkAreaId) => {
      if (!userObj || !checkAreaId || checkAreaId === 'area-general') return true
      const activeAreas = Array.isArray(areasStore?.areas) ? areasStore.areas : []
      const matchedArea = activeAreas.find((a) => a && a.id === checkAreaId)
      if (!matchedArea) return true

      const currentDevs = Array.isArray(matchedArea.developers) ? matchedArea.developers : []
      const shouldAppearInArea =
        userObj.manuallyEdited === false &&
        Array.isArray(userObj.assignedSprints) &&
        userObj.assignedSprints.length > 0

      if (!shouldAppearInArea) {
        return !currentDevs.some((cd) => cd && cd.id === userObj.id)
      }

      return currentDevs.some(
        (cd) =>
          cd &&
          cd.id === userObj.id &&
          cd.name === userObj.name &&
          (cd.role || '') === (userObj.role || '') &&
          (cd.avatarUrl || cd.avatar || '') === (userObj.avatar || userObj.avatarUrl || '') &&
          Boolean(cd.isApprover) === Boolean(userObj.isApprover) &&
          Boolean(cd.isQaCertifier) === Boolean(userObj.isQaCertifier)
      )
    }

    const newUsersToCreate = []
    let hasLocalUpdates = staleGhostIds.length > 0 || hasCleanupUpdates
    let needsAreasStoreReconcile = hasLocalUpdates

    for (const [normPerson, info] of discoveredPeopleByNorm.entries()) {
      if (deletedUserNames.value.includes(normPerson)) {
        // Si el desarrollador es un ejecutor real del CSV de su Squad y no está excluido de este sprint, rehabilitarlo
        const explicitlyExcludedHere = allSprintKeys.some(
          (k) =>
            Array.isArray(sprintExclusions.value[k]) &&
            sprintExclusions.value[k].includes(normPerson)
        )
        if (explicitlyExcludedHere && !forceRegisterFromCsv) {
          continue
        }
        deletedUserNames.value = deletedUserNames.value.filter((n) => n !== normPerson)
        persistDeletedNamesLocally()
      }

      const excludedFromThisSprint = allSprintKeys.some(
        (k) => Array.isArray(sprintExclusions.value[k]) && sprintExclusions.value[k].includes(normPerson)
      )

      const existingUser = users.value.find(
        (u) => normalizePersonName(u.name) === normPerson
      )

      if (existingUser) {
        let userWasUpdated = false
        const userUpdates = {}

        if (!excludedFromThisSprint) {
          const rawCurrentSprints = Array.isArray(existingUser.assignedSprints)
            ? existingUser.assignedSprints
            : []
          // Purgar sprints residuales de otros squads distintos al squad activo donde haya aparecido por infiltración previa
          const currentSprints = activeSquadFamily
            ? rawCurrentSprints.filter((sp) => {
                const spFam = resolveSquadFamilyFromText(sp)
                return !spFam || spFam === activeSquadFamily
              })
            : rawCurrentSprints
          const hadForeignSprintsRemoved = currentSprints.length !== rawCurrentSprints.length
          const hasSprint = currentSprints.some(matchesCurrentSprintKey)
          if (!hasSprint || hadForeignSprintsRemoved) {
            const updatedSprints = hasSprint
              ? currentSprints
              : [...currentSprints, sprintIdentifier]
            existingUser.assignedSprints = updatedSprints
            userUpdates.assignedSprints = updatedSprints
            userWasUpdated = true
          }
        }

        // Solo marcar como nodo sincronizado desde CSV si NO es una identidad registrada/manual protegida
        if (
          existingUser.manuallyEdited === true &&
          !isProtectedUserIdentity(existingUser, collectRegisteredIdentitySets())
        ) {
          existingUser.manuallyEdited = false
          userUpdates.manuallyEdited = false
          userWasUpdated = true
        }
        if (
          targetAreaId &&
          targetAreaId !== 'area-general' &&
          (existingUser.areaId !== targetAreaId || existingUser.areaName !== targetAreaName)
        ) {
          existingUser.areaId = targetAreaId
          existingUser.areaName = targetAreaName
          userUpdates.areaId = targetAreaId
          userUpdates.areaName = targetAreaName
          userWasUpdated = true
        }

        if (!existingUser.manuallyEdited && info.appearedInApprover && !existingUser.isApprover) {
          existingUser.isApprover = true
          userUpdates.isApprover = true
          userWasUpdated = true
        }

        if (userWasUpdated) {
          existingUser.updatedAt = nowIso
          userUpdates.updatedAt = nowIso
          hasLocalUpdates = true
          needsAreasStoreReconcile = true
          try {
            repository.updateUser(existingUser.id, userUpdates).catch(() => { })
          } catch { }
        } else if (!isUserInMemorySyncedWithArea(existingUser, existingUser.areaId || targetAreaId)) {
          needsAreasStoreReconcile = true
        }
      } else {
        if (newUsersToCreate.some((nu) => normalizePersonName(nu.name) === normPerson)) {
          continue
        }

        const emailSlug = normPerson.replace(/[^a-z0-9]/g, '.')
        const newUserObj = createUserEntity({
          id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          name: info.displayName,
          email: `${emailSlug}@epicapp.io`,
          areaId: targetAreaId,
          areaName: targetAreaName,
          role: 'Desarrollador',
          source: 'clickup_csv',
          assignedSprints: excludedFromThisSprint ? [] : [sprintIdentifier],
          avatar: '',
          avatarUrl: '',
          avatarStyle: '',
          manuallyEdited: false,
          sortIndex: users.value.length + newUsersToCreate.length,
          isApprover: Boolean(info.appearedInApprover),
          isQaCertifier: false,
          createdAt: nowIso,
          updatedAt: nowIso
        })
        newUsersToCreate.push(newUserObj)
      }
    }

    if (newUsersToCreate.length > 0) {
      users.value = [...users.value, ...newUsersToCreate]
      hasLocalUpdates = true
      needsAreasStoreReconcile = true
      try {
        if (typeof repository.batchSeedUsers === 'function') {
          repository.batchSeedUsers(newUsersToCreate).catch(() => { })
        } else {
          for (const u of newUsersToCreate) {
            repository.createUser(u).catch(() => { })
          }
        }
      } catch { }
    }

    if (hasLocalUpdates) {
      persistLocally()
    }
    if (needsAreasStoreReconcile) {
      syncUsersToAreasStore()
    }

    return newUsersToCreate
  }

  /**
   * Actualiza en todos los usuarios el nombre de un Sprint cuando éste es renombrado.
   */
  async function renameSprintAcrossUsers(oldSprintName, newSprintName, sprintId = '') {
    const cleanOld = String(oldSprintName || '').trim()
    const cleanNew = String(newSprintName || '').trim()
    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return

    const oldKeys = getAllKeysForSprint(cleanOld, sprintId)
    const nowIso = new Date(Math.max(Date.now(), readLastUsersFlushTimestampMs() + 1)).toISOString()
    let hasChanges = false
    const usersToUpdate = []

    for (const u of users.value) {
      if (!Array.isArray(u.assignedSprints) || u.assignedSprints.length === 0) continue
      let touched = false
      const mapped = u.assignedSprints.map((sp) => {
        const spNorm = normalizeSprintKey(sp)
        const spLower = String(sp).trim().toLowerCase()
        if (oldKeys.some((k) => k === sp || k === spLower || (spNorm && k === spNorm))) {
          touched = true
          return cleanNew
        }
        return sp
      })
      if (touched) {
        u.assignedSprints = Array.from(new Set(mapped))
        u.updatedAt = nowIso
        hasChanges = true
        usersToUpdate.push({ id: u.id, assignedSprints: u.assignedSprints, updatedAt: nowIso })
      }
    }

    if (hasChanges) {
      persistLocally()
      syncUsersToAreasStore()
      for (const item of usersToUpdate) {
        try {
          await repository.updateUser(item.id, {
            assignedSprints: item.assignedSprints,
            updatedAt: item.updatedAt
          })
        } catch { }
      }
    }
  }

  /**
   * Desvincula un sprint eliminado de TODOS los usuarios registrados en el sistema.
   * Limpia Cloud Firestore, LocalStorage y exclusiones locales conservando intacto cada perfil.
   * @param {string} sprintIdentifier
   * @param {string|Array<string>} [altIdentifier='']
   */
  async function unassignSprintFromAllUsers(sprintIdentifier, altIdentifier = '') {
    if (!sprintIdentifier && !altIdentifier) return
    const allKeys = getAllKeysForSprint(sprintIdentifier, altIdentifier)
    const nowIso = new Date(Math.max(Date.now(), readLastUsersFlushTimestampMs() + 1)).toISOString()

    let hasChanges = false
    const usersToUpdate = []

    for (const u of users.value) {
      if (Array.isArray(u.assignedSprints) && u.assignedSprints.length > 0) {
        const cleaned = u.assignedSprints.filter((sp) => {
          const spNorm = normalizeSprintKey(sp)
          const spLower = String(sp).trim().toLowerCase()
          return !allKeys.some((k) => k === sp || k === spLower || (spNorm && k === spNorm))
        })
        if (cleaned.length !== u.assignedSprints.length) {
          u.assignedSprints = cleaned
          u.updatedAt = nowIso
          hasChanges = true
          usersToUpdate.push({ id: u.id, assignedSprints: cleaned, updatedAt: nowIso })
        }
      }
    }

    let updatedEx = { ...sprintExclusions.value }
    for (const k of allKeys) {
      if (updatedEx[k]) {
        delete updatedEx[k]
        hasChanges = true
      }
    }
    sprintExclusions.value = updatedEx
    persistSprintExclusionsLocally()

    if (hasChanges) {
      persistLocally()
      syncUsersToAreasStore()
      for (const item of usersToUpdate) {
        try {
          await repository.updateUser(item.id, {
            assignedSprints: item.assignedSprints,
            updatedAt: item.updatedAt
          })
        } catch (e) {
          console.warn('Error desvinculando sprint en Firestore para usuario', item.id, e)
        }
      }
    }
  }

  /**
   * Sincroniza retrospectivamente todos los sprints registrados que posean un dataset CSV
   * hacia la lista general de usuarios y áreas respetando ediciones y eliminaciones manuales.
   */
  async function syncAllSprintsWithDatasets() {
    if (isFlushingUsers) return
    try {
      const sprintsStore = useSprintsStore()
      const allSprints = Array.isArray(sprintsStore.sprints) ? sprintsStore.sprints : []
      if (allSprints.length === 0 || isFlushingUsers) return

      const schemaStore = useSchemaCatalogStore()

      if (Array.isArray(schemaStore.prunedRows) && schemaStore.prunedRows.length > 0 && schemaStore.activeSprintId) {
        const activeSprint = allSprints.find((s) => s.id === schemaStore.activeSprintId)
        if (activeSprint && !isFlushingUsers) {
          const activeSprintName = activeSprint.name || schemaStore.detectedSprintName || activeSprint.id
          await syncDevelopersFromCsv(schemaStore.prunedRows, activeSprintName, activeSprint.productId || '', {
            sprintId: activeSprint.id,
            forceRegisterFromCsv: false
          })
        }
      }

      for (const s of allSprints) {
        if (isFlushingUsers) return
        if (!s || !s.id) continue
        let datasetObj = schemaStore.getSprintDatasetById(s.id, {
          squadId: s.productId,
          productId: s.productId,
        })
        if (
          (!datasetObj || !Array.isArray(datasetObj.prunedRows) || datasetObj.prunedRows.length === 0) &&
          s.compressedDatasetBase64
        ) {
          try {
            datasetObj = await schemaStore.hydrateSprintFromFirestorePayload(
              s.id,
              s.compressedDatasetBase64,
              { sprintName: s.name, squadId: s.productId, productId: s.productId }
            )
          } catch (err) {
            console.warn(`Error al hidratar sprint ${s.id} para sincronizar usuarios:`, err)
          }
        }
        if (isFlushingUsers) return
        const rows = datasetObj?.prunedRows
        if (Array.isArray(rows) && rows.length > 0) {
          const canonicalSprintName = s.name || s.detectedSprintName || s.id
          await syncDevelopersFromCsv(rows, canonicalSprintName, s.productId || '', {
            sprintId: s.id,
            forceRegisterFromCsv: true
          })
        }
      }
    } catch (e) {
      console.warn('Error en syncAllSprintsWithDatasets:', e)
    }
  }

  /**
   * Reordena los usuarios de un área mediante Drag & Drop (estrictamente intra-área)
   */
  async function reorderUsersWithinArea(areaId, orderedUserIds) {
    if (!Array.isArray(orderedUserIds) || orderedUserIds.length === 0) return

    const otherUsers = users.value.filter((u) => u.areaId !== areaId)
    const areaUsersMap = new Map(users.value.filter((u) => u.areaId === areaId).map((u) => [u.id, u]))

    const reorderedAreaUsers = orderedUserIds
      .map((id, index) => {
        const u = areaUsersMap.get(id)
        return u ? { ...u, sortIndex: index } : null
      })
      .filter(Boolean)

    users.value = [...otherUsers, ...reorderedAreaUsers]
    persistLocally()
    syncUsersToAreasStore()

    try {
      await repository.updateUsersSortOrder(reorderedAreaUsers)
    } catch (err) {
      console.warn('Error guardando reordenamiento en Firestore:', err)
    }
  }

  /**
   * Reordena el posicionamiento relativo de las secciones de áreas (incluyendo la sección General).
   */
  async function reorderGroupedAreas(sourceId, target) {
    if (!sourceId) return
    const currentList = groupedUsersByArea.value.map((g) => g.area.id)
    const fromIndex = currentList.indexOf(sourceId)
    if (fromIndex === -1) return

    let toIndex = typeof target === 'number' ? target : currentList.indexOf(target)
    if (toIndex === -1) return
    if (fromIndex < toIndex && typeof target === 'number') {
      toIndex -= 1
    }
    if (toIndex < 0) toIndex = 0
    if (toIndex >= currentList.length) toIndex = currentList.length - 1

    currentList.splice(fromIndex, 1)
    currentList.splice(toIndex, 0, sourceId)

    customSquadOrder.value = [...currentList]
    persistSquadOrderLocally()

    const standardAreas = currentList
      .map((id) => areasStore.areas.find((a) => a.id === id))
      .filter(Boolean)
    if (standardAreas.length > 0) {
      areasStore.reorderAreas(standardAreas).catch(() => { })
    }
  }

  // ==========================================================================
  // ACCIONES CRUD PARA ROLES / ESPECIALIDADES
  // ==========================================================================
  async function createRole(name, areaId = '') {
    const cleanName = String(name || '').trim()
    if (!cleanName) throw new Error('El nombre de la especialidad es obligatorio.')

    const exists = roles.value.some(
      (r) => r.name.toLowerCase() === cleanName.toLowerCase() && (!areaId || r.areaId === areaId)
    )
    if (exists) throw new Error(`La especialidad «${cleanName}» ya está registrada.`)

    const newRole = {
      id: `role-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      areaId: areaId || ''
    }

    roles.value = [...roles.value, newRole]
    persistRolesLocally()

    try {
      await repository.createRole(newRole)
    } catch (err) {
      console.warn('Error guardando rol en Firestore:', err)
    }

    return newRole
  }

  async function updateRole(roleId, newName, areaId) {
    const cleanName = String(newName || '').trim()
    if (!cleanName) throw new Error('El nombre de la especialidad es obligatorio.')

    const current = roles.value.find((r) => r.id === roleId)
    if (!current) return null

    const updated = {
      ...current,
      name: cleanName,
      areaId: areaId !== undefined ? areaId : current.areaId
    }

    roles.value = roles.value.map((r) => (r.id === roleId ? updated : r))
    persistRolesLocally()

    try {
      await repository.updateRole(roleId, updated)
    } catch (err) {
      console.warn('Error actualizando rol en Firestore:', err)
    }

    return updated
  }

  async function deleteRole(roleId) {
    roles.value = Array.isArray(roles.value) ? roles.value.filter((r) => r.id !== roleId) : []
    persistRolesLocally()

    try {
      await repository.deleteRole(roleId)
    } catch (err) {
      console.warn('Error eliminando rol en Firestore:', err)
    }
  }

  // ==========================================================================
  // GENERACIÓN BAJO DEMANDA Y PURGA TOTAL DE DESARROLLADORES (`Refrescar Caché DEV`)
  // ==========================================================================

  async function generateDemoUsersForAreas() {
    // PROHIBIDO en v3 sembrar o generar usuarios/desarrolladores de prueba o semilla
    return []
  }

  /**
   * Purga selectiva en `Purgar Data`:
   *   - Elimina ÚNICAMENTE los nodos efímeros de desarrolladores auto-extraídos de ClickUp CSV
   *     sin cuenta vinculada ni edición manual.
   *   - CONSERVA INTACTOS todos los usuarios registrados/aprobados/pendientes o editados manualmente
   *     (limpiando solo sus `assignedSprints: []`) y el 100% de `roles` (`user_roles`) y
   *     `epic_users_registry` tanto en memoria y `localStorage` como en Cloud Firestore.
   *
   * @param {Object} [options={}]
   * @param {boolean} [options.skipResubscribe=false]
   * @returns {Promise<number>}
   */
  async function flushAllUsers(options = {}) {
    isFlushingUsers = true
    hasRunInitialSync = true
    try {
      // 1. Pausar únicamente el listener de `users` durante el saneamiento (roles intactos)
      if (unsubscribeUsers) {
        try {
          unsubscribeUsers()
        } catch { }
        unsubscribeUsers = null
      }

      const identitySets = collectRegisteredIdentitySets()
      const flushTimestamp = Math.max(Date.now() + 10, readLastUsersFlushTimestampMs() + 10)
      const nowIso = new Date(flushTimestamp + 1).toISOString()

      const candidateById = new Map()
      for (const u of Array.isArray(users.value) ? users.value : []) {
        const cid = String(u?.id || '').trim()
        if (cid) candidateById.set(cid, u)
      }

      const collectStoredCandidates = (storage) => {
        if (!storage) return
        try {
          const rawStored = storage.getItem(LOCAL_STORAGE_USERS_KEY)
          if (!rawStored) return
          const parsedStored = JSON.parse(rawStored)
          if (Array.isArray(parsedStored)) {
            for (const u of parsedStored) {
              const cid = String(u?.id || '').trim()
              if (cid && !candidateById.has(cid)) {
                candidateById.set(cid, u)
              }
            }
          }
        } catch { }
      }

      if (typeof localStorage !== 'undefined') collectStoredCandidates(localStorage)
      if (typeof sessionStorage !== 'undefined') collectStoredCandidates(sessionStorage)

      const preservedUsers = []
      const ephemeralIdsToDelete = []

      for (const [cid, u] of candidateById.entries()) {
        if (isProtectedUserIdentity(u, identitySets)) {
          preservedUsers.push(
            createUserEntity({
              ...u,
              assignedSprints: [],
              updatedAt: nowIso
            })
          )
        } else {
          ephemeralIdsToDelete.push(cid)
        }
      }

      // 2. Conservar usuarios protegidos y el 100% de roles en memoria
      users.value = preservedUsers
      deletedUserNames.value = []
      sprintExclusions.value = {}
      customSquadOrder.value = ['area-general']
      selectedAreaFilter.value = 'all'
      searchQuery.value = ''

      // 3. Limpiar en localStorage/sessionStorage SOLO residuos de exclusiones/sprints, preservando usuarios protegidos y roles
      const syncCleanedStorageUserKeys = (storage, writePreservedUsers = false) => {
        if (!storage) return
        try {
          storage.setItem(LOCAL_STORAGE_USERS_FLUSHED_AT_KEY, String(flushTimestamp))
          if (writePreservedUsers && preservedUsers.length > 0) {
            storage.setItem(LOCAL_STORAGE_USERS_KEY, JSON.stringify(preservedUsers))
          } else {
            storage.removeItem(LOCAL_STORAGE_USERS_KEY)
          }
          storage.removeItem(LOCAL_STORAGE_DELETED_USERS_KEY)
          storage.removeItem(LOCAL_STORAGE_SPRINT_EXCLUSIONS_KEY)
          storage.removeItem(LOCAL_STORAGE_SQUAD_ORDER_KEY)

          const extraKeys = []
          for (let i = 0; i < storage.length; i += 1) {
            const k = storage.key(i)
            if (k && /user_avatar|avatar_cache/i.test(k)) {
              extraKeys.push(k)
            }
          }
          extraKeys.forEach((k) => storage.removeItem(k))
        } catch { }
      }

      if (typeof localStorage !== 'undefined') syncCleanedStorageUserKeys(localStorage, true)
      if (typeof sessionStorage !== 'undefined') syncCleanedStorageUserKeys(sessionStorage, false)
      persistRolesLocally()

      // 4. Dejar todas las Áreas / Células en `0 miembros` operativos de CSV (memoria y localStorage)
      if (Array.isArray(areasStore?.areas) && areasStore.areas.length > 0) {
        const cleanedAreas = areasStore.areas.map((a) => ({
          ...a,
          developers: [],
          techLead: 'Sin asignar',
          techLeadRole: ''
        }))
        areasStore.areas = cleanedAreas
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(LOCAL_STORAGE_AREAS_KEY, JSON.stringify(cleanedAreas))
          }
        } catch { }
      }

      // 5. En Firestore: borrar SOLO desarrolladores efímeros de ClickUp CSV (JAMÁS `user_roles` ni `epic_users_registry`)
      let purgedRemoteCount = 0
      try {
        if (typeof repository.purgeEphemeralUsersCollection === 'function') {
          purgedRemoteCount = await repository.purgeEphemeralUsersCollection(identitySets)
        } else if (typeof repository.purgeAllUsersCollection === 'function') {
          purgedRemoteCount = await repository.purgeAllUsersCollection(identitySets)
        }

        if (ephemeralIdsToDelete.length > 0 && typeof repository.deleteMultipleUsers === 'function') {
          await repository.deleteMultipleUsers(ephemeralIdsToDelete)
        }

        for (const pUser of preservedUsers) {
          if (pUser?.id && typeof repository.updateUser === 'function') {
            await Promise.resolve(
              repository.updateUser(pUser.id, { assignedSprints: [], updatedAt: nowIso })
            ).catch(() => { })
          }
        }

        if (typeof repository.clearAllAreasDevelopers === 'function') {
          await repository.clearAllAreasDevelopers()
        }
      } catch (e) {
        console.warn('Error purgando desarrolladores efímeros en Firestore:', e)
      }

      if (!options?.skipResubscribe) {
        initRealtimeSubscription()
      }

      return Math.max(ephemeralIdsToDelete.length, purgedRemoteCount)
    } finally {
      isFlushingUsers = false
    }
  }

  /**
   * Rehidrata usuarios y roles directamente desde Cloud Firestore tras limpiar caché local
   * sin vaciar destructivamente la identidad/roles en memoria ni eliminar nada en la BD.
   */
  function rehydrateFromFirestore() {
    if (unsubscribeUsers) {
      try {
        unsubscribeUsers()
      } catch { }
      unsubscribeUsers = null
    }
    if (unsubscribeRoles) {
      try {
        unsubscribeRoles()
      } catch { }
      unsubscribeRoles = null
    }
    deletedUserNames.value = []
    sprintExclusions.value = {}
    initRealtimeSubscription()
  }

  const flushDemoUsers = flushAllUsers

  return {
    users,
    roles,
    loading,
    error,
    selectedAreaFilter,
    searchQuery,
    totalUsersCount,
    approversCount,
    qaCertifiersCount,
    activeAreasCount,
    availableAreas,
    groupedUsersByArea,
    setRepository,
    resolvePortfolioAreaTarget,
    doesUserBelongToArea,
    initRealtimeSubscription,
    syncUsersToAreasStore,
    createUser,
    updateUser,
    deleteUser,
    deleteMultipleUsers,
    reorderUsersWithinArea,
    createRole,
    updateRole,
    deleteRole,
    generateDemoUsersForAreas,
    flushDemoUsers,
    flushAllUsers: flushDemoUsers,
    deletedUserNames,
    sprintExclusions,
    assignUserToSprint,
    unassignUserFromSprint,
    unassignSprintFromAllUsers,
    renameSprintAcrossUsers,
    toggleUserSprint,
    getUsersForSprint,
    isUserDeletedOrExcluded,
    restoreDeletedDeveloper,
    excludeDeveloperFromSprint,
    includeDeveloperInSprint,
    isDeveloperExcludedFromSprint,
    syncDevelopersFromCsv,
    syncAllSprintsWithDatasets,
    getExcludedDevelopersForSprint,
    getAllKeysForSprint,
    reorderGroupedAreas,
    devFlushLocalUsers,
    rehydrateFromFirestore
  }
})

