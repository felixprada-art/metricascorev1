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
  normalizePersonName,
  normalizeSprintKey,
  isUserAssignedToSprint,
  assignSprintToUser,
  removeSprintFromUser,
  splitAssignees
} from '../../domain/entities/User.js'
import { normalizeProjectSemanticKey } from '../../domain/entities/Portfolio.js'
import { FirestorePortfolioRepository } from '../../infrastructure/firebase/FirestorePortfolioRepository.js'
import { useAreasStore } from './areasStore.js'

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

/**
 * Valida que un registro de usuario no sea demo, semilla, mock, admin ni residual previo
 * al último `Refrescar Caché DEV`.
 */
function isLegitimateRegisteredUser(u, flushedAtMs = 0) {
  if (!u || !u.id || !String(u.name || '').trim()) return false
  if (isDisallowedAdminUser(u)) return false
  const strId = String(u.id)
  if (
    u.isDefaultDemo ||
    u.isSeed ||
    u.isMock ||
    strId.startsWith('seed-') ||
    strId.startsWith('mock-')
  ) {
    return false
  }

  if (flushedAtMs > 0) {
    if (u.isDemo || strId.startsWith('demo-')) {
      const demoCreatedMs = u.createdAt ? Date.parse(u.createdAt) : NaN
      if (!Number.isFinite(demoCreatedMs) || demoCreatedMs <= flushedAtMs) {
        return false
      }
    }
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
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

function writeLocalRoles(rolesList = []) {
  try {
    localStorage.setItem(LOCAL_STORAGE_ROLES_KEY, JSON.stringify(rolesList))
  } catch (e) {
    console.warn('Error guardando roles en localStorage:', e)
  }
}

export const useUsersStore = defineStore('users', () => {
  const repository = new FirestorePortfolioRepository()
  const areasStore = useAreasStore()

  // 1. Inicialización inmediata limpia (sin mocks ni auto-seeding de usuarios de prueba)
  const initialUsers = readLocalUsers()
  writeLocalUsers(initialUsers)

  const initialRoles = readLocalRoles() || [...DEFAULT_ROLES]
  writeLocalRoles(initialRoles)

  const users = ref(Array.isArray(initialUsers) ? initialUsers : [])
  const roles = ref(Array.isArray(initialRoles) ? initialRoles : [...DEFAULT_ROLES])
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
    const updatedAreas = areasStore.areas.map((area) => {
      const areaUsers = users.value
        .filter((u) => doesUserBelongToArea(u, area))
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
            cd.role !== nd.role ||
            (cd.avatarUrl || '') !== (nd.avatarUrl || '')
          )
        })

      if (isDiff) {
        hasChanges = true
        return {
          ...area,
          developers: newDevs
        }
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
    }
  }

  // ==========================================================================
  // SINCRONIZACIÓN EN TIEMPO REAL CON FIRESTORE
  // ==========================================================================
  let unsubscribeUsers = null
  let unsubscribeRoles = null
  let isFlushingUsers = false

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
              const preferLocalManual =
                Boolean(localMatch) &&
                ((localMatch.manuallyEdited && !item.manuallyEdited) || localUpdatedMs > remoteUpdatedMs)

              const mergedRaw = preferLocalManual
                ? {
                  ...item,
                  ...localMatch,
                  assignedSprints: Array.from(
                    new Set([
                      ...(Array.isArray(localMatch.assignedSprints) ? localMatch.assignedSprints : []),
                      ...(Array.isArray(item.assignedSprints) && !localMatch.manuallyEdited
                        ? item.assignedSprints
                        : [])
                    ])
                  )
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
            repository.batchSeedRoles(DEFAULT_ROLES).catch((e) => {
              console.warn('Error al sembrar roles base:', e)
            })
            roles.value = [...DEFAULT_ROLES]
            persistRolesLocally()
            return
          }

          const seenIds = new Set()
          const cleanRoles = []
          for (const r of remoteRoles) {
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

    // Cruzar con los sprints guardados en localStorage
    try {
      const raw = localStorage.getItem('epic_sprints_v1')
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          for (const s of parsed) {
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
   * Sincronización Bidireccional Completa `CSV ↔ Panel Usuarios`:
   *   1. Extrae al 100% de las personas distintas presentes en `Assignee` de CUALQUIER fila
   *      del CSV (incluyendo dueños de Épicas contenedoras como Rafael Rivero en `#17tnjrafydf`,
   *      subtareas y co-asignados múltiples) y en `Aprobador MR`, excluyendo únicamente
   *      celdas vacías o `"Sin asignar"`.
   *   2. Vincula bidireccionalmente cada usuario con su Área / Portafolio (Squad) y el Sprint
   *      cargado (deduplicando nombres sin importar tildes o mayúsculas/minúsculas).
   *   3. Conserva 100% intacta cualquier edición manual previa realizada en el Panel Usuarios,
   *      y crea usuarios nuevos siempre con `avatar: ''` (solo iniciales).
   *
   * @param {Array<Object>} rows - Filas de tareas del CSV
   * @param {string} sprintIdentifier - Nombre o identificador del sprint cargado
   * @param {string} [areaId=''] - ID del área o portafolio (`squad-*` / `area-*`)
   * @param {Object} [options={}] - `{ sprintId, forceRegisterFromCsv }`
   */
  async function syncDevelopersFromCsv(rows, sprintIdentifier, areaId = '', options = {}) {
    if (isFlushingUsers) return []
    if (!Array.isArray(rows) || rows.length === 0 || !sprintIdentifier) return []

    const forceRegisterFromCsv = Boolean(options?.forceRegisterFromCsv)
    const altSprintId = String(options?.sprintId || '').trim()

    // 1. Extraer al 100% de las personas distintas presentes en Assignee y Aprobador MR de CUALQUIER fila
    const discoveredPeopleByNorm = new Map()

    const registerDiscoveredPerson = (rawCandidate, isApproverSource = false) => {
      const cleanDisplay = formatCleanPersonDisplayName(rawCandidate)
      if (!cleanDisplay) return
      const norm = normalizePersonName(cleanDisplay)
      if (
        !norm ||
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

    for (const row of rows) {
      if (!row || typeof row !== 'object') continue

      // a) Assignee de cualquier fila (incluyendo Épicas contenedoras, subtareas y co-asignados)
      const rawAssigneeCell =
        row['Assignee'] ??
        row['Assignees'] ??
        row['Personas asignadas'] ??
        row['assignee'] ??
        row['Persona asignada'] ??
        row['Asignado a'] ??
        row['Asignado'] ??
        row['Asignados'] ??
        row['Responsable'] ??
        ''
      for (const person of splitAssignees(rawAssigneeCell)) {
        if (person && person !== 'Sin asignar') {
          registerDiscoveredPerson(person, false)
        }
      }
      if (Array.isArray(row.allAssignees)) {
        for (const person of row.allAssignees) {
          if (person && person !== 'Sin asignar' && person !== 'Sin responsable') {
            registerDiscoveredPerson(person, false)
          }
        }
      }

      // b) Aprobador MR de cualquier fila
      const rawApproverCell =
        row['Aprobador MR (users)'] ??
        row['Aprobador MR'] ??
        row['Aprobador'] ??
        row.approver ??
        ''
      for (const approver of splitAssignees(rawApproverCell)) {
        if (approver && approver !== 'Sin asignar') {
          registerDiscoveredPerson(approver, true)
        }
      }
    }

    if (discoveredPeopleByNorm.size === 0) return []

    // 2. Resolver Área / Portafolio destino (ej. `squad-app-mobile` <-> `area-mobile-app`)
    const { areaId: targetAreaId, areaName: targetAreaName } = resolvePortfolioAreaTarget(areaId)
    const allSprintKeys = getAllKeysForSprint(sprintIdentifier, altSprintId)
    const minValidTimestamp = readLastUsersFlushTimestampMs() + 1
    const nowIso = new Date(Math.max(Date.now(), minValidTimestamp)).toISOString()

    const newUsersToCreate = []
    let hasLocalUpdates = false

    for (const [normPerson, info] of discoveredPeopleByNorm.entries()) {
      // En sincronizaciones pasivas de fondo (ej. F5), respetar eliminaciones manuales hechas en Panel Usuarios;
      // al crear o actualizar explícitamente un Sprint con CSV, registrar al 100% de los integrantes del CSV.
      if (deletedUserNames.value.includes(normPerson)) {
        if (!forceRegisterFromCsv) {
          continue
        }
        deletedUserNames.value = deletedUserNames.value.filter((n) => n !== normPerson)
        persistDeletedNamesLocally()
      }

      const excludedFromThisSprint = allSprintKeys.some(
        (k) => Array.isArray(sprintExclusions.value[k]) && sprintExclusions.value[k].includes(normPerson)
      )

      // Deduplicación insensible a tildes y mayúsculas/minúsculas contra el catálogo existente
      const existingUser = users.value.find(
        (u) => normalizePersonName(u.name) === normPerson
      )

      if (existingUser) {
        let userWasUpdated = false
        const userUpdates = {}

        // Conservar intactas todas las ediciones manuales (nombre, rol, avatar, permisos, área editada)
        // y únicamente vincular el Sprint si no fue desvinculado manualmente de este sprint
        if (!excludedFromThisSprint) {
          const currentSprints = Array.isArray(existingUser.assignedSprints)
            ? existingUser.assignedSprints
            : []
          const hasSprint = currentSprints.some((sp) => {
            const spNorm = normalizeSprintKey(sp)
            const spLower = String(sp).trim().toLowerCase()
            return allSprintKeys.some((k) => k === sp || k === spLower || (spNorm && k === spNorm))
          })
          if (!hasSprint) {
            const updatedSprints = [...currentSprints, sprintIdentifier]
            existingUser.assignedSprints = updatedSprints
            userUpdates.assignedSprints = updatedSprints
            userWasUpdated = true
          }
        }

        // Si el usuario estaba sin célula ('area-general') y NO fue movido/editado manualmente, vincular al Squad
        if (
          !existingUser.manuallyEdited &&
          (!existingUser.areaId || existingUser.areaId === 'area-general') &&
          targetAreaId &&
          targetAreaId !== 'area-general'
        ) {
          existingUser.areaId = targetAreaId
          existingUser.areaName = targetAreaName
          userUpdates.areaId = targetAreaId
          userUpdates.areaName = targetAreaName
          userWasUpdated = true
        }

        // Si apareció como Aprobador MR en el CSV y nunca fue editado manualmente, marcar isApprover
        if (!existingUser.manuallyEdited && info.appearedInApprover && !existingUser.isApprover) {
          existingUser.isApprover = true
          userUpdates.isApprover = true
          userWasUpdated = true
        }

        if (userWasUpdated) {
          existingUser.updatedAt = nowIso
          userUpdates.updatedAt = nowIso
          hasLocalUpdates = true
          try {
            repository.updateUser(existingUser.id, userUpdates).catch(() => { })
          } catch { }
        }
      } else {
        // Evitar duplicados en el mismo lote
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
   * hacia la lista general de usuarios respetando ediciones y eliminaciones manuales.
   */
  async function syncAllSprintsWithDatasets() {
    if (isFlushingUsers) return
    try {
      const { useSprintsStore } = await import('./sprintsStore.js')
      const schemaMod = await import('../../state/useSchemaCatalogStore.js')
      const resolveSchemaStore = schemaMod.useSchemaCatalogStore || schemaMod.default
      if (typeof resolveSchemaStore !== 'function') return

      const sprintsStore = useSprintsStore()
      const allSprints = Array.isArray(sprintsStore.sprints) ? sprintsStore.sprints : []
      if (allSprints.length === 0 || isFlushingUsers) return

      const schemaStore = resolveSchemaStore()

      // 1. Sincronizar directamente las filas activas del schemaStore si corresponden a un sprint válido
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

      // 2. Sincronizar desde los sprints legítimos almacenados en sprintsStore
      for (const s of allSprints) {
        if (isFlushingUsers) return
        if (!s || !s.id) continue
        let datasetObj = schemaStore.getSprintDatasetById(s.id)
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
            forceRegisterFromCsv: false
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

  async function generateDemoUsersForAreas(countPerArea = 5) {
    if (!areasStore.areas || areasStore.areas.length === 0) return []

    const firstNames = [
      'Carlos', 'Valentina', 'Mateo', 'Camila', 'Alejandro',
      'Lucía', 'Gabriel', 'Daniela', 'Andrés', 'Mariana',
      'Rodrigo', 'Elena', 'Nicolás', 'Sofía', 'Sebastián',
      'Paula', 'Joaquín', 'Martina', 'Diego', 'Isabella'
    ]
    const lastNames = [
      'Mendoza', 'Silva', 'Ramos', 'Gómez', 'Navarro',
      'Benítez', 'Vargas', 'Herrera', 'Castro', 'Morales',
      'Paz', 'Ortega', 'Ríos', 'Rossi', 'Quiroga'
    ]

    const roleMap = {
      backend: ['Lead Core Architect', 'Sr Distributed Systems', 'Backend Go Specialist', 'API Security Dev', 'Data Engine Specialist'],
      blockchain: ['Smart Contracts Auditor', 'Solidity Security Dev', 'Web3 Protocol Engineer', 'Cryptography Specialist', 'DeFi Consensus Dev'],
      mobile: ['Lead Mobile Architect', 'Sr iOS Swift Dev', 'Sr Android Kotlin Dev', 'Mobile Offline-First Dev', 'UI/UX Mobile Specialist'],
      web: ['Staff Frontend Architect', 'Senior Vue/Vite Engineer', 'Web Performance Specialist', 'Design Systems Engineer', 'TypeScript Lead'],
      qa: ['QA Automation Lead', 'Lead SDET Architect', 'Performance & Load QA', 'Security Testing Specialist', 'E2E Cypress Engineer'],
      devops: ['Principal SRE Cloud Lead', 'DevOps Kubernetes Ops', 'CI/CD Automation Engineer', 'Cloud Security Specialist', 'Observability Engineer']
    }

    const createdDemoList = []
    let nameIdx = 0
    const nowIso = new Date(Math.max(Date.now(), readLastUsersFlushTimestampMs() + 1)).toISOString()

    for (const area of areasStore.areas) {
      if (!area?.id) continue
      const cat = area.category || 'backend'
      const areaRoles = roleMap[cat] || ['Ingeniero de Software Senior', 'Desarrollador FullStack', 'Especialista Técnico', 'Ingeniero de Plataforma', 'Líder Técnico']

      for (let i = 0; i < countPerArea; i++) {
        const firstName = firstNames[(nameIdx + i) % firstNames.length]
        const lastName = lastNames[(nameIdx + i * 2) % lastNames.length]
        const fullName = `${firstName} ${lastName}`
        const role = areaRoles[i % areaRoles.length]
        const emailSlug = `${firstName[0].toLowerCase()}${lastName.toLowerCase().replace(/[^a-z0-9]/g, '')}`
        const email = `${emailSlug}@epicwallet.internal`
        const id = `demo-user-${area.id}-${Date.now().toString(36)}-${i}`

        const userObj = createUserEntity({
          id,
          name: fullName,
          email,
          areaId: area.id,
          areaName: area.name,
          role,
          isApprover: i === 0,
          isQaCertifier: i === 1,
          avatar: '',
          avatarUrl: '',
          sortIndex: i,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDemo: true
        })

        createdDemoList.push(userObj)
      }
      nameIdx += countPerArea
    }

    users.value = [...users.value, ...createdDemoList]
    persistLocally()
    syncUsersToAreasStore()

    try {
      await repository.batchSeedUsers(createdDemoList)
    } catch (e) {
      console.warn('Usuarios demo persistidos localmente (Firestore fallback):', e)
    }

    return createdDemoList
  }

  /**
   * Purga al 100% todos los desarrolladores/usuarios registrados en `usersStore`
   * sin importar si están pendientes o asignados a un Área/Célula (`Backend Core`,
   * `Blockchain`, `App Web`, `App Mobile`, `Dinacode`, `QA`, etc.), cancelando
   * suscripciones activas (`onSnapshot`), vaciando `users.value = []`, eliminando
   * todos los documentos de `users` en Cloud Firestore y sellando `epic_v1_users_flushed_at`
   * para bloquear cualquier reinyección o avatares viejos al recargar con `F5`.
   *
   * @param {Object} [options={}]
   * @param {boolean} [options.skipResubscribe=false]
   * @returns {Promise<number>}
   */
  async function flushAllUsers(options = {}) {
    isFlushingUsers = true
    try {
      // 1. Cancelar suscripciones en tiempo real activas (`onSnapshot`)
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

      // 2. Recolectar el 100% de IDs conocidos en memoria y almacenamientos locales
      const knownIds = new Set(
        (Array.isArray(users.value) ? users.value : [])
          .map((u) => String(u?.id || '').trim())
          .filter(Boolean)
      )

      const collectStoredIds = (storage) => {
        if (!storage) return
        try {
          const rawStored = storage.getItem(LOCAL_STORAGE_USERS_KEY)
          if (!rawStored) return
          const parsedStored = JSON.parse(rawStored)
          if (Array.isArray(parsedStored)) {
            for (const u of parsedStored) {
              const cid = String(u?.id || '').trim()
              if (cid) knownIds.add(cid)
            }
          }
        } catch { }
      }

      if (typeof localStorage !== 'undefined') collectStoredIds(localStorage)
      if (typeof sessionStorage !== 'undefined') collectStoredIds(sessionStorage)

      const idsToDelete = Array.from(knownIds)
      const flushTimestamp = Math.max(Date.now() + 10, readLastUsersFlushTimestampMs() + 10)

      // 3. Vaciar a cero absoluto el estado reactivo en memoria
      users.value = []
      deletedUserNames.value = []
      sprintExclusions.value = {}
      customSquadOrder.value = ['area-general']
      selectedAreaFilter.value = 'all'
      searchQuery.value = ''

      // 4. Registrar sello anti-reinyección `epic_v1_users_flushed_at` y purgar claves de usuarios
      const clearStorageUserKeys = (storage) => {
        if (!storage) return
        try {
          storage.setItem(LOCAL_STORAGE_USERS_FLUSHED_AT_KEY, String(flushTimestamp))
          storage.removeItem(LOCAL_STORAGE_USERS_KEY)
          storage.removeItem(LOCAL_STORAGE_DELETED_USERS_KEY)
          storage.removeItem(LOCAL_STORAGE_SPRINT_EXCLUSIONS_KEY)
          storage.removeItem(LOCAL_STORAGE_SQUAD_ORDER_KEY)

          const extraKeys = []
          for (let i = 0; i < storage.length; i += 1) {
            const k = storage.key(i)
            if (
              k &&
              k !== LOCAL_STORAGE_USERS_FLUSHED_AT_KEY &&
              k !== LOCAL_STORAGE_ROLES_KEY &&
              !/^epic_registered_users/i.test(k) &&
              (/^epic_users/i.test(k) || /user_avatar|avatar_cache/i.test(k))
            ) {
              extraKeys.push(k)
            }
          }
          extraKeys.forEach((k) => storage.removeItem(k))
        } catch { }
      }

      if (typeof localStorage !== 'undefined') clearStorageUserKeys(localStorage)
      if (typeof sessionStorage !== 'undefined') clearStorageUserKeys(sessionStorage)

      // 5. Dejar todas las Áreas / Células en `0 miembros` (memoria y localStorage)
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

      // 6. Borrar el 100% de documentos de la colección `users` y limpiar `developers` de `areas` en Firestore
      let purgedRemoteCount = 0
      try {
        if (typeof repository.purgeAllUsersCollection === 'function') {
          purgedRemoteCount = await repository.purgeAllUsersCollection()
        }
        if (idsToDelete.length > 0 && typeof repository.deleteMultipleUsers === 'function') {
          await repository.deleteMultipleUsers(idsToDelete)
        }
        if (typeof repository.clearAllAreasDevelopers === 'function') {
          await repository.clearAllAreasDevelopers()
        }
      } catch (e) {
        console.warn('Error purgando colección de usuarios en Firestore:', e)
      }

      if (!options?.skipResubscribe) {
        initRealtimeSubscription()
      }

      return Math.max(idsToDelete.length, purgedRemoteCount)
    } finally {
      isFlushingUsers = false
    }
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
    devFlushLocalUsers
  }
})

