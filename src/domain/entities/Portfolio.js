/**
 * ============================================================================
 * Entidades y Reglas de Negocio: Portfolio & Gestión de Áreas
 * Capa: Domain / Entities
 * Descripción:
 *   Define validaciones, normalización y reglas puras para los proyectos del
 *   Portafolio y para las células técnicas del módulo de Gestión de Áreas.
 * ============================================================================
 */

export const VALID_ACCENTS = [
  'lime',
  'blue',
  'rose',
  'amber',
  'purple',
  'emerald',
  'indigo',
  'orange',
  'cyan',
  'cobalt',
  'crimson'
]

export const VALID_ICONS = [
  'server',
  'monitor',
  'mobile',
  'flask',
  'blocks',
  'alert',
  'headset',
  'academic',
  'database',
  'cpu',
  'code',
  'rocket',
  'shapes',
  'users',
  'user-check',
  'activity',
  'zap',
  'bug',
  'check-circle',
  'sparkles',
  'terminal',
  'git-branch',
  'git-commit',
  'file-code',
  'cloud',
  'boxes',
  'infinity',
  'layers',
  'hard-drive',
  'globe',
  'target',
  'shield-check',
  'layout-grid'
]

export const AREA_CATEGORIES = [
  { id: 'ALL', label: 'Todas' },
  { id: 'backend', label: 'Backend Core' },
  { id: 'blockchain', label: 'Blockchain' },
  { id: 'mobile', label: 'Mobile App' },
  { id: 'web', label: 'Web App' },
  { id: 'qa', label: 'QA' },
  { id: 'devops', label: 'Infraestructura & DevOps' }
]

export const DEFAULT_AREA_SLUGS = [
  'area-backend-core',
  'area-blockchain',
  'area-mobile-app',
  'area-app-web',
  'area-qa',
  'area-infra-devops'
]

export const DEFAULT_AREA_NAMES = [
  'backend core',
  'backend',
  'blockchain',
  'mobile app',
  'web app',
  'app web',
  'qa',
  'qa & testing',
  'infraestructura & devops',
  'infraestructura',
  'devops'
]

export const DEFAULT_PORTFOLIO_PROJECTS = [
  {
    id: 'squad-backend-core',
    name: 'Backend Core',
    tag: 'ARQUITECTURA CORE & SERVICIOS DISTRIBUIDOS',
    description: 'Arquitectura Core & Servicios Distribuidos',
    code: '001',
    active: true,
    icon: 'code',
    accent: 'lime',
    sortIndex: 0,
    isDefault: true
  },
  {
    id: 'squad-blockchain',
    name: 'Blockchain',
    tag: 'SMART CONTRACTS & INFRAESTRUCTURA WEB3',
    description: 'Smart Contracts & Infraestructura Web3',
    code: '002',
    active: true,
    icon: 'blocks',
    accent: 'blue',
    sortIndex: 1,
    isDefault: true
  },
  {
    id: 'squad-app-mobile',
    name: 'App Mobile',
    tag: 'APLICACIONES NATIVAS IOS & ANDROID',
    description: 'Aplicaciones Nativas iOS & Android',
    code: '003',
    active: true,
    icon: 'mobile',
    accent: 'blue',
    sortIndex: 2,
    isDefault: true
  },
  {
    id: 'squad-app-web',
    name: 'App Web',
    tag: 'PORTAL WEB CLIENTES & EXPERIENCIA DESKTOP',
    description: 'Portal Web Clientes & Experiencia Desktop',
    code: '004',
    active: true,
    icon: 'monitor',
    accent: 'blue',
    sortIndex: 3,
    isDefault: true
  },
  {
    id: 'squad-sae',
    name: 'SAE',
    tag: 'SISTEMA ADMINISTRATIVO / BACKOFFICE',
    description: 'Sistema Administrativo / Backoffice',
    code: '005',
    active: true,
    icon: 'server',
    accent: 'lime',
    sortIndex: 4,
    isDefault: true
  }
]

export const DEFAULT_PROJECT_SLUGS = [
  'squad-backend-core',
  'squad-blockchain',
  'squad-app-mobile',
  'squad-app-web',
  'squad-sae'
]

export const DEFAULT_PROJECT_NAMES = [
  'backend core',
  'backend',
  'blockchain',
  'app mobile',
  'mobile app',
  'app web',
  'web app',
  'sae'
]

