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
  DEFAULT_USERS,
  DEFAULT_ROLES,
  createUserEntity,
  isValidCorporateEmail,
  generateDiceBearAvatar,
  normalizePersonName,
  normalizeSprintKey,
  isUserAssignedToSprint,
  assignSprintToUser,
  removeSprintFromUser,
  splitAssignees
} from '../../domain/entities/User.js'
import { FirestorePortfolioRepository } from '../../infrastructure/firebase/FirestorePortfolioRepository.js'
import { useAreasStore } from './areasStore.js'

const LOCAL_STORAGE_USERS_KEY = 'epic_users_v1'
const LOCAL_STORAGE_ROLES_KEY = 'epic_user_roles_v1'
const LOCAL_STORAGE_DELETED_USERS_KEY = 'epic_deleted_user_names_v1'
const LOCAL_STORAGE_SPRINT_EXCLUSIONS_KEY = 'epic_sprint_exclusions_v1'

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
      return parsed
        .filter((u) => {
          // Descartar usuario Máximo Sojo si fue auto-creado erróneamente en Blockchain como desarrollador
          if (u?.name && normalizePersonName(u.name) === 'maximo sojo' && (u.areaId === 'area-blockchain' || u.areaId === 'squad-blockchain')) {
            return false
          }
          return true
        })
        .map((u) => createUserEntity(u))
    }
    return []
  } catch {
    return []
  }
}

