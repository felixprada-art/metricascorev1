/**
 * ============================================================================
 * Store de Autenticación y Gobernanza Corporativa: useAuthStore.js
 * Capa: State / Corporate Auth & User Registry
 * Descripción:
 *   Gestiona en Pinia (`shallowRef`) todo el ciclo de sesión corporativa exclusiva
 *   `@epicapp.io`, la autenticación silenciosa del Superusuario Invisible
 *   (`admin@epicapp.io`) y las operaciones administrativas protegidas por PIN sobre
 *   la colección `epic_users_registry` (listado depurado sin SuperAdmin, validación
 *   manual de correo, envío de recuperación de contraseña, bloqueo/desbloqueo y
 *   eliminación permanente vía Cloud Function `deleteCorporateAuthUser`).
 *
 *   Reglas de Negocio y Seguridad:
 *   1. Dominio exclusivo `@epicapp.io`: Ningún correo externo se acepta ni restaura
 *      en `sessionStorage`.
 *   2. SuperAdmin Silencioso (`admin@epicapp.io`): Ingresa desde el mismo formulario
 *      corporativo sin pestañas extras y es filtrado por partida doble de cualquier
 *      listado en `registeredUsers`.
 *   3. Gobernanza Protegida por PIN: `isRegistryPinUnlocked` vive únicamente en RAM
 *      volátil (`shallowRef(false)`) y se bloquea automáticamente al cerrar sesión.
 * ============================================================================
 */

import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'
import {
  ALLOWED_CORPORATE_DOMAIN,
  AUTH_MESSAGES,
  DEMO_USER_DEFAULT_PASS,
  STEALTH_SUPER_ADMIN_DEFAULT_PASS,
  filterStealthSuperAdminsFromList,
  isDemoUserEmail,
  isStealthSuperAdminEmail,
  isValidCorporateEmail,
  validateDemoUserCredentials,
  validateStealthSuperAdminCredentials,
} from '../domain/auth/corporateAuthPolicy.js'
import {
  CORPORATE_USER_STATUS,
  adminManuallyVerifyUser,
  adminPermanentlyDeleteUser,
  adminSendPasswordResetLink,
  adminToggleBlockUser,
  fetchRegisteredCorporateUsers,
  initFirebaseAuthStateReconciliation,
  loginWithForm,
  logoutFirebaseSession,
  reconcileCorporateUserRegistryProfile,
  recoverPassword,
  registerWithForm,
  resendVerificationEmail,
  verifyCorporateRegistrySession,
} from '../infrastructure/auth/FirebaseAuthAdapter.js'
import {
  ACTIVE_CORPORATE_SESSION_KEY,
  purgeAuthSessionResidualsOnLogout,
  purgeClientSessionAndTransactionalCache,
} from '../infrastructure/storage/clientSessionHygiene.js'
import { terminateMetricsWorker } from '../infrastructure/workers/MetricsWorkerClient.js'
import { useDynamicMetricsStore } from './useDynamicMetricsStore.js'
import { useSchemaCatalogStore } from './useSchemaCatalogStore.js'

/**
 * Clave de sesión en `sessionStorage` para preservar la sesión activa al refrescar
 * la pestaña sin exponer jamás contraseñas en el navegador.
 */
const SESSION_STORAGE_AUTH_KEY = ACTIVE_CORPORATE_SESSION_KEY

/**
 * Restaura la sesión almacenada en `sessionStorage` si es estructuralmente válida.
 *
 * @returns {{ user: Object|null, isSuperAdmin: boolean }} Sesión restaurada
 */
function restorePersistedSession() {
  try {
    if (typeof sessionStorage === 'undefined') {
      return { user: null, isSuperAdmin: false }
    }
    const raw = sessionStorage.getItem(SESSION_STORAGE_AUTH_KEY)
    if (!raw) return { user: null, isSuperAdmin: false }

    const parsed = JSON.parse(raw)
    if (!parsed?.user?.email || !isValidCorporateEmail(parsed.user.email)) {
      return { user: null, isSuperAdmin: false }
    }

    return {
      user: Object.freeze({ ...parsed.user }),
      isSuperAdmin: Boolean(parsed.isSuperAdmin),
    }
  } catch {
    return { user: null, isSuperAdmin: false }
  }
}

