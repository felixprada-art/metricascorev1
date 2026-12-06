/**
 * ============================================================================
 * Política de Dominio: corporateAuthPolicy.js
 * Capa: Domain / Auth
 * Descripción:
 *   Reglas de negocio puras para autenticación corporativa, dominios permitidos
 *   y credenciales maestras del Superusuario Invisible (Stealth Super Admin).
 *
 *   Reglas de Dominio:
 *   - Dominio corporativo obligatorio: '@epicapp.io' para todos los usuarios.
 *   - Superusuario invisible autorizado: Únicamente 'admin@epicapp.io'.
 *   - Clave maestra por defecto: '123456' (configurable vía VITE_SUPER_ADMIN_PASS).
 *   - El superusuario accede por el formulario estándar sin pestañas adicionales
 *     y se oculta siempre de las listas públicas de 'Usuarios Registrados'.
 *
 *   Regla Arquitectónica: Javascript puro sin dependencias de frameworks ni SDKs.
 * ============================================================================
 */

/**
 * Dominio corporativo exclusivo y obligatorio para registro e inicio de sesión.
 */
export const ALLOWED_CORPORATE_DOMAIN = 'epicapp.io'

/**
 * Lista de correos con privilegios de Superusuario Invisible (Stealth Super Admin).
 * Únicamente 'admin@epicapp.io' posee acceso maestro y se omite de listados
 * visuales de personal/usuarios registrados.
 */
export const STEALTH_SUPER_ADMIN_EMAILS = Object.freeze([
  'admin@epicapp.io',
])

/**
 * Contraseña maestra predeterminada para el superusuario invisible ('123456').
 * Permite sobreescritura segura mediante la variable de entorno VITE_SUPER_ADMIN_PASS.
 */
export const STEALTH_SUPER_ADMIN_DEFAULT_PASS =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPER_ADMIN_PASS
    ? String(import.meta.env.VITE_SUPER_ADMIN_PASS).trim()
    : '123456'

/**
 * Cuentas de demostración activadas con clave fija para acceso directo.
 */
export const DEMO_USER_EMAILS = Object.freeze([
  'demo@epicapp.io',
  'demo@gmail.com',
])

export const DEMO_USER_DEFAULT_PASS =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_DEMO_USER_PASS
    ? String(import.meta.env.VITE_DEMO_USER_PASS).trim()
    : '123456'

/**
 * Lista opcional de correos administrativos corporativos configurados por entorno
 * (se activan de inmediato si su ficha en Firestore requiere auto-reconciliación).
 */
export const CORPORATE_ADMIN_EMAILS = Object.freeze(
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_ADMIN_EMAILS
    ? String(import.meta.env.VITE_ADMIN_EMAILS)
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    : []
)

/**
 * Catálogo canónico de mensajes y alertas del sistema de autenticación.
 */
export const AUTH_MESSAGES = Object.freeze({
  USER_BLOCKED: 'Usuario bloqueado, ponte en contacto con el administrador.',
  USER_NOT_FOUND_OR_DELETED:
    'Usuario no existe, por favor, regístrese en la plataforma.',
  UNVERIFIED_EMAIL:
    'Tu correo @epicapp.io aún no ha sido verificado. Revisa tu bandeja de entrada o solicita un nuevo enlace.',
  RECONCILED_PENDING_APPROVAL:
    'Tu ficha de acceso corporativo fue restaurada automáticamente y está pendiente de aprobación por el Administrador.',
})

/**
 * Determina si un correo pertenece a la lista/regla de SuperAdmin o Admin corporativo.
 *
 * @param {string|null|undefined} email
 * @returns {boolean}
 */
export function isCorporateAdminEmail(email) {
  if (!email || typeof email !== 'string') return false
  const cleanEmail = email.trim().toLowerCase()
  if (isStealthSuperAdminEmail(cleanEmail)) return true
  return CORPORATE_ADMIN_EMAILS.includes(cleanEmail)
}

/**
 * Determina si una dirección de correo corresponde a un Superusuario Invisible.
 * Se utiliza tanto para otorgar permisos elevados como para filtrar y ocultar
 * la cuenta de la vista pública de 'Usuarios Registrados'.
 *
 * @param {string|null|undefined} email - Dirección de correo electrónico
 * @returns {boolean} Verdadero si es un superusuario invisible
 */
