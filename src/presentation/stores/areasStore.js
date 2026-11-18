/**
 * ============================================================================
 * Store de Pinia: areasStore.js
 * Capa: Presentation / Stores
 * Descripción:
 *   Gestión de estado 100% independiente para Células Técnicas (Gestión de Áreas).
 *   - 6 células esenciales obligatorias: Backend, App Web, Mobile, Blockchain, QA, DevOps.
 *   - 3 métricas superiores principales (sin "Promedio por Célula").
 *   - Persistencia inmediata en LocalStorage (anti-borrado en F5).
 *   - Sincronización asíncrona y segura con Cloud Firestore (colección `areas`).
 * ============================================================================
 */

import { ref } from 'vue'
import { defineStore } from 'pinia'
import {
  createEngineeringArea,
  sortEngineeringAreas,
  computeDeveloperInitials,
  resolveAreaCategory,
  normalizeProjectSemanticKey
} from '../../domain/entities/Portfolio.js'
import { FirestorePortfolioRepository } from '../../infrastructure/firebase/FirestorePortfolioRepository.js'

const LOCAL_STORAGE_AREAS_KEY = 'epic_engineering_areas_v1'
const LOCAL_STORAGE_KPIS_KEY = 'epic_engineering_areas_kpis_v1'
const LOCAL_STORAGE_DELETED_AREAS_KEY = 'epic_deleted_default_areas_v1'

function getDeletedDefaultAreaIds() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_DELETED_AREAS_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function addDeletedDefaultAreaId(id) {
  const list = getDeletedDefaultAreaIds()
  if (!list.includes(id)) {
    list.push(id)
    try {
      localStorage.setItem(LOCAL_STORAGE_DELETED_AREAS_KEY, JSON.stringify(list))
    } catch (e) {
      console.warn('Error guardando áreas eliminadas:', e)
    }
  }
}

function clearDeletedDefaultAreaIds() {
  try {
    localStorage.removeItem(LOCAL_STORAGE_DELETED_AREAS_KEY)
  } catch (e) {
    console.warn('Error limpiando áreas eliminadas:', e)
  }
}

/**
 * 5 Células esenciales predeterminadas y obligatorias (Inmutables / isDefault: true).
 * Todas se inicializan sin líder asignado ni desarrolladores (se vincularán desde el módulo Usuarios).
 */
export const DEFAULT_AREAS = [
  {
    id: 'area-backend-core',
    name: 'Backend Core',
    category: 'backend',
    tag: 'BACKEND CORE',
    description: 'BACKEND CORE',
    techLead: 'Sin asignar',
    techLeadRole: '',
    active: true,
    developers: [],
    icon: 'code',
    accent: 'lime',
    sortIndex: 0,
    isDefault: true
  },
  {
    id: 'area-blockchain',
    name: 'Blockchain',
    category: 'blockchain',
    tag: 'BLOCKCHAIN',
    description: 'BLOCKCHAIN',
    techLead: 'Sin asignar',
    techLeadRole: '',
    active: true,
    developers: [],
    icon: 'blocks',
    accent: 'blue',
    sortIndex: 1,
    isDefault: true
  },
  {
    id: 'area-mobile-app',
    name: 'Mobile App',
    category: 'mobile',
    tag: 'MOBILE APP',
    description: 'MOBILE APP',
    techLead: 'Sin asignar',
    techLeadRole: '',
    active: true,
    developers: [],
    icon: 'mobile',
    accent: 'blue',
    sortIndex: 2,
    isDefault: true
  },
  {
    id: 'area-app-web',
    name: 'Web App',
    category: 'web',
    tag: 'FRONTEND WEB',
    description: 'FRONTEND WEB',
    techLead: 'Sin asignar',
    techLeadRole: '',
    active: true,
    developers: [],
    icon: 'monitor',
    accent: 'blue',
    sortIndex: 3,
    isDefault: true
  },
  {
    id: 'area-qa',
    name: 'QA',
    category: 'qa',
    tag: 'QA & TESTING',
    description: 'QA & TESTING',
    techLead: 'Sin asignar',
    techLeadRole: '',
    active: true,
    developers: [],
    icon: 'flask',
    accent: 'emerald',
    sortIndex: 4,
    isDefault: true
  },
  {
    id: 'area-infra-devops',
    name: 'Infraestructura & DevOps',
    category: 'devops',
    tag: 'INFRAESTRUCTURA & DEVOPS',
    description: 'INFRAESTRUCTURA & DEVOPS',
    techLead: 'Sin asignar',
    techLeadRole: '',
    active: true,
    developers: [],
    icon: 'cloud',
    accent: 'purple',
    sortIndex: 5,
    isDefault: true
  }
]

