/**
 * ============================================================================
 * Store de Pinia: portfolioStore.js
 * Capa: Presentation / Stores
 * Descripción:
 *   Gestión de estado exclusiva para el Portafolio Corporativo (colección `squads`).
 *   Totalmente independiente del store de células (`areasStore.js`).
 * ============================================================================
 */

import { ref } from 'vue'
import { defineStore } from 'pinia'
import {
  sortPortfolioProjects,
  createPortfolioProject,
  normalizeProjectSemanticKey,
  formatSequentialId,
  getNextSequentialProjectId,
  DEFAULT_PORTFOLIO_PROJECTS
} from '../../domain/entities/Portfolio.js'
import { getPortfolioDataUseCase } from '../../application/useCases/getPortfolioDataUseCase.js'
import {
  createPortfolioProjectUseCase,
  updatePortfolioProjectUseCase,
  reorderPortfolioProjectsUseCase,
  updatePortfolioHeaderUseCase,
  deletePortfolioProjectUseCase
} from '../../application/useCases/managePortfolioUseCases.js'
import { FirestorePortfolioRepository } from '../../infrastructure/firebase/FirestorePortfolioRepository.js'

const LOCAL_STORAGE_DELETED_PROJECTS_KEY = 'epic_deleted_default_projects_v1'
const LOCAL_STORAGE_PROJECTS_KEY = 'epic_portfolio_projects_v1'
const LOCAL_STORAGE_KPIS_KEY = 'epic_portfolio_kpis_v1'
const LOCAL_STORAGE_HEADER_KEY = 'epic_portfolio_header_v1'

const DEFAULT_PORTFOLIO_KPIS = [
  {
    id: 'kpi-total-projects',
    label: 'Proyectos Activos',
    value: '5',
    subtitle: '100% operativos',
    valueTone: 'lime',
    iconTone: 'lime',
    icon: 'shapes',
    order: 0
  },
  {
    id: 'kpi-squads-salud',
    label: 'Por Definir',
    value: '0',
    subtitle: 'Por definir',
    valueTone: 'white',
    iconTone: 'blue',
    icon: 'pulse',
    order: 1
  },
  {
    id: 'kpi-sprints-progreso',
    label: 'Por Definir',
    value: '0',
    subtitle: 'Por definir',
    valueTone: 'white',
    iconTone: 'amber',
    icon: 'sprint',
    order: 2
  },
  {
    id: 'kpi-alertas-criticas',
    label: 'Por Definir',
    value: '0',
    subtitle: 'Por definir',
    valueTone: 'white',
    iconTone: 'rose',
    icon: 'bell',
    order: 3
  }
]

function readLocalProjects() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_PROJECTS_KEY)
    if (!raw) return null
    const list = JSON.parse(raw)
    return Array.isArray(list) && list.length > 0
      ? list.map((item) => createPortfolioProject(item))
      : null
  } catch {
    return null
  }
}

function writeLocalProjects(list) {
  try {
    localStorage.setItem(LOCAL_STORAGE_PROJECTS_KEY, JSON.stringify(list))
  } catch (e) {
    console.warn('Error guardando proyectos en localStorage:', e)
  }
}

function readLocalKpis() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KPIS_KEY)
    if (!raw) return null
    const list = JSON.parse(raw)
    if (Array.isArray(list) && list.length > 0) {
      return list.map((k) => {
        if (
          k.id === 'kpi-squads-salud' ||
          k.id === 'kpi-alertas-criticas' ||
          k.id === 'kpi-sprints-progreso'
        ) {
          return {
            ...k,
            label: 'Por Definir',
            value: '0',
            subtitle: 'Por definir',
            valueTone: 'white'
          }
        }
        return k
      })
    }
    return null
  } catch {
    return null
  }
}

function writeLocalKpis(list) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KPIS_KEY, JSON.stringify(list))
  } catch (e) {
    console.warn('Error guardando KPIs de portafolio en localStorage:', e)
  }
}

function readLocalHeader() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_HEADER_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeLocalHeader(headerObj) {
  try {
    localStorage.setItem(LOCAL_STORAGE_HEADER_KEY, JSON.stringify(headerObj))
  } catch (e) {
    console.warn('Error guardando cabecera de portafolio en localStorage:', e)
  }
}