function writeLocalUsers(usersList = []) {
  try {
    localStorage.setItem(LOCAL_STORAGE_USERS_KEY, JSON.stringify(usersList))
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
    } catch {}
  }

  /**
   * Sincroniza la lista de miembros asignados dentro de las áreas de areasStore
   * para que la vista de Áreas y Dashboard reflejen los desarrolladores en tiempo real.
   */
  function syncUsersToAreasStore() {
    if (!areasStore.areas || areasStore.areas.length === 0) return

    let hasChanges = false
    const updatedAreas = areasStore.areas.map((area) => {
      // Filtrar usuarios pertenecientes a esta área
      const areaUsers = users.value
        .filter((u) => {
          if (u.areaId && area.id) {
            if (u.areaId === area.id) return true
          }
          const uAreaName = String(u.areaName || '').trim().toLowerCase()
          const aName = String(area.name || '').trim().toLowerCase()
          return uAreaName && aName && (uAreaName === aName || aName.includes(uAreaName))
        })
        .sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0))

      const currentDevs = area.developers || []
      const newDevs = areaUsers.map((u) => ({
        id: u.id,
        name: u.name,
        role: u.role,
        initials: u.initials,
        avatarUrl: u.avatarUrl,
        isApprover: u.isApprover,
        isQaCertifier: u.isQaCertifier
      }))

      // Comparación superficial rápida
      const isDiff =
        currentDevs.length !== newDevs.length ||
        newDevs.some((nd, idx) => {
          const cd = currentDevs[idx]
          return !cd || cd.id !== nd.id || cd.name !== nd.name || cd.role !== nd.role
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
    }
  }

  // ==========================================================================
  // SINCRONIZACIÓN EN TIEMPO REAL CON FIRESTORE
  // ==========================================================================
  let unsubscribeUsers = null
  let unsubscribeRoles = null

  function initRealtimeSubscription() {
    if (!unsubscribeUsers) {
      loading.value = true
      error.value = null

      unsubscribeUsers = repository.subscribeToUsers(
        (remoteUsers) => {
          loading.value = false
          error.value = null

          if (!Array.isArray(remoteUsers) || remoteUsers.length === 0) {
            // Colección vacía: estado limpio sin usuarios de prueba
            users.value = []
            persistLocally()
            syncUsersToAreasStore()
            return
          }

          // Deduplicación por id y por identidad única de persona
          const seenIds = new Set()
          const seenNames = new Set()
          const cleanUsers = []
          for (const item of remoteUsers) {
            const normName = normalizePersonName(item.name)
            if (item.id && !seenIds.has(item.id)) {
              // Descartar usuario Máximo Sojo si fue auto-creado erróneamente en Blockchain como desarrollador
              if (item?.name && normName === 'maximo sojo' && (item.areaId === 'area-blockchain' || item.areaId === 'squad-blockchain')) {
                continue
              }

              // Si ya se procesó a esta misma persona en un documento duplicado previo, fusionar asignaciones
              if (normName && seenNames.has(normName)) {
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
              if (normName) seenNames.add(normName)
              cleanUsers.push(createUserEntity(item))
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
        // Miembros de esta área
        const members = allUsers
          .filter((u) => {
            if (!u) return false
            if (u.areaId && area?.id) {
              if (u.areaId === area.id) return true
            }
            const uAreaName = String(u.areaName || '').trim().toLowerCase()
            const aName = String(area?.name || '').trim().toLowerCase()
            return uAreaName && aName && (uAreaName === aName || aName.includes(uAreaName))
          })
          .sort((a, b) => ((a?.sortIndex ?? 0) - (b?.sortIndex ?? 0)))

        // Filtrado por búsqueda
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

    // Usuarios en General / Sin célula técnica asignada (e.g. importados automáticamente desde el CSV del Sprint)
    const activeAreaIds = new Set(activeAreas.map((a) => a?.id).filter(Boolean))
    const generalMembers = allUsers
      .filter((u) => {
        if (!u) return false
        if (!u.areaId || u.areaId === 'area-general') return true
        if (!activeAreaIds.has(u.areaId)) {
          const uAreaName = String(u.areaName || '').trim().toLowerCase()
          const matches = activeAreas.some((a) => {
            const aName = String(a?.name || '').trim().toLowerCase()
            return uAreaName && aName && (uAreaName === aName || aName.includes(uAreaName))
          })
          return !matches
        }
        return false
      })
      .sort((a, b) => ((a?.sortIndex ?? 0) - (b?.sortIndex ?? 0)))

    // Sección oficial permanente "General (Sin Célula)" para usuarios pendientes de asignación o auto-importados de CSV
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

    // Ordenar los grupos según el orden personalizado guardado (con General de primero por defecto)
    const orderMap = new Map((customSquadOrder.value || []).map((id, idx) => [id, idx]))
    groups.sort((a, b) => {
      const aId = a?.area?.id
      const bId = b?.area?.id
      const idxA = orderMap.has(aId) ? orderMap.get(aId) : (aId === 'area-general' ? -1 : 999)
      const idxB = orderMap.has(bId) ? orderMap.get(bId) : (bId === 'area-general' ? -1 : 999)
      return idxA - idxB
    })

    return groups.filter((group) => {
      // Si hay una búsqueda activa, ocultar células sin coincidencias para llevar el resultado directamente arriba
      if (q && (!group?.users || group.users.length === 0)) {
        return false
      }
      // Filtrado por tab seleccionado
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

    // 1. Validaciones estrictas de negocio
    const name = String(payload.name || '').trim()
    if (!name) {
      throw new Error('El Nombre y Apellido es un campo obligatorio.')
    }

    const email =
      String(payload.email || '').trim().toLowerCase() ||
      `${name.toLowerCase().replace(/[^a-z0-9]/g, '.')}@internal.io`

    const areaId = String(payload.areaId || '').trim()
    if (!areaId) {
      throw new Error('Debes seleccionar un Área Asignada.')
    }

    const role = String(payload.role || '').trim()
    if (!role) {
      throw new Error('Debes asignar un Rol / Especialidad.')
    }

    const targetArea = areasStore.areas.find((a) => a.id === areaId)
    const areaName = targetArea ? targetArea.name : payload.areaName || 'Área Técnica'

    // Si el nombre estaba previamente en la lista de exclusión/eliminados, limpiarlo para reactivar
    const normalizedNewName = normalizePersonName(name)
    if (deletedUserNames.value.includes(normalizedNewName)) {
      deletedUserNames.value = deletedUserNames.value.filter((n) => n !== normalizedNewName)
      persistDeletedNamesLocally()
    }

    // Purgar de exclusiones de sprint para todos los sprints asignados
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

    // Calcular sortIndex máximo dentro del área
    const areaUsers = users.value.filter((u) => u.areaId === areaId)
    const maxSort = areaUsers.reduce((max, u) => Math.max(max, u.sortIndex ?? 0), -1)

    const newUser = createUserEntity({
      name,
      email,
      areaId,
      areaName,
      role,
      isApprover: Boolean(payload.isApprover),
      isQaCertifier: Boolean(payload.isQaCertifier),
      avatarStyle: payload.avatarStyle || 'avataaars',
      avatarUrl: typeof payload.avatarUrl === 'string' ? payload.avatarUrl : undefined,
      sortIndex: maxSort + 1,
      assignedSprints: payload.assignedSprints
    })

    // Guardado local y optimista
    users.value = [...users.value, newUser]
    persistLocally()
    syncUsersToAreasStore()

    // Persistencia en Firestore
    try {
      await repository.createUser(newUser)
    } catch (err) {
      console.warn('Error guardando usuario en Firestore:', err)
    }

    return newUser
  }

  async function updateUser(userId, payload) {
    error.value = null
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

    const areaId = payload.areaId || current.areaId
    const targetArea = areasStore.areas.find((a) => a.id === areaId)
    const areaName = targetArea ? targetArea.name : payload.areaName || current.areaName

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
      avatarUrl: typeof payload.avatarUrl === 'string' ? payload.avatarUrl : current.avatarUrl,
      assignedSprints: payload.assignedSprints !== undefined ? payload.assignedSprints : current.assignedSprints
    })

    // Sincronización bidireccional estricta de Sprints Asignados y Exclusiones:
    if (Array.isArray(payload.assignedSprints)) {
      const newSprints = payload.assignedSprints
      const oldSprints = Array.isArray(current.assignedSprints) ? current.assignedSprints : []

      // 1. Para cada sprint del que fue retirado, REGISTRAR en exclusiones activas en todas las claves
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

      // 2. Para cada sprint recién asignado o conservado, PURGAR de exclusiones activas en todas las claves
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
    error.value = null
    const targetUser = users.value.find((u) => u.id === userId)
    if (targetUser && targetUser.name) {
      const norm = normalizePersonName(targetUser.name)
      if (!deletedUserNames.value.includes(norm)) {
        deletedUserNames.value = [...deletedUserNames.value, norm]
        persistDeletedNamesLocally()
      }
    }

    users.value = users.value.filter((u) => u.id !== userId)
    persistLocally()
    syncUsersToAreasStore()

    try {
      await repository.deleteUser(userId)
    } catch (err) {
      console.warn('Error eliminando usuario en Firestore:', err)
      throw err
    }
  }

  /**
   * Elimina múltiples usuarios simultáneamente
   */
  async function deleteMultipleUsers(userIds) {
    if (!Array.isArray(userIds) || userIds.length === 0) return
    error.value = null
    const idSet = new Set(userIds)
    const toDeleteUsers = users.value.filter((u) => idSet.has(u.id))
    const newNorms = toDeleteUsers.map((u) => normalizePersonName(u.name)).filter(Boolean)
    if (newNorms.length > 0) {
      const set = new Set([...deletedUserNames.value, ...newNorms])
      deletedUserNames.value = Array.from(set)
      persistDeletedNamesLocally()
    }

    users.value = users.value.filter((u) => !idSet.has(u.id))
    persistLocally()
    syncUsersToAreasStore()

    try {
      if (typeof repository.deleteMultipleUsers === 'function') {
        await repository.deleteMultipleUsers(userIds)
      } else {
        for (const id of userIds) {
          await repository.deleteUser(id)
        }
      }
    } catch (err) {
      console.warn('Error eliminando lote de usuarios en Firestore:', err)
    }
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

    const targetNorm = normalizeSprintKey(sprintIdentifier) || normalizeSprintKey(altIdentifier)

    // Cruzar con los sprints guardados en localStorage o memoria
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

            // Si ambos tienen discriminadores (squad o fechas) y difieren, jamás deben fusionarse entre células
            const targetHasDisc = targetNorm.includes('-backend') || targetNorm.includes('-blockchain') || targetNorm.includes('(') || targetNorm.includes('/')
            const sHasDisc = sNorm.includes('-backend') || sNorm.includes('-blockchain') || sNorm.includes('(') || sNorm.includes('/')
            if (targetHasDisc && sHasDisc && targetNorm !== sNorm) {
              continue
            }

            const matches =
              (targetNorm && sNorm && targetNorm === sNorm) ||
              (sId && (keys.has(sId) || keys.has(sId.toLowerCase()))) ||
              (sName && (keys.has(sName) || keys.has(sName.toLowerCase()))) ||
              (sDetected && (keys.has(sDetected) || keys.has(sDetected.toLowerCase())))

            if (matches) {
              addKey(sId)
              addKey(sName)
              if (sDetected) addKey(sDetected)
            }
          }
        }
      }
    } catch {}

    return Array.from(keys).filter(Boolean)
  }

  /**
   * Desvincula y excluye a un desarrollador de un sprint específico de forma inmediata.
   * Regla de negocio: NO borra al usuario del sistema, únicamente le desasigna el sprint.
   * @param {string} devName - Nombre del desarrollador
   * @param {string} sprintIdentifier - Nombre o identificador del sprint (ej. 'Sprint 8 - Backend...')
   * @param {string} [altIdentifier=''] - Identificador alternativo (ej. ID del sprint)
   */
  async function excludeDeveloperFromSprint(devName, sprintIdentifier, altIdentifier = '') {
    if (!devName || !sprintIdentifier) return
    const normDev = normalizePersonName(devName)
    const allKeys = getAllKeysForSprint(sprintIdentifier, altIdentifier)

    // 1. Si existe como usuario registrado en el sistema (y no es 'Sin asignar'), desasignarle el sprint
    // ¡CRÍTICO: NO BORRA EL PERFIL DEL USUARIO, SOLO LO DEJA SIN ESTE SPRINT ASIGNADO!
    if (normDev !== 'sin asignar') {
      const matchedUser = users.value.find((u) => {
        const uNorm = normalizePersonName(u.name)
        return uNorm === normDev || (normDev.length > 5 && uNorm.includes(normDev)) || (uNorm.length > 5 && normDev.includes(uNorm))
      })

      if (matchedUser) {
        const prevSprints = Array.isArray(matchedUser.assignedSprints) ? matchedUser.assignedSprints : []
        const updatedSprints = prevSprints.filter((sp) => {
          const spNorm = normalizeSprintKey(sp)
          const spLower = String(sp).trim().toLowerCase()
          return !allKeys.some((k) => k === sp || k === spLower || (spNorm && k === spNorm))
        })
        matchedUser.assignedSprints = updatedSprints
        users.value = users.value.map((u) => (u.id === matchedUser.id ? { ...u, assignedSprints: updatedSprints } : u))
        persistLocally()
        try {
          await repository.updateUser(matchedUser.id, { assignedSprints: updatedSprints })
        } catch (e) {
          console.warn('Error actualizando desasignación en Firestore:', e)
        }
      }
    }

    // 2. Registrar en la lista reactiva de exclusiones de este sprint para TODAS las claves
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
   * @param {string} devName
   * @param {string} sprintIdentifier
   * @param {string} [altIdentifier='']
   */
  async function includeDeveloperInSprint(devName, sprintIdentifier, altIdentifier = '') {
    if (!devName || !sprintIdentifier) return
    const normDev = normalizePersonName(devName)
    const allKeys = getAllKeysForSprint(sprintIdentifier, altIdentifier)

    // 1. Limpiar de exclusiones del sprint en TODAS las claves
    let updatedExclusions = { ...sprintExclusions.value }
    for (const key of allKeys) {
      if (Array.isArray(updatedExclusions[key])) {
        updatedExclusions[key] = updatedExclusions[key].filter((n) => n !== normDev)
      }
    }
    sprintExclusions.value = updatedExclusions
    persistSprintExclusionsLocally()

    if (normDev === 'sin asignar') return

    // Limpiar de eliminados globales si estuviera
    if (deletedUserNames.value.includes(normDev)) {
      deletedUserNames.value = deletedUserNames.value.filter((n) => n !== normDev)
      persistDeletedNamesLocally()
    }

    // 2. Si está registrado en Usuarios, reasignarle el sprint
    const matchedUser = users.value.find((u) => {
      const uNorm = normalizePersonName(u.name)
      return uNorm === normDev || (normDev.length > 5 && uNorm.includes(normDev)) || (uNorm.length > 5 && normDev.includes(uNorm))
    })

    if (matchedUser) {
      const prevSprints = Array.isArray(matchedUser.assignedSprints) ? matchedUser.assignedSprints : []
      const hasSprint = prevSprints.some((sp) => {
        const spNorm = normalizeSprintKey(sp)
        const spLower = String(sp).trim().toLowerCase()
        return allKeys.some((k) => k === sp || k === spLower || (spNorm && k === spNorm))
      })
      if (!hasSprint) {
        const updatedSprints = [...prevSprints, sprintIdentifier]
        matchedUser.assignedSprints = updatedSprints
        users.value = users.value.map((u) => (u.id === matchedUser.id ? { ...u, assignedSprints: updatedSprints } : u))
        persistLocally()
        try {
          await repository.updateUser(matchedUser.id, { assignedSprints: updatedSprints })
        } catch (e) {
          console.warn('Error actualizando asignación en Firestore:', e)
        }
      }
    }
  }

  /**
   * Determina reactivamente si un desarrollador o las tareas no asignadas están excluidas de un sprint.
   * Comprueba de manera bidireccional tanto en sprintExclusions como en assignedSprints.
   * @param {string} devName
   * @param {string} sprintIdentifier
   * @param {string} [altIdentifier='']
   * @returns {boolean}
   */
  function isDeveloperExcludedFromSprint(devName, sprintIdentifier, altIdentifier = '') {
    if (!devName || !sprintIdentifier) return false
    const normDev = normalizePersonName(devName)
    if (!normDev) return false

    // Caso especial: Tareas sin asignar
    if (normDev === 'sin asignar') {
      const allKeys = getAllKeysForSprint(sprintIdentifier, altIdentifier)
      return allKeys.some((k) => Array.isArray(sprintExclusions.value[k]) && sprintExclusions.value[k].includes('sin asignar'))
    }

    // 1. Excluido globalmente por eliminación de usuario
    if (deletedUserNames.value.includes(normDev)) return true

    // 2. Excluido específicamente en sprintExclusions para cualquiera de las claves del sprint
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
   * Resetea en desarrollo el almacenamiento local de usuarios, exclusiones y roles.
   */
  function devFlushLocalUsers() {
    try {
      localStorage.removeItem(LOCAL_STORAGE_USERS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_DELETED_USERS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_SPRINT_EXCLUSIONS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_ROLES_KEY)
    } catch {}
    deletedUserNames.value = []
    sprintExclusions.value = {}
  }

  /**
   * Obtiene la lista de nombres excluidos de un sprint.
   * @param {string} sprintIdentifier
   * @returns {Array<string>}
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
   * Sincroniza y auto-crea desarrolladores desde las filas del CSV de un Sprint.
   * Flujo bidireccional Sprint -> Usuarios.
   * - Extracción bilingüe: 'Assignee', 'Personas asignadas', 'assignee', 'Responsable', etc.
   * - Si no se especifica área técnica, asigna automáticamente 'area-general' (General / Sin Célula).
   * - Respeto estricto a sprintExclusions y deletedUserNames.
   * - Si no existe, crea el perfil en Usuarios. Si existe, vincula el sprint sin duplicar.
   * @param {Array<Object>} rows - Filas de tareas del CSV
   * @param {string} sprintIdentifier - Nombre o identificador canónico del sprint
   * @param {string} [areaId] - ID del área/producto asociada
   */
  async function syncDevelopersFromCsv(rows, sprintIdentifier, areaId = '') {
    if (!Array.isArray(rows) || rows.length === 0 || !sprintIdentifier) return []

    // 0. Recolectar todos los aprobadores MR del corte para no confundirlos con desarrolladores ejecutores en co-asignaciones
    const allSprintMrApprovers = new Set()
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue
      const rawApproverCell =
        row['Aprobador MR (users)'] || row['Aprobador MR'] || row['Aprobador'] || row.approver || ''
      const rowApprovers = splitAssignees(rawApproverCell)
        .map((a) => normalizePersonName(a))
        .filter((a) => a && a !== 'sin asignar')
      for (const normApp of rowApprovers) {
        allSprintMrApprovers.add(normApp)
      }
    }

    // 1. Extraer únicamente desarrolladores ejecutores de entregables medibles (excluyendo Épicas contenedoras y tareas fuera de alcance)
    const discoveredDevs = new Set()
    const discoveredNormDevs = new Set()
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue
      if (row.isOfficialSprintTask === false) continue
      if (row.isEpic === true || Number(row.descendantCount || 0) > 0) continue

      const raw =
        row['Assignee'] ||
        row['Personas asignadas'] ||
        row['assignee'] ||
        row['Persona asignada'] ||
        row['Asignado a'] ||
        row['Asignado'] ||
        row['Asignados'] ||
        row['Responsable']
      const assignees = splitAssignees(raw)

      const rawApproverCell =
        row['Aprobador MR (users)'] || row['Aprobador MR'] || row['Aprobador'] || row.approver || ''
      const rowApprovers = splitAssignees(rawApproverCell)
        .map((a) => normalizePersonName(a))
        .filter((a) => a && a !== 'sin asignar')

      for (const dev of assignees) {
        if (!dev || dev === 'Sin asignar' || dev.toLowerCase() === 'unassigned') continue
        const normDev = normalizePersonName(dev)
        // Si hay múltiples asignados y este asignado es Aprobador MR, no es ejecutor de la tarea
        if (
          assignees.length > 1 &&
          (rowApprovers.includes(normDev) || allSprintMrApprovers.has(normDev))
        ) {
          continue
        }
        discoveredDevs.add(dev.trim())
        discoveredNormDevs.add(normDev)
      }
    }

    // Limpiar vinculaciones residuales en usuarios que solo fungieron como Aprobador MR o co-dueños de épica en este sprint
    const allSprintKeys = getAllKeysForSprint(sprintIdentifier)
    let cleanedStaleApprovers = false
    for (const existingUser of users.value) {
      if (!existingUser || !Array.isArray(existingUser.assignedSprints)) continue
      const uNorm = normalizePersonName(existingUser.name)
      if (!discoveredNormDevs.has(uNorm) && allSprintMrApprovers.has(uNorm)) {
        const filteredSprints = existingUser.assignedSprints.filter((sp) => {
          const spNorm = normalizeSprintKey(sp)
          const spLower = String(sp).trim().toLowerCase()
          return !allSprintKeys.some((k) => k === sp || k === spLower || (spNorm && k === spNorm))
        })
        if (filteredSprints.length !== existingUser.assignedSprints.length) {
          existingUser.assignedSprints = filteredSprints
          cleanedStaleApprovers = true
        }
      }
    }
    if (cleanedStaleApprovers) {
      persistLocally()
      syncUsersToAreasStore()
    }

    if (discoveredDevs.size === 0) return []

    // Si se especificó área/producto, resolver contra las áreas oficiales considerando prefijos squad- y area-
    const resolvedArea = areaId
      ? areasStore.areas.find((a) => {
          if (a.id === areaId) return true
          const aClean = a.id.replace(/^area-/, '').replace(/^squad-/, '')
          const pClean = String(areaId).replace(/^area-/, '').replace(/^squad-/, '')
          return aClean === pClean || a.name?.toLowerCase() === pClean
        })
      : null

    const targetAreaId = resolvedArea ? resolvedArea.id : (areaId || 'area-general')
    const targetAreaName = resolvedArea ? resolvedArea.name : 'General (Sin Célula)'

    const newUsersToCreate = []
    let hasLocalUpdates = false

    for (const devName of discoveredDevs) {
      const normDev = normalizePersonName(devName)
      if (!normDev) continue

      // Si el usuario estaba registrado en deletedUserNames, la carga del CSV lo reincorpora
      if (deletedUserNames.value.includes(normDev)) {
        deletedUserNames.value = deletedUserNames.value.filter((n) => n !== normDev)
        persistDeletedNamesLocally()
      }

      // Si el desarrollador fue explícitamente excluido/desvinculado de este sprint por el usuario, RESPETAR la exclusión:
      if (isDeveloperExcludedFromSprint(devName, sprintIdentifier)) {
        continue
      }

      // Evitar registrar duplicados dentro del mismo lote en proceso
      const alreadyInQueue = newUsersToCreate.some(
        (nu) => normalizePersonName(nu.name) === normDev
      )
      if (alreadyInQueue) continue

      const allKeys = getAllKeysForSprint(sprintIdentifier)

      // Buscar si el usuario ya existe en el catálogo general (identidad canónica global única)
      const existingUser = users.value.find((u) => {
        const uNorm = normalizePersonName(u.name)
        return (
          uNorm === normDev ||
          (normDev.length > 5 && uNorm.includes(normDev)) ||
          (uNorm.length > 5 && normDev.includes(uNorm))
        )
      })

      if (existingUser) {
        let userWasUpdated = false
        const userUpdates = {}

        // Asegurar que el sprint figure en assignedSprints del usuario
        const currentSprints = Array.isArray(existingUser.assignedSprints) ? existingUser.assignedSprints : []
        const hasSprint = currentSprints.some((sp) => {
          const spNorm = normalizeSprintKey(sp)
          const spLower = String(sp).trim().toLowerCase()
          return allKeys.some((k) => k === sp || k === spLower || (spNorm && k === spNorm))
        })
        if (!hasSprint) {
          const updatedSprints = [...currentSprints, sprintIdentifier]
          existingUser.assignedSprints = updatedSprints
          userUpdates.assignedSprints = updatedSprints
          userWasUpdated = true
        }

        // Si el usuario estaba en General y ahora se importa en un área técnica específica, afinar su célula
        if (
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

        if (userWasUpdated) {
          hasLocalUpdates = true
          try {
            repository.updateUser(existingUser.id, userUpdates).catch(() => {})
          } catch {}
        }
      } else {
        // El usuario no existe en el catálogo: auto-crearlo en sección General (Sin Célula)
        const emailSlug = normDev.replace(/[^a-z0-9]/g, '.')
        const newUserObj = createUserEntity({
          id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          name: devName,
          email: `${emailSlug}@epicapp.io`,
          areaId: targetAreaId,
          areaName: targetAreaName,
          role: 'Desarrollador',
          assignedSprints: [sprintIdentifier],
          avatarStyle: 'avataaars',
          sortIndex: users.value.length + newUsersToCreate.length,
          active: true,
          isApprover: false,
          isQaCertifier: false
        })
        newUsersToCreate.push(newUserObj)
      }
    }

    if (newUsersToCreate.length > 0) {
      users.value = [...users.value, ...newUsersToCreate]
      hasLocalUpdates = true
      try {
        if (typeof repository.batchSeedUsers === 'function') {
          repository.batchSeedUsers(newUsersToCreate).catch(() => {})
        } else {
          for (const u of newUsersToCreate) {
            repository.createUser(u).catch(() => {})
          }
        }
      } catch {}
    }

    if (hasLocalUpdates) {
      persistLocally()
      syncUsersToAreasStore()
    }

    return newUsersToCreate
  }

  /**
   * Desvincula un sprint eliminado de TODOS los usuarios registrados en el sistema.
   * Limpia Cloud Firestore, LocalStorage y exclusiones locales.
   * @param {string} sprintIdentifier
   * @param {string} [altIdentifier='']
   */
  async function unassignSprintFromAllUsers(sprintIdentifier, altIdentifier = '') {
    if (!sprintIdentifier) return
    const allKeys = getAllKeysForSprint(sprintIdentifier, altIdentifier)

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
          hasChanges = true
          usersToUpdate.push({ id: u.id, assignedSprints: cleaned })
        }
      }
    }

    // Limpiar exclusiones asociadas a este sprint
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
          await repository.updateUser(item.id, { assignedSprints: item.assignedSprints })
        } catch (e) {
          console.warn('Error desvinculando sprint en Firestore para usuario', item.id, e)
        }
      }
    }
  }

  /**
   * Sincroniza retrospectivamente todos los sprints registrados que posean un dataset CSV
   * hacia la lista general de usuarios, garantizando que todos los desarrolladores figuren
   * en la sección General de Usuarios y vinculados a sus respectivos sprints.
   */
  async function syncAllSprintsWithDatasets() {
    try {
      const { useSprintsStore } = await import('./sprintsStore.js')
      const useSchemaCatalogStore = (await import('../../state/useSchemaCatalogStore.js')).default
      const sprintsStore = useSprintsStore()
      const schemaStore = useSchemaCatalogStore()

      // 1. Sincronizar directamente las filas actualmente cargadas en memoria activa del schemaStore respetando el área activa
      if (Array.isArray(schemaStore.prunedRows) && schemaStore.prunedRows.length > 0 && schemaStore.activeSprintId) {
        const activeSprint = sprintsStore.sprints.find((s) => s.id === schemaStore.activeSprintId)
        const activeSprintName = schemaStore.detectedSprintName || activeSprint?.name || 'Sprint ClickUp'
        await syncDevelopersFromCsv(schemaStore.prunedRows, activeSprintName, activeSprint?.productId || '')
      }

      // 2. Sincronizar los datasets cacheados en el mapa de sesiones respetando su producto
      const cachedDatasets = Object.values(schemaStore.sprintsDatasetMap || {})
      for (const ds of cachedDatasets) {
        if (Array.isArray(ds?.prunedRows) && ds.prunedRows.length > 0) {
          const matchedSprint = sprintsStore.sprints.find((s) => s.id === ds.sprintId)
          await syncDevelopersFromCsv(ds.prunedRows, ds.sprintName || ds.detectedSprintName || ds.sprintId, matchedSprint?.productId || ds.productId || '')
        }
      }

      // 3. Sincronizar desde los sprints almacenados en sprintsStore
      const allSprints = sprintsStore.sprints || []
      for (const s of allSprints) {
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
              { sprintName: s.name }
            )
          } catch (err) {
            console.warn(`Error al hidratar sprint ${s.id} para sincronizar usuarios:`, err)
          }
        }
        const rows = datasetObj?.prunedRows
        if (Array.isArray(rows) && rows.length > 0) {
          const canonicalSprintName = s.detectedSprintName || s.name || s.id
          await syncDevelopersFromCsv(rows, canonicalSprintName, s.productId)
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
   * @param {string} sourceId - ID del área que se está arrastrando
   * @param {string|number} target - ID del área destino o índice de inserción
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

    // Sincronizar también áreas de Firestore si aplica
    const standardAreas = currentList
      .map((id) => areasStore.areas.find((a) => a.id === id))
      .filter(Boolean)
    if (standardAreas.length > 0) {
      areasStore.reorderAreas(standardAreas).catch(() => {})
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
    roles.value = roles.value.filter((r) => r.id !== roleId)
    persistRolesLocally()

    try {
      await repository.deleteRole(roleId)
    } catch (err) {
      console.warn('Error eliminando rol en Firestore:', err)
    }
  }

  // ==========================================================================
  // GENERACIÓN BAJO DEMANDA Y PURGA DE USUARIOS DEMO (CONTROL MANUAL)
  // ==========================================================================

  /**
   * Genera 5 usuarios demo por cada célula/área activa bajo demanda manual.
   * No se ejecuta automáticamente para no ensuciar la base de datos de producción.
   */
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
          avatarUrl: '',
          sortIndex: i,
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
   * Elimina en lote todos los usuarios registrados (flush limpio a cero)
   * tanto de Firestore como de LocalStorage.
   */
  async function flushDemoUsers() {
    const idsToDelete = users.value.map((u) => u.id)
    users.value = []
    deletedUserNames.value = []
    sprintExclusions.value = {}
    persistLocally()
    persistDeletedNamesLocally()
    persistSprintExclusionsLocally()
    devFlushLocalUsers()
    syncUsersToAreasStore()

    try {
      if (typeof repository.purgeAllUsersCollection === 'function') {
        await repository.purgeAllUsersCollection()
      } else if (idsToDelete.length > 0) {
        await repository.deleteMultipleUsers(idsToDelete)
      }
    } catch (e) {
      console.warn('Error purgando colección de usuarios en Firestore:', e)
    }

    return idsToDelete.length
  }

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