/**
 * 2 Métricas principales superiores (Total Áreas Activas e Ingenieros Asignados).
 */
export const DEFAULT_AREAS_KPIS = [
  {
    id: 'active_areas',
    title: 'Total Áreas Activas',
    subtitle: 'operativas',
    icon: 'shapes',
    accent: 'lime'
  },
  {
    id: 'assigned_devs',
    title: 'Ingenieros Asignados',
    subtitle: 'Asignados en células activas',
    icon: 'users',
    accent: 'blue'
  }
]

const RESIDUAL_HARDCODED_LEADS = [
  'lucas', 'aranda',
  'ignacio', 'rios', 'ríos',
  'joaquin', 'joaquín', 'vega',
  'carlos', 'mendoza',
  'carla', 'navarro',
  'rodrigo', 'salgado'
]

function readLocalAreas() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_AREAS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) {
      const items = parsed.map((item) => {
        const areaObj = { ...item }
        const leadStr = String(areaObj.techLead || '').trim().toLowerCase()
        if (RESIDUAL_HARDCODED_LEADS.some((lead) => leadStr.includes(lead))) {
          areaObj.techLead = 'Sin asignar'
          areaObj.techLeadRole = ''
        }
        if (Array.isArray(areaObj.developers) && areaObj.developers.length > 0) {
          const hasDemoDevs = areaObj.developers.some((d) =>
            RESIDUAL_HARDCODED_LEADS.some((dn) => String(d.name || '').toLowerCase().includes(dn))
          )
          if (hasDemoDevs) {
            areaObj.developers = []
          }
        }
        const isDefault =
          areaObj.isDefault === true ||
          areaObj.id === 'area-qa' ||
          areaObj.id === 'area-blockchain' ||
          areaObj.id === 'area-mobile-app' ||
          areaObj.id === 'area-backend-core' ||
          areaObj.id === 'area-app-web' ||
          areaObj.id === 'area-infra-devops' ||
          areaObj.name?.toLowerCase() === 'qa' ||
          areaObj.name?.toLowerCase() === 'blockchain' ||
          areaObj.name?.toLowerCase() === 'mobile app' ||
          areaObj.name?.toLowerCase() === 'backend core' ||
          areaObj.name?.toLowerCase() === 'web app' ||
          areaObj.name?.toLowerCase() === 'infraestructura & devops'

        if (isDefault) {
          areaObj.isDefault = true
        }

        return createEngineeringArea(areaObj)
      })

      // Deduplicar defensivamente por nombre y por ID garantizando unicidad estricta
      const seenIds = new Set()
      const seenNames = new Set()
      const uniqueItems = []
      for (const item of items) {
        const lowerName = String(item.name || '').trim().toLowerCase()
        if (lowerName && !seenIds.has(item.id) && !seenNames.has(lowerName)) {
          seenIds.add(item.id)
          seenNames.add(lowerName)
          uniqueItems.push(item)
        }
      }

      // Normalizar sortIndex
      uniqueItems.forEach((item, idx) => {
        if (typeof item.sortIndex !== 'number') {
          item.sortIndex = idx
        }
      })
      writeLocalAreas(uniqueItems)
      return uniqueItems
    }
    return null
  } catch {
    return null
  }
}

function writeLocalAreas(areasList = []) {
  try {
    localStorage.setItem(LOCAL_STORAGE_AREAS_KEY, JSON.stringify(areasList))
  } catch (e) {
    console.warn('No se pudo guardar en localStorage:', e)
  }
}

