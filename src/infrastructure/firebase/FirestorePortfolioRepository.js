/**
 * ============================================================================
 * Repositorio de Persistencia: FirestorePortfolioRepository.js
 * Capa: Infrastructure / Firebase
 * Descripción:
 *   Fuente de verdad conectada exclusivamente a Cloud Firestore.
 *   - Colección `squads`: almacena de forma independiente los proyectos del Portafolio.
 *   - Colección `areas`: almacena de forma 100% independiente las células de ingeniería.
 *   - Documento `portfolio_settings/areas_kpis`: persiste la personalización de los 4 KPIs.
 * ============================================================================
 */

import {
  collection,
  doc,
  getDocs,
  getDoc,
  addDoc,
  setDoc,
  deleteDoc,
  writeBatch,
  onSnapshot
} from 'firebase/firestore'
import {
  db,
  resolveFirestoreDb,
  resolveFirestoreCollectionName
} from './config.js'

function getFirestoreInstance() {
  return resolveFirestoreDb() || db || null
}
import {
  normalizePortfolioDevelopers,
  resolveAreaCategory,
  DEFAULT_AREA_SLUGS,
  DEFAULT_AREA_NAMES,
  DEFAULT_PORTFOLIO_PROJECTS,
  DEFAULT_PROJECT_SLUGS,
  DEFAULT_PROJECT_NAMES,
  formatSequentialId,
  normalizeProjectSemanticKey
} from '../../domain/entities/Portfolio.js'
import { sprintFromFirestore } from '../../domain/entities/Sprint.js'
import { isProtectedUserIdentity } from '../../domain/entities/User.js'

const SQUADS_COLLECTION = resolveFirestoreCollectionName('squads')
const AREAS_COLLECTION = resolveFirestoreCollectionName('areas')
const KPIS_COLLECTION = resolveFirestoreCollectionName('portfolio_kpis')
const SETTINGS_COLLECTION = resolveFirestoreCollectionName('portfolio_settings')
const USERS_COLLECTION = resolveFirestoreCollectionName('users')
const ROLES_COLLECTION = resolveFirestoreCollectionName('user_roles')
const REGISTRY_USERS_COLLECTION = 'epic_users_registry'
const SPRINTS_COLLECTION = resolveFirestoreCollectionName('sprints')
const HEADER_DOC_ID = 'header'
const AREAS_KPIS_DOC_ID = 'areas_kpis'

/**
 * Colecciones de identidad, cuentas registradas y permisos estrictamente INMUTABLES
 * ante cualquier acción de `Purgar Data` o barrido por lotes.
 */
export const PROTECTED_IDENTITY_COLLECTIONS = Object.freeze(
  new Set([
    REGISTRY_USERS_COLLECTION,
    'registered_users',
    'auth_users',
    'user_roles',
    ROLES_COLLECTION,
    'roles'
  ])
)

/**
 * 5 Células iniciales oficiales obligatorias (Backend, Blockchain, Mobile, Web, QA).
 * Todas se inicializan sin líder técnico ni desarrolladores asignados (se vinculan desde Usuarios).
 */
const SEED_AREAS = [
  {
    id: 'area-backend-core',
    name: 'Backend Core',
    category: 'backend',
    tag: 'BACKEND CORE',
    techLead: 'Sin asignar',
    techLeadRole: '',
    icon: 'code',
    accent: 'lime',
    active: true,
    developers: [],
    sortIndex: 0,
    isDefault: true
  },
  {
    id: 'area-blockchain',
    name: 'Blockchain',
    category: 'blockchain',
    tag: 'BLOCKCHAIN',
    techLead: 'Sin asignar',
    techLeadRole: '',
    icon: 'blocks',
    accent: 'blue',
    active: true,
    developers: [],
    sortIndex: 1,
    isDefault: true
  },
  {
    id: 'area-mobile-app',
    name: 'Mobile App',
    category: 'mobile',
    tag: 'MOBILE APP',
    techLead: 'Sin asignar',
    techLeadRole: '',
    icon: 'mobile',
    accent: 'blue',
    active: true,
    developers: [],
    sortIndex: 2,
    isDefault: true
  },
  {
    id: 'area-app-web',
    name: 'Web App',
    category: 'web',
    tag: 'FRONTEND WEB',
    techLead: 'Sin asignar',
    techLeadRole: '',
    icon: 'monitor',
    accent: 'blue',
    active: true,
    developers: [],
    sortIndex: 3,
    isDefault: true
  },
  {
    id: 'area-qa',
    name: 'QA',
    category: 'qa',
    tag: 'QA & TESTING',
    techLead: 'Sin asignar',
    techLeadRole: '',
    icon: 'flask',
    accent: 'emerald',
    active: true,
    developers: [],
    sortIndex: 4,
    isDefault: true
  },
  {
    id: 'area-infra-devops',
    name: 'Infraestructura & DevOps',
    category: 'devops',
    tag: 'INFRAESTRUCTURA & DEVOPS',
    description: 'INFRAESTRUCTURA & DEVOPS',
    code: 'INFRAESTRUCTURA & DEVOPS',
    techLead: 'Sin asignar',
    techLeadRole: '',
    icon: 'cloud',
    accent: 'purple',
    active: true,
    developers: [],
    sortIndex: 5,
    isDefault: true
  }
]

function serializeDevelopersForFirestore(rawDevelopers) {
  return normalizePortfolioDevelopers(rawDevelopers).map((dev) => ({
    id: String(dev.id),
    name: String(dev.name),
    initials: String(dev.initials),
    ...(dev.role ? { role: String(dev.role) } : {}),
    ...(dev.avatar ? { avatar: String(dev.avatar) } : {}),
    ...(dev.avatarUrl ? { avatarUrl: String(dev.avatarUrl) } : {}),
    ...(typeof dev.isApprover === 'boolean' ? { isApprover: dev.isApprover } : {}),
    ...(typeof dev.isQaCertifier === 'boolean' ? { isQaCertifier: dev.isQaCertifier } : {})
  }))
}

const FALLBACK_AREA_NAMES_BY_SLUG = {
  'area-backend-core': 'Backend Core',
  'area-blockchain': 'Blockchain',
  'area-mobile-app': 'Mobile App',
  'area-app-web': 'Web App',
  'area-qa': 'QA',
  'area-infra-devops': 'Infraestructura & DevOps'
}

function mapAreaDocToItem(id, data = {}) {
  const rawName = String(data.name ?? data.code ?? '').trim()
  const resolvedName = rawName || FALLBACK_AREA_NAMES_BY_SLUG[id] || ''

  // Descartar registros vacíos o corruptos que carezcan de nombre válido
  if (!resolvedName) {
    return null
  }

  const category = resolveAreaCategory({ ...data, name: resolvedName })
  const hasSortIndex =
    data.sortIndex !== undefined &&
    data.sortIndex !== null &&
    data.sortIndex !== '' &&
    Number.isFinite(Number(data.sortIndex))

  const isDefault =
    data.isDefault === true ||
    DEFAULT_AREA_SLUGS.includes(id) ||
    DEFAULT_AREA_NAMES.includes(resolvedName.toLowerCase())

  const techLead = String(data.techLead ?? '').trim()
  const techLeadRole = String(data.techLeadRole ?? '').trim()

  return {
    id,
    name: resolvedName,
    category,
    tag: String(data.tag ?? data.description ?? '').trim(),
    description: String(data.tag ?? data.description ?? '').trim(),
    code: String(data.code ?? '').trim(),
    active: typeof data.active === 'boolean' ? data.active : true,
    techLead,
    techLeadRole,
    developers: Array.isArray(data.developers) ? serializeDevelopersForFirestore(data.developers) : [],
    icon: data.icon || 'server',
    accent: data.accent || 'lime',
    sortIndex: hasSortIndex ? Number(data.sortIndex) : null,
    isDefault
  }
}