function getDeletedDefaultProjectIds() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_DELETED_PROJECTS_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function addDeletedDefaultProjectId(id) {
  const list = getDeletedDefaultProjectIds()
  if (!list.includes(id)) {
    list.push(id)
    try {
      localStorage.setItem(LOCAL_STORAGE_DELETED_PROJECTS_KEY, JSON.stringify(list))
    } catch (e) {
      console.warn('Error guardando proyectos eliminados:', e)
    }
  }
}

function clearDeletedDefaultProjectIds() {
  try {
    localStorage.removeItem(LOCAL_STORAGE_DELETED_PROJECTS_KEY)
  } catch (e) {
    console.warn('Error limpiando proyectos eliminados:', e)
  }
}

export const usePortfolioStore = defineStore('portfolio', () => {
  const repository = new FirestorePortfolioRepository()

  const defaultHeader = {
    badge: 'SUITE DE INGENIERÍA & PRODUCTO',
    title: 'Portafolio',
    description:
      'Panel centralizado de monitoreo continuo, salud de desarrollo y acceso directo a dashboards por dominio técnico y producto corporativo.'
  }

  // 1. Hidratación inmediata anti-parpadeo desde LocalStorage o Valores por Defecto
  const cachedProjects = readLocalProjects()
  const deletedProjectIds = getDeletedDefaultProjectIds()
  const initialProjects = cachedProjects
    ? cachedProjects.filter((p) => !deletedProjectIds.includes(p.id))
    : DEFAULT_PORTFOLIO_PROJECTS.filter((p) => !deletedProjectIds.includes(p.id)).map((item) =>
      createPortfolioProject(item)
    )
  writeLocalProjects(initialProjects)

  const initialKpis = readLocalKpis() || [...DEFAULT_PORTFOLIO_KPIS]
  writeLocalKpis(initialKpis)

  const initialHeader = readLocalHeader() || defaultHeader
  writeLocalHeader(initialHeader)

  const header = ref(initialHeader)
  const projects = ref(sortPortfolioProjects(initialProjects))
  const kpis = ref(initialKpis)

  const menuItems = ref([
    { id: 'dashboard', label: 'Dashboard', icon: 'grid' },
    { id: 'areas', label: 'Áreas', icon: 'layers' },
    { id: 'users', label: 'Usuarios', icon: 'users' }
  ])

  // Inicializado en false porque ya contamos con proyectos e indicadores hidratados en 0ms
  const loading = ref(false)
  const error = ref(null)

  // ==========================================================================
  // SINCRONIZACIÓN EN TIEMPO REAL (onSnapshot) - PORTAFOLIO DE PROYECTOS
  // ==========================================================================
  let unsubscribeProjects = null

  function initRealtimeSubscription() {
    if (unsubscribeProjects) return

    // Solo activamos loading si no tenemos ningún proyecto cargado previamente
    if (!projects.value || projects.value.length === 0) {
      loading.value = true
    }
    error.value = null

    unsubscribeProjects = repository.subscribeToProjects(
      (remoteProjects, changes) => {
        loading.value = false
        error.value = null

        // 1. Manejo explícito e inmediato de eliminaciones remotas (change.type === 'removed')
        if (Array.isArray(changes)) {
          const removedIds = changes
            .filter((ch) => ch.type === 'removed')
            .map((ch) => ch.id)

          if (removedIds.length > 0) {
            projects.value = projects.value.filter((p) => !removedIds.includes(p.id))
          }
        }

        // 2. Normalización de proyectos vigentes en Cloud Firestore con ID secuencial de 3 dígitos
        let fallbackSeq = 1
        const normalizedProjects = (remoteProjects || [])
          .filter((item) => Boolean(item?.name))
          .map((item) => {
            try {
              const entity = createPortfolioProject(item)
              // Validar si el código no está en formato exacto de 3 dígitos
              const isThreeDigits = typeof entity.code === 'string' && /^\d{3}$/.test(entity.code.trim())
              if (!isThreeDigits && item.id) {
                const normalizedId = formatSequentialId(entity.code, fallbackSeq)
                repository.updateDashboardProject(item.id, { code: normalizedId }).catch((e) => {
                  console.warn('Error al normalizar ID secuencial:', e)
                })
                fallbackSeq++
                return createPortfolioProject({ ...item, code: normalizedId })
              }
              const match = String(entity.code).match(/\d+$/)
              if (match) {
                fallbackSeq = Math.max(fallbackSeq, parseInt(match[0], 10) + 1)
              } else {
                fallbackSeq++
              }
              return entity
            } catch (errParse) {
              console.warn('Ignorando proyecto con datos incompletos en Firestore:', errParse)
              return null
            }
          })
          .filter(Boolean)

        // 3. Deduplicación Estricta por ID único y nombre canónico mediante Map
        const projectMap = new Map()
        const seenNames = new Set()

        for (const item of normalizedProjects) {
          const lowerName = String(item.name || '').trim().toLowerCase()
          if (item.id && !projectMap.has(item.id) && !seenNames.has(lowerName)) {
            projectMap.set(item.id, item)
            seenNames.add(lowerName)
          }
        }

        // 4. Actualización incondicional reactiva en tiempo real (Cero duplicados y reflejo de bajas inmediato)
        projects.value = sortPortfolioProjects(Array.from(projectMap.values()))
        writeLocalProjects(projects.value)
      },
      (err) => {
        console.warn('Error en listener en tiempo real de proyectos:', err)
        unsubscribeProjects = null
        loading.value = false
        if (!projects.value || projects.value.length === 0) {
          error.value = 'Error al sincronizar proyectos en tiempo real.'
        }
      }
    )
  }

  // Autoinicio robusto de la suscripción al instanciar el store
  initRealtimeSubscription()

  async function fetchDashboardData() {
    initRealtimeSubscription()

    try {
      const [rawKpis, rawHeader] = await Promise.all([
        repository.getDashboardKPIs().catch(() => []),
        repository.getDashboardHeader().catch(() => null)
      ])

      if (Array.isArray(rawKpis) && rawKpis.length > 0) {
        const mapped = rawKpis.map((k) => {
          if (
          k.id === 'kpi-squads-salud' ||
          k.id === 'kpi-alertas-criticas' ||
          k.id === 'kpi-sprints-progreso'
        ) {
            return {
              ...k,
              label: 'Por Definir',
              value: '0',
              subtitle: 'Por definir',
              valueTone: 'white'
            }
          }
          return k
        })
        kpis.value = mapped.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        writeLocalKpis(kpis.value)
      }
      if (rawHeader) {
        header.value = {
          ...header.value,
          ...rawHeader
        }
        writeLocalHeader(header.value)
      }
    } catch (err) {
      console.warn('Error al cargar KPIs o cabecera del portafolio:', err)
    }
  }

  async function updateHeaderTitle(newTitle) {
    const cleanTitle = String(newTitle ?? '').trim()
    if (!cleanTitle) return

    error.value = null
    try {
      const savedHeader = await updatePortfolioHeaderUseCase(
        { ...header.value, title: cleanTitle },
        repository
      )
      header.value = { ...header.value, ...savedHeader }
      writeLocalHeader(header.value)
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Error al actualizar título.'
    }
  }

  async function updateHeaderDescription(newDescription) {
    const cleanDescription = String(newDescription ?? '').trim()
    if (!cleanDescription) return

    error.value = null
    try {
      const savedHeader = await updatePortfolioHeaderUseCase(
        { ...header.value, description: cleanDescription },
        repository
      )
      header.value = { ...header.value, ...savedHeader }
      writeLocalHeader(header.value)
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Error al actualizar descripción.'
    }
  }

  async function createProject(payload) {
    error.value = null

    const cleanName = String(payload?.name || '').trim()
    if (!cleanName) {
      const msg = 'El nombre del proyecto es obligatorio.'
      error.value = msg
      throw new Error(msg)
    }

    const isDuplicate = projects.value.some(
      (p) => p.name.trim().toLowerCase() === cleanName.toLowerCase()
    )
    if (isDuplicate) {
      const msg = `Ya existe un proyecto con el nombre «${cleanName}». No se permiten nombres duplicados.`
      error.value = msg
      throw new Error(msg)
    }

    try {
      const maxIndex = projects.value.reduce((max, item, idx) => {
        const current = typeof item.sortIndex === 'number' ? item.sortIndex : idx
        return Math.max(max, current)
      }, -1)

      const created = await createPortfolioProjectUseCase(
        {
          ...payload,
          name: cleanName,
          sortIndex: typeof payload.sortIndex === 'number' ? payload.sortIndex : maxIndex + 1
        },
        repository
      )

      // Inserción / actualización segura que previene duplicados en caso de carrera con onSnapshot
      const existingIdx = projects.value.findIndex(
        (p) => p.id === created.id || p.name.trim().toLowerCase() === cleanName.toLowerCase()
      )
      if (existingIdx !== -1) {
        projects.value[existingIdx] = created
        projects.value = sortPortfolioProjects([...projects.value])
      } else {
        projects.value = sortPortfolioProjects([...projects.value, created])
      }
      writeLocalProjects(projects.value)
      return created
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Error al crear proyecto.'
      throw err
    }
  }

  async function updateProject(payload) {
    error.value = null

    const cleanName = String(payload?.name || '').trim()
    if (!cleanName) {
      const msg = 'El nombre del proyecto es obligatorio.'
      error.value = msg
      throw new Error(msg)
    }

    const isDuplicate = projects.value.some(
      (p) => p.id !== payload.id && p.name.trim().toLowerCase() === cleanName.toLowerCase()
    )
    if (isDuplicate) {
      const msg = `Ya existe otro proyecto con el nombre «${cleanName}». No se permiten nombres duplicados.`
      error.value = msg
      throw new Error(msg)
    }

    try {
      const current = projects.value.find((item) => item.id === payload.id)
      const updated = await updatePortfolioProjectUseCase(
        { ...current, ...payload, name: cleanName },
        repository
      )

      projects.value = sortPortfolioProjects(
        projects.value.map((item) => (item.id === updated.id ? updated : item))
      )
      writeLocalProjects(projects.value)
      return updated
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Error al actualizar proyecto.'
      throw err
    }
  }

  async function reorderProjects(reorderedProjects = []) {
    error.value = null
    const previousSnapshot = [...projects.value]

    projects.value = reorderedProjects.map((project, index) => ({
      ...project,
      sortIndex: index
    }))

    try {
      const persisted = await reorderPortfolioProjectsUseCase(projects.value, repository)
      projects.value = persisted
      writeLocalProjects(projects.value)
    } catch (err) {
      projects.value = previousSnapshot
      error.value = err instanceof Error ? err.message : 'Error al reordenar proyectos.'
    }
  }

  async function deleteProject(projectId, adminOverride = false) {
    error.value = null
    try {
      addDeletedDefaultProjectId(projectId)
      // 1. Eliminación optimista en el estado local
      projects.value = projects.value.filter((item) => item.id !== projectId)
      writeLocalProjects(projects.value)

      // 2. Eliminación centralizada en Cloud Firestore (fuente central de verdad)
      const removedId = await deletePortfolioProjectUseCase(projectId, adminOverride, repository)
      return removedId
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Error al eliminar proyecto.'
      throw err
    }
  }

  async function restoreDefaultPortfolio() {
    error.value = null
    loading.value = true
    try {
      clearDeletedDefaultProjectIds()
      localStorage.removeItem(LOCAL_STORAGE_PROJECTS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_KPIS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_HEADER_KEY)
      const restored = await repository.restoreDefaultPortfolio()
      if (restored && Array.isArray(restored) && restored.length > 0) {
        projects.value = sortPortfolioProjects(restored.map((p) => createPortfolioProject(p)))
        writeLocalProjects(projects.value)
      }
      kpis.value = [...DEFAULT_PORTFOLIO_KPIS]
      writeLocalKpis(kpis.value)
      return restored
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Error al restaurar portafolio base.'
      throw err
    } finally {
      loading.value = false
    }
  }

  function unsubscribeRealtimeProjects(force = false) {
    if (force && unsubscribeProjects) {
      unsubscribeProjects()
      unsubscribeProjects = null
    }
  }

  return {
    header,
    projects,
    kpis,
    menuItems,
    loading,
    error,
    fetchDashboardData,
    initRealtimeSubscription,
    unsubscribeRealtimeProjects,
    updateHeaderTitle,
    updateHeaderDescription,
    createProject,
    updateProject,
    reorderProjects,
    deleteProject,
    restoreDefaultPortfolio
  }
})