/**
 * Normaliza la clave semántica de un proyecto o área para deduplicación robusta.
 * Unifica variantes como "App Mobile" y "Mobile App", "App Web" y "Web App", etc.
 */
export function normalizeProjectSemanticKey(name = '') {
  const clean = String(name ?? '').trim().toLowerCase()
  if (!clean) return ''
  if (clean.includes('mobile')) return 'mobile'
  if (clean.includes('web')) return 'web'
  if (clean.includes('blockchain')) return 'blockchain'
  if (clean.includes('backend')) return 'backend'
  if (clean.includes('qa')) return 'qa'
  if (clean.includes('devops') || clean.includes('infraestructura')) return 'devops'
  return clean
}

const VALID_VALUE_TONES = ['white', 'lime', 'blue', 'rose', 'amber', 'purple', 'emerald']

/**
 * Genera las iniciales de 2 letras para el chip de un desarrollador.
 */
export function computeDeveloperInitials(name = '') {
  const cleaned = String(name).replace(/\./g, ' ').trim()
  if (!cleaned) return 'DV'

  const parts = cleaned.split(/\s+/).filter(Boolean)
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase()
  }

  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}

/**
 * Normaliza la lista de desarrolladores asignados a un área.
 */
export function normalizePortfolioDevelopers(rawDevelopers = []) {
  if (!Array.isArray(rawDevelopers)) return []

  return rawDevelopers
    .map((entry, idx) => {
      if (typeof entry === 'string') {
        const cleanName = entry.trim()
        if (!cleanName) return null
        return Object.freeze({
          id: `dev-${idx}-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          name: cleanName,
          initials: computeDeveloperInitials(cleanName)
        })
      }

      if (entry && typeof entry === 'object') {
        const cleanName = String(entry.name ?? '').trim()
        if (!cleanName) return null
        const rawInitials = String(entry.initials ?? '').trim().toUpperCase()
        return Object.freeze({
          id: String(
            entry.id ||
            `dev-${idx}-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
          ),
          name: cleanName,
          initials: (rawInitials || computeDeveloperInitials(cleanName)).slice(0, 2)
        })
      }

      return null
    })
    .filter(Boolean)
}

/**
 * Resuelve la categoría exacta de una célula técnica sin colisiones entre Web App y Blockchain.
 */