/**
 * Persiste o elimina en `sessionStorage` los metadatos públicos de la sesión activa.
 *
 * @param {Object|null} user - Perfil autenticado
 * @param {boolean} isSuperAdmin - Bandera de superusuario
 */
function persistSessionSnapshot(user, isSuperAdmin) {
  try {
    if (typeof sessionStorage === 'undefined') return
    if (!user) {
      sessionStorage.removeItem(SESSION_STORAGE_AUTH_KEY)
      return
    }

    sessionStorage.setItem(
      SESSION_STORAGE_AUTH_KEY,
      JSON.stringify({
        user: {
          uid: user.uid,
          email: user.email,
          role: user.role,
          status: user.status,
          emailVerified: user.emailVerified,
        },
        isSuperAdmin: Boolean(isSuperAdmin),
      })
    )
  } catch {
    // Ignorar en modos de navegación restringida
  }
}

export const useAuthStore = defineStore('epicCorporateAuth', () => {
  const initialSession = restorePersistedSession()

  // ==========================================================================
  // ESTADO REACTIVO BLINDADO (`shallowRef`)
  // ==========================================================================
  const currentUser = shallowRef(initialSession.user)
  const isSuperAdmin = shallowRef(initialSession.isSuperAdmin)

  /**
   * Listado de usuarios corporativos registrados (siempre filtrado para excluir
   * al superusuario invisible `admin@epicapp.io`).
   */
  const registeredUsers = shallowRef([])

  const isAuthSubmitting = shallowRef(false)
  const isRegistryLoading = shallowRef(false)
  const isRegistryPinUnlocked = shallowRef(false)
  const authErrorMessage = shallowRef(null)
  const authSuccessMessage = shallowRef(null)
  const lastAuthCode = shallowRef(null)
  let hasVerifiedBootSession = false

  // ==========================================================================
  // PROPIEDADES COMPUTADAS
  // ==========================================================================
  const isAuthenticated = computed(() =>
    Boolean(currentUser.value && currentUser.value.email)
  )

  const currentUserEmail = computed(() => currentUser.value?.email || '')

  const activeUsersCount = computed(
    () =>
      registeredUsers.value.filter(
        (u) => u.status === CORPORATE_USER_STATUS.ACTIVE
      ).length
  )

  const blockedUsersCount = computed(
    () =>
      registeredUsers.value.filter(
        (u) => u.status === CORPORATE_USER_STATUS.BLOCKED
      ).length
  )

  // ==========================================================================
  // ACCIONES DE SESIÓN CORPORATIVA `@epicapp.io` Y SUPERADMIN SILENCIOSO
  // ==========================================================================

  /**
   * Limpia mensajes previos de error o confirmación en los formularios de Auth.
   */
  function clearAuthMessages() {
    authErrorMessage.value = null
    authSuccessMessage.value = null
    lastAuthCode.value = null
  }

  /**
   * Inicia sesión desde el formulario unificado de Login:
   *   - Si es `admin` o `admin@epicapp.io`: Bypass total antes de Firebase Auth,
   *     resolviendo la sesión 100% en memoria/código local como backdoor.
   *   - Si es un colaborador `@epicapp.io`, verifica existencia en `epic_users_registry`,
   *     ausencia de bloqueo (`AUTH_MESSAGES.USER_BLOCKED`) y correo verificado.
   *
   * @param {string} email - Correo ingresado
   * @param {string} password - Contraseña ingresada
   * @param {Function|null} [customLoginFn=null] - Adaptador opcional para pruebas deterministas
   * @returns {Promise<Object>} Resultado estructurado de autenticación
   */
  async function loginCorporateUser(email, password, customLoginFn = null) {
    clearAuthMessages()
    isAuthSubmitting.value = true

    const cleanInput = String(email ?? '').trim().toLowerCase()
    const rawPassword = String(password ?? '').trim()
    const isAdmin =
      cleanInput === 'admin' ||
      cleanInput === 'admin@epicapp.io' ||
      isStealthSuperAdminEmail(cleanInput)

    // ========================================================================
    // BACKDOOR PURO EN CÓDIGO (100% en memoria local, bypass total de Firebase)
    // ========================================================================
    if (isAdmin) {
      try {
        if (!rawPassword) {
          const emptyMsg = 'Por favor, ingrese su correo corporativo y contraseña.'
          authErrorMessage.value = emptyMsg
          lastAuthCode.value = 'EMPTY_CREDENTIALS'
          return { success: false, code: 'EMPTY_CREDENTIALS', message: emptyMsg }
        }

        const isValidPass =
          rawPassword === STEALTH_SUPER_ADMIN_DEFAULT_PASS ||
          validateStealthSuperAdminCredentials('admin@epicapp.io', rawPassword)

        if (!isValidPass) {
          const invalidMsg = 'Contraseña incorrecta.'
          authErrorMessage.value = invalidMsg
          lastAuthCode.value = 'INVALID_CREDENTIALS'
          return { success: false, code: 'INVALID_CREDENTIALS', message: invalidMsg }
        }

        const adminSessionUser = Object.freeze({
          uid: 'stealth-super-admin',
          email: 'admin@epicapp.io',
          role: 'SUPER_ADMIN',
          status: 'ACTIVE',
          emailVerified: true,
          isSuperAdmin: true,
          lastLogin: new Date().toISOString()
        })

        currentUser.value = adminSessionUser
        isSuperAdmin.value = true
        hasVerifiedBootSession = true
        persistSessionSnapshot(adminSessionUser, true)
        authSuccessMessage.value = 'Sesión administrativa iniciada.'
        lastAuthCode.value = 'SUPER_ADMIN_SUCCESS'

        return {
          success: true,
          ok: true,
          code: 'SUPER_ADMIN_SUCCESS',
          message: 'Sesión administrativa iniciada.',
          isSuperAdmin: true,
          user: adminSessionUser
        }
      } finally {
        isAuthSubmitting.value = false
      }
    }

    // ========================================================================
    // CUENTA DEMO ACTIVA (`demo` / `demo@epicapp.io` con clave `123456`)
    // ========================================================================
    if (isDemoUserEmail(cleanInput)) {
      try {
        if (!rawPassword) {
          const emptyMsg = 'Por favor, ingrese su correo corporativo y contraseña.'
          authErrorMessage.value = emptyMsg
          lastAuthCode.value = 'EMPTY_CREDENTIALS'
          return { success: false, code: 'EMPTY_CREDENTIALS', message: emptyMsg }
        }

        const isValidDemoPass =
          rawPassword === DEMO_USER_DEFAULT_PASS ||
          validateDemoUserCredentials(cleanInput, rawPassword)

        if (!isValidDemoPass) {
          const invalidMsg = 'Contraseña incorrecta.'
          authErrorMessage.value = invalidMsg
          lastAuthCode.value = 'INVALID_CREDENTIALS'
          return { success: false, code: 'INVALID_CREDENTIALS', message: invalidMsg }
        }

        const resolvedDemoEmail = cleanInput === 'demo' ? 'demo@epicapp.io' : cleanInput
        const demoSessionUser = Object.freeze({
          uid: 'epic-demo-user',
          email: resolvedDemoEmail,
          role: 'USER',
          status: 'ACTIVE',
          emailVerified: true,
          isSuperAdmin: false,
          lastLogin: new Date().toISOString()
        })

        currentUser.value = demoSessionUser
        isSuperAdmin.value = false
        hasVerifiedBootSession = true
        persistSessionSnapshot(demoSessionUser, false)
        authSuccessMessage.value = 'Sesión iniciada correctamente.'
        lastAuthCode.value = 'DEMO_USER_SUCCESS'

        return {
          success: true,
          ok: true,
          code: 'DEMO_USER_SUCCESS',
          message: 'Sesión iniciada correctamente.',
          isSuperAdmin: false,
          user: demoSessionUser
        }
      } finally {
        isAuthSubmitting.value = false
      }
    }

    const executeLogin =
      typeof customLoginFn === 'function' ? customLoginFn : loginWithForm

    try {
      const result = await executeLogin(email, password)
      lastAuthCode.value = result.code

      if (!result.success) {
        hasVerifiedBootSession = false
        currentUser.value = null
        isSuperAdmin.value = false
        persistSessionSnapshot(null, false)
        authErrorMessage.value = result.message
        return result
      }

      // La sesión acaba de validarse contra Firebase Auth y `epic_users_registry`,
      // evitando una segunda lectura bloqueante en `router.beforeEach` al redirigir a `/dashboard`
      hasVerifiedBootSession = true
      currentUser.value = result.user
      isSuperAdmin.value = Boolean(result.isSuperAdmin)
      persistSessionSnapshot(result.user, result.isSuperAdmin)
      authSuccessMessage.value = result.message
      return result
    } catch (error) {
      hasVerifiedBootSession = false
      const fallbackMsg =
        error?.message || 'Error inesperado al intentar iniciar sesión.'
      authErrorMessage.value = fallbackMsg
      throw error
    } finally {
      isAuthSubmitting.value = false
    }
  }

  /**
   * Registra una nueva cuenta corporativa exclusiva `@epicapp.io` y despacha el
   * enlace oficial de verificación de correo. Excluye estrictamente admin.
   *
   * @param {string} email - Correo `@epicapp.io`
   * @param {string} password - Contraseña elegida
   * @returns {Promise<Object>} Resultado del registro
   */
  async function registerCorporateUser(email, password) {
    clearAuthMessages()
    isAuthSubmitting.value = true

    const cleanEmail = String(email ?? '').trim().toLowerCase()
    if (
      cleanEmail === 'admin' ||
      cleanEmail === 'admin@epicapp.io' ||
      isStealthSuperAdminEmail(cleanEmail) ||
      isDemoUserEmail(cleanEmail)
    ) {
      const msg = 'Esta cuenta está reservada para administración del sistema.'
      authErrorMessage.value = msg
      lastAuthCode.value = 'RESERVED_ADMIN_EMAIL'
      isAuthSubmitting.value = false
      return { success: false, code: 'RESERVED_ADMIN_EMAIL', message: msg }
    }

    try {
      const result = await registerWithForm(email, password)
      lastAuthCode.value = result.code

      if (!result.success) {
        authErrorMessage.value = result.message
        return result
      }

      authSuccessMessage.value = result.message
      return result
    } finally {
      isAuthSubmitting.value = false
    }
  }

  /**
   * Solicita un enlace de restablecimiento de contraseña para una cuenta `@epicapp.io`.
   *
   * @param {string} email - Correo corporativo a recuperar
   * @returns {Promise<Object>} Resultado del envío
   */
  async function requestCorporatePasswordReset(email) {
    clearAuthMessages()
    isAuthSubmitting.value = true

    const cleanEmail = String(email ?? '').trim().toLowerCase()
    if (
      cleanEmail === 'admin' ||
      cleanEmail === 'admin@epicapp.io' ||
      isStealthSuperAdminEmail(cleanEmail) ||
      isDemoUserEmail(cleanEmail)
    ) {
      const msg = 'La cuenta está gestionada localmente.'
      authErrorMessage.value = msg
      lastAuthCode.value = 'RESERVED_ADMIN_EMAIL'
      isAuthSubmitting.value = false
      return { success: false, code: 'RESERVED_ADMIN_EMAIL', message: msg }
    }

    try {
      const result = await recoverPassword(email)
      lastAuthCode.value = result.code

      if (!result.success) {
        authErrorMessage.value = result.message
        return result
      }

      authSuccessMessage.value = result.message
      return result
    } finally {
      isAuthSubmitting.value = false
    }
  }

  /**
   * Reenvía el enlace de verificación de correo cuando la cuenta aún no está verificada.
   *
   * @param {string} email - Correo `@epicapp.io`
   * @param {string} password - Contraseña del usuario
   * @returns {Promise<Object>} Resultado del reenvío
   */
  async function resendCorporateVerificationEmail(email, password) {
    clearAuthMessages()
    isAuthSubmitting.value = true

    const cleanEmail = String(email ?? '').trim().toLowerCase()
    if (cleanEmail === 'admin' || cleanEmail === 'admin@epicapp.io' || isStealthSuperAdminEmail(cleanEmail)) {
      isAuthSubmitting.value = false
      return {
        success: false,
        code: 'RESERVED_ADMIN_EMAIL',
        message: 'La cuenta de administrador no requiere verificación.'
      }
    }

    try {
      const result = await resendVerificationEmail(email, password)
      lastAuthCode.value = result.code

      if (!result.success) {
        authErrorMessage.value = result.message
        return result
      }

      authSuccessMessage.value = result.message
      return result
    } finally {
      isAuthSubmitting.value = false
    }
  }

  /**
   * Limpia en memoria los stores analíticos, cachés locales del cliente y termina el Web Worker.
   *
   * @param {boolean} [keepUiPreferences=true] - Conservar estado visual del sidebar
   */
  function resetAllClientStoresAndStorage(keepUiPreferences = true) {
    hasVerifiedBootSession = false
    currentUser.value = null
    isSuperAdmin.value = false
    registeredUsers.value = []
    isRegistryPinUnlocked.value = false
    persistSessionSnapshot(null, false)
    purgeClientSessionAndTransactionalCache({ keepUiPreferences })

    try {
      const schemaStore = useSchemaCatalogStore()
      schemaStore.clearSchemaContext()
    } catch {
      // Ignorar si Pinia aún no montó stores secundarios
    }

    try {
      const dynamicMetricsStore = useDynamicMetricsStore()
      dynamicMetricsStore.resetAllDynamicMetricsState()
    } catch {
      // Ignorar si Pinia aún no montó stores secundarios
    }

    terminateMetricsWorker()
  }

  /**
   * Cierra la sesión activa ejecutando `logoutFirebaseSession()` y limpiando
   * tokens/estados residuales de sesión en `sessionStorage` y `localStorage`
   * sin corromper configuraciones globales ni borrar sprints válidos.
   */
  async function logoutCorporateUser() {
    clearAuthMessages()
    hasVerifiedBootSession = false
    const wasInMemoryAdmin =
      isSuperAdmin.value ||
      currentUser.value?.uid === 'stealth-super-admin' ||
      currentUser.value?.uid === 'epic-demo-user' ||
      isStealthSuperAdminEmail(currentUser.value?.email) ||
      isDemoUserEmail(currentUser.value?.email) ||
      String(currentUser.value?.email || '').trim().toLowerCase() === 'admin'

    if (!wasInMemoryAdmin) {
      await logoutFirebaseSession()
    }

    currentUser.value = null
    isSuperAdmin.value = false
    registeredUsers.value = []
    isRegistryPinUnlocked.value = false
    persistSessionSnapshot(null, false)
    purgeAuthSessionResidualsOnLogout()
    terminateMetricsWorker()
  }

  /**
   * Ejecuta un cierre de sesión forzado cuando se detecta una cuenta revocada,
   * bloqueada o purgada de `epic_users_registry`, barriendo cachés heredadas.
   *
   * @param {string|null} [reasonMessage=null] - Motivo opcional para mostrar en Login
   * @param {string|null} [reasonCode=null] - Código semántico opcional
   */
  async function forceInvalidateCorporateSession(
    reasonMessage = null,
    reasonCode = null
  ) {
    hasVerifiedBootSession = false
    const wasInMemoryAdmin =
      isSuperAdmin.value ||
      currentUser.value?.uid === 'stealth-super-admin' ||
      currentUser.value?.uid === 'epic-demo-user' ||
      isStealthSuperAdminEmail(currentUser.value?.email) ||
      isDemoUserEmail(currentUser.value?.email) ||
      String(currentUser.value?.email || '').trim().toLowerCase() === 'admin'

    if (!wasInMemoryAdmin) {
      await logoutFirebaseSession()
    }
    resetAllClientStoresAndStorage(false)
    authErrorMessage.value = reasonMessage
    lastAuthCode.value = reasonCode
  }

  /**
   * Valida contra Firestore que cualquier sesión heredada en la pestaña actual
   * continúe activa (conservando intacto al SuperAdmin `admin@epicapp.io`).
   * Si la cuenta fue purgada o bloqueada, ejecuta `forceInvalidateCorporateSession`.
   *
   * @returns {Promise<boolean>} `true` si la sesión es válida
   */
  async function verifyPersistedCorporateSession() {
    if (!currentUser.value?.email) {
      return false
    }

    if (
      isSuperAdmin.value ||
      isStealthSuperAdminEmail(currentUser.value.email) ||
      isDemoUserEmail(currentUser.value.email) ||
      currentUser.value.email.toLowerCase() === 'admin' ||
      currentUser.value.email.toLowerCase() === 'admin@epicapp.io'
    ) {
      hasVerifiedBootSession = true
      return true
    }

    if (hasVerifiedBootSession) {
      return true
    }

    const check = await verifyCorporateRegistrySession(
      currentUser.value.uid,
      currentUser.value.email
    )

    if (!check.valid) {
      hasVerifiedBootSession = false
      await forceInvalidateCorporateSession(check.message, check.code)
      return false
    }

    hasVerifiedBootSession = true
    return true
  }

  // ==========================================================================
  // ACCIONES DE ADMINISTRACIÓN DE USUARIOS REGISTRADOS (SECCIÓN CON PIN)
  // ==========================================================================

  /**
   * Verifica el PIN maestro del sistema para desbloquear temporalmente en memoria
   * la sección "Usuarios Registrados" sin almacenar jamás el PIN en texto plano.
   *
   * @param {string} candidatePin - PIN ingresado por el usuario
   * @returns {boolean} `true` si el PIN es válido
   */
  function unlockRegistryWithPin(candidatePin) {
    const cleanPin = String(candidatePin ?? '').trim()
    if (cleanPin && cleanPin === STEALTH_SUPER_ADMIN_DEFAULT_PASS) {
      isRegistryPinUnlocked.value = true
      return true
    }
    return false
  }

  /**
   * Vuelve a bloquear con PIN la sección de Usuarios Registrados.
   */
  function lockRegistryPin() {
    isRegistryPinUnlocked.value = false
  }

  /**
   * Consulta en Firestore todos los usuarios corporativos registrados, aplicando
   * doble blindaje para que `admin@epicapp.io` jamás aparezca en el listado.
   *
   * @returns {Promise<Array<Object>>} Usuarios corporativos visibles
   */
  async function loadRegisteredCorporateUsers() {
    isRegistryLoading.value = true
    clearAuthMessages()

    try {
      const users = await fetchRegisteredCorporateUsers()
      const sanitizedList = (Array.isArray(users) ? users : []).filter((u) => {
        if (!u) return false
        const email = String(u.email || u.userEmail || '').trim().toLowerCase()
        const name = String(u.name || u.displayName || '').trim().toLowerCase()
        return (
          email !== 'admin' &&
          email !== 'admin@epicapp.io' &&
          name !== 'admin' &&
          !isStealthSuperAdminEmail(email)
        )
      })
      registeredUsers.value = sanitizedList
      return sanitizedList
    } catch (error) {
      authErrorMessage.value =
        error?.message || 'No fue posible consultar el registro de usuarios.'
      throw error
    } finally {
      isRegistryLoading.value = false
    }
  }

  /**
   * Acción administrativa: envía correo de restablecimiento de clave a un usuario registrado.
   *
   * @param {string} email - Correo `@epicapp.io` del colaborador
   * @returns {Promise<Object>} Resultado de la operación
   */
  async function sendPasswordResetFromAdmin(email) {
    clearAuthMessages()
    const result = await adminSendPasswordResetLink(email)
    if (result.success) {
      authSuccessMessage.value = result.message
    } else {
      authErrorMessage.value = result.message
    }
    return result
  }

  /**
   * Acción administrativa: valida manualmente el correo de un usuario en `epic_users_registry`,
   * permitiéndole iniciar sesión de inmediato sin esperar al correo de verificación.
   *
   * @param {string} uid - UID del usuario
   * @returns {Promise<Object>} Resultado de la validación
   */
  async function manuallyVerifyCorporateUserFromAdmin(uid) {
    clearAuthMessages()
    const result = await adminManuallyVerifyUser(uid)

    if (result.success) {
      registeredUsers.value = registeredUsers.value.map((user) =>
        user.uid === uid
          ? { ...user, emailVerified: true, manuallyVerifiedByAdmin: true }
          : user
      )
      authSuccessMessage.value = result.message
    } else {
      authErrorMessage.value = result.message
    }

    return result
  }

  /**
   * Acción administrativa: bloquea (`shouldBlock = true`) o reactiva (`shouldBlock = false`)
   * el acceso de un usuario corporativo, reflejando el cambio en `registeredUsers`.
   *
   * @param {string} uid - UID del usuario en `epic_users_registry`
   * @param {boolean} shouldBlock - Nuevo estado de bloqueo
   * @returns {Promise<Object>} Resultado de la actualización
   */
  async function toggleBlockCorporateUserFromAdmin(uid, shouldBlock) {
    clearAuthMessages()
    const result = await adminToggleBlockUser(uid, shouldBlock)

    if (result.success) {
      const nextStatus = shouldBlock
        ? CORPORATE_USER_STATUS.BLOCKED
        : CORPORATE_USER_STATUS.ACTIVE

      registeredUsers.value = registeredUsers.value.map((user) =>
        user.uid === uid ? { ...user, status: nextStatus } : user
      )
      authSuccessMessage.value = result.message
    } else {
      authErrorMessage.value = result.message
    }

    return result
  }

  /**
   * Acción administrativa: elimina de forma permanente la cuenta del usuario en
   * Firebase Auth (vía Cloud Function `deleteCorporateAuthUser`) y en `epic_users_registry`,
   * dejando el correo `@epicapp.io` 100% libre para registrarse de nuevo en el futuro.
   *
   * @param {string} uid - UID del usuario a eliminar
   * @param {string} [email=''] - Correo corporativo del usuario
   * @returns {Promise<Object>} Resultado de la eliminación permanente
   */
  async function deleteCorporateUserPermanentlyFromAdmin(uid, email = '') {
    clearAuthMessages()
    const result = await adminPermanentlyDeleteUser(uid, email)

    if (result.success) {
      const cleanEmail = String(email || '').trim().toLowerCase()
      registeredUsers.value = registeredUsers.value.filter(
        (user) =>
          user.uid !== uid &&
          (!cleanEmail || user.email.toLowerCase() !== cleanEmail)
      )
      authSuccessMessage.value = result.message
    } else {
      authErrorMessage.value = result.message
    }

    return result
  }

  // Inicializar listener defensivo `onAuthStateChanged` para auto-reconciliar fichas faltantes en Firestore
  initFirebaseAuthStateReconciliation((outcome) => {
    if (outcome?.reconciled && outcome?.record && isRegistryPinUnlocked.value) {
      loadRegisteredCorporateUsers().catch(() => { })
    }
  })

  return {
    // Constantes de dominio expuestas para vistas
    corporateDomain: ALLOWED_CORPORATE_DOMAIN,
    authDomainMessages: AUTH_MESSAGES,

    // Estado shallowRef
    currentUser,
    isSuperAdmin,
    registeredUsers,
    isAuthSubmitting,
    isRegistryLoading,
    isRegistryPinUnlocked,
    authErrorMessage,
    authSuccessMessage,
    lastAuthCode,

    // Computadas
    isAuthenticated,
    currentUserEmail,
    activeUsersCount,
    blockedUsersCount,

    // Acciones de autenticación pública y superadmin silencioso
    clearAuthMessages,
    loginCorporateUser,
    registerCorporateUser,
    requestCorporatePasswordReset,
    resendCorporateVerificationEmail,
    resetAllClientStoresAndStorage,
    logoutCorporateUser,
    forceInvalidateCorporateSession,
    verifyPersistedCorporateSession,
    reconcileCorporateUserRegistryProfile,

    // Acciones administrativas (sección protegida por PIN)
    unlockRegistryWithPin,
    lockRegistryPin,
    loadRegisteredCorporateUsers,
    sendPasswordResetFromAdmin,
    manuallyVerifyCorporateUserFromAdmin,
    toggleBlockCorporateUserFromAdmin,
    deleteCorporateUserPermanentlyFromAdmin,
  }
})

export default useAuthStore
