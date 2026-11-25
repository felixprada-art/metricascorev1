/**
 * ============================================================================
 * Entidad de Dominio: User.js
 * Capa: Domain / Entities
 * Descripción:
 *   Entidad pura que modela a un miembro técnico del equipo (Ingeniero / QA / DevOps)
 *   vinculado a una Célula / Área técnica en Cloud Firestore.
 * ============================================================================
 */

export const ALLOWED_CORPORATE_DOMAINS = [
  '@internal.io',
  '@epicwallet.internal',
  '@epicapp.io',
  '@epiccapp.io',
  '@epic.io'
]

/**
 * Valida si un correo electrónico pertenece a los dominios corporativos oficiales.
 * @param {string} email
 * @returns {boolean}
 */
export function isValidCorporateEmail(email) {
  if (!email || typeof email !== 'string') return false
  const trimmed = email.trim().toLowerCase()
  return ALLOWED_CORPORATE_DOMAINS.some((domain) => trimmed.endsWith(domain))
}

const INITIALS_CONNECTORS = new Set(['de', 'del', 'la', 'las', 'los', 'y'])

/**
 * Calcula las iniciales de 2 letras a partir del nombre completo (ej. "Manuel Cabrera" -> "MC", "Rafael Rivero" -> "RR").
 * @param {string} fullName
 * @returns {string}
 */