function mapSquadDocToPortfolioItem(id, data = {}) {
  const resolvedId = String(id || data?.id || '').trim()
  const subtitle = data.tag ?? data.description ?? ''
  const hasSortIndex =
    data.sortIndex !== undefined &&
    data.sortIndex !== null &&
    data.sortIndex !== '' &&
    Number.isFinite(Number(data.sortIndex))

  const cleanName = String(data.name ?? data.code ?? '').trim()
  const isDefault =
    data.isDefault === true ||
    DEFAULT_PROJECT_SLUGS.includes(resolvedId) ||
    DEFAULT_PROJECT_NAMES.includes(cleanName.toLowerCase())

  return {
    id: resolvedId,
    name: cleanName,
    description: String(subtitle).trim(),
    tag: String(subtitle).trim(),
    code: formatSequentialId(data.code) || '001',
    active: typeof data.active === 'boolean' ? data.active : true,
    icon: data.icon || 'server',
    accent: data.accent || 'lime',
    sortIndex: hasSortIndex ? Number(data.sortIndex) : null,
    isDefault
  }
}

export class FirestorePortfolioRepository {
  // ==========================================================================
  // 1. GESTIÓN DE ÁREAS (COLECCIÓN INDEPENDIENTE: `areas`)
  // ==========================================================================

  /**
   * Suscripción reactiva en tiempo real (onSnapshot) a la colección `areas`.
   * Permite sincronización bidireccional instantánea entre dispositivos (móvil y web).
   *
   * @param {Function} onUpdate Callback que recibe la lista de áreas normalizadas
   * @param {Function} [onError] Callback opcional en caso de error de red
   * @returns {Function} Función para cancelar la suscripción (unsubscribe)
   */
  subscribeToAreas(onUpdate, onError) {
    const activeDb = getFirestoreInstance()
    if (!activeDb) {
      if (typeof onError === 'function') {
        onError(new Error('Firestore no está configurado en el ambiente actual.'))
      }
      return () => { }
    }
    const colRef = collection(activeDb, AREAS_COLLECTION)

    return onSnapshot(
      colRef,
      (snapshot) => {
        if (snapshot.empty) {
          this.seedDefaultAreas().catch((err) => {
            console.warn('Error al sembrar áreas predeterminadas:', err)
          })
          onUpdate(SEED_AREAS.map((item) => mapAreaDocToItem(item.id, item)).filter(Boolean))
          return
        }

        const items = snapshot.docs
          .map((docSnap) => mapAreaDocToItem(docSnap.id, docSnap.data()))
          .filter(Boolean)

        onUpdate(items)
      },
      (error) => {
        console.warn('Error en listener onSnapshot de Firestore (areas):', error)
        if (typeof onError === 'function') {
          onError(error)
        }
      }
    )
  }