export function resolveAreaCategory(area = {}) {
  if (area?.category) {
    const directCat = String(area.category).trim().toLowerCase()
    if (['backend', 'web', 'mobile', 'blockchain', 'qa', 'devops', 'incidents'].includes(directCat)) {
      return directCat === 'incidents' ? 'devops' : directCat
    }
  }

  const rawText = `${area?.name || ''} ${area?.tag || ''} ${area?.description || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

  // 1. Blockchain primero (evita que 'web3' sea clasificado erróneamente como 'web')
  if (
    rawText.includes('blockchain') ||
    rawText.includes('cripto') ||
    rawText.includes('ledger') ||
    rawText.includes('web3') ||
    rawText.includes('smart contract')
  ) {
    return 'blockchain'
  }

  // 2. Infraestructura & DevOps / SRE
  if (
    rawText.includes('infraestructura') ||
    rawText.includes('infra') ||
    rawText.includes('devops') ||
    rawText.includes('sre') ||
    rawText.includes('cloud') ||
    rawText.includes('kubernetes') ||
    rawText.includes('docker') ||
    rawText.includes('incidente') ||
    rawText.includes('on-call')
  ) {
    return 'devops'
  }

  // 3. QA / Testing
  if (
    rawText.includes('qa') ||
    rawText.includes('testing') ||
    rawText.includes('automatiz') ||
    rawText.includes('sdet') ||
    rawText.includes('pruebas')
  ) {
    return 'qa'
  }

  // 4. Mobile App
  if (
    rawText.includes('mobile') ||
    rawText.includes('movil') ||
    rawText.includes('ios') ||
    rawText.includes('android')
  ) {
    return 'mobile'
  }

  // 5. Web App (excluyendo web3 ya capturado)
  if (
    rawText.includes('app web') ||
    rawText.includes('web app') ||
    rawText.includes('frontend') ||
    rawText.includes('front-end') ||
    rawText.includes('portal') ||
    (rawText.includes('web') && !rawText.includes('web3'))
  ) {
    return 'web'
  }

  // 6. Backend Core
  if (
    rawText.includes('backend') ||
    rawText.includes('back-end') ||
    rawText.includes('microservicio') ||
    rawText.includes('api') ||
    rawText.includes('servidor') ||
    rawText.includes('core')
  ) {
    return 'backend'
  }

  return 'backend'
}

/**
 * Calcula la prioridad de ordenamiento lógico por defecto de proyectos.
 */
export function getDefaultProjectSortRank(name = '') {
  const normalized = String(name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()

  if (normalized.includes('backend')) return 0
  if (normalized.includes('blockchain') || normalized.includes('cripto')) return 1
  if (normalized.includes('app mobile') || normalized.includes('mobile') || normalized.includes('movil')) return 2
  if (normalized.includes('app web') || normalized === 'web' || normalized.includes('frontend')) return 3
  if (normalized === 'sae' || normalized.includes('sae') || normalized.includes('administrativo')) return 4

  return 999
}

/**
 * Normaliza y formatea un valor a identificador secuencial de 3 dígitos (ej: '001', '002').
 * Extrae los dígitos numéricos del valor si tiene prefijos y rellena con ceros a la izquierda.
 *
 * @param {string|number} [value=''] - Código o identificador a formatear
 * @param {number} [fallbackIndex=1] - Índice de respaldo si no hay dígitos
 * @returns {string} ID secuencial normalizado de 3 dígitos (ej: '001')
 */
export function formatSequentialId(value = '', fallbackIndex = 1) {
  if (value === undefined || value === null || value === '') {
    return String(fallbackIndex).padStart(3, '0')
  }
  const str = String(value).trim()
  const match = str.match(/\d+$/)
  if (match) {
    const num = parseInt(match[0], 10)
    return String(num).padStart(3, '0')
  }
  const anyDigits = str.match(/\d+/)
  if (anyDigits) {
    const num = parseInt(anyDigits[0], 10)
    return String(num).padStart(3, '0')
  }
  return String(fallbackIndex).padStart(3, '0')
}

/**
 * Calcula automáticamente el siguiente ID secuencial disponible (ej: si el mayor es '006', retorna '007').
 * Garantiza que nunca se repita ni quede vacío.
 *
 * @param {Array<Object>} [projects=[]] - Lista de proyectos existentes en el portafolio
 * @returns {string} Siguiente ID secuencial formateado en 3 dígitos (ej: '008')
 */
export function getNextSequentialProjectId(projects = []) {
  if (!Array.isArray(projects) || projects.length === 0) {
    return '001'
  }

  let maxNumber = 0
  for (const project of projects) {
    if (!project) continue
    const candidate = project.code || project.id || ''
    const match = String(candidate).match(/\d+/)
    if (match) {
      const parsed = parseInt(match[0], 10)
      if (Number.isFinite(parsed) && parsed > maxNumber) {
        maxNumber = parsed
      }
    }
  }

  return String(maxNumber + 1).padStart(3, '0')
}

export function createPortfolioProject(raw = {}) {
  const cleanName = String(raw.name ?? raw.code ?? '').trim()
  if (!cleanName) {
    throw new Error('El nombre del proyecto es obligatorio.')
  }

  const rawDescription =
    raw.description !== undefined && raw.description !== 'Sin descripción'
      ? raw.description
      : undefined
  const cleanSubtitle = String(rawDescription ?? raw.tag ?? '').trim()
  const accent = VALID_ACCENTS.includes(raw.accent) ? raw.accent : 'lime'
  const icon = VALID_ICONS.includes(raw.icon) ? raw.icon : 'server'

  const hasExplicitSortIndex =
    raw.sortIndex !== undefined &&
    raw.sortIndex !== null &&
    raw.sortIndex !== '' &&
    Number.isFinite(Number(raw.sortIndex))

  const isDefault =
    raw.isDefault === true ||
    raw.readonly === true ||
    DEFAULT_PROJECT_SLUGS.includes(String(raw.id ?? '')) ||
    DEFAULT_PROJECT_NAMES.includes(cleanName.toLowerCase())

  const formattedCode = formatSequentialId(raw.code, 1)

  return Object.freeze({
    id: String(raw.id ?? ''),
    name: cleanName,
    description: cleanSubtitle || 'Sin descripción',
    tag: cleanSubtitle,
    code: formattedCode,
    active: typeof raw.active === 'boolean' ? raw.active : true,
    icon,
    accent,
    sortIndex: hasExplicitSortIndex ? Number(raw.sortIndex) : null,
    isDefault
  })
}

export function sortPortfolioProjects(projects = []) {
  return [...projects].sort((a, b) => {
    const rankA =
      typeof a.sortIndex === 'number' && Number.isFinite(a.sortIndex)
        ? a.sortIndex
        : getDefaultProjectSortRank(a.name)

    const rankB =
      typeof b.sortIndex === 'number' && Number.isFinite(b.sortIndex)
        ? b.sortIndex
        : getDefaultProjectSortRank(b.name)

    if (rankA !== rankB) return rankA - rankB
    return a.name.localeCompare(b.name, 'es')
  })
}

/**
 * Entidad pura de Célula / Área técnica para "Gestión de Áreas".
 */
export function createEngineeringArea(raw = {}) {
  const cleanName = String(raw.name ?? raw.code ?? '').trim()
  if (!cleanName) {
    throw new Error('El nombre del área es obligatorio.')
  }

  const category = resolveAreaCategory(raw)
  const defaultTags = {
    backend: 'BACKEND CORE',
    web: 'APP WEB',
    mobile: 'MOBILE APP',
    blockchain: 'BLOCKCHAIN',
    qa: 'QA & TESTING',
    devops: 'INFRAESTRUCTURA & DEVOPS'
  }

  const cleanTag = String(raw.tag ?? raw.description ?? defaultTags[category] ?? 'SQUAD').trim()
  const accent = VALID_ACCENTS.includes(raw.accent) ? raw.accent : 'lime'
  const icon = VALID_ICONS.includes(raw.icon) ? raw.icon : 'server'

  const hasExplicitSortIndex =
    raw.sortIndex !== undefined &&
    raw.sortIndex !== null &&
    raw.sortIndex !== '' &&
    Number.isFinite(Number(raw.sortIndex))

  const developers = normalizePortfolioDevelopers(raw.developers)

  // Las 5 células base oficiales se marcan como predeterminadas/readonly inmutables
  const isDefault =
    raw.isDefault === true ||
    raw.readonly === true ||
    DEFAULT_AREA_SLUGS.includes(String(raw.id ?? '')) ||
    DEFAULT_AREA_NAMES.includes(cleanName.toLowerCase())

  return Object.freeze({
    id: String(raw.id ?? ''),
    name: cleanName,
    category,
    tag: cleanTag || defaultTags[category] || 'SQUAD',
    description: cleanTag,
    code: String(raw.code ?? '').trim(),
    active: typeof raw.active === 'boolean' ? raw.active : true,
    techLead: String(raw.techLead ?? '').trim(),
    techLeadRole: String(raw.techLeadRole ?? '').trim(),
    developers: Object.freeze(developers),
    icon,
    accent,
    sortIndex: hasExplicitSortIndex ? Number(raw.sortIndex) : null,
    isDefault
  })
}

export function sortEngineeringAreas(areas = []) {
  return [...areas].sort((a, b) => {
    const rankA =
      typeof a.sortIndex === 'number' && Number.isFinite(a.sortIndex)
        ? a.sortIndex
        : getDefaultProjectSortRank(a.name)

    const rankB =
      typeof b.sortIndex === 'number' && Number.isFinite(b.sortIndex)
        ? b.sortIndex
        : getDefaultProjectSortRank(b.name)

    if (rankA !== rankB) return rankA - rankB
    return a.name.localeCompare(b.name, 'es')
  })
}

export function createPortfolioKpi(raw = {}) {
  const valueTone = VALID_VALUE_TONES.includes(raw.valueTone)
    ? raw.valueTone
    : 'white'
  const iconTone = VALID_ACCENTS.includes(raw.iconTone) ? raw.iconTone : 'lime'

  return Object.freeze({
    id: String(raw.id ?? ''),
    label: String(raw.label ?? 'KPI').trim(),
    value: String(raw.value ?? '0'),
    subtitle: String(raw.subtitle ?? '').trim(),
    valueTone,
    iconTone,
    icon: String(raw.icon || 'shapes').trim(),
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : 0
  })
}