export function computeUserInitials(fullName) {
  if (!fullName || typeof fullName !== 'string') return 'EP'
  const parts = fullName
    .trim()
    .replace(/[\[\]{}"']/g, '')
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return 'EP'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  const meaningful = parts.filter((w, idx) => idx === 0 || !INITIALS_CONNECTORS.has(w.toLowerCase()))
  if (meaningful.length >= 2) {
    return (meaningful[0][0] + meaningful[1][0]).toUpperCase()
  }
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/**
 * Genera una URL de avatar ilustrado de DiceBear con soporte para fallback
 * y paletas de colores corporativas.
 * @param {string} seed
 * @param {string} [style='avataaars'] - 'avataaars' | 'adventurer' | 'lorelei' | 'bottts'
 * @returns {string}
 */
export function generateDiceBearAvatar(seed, style = 'avataaars') {
  const safeSeed = encodeURIComponent(String(seed || 'epic-user').trim().toLowerCase())
  const bgColors = 'b6e3f4,c0aede,d1d4f9,ffd5dc,ffdfbf'
  return `https://api.dicebear.com/9.x/${style}/svg?seed=${safeSeed}&backgroundColor=${bgColors}`
}

/**
 * Catálogo variado de avatares preestablecidos para selección manual
 * Incluye robots, criaturas/pájaros, diversidad étnica (afro, asiática, etc.) y perfiles tech.
 */
export const AVATAR_PRESETS = [
  // 1. Robots & Mechas
  { id: 'av-rob-1', category: 'Robots', label: 'CyberBot v1', url: 'https://api.dicebear.com/9.x/bottts/svg?seed=CyberBot&backgroundColor=b6e3f4' },
  { id: 'av-rob-2', category: 'Robots', label: 'MechaPulse', url: 'https://api.dicebear.com/9.x/bottts/svg?seed=MechaPulse&backgroundColor=ffd5dc' },
  { id: 'av-rob-3', category: 'Robots', label: 'RoboTech', url: 'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=RoboTech&backgroundColor=c0aede' },
  { id: 'av-rob-4', category: 'Robots', label: 'Android Zero', url: 'https://api.dicebear.com/9.x/bottts/svg?seed=AndroidZero&backgroundColor=ffdfbf' },
  { id: 'av-rob-5', category: 'Robots', label: 'Iron Core', url: 'https://api.dicebear.com/9.x/bottts-neutral/svg?seed=IronCore&backgroundColor=d1d4f9' },

  // 2. Pájaros & Criaturas Pixel / Emoji
  { id: 'av-bird-1', category: 'Pájaros', label: 'Phoenix Bird', url: 'https://api.dicebear.com/9.x/pixel-art/svg?seed=PhoenixBird&backgroundColor=b6e3f4' },
  { id: 'av-bird-2', category: 'Pájaros', label: 'Falcon Sky', url: 'https://api.dicebear.com/9.x/pixel-art/svg?seed=FalconSky&backgroundColor=ffd5dc' },
  { id: 'av-bird-3', category: 'Pájaros', label: 'Eagle Eye', url: 'https://api.dicebear.com/9.x/fun-emoji/svg?seed=EagleEye&backgroundColor=d1d4f9' },
  { id: 'av-bird-4', category: 'Pájaros', label: 'Birdy Bot', url: 'https://api.dicebear.com/9.x/bottts/svg?seed=BirdyBot&backgroundColor=c0aede' },
  { id: 'av-bird-5', category: 'Pájaros', label: 'Raven Pixel', url: 'https://api.dicebear.com/9.x/pixel-art/svg?seed=RavenPixel&backgroundColor=ffdfbf' },

  // 3. Gente Negra / Afrodescendiente
  { id: 'av-afro-1', category: 'Afro / Negra', label: 'Malik', url: 'https://api.dicebear.com/9.x/avataaars/svg?seed=Malik&skinColor=614335&backgroundColor=d1d4f9' },
  { id: 'av-afro-2', category: 'Afro / Negra', label: 'Aaliyah', url: 'https://api.dicebear.com/9.x/avataaars/svg?seed=Aaliyah&skinColor=ae5d29&backgroundColor=ffd5dc' },
  { id: 'av-afro-3', category: 'Afro / Negra', label: 'Kofi', url: 'https://api.dicebear.com/9.x/open-peeps/svg?seed=Kofi&backgroundColor=b6e3f4' },
  { id: 'av-afro-4', category: 'Afro / Negra', label: 'Zuri', url: 'https://api.dicebear.com/9.x/lorelei/svg?seed=Zuri&backgroundColor=ffdfbf' },
  { id: 'av-afro-5', category: 'Afro / Negra', label: 'Jamal', url: 'https://api.dicebear.com/9.x/avataaars/svg?seed=Jamal&skinColor=614335&backgroundColor=c0aede' },

  // 4. Gente Asiática / China / Oriental
  { id: 'av-asia-1', category: 'Asiática / China', label: 'Mei Ling', url: 'https://api.dicebear.com/9.x/avataaars/svg?seed=MeiLing&backgroundColor=c0aede' },
  { id: 'av-asia-2', category: 'Asiática / China', label: 'Chen Wei', url: 'https://api.dicebear.com/9.x/avataaars/svg?seed=ChenWei&backgroundColor=b6e3f4' },
  { id: 'av-asia-3', category: 'Asiática / China', label: 'Kenji', url: 'https://api.dicebear.com/9.x/lorelei/svg?seed=Kenji&backgroundColor=ffd5dc' },
  { id: 'av-asia-4', category: 'Asiática / China', label: 'Xiaolong', url: 'https://api.dicebear.com/9.x/personas/svg?seed=Xiaolong&backgroundColor=d1d4f9' },
  { id: 'av-asia-5', category: 'Asiática / China', label: 'Sakura', url: 'https://api.dicebear.com/9.x/lorelei/svg?seed=Sakura&backgroundColor=ffdfbf' },

  // 5. Tech Engineers & Devs
  { id: 'av-tech-1', category: 'Tech Devs', label: 'Felix Dev', url: 'https://api.dicebear.com/9.x/avataaars/svg?seed=Felix&backgroundColor=b6e3f4' },
  { id: 'av-tech-2', category: 'Tech Devs', label: 'Lucas Arch', url: 'https://api.dicebear.com/9.x/avataaars/svg?seed=Lucas&backgroundColor=ffd5dc' },
  { id: 'av-tech-3', category: 'Tech Devs', label: 'Valeria Core', url: 'https://api.dicebear.com/9.x/avataaars/svg?seed=Valeria&backgroundColor=c0aede' },
  { id: 'av-tech-4', category: 'Tech Devs', label: 'Daniela UI', url: 'https://api.dicebear.com/9.x/lorelei/svg?seed=Daniela&backgroundColor=ffdfbf' },
  { id: 'av-tech-5', category: 'Tech Devs', label: 'Joaquin Mobile', url: 'https://api.dicebear.com/9.x/adventurer/svg?seed=Joaquin&backgroundColor=d1d4f9' },
  { id: 'av-tech-6', category: 'Tech Devs', label: 'Carla QA', url: 'https://api.dicebear.com/9.x/micah/svg?seed=Carla&backgroundColor=c0aede' }
]

/**
 * Catálogo inicial de usuarios (vacío en producción para garantizar cero auto-seeding y mocks).
 */
export const DEFAULT_USERS = []

/**
 * Roles y especialidades base por defecto (vacío en v3: sin semillas en user_roles).
 */
export const DEFAULT_ROLES = []

/**
 * Divide y sanitiza una cadena o arreglo de asignados de ClickUp en nombres individuales únicos.
 * @param {unknown} raw - Cadena (ej: "Juan Pérez, Santiago Recuero"), arreglo o nulo.
 * @returns {Array<string>} Arreglo de nombres de asignados únicos o `['Sin asignar']` si está vacío.
 */
export function splitAssignees(raw) {
  if (!raw) return ['Sin asignar']
  const list = Array.isArray(raw)
    ? raw
    : String(raw).replace(/[\[\]{}]/g, '').split(/[,;|]/)
  const cleaned = list
    .map((x) => String(x || '').replace(/^["']+|["']+$/g, '').replace(/\s+/g, ' ').trim())
    .filter((x) => {
      if (!x) return false
      const low = x.toLowerCase()
      return (
        low !== 'unassigned' &&
        low !== 'sin asignar' &&
        low !== 'sin responsable' &&
        low !== 'none' &&
        low !== 'null' &&
        low !== 'n/a' &&
        x.replace(/[-—–_.\s]/g, '') !== ''
      )
    })
  return cleaned.length > 0 ? Array.from(new Set(cleaned)) : ['Sin asignar']
}

/**
 * Normaliza un nombre personal para comparaciones inmunes a acentos, diacríticos, mayúsculas y espacios duplicados.
 * @param {unknown} name
 * @returns {string}
 */
export function normalizePersonName(name) {
  if (!name || typeof name !== 'string') return ''
  return name
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

/**
 * Normaliza un identificador de sprint a su clave canónica en minúsculas (ej. 'Sprint 8' -> 'sprint-8').
 * Preserva discriminadores de célula (ej. 'backend', 'blockchain'), rangos de fechas y variantes de formato CSV
 * para evitar colisiones accidentales entre sprints de distintas disciplinas o cortes A/B.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeSprintKey(raw) {
  if (!raw) return ''
  const s = String(raw).trim().toLowerCase().replace(/[\[\]"']/g, '').trim()
  if (!s) return ''

  // Extraer número de sprint si existe
  const sprintNumMatch = s.match(/\bsprint[-_\s]*0*(\d+)\b/i)
  const sprintNum = sprintNumMatch ? `sprint-${sprintNumMatch[1]}` : ''

  // Detectar squad/área explícita si está presente en el nombre
  let squadToken = ''
  if (s.includes('backend')) squadToken = 'backend'
  else if (s.includes('blockchain')) squadToken = 'blockchain'
  else if (s.includes('mobile')) squadToken = 'mobile'
  else if (s.includes('web')) squadToken = 'web'
  else if (s.includes('qa')) squadToken = 'qa'
  else if (s.includes('devops') || s.includes('infra')) squadToken = 'devops'
  else if (/\bsae\b/.test(s)) squadToken = 'sae'

  // Detectar modalidad de exportación o sufijo explícito A/B para no colapsar Sprints comparativos
  let exportVariantToken = ''
  if (s.includes('todas las columnas') || s.includes('todas_las_columnas')) {
    exportVariantToken = 'todas'
  } else if (s.includes('solo columnas visibles') || s.includes('solo visibles') || s.includes('solo_visibles')) {
    exportVariantToken = 'visibles'
  }
  const copySuffixMatch = s.match(/\((\d+)\)\s*$/)
  const copyToken = copySuffixMatch ? `c${copySuffixMatch[1]}` : ''

  // Detectar rango de fechas o fechas entre paréntesis si existen (ej. "(19/10-6/11)", "(05 Oct - 16 Oct)")
  const datesMatch = s.match(/\(([^)]+)\)/)
  const rawDatesCandidate = datesMatch ? datesMatch[1].trim() : ''
  const datesToken =
    rawDatesCandidate && !/^\d+$/.test(rawDatesCandidate)
      ? rawDatesCandidate.replace(/\s+/g, '')
      : ''

  // Si tiene squad, fechas o discriminador de variante, la clave canónica DEBE incluirlos
  if (sprintNum && (squadToken || datesToken || exportVariantToken || copyToken)) {
    const parts = [sprintNum]
    if (squadToken) parts.push(squadToken)
    if (datesToken) parts.push(datesToken)
    if (exportVariantToken) parts.push(exportVariantToken)
    if (copyToken) parts.push(copyToken)
    return parts.join('-')
  }

  // Si solo contiene el número de sprint (ej. 'Sprint 9', 'sprint-09', 'sprint-9')
  if (sprintNum) {
    return sprintNum
  }

  return s.replace(/\s+/g, ' ').trim()
}

/**
 * Determina si un usuario pertenece a una célula/squad técnica dada (ej. 'Blockchain', 'Backend Core').
 * @param {Object} user
 * @param {string} squadLabel
 * @returns {boolean}
 */
export function isUserInSquad(user, squadLabel) {
  if (!squadLabel || !user) return true
  const sNorm = String(squadLabel).trim().toLowerCase().replace(/^squad-/, '').replace(/^area-/, '')
  const uAreaIdNorm = String(user.areaId || '').trim().toLowerCase().replace(/^squad-/, '').replace(/^area-/, '')
  const uAreaNameNorm = String(user.areaName || '').trim().toLowerCase().replace(/^squad-/, '').replace(/^area-/, '')

  // Si el usuario no tiene área asignada (General), es elegible
  if (uAreaIdNorm === 'general' || !uAreaIdNorm) return true

  // Coincidencia exacta o parcial con el squad
  if (uAreaIdNorm === sNorm || uAreaNameNorm === sNorm) return true
  if (sNorm.includes(uAreaIdNorm) || uAreaIdNorm.includes(sNorm)) return true
  if (sNorm.includes(uAreaNameNorm) || uAreaNameNorm.includes(sNorm)) return true

  // Homologación por categorías oficiales
  if (sNorm.includes('backend') && (uAreaIdNorm.includes('backend') || uAreaNameNorm.includes('backend'))) return true
  if (sNorm.includes('blockchain') && (uAreaIdNorm.includes('blockchain') || uAreaNameNorm.includes('blockchain'))) return true
  if (sNorm.includes('mobile') && (uAreaIdNorm.includes('mobile') || uAreaNameNorm.includes('mobile'))) return true
  if (sNorm.includes('web') && (uAreaIdNorm.includes('web') || uAreaNameNorm.includes('web'))) return true
  if (sNorm.includes('qa') && (uAreaIdNorm.includes('qa') || uAreaNameNorm.includes('qa'))) return true
  if ((sNorm.includes('infra') || sNorm.includes('devops')) && (uAreaIdNorm.includes('infra') || uAreaIdNorm.includes('devops') || uAreaNameNorm.includes('infra') || uAreaNameNorm.includes('devops'))) return true

  return false
}

/**
 * Determina de forma pura si un usuario está asignado a un sprint específico.
 * Soporta coincidencia canónica (ej. 'Sprint 8' vs 'sprint-08') y coincidencia exacta por nombre.
 * @param {Object} user - Entidad de usuario
 * @param {string} sprintIdentifier - Nombre o identificador del sprint (ej. 'Sprint 8', 'sprint-8')
 * @returns {boolean}
 */
export function isUserAssignedToSprint(user, sprintIdentifier) {
  if (!user || !sprintIdentifier) return false
  const targetKey = normalizeSprintKey(sprintIdentifier)
  const targetExact = String(sprintIdentifier).trim().toLowerCase()

  const assigned = Array.isArray(user.assignedSprints) ? user.assignedSprints : []
  return assigned.some((s) => {
    const sStr = String(s || '').trim().toLowerCase()
    return sStr === targetExact || (targetKey && normalizeSprintKey(s) === targetKey)
  })
}

/**
 * Asigna de forma inmutable un sprint a un usuario.
 * @param {Object} user
 * @param {string} sprintIdentifier
 * @returns {Object}
 */
export function assignSprintToUser(user, sprintIdentifier) {
  if (!user || !sprintIdentifier) return user
  const cleanSprint = String(sprintIdentifier).trim()
  const current = Array.isArray(user.assignedSprints) ? user.assignedSprints : []
  const targetKey = normalizeSprintKey(cleanSprint)
  const targetExact = cleanSprint.toLowerCase()

  const exists = current.some((s) => {
    const sStr = String(s || '').trim().toLowerCase()
    return sStr === targetExact || (targetKey && normalizeSprintKey(s) === targetKey)
  })

  if (exists) {
    return user
  }
  return {
    ...user,
    assignedSprints: [...current, cleanSprint]
  }
}

/**
 * Remueve de forma inmutable un sprint de la lista de asignados de un usuario.
 * @param {Object} user
 * @param {string} sprintIdentifier
 * @returns {Object}
 */
export function removeSprintFromUser(user, sprintIdentifier) {
  if (!user || !sprintIdentifier) return user
  const targetKey = normalizeSprintKey(sprintIdentifier)
  const targetExact = String(sprintIdentifier).trim().toLowerCase()
  const current = Array.isArray(user.assignedSprints) ? user.assignedSprints : []
  return {
    ...user,
    assignedSprints: current.filter((s) => {
      const sStr = String(s || '').trim().toLowerCase()
      if (sStr === targetExact) return false
      if (targetKey && normalizeSprintKey(s) === targetKey) return false
      return true
    })
  }
}

/**
 * Detecta si una URL de avatar fue generada automáticamente con semilla de correo electrónico
 * en versiones previas (para mantener únicamente iniciales hasta edición manual).
 * @param {string} url
 * @returns {boolean}
 */
function isLegacyAutoGeneratedEmailAvatar(url) {
  if (!url || typeof url !== 'string') return false
  return (
    url.includes('api.dicebear.com/') &&
    (url.includes('%40') || url.includes('@')) &&
    url.includes('backgroundColor=b6e3f4,c0aede,d1d4f9,ffd5dc,ffdfbf')
  )
}

/**
 * Determina si un registro dentro de `users` representa una identidad protegida
 * (usuario registrado en Firebase Auth / padrón corporativo, cuenta aprobada o pendiente
 * de aprobación, rol administrativo/operativo manual, o ficha editada manualmente por Admin),
 * distinguiéndolo de nodos efímeros auto-extraídos de ClickUp CSV.
 *
 * @param {Object|null|undefined} raw
 * @param {Object} [options={}]
 * @param {Set<string>|Array<string>} [options.registeredEmails]
 * @param {Set<string>|Array<string>} [options.registeredUids]
 * @returns {boolean}
 */
export function isProtectedUserIdentity(raw, options = {}) {
  if (!raw || typeof raw !== 'object') return false

  const strId = String(raw.id || '').trim()
  const lowId = strId.toLowerCase()
  const email = String(raw.email || raw.userEmail || '').trim().toLowerCase()
  const name = String(raw.name || raw.displayName || '').trim().toLowerCase()

  if (
    email === 'admin' ||
    email === 'admin@epicapp.io' ||
    name === 'admin' ||
    name === 'admin@epicapp.io' ||
    lowId === 'admin' ||
    lowId === 'stealth-super-admin'
  ) {
    return false
  }

  if (
    raw.isDefaultDemo ||
    raw.isSeed ||
    raw.isMock ||
    raw.isDemo ||
    lowId.startsWith('seed-') ||
    lowId.startsWith('mock-') ||
    lowId.startsWith('demo-')
  ) {
    return false
  }

  const uid = String(raw.uid || raw.authUid || raw.firebaseUid || '').trim()
  if (uid) return true

  const regUids =
    options.registeredUids instanceof Set
      ? options.registeredUids
      : new Set(Array.isArray(options.registeredUids) ? options.registeredUids.map(String) : [])
  if (strId && regUids.has(strId)) return true

  const regEmails =
    options.registeredEmails instanceof Set
      ? options.registeredEmails
      : new Set(
          Array.isArray(options.registeredEmails)
            ? options.registeredEmails.map((e) => String(e || '').trim().toLowerCase())
            : []
        )
  if (email && regEmails.has(email)) return true

  if (
    raw.isRegistered === true ||
    raw.approved === true ||
    raw.emailVerified === true ||
    raw.manuallyVerifiedByAdmin === true ||
    raw.isAdmin === true ||
    raw.isSuperAdmin === true
  ) {
    return true
  }

  const statusNorm = String(raw.status || raw.approvalStatus || '').trim().toLowerCase()
  if (
    statusNorm === 'active' ||
    statusNorm === 'pending' ||
    statusNorm === 'pending_approval' ||
    statusNorm === 'pending_admin_approval' ||
    statusNorm === 'approved' ||
    statusNorm === 'verified' ||
    statusNorm === 'blocked'
  ) {
    return true
  }

  const isEphemeralCsvNode = String(raw.source || '').trim().toLowerCase() === 'clickup_csv'
  if (raw.manuallyEdited === true && !isEphemeralCsvNode) {
    return true
  }

  const roleNorm = String(raw.role || '').trim().toLowerCase()
  if (
    !isEphemeralCsvNode &&
    roleNorm &&
    (roleNorm === 'admin' ||
      roleNorm === 'super_admin' ||
      roleNorm === 'administrador' ||
      roleNorm === 'user' ||
      roleNorm.includes('lead') ||
      roleNorm.includes('admin') ||
      roleNorm.includes('manager') ||
      roleNorm.includes('director') ||
      roleNorm.includes('product owner') ||
      roleNorm.includes('scrum'))
  ) {
    return true
  }

  return false
}

/**
 * Fábrica y normalizador de entidades de usuario.
 * Regla obligatoria: CERO avatares automáticos por defecto (`avatar: ''`, solo iniciales hasta edición manual).
 * Garantiza validación estricta de nulos y arreglo vacío ([]) por defecto en assignedSprints,
 * preservando metadatos de identidad/autenticación cuando existan.
 * @param {Object} [raw={}]
 * @returns {Object}
 */
export function createUserEntity(raw = {}) {
  const safeRaw = raw && typeof raw === 'object' ? raw : {}
  const name = String(safeRaw.name || '').trim()
  const email =
    String(safeRaw.email || '').trim().toLowerCase() ||
    (name ? `${name.toLowerCase().replace(/[^a-z0-9]/g, '.')}@internal.io` : 'usuario@internal.io')
  const areaId = String(safeRaw.areaId || '').trim()
  const areaName = String(safeRaw.areaName || '').trim()
  const role = String(safeRaw.role || '').trim()
  const isApprover = Boolean(safeRaw.isApprover)
  const isQaCertifier = Boolean(safeRaw.isQaCertifier)
  const manuallyEdited = Boolean(safeRaw.manuallyEdited)
  const initials = computeUserInitials(name)
  const avatarStyle = typeof safeRaw.avatarStyle === 'string' ? safeRaw.avatarStyle : ''

  const rawAvatarCandidate =
    typeof safeRaw.avatar === 'string'
      ? safeRaw.avatar.trim()
      : typeof safeRaw.avatarUrl === 'string'
        ? safeRaw.avatarUrl.trim()
        : ''
  const cleanAvatar =
    !manuallyEdited && isLegacyAutoGeneratedEmailAvatar(rawAvatarCandidate)
      ? ''
      : rawAvatarCandidate

  const sortIndex = typeof safeRaw.sortIndex === 'number' ? safeRaw.sortIndex : 0
  const id = safeRaw.id || `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const createdAt = typeof safeRaw.createdAt === 'string' && safeRaw.createdAt ? safeRaw.createdAt : ''
  const updatedAt = typeof safeRaw.updatedAt === 'string' && safeRaw.updatedAt ? safeRaw.updatedAt : ''

  // Sprints asignados al usuario (garantizado siempre como arreglo vacío [] si viene nulo o indefinido)
  let assignedSprints = []
  if (Array.isArray(safeRaw.assignedSprints)) {
    assignedSprints = safeRaw.assignedSprints.map((s) => String(s || '').trim()).filter(Boolean)
  } else if (typeof safeRaw.assignedSprints === 'string' && safeRaw.assignedSprints.trim()) {
    assignedSprints = safeRaw.assignedSprints.split(',').map((s) => s.trim()).filter(Boolean)
  }

  const uid = typeof safeRaw.uid === 'string' && safeRaw.uid.trim() ? safeRaw.uid.trim() : ''
  const authUid =
    typeof safeRaw.authUid === 'string' && safeRaw.authUid.trim() ? safeRaw.authUid.trim() : ''
  const status =
    typeof safeRaw.status === 'string' && safeRaw.status.trim() ? safeRaw.status.trim() : ''
  const source =
    typeof safeRaw.source === 'string' && safeRaw.source.trim() ? safeRaw.source.trim() : ''

  return {
    id,
    name,
    email,
    areaId,
    areaName,
    role,
    isApprover,
    isQaCertifier,
    manuallyEdited,
    avatarStyle,
    avatar: cleanAvatar,
    avatarUrl: cleanAvatar,
    initials,
    sortIndex,
    assignedSprints,
    ...(uid ? { uid } : {}),
    ...(authUid ? { authUid } : {}),
    ...(status ? { status } : {}),
    ...(source ? { source } : {}),
    ...(safeRaw.isRegistered === true ? { isRegistered: true } : {}),
    ...(safeRaw.approved === true ? { approved: true } : {}),
    ...(safeRaw.emailVerified === true ? { emailVerified: true } : {}),
    ...(safeRaw.manuallyVerifiedByAdmin === true ? { manuallyVerifiedByAdmin: true } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    ...(safeRaw.isDemo ? { isDemo: true } : {})
  }
}