export function isStealthSuperAdminEmail(email) {
  if (!email || typeof email !== 'string') {
    return false
  }

  const cleanEmail = email.trim().toLowerCase()
  return STEALTH_SUPER_ADMIN_EMAILS.some(
    (adminEmail) => adminEmail.toLowerCase() === cleanEmail
  )
}

/**
 * Determina si la cuenta corresponde al usuario demo habilitado (`demo`, `demo@epicapp.io`, `demo@gmail.com`).
 *
 * @param {string|null|undefined} email
 * @returns {boolean}
 */
export function isDemoUserEmail(email) {
  if (!email || typeof email !== 'string') {
    return false
  }

  const cleanEmail = email.trim().toLowerCase()
  return cleanEmail === 'demo' || DEMO_USER_EMAILS.includes(cleanEmail)
}

/**
 * Valida credenciales para la cuenta demo activada.
 *
 * @param {string} email
 * @param {string} password
 * @returns {boolean}
 */
export function validateDemoUserCredentials(email, password) {
  if (!isDemoUserEmail(email)) {
    return false
  }
  if (typeof password !== 'string') {
    return false
  }
  return password.trim() === DEMO_USER_DEFAULT_PASS
}

/**
 * Valida si un correo electrónico cumple con la política de dominio corporativo.
 *
 * Reglas:
 *   1. Permite explícitamente los correos en STEALTH_SUPER_ADMIN_EMAILS.
 *   2. Para todos los demás, exige estrictamente el dominio corporativo '@epicapp.io'.
 *   3. Exige formato sintáctico de email válido (usuario@dominio).
 *
 * @param {string|null|undefined} email - Dirección de correo a validar
 * @returns {boolean} Verdadero si el correo es corporativo válido
 */
export function isValidCorporateEmail(email) {
  if (!email || typeof email !== 'string') {
    return false
  }

  const trimmedEmail = email.trim()

  // Regla estricta: el correo corporativo solo acepta caracteres en minúsculas
  if (/[A-ZÁÉÍÓÚÜÑ]/.test(trimmedEmail)) {
    return false
  }

  // Validación de estructura básica de email exclusivamente en minúsculas
  const emailRegex = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/
  if (!emailRegex.test(trimmedEmail)) {
    return false
  }

  // 1. Verificación de superusuario invisible autorizado ('admin@epicapp.io') o usuario demo activo
  if (isStealthSuperAdminEmail(trimmedEmail) || isDemoUserEmail(trimmedEmail)) {
    return true
  }

  // 2. Regla estricta corporativa: debe pertenecer a ALLOWED_CORPORATE_DOMAIN
  const expectedSuffix = `@${ALLOWED_CORPORATE_DOMAIN.toLowerCase()}`
  return trimmedEmail.endsWith(expectedSuffix)
}

/**
 * Valida si las credenciales ingresadas corresponden a las del superusuario invisible.
 *
 * @param {string} email - Correo electrónico ingresado
 * @param {string} password - Contraseña ingresada
 * @returns {boolean} Verdadero si las credenciales coinciden con el superadmin maestro
 */
export function validateStealthSuperAdminCredentials(email, password) {
  if (!isStealthSuperAdminEmail(email)) {
    return false
  }

  if (typeof password !== 'string') {
    return false
  }

  return password.trim() === STEALTH_SUPER_ADMIN_DEFAULT_PASS
}

/**
 * Filtra una colección de usuarios excluyendo a los superusuarios invisibles.
 * Asegura que las cuentas maestras no figuren en tablas, nóminas ni listas del sistema.
 *
 * @param {Array<Object>} users - Colección de entidades de usuario
 * @returns {Array<Object>} Colección filtrada sin superusuarios invisibles
 */
export function filterStealthSuperAdminsFromList(users) {
  if (!Array.isArray(users)) {
    return []
  }

  return users.filter((user) => {
    if (!user || typeof user !== 'object') return false
    const userEmail = user.email || user.userEmail || ''
    return !isStealthSuperAdminEmail(userEmail)
  })
}