  /**
   * Siembra atómica en Firestore de las 5 células base oficiales.
   */
  async seedDefaultAreas() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return
    for (const item of SEED_AREAS) {
      const targetId = item.id
      const docRef = doc(activeDb, AREAS_COLLECTION, targetId)
      await setDoc(docRef, item, { merge: true })
    }
  }

  /**
   * Consulta las células de la colección `areas`. Si está vacía, realiza un seed inicial.
   */
  async getAreas() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) {
      return SEED_AREAS.map((item) => mapAreaDocToItem(item.id, item)).filter(Boolean)
    }
    const snapshot = await getDocs(collection(activeDb, AREAS_COLLECTION))
    if (snapshot.empty) {
      await this.seedDefaultAreas()
      return SEED_AREAS.map((item) => mapAreaDocToItem(item.id, item)).filter(Boolean)
    }

    return snapshot.docs
      .map((docSnap) => mapAreaDocToItem(docSnap.id, docSnap.data()))
      .filter(Boolean)
  }

  /**
   * Crea un área nueva en la colección `areas` de Firestore utilizando el ID de la entidad.
   */
  async createArea(payload) {
    const category = resolveAreaCategory(payload)
    const isDefault = payload.isDefault === true

    const firestoreDoc = {
      name: String(payload.name ?? '').trim(),
      category,
      tag: String(payload.tag ?? payload.description ?? '').trim(),
      code: String(payload.code ?? `AREA-${Date.now().toString().slice(-4)}`).trim(),
      active: typeof payload.active === 'boolean' ? payload.active : true,
      techLead: String(payload.techLead ?? '').trim(),
      techLeadRole: String(payload.techLeadRole ?? '').trim(),
      developers: serializeDevelopersForFirestore(payload.developers),
      icon: payload.icon || 'server',
      accent: payload.accent || 'lime',
      isDefault
    }

    if (typeof payload.sortIndex === 'number' && Number.isFinite(payload.sortIndex)) {
      firestoreDoc.sortIndex = payload.sortIndex
    }

    const targetId = String(payload.id || `area-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
    const activeDb = getFirestoreInstance()
    if (activeDb) {
      const docRef = doc(activeDb, AREAS_COLLECTION, targetId)
      await setDoc(docRef, firestoreDoc, { merge: true })
    }
    return mapAreaDocToItem(targetId, firestoreDoc)
  }

  /**
   * Actualiza un área en la colección `areas` de Firestore de forma quirúrgica
   * preservando todos los campos no especificados en el payload.
   */
  async updateArea(areaId, payload) {
    const firestoreUpdate = {}

    if (payload.name !== undefined && String(payload.name).trim() !== '') {
      firestoreUpdate.name = String(payload.name).trim()
      firestoreUpdate.category = payload.category || resolveAreaCategory(payload)
    } else if (payload.category !== undefined) {
      firestoreUpdate.category = payload.category
    }

    if (payload.tag !== undefined || payload.description !== undefined) {
      const cleanTag = String(payload.tag ?? payload.description ?? '').trim()
      firestoreUpdate.tag = cleanTag
      firestoreUpdate.description = cleanTag
    }
    if (payload.icon !== undefined) {
      firestoreUpdate.icon = payload.icon
    }
    if (payload.accent !== undefined) {
      firestoreUpdate.accent = payload.accent
    }
    if (typeof payload.active === 'boolean') {
      firestoreUpdate.active = payload.active
    }
    if (payload.techLead !== undefined) {
      firestoreUpdate.techLead = String(payload.techLead).trim()
    }
    if (payload.techLeadRole !== undefined) {
      firestoreUpdate.techLeadRole = String(payload.techLeadRole).trim()
    }
    if (payload.developers !== undefined) {
      firestoreUpdate.developers = serializeDevelopersForFirestore(payload.developers)
    }
    if (typeof payload.sortIndex === 'number' && Number.isFinite(payload.sortIndex)) {
      firestoreUpdate.sortIndex = payload.sortIndex
    }
    if (typeof payload.isDefault === 'boolean') {
      firestoreUpdate.isDefault = payload.isDefault
    }

    const cleanAreaId = String(areaId ?? '').trim()
    const activeDb = getFirestoreInstance()
    if (activeDb && cleanAreaId) {
      const docRef = doc(activeDb, AREAS_COLLECTION, cleanAreaId)
      await setDoc(docRef, firestoreUpdate, { merge: true })
    }

    return mapAreaDocToItem(cleanAreaId, {
      ...payload,
      ...firestoreUpdate
    })
  }

  /**
   * Reordena las áreas actualizando `sortIndex` en Firestore por lote atómico.
   */
  async updateAreasSortOrder(orderedAreas = []) {
    if (orderedAreas.length === 0) return
    const activeDb = getFirestoreInstance()
    if (!activeDb) return

    const batch = writeBatch(activeDb)
    orderedAreas.forEach((item, index) => {
      if (!item?.id) return
      const sortIndex = typeof item.sortIndex === 'number' ? item.sortIndex : index
      const docRef = doc(activeDb, AREAS_COLLECTION, String(item.id))
      batch.set(docRef, { sortIndex }, { merge: true })
    })

    await batch.commit()
  }

  /**
   * Elimina permanentemente un área de la colección `areas`.
   * Bloquea la eliminación si se trata de una de las 5 áreas predeterminadas salvo autorización de admin.
   */
  async deleteArea(areaId, adminOverride = false) {
    const cleanId = String(areaId ?? '').trim()
    if (!cleanId) return null

    if (DEFAULT_AREA_SLUGS.includes(cleanId) && !adminOverride) {
      throw new Error('Área predeterminada no se puede borrar sin autorización de Administrador')
    }

    const activeDb = getFirestoreInstance()
    if (!activeDb) return cleanId

    const docRef = doc(activeDb, AREAS_COLLECTION, cleanId)
    await deleteDoc(docRef)
    return cleanId
  }

  /**
   * Limpia en Firestore todos los desarrolladores cacheados en los documentos de `areas`
   * dejándolas en `0 miembros` durante `Refrescar Caché DEV`.
   */
  async clearAllAreasDevelopers() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return 0
    try {
      const snap = await getDocs(collection(activeDb, AREAS_COLLECTION))
      if (snap.empty) return 0
      const batch = writeBatch(activeDb)
      snap.docs.forEach((docSnap) => {
        batch.set(
          doc(activeDb, AREAS_COLLECTION, docSnap.id),
          {
            developers: [],
            techLead: 'Sin asignar',
            techLeadRole: ''
          },
          { merge: true }
        )
      })
      await batch.commit()
      return snap.size
    } catch (e) {
      console.warn('Error limpiando developers de areas en Firestore:', e)
      return 0
    }
  }

  /**
   * Restaura las células base canónicas en Cloud Firestore,
   * reinsertando únicamente los elementos faltantes y purgando duplicados innecesarios.
   */
  async restoreDefaultAreas() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return SEED_AREAS.map((a) => ({ ...a }))

    const snapshot = await getDocs(collection(activeDb, AREAS_COLLECTION))
    const existingDocs = snapshot.docs
    const batch = writeBatch(activeDb)

    for (const area of SEED_AREAS) {
      const targetKey = normalizeProjectSemanticKey(area.name)
      const exactDoc = existingDocs.find((d) => d.id === area.id)
      const matchingDocs = existingDocs.filter((d) => {
        const data = d.data()
        return d.id === area.id || normalizeProjectSemanticKey(data.name) === targetKey
      })

      const docRef = doc(activeDb, AREAS_COLLECTION, area.id)

      if (exactDoc) {
        batch.set(
          docRef,
          {
            active: true,
            isDefault: true,
            developers: [],
            techLead: 'Sin asignar',
            techLeadRole: ''
          },
          { merge: true }
        )
      } else {
        batch.set(
          docRef,
          {
            name: area.name,
            category: area.category,
            tag: area.tag,
            description: area.tag,
            code: area.tag,
            techLead: 'Sin asignar',
            techLeadRole: '',
            developers: [],
            icon: area.icon,
            accent: area.accent,
            active: true,
            sortIndex: area.sortIndex,
            isDefault: true
          },
          { merge: true }
        )
      }

      for (const match of matchingDocs) {
        if (match.id !== area.id) {
          batch.delete(match.ref)
        }
      }
    }

    const canonicalAreaIds = new Set(SEED_AREAS.map((a) => a.id))
    for (const existingDoc of existingDocs) {
      if (!canonicalAreaIds.has(existingDoc.id)) {
        batch.delete(existingDoc.ref)
      }
    }

    await batch.commit()
    return SEED_AREAS.map((a) => ({ ...a, developers: [] }))
  }

  // ==========================================================================
  // 2. CONFIGURACIÓN DE LOS 4 KPIS DE GESTIÓN DE ÁREAS
  // ==========================================================================

  async getAreasKpisSettings() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return null
    const docRef = doc(activeDb, SETTINGS_COLLECTION, AREAS_KPIS_DOC_ID)
    const snap = await getDoc(docRef)
    return snap.exists() ? snap.data().items || null : null
  }

  async saveAreasKpisSettings(kpisList = []) {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return kpisList
    const docRef = doc(activeDb, SETTINGS_COLLECTION, AREAS_KPIS_DOC_ID)
    await setDoc(docRef, { items: kpisList }, { merge: true })
    return kpisList
  }

  // ==========================================================================
  // 3. PORTAFOLIO DE PROYECTOS (COLECCIÓN INDEPENDIENTE: `squads`)
  // ==========================================================================

  /**
   * Siembra atómica en Cloud Firestore de los 5 proyectos semilla oficiales del portafolio.
   */
  async seedDefaultProjects() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) {
      return DEFAULT_PORTFOLIO_PROJECTS.map((item) => mapSquadDocToPortfolioItem(item.id, item))
    }
    try {
      const batch = writeBatch(activeDb)
      for (const project of DEFAULT_PORTFOLIO_PROJECTS) {
        const docRef = doc(activeDb, SQUADS_COLLECTION, project.id)
        batch.set(
          docRef,
          {
            name: project.name,
            tag: project.tag,
            description: project.description,
            code: project.code,
            active: true,
            icon: project.icon,
            accent: project.accent,
            sortIndex: project.sortIndex,
            isDefault: true
          },
          { merge: true }
        )
      }
      await batch.commit()
    } catch (err) {
      console.warn('Error al auto-sembrar proyectos predeterminados en Firestore:', err)
    }
    return DEFAULT_PORTFOLIO_PROJECTS.map((item) => mapSquadDocToPortfolioItem(item.id, item))
  }

  /**
   * Siembra atómica en Cloud Firestore de proyectos semilla faltantes.
   */
  async seedMissingDefaultProjects(missingProjects = []) {
    if (!Array.isArray(missingProjects) || missingProjects.length === 0) return []
    const activeDb = getFirestoreInstance()
    if (!activeDb) {
      return missingProjects.map((item) => mapSquadDocToPortfolioItem(item.id, item))
    }

    try {
      const batch = writeBatch(activeDb)
      for (const project of missingProjects) {
        const docRef = doc(activeDb, SQUADS_COLLECTION, project.id)
        batch.set(
          docRef,
          {
            name: project.name,
            tag: project.tag,
            description: project.description,
            code: project.code,
            active: true,
            icon: project.icon,
            accent: project.accent,
            sortIndex: project.sortIndex,
            isDefault: true
          },
          { merge: true }
        )
      }
      await batch.commit()
    } catch (err) {
      console.warn('Error al sembrar proyectos semilla faltantes en Firestore:', err)
    }

    return missingProjects.map((item) => mapSquadDocToPortfolioItem(item.id, item))
  }

  subscribeToProjects(onUpdate, onError) {
    const activeDb = getFirestoreInstance()
    if (!activeDb) {
      const fallbackItems = DEFAULT_PORTFOLIO_PROJECTS.map((item) =>
        mapSquadDocToPortfolioItem(item.id, item)
      )
      onUpdate(fallbackItems, [])
      if (typeof onError === 'function') {
        onError(new Error('Firestore no está configurado en el ambiente actual.'))
      }
      return () => { }
    }
    const colRef = collection(activeDb, SQUADS_COLLECTION)

    return onSnapshot(
      colRef,
      (snapshot) => {
        // 1. Colección completamente vacía en Firestore (0 documentos)
        if (snapshot.empty || snapshot.docs.length === 0) {
          this.seedDefaultProjects().catch((err) => {
            console.warn('Error al auto-sembrar proyectos predeterminados en Firestore:', err)
          })
          const seedItems = DEFAULT_PORTFOLIO_PROJECTS.map((item) =>
            mapSquadDocToPortfolioItem(item.id, item)
          )
          const seedChanges = seedItems.map((p) => ({
            type: 'added',
            id: p.id,
            data: p
          }))
          onUpdate(seedItems, seedChanges)
          return
        }

        let items = snapshot.docs
          .map((docSnap) => mapSquadDocToPortfolioItem(docSnap.id, docSnap.data()))
          .filter((item) => item && Boolean(item.name))

        // Si los documentos encontrados estaban corruptos o sin nombre
        if (items.length === 0) {
          this.seedDefaultProjects().catch((err) => {
            console.warn('Error al auto-sembrar proyectos predeterminados en Firestore:', err)
          })
          const seedItems = DEFAULT_PORTFOLIO_PROJECTS.map((item) =>
            mapSquadDocToPortfolioItem(item.id, item)
          )
          onUpdate(seedItems, [])
          return
        }

        // 2. Garantizar que los 5 proyectos semilla base siempre estén presentes y activos
        const existingIds = new Set(items.map((i) => i.id))
        const existingKeys = new Set(items.map((i) => normalizeProjectSemanticKey(i.name)))

        const missingSeeds = DEFAULT_PORTFOLIO_PROJECTS.filter((seed) => {
          const seedKey = normalizeProjectSemanticKey(seed.name)
          return !existingIds.has(seed.id) && !existingKeys.has(seedKey)
        })

        if (missingSeeds.length > 0) {
          this.seedMissingDefaultProjects(missingSeeds).catch((err) => {
            console.warn('Error al sembrar proyectos semilla faltantes en Firestore:', err)
          })
          const missingMapped = missingSeeds.map((p) =>
            mapSquadDocToPortfolioItem(p.id, p)
          )
          items = [...items, ...missingMapped]
        }

        const changes = snapshot.docChanges().map((change) => ({
          type: change.type,
          id: change.doc.id,
          data: mapSquadDocToPortfolioItem(change.doc.id, change.doc.data())
        }))

        onUpdate(items, changes)
      },
      (error) => {
        console.warn('Error en listener onSnapshot de Firestore (squads):', error)
        // Fallback de resiliencia: si Firestore falla, nunca dejar vacía la interfaz
        const fallbackItems = DEFAULT_PORTFOLIO_PROJECTS.map((item) =>
          mapSquadDocToPortfolioItem(item.id, item)
        )
        onUpdate(fallbackItems, [])
        if (typeof onError === 'function') {
          onError(error)
        }
      }
    )
  }

  async getDashboardProjects() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) {
      return DEFAULT_PORTFOLIO_PROJECTS.map((item) =>
        mapSquadDocToPortfolioItem(item.id, item)
      )
    }

    try {
      const snapshot = await getDocs(collection(activeDb, SQUADS_COLLECTION))
      if (snapshot.empty || snapshot.docs.length === 0) {
        await this.seedDefaultProjects()
        return DEFAULT_PORTFOLIO_PROJECTS.map((item) =>
          mapSquadDocToPortfolioItem(item.id, item)
        )
      }

      let items = snapshot.docs
        .map((docSnap) => mapSquadDocToPortfolioItem(docSnap.id, docSnap.data()))
        .filter((item) => item && Boolean(item.name))

      if (items.length === 0) {
        await this.seedDefaultProjects()
        return DEFAULT_PORTFOLIO_PROJECTS.map((item) =>
          mapSquadDocToPortfolioItem(item.id, item)
        )
      }

      const existingIds = new Set(items.map((i) => i.id))
      const existingKeys = new Set(items.map((i) => normalizeProjectSemanticKey(i.name)))

      const missingSeeds = DEFAULT_PORTFOLIO_PROJECTS.filter((seed) => {
        const seedKey = normalizeProjectSemanticKey(seed.name)
        return !existingIds.has(seed.id) && !existingKeys.has(seedKey)
      })

      if (missingSeeds.length > 0) {
        await this.seedMissingDefaultProjects(missingSeeds)
        const missingMapped = missingSeeds.map((p) =>
          mapSquadDocToPortfolioItem(p.id, p)
        )
        items = [...items, ...missingMapped]
      }

      return items
    } catch (err) {
      console.warn('Error al consultar proyectos en Firestore:', err)
      return DEFAULT_PORTFOLIO_PROJECTS.map((item) =>
        mapSquadDocToPortfolioItem(item.id, item)
      )
    }
  }

  async createDashboardProject(projectPayload) {
    const cleanSubtitle =
      projectPayload.description === 'Sin descripción'
        ? ''
        : String(projectPayload.description ?? projectPayload.tag ?? '').trim()

    const firestoreDoc = {
      name: String(projectPayload.name ?? '').trim(),
      tag: cleanSubtitle,
      code: formatSequentialId(projectPayload.code) || '001',
      active:
        typeof projectPayload.active === 'boolean' ? projectPayload.active : true,
      icon: projectPayload.icon || 'server',
      accent: projectPayload.accent || 'lime',
      isDefault: typeof projectPayload.isDefault === 'boolean' ? projectPayload.isDefault : false
    }

    if (
      typeof projectPayload.sortIndex === 'number' &&
      Number.isFinite(projectPayload.sortIndex)
    ) {
      firestoreDoc.sortIndex = projectPayload.sortIndex
    }

    const rawProvidedId = String(projectPayload?.id ?? '').trim()
    const activeDb = getFirestoreInstance()
    if (!activeDb) {
      const localId =
        rawProvidedId || `squad-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      return mapSquadDocToPortfolioItem(localId, { ...firestoreDoc, id: localId })
    }

    const docRef = rawProvidedId
      ? doc(activeDb, SQUADS_COLLECTION, rawProvidedId)
      : doc(collection(activeDb, SQUADS_COLLECTION))
    const resolvedId = String(
      docRef.id || `squad-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    ).trim()
    const persistedDoc = {
      ...firestoreDoc,
      id: resolvedId
    }
    await setDoc(docRef, persistedDoc, { merge: true })
    return mapSquadDocToPortfolioItem(resolvedId, persistedDoc)
  }

  async updateDashboardProject(projectId, projectPayload) {
    const firestoreUpdate = {}

    if (projectPayload.name !== undefined && String(projectPayload.name).trim() !== '') {
      firestoreUpdate.name = String(projectPayload.name).trim()
    }

    if (projectPayload.description !== undefined || projectPayload.tag !== undefined) {
      const cleanSubtitle =
        projectPayload.description === 'Sin descripción'
          ? ''
          : String(projectPayload.description ?? projectPayload.tag ?? '').trim()
      firestoreUpdate.tag = cleanSubtitle
      firestoreUpdate.description = cleanSubtitle
    }

    if (projectPayload.code !== undefined) {
      firestoreUpdate.code = formatSequentialId(projectPayload.code) || '001'
    }

    if (projectPayload.accent !== undefined) {
      firestoreUpdate.accent = projectPayload.accent
    }
    if (projectPayload.icon !== undefined) {
      firestoreUpdate.icon = projectPayload.icon
    }
    if (typeof projectPayload.active === 'boolean') {
      firestoreUpdate.active = projectPayload.active
    }
    if (
      typeof projectPayload.sortIndex === 'number' &&
      Number.isFinite(projectPayload.sortIndex)
    ) {
      firestoreUpdate.sortIndex = projectPayload.sortIndex
    }
    if (typeof projectPayload.isDefault === 'boolean') {
      firestoreUpdate.isDefault = projectPayload.isDefault
    }

    const cleanProjId = String(projectId ?? '').trim()
    const activeDb = getFirestoreInstance()
    if (activeDb && cleanProjId) {
      const docRef = doc(activeDb, SQUADS_COLLECTION, cleanProjId)
      await setDoc(docRef, firestoreUpdate, { merge: true })
    }

    return mapSquadDocToPortfolioItem(cleanProjId, {
      ...projectPayload,
      ...firestoreUpdate
    })
  }

  async updateProjectsSortOrder(orderedItems = []) {
    if (orderedItems.length === 0) return
    const activeDb = getFirestoreInstance()
    if (!activeDb) return

    const batch = writeBatch(activeDb)
    orderedItems.forEach((item, index) => {
      if (!item?.id) return
      const sortIndex =
        typeof item.sortIndex === 'number' ? item.sortIndex : index
      const docRef = doc(activeDb, SQUADS_COLLECTION, String(item.id))
      batch.set(docRef, { sortIndex }, { merge: true })
    })

    await batch.commit()
  }

  async deleteDashboardProject(projectId, adminOverride = false) {
    const cleanId = String(projectId ?? '').trim()
    if (!cleanId) return null

    if (DEFAULT_PROJECT_SLUGS.includes(cleanId) && !adminOverride) {
      throw new Error('Proyecto predeterminado no se puede borrar sin autorización de Administrador')
    }

    const activeDb = getFirestoreInstance()
    if (!activeDb) return cleanId

    const docRef = doc(activeDb, SQUADS_COLLECTION, cleanId)
    await deleteDoc(docRef)
    return cleanId
  }

  async restoreDefaultPortfolio() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return DEFAULT_PORTFOLIO_PROJECTS.map((p) => ({ ...p }))

    const snapshot = await getDocs(collection(activeDb, SQUADS_COLLECTION))
    const existingDocs = snapshot.docs
    const batch = writeBatch(activeDb)

    const canonicalIds = DEFAULT_PORTFOLIO_PROJECTS.map((p) => p.id)
    const baseSemanticKeys = DEFAULT_PORTFOLIO_PROJECTS.map((p) =>
      normalizeProjectSemanticKey(p.name)
    )

    const obsoleteSlugs = [
      'squad-atc',
      'squad-capacitacion',
      'squad-incidentes',
      'squad-qa-testing',
      'squad-infra-devops'
    ]
    const obsoleteSemanticKeys = ['atc', 'capacitacion', 'incidentes', 'qa', 'devops']

    for (const docSnap of existingDocs) {
      const docId = docSnap.id
      const data = docSnap.data()
      const key = normalizeProjectSemanticKey(data.name)

      const isObsolete =
        obsoleteSlugs.includes(docId) ||
        obsoleteSemanticKeys.includes(key)

      const isCanonicalBase = canonicalIds.includes(docId)
      const matchesBaseKey = baseSemanticKeys.includes(key)

      if (isObsolete) {
        batch.delete(docSnap.ref)
      } else if (matchesBaseKey && !isCanonicalBase) {
        batch.delete(docSnap.ref)
      }
    }

    for (const project of DEFAULT_PORTFOLIO_PROJECTS) {
      const docRef = doc(activeDb, SQUADS_COLLECTION, project.id)
      batch.set(
        docRef,
        {
          name: project.name,
          tag: project.tag,
          description: project.description,
          code: project.code,
          active: true,
          icon: project.icon,
          accent: project.accent,
          sortIndex: project.sortIndex,
          isDefault: true
        },
        { merge: true }
      )
    }

    await batch.commit()
    return DEFAULT_PORTFOLIO_PROJECTS.map((p) => ({ ...p }))
  }

  async getDashboardKPIs() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return []
    const snapshot = await getDocs(collection(activeDb, KPIS_COLLECTION))
    if (snapshot.empty) return []

    return snapshot.docs.map((docSnap) => ({
      id: docSnap.id,
      ...docSnap.data()
    }))
  }

  async getDashboardHeader() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return null
    const docRef = doc(activeDb, SETTINGS_COLLECTION, HEADER_DOC_ID)
    const docSnap = await getDoc(docRef)
    return docSnap.exists() ? docSnap.data() : null
  }

  async saveDashboardHeader(headerPayload) {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return headerPayload
    const docRef = doc(activeDb, SETTINGS_COLLECTION, HEADER_DOC_ID)
    await setDoc(docRef, headerPayload, { merge: true })
    return headerPayload
  }

  // ==========================================================================
  // GESTIÓN DE USUARIOS Y ASIGNACIÓN DE ROLES (users & user_roles)
  // ==========================================================================

  /**
   * Suscripción en tiempo real a la colección de usuarios.
   * @param {Function} onUpdate
   * @param {Function} onError
   * @returns {Function} Unsubscribe
   */
  subscribeToUsers(onUpdate, onError) {
    const activeDb = getFirestoreInstance()
    if (!activeDb) {
      if (typeof onError === 'function') onError(new Error('Firestore no configurado.'))
      return () => { }
    }
    const colRef = collection(activeDb, USERS_COLLECTION)
    return onSnapshot(
      colRef,
      (snapshot) => {
        const users = []
        const adminDocRefs = []
        for (const docSnap of snapshot.docs) {
          const data = docSnap.data()
          const email = String(data?.email || '').trim().toLowerCase()
          const name = String(data?.name || '').trim().toLowerCase()
          if (
            email === 'admin' ||
            email === 'admin@epicapp.io' ||
            name === 'admin' ||
            name === 'admin@epicapp.io' ||
            docSnap.id === 'stealth-super-admin'
          ) {
            adminDocRefs.push(docSnap.ref)
          } else {
            users.push({
              id: docSnap.id,
              ...data
            })
          }
        }
        if (adminDocRefs.length > 0) {
          for (const dRef of adminDocRefs) {
            deleteDoc(dRef).catch(() => { })
          }
        }
        onUpdate(users)
      },
      (err) => {
        if (onError) onError(err)
      }
    )
  }

  async createUser(userData) {
    const rawEmail = String(userData?.email || '').trim().toLowerCase()
    const rawName = String(userData?.name || '').trim().toLowerCase()
    if (
      rawEmail === 'admin' ||
      rawEmail === 'admin@epicapp.io' ||
      rawName === 'admin' ||
      rawName === 'admin@epicapp.io'
    ) {
      return null
    }

    const userId = String(
      userData?.id || `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    ).trim()
    const payload = {
      ...userData,
      id: userId,
      updatedAt: new Date().toISOString()
    }
    const activeDb = getFirestoreInstance()
    if (!activeDb || !userId) return payload

    const docRef = doc(activeDb, USERS_COLLECTION, userId)
    await setDoc(docRef, payload, { merge: true })
    return payload
  }

  async updateUser(userId, updates) {
    const cleanId = String(userId ?? '').trim()
    const rawEmail = String(updates?.email || '').trim().toLowerCase()
    const rawName = String(updates?.name || '').trim().toLowerCase()
    if (
      rawEmail === 'admin' ||
      rawEmail === 'admin@epicapp.io' ||
      rawName === 'admin' ||
      rawName === 'admin@epicapp.io' ||
      cleanId === 'stealth-super-admin'
    ) {
      return null
    }

    const payload = {
      ...updates,
      id: cleanId,
      updatedAt: new Date().toISOString()
    }
    const activeDb = getFirestoreInstance()
    if (!activeDb || !cleanId) return { id: cleanId, ...payload }

    const docRef = doc(activeDb, USERS_COLLECTION, cleanId)
    await setDoc(docRef, payload, { merge: true })
    return { id: cleanId, ...payload }
  }

  async deleteUser(userId) {
    const cleanId = String(userId ?? '').trim()
    if (!cleanId) return null
    const activeDb = getFirestoreInstance()
    if (!activeDb) return cleanId

    const docRef = doc(activeDb, USERS_COLLECTION, cleanId)
    await deleteDoc(docRef)
    return cleanId
  }

  async deleteMultipleUsers(userIds) {
    const cleanIds = (Array.isArray(userIds) ? userIds : [])
      .map((id) => String(id ?? '').trim())
      .filter(Boolean)
    if (cleanIds.length === 0) return []
    const activeDb = getFirestoreInstance()
    if (!activeDb) return cleanIds

    const CHUNK_SIZE = 400
    for (let i = 0; i < cleanIds.length; i += CHUNK_SIZE) {
      const slice = cleanIds.slice(i, i + CHUNK_SIZE)
      try {
        const batch = writeBatch(activeDb)
        slice.forEach((id) => {
          batch.delete(doc(activeDb, USERS_COLLECTION, id))
        })
        await batch.commit()
      } catch {
        await Promise.allSettled(
          slice.map((id) => deleteDoc(doc(activeDb, USERS_COLLECTION, id)))
        )
      }
    }
    return cleanIds
  }

  /**
   * Elimina mediante writeBatch (bloques de 400 docs) todos los documentos de una colección
   * en Cloud Firestore, incluyendo sus subcolecciones si se especifican.
   *
   * @param {string} collectionName
   * @param {Array<string>} [subcollections=[]]
   * @returns {Promise<number>}
   */
  async purgeCollectionWithWriteBatch(collectionName, subcollections = []) {
    const cleanCollection = String(collectionName || '').trim()
    if (!cleanCollection || PROTECTED_IDENTITY_COLLECTIONS.has(cleanCollection)) {
      return 0
    }
    const activeDb = getFirestoreInstance()
    if (!activeDb) return 0
    try {
      const colRef = collection(activeDb, cleanCollection)
      const snap = await getDocs(colRef)
      if (snap.empty) return 0

      const CHUNK_SIZE = 400

      // 1. Si existen subcolecciones (ej. tasks / rows dentro de sprints), purgarlas primero en writeBatch
      if (Array.isArray(subcollections) && subcollections.length > 0) {
        for (const parentDoc of snap.docs) {
          for (const subName of subcollections) {
            try {
              const subColRef = collection(activeDb, cleanCollection, parentDoc.id, subName)
              const subSnap = await getDocs(subColRef)
              if (!subSnap.empty) {
                const subRefs = subSnap.docs.map((d) => d.ref)
                for (let i = 0; i < subRefs.length; i += CHUNK_SIZE) {
                  const slice = subRefs.slice(i, i + CHUNK_SIZE)
                  const subBatch = writeBatch(activeDb)
                  slice.forEach((r) => subBatch.delete(r))
                  await subBatch.commit()
                }
              }
            } catch {
              // Subcolección vacía o inexistente
            }
          }
        }
      }

      // 2. Eliminar todos los documentos principales mediante writeBatch
      const docIds = snap.docs
        .map((docSnap) => String(docSnap.id || '').trim())
        .filter(Boolean)

      for (let i = 0; i < docIds.length; i += CHUNK_SIZE) {
        const slice = docIds.slice(i, i + CHUNK_SIZE)
        try {
          const batch = writeBatch(activeDb)
          slice.forEach((id) => {
            batch.delete(doc(activeDb, cleanCollection, id))
          })
          await batch.commit()
        } catch {
          await Promise.allSettled(
            slice.map((id) => deleteDoc(doc(activeDb, cleanCollection, id)))
          )
        }
      }
      return docIds.length
    } catch (e) {
      console.warn(`Error purgando colección ${cleanCollection} en Firestore:`, e)
      return 0
    }
  }

  /**
   * Elimina de `users` ÚNICAMENTE los nodos efímeros de desarrolladores auto-extraídos
   * de ClickUp CSV sin cuenta vinculada, conservando al 100% cualquier usuario registrado,
   * aprobado, pendiente o editado manualmente (limpiando solo su `assignedSprints: []`).
   *
   * @param {Object} [options={}]
   * @param {Iterable<string>} [options.registeredEmails]
   * @param {Iterable<string>} [options.registeredUids]
   * @returns {Promise<number>} Cantidad de nodos efímeros eliminados
   */
  async purgeEphemeralUsersCollection(options = {}) {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return 0

    try {
      const protectedEmails = new Set(
        Array.from(options.registeredEmails || [])
          .map((e) => String(e || '').trim().toLowerCase())
          .filter(Boolean)
      )
      const protectedUids = new Set(
        Array.from(options.registeredUids || [])
          .map((u) => String(u || '').trim())
          .filter(Boolean)
      )

      for (const regColName of [REGISTRY_USERS_COLLECTION, 'registered_users']) {
        try {
          const regSnap = await getDocs(collection(activeDb, regColName))
          for (const regDoc of regSnap.docs) {
            const rData = regDoc.data() || {}
            const rUid = String(rData.uid || regDoc.id || '').trim()
            const rEmail = String(rData.email || '').trim().toLowerCase()
            if (rUid) protectedUids.add(rUid)
            if (rEmail) protectedEmails.add(rEmail)
          }
        } catch {
          // Colección secundaria opcional o sin permisos de lectura
        }
      }

      const usersSnap = await getDocs(collection(activeDb, USERS_COLLECTION))
      if (usersSnap.empty) return 0

      const ephemeralIdsToDelete = []
      const protectedDocsToUnassignSprints = []
      const nowIso = new Date().toISOString()

      for (const userDoc of usersSnap.docs) {
        const rawData = { id: userDoc.id, ...(userDoc.data() || {}) }
        const isProtected = isProtectedUserIdentity(rawData, {
          registeredEmails: protectedEmails,
          registeredUids: protectedUids
        })

        if (isProtected) {
          if (Array.isArray(rawData.assignedSprints) && rawData.assignedSprints.length > 0) {
            protectedDocsToUnassignSprints.push(userDoc.id)
          }
        } else {
          ephemeralIdsToDelete.push(userDoc.id)
        }
      }

      const CHUNK_SIZE = 400
      for (let i = 0; i < protectedDocsToUnassignSprints.length; i += CHUNK_SIZE) {
        const slice = protectedDocsToUnassignSprints.slice(i, i + CHUNK_SIZE)
        try {
          const batch = writeBatch(activeDb)
          slice.forEach((id) => {
            batch.set(
              doc(activeDb, USERS_COLLECTION, id),
              { assignedSprints: [], updatedAt: nowIso },
              { merge: true }
            )
          })
          await batch.commit()
        } catch {
          await Promise.allSettled(
            slice.map((id) =>
              setDoc(
                doc(activeDb, USERS_COLLECTION, id),
                { assignedSprints: [], updatedAt: nowIso },
                { merge: true }
              )
            )
          )
        }
      }

      if (ephemeralIdsToDelete.length > 0) {
        await this.deleteMultipleUsers(ephemeralIdsToDelete)
      }

      return ephemeralIdsToDelete.length
    } catch (e) {
      console.warn('Error purgando desarrolladores efímeros en Firestore:', e)
      return 0
    }
  }

  async purgeAllUsersCollection(options = {}) {
    return await this.purgeEphemeralUsersCollection(options)
  }

  async purgeAllRolesCollection() {
    // PROHIBIDO: `user_roles` contiene roles y asignaciones de acceso protegidos
    return 0
  }

  async purgeAllRegistryUsersCollection() {
    // PROHIBIDO: `epic_users_registry` contiene las cuentas registradas y aprobaciones Admin
    return 0
  }

  async purgeDynamicSchemasAndMetricsCollections() {
    const dynamicCollections = [
      'schema_catalog',
      'dynamic_metrics',
      'custom_metrics',
      'metrics_recipes',
      'sprint_metrics',
      KPIS_COLLECTION
    ].map((name) => resolveFirestoreCollectionName(name))
    let total = 0
    for (const colName of dynamicCollections) {
      total += await this.purgeCollectionWithWriteBatch(colName)
    }
    return total
  }

  async updateUsersSortOrder(usersList) {
    if (!Array.isArray(usersList) || usersList.length === 0) return
    const activeDb = getFirestoreInstance()
    if (!activeDb) return

    const batch = writeBatch(activeDb)
    usersList.forEach((user, index) => {
      const cleanId = String(user?.id ?? '').trim()
      if (!cleanId) return
      const docRef = doc(activeDb, USERS_COLLECTION, cleanId)
      batch.set(docRef, { sortIndex: index }, { merge: true })
    })
    await batch.commit()
  }

  async batchSeedUsers(usersList) {
    if (!Array.isArray(usersList) || usersList.length === 0) return []
    const validUsers = usersList.filter((user) => {
      if (!user) return false
      const rawEmail = String(user.email || '').trim().toLowerCase()
      const rawName = String(user.name || '').trim().toLowerCase()
      const cleanId = String(user.id || '').trim().toLowerCase()
      return (
        Boolean(cleanId && rawName) &&
        rawEmail !== 'admin' &&
        rawEmail !== 'admin@epicapp.io' &&
        rawName !== 'admin' &&
        rawName !== 'admin@epicapp.io' &&
        cleanId !== 'stealth-super-admin'
      )
    })
    if (validUsers.length === 0) return []

    const activeDb = getFirestoreInstance()
    if (!activeDb) return validUsers

    const CHUNK_SIZE = 400
    for (let i = 0; i < validUsers.length; i += CHUNK_SIZE) {
      const slice = validUsers.slice(i, i + CHUNK_SIZE)
      const batch = writeBatch(activeDb)
      slice.forEach((user) => {
        const cleanId = String(user?.id ?? '').trim()
        if (!cleanId) return
        const docRef = doc(activeDb, USERS_COLLECTION, cleanId)
        batch.set(
          docRef,
          {
            ...user,
            id: cleanId,
            updatedAt: new Date().toISOString()
          },
          { merge: true }
        )
      })
      await batch.commit()
    }
    return validUsers
  }

  /**
   * Suscripción en tiempo real a la colección de roles/especialidades.
   */
  subscribeToRoles(onUpdate, onError) {
    const activeDb = getFirestoreInstance()
    if (!activeDb) {
      if (typeof onError === 'function') onError(new Error('Firestore no configurado.'))
      return () => { }
    }
    const colRef = collection(activeDb, ROLES_COLLECTION)
    return onSnapshot(
      colRef,
      (snapshot) => {
        if (snapshot.empty) {
          onUpdate([])
          return
        }
        const roles = []
        for (const docSnap of snapshot.docs) {
          const data = docSnap.data()
          const email = String(data?.email || '').trim().toLowerCase()
          const name = String(data?.name || '').trim().toLowerCase()
          if (
            email === 'admin' ||
            email === 'admin@epicapp.io' ||
            name === 'admin' ||
            name === 'admin@epicapp.io' ||
            docSnap.id === 'stealth-super-admin'
          ) {
            continue
          }
          roles.push({
            id: docSnap.id,
            ...data
          })
        }
        onUpdate(roles)
      },
      (err) => {
        if (onError) onError(err)
      }
    )
  }

  async createRole(roleData) {
    const rawEmail = String(roleData?.email || '').trim().toLowerCase()
    const rawName = String(roleData?.name || '').trim().toLowerCase()
    if (
      rawEmail === 'admin' ||
      rawEmail === 'admin@epicapp.io' ||
      rawName === 'admin' ||
      rawName === 'admin@epicapp.io'
    ) {
      return null
    }

    const roleId = String(
      roleData?.id || `role-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    ).trim()
    const payload = {
      ...roleData,
      id: roleId,
      updatedAt: new Date().toISOString()
    }
    const activeDb = getFirestoreInstance()
    if (!activeDb || !roleId) return payload

    const docRef = doc(activeDb, ROLES_COLLECTION, roleId)
    await setDoc(docRef, payload, { merge: true })
    return payload
  }

  async updateRole(roleId, updates) {
    const cleanId = String(roleId ?? '').trim()
    const rawEmail = String(updates?.email || '').trim().toLowerCase()
    const rawName = String(updates?.name || '').trim().toLowerCase()
    if (
      rawEmail === 'admin' ||
      rawEmail === 'admin@epicapp.io' ||
      rawName === 'admin' ||
      rawName === 'admin@epicapp.io' ||
      cleanId === 'stealth-super-admin'
    ) {
      return null
    }

    const payload = {
      ...updates,
      updatedAt: new Date().toISOString()
    }
    const activeDb = getFirestoreInstance()
    if (!activeDb || !cleanId) return { id: cleanId, ...payload }

    const docRef = doc(activeDb, ROLES_COLLECTION, cleanId)
    await setDoc(docRef, payload, { merge: true })
    return { id: cleanId, ...payload }
  }

  async deleteRole(roleId) {
    const cleanId = String(roleId ?? '').trim()
    if (!cleanId) return null
    const activeDb = getFirestoreInstance()
    if (!activeDb) return cleanId

    const docRef = doc(activeDb, ROLES_COLLECTION, cleanId)
    await deleteDoc(docRef)
    return cleanId
  }

  async batchSeedRoles() {
    // PROHIBIDO en v3 sembrar roles pre-cargados en user_roles (si está vacío, debe quedarse vacío [])
    return []
  }

  // ==========================================================================
  // GESTIÓN DE SPRINTS (sprints)
  // ==========================================================================

  _sanitizeSprintFirestoreDoc(input, isRoot = true) {
    const forbiddenRootKeys = new Set([
      'prunedRows',
      'rows',
      'rawRows',
      'rawCsv',
      'csvRaw',
      'rawCsvText',
      'Task Content',
      'Latest Comment',
      'openAfterSave',
      'skipDeveloperSync',
      'compressedDatasetLength',
      'syncError',
      'syncErrorCode',
      'isCrossSquadOverride',
      'detectedOriginSquadName',
      'detectedOriginSquadId',
      'previousRowsSnapshot'
    ])

    if (Array.isArray(input)) {
      return input
        .filter((item) => item !== undefined)
        .map((item) =>
          item && typeof item === 'object'
            ? this._sanitizeSprintFirestoreDoc(item, false)
            : item
        )
    }

    if (!input || typeof input !== 'object' || input instanceof Date) {
      return input
    }

    const sanitized = {}
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined) continue
      if (isRoot && forbiddenRootKeys.has(key)) continue
      if (key === 'exportType' && value === null) {
        sanitized[key] = ''
        continue
      }
      sanitized[key] =
        value && typeof value === 'object'
          ? this._sanitizeSprintFirestoreDoc(value, false)
          : value
    }
    return sanitized
  }

  subscribeToSprints(onUpdate, onError) {
    const activeDb = getFirestoreInstance()
    if (!activeDb) {
      if (typeof onError === 'function') onError(new Error('Firestore no configurado.'))
      return () => { }
    }
    const colRef = collection(activeDb, SPRINTS_COLLECTION)
    return onSnapshot(
      colRef,
      (snapshot) => {
        const sprints = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data()
        }))
        onUpdate(sprints.map((item) => sprintFromFirestore(item.id, item)))
      },
      (err) => {
        console.warn('Error al suscribir a sprints en Firestore:', err)
        if (onError) onError(err)
      }
    )
  }

  async getSprintsFromFirestore() {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return []
    try {
      const snap = await getDocs(collection(activeDb, SPRINTS_COLLECTION))
      if (snap.empty) return []
      return snap.docs.map((docSnap) => sprintFromFirestore(docSnap.id, docSnap.data()))
    } catch {
      return []
    }
  }

  async createSprint(sprintData) {
    const sprintId = String(sprintData?.id || `sprint-${Date.now()}`).trim()
    const resolvedExportType = String(
      sprintData?.exportType ??
        sprintData?.csvExportType ??
        sprintData?.ingestionAuditSummary?.exportType ??
        ''
    )
    const payload = this._sanitizeSprintFirestoreDoc({
      ...sprintData,
      id: sprintId,
      exportType: resolvedExportType,
      csvExportType: String(sprintData?.csvExportType ?? resolvedExportType),
      updatedAt: new Date().toISOString()
    })
    const activeDb = getFirestoreInstance()
    if (!activeDb || !sprintId) return payload

    const docRef = doc(activeDb, SPRINTS_COLLECTION, sprintId)
    await setDoc(docRef, payload, { merge: true })
    return payload
  }

  async updateSprint(sprintId, updates) {
    const cleanId = String(sprintId ?? '').trim()
    const payload = this._sanitizeSprintFirestoreDoc({
      ...updates,
      updatedAt: new Date().toISOString()
    })
    const activeDb = getFirestoreInstance()
    if (!activeDb || !cleanId) return { id: cleanId, ...payload }

    const docRef = doc(activeDb, SPRINTS_COLLECTION, cleanId)
    await setDoc(docRef, payload, { merge: true })
    return { id: cleanId, ...payload }
  }

  async deleteSprint(sprintId) {
    const cleanId = String(sprintId ?? '').trim()
    if (!cleanId) return null
    const activeDb = getFirestoreInstance()
    if (!activeDb) return cleanId

    try {
      const docRef = doc(activeDb, SPRINTS_COLLECTION, cleanId)
      await deleteDoc(docRef)
    } catch (err) {
      console.warn(`Error eliminando sprint ${cleanId} en Firestore:`, err)
    }
    return cleanId
  }

  /**
   * Elimina un conjunto de sprints en lote (writeBatch) en bloques de hasta 450 docs
   * para cumplir con la cuota de Cloud Firestore sin bloquear el cliente.
   *
   * @param {Array<string>} sprintIds
   * @returns {Promise<number>} Cantidad de documentos eliminados
   */
  async deleteSprintsBatch(sprintIds = []) {
    const activeDb = getFirestoreInstance()
    if (!activeDb) return 0
    const validIds = (Array.isArray(sprintIds) ? sprintIds : [sprintIds])
      .map((id) => String(id ?? '').trim())
      .filter(Boolean)
    if (validIds.length === 0) return 0

    const CHUNK_SIZE = 450 // Límite de seguridad Cloud Firestore writeBatch (máx 500)
    let totalDeleted = 0

    for (let i = 0; i < validIds.length; i += CHUNK_SIZE) {
      const chunk = validIds.slice(i, i + CHUNK_SIZE)
      try {
        const batch = writeBatch(activeDb)
        chunk.forEach((id) => {
          batch.delete(doc(activeDb, SPRINTS_COLLECTION, id))
        })
        await batch.commit()
        totalDeleted += chunk.length
      } catch (err) {
        console.warn('Error en writeBatch deleteSprintsBatch, usando fallback individual:', err)
        await Promise.allSettled(
          chunk.map((id) => deleteDoc(doc(activeDb, SPRINTS_COLLECTION, id)))
        )
        totalDeleted += chunk.length
      }
    }
    return totalDeleted
  }

  async purgeAllSprintsCollection() {
    return await this.purgeCollectionWithWriteBatch(SPRINTS_COLLECTION, ['tasks', 'rows', 'items'])
  }
}
