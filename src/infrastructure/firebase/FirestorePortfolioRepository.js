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
import { db } from './config.js'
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

const SQUADS_COLLECTION = 'squads'
const AREAS_COLLECTION = 'areas'
const KPIS_COLLECTION = 'portfolio_kpis'
const SETTINGS_COLLECTION = 'portfolio_settings'
const USERS_COLLECTION = 'users'
const ROLES_COLLECTION = 'user_roles'
const SPRINTS_COLLECTION = 'sprints'
const HEADER_DOC_ID = 'header'
const AREAS_KPIS_DOC_ID = 'areas_kpis'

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
    initials: String(dev.initials)
  }))
}

const FALLBACK_AREA_NAMES_BY_SLUG = {
  'area-backend-core': 'Backend Core',
  'area-blockchain': 'Blockchain',
  'area-mobile-app': 'Mobile App',
  'area-app-web': 'Web App',
  'area-qa': 'QA'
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
  const subtitle = data.tag ?? data.description ?? ''
  const hasSortIndex =
    data.sortIndex !== undefined &&
    data.sortIndex !== null &&
    data.sortIndex !== '' &&
    Number.isFinite(Number(data.sortIndex))

  const cleanName = String(data.name ?? data.code ?? '').trim()
  const isDefault =
    data.isDefault === true ||
    DEFAULT_PROJECT_SLUGS.includes(id) ||
    DEFAULT_PROJECT_NAMES.includes(cleanName.toLowerCase())

  return {
    id,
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
    if (!db) {
      if (typeof onError === 'function') {
        onError(new Error('Firestore no está configurado en el ambiente actual.'))
      }
      return () => {}
    }
    const colRef = collection(db, AREAS_COLLECTION)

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
    for (const item of SEED_AREAS) {
      const targetId = item.id
      const docRef = doc(db, AREAS_COLLECTION, targetId)
      await setDoc(docRef, item, { merge: true })
    }
  }

  /**
   * Consulta las células de la colección `areas`. Si está vacía, realiza un seed inicial.
   */
  async getAreas() {
    const snapshot = await getDocs(collection(db, AREAS_COLLECTION))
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
    const docRef = doc(db, AREAS_COLLECTION, targetId)
    await setDoc(docRef, firestoreDoc, { merge: true })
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

    const docRef = doc(db, AREAS_COLLECTION, String(areaId))
    await setDoc(docRef, firestoreUpdate, { merge: true })

    return mapAreaDocToItem(String(areaId), {
      ...payload,
      ...firestoreUpdate
    })
  }

  /**
   * Reordena las áreas actualizando `sortIndex` en Firestore por lote atómico.
   */
  async updateAreasSortOrder(orderedAreas = []) {
    if (orderedAreas.length === 0) return

    const batch = writeBatch(db)
    orderedAreas.forEach((item, index) => {
      if (!item?.id) return
      const sortIndex = typeof item.sortIndex === 'number' ? item.sortIndex : index
      const docRef = doc(db, AREAS_COLLECTION, String(item.id))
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

    const docRef = doc(db, AREAS_COLLECTION, cleanId)
    await deleteDoc(docRef)
    return cleanId
  }

  /**
   * Restaura las células base canónicas en Cloud Firestore,
   * reinsertando únicamente los elementos faltantes y purgando duplicados innecesarios.
   */
  async restoreDefaultAreas() {
    const snapshot = await getDocs(collection(db, AREAS_COLLECTION))
    const existingDocs = snapshot.docs
    const batch = writeBatch(db)

    for (const area of SEED_AREAS) {
      const targetKey = normalizeProjectSemanticKey(area.name)
      const exactDoc = existingDocs.find((d) => d.id === area.id)
      const matchingDocs = existingDocs.filter((d) => {
        const data = d.data()
        return d.id === area.id || normalizeProjectSemanticKey(data.name) === targetKey
      })

      const docRef = doc(db, AREAS_COLLECTION, area.id)

      if (exactDoc) {
        // Ya existe con ID canónico: asegurar estado activo y default sin alterar su color o personalización previa
        batch.set(
          docRef,
          {
            active: true,
            isDefault: true
          },
          { merge: true }
        )
      } else {
        // Elemento faltante: se reinserta con su configuración oficial canónica
        batch.set(
          docRef,
          {
            name: area.name,
            category: area.category,
            tag: area.tag,
            description: area.tag,
            code: area.tag,
            techLead: '',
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

      // Eliminar duplicados con IDs alternativos
      for (const match of matchingDocs) {
        if (match.id !== area.id) {
          batch.delete(match.ref)
        }
      }
    }

    await batch.commit()
    return SEED_AREAS.map((a) => ({ ...a }))
  }

  // ==========================================================================
  // 2. CONFIGURACIÓN DE LOS 4 KPIS DE GESTIÓN DE ÁREAS
  // ==========================================================================

  async getAreasKpisSettings() {
    const docRef = doc(db, SETTINGS_COLLECTION, AREAS_KPIS_DOC_ID)
    const snap = await getDoc(docRef)
    return snap.exists() ? snap.data().items || null : null
  }

  async saveAreasKpisSettings(kpisList = []) {
    const docRef = doc(db, SETTINGS_COLLECTION, AREAS_KPIS_DOC_ID)
    await setDoc(docRef, { items: kpisList }, { merge: true })
    return kpisList
  }

  // ==========================================================================
  // 3. PORTAFOLIO DE PROYECTOS (COLECCIÓN INDEPENDIENTE: `squads`)
  // ==========================================================================

  /**
   * Suscripción reactiva en tiempo real (onSnapshot) a la colección `squads`.
   * Permite sincronización bidireccional instantánea de proyectos entre dispositivos.
   *
   * @param {Function} onUpdate Callback que recibe la lista de proyectos normalizados
   * @param {Function} [onError] Callback opcional en caso de error de red
   * @returns {Function} Función para cancelar la suscripción (unsubscribe)
   */
  subscribeToProjects(onUpdate, onError) {
    if (!db) {
      if (typeof onError === 'function') {
        onError(new Error('Firestore no está configurado en el ambiente actual.'))
      }
      return () => {}
    }
    const colRef = collection(db, SQUADS_COLLECTION)

    return onSnapshot(
      colRef,
      (snapshot) => {
        const items = snapshot.docs
          .map((docSnap) => mapSquadDocToPortfolioItem(docSnap.id, docSnap.data()))
          .filter(Boolean)

        const changes = snapshot.docChanges().map((change) => ({
          type: change.type, // 'added' | 'modified' | 'removed'
          id: change.doc.id,
          data: mapSquadDocToPortfolioItem(change.doc.id, change.doc.data())
        }))

        onUpdate(items, changes)
      },
      (error) => {
        console.warn('Error en listener onSnapshot de Firestore (squads):', error)
        if (typeof onError === 'function') {
          onError(error)
        }
      }
    )
  }

  async getDashboardProjects() {
    const snapshot = await getDocs(collection(db, SQUADS_COLLECTION))
    if (snapshot.empty) return []

    return snapshot.docs.map((docSnap) =>
      mapSquadDocToPortfolioItem(docSnap.id, docSnap.data())
    )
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

    const docRef = await addDoc(collection(db, SQUADS_COLLECTION), firestoreDoc)
    return mapSquadDocToPortfolioItem(docRef.id, firestoreDoc)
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

    const docRef = doc(db, SQUADS_COLLECTION, String(projectId))
    await setDoc(docRef, firestoreUpdate, { merge: true })

    return mapSquadDocToPortfolioItem(String(projectId), {
      ...projectPayload,
      ...firestoreUpdate
    })
  }

  async updateProjectsSortOrder(orderedItems = []) {
    if (orderedItems.length === 0) return

    const batch = writeBatch(db)
    orderedItems.forEach((item, index) => {
      if (!item?.id) return
      const sortIndex =
        typeof item.sortIndex === 'number' ? item.sortIndex : index
      const docRef = doc(db, SQUADS_COLLECTION, String(item.id))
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

    const docRef = doc(db, SQUADS_COLLECTION, cleanId)
    await deleteDoc(docRef)
    return cleanId
  }

  /**
   * Restaura los proyectos oficiales predeterminados del portafolio en Cloud Firestore,
   * asignando los códigos secuenciales oficiales (001 a 005) y purgando duplicados
   * y tarjetas obsoletas que no pertenecen al portafolio base actual.
   */
  async restoreDefaultPortfolio() {
    const snapshot = await getDocs(collection(db, SQUADS_COLLECTION))
    const existingDocs = snapshot.docs
    const batch = writeBatch(db)

    const canonicalIds = DEFAULT_PORTFOLIO_PROJECTS.map((p) => p.id)
    const baseSemanticKeys = DEFAULT_PORTFOLIO_PROJECTS.map((p) =>
      normalizeProjectSemanticKey(p.name)
    )

    // Slugs y claves semánticas de proyectos retirados del portafolio base
    const obsoleteSlugs = [
      'squad-atc',
      'squad-capacitacion',
      'squad-incidentes',
      'squad-qa-testing',
      'squad-infra-devops'
    ]
    const obsoleteSemanticKeys = ['atc', 'capacitacion', 'incidentes', 'qa', 'devops']

    // 1. Purgar proyectos obsoletos y duplicados no canónicos en Firestore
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

    // 2. Insertar o actualizar de forma determinista los 5 proyectos base oficiales
    for (const project of DEFAULT_PORTFOLIO_PROJECTS) {
      const docRef = doc(db, SQUADS_COLLECTION, project.id)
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
    const snapshot = await getDocs(collection(db, KPIS_COLLECTION))
    if (snapshot.empty) return []

    return snapshot.docs.map((docSnap) => ({
      id: docSnap.id,
      ...docSnap.data()
    }))
  }

  async getDashboardHeader() {
    const docRef = doc(db, SETTINGS_COLLECTION, HEADER_DOC_ID)
    const docSnap = await getDoc(docRef)
    return docSnap.exists() ? docSnap.data() : null
  }

  async saveDashboardHeader(headerPayload) {
    const docRef = doc(db, SETTINGS_COLLECTION, HEADER_DOC_ID)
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
    if (!db) {
      if (typeof onError === 'function') onError(new Error('Firestore no configurado.'))
      return () => {}
    }
    const colRef = collection(db, USERS_COLLECTION)
    return onSnapshot(
      colRef,
      (snapshot) => {
        const users = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data()
        }))
        onUpdate(users)
      },
      (err) => {
        if (onError) onError(err)
      }
    )
  }

  async createUser(userData) {
    const userId = userData.id || `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const docRef = doc(db, USERS_COLLECTION, userId)
    const payload = {
      ...userData,
      id: userId,
      updatedAt: new Date().toISOString()
    }
    await setDoc(docRef, payload, { merge: true })
    return payload
  }

  async updateUser(userId, updates) {
    const docRef = doc(db, USERS_COLLECTION, userId)
    const payload = {
      ...updates,
      updatedAt: new Date().toISOString()
    }
    await setDoc(docRef, payload, { merge: true })
    return { id: userId, ...payload }
  }

  async deleteUser(userId) {
    const docRef = doc(db, USERS_COLLECTION, userId)
    await deleteDoc(docRef)
    return userId
  }

  async deleteMultipleUsers(userIds) {
    if (!Array.isArray(userIds) || userIds.length === 0) return []
    const batch = writeBatch(db)
    userIds.forEach((id) => {
      const docRef = doc(db, USERS_COLLECTION, id)
      batch.delete(docRef)
    })
    await batch.commit()
    return userIds
  }

  async purgeAllUsersCollection() {
    try {
      const colRef = collection(db, USERS_COLLECTION)
      const snap = await getDocs(colRef)
      if (snap.empty) return 0
      const batch = writeBatch(db)
      snap.docs.forEach((docSnap) => {
        batch.delete(docSnap.ref)
      })
      await batch.commit()
      return snap.size
    } catch (e) {
      console.warn('Error purgando colección users en Firestore:', e)
      return 0
    }
  }

  async updateUsersSortOrder(usersList) {
    const batch = writeBatch(db)
    usersList.forEach((user, index) => {
      const docRef = doc(db, USERS_COLLECTION, user.id)
      batch.update(docRef, { sortIndex: index })
    })
    await batch.commit()
  }

  async batchSeedUsers(usersList) {
    const batch = writeBatch(db)
    usersList.forEach((user) => {
      const docRef = doc(db, USERS_COLLECTION, user.id)
      batch.set(docRef, {
        ...user,
        updatedAt: new Date().toISOString()
      }, { merge: true })
    })
    await batch.commit()
  }

  /**
   * Suscripción en tiempo real a la colección de roles/especialidades.
   */
  subscribeToRoles(onUpdate, onError) {
    if (!db) {
      if (typeof onError === 'function') onError(new Error('Firestore no configurado.'))
      return () => {}
    }
    const colRef = collection(db, ROLES_COLLECTION)
    return onSnapshot(
      colRef,
      (snapshot) => {
        const roles = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data()
        }))
        onUpdate(roles)
      },
      (err) => {
        if (onError) onError(err)
      }
    )
  }

  async createRole(roleData) {
    const roleId = roleData.id || `role-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const docRef = doc(db, ROLES_COLLECTION, roleId)
    const payload = {
      ...roleData,
      id: roleId,
      updatedAt: new Date().toISOString()
    }
    await setDoc(docRef, payload, { merge: true })
    return payload
  }

  async updateRole(roleId, updates) {
    const docRef = doc(db, ROLES_COLLECTION, roleId)
    const payload = {
      ...updates,
      updatedAt: new Date().toISOString()
    }
    await setDoc(docRef, payload, { merge: true })
    return { id: roleId, ...payload }
  }

  async deleteRole(roleId) {
    const docRef = doc(db, ROLES_COLLECTION, roleId)
    await deleteDoc(docRef)
    return roleId
  }

  async batchSeedRoles(rolesList) {
    const batch = writeBatch(db)
    rolesList.forEach((role) => {
      const docRef = doc(db, ROLES_COLLECTION, role.id)
      batch.set(docRef, {
        ...role,
        updatedAt: new Date().toISOString()
      }, { merge: true })
    })
    await batch.commit()
  }

  // ==========================================================================
  // GESTIÓN DE SPRINTS (sprints)
  // ==========================================================================

  subscribeToSprints(onUpdate, onError) {
    if (!db) {
      if (typeof onError === 'function') onError(new Error('Firestore no configurado.'))
      return () => {}
    }
    const colRef = collection(db, SPRINTS_COLLECTION)
    return onSnapshot(
      colRef,
      (snapshot) => {
        const sprints = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data()
        }))
        onUpdate(sprints)
      },
      (err) => {
        console.error('Error al suscribir a sprints en Firestore:', err)
        if (onError) onError(err)
      }
    )
  }

  async createSprint(sprintData) {
    const sprintId = sprintData.id || `sprint-${Date.now()}`
    const docRef = doc(db, SPRINTS_COLLECTION, sprintId)
    const payload = {
      ...sprintData,
      id: sprintId,
      updatedAt: new Date().toISOString()
    }
    await setDoc(docRef, payload, { merge: true })
    return payload
  }

  async updateSprint(sprintId, updates) {
    const docRef = doc(db, SPRINTS_COLLECTION, sprintId)
    const payload = {
      ...updates,
      updatedAt: new Date().toISOString()
    }
    await setDoc(docRef, payload, { merge: true })
    return { id: sprintId, ...payload }
  }

  async deleteSprint(sprintId) {
    const docRef = doc(db, SPRINTS_COLLECTION, sprintId)
    await deleteDoc(docRef)
    return sprintId
  }

  async purgeAllSprintsCollection() {
    try {
      const colRef = collection(db, SPRINTS_COLLECTION)
      const snap = await getDocs(colRef)
      if (snap.empty) return 0
      const batch = writeBatch(db)
      snap.docs.forEach((docSnap) => {
        batch.delete(docSnap.ref)
      })
      await batch.commit()
      return snap.size
    } catch (e) {
      console.warn('Error purgando colección sprints en Firestore:', e)
      return 0
    }
  }
}