function readLocalKpis() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KPIS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) {
      // Filtrar y excluir definitivamente 'avg_devs' y 'tech_leads'
      return parsed.filter((k) => k.id !== 'avg_devs' && k.id !== 'tech_leads')
    }
    return null
  } catch {
    return null
  }
}

function writeLocalKpis(kpisList = []) {
  try {
    localStorage.setItem(
      LOCAL_STORAGE_KPIS_KEY,
      JSON.stringify(kpisList.filter((k) => k.id !== 'avg_devs' && k.id !== 'tech_leads'))
    )
  } catch (e) {
    console.warn('No se pudo guardar KPIs en localStorage:', e)
  }
}

export const useAreasStore = defineStore('areas', () => {
  const repository = new FirestorePortfolioRepository()

  // 1. Inicialización inmediata anti-parpadeo desde LocalStorage o Valores por Defecto (6 células)
  const initialAreas = readLocalAreas() || DEFAULT_AREAS.map((item) => createEngineeringArea(item))
  writeLocalAreas(initialAreas)

  const initialKpis = readLocalKpis() || [...DEFAULT_AREAS_KPIS]
  writeLocalKpis(initialKpis)

  const areas = ref(sortEngineeringAreas(initialAreas))
  const areasKpis = ref(initialKpis)
  const loading = ref(false)
  const error = ref(null)

  function persistLocally() {
    writeLocalAreas(areas.value)
  }

  function persistKpisLocally() {
    writeLocalKpis(areasKpis.value)
  }

  // ==========================================================================
  // SINCRONIZACIÓN BIDIRECCIONAL EN TIEMPO REAL (MOBILE <-> WEB)
  // ==========================================================================
  let unsubscribeAreas = null

  function initRealtimeSubscription() {
    if (unsubscribeAreas) return

    loading.value = true
    error.value = null

    unsubscribeAreas = repository.subscribeToAreas(
      (remoteAreas) => {
        loading.value = false
        error.value = null

        if (!Array.isArray(remoteAreas) || remoteAreas.length === 0) {
          // Si Firestore está vacío (primer arranque absoluto), se siembran las 6 células base obligatorias
          for (const item of DEFAULT_AREAS) {
            repository.createArea(item).catch(() => { })
          }
          areas.value = []
          persistLocally()
          return
        }

        // Blindaje contra registros huérfanos o sin nombre
        const normalizedList = remoteAreas
          .map((item) => {
            try {
              return createEngineeringArea(item)
            } catch (errParse) {
              console.warn('Ignorando elemento con datos incompletos en Firestore:', errParse)
              return null
            }
          })
          .filter(Boolean)

        // Si la base de datos está totalmente vacía, sembrar las 6 células base obligatorias
        if (normalizedList.length === 0) {
          for (const defArea of DEFAULT_AREAS) {
            const defEntity = createEngineeringArea(defArea)
            normalizedList.push(defEntity)
            repository.createArea(defEntity).catch(() => { })
          }
        }

        // Deduplicación limpia por ID y por nombre centralizada en Firestore (sin filtros locales de exclusión)
        const seenIds = new Set()
        const seenNames = new Set()
        const uniqueList = []
        for (const item of normalizedList) {
          const lowerName = String(item.name || '').trim().toLowerCase()
          if (!seenIds.has(item.id) && !seenNames.has(lowerName)) {
            seenIds.add(item.id)
            seenNames.add(lowerName)
            uniqueList.push(item)
          }
        }

        // Actualización incondicional (eliminación del bloqueo de lista vacía)
        areas.value = sortEngineeringAreas(uniqueList)
        persistLocally()
      },
      (err) => {
        console.warn('Error en listener en tiempo real de áreas:', err)
        unsubscribeAreas = null
        loading.value = false
        if (!areas.value || areas.value.length === 0) {
          error.value = 'Error al sincronizar con Firebase en tiempo real.'
        }
      }
    )
  }

  // Autoinicio robusto de la suscripción reactiva en tiempo real al instanciar el store
  initRealtimeSubscription()

  async function fetchAreas() {
    initRealtimeSubscription()

    try {
      const remoteKpis = await repository.getAreasKpisSettings().catch(() => null)
      if (Array.isArray(remoteKpis) && remoteKpis.length > 0) {
        const filteredRemote = remoteKpis.filter((k) => k.id !== 'avg_devs' && k.id !== 'tech_leads')
        areasKpis.value = DEFAULT_AREAS_KPIS.map((defKpi) => {
          const found = filteredRemote.find((k) => k.id === defKpi.id)
          return found ? { ...defKpi, ...found } : defKpi
        })
        persistKpisLocally()
      }
    } catch (err) {
      console.warn('Error al cargar KPIs de áreas:', err)
    }
  }

  // ==========================================================================
  // ACCIONES DE GESTIÓN DE ÁREAS (LOCAL + FIRESTORE)
  // ==========================================================================
  async function createArea(payload) {
    error.value = null

    const cleanName = String(payload?.name || '').trim()
    if (!cleanName) {
      const msg = 'El nombre del área es obligatorio.'
      error.value = msg
      throw new Error(msg)
    }

    // Validación anti-duplicados por nombre (case-insensitive)
    const duplicate = areas.value.some(
      (a) => a.name.trim().toLowerCase() === cleanName.toLowerCase()
    )
    if (duplicate) {
      const msg = `Ya existe una célula con el nombre «${cleanName}». No se permiten nombres duplicados.`
      error.value = msg
      throw new Error(msg)
    }

    const maxIndex = areas.value.reduce((max, item, idx) => {
      const current = typeof item.sortIndex === 'number' ? item.sortIndex : idx
      return Math.max(max, current)
    }, -1)

    const tempId = payload.id || `area-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const isDefault = payload.isDefault === true

    const entity = createEngineeringArea({
      id: tempId,
      ...payload,
      isDefault,
      sortIndex: typeof payload.sortIndex === 'number' ? payload.sortIndex : maxIndex + 1
    })

    // 1. Guardado inmediato en LocalStorage y Estado
    areas.value = sortEngineeringAreas([...areas.value.filter((a) => a.id !== entity.id), entity])
    persistLocally()

    // 2. Persistencia en Cloud Firestore
    try {
      const saved = await repository.createArea(entity)
      if (saved?.id) {
        const normalized = createEngineeringArea(saved)
        areas.value = sortEngineeringAreas(
          areas.value.map((a) => (a.id === entity.id ? normalized : a))
        )
        persistLocally()
      }
    } catch (err) {
      console.warn('Guardado en Firestore en segundo plano falló, datos seguros en LocalStorage:', err)
    }

    return entity
  }

  async function createQuickArea(rawName) {
    const cleanName = String(rawName ?? '').trim()
    if (!cleanName) return null

    const category = resolveAreaCategory({ name: cleanName })
    const defaultIcons = {
      backend: 'code',
      web: 'monitor',
      mobile: 'mobile',
      blockchain: 'blocks',
      qa: 'flask',
      devops: 'server'
    }
    const defaultAccents = {
      backend: 'lime',
      web: 'blue',
      mobile: 'blue',
      blockchain: 'blue',
      qa: 'emerald',
      devops: 'purple'
    }

    return createArea({
      name: cleanName,
      category,
      active: true,
      techLead: '',
      techLeadRole: '',
      developers: [],
      icon: defaultIcons[category] || 'server',
      accent: defaultAccents[category] || 'lime',
      isDefault: false
    })
  }

  async function updateArea(payload) {
    error.value = null
    const current = areas.value.find((item) => item.id === payload.id)
    if (!current) return null

    const cleanName = String(payload?.name || '').trim()
    if (!cleanName) {
      const msg = 'El nombre del área es obligatorio.'
      error.value = msg
      throw new Error(msg)
    }

    const isDuplicate = areas.value.some(
      (a) => a.id !== payload.id && a.name.trim().toLowerCase() === cleanName.toLowerCase()
    )
    if (isDuplicate) {
      const msg = `Ya existe otra célula con el nombre «${cleanName}». No se permiten nombres duplicados.`
      error.value = msg
      throw new Error(msg)
    }

    const updated = createEngineeringArea({
      ...current,
      ...payload,
      name: cleanName
    })

    // 1. Actualización inmediata en Pinia y LocalStorage
    areas.value = sortEngineeringAreas(
      areas.value.map((item) => (item.id === updated.id ? updated : item))
    )
    persistLocally()

    // 2. Persistencia asíncrona en Firestore
    try {
      await repository.updateArea(updated.id, updated)
    } catch (err) {
      console.warn('Firestore sync diferido:', err)
    }

    return updated
  }

  async function toggleAreaActive(areaId) {
    const current = areas.value.find((item) => item.id === areaId)
    if (!current) return

    const nextActive = !current.active
    const updated = createEngineeringArea({
      ...current,
      active: nextActive
    })

    areas.value = areas.value.map((item) => (item.id === areaId ? updated : item))
    persistLocally()

    try {
      await repository.updateArea(areaId, updated)
    } catch (err) {
      console.warn('Firestore toggle diferido:', err)
    }
  }

  async function addDeveloperToArea(areaId, developerName) {
    const cleanName = String(developerName ?? '').trim()
    if (!cleanName) return

    const current = areas.value.find((item) => item.id === areaId)
    if (!current) return

    const newDev = {
      id: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      initials: computeDeveloperInitials(cleanName)
    }

    const nextDevelopers = [...(current.developers || []), newDev]
    const updated = createEngineeringArea({
      ...current,
      developers: nextDevelopers
    })

    areas.value = areas.value.map((item) => (item.id === areaId ? updated : item))
    persistLocally()

    try {
      await repository.updateArea(areaId, { developers: nextDevelopers })
    } catch (err) {
      console.warn('Firestore add dev diferido:', err)
    }
  }

  async function removeDeveloperFromArea(areaId, developerId) {
    const current = areas.value.find((item) => item.id === areaId)
    if (!current) return

    const nextDevelopers = (current.developers || []).filter((dev) => dev.id !== developerId)
    const updated = createEngineeringArea({
      ...current,
      developers: nextDevelopers
    })

    areas.value = areas.value.map((item) => (item.id === areaId ? updated : item))
    persistLocally()

    try {
      await repository.updateArea(areaId, { developers: nextDevelopers })
    } catch (err) {
      console.warn('Firestore remove dev diferido:', err)
    }
  }

  async function reorderAreas(reorderedAreas = []) {
    error.value = null

    // 1. Guardado inmediato en Pinia y LocalStorage
    areas.value = reorderedAreas.map((area, index) =>
      createEngineeringArea({
        ...area,
        sortIndex: index
      })
    )
    persistLocally()

    // 2. Persistencia asíncrona en Firestore
    try {
      await repository.updateAreasSortOrder(areas.value)
    } catch (err) {
      console.warn('Firestore reorder diferido:', err)
    }
  }

  async function deleteArea(areaId, adminOverride = false) {
    error.value = null

    const current = areas.value.find((item) => item.id === areaId)
    if (current?.isDefault && !adminOverride) {
      const msg = 'Área predeterminada no se puede borrar sin autorización de Administrador'
      error.value = msg
      throw new Error(msg)
    }

    if (current?.developers && current.developers.length > 0) {
      const msg = 'No se puede eliminar un área con usuarios asignados. Por favor desasigne los usuarios para borrar el área.'
      error.value = msg
      throw new Error(msg)
    }

    // 1. Eliminación optimista inmediata en Pinia y LocalStorage
    areas.value = areas.value.filter((item) => item.id !== areaId)
    persistLocally()

    // 2. Eliminación centralizada en Firestore (fuente definitiva de verdad)
    try {
      await repository.deleteArea(areaId, adminOverride)
    } catch (err) {
      console.warn('Firestore delete diferido:', err)
      throw err
    }
  }

  /**
   * Restaura las 6 células base canónicas en Firestore y en el estado local,
   * reinsertando únicamente los elementos faltantes y asegurando que las existentes
   * queden activas sin destruir personalizaciones de color o íconos.
   */
  async function restoreDefaultAreas() {
    error.value = null
    loading.value = true
    try {
      clearDeletedDefaultAreaIds()
      await repository.restoreDefaultAreas()

      const currentList = [...areas.value]
      const combined = []

      // 1. Reinsertar solo las células base faltantes y reactivar las existentes sin pisar personalizaciones
      for (const defArea of DEFAULT_AREAS) {
        const targetKey = normalizeProjectSemanticKey(defArea.name)
        const existing = currentList.find(
          (c) => c.id === defArea.id || normalizeProjectSemanticKey(c.name) === targetKey
        )
        if (existing) {
          combined.push(
            createEngineeringArea({
              ...existing,
              active: true,
              isDefault: true
            })
          )
        } else {
          combined.push(createEngineeringArea(defArea))
        }
      }

      // 2. Conservar las células personalizadas creadas por el usuario
      for (const item of currentList) {
        const itemKey = normalizeProjectSemanticKey(item.name)
        const alreadyIn = combined.some(
          (c) => c.id === item.id || normalizeProjectSemanticKey(c.name) === itemKey
        )
        if (!item.isDefault && !alreadyIn) {
          combined.push(item)
        }
      }

      areas.value = sortEngineeringAreas(combined)
      persistLocally()
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Error al restaurar áreas base.'
      throw err
    } finally {
      loading.value = false
    }
  }

  // ==========================================================================
  // CONFIGURACIÓN DE KPIS DE ÁREAS (2 MÉTRICAS PRINCIPALES)
  // ==========================================================================
  async function updateAreaKpi(kpiPayload) {
    if (!kpiPayload?.id || kpiPayload.id === 'avg_devs' || kpiPayload.id === 'tech_leads') return

    const nextKpis = areasKpis.value.map((kpi) =>
      kpi.id === kpiPayload.id
        ? {
          ...kpi,
          title: String(kpiPayload.title ?? kpi.title).trim(),
          subtitle: String(kpiPayload.subtitle ?? kpi.subtitle).trim(),
          icon: kpiPayload.icon || kpi.icon,
          accent: kpiPayload.accent || kpi.accent
        }
        : kpi
    )

    areasKpis.value = nextKpis
    persistKpisLocally()

    try {
      await repository.saveAreasKpisSettings(nextKpis)
    } catch (err) {
      console.warn('Firestore KPI sync diferido:', err)
    }
  }

  /**
   * Reinicia en memoria y localStorage las 6 áreas base dejando `developers: []` completamente vacío.
   */
  function resetToEmptyDefaultAreas() {
    clearDeletedDefaultAreaIds()
    const emptyBaseAreas = DEFAULT_AREAS.map((defArea) =>
      createEngineeringArea({
        ...defArea,
        developers: [],
        techLead: 'Sin asignar',
        techLeadRole: '',
        active: true,
        isDefault: true
      })
    )
    areas.value = sortEngineeringAreas(emptyBaseAreas)
    persistLocally()
    return areas.value
  }

  /**
   * Rehidrata las áreas directamente desde Cloud Firestore tras limpiar caché local
   * sin eliminar ningún documento de la base de datos.
   */
  function rehydrateFromFirestore() {
    if (unsubscribeAreas) {
      try {
        unsubscribeAreas()
      } catch { }
      unsubscribeAreas = null
    }
    initRealtimeSubscription()
  }

  function unsubscribeRealtimeAreas(force = false) {
    if (force && unsubscribeAreas) {
      unsubscribeAreas()
      unsubscribeAreas = null
    }
  }

  return {
    areas,
    areasKpis,
    loading,
    error,
    fetchAreas,
    initRealtimeSubscription,
    rehydrateFromFirestore,
    resetToEmptyDefaultAreas,
    unsubscribeRealtimeAreas,
    createArea,
    createQuickArea,
    updateArea,
    toggleAreaActive,
    addDeveloperToArea,
    removeDeveloperFromArea,
    reorderAreas,
    deleteArea,
    updateAreaKpi,
    restoreDefaultAreas
  }
})
