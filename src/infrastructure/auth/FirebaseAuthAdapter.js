/**
 * ============================================================================
 * Adaptador de Infraestructura: FirebaseAuthAdapter.js
 * Capa: Infrastructure / Auth
 * Descripción:
 *   Implementa la autenticación corporativa de EPIC integrando Firebase Auth
 *   con el registro auditable de cuentas en Cloud Firestore (`epic_users_registry`),
 *   reutilizando la instancia centralizada configurada desde variables `.env`.
 *
 *   Reglas de Negocio Aplicadas:
 *   1. Colección `epic_users_registry`:
 *      Almacena `{ uid, email, role: 'USER', status: 'ACTIVE' | 'BLOCKED', emailVerified, createdAt, lastLogin }`.
 *      Jamás expone ni lista cuentas definidas en `STEALTH_SUPER_ADMIN_EMAILS`.
 *   2. Superusuario Invisible (`admin@epicapp.io`):
 *      Autentica silenciosamente desde el formulario tradicional sin pestañas
 *      extras, otorgando `isSuperAdmin: true`.
 *   3. Usuarios Corporativos (`@epicapp.io`):
 *      - Estado `'BLOCKED'` -> Retorna exactamente `AUTH_MESSAGES.USER_BLOCKED`.
 *      - Inexistente o eliminado -> Retorna exactamente `AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED`.
 *      - Correo sin verificar -> Bloquea el paso y retorna `AUTH_MESSAGES.UNVERIFIED_EMAIL`.
 *   4. Operaciones Administrativas (Sección protegida por PIN):
 *      Listado depurado de usuarios, envío administrativo de reseteo de clave,
 *      bloqueo/desbloqueo instantáneo y eliminación permanente del registro.
 * ============================================================================
 */

import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'
import { getFunctions, httpsCallable } from 'firebase/functions'
import {
  auth,
  authPersistenceReady,
  db,
  firebaseApp,
  isFirebaseConfigured,
} from '../firebase/config.js'
import {
  ALLOWED_CORPORATE_DOMAIN,
  AUTH_MESSAGES,
  DEMO_USER_DEFAULT_PASS,
  STEALTH_SUPER_ADMIN_DEFAULT_PASS,
  STEALTH_SUPER_ADMIN_EMAILS,
  filterStealthSuperAdminsFromList,
  isCorporateAdminEmail,
  isDemoUserEmail,
  isStealthSuperAdminEmail,
  isValidCorporateEmail,
  validateDemoUserCredentials,
  validateStealthSuperAdminCredentials,
} from '../../domain/auth/corporateAuthPolicy.js'

/**
 * Nombre oficial de la colección en Cloud Firestore que gobierna el estado
 * y ciclo de vida de los usuarios corporativos registrados.
 */
export const EPIC_USERS_REGISTRY_COLLECTION = 'epic_users_registry'
export const EPIC_USER_ROLES_COLLECTION = 'user_roles'

function isReservedAdminAccount(emailOrId) {
  const clean = String(emailOrId ?? '').trim().toLowerCase()
  return (
    clean === 'admin' ||
    clean === 'admin@epicapp.io' ||
    clean === 'stealth-super-admin' ||
    isStealthSuperAdminEmail(clean)
  )
}

function isReservedDemoAccount(emailOrId) {
  const clean = String(emailOrId ?? '').trim().toLowerCase()
  return clean === 'epic-demo-user' || isDemoUserEmail(clean)
}

function purgeOrphanEmailFromLocalStorage(cleanEmail) {
  if (!cleanEmail || typeof localStorage === 'undefined') return
  for (const storageKey of ['epic_users_v1', 'epic_registered_users']) {
    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) continue
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) continue
      const filtered = parsed.filter(
        (item) => String(item?.email || '').trim().toLowerCase() !== cleanEmail
      )
      if (filtered.length !== parsed.length) {
        localStorage.setItem(storageKey, JSON.stringify(filtered))
      }
    } catch {
      // Ignorar errores de parseo local
    }
  }
}

async function upsertCorporateRegistryAndRoleDocs(uid, cleanEmail, registryRecord) {
  if (!db || !uid || !cleanEmail || isReservedAdminAccount(cleanEmail) || isReservedAdminAccount(uid)) {
    return
  }

  // 1. Limpiar posibles documentos huérfanos previos con el mismo correo pero distinto UID en `epic_users_registry`
  try {
    const registryRef = collection(db, EPIC_USERS_REGISTRY_COLLECTION)
    const orphanSnap = await getDocs(query(registryRef, where('email', '==', cleanEmail)))
    for (const orphanDoc of orphanSnap.docs) {
      if (orphanDoc.id !== uid) {
        await deleteDoc(orphanDoc.ref).catch(() => {})
      }
    }
  } catch {
    // Continuar con la escritura principal
  }

  // 2. Sobrescribir/actualizar documento oficial en `epic_users_registry/{uid}`
  await setDoc(
    doc(db, EPIC_USERS_REGISTRY_COLLECTION, uid),
    registryRecord,
    { merge: true }
  )

  // 3. Limpiar huérfanos previos y sobrescribir/actualizar documento en `user_roles/{uid}` si existía o corresponde
  try {
    const rolesRef = collection(db, EPIC_USER_ROLES_COLLECTION)
    const orphanRolesSnap = await getDocs(query(rolesRef, where('email', '==', cleanEmail)))
    for (const orphanRoleDoc of orphanRolesSnap.docs) {
      if (orphanRoleDoc.id !== uid) {
        await deleteDoc(orphanRoleDoc.ref).catch(() => {})
      }
    }
    await setDoc(
      doc(db, EPIC_USER_ROLES_COLLECTION, uid),
      {
        id: uid,
        uid,
        email: cleanEmail,
        role: registryRecord.role || CORPORATE_USER_ROLES.USER,
        status: registryRecord.status || CORPORATE_USER_STATUS.ACTIVE,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    )
  } catch {
    // No bloquear el registro si las reglas de `user_roles` son de solo lectura para roles de catálogo
  }
}

/**
 * Estados permitidos para usuarios corporativos dentro de `epic_users_registry`.
 */
export const CORPORATE_USER_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  BLOCKED: 'BLOCKED',
})

/**
 * Roles estándar del registro de autenticación.
 */
export const CORPORATE_USER_ROLES = Object.freeze({
  USER: 'USER',
  ADMIN: 'ADMIN',
  SUPER_ADMIN: 'SUPER_ADMIN',
})

const explicitlyDeletedUidsInSession = new Set()
const explicitlyDeletedEmailsInSession = new Set()
let unsubscribeAuthReconcileListener = null
let interactiveAuthOpsCount = 0

/**
 * Auto-reconciliación defensiva de identidad:
 * Si un usuario corporativo válido ya existe y autentica en Firebase Authentication,
 * pero su documento en `epic_users_registry` fue eliminado accidentalmente en una purga previa,
 * recrea su ficha base en Firestore:
 *   - Si pertenece a la regla/lista de Admin o ya tiene `emailVerified === true` en Auth,
 *     queda activo de inmediato (`emailVerified: true`, `approved: true`).
 *   - Si aún requería aprobación manual del Admin (`emailVerified === false`), queda registrado
 *     en estado pendiente de aprobación para reaparecer en el panel del Admin sin obligarlo
 *     a registrarse de nuevo con otro correo.
 *
 * @param {Object|null|undefined} firebaseUser
 * @param {Object} [customDeps={}] - Inyección opcional para pruebas unitarias deterministas
 * @returns {Promise<{
 *   reconciled: boolean,
 *   existed: boolean,
 *   activeImmediately: boolean,
 *   isSuperAdmin?: boolean,
 *   reason?: string,
 *   record: Object|null
 * }>}
 */
export async function reconcileCorporateUserRegistryProfile(firebaseUser, customDeps = {}) {
  const cleanUid = String(firebaseUser?.uid ?? '').trim()
  const cleanEmail = String(firebaseUser?.email ?? '').trim().toLowerCase()

  if (!cleanEmail || !isValidCorporateEmail(cleanEmail)) {
    return { reconciled: false, existed: false, activeImmediately: false, reason: 'INVALID_EMAIL', record: null }
  }

  if (isReservedAdminAccount(cleanEmail) || isReservedAdminAccount(cleanUid)) {
    return {
      reconciled: false,
      existed: true,
      activeImmediately: true,
      isSuperAdmin: true,
      record: {
        uid: 'stealth-super-admin',
        email: 'admin@epicapp.io',
        role: CORPORATE_USER_ROLES.SUPER_ADMIN,
        status: CORPORATE_USER_STATUS.ACTIVE,
        emailVerified: true,
      },
    }
  }

  if (isReservedDemoAccount(cleanEmail) || isReservedDemoAccount(cleanUid)) {
    return {
      reconciled: false,
      existed: true,
      activeImmediately: true,
      isSuperAdmin: false,
      record: {
        uid: 'epic-demo-user',
        email: cleanEmail === 'demo' ? 'demo@epicapp.io' : cleanEmail,
        role: CORPORATE_USER_ROLES.USER,
        status: CORPORATE_USER_STATUS.ACTIVE,
        emailVerified: true,
      },
    }
  }

  if (!cleanUid) {
    return { reconciled: false, existed: false, activeImmediately: false, reason: 'MISSING_UID', record: null }
  }

  if (
    explicitlyDeletedUidsInSession.has(cleanUid) ||
    explicitlyDeletedEmailsInSession.has(cleanEmail)
  ) {
    return {
      reconciled: false,
      existed: false,
      activeImmediately: false,
      reason: 'EXPLICITLY_DELETED_BY_ADMIN',
      record: null,
    }
  }

  const getExistingByUid =
    typeof customDeps.getExistingByUid === 'function'
      ? customDeps.getExistingByUid
      : async (uid) => {
          if (!db) return null
          const snap = await getDoc(doc(db, EPIC_USERS_REGISTRY_COLLECTION, uid))
          return snap.exists() ? { uid: snap.id, ...snap.data() } : null
        }

  const findExistingByEmail =
    typeof customDeps.findExistingByEmail === 'function'
      ? customDeps.findExistingByEmail
      : (email) => findRegistryUserByEmail(email)

  const persistRegistryDocs =
    typeof customDeps.persistRegistryDocs === 'function'
      ? customDeps.persistRegistryDocs
      : (uid, email, record) => upsertCorporateRegistryAndRoleDocs(uid, email, record)

  let existing = await getExistingByUid(cleanUid)
  if (!existing) {
    existing = await findExistingByEmail(cleanEmail)
  }

  if (existing) {
    const isActive =
      existing.status !== CORPORATE_USER_STATUS.BLOCKED &&
      Boolean(existing.emailVerified || existing.manuallyVerifiedByAdmin)
    return {
      reconciled: false,
      existed: true,
      activeImmediately: isActive,
      record: existing,
    }
  }

  const isAdminByPolicy = isCorporateAdminEmail(cleanEmail)
  const isVerifiedInAuth = Boolean(firebaseUser?.emailVerified)
  const activeImmediately = isAdminByPolicy || isVerifiedInAuth
  const nowIso = new Date().toISOString()
  let createdIso = nowIso
  if (firebaseUser?.metadata?.creationTime) {
    const parsedTime = Date.parse(firebaseUser.metadata.creationTime)
    if (Number.isFinite(parsedTime)) {
      createdIso = new Date(parsedTime).toISOString()
    }
  }

  const recreatedRecord = {
    uid: cleanUid,
    email: cleanEmail,
    role: isAdminByPolicy ? CORPORATE_USER_ROLES.ADMIN : CORPORATE_USER_ROLES.USER,
    status: CORPORATE_USER_STATUS.ACTIVE,
    approvalStatus: activeImmediately ? 'APPROVED' : 'PENDING_ADMIN_APPROVAL',
    approved: activeImmediately,
    emailVerified: activeImmediately,
    ...(isAdminByPolicy ? { manuallyVerifiedByAdmin: true } : {}),
    reconciledAfterPurge: true,
    createdAt: createdIso,
    lastLogin: activeImmediately ? nowIso : null,
  }

  await persistRegistryDocs(cleanUid, cleanEmail, recreatedRecord)

  return {
    reconciled: true,
    existed: false,
    activeImmediately,
    record: recreatedRecord,
  }
}

/**
 * Suscribe un listener ligero a `onAuthStateChanged` para auto-reconciliar en segundo plano
 * cualquier sesión válida de Firebase Auth cuya ficha en Firestore hubiese desaparecido.
 *
 * @param {Function} [onReconciled]
 * @returns {Function} Función para cancelar la suscripción
 */
export function initFirebaseAuthStateReconciliation(onReconciled = null) {
  if (unsubscribeAuthReconcileListener) {
    return unsubscribeAuthReconcileListener
  }
  if (!isFirebaseConfigured || !auth || !db || typeof onAuthStateChanged !== 'function') {
    return () => {}
  }

  try {
    unsubscribeAuthReconcileListener = onAuthStateChanged(auth, async (fbUser) => {
      if (interactiveAuthOpsCount > 0) return
      if (!fbUser?.uid || !fbUser?.email) return
      try {
        const outcome = await reconcileCorporateUserRegistryProfile(fbUser)
        if (outcome.reconciled && typeof onReconciled === 'function') {
          onReconciled(outcome)
        }
      } catch {
        // Silencioso si las reglas requieren otro contexto o no hay red temporalmente
      }
    })
    return unsubscribeAuthReconcileListener
  } catch {
    return () => {}
  }
}

/**
 * Construye una respuesta estandarizada de autenticación garantizando que tanto
 * `message` como `error` contengan exactamente el texto oficial de dominio.
 *
 * @param {Object} params - Parámetros del resultado
 * @param {boolean} params.success - Indica si la operación fue exitosa
 * @param {string} params.code - Código semántico interno del resultado
 * @param {string} params.message - Mensaje exacto para mostrar en interfaz
 * @param {Object|null} [params.user=null] - Perfil de sesión autenticado
 * @param {boolean} [params.isSuperAdmin=false] - Bandera de privilegios raíz
 * @returns {Readonly<Object>} Sobre inmutable de respuesta
 */
function buildAuthResult({
  success,
  code,
  message,
  user = null,
  isSuperAdmin = false,
}) {
  return Object.freeze({
    success: Boolean(success),
    ok: Boolean(success),
    code,
    message,
    error: success ? null : message,
    isSuperAdmin: Boolean(isSuperAdmin),
    user: user ? Object.freeze({ ...user }) : null,
  })
}

/**
 * Construye los parámetros de retorno (`ActionCodeSettings`) para que los enlaces
 * de verificación y recuperación de Firebase regresen directamente al portal local
 * o productivo activo, configurando además el idioma de correo en español (`es`).
 *
 * @returns {Object|undefined} Configuración de URL de retorno
 */
function prepareSpanishAuthActionSettings() {
  if (auth) {
    auth.languageCode = 'es'
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return {
      url: window.location.origin,
      handleCodeInApp: false,
    }
  }
  return undefined
}

/**
 * Verifica que el cliente de Firebase Auth y Firestore estén disponibles antes
 * de ejecutar operaciones de red para usuarios ordinarios.
 *
 * @throws {Error} Si las credenciales `.env` de Firebase no están configuradas
 */
function assertFirebaseReady() {
  if (!isFirebaseConfigured || !auth || !db) {
    throw new Error(
      'El servicio de autenticación de Firebase no está configurado en el archivo .env.'
    )
  }
}

/**
 * Busca en `epic_users_registry` un documento asociado a un correo electrónico.
 *
 * @param {string} cleanEmail - Correo electrónico normalizado en minúsculas
 * @returns {Promise<Object|null>} Datos del registro o `null` si no existe
 */
async function findRegistryUserByEmail(cleanEmail) {
  if (!db || !cleanEmail || isStealthSuperAdminEmail(cleanEmail)) {
    return null
  }

  const registryRef = collection(db, EPIC_USERS_REGISTRY_COLLECTION)
  const q = query(registryRef, where('email', '==', cleanEmail))
  const snapshot = await getDocs(q)

  if (snapshot.empty) {
    return null
  }

  const firstDoc = snapshot.docs[0]
  return {
    uid: firstDoc.id,
    ...firstDoc.data(),
  }
}

/**
 * Autentica un usuario mediante el formulario único tradicional de Login.
 *
 * Flujo de Decisión Estricto:
 *   1. Si `isStealthSuperAdminEmail(email)`:
 *      Valida silenciosamente la contraseña maestra (`123456` o `VITE_SUPER_ADMIN_PASS`)
 *      y otorga sesión inmediata con `isSuperAdmin: true` sin dejar rastro en
 *      `epic_users_registry`.
 *   2. Si no es un correo válido `@epicapp.io`:
 *      Rechaza el acceso por política de dominio corporativo.
 *   3. Si es usuario corporativo `@epicapp.io`:
 *      - Consulta su existencia y estatus en `epic_users_registry` y Firebase Auth.
 *      - Si está `'BLOCKED'` -> Retorna exactamente `'Usuario bloqueado, ponte en contacto con el administrador.'`
 *      - Si no existe o fue eliminado -> Retorna exactamente `'Usuario no existe, por favor, regístrese en la plataforma.'`
 *      - Si `emailVerified === false` -> Cierra sesión preventiva y exige verificación de correo.
 *      - Si todo es válido -> Actualiza `lastLogin` y concede acceso con `isSuperAdmin: false`.
 *
 * @param {string} email - Correo ingresado en el formulario
 * @param {string} password - Contraseña ingresada
 * @param {Object} [customDeps={}] - Dependencias opcionales para pruebas unitarias deterministas
 * @returns {Promise<Readonly<Object>>} Resultado estructurado de autenticación
 */
export async function loginWithForm(email, password, customDeps = {}) {
  const trimmedEmail = String(email ?? '').trim()
  const rawPassword = String(password ?? '')

  if (!trimmedEmail || !rawPassword) {
    return buildAuthResult({
      success: false,
      code: 'EMPTY_CREDENTIALS',
      message: 'Por favor, ingrese su correo corporativo y contraseña.',
    })
  }

  if (/[A-ZÁÉÍÓÚÜÑ]/.test(trimmedEmail)) {
    return buildAuthResult({
      success: false,
      code: 'UPPERCASE_NOT_ALLOWED',
      message: 'El correo corporativo solo acepta letras en minúsculas.',
    })
  }

  const cleanEmail = trimmedEmail.toLowerCase()

  // ==========================================================================
  // 1. FLUJO SILENCIOSO PARA SUPERUSUARIO INVISIBLE (100% EN MEMORIA, CERO FIREBASE)
  // ==========================================================================
  if (isReservedAdminAccount(cleanEmail)) {
    const isValidAdminPass =
      rawPassword.trim() === STEALTH_SUPER_ADMIN_DEFAULT_PASS ||
      validateStealthSuperAdminCredentials('admin@epicapp.io', rawPassword)

    if (isValidAdminPass) {
      const nowIso = new Date().toISOString()

      return buildAuthResult({
        success: true,
        code: 'SUPER_ADMIN_SUCCESS',
        message: 'Sesión administrativa iniciada.',
        isSuperAdmin: true,
        user: {
          uid: 'stealth-super-admin',
          email: 'admin@epicapp.io',
          role: CORPORATE_USER_ROLES.SUPER_ADMIN,
          status: CORPORATE_USER_STATUS.ACTIVE,
          emailVerified: true,
          isSuperAdmin: true,
          lastLogin: nowIso,
        },
      })
    }

    return buildAuthResult({
      success: false,
      code: 'INVALID_CREDENTIALS',
      message: 'Credenciales inválidas. Verifique su correo y contraseña.',
    })
  }

  // ==========================================================================
  // 1B. FLUJO DIRECTO PARA USUARIO DEMO ACTIVO (demo@epicapp.io / 123456)
  // ==========================================================================
  if (isReservedDemoAccount(cleanEmail)) {
    const isValidDemoPass =
      rawPassword.trim() === DEMO_USER_DEFAULT_PASS ||
      validateDemoUserCredentials(cleanEmail, rawPassword)

    if (isValidDemoPass) {
      const nowIso = new Date().toISOString()
      const resolvedDemoEmail = cleanEmail === 'demo' ? 'demo@epicapp.io' : cleanEmail

      return buildAuthResult({
        success: true,
        code: 'DEMO_USER_SUCCESS',
        message: 'Sesión iniciada correctamente.',
        isSuperAdmin: false,
        user: {
          uid: 'epic-demo-user',
          email: resolvedDemoEmail,
          role: CORPORATE_USER_ROLES.USER,
          status: CORPORATE_USER_STATUS.ACTIVE,
          emailVerified: true,
          isSuperAdmin: false,
          lastLogin: nowIso,
        },
      })
    }

    return buildAuthResult({
      success: false,
      code: 'INVALID_CREDENTIALS',
      message: 'Credenciales inválidas. Verifique su correo y contraseña.',
    })
  }

  // ==========================================================================
  // 2. VALIDACIÓN ESTRICTA DE DOMINIO CORPORATIVO (@epicapp.io)
  // ==========================================================================
  if (!isValidCorporateEmail(cleanEmail)) {
    return buildAuthResult({
      success: false,
      code: 'INVALID_DOMAIN',
      message: `Solo se permite el acceso con cuentas corporativas @${ALLOWED_CORPORATE_DOMAIN}.`,
    })
  }

  const ensureReady =
    typeof customDeps.ensureReady === 'function' ? customDeps.ensureReady : assertFirebaseReady
  const awaitPersistence =
    typeof customDeps.awaitPersistence === 'function'
      ? customDeps.awaitPersistence
      : () => authPersistenceReady
  const signIn =
    typeof customDeps.signIn === 'function'
      ? customDeps.signIn
      : (targetEmail, targetPassword) =>
          signInWithEmailAndPassword(auth, targetEmail, targetPassword)
  const reloadUser =
    typeof customDeps.reloadUser === 'function'
      ? customDeps.reloadUser
      : (fbUser) => reload(fbUser)
  const getRegistryDoc =
    typeof customDeps.getRegistryDoc === 'function'
      ? customDeps.getRegistryDoc
      : async (uid) => {
          const userDocRef = doc(db, EPIC_USERS_REGISTRY_COLLECTION, uid)
          const userDocSnap = await getDoc(userDocRef)
          return {
            exists: userDocSnap.exists(),
            data: userDocSnap.exists() ? userDocSnap.data() : null,
          }
        }
  const reconcileProfile =
    typeof customDeps.reconcileProfile === 'function'
      ? customDeps.reconcileProfile
      : (fbUser) => reconcileCorporateUserRegistryProfile(fbUser)
  const persistLastLogin =
    typeof customDeps.persistLastLogin === 'function'
      ? customDeps.persistLastLogin
      : (uid, payload) =>
          setDoc(doc(db, EPIC_USERS_REGISTRY_COLLECTION, uid), payload, { merge: true })
  const signOutSession =
    typeof customDeps.signOutSession === 'function'
      ? customDeps.signOutSession
      : () => signOut(auth)

  interactiveAuthOpsCount += 1
  try {
    ensureReady()
    await awaitPersistence()

    // Autenticar credenciales directamente contra Firebase Authentication
    // (evita lecturas previas sin sesión que Firestore rechaza por `request.auth != null`)
    const credential = await signIn(cleanEmail, rawPassword)
    const firebaseUser = credential.user

    // Verificar documento oficial en `epic_users_registry/{uid}`
    const userDocSnap = await getRegistryDoc(firebaseUser.uid)
    let registryData = userDocSnap.exists ? userDocSnap.data : null

    // Auto-reconciliación defensiva si la cuenta existe en Firebase Auth pero su ficha en Firestore fue borrada
    if (!registryData) {
      const reconciliation = await reconcileProfile(firebaseUser)
      if (!reconciliation.record) {
        await signOutSession()
        return buildAuthResult({
          success: false,
          code: 'USER_NOT_FOUND_OR_DELETED',
          message: AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED,
        })
      }

      registryData = reconciliation.record
      if (!reconciliation.activeImmediately) {
        await signOutSession()
        return buildAuthResult({
          success: false,
          code: 'RECONCILED_PENDING_APPROVAL',
          message: AUTH_MESSAGES.RECONCILED_PENDING_APPROVAL,
        })
      }
    }

    // Verificar si el usuario se encuentra bloqueado administrativamente
    if (registryData.status === CORPORATE_USER_STATUS.BLOCKED) {
      await signOutSession()
      return buildAuthResult({
        success: false,
        code: 'USER_BLOCKED',
        message: AUTH_MESSAGES.USER_BLOCKED,
      })
    }

    const isEmailVerifiedLocally = Boolean(
      registryData.emailVerified || registryData.manuallyVerifiedByAdmin
    )
    // Refrescar desde Firebase Auth únicamente si ni la credencial recién emitida ni Firestore marcan verificado
    if (!firebaseUser.emailVerified && !isEmailVerifiedLocally) {
      await reloadUser(firebaseUser)
    }
    if (!firebaseUser.emailVerified && !isEmailVerifiedLocally) {
      await signOutSession()
      return buildAuthResult({
        success: false,
        code: 'UNVERIFIED_EMAIL',
        message: AUTH_MESSAGES.UNVERIFIED_EMAIL,
      })
    }

    // Actualizar trazabilidad de último acceso en segundo plano sin retener la navegación al Dashboard
    const nowIso = new Date().toISOString()
    Promise.resolve()
      .then(() =>
        persistLastLogin(firebaseUser.uid, {
          emailVerified: true,
          lastLogin: nowIso,
        })
      )
      .catch((err) => {
        console.warn('[Firebase Auth] No se pudo actualizar lastLogin en segundo plano:', err)
      })

    const resolvedRole = registryData.role || CORPORATE_USER_ROLES.USER
    const isAdminFlag =
      resolvedRole === CORPORATE_USER_ROLES.SUPER_ADMIN || isCorporateAdminEmail(cleanEmail)

    return buildAuthResult({
      success: true,
      code: 'SUCCESS',
      message: 'Sesión iniciada correctamente.',
      isSuperAdmin: Boolean(resolvedRole === CORPORATE_USER_ROLES.SUPER_ADMIN),
      user: {
        uid: firebaseUser.uid,
        email: cleanEmail,
        role: resolvedRole,
        status: CORPORATE_USER_STATUS.ACTIVE,
        emailVerified: true,
        isAdmin: isAdminFlag,
        isSuperAdmin: Boolean(resolvedRole === CORPORATE_USER_ROLES.SUPER_ADMIN),
        createdAt: registryData.createdAt || nowIso,
        lastLogin: nowIso,
      },
    })
  } catch (error) {
    const errorCode = String(error?.code || '')

    // Si el usuario no existe en Firebase Auth
    if (errorCode === 'auth/user-not-found') {
      return buildAuthResult({
        success: false,
        code: 'USER_NOT_FOUND_OR_DELETED',
        message: AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED,
      })
    }

    // Con Email Enumeration Protection en Firebase v11, `auth/invalid-credential` ocurre
    // tanto si el correo no existe como si la clave es errónea -> discriminamos si hay sesión activa
    if (
      errorCode === 'auth/invalid-credential' ||
      errorCode === 'auth/wrong-password'
    ) {
      if (auth?.currentUser || typeof customDeps.findByEmailOnError === 'function') {
        try {
          const findByEmail =
            typeof customDeps.findByEmailOnError === 'function'
              ? customDeps.findByEmailOnError
              : (targetEmail) => findRegistryUserByEmail(targetEmail)
          const existingRecord = await findByEmail(cleanEmail)
          if (!existingRecord) {
            return buildAuthResult({
              success: false,
              code: 'USER_NOT_FOUND_OR_DELETED',
              message: AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED,
            })
          }
          if (existingRecord.status === CORPORATE_USER_STATUS.BLOCKED) {
            return buildAuthResult({
              success: false,
              code: 'USER_BLOCKED',
              message: AUTH_MESSAGES.USER_BLOCKED,
            })
          }
        } catch {
          // Si falla la lectura auxiliar, caemos al mensaje estándar de credenciales
        }
      }

      return buildAuthResult({
        success: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Contraseña incorrecta. Verifique sus datos o recupere su contraseña.',
      })
    }

    if (errorCode === 'auth/user-disabled') {
      return buildAuthResult({
        success: false,
        code: 'USER_BLOCKED',
        message: AUTH_MESSAGES.USER_BLOCKED,
      })
    }

    if (errorCode === 'auth/too-many-requests') {
      return buildAuthResult({
        success: false,
        code: 'TOO_MANY_REQUESTS',
        message:
          'Demasiados intentos fallidos. Por seguridad, espere unos minutos antes de reintentar.',
      })
    }

    if (errorCode === 'auth/configuration-not-found') {
      return buildAuthResult({
        success: false,
        code: 'AUTH_CONFIG_NOT_ENABLED',
        message:
          'El proveedor Correo electrónico/Contraseña aún no está habilitado en Firebase Console -> Authentication -> Sign-in method.',
      })
    }

    if (errorCode === 'auth/network-request-failed') {
      return buildAuthResult({
        success: false,
        code: 'NETWORK_ERROR',
        message:
          'Error de red al conectar con Firebase. Verifique su conexión a Internet e intente de nuevo.',
      })
    }

    return buildAuthResult({
      success: false,
      code: 'AUTH_ERROR',
      message:
        error?.message || 'No fue posible iniciar sesión en este momento.',
    })
  } finally {
    interactiveAuthOpsCount = Math.max(0, interactiveAuthOpsCount - 1)
  }
}

/**
 * Registra una nueva cuenta exclusivamente bajo el dominio corporativo `@epicapp.io`,
 * crea su ficha auditable en `epic_users_registry` y despacha el correo oficial de
 * verificación (`sendEmailVerification`).
 *
 * @param {string} email - Correo corporativo `@epicapp.io`
 * @param {string} password - Contraseña elegida (mínimo 6 caracteres)
 * @returns {Promise<Readonly<Object>>} Resultado estructurado del registro
 */
export async function registerWithForm(email, password) {
  const trimmedEmail = String(email ?? '').trim()
  const rawPassword = String(password ?? '')

  if (/[A-ZÁÉÍÓÚÜÑ]/.test(trimmedEmail)) {
    return buildAuthResult({
      success: false,
      code: 'UPPERCASE_NOT_ALLOWED',
      message: 'El correo corporativo solo acepta letras en minúsculas.',
    })
  }

  const cleanEmail = trimmedEmail.toLowerCase()

  // Bloquear intento de registrar correos reservados de Superusuario Invisible
  if (isReservedAdminAccount(cleanEmail)) {
    return buildAuthResult({
      success: false,
      code: 'RESERVED_EMAIL',
      message: 'Este correo está reservado por la administración del sistema.',
    })
  }

  if (!isValidCorporateEmail(cleanEmail)) {
    return buildAuthResult({
      success: false,
      code: 'INVALID_DOMAIN',
      message: `El registro es exclusivo para correos corporativos @${ALLOWED_CORPORATE_DOMAIN}.`,
    })
  }

  if (rawPassword.length < 6) {
    return buildAuthResult({
      success: false,
      code: 'WEAK_PASSWORD',
      message: 'La contraseña debe contener al menos 6 caracteres.',
    })
  }

  interactiveAuthOpsCount += 1
  try {
    assertFirebaseReady()

    explicitlyDeletedEmailsInSession.delete(cleanEmail)
    // Limpiar cualquier rastro huérfano previo en localStorage antes de registrar
    purgeOrphanEmailFromLocalStorage(cleanEmail)

    const credential = await createUserWithEmailAndPassword(
      auth,
      cleanEmail,
      rawPassword
    )
    const firebaseUser = credential.user
    const nowIso = new Date().toISOString()

    // Persistir/sobrescribir ficha en `epic_users_registry` y `user_roles` limpiando huérfanos previos
    const registryRecord = {
      uid: firebaseUser.uid,
      email: cleanEmail,
      role: CORPORATE_USER_ROLES.USER,
      status: CORPORATE_USER_STATUS.ACTIVE,
      emailVerified: false,
      createdAt: nowIso,
      lastLogin: null,
    }

    await upsertCorporateRegistryAndRoleDocs(
      firebaseUser.uid,
      cleanEmail,
      registryRecord
    )

    // Enviar enlace de verificación en español al buzón @epicapp.io
    const actionSettings = prepareSpanishAuthActionSettings()
    await sendEmailVerification(firebaseUser, actionSettings)

    // Cerrar sesión temporal hasta que verifique su correo
    await signOut(auth)

    return buildAuthResult({
      success: true,
      code: 'REGISTERED_VERIFICATION_SENT',
      message: `Cuenta creada exitosamente. Hemos enviado un enlace de verificación a ${cleanEmail}.`,
    })
  } catch (error) {
    const errorCode = String(error?.code || '')

    if (errorCode === 'auth/email-already-in-use') {
      // Si existía una cuenta o documento huérfano previo en `epic_users_registry` o `localStorage`,
      // autenticar y sobrescribir/actualizar su documento en `epic_users_registry` y `user_roles`
      try {
        purgeOrphanEmailFromLocalStorage(cleanEmail)
        const recoveredCred = await signInWithEmailAndPassword(
          auth,
          cleanEmail,
          rawPassword
        )
        const nowIso = new Date().toISOString()
        await upsertCorporateRegistryAndRoleDocs(
          recoveredCred.user.uid,
          cleanEmail,
          {
            uid: recoveredCred.user.uid,
            email: cleanEmail,
            role: CORPORATE_USER_ROLES.USER,
            status: CORPORATE_USER_STATUS.ACTIVE,
            emailVerified: Boolean(recoveredCred.user.emailVerified),
            createdAt: nowIso,
            lastLogin: null,
          }
        )
        if (!recoveredCred.user.emailVerified) {
          const actionSettings = prepareSpanishAuthActionSettings()
          await sendEmailVerification(recoveredCred.user, actionSettings)
        }
        await signOut(auth)
        return buildAuthResult({
          success: true,
          code: 'REACTIVATED_REGISTRATION',
          message: recoveredCred.user.emailVerified
            ? 'Su cuenta corporativa ha sido registrada/actualizada exitosamente. Ya puede iniciar sesión.'
            : `Cuenta registrada exitosamente. Revise el enlace de verificación enviado a ${cleanEmail}.`,
        })
      } catch {
        // Si la cuenta ya existe en Firebase Auth con otra contraseña activa
      }

      return buildAuthResult({
        success: false,
        code: 'EMAIL_ALREADY_IN_USE',
        message:
          'Este correo @epicapp.io ya está registrado en Firebase Auth. Inicie sesión o utilice "¿Olvidaste tu contraseña?".',
      })
    }

    if (errorCode === 'auth/configuration-not-found') {
      return buildAuthResult({
        success: false,
        code: 'AUTH_CONFIG_NOT_ENABLED',
        message:
          'El proveedor Correo electrónico/Contraseña aún no está habilitado en Firebase Console -> Authentication -> Sign-in method.',
      })
    }

    if (errorCode === 'auth/weak-password') {
      return buildAuthResult({
        success: false,
        code: 'WEAK_PASSWORD',
        message:
          'La contraseña elegida no cumple los requisitos mínimos de seguridad.',
      })
    }

    return buildAuthResult({
      success: false,
      code: 'REGISTER_ERROR',
      message:
        error?.message || 'No se pudo completar el registro en este momento.',
    })
  } finally {
    interactiveAuthOpsCount = Math.max(0, interactiveAuthOpsCount - 1)
  }
}

/**
 * Envía un correo de restablecimiento de contraseña (`sendPasswordResetEmail`)
 * validando previamente pertenencia corporativa `@epicapp.io` y estado en Firestore.
 *
 * @param {string} email - Correo corporativo a recuperar
 * @returns {Promise<Readonly<Object>>} Resultado de la solicitud de recuperación
 */
export async function recoverPassword(email) {
  const trimmedEmail = String(email ?? '').trim()

  if (/[A-ZÁÉÍÓÚÜÑ]/.test(trimmedEmail)) {
    return buildAuthResult({
      success: false,
      code: 'UPPERCASE_NOT_ALLOWED',
      message: 'El correo corporativo solo acepta letras en minúsculas.',
    })
  }

  const cleanEmail = trimmedEmail.toLowerCase()

  if (isStealthSuperAdminEmail(cleanEmail)) {
    return buildAuthResult({
      success: false,
      code: 'PROTECTED_ACCOUNT',
      message: 'Esta cuenta administrativa no admite recuperación por formulario público.',
    })
  }

  if (!isValidCorporateEmail(cleanEmail)) {
    return buildAuthResult({
      success: false,
      code: 'INVALID_DOMAIN',
      message: `Ingrese un correo corporativo válido @${ALLOWED_CORPORATE_DOMAIN}.`,
    })
  }

  try {
    assertFirebaseReady()

    let registryUser
    try {
      registryUser = await findRegistryUserByEmail(cleanEmail)
    } catch {
      // Con `firestore.rules` endurecidas (`request.auth != null`), la lectura anónima
      // previa es rechazada por diseño; delegamos el despacho seguro a Firebase Auth.
      registryUser = undefined
    }

    if (registryUser === null) {
      return buildAuthResult({
        success: false,
        code: 'USER_NOT_FOUND_OR_DELETED',
        message: AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED,
      })
    }

    if (registryUser && registryUser.status === CORPORATE_USER_STATUS.BLOCKED) {
      return buildAuthResult({
        success: false,
        code: 'USER_BLOCKED',
        message: AUTH_MESSAGES.USER_BLOCKED,
      })
    }

    const actionSettings = prepareSpanishAuthActionSettings()
    await sendPasswordResetEmail(auth, cleanEmail, actionSettings)

    return buildAuthResult({
      success: true,
      code: 'PASSWORD_RESET_SENT',
      message: `Hemos enviado un enlace de recuperación de contraseña a ${cleanEmail}.`,
    })
  } catch (error) {
    if (error?.code === 'auth/user-not-found') {
      return buildAuthResult({
        success: false,
        code: 'USER_NOT_FOUND_OR_DELETED',
        message: AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED,
      })
    }

    return buildAuthResult({
      success: false,
      code: 'RECOVERY_ERROR',
      message:
        error?.message || 'No fue posible enviar el enlace de recuperación.',
    })
  }
}

/**
 * Reenvía el enlace de verificación de correo a un usuario `@epicapp.io` registrado
 * cuyo buzón aún no ha sido confirmado.
 *
 * @param {string} email - Correo corporativo
 * @param {string} password - Contraseña actual del usuario para autenticar el reenvío
 * @returns {Promise<Readonly<Object>>} Resultado del reenvío
 */
export async function resendVerificationEmail(email, password) {
  const cleanEmail = String(email ?? '').trim().toLowerCase()
  const rawPassword = String(password ?? '')

  if (!isValidCorporateEmail(cleanEmail) || isStealthSuperAdminEmail(cleanEmail)) {
    return buildAuthResult({
      success: false,
      code: 'INVALID_DOMAIN',
      message: `Ingrese un correo corporativo válido @${ALLOWED_CORPORATE_DOMAIN}.`,
    })
  }

  interactiveAuthOpsCount += 1
  try {
    assertFirebaseReady()
    const credential = await signInWithEmailAndPassword(auth, cleanEmail, rawPassword)
    await reload(credential.user)

    // Si un filtro antispam corporativo ya abrió el enlace previo, la cuenta ya quedó verificada
    if (credential.user.emailVerified) {
      await signOut(auth)
      return buildAuthResult({
        success: true,
        code: 'ALREADY_VERIFIED',
        message: `¡Tu correo ${cleanEmail} ya se encuentra verificado! Ya puedes pulsar Iniciar Sesión.`,
      })
    }

    const actionSettings = prepareSpanishAuthActionSettings()
    await sendEmailVerification(credential.user, actionSettings)
    await signOut(auth)

    return buildAuthResult({
      success: true,
      code: 'VERIFICATION_RESENT',
      message: `Se ha enviado un nuevo enlace de verificación a ${cleanEmail}. ábrelo una sola vez.`,
    })
  } catch (error) {
    return buildAuthResult({
      success: false,
      code: 'RESEND_ERROR',
      message:
        error?.message || 'No se pudo reenviar el enlace de verificación.',
    })
  } finally {
    interactiveAuthOpsCount = Math.max(0, interactiveAuthOpsCount - 1)
  }
}

/**
 * Cierra de forma segura cualquier sesión activa en Firebase Authentication.
 *
 * @returns {Promise<void>}
 */
export async function logoutFirebaseSession() {
  if (isFirebaseConfigured && auth) {
    try {
      await signOut(auth)
    } catch {
      // Cierre tolerante ante desconexión de red
    }
  }
}

// ============================================================================
// MÉTODOS DE ADMINISTRACIÓN (SECCIÓN PROTEGIDA POR PIN / SUPER ADMIN)
// ============================================================================

/**
 * Obtiene la lista completa de usuarios corporativos registrados en `epic_users_registry`,
 * ocultando SIEMPRE y sin excepción cualquier correo presente en `STEALTH_SUPER_ADMIN_EMAILS`.
 *
 * @returns {Promise<Array<Object>>} Arreglo depurado de usuarios corporativos ordenados por fecha de creación
 */
export async function fetchRegisteredCorporateUsers() {
  assertFirebaseReady()

  const registryRef = collection(db, EPIC_USERS_REGISTRY_COLLECTION)
  const snapshot = await getDocs(registryRef)

  const rawUsers = snapshot.docs.map((docSnap) => {
    const data = docSnap.data()
    return {
      uid: docSnap.id,
      email: String(data.email ?? '').trim().toLowerCase(),
      role: data.role || CORPORATE_USER_ROLES.USER,
      status:
        data.status === CORPORATE_USER_STATUS.BLOCKED
          ? CORPORATE_USER_STATUS.BLOCKED
          : CORPORATE_USER_STATUS.ACTIVE,
      emailVerified: Boolean(data.emailVerified),
      createdAt: data.createdAt || null,
      lastLogin: data.lastLogin || null,
    }
  })

  // Filtro estricto de Dominio: ocultar siempre STEALTH_SUPER_ADMIN_EMAILS
  const visibleUsers = filterStealthSuperAdminsFromList(rawUsers).filter(
    (user) =>
      user.email &&
      !STEALTH_SUPER_ADMIN_EMAILS.some(
        (stealth) => stealth.toLowerCase() === user.email.toLowerCase()
      )
  )

  // Ordenar del más reciente al más antiguo
  visibleUsers.sort((a, b) => {
    const dateA = a.createdAt ? Date.parse(a.createdAt) : 0
    const dateB = b.createdAt ? Date.parse(b.createdAt) : 0
    return dateB - dateA
  })

  return visibleUsers
}

/**
 * Acción administrativa: envía directamente un enlace oficial de restablecimiento
 * de contraseña al correo corporativo seleccionado desde el panel protegido por PIN.
 *
 * @param {string} email - Correo del usuario corporativo
 * @returns {Promise<Readonly<Object>>} Resultado del despacho del enlace
 */
export async function adminSendPasswordResetLink(email) {
  const cleanEmail = String(email ?? '').trim().toLowerCase()

  if (isStealthSuperAdminEmail(cleanEmail)) {
    return buildAuthResult({
      success: false,
      code: 'PROTECTED_ACCOUNT',
      message: 'Operación no permitida sobre cuentas maestras del sistema.',
    })
  }

  if (!isValidCorporateEmail(cleanEmail)) {
    return buildAuthResult({
      success: false,
      code: 'INVALID_DOMAIN',
      message: `El correo debe pertenecer al dominio @${ALLOWED_CORPORATE_DOMAIN}.`,
    })
  }

  assertFirebaseReady()
  await sendPasswordResetEmail(auth, cleanEmail)

  return buildAuthResult({
    success: true,
    code: 'ADMIN_RESET_LINK_SENT',
    message: `Enlace de restablecimiento enviado correctamente a ${cleanEmail}.`,
  })
}

/**
 * Acción administrativa: bloquea o desbloquea el acceso de un usuario corporativo
 * actualizando su estado (`'BLOCKED'` | `'ACTIVE'`) en `epic_users_registry`.
 *
 * @param {string} uid - UID del documento del usuario en `epic_users_registry`
 * @param {boolean} shouldBlock - `true` para bloquear (`'BLOCKED'`), `false` para reactivar (`'ACTIVE'`)
 * @returns {Promise<Readonly<Object>>} Resultado de la actualización de estatus
 */
export async function adminToggleBlockUser(uid, shouldBlock) {
  const cleanUid = String(uid ?? '').trim()
  if (isReservedDemoAccount(cleanEmail) || isReservedDemoAccount(cleanUid)) {
    return {
      reconciled: false,
      existed: true,
      activeImmediately: true,
      isSuperAdmin: false,
      record: {
        uid: 'epic-demo-user',
        email: cleanEmail === 'demo' ? 'demo@epicapp.io' : cleanEmail,
        role: CORPORATE_USER_ROLES.USER,
        status: CORPORATE_USER_STATUS.ACTIVE,
        emailVerified: true,
      },
    }
  }

  if (!cleanUid) {
    throw new Error('Se requiere el identificador UID del usuario para cambiar su estado.')
  }

  assertFirebaseReady()

  const userDocRef = doc(db, EPIC_USERS_REGISTRY_COLLECTION, cleanUid)
  const userSnap = await getDoc(userDocRef)

  if (!userSnap.exists()) {
    throw new Error(AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED)
  }

  const currentData = userSnap.data()
  if (isStealthSuperAdminEmail(currentData.email)) {
    throw new Error('No está permitido bloquear una cuenta de superadministrador.')
  }

  const nextStatus = shouldBlock
    ? CORPORATE_USER_STATUS.BLOCKED
    : CORPORATE_USER_STATUS.ACTIVE

  await updateDoc(userDocRef, {
    status: nextStatus,
  })

  return buildAuthResult({
    success: true,
    code: shouldBlock ? 'ADMIN_USER_BLOCKED' : 'ADMIN_USER_UNBLOCKED',
    message: shouldBlock
      ? `El usuario ${currentData.email} ha sido bloqueado.`
      : `El usuario ${currentData.email} ha sido reactivado.`,
    user: {
      ...currentData,
      uid: cleanUid,
      status: nextStatus,
    },
  })
}

/**
 * Acción administrativa: valida manualmente el correo de un colaborador corporativo
 * directamente en Firestore `epic_users_registry`, permitiéndole iniciar sesión
 * de forma inmediata sin esperar al enlace de correo cuando existan retrasos de SMTP.
 *
 * @param {string} uid - Identificador UID del usuario corporativo
 * @returns {Promise<Readonly<Object>>} Resultado estructurado de la validación
 */
export async function adminManuallyVerifyUser(uid) {
  const cleanUid = String(uid ?? '').trim()
  if (isReservedDemoAccount(cleanEmail) || isReservedDemoAccount(cleanUid)) {
    return {
      reconciled: false,
      existed: true,
      activeImmediately: true,
      isSuperAdmin: false,
      record: {
        uid: 'epic-demo-user',
        email: cleanEmail === 'demo' ? 'demo@epicapp.io' : cleanEmail,
        role: CORPORATE_USER_ROLES.USER,
        status: CORPORATE_USER_STATUS.ACTIVE,
        emailVerified: true,
      },
    }
  }

  if (!cleanUid) {
    throw new Error('Se requiere el identificador UID del usuario para validar su correo.')
  }

  assertFirebaseReady()

  const userDocRef = doc(db, EPIC_USERS_REGISTRY_COLLECTION, cleanUid)
  const userSnap = await getDoc(userDocRef)

  if (!userSnap.exists()) {
    throw new Error(AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED)
  }

  const currentData = userSnap.data()

  await updateDoc(userDocRef, {
    emailVerified: true,
    manuallyVerifiedByAdmin: true,
    manuallyVerifiedAt: new Date().toISOString(),
  })

  return buildAuthResult({
    success: true,
    code: 'ADMIN_USER_VERIFIED',
    message: `El correo de ${currentData.email} ha sido validado manualmente con éxito. Ya puede iniciar sesión.`,
    user: {
      ...currentData,
      uid: cleanUid,
      emailVerified: true,
      manuallyVerifiedByAdmin: true,
    },
  })
}

/**
 * Acción administrativa: elimina permanentemente a un usuario corporativo tanto de
 * Firebase Auth (invocando la Cloud Function Callable `deleteCorporateAuthUser`)
 * como de `epic_users_registry` en Firestore, liberando al 100% el correo `@epicapp.io`
 * para que pueda volver a registrarse desde cero si regresa a la empresa.
 *
 * @param {string} uid - UID del usuario a eliminar
 * @param {string} [email=''] - Correo del usuario (para depurar posibles registros duplicados)
 * @returns {Promise<Readonly<Object>>} Resultado de la eliminación permanente
 */
export async function adminPermanentlyDeleteUser(uid, email = '') {
  const cleanUid = String(uid ?? '').trim()
  const cleanEmail = String(email ?? '').trim().toLowerCase()

  if (!cleanUid && !cleanEmail) {
    throw new Error('Se requiere el UID o el correo del usuario para eliminarlo.')
  }

  if (cleanEmail && isStealthSuperAdminEmail(cleanEmail)) {
    throw new Error('Operación prohibida sobre cuentas maestras del sistema.')
  }

  assertFirebaseReady()

  if (cleanUid) explicitlyDeletedUidsInSession.add(cleanUid)
  if (cleanEmail) explicitlyDeletedEmailsInSession.add(cleanEmail)

  // 1. Invocar Cloud Function Callable `deleteCorporateAuthUser` para liberar también Firebase Auth
  try {
    const functionsInstance = getFunctions(firebaseApp)
    const deleteCallable = httpsCallable(functionsInstance, 'deleteCorporateAuthUser')
    const callableResponse = await deleteCallable({
      uid: cleanUid,
      email: cleanEmail,
      adminPin: STEALTH_SUPER_ADMIN_DEFAULT_PASS,
    })

    if (callableResponse?.data?.success) {
      return buildAuthResult({
        success: true,
        code: 'ADMIN_USER_DELETED',
        message:
          callableResponse.data.message ||
          `El usuario ${cleanEmail || cleanUid} fue eliminado permanentemente de Auth y Firestore.`,
      })
    }
  } catch {
    // Fallback resiliente: si la Cloud Function aún no está desplegada en el entorno actual,
    // garantizamos igualmente la eliminación inmediata en `epic_users_registry` de Firestore.
  }

  // 2. Respaldo directo en Firestore: eliminar documento por UID si fue provisto
  if (cleanUid) {
    const userDocRef = doc(db, EPIC_USERS_REGISTRY_COLLECTION, cleanUid)
    const snap = await getDoc(userDocRef)
    if (snap.exists() && isStealthSuperAdminEmail(snap.data()?.email)) {
      throw new Error('Operación prohibida sobre cuentas maestras del sistema.')
    }
    await deleteDoc(userDocRef)
  }

  // 3. Asegurar limpieza total por correo en `epic_users_registry` para evitar residuos huérfanos
  if (cleanEmail) {
    const registryRef = collection(db, EPIC_USERS_REGISTRY_COLLECTION)
    const q = query(registryRef, where('email', '==', cleanEmail))
    const matches = await getDocs(q)
    for (const matchDoc of matches.docs) {
      if (!isStealthSuperAdminEmail(matchDoc.data()?.email)) {
        await deleteDoc(matchDoc.ref)
      }
    }
  }

  return buildAuthResult({
    success: true,
    code: 'ADMIN_USER_DELETED',
    message: `El usuario ${cleanEmail || cleanUid} fue eliminado permanentemente del registro.`,
  })
}

/**
 * Verifica en vivo si una sesión corporativa restaurada desde `sessionStorage`
 * sigue siendo válida y activa en `epic_users_registry` (omitiendo siempre al
 * Superusuario Invisible `admin@epicapp.io`, cuya autoridad reside en dominio).
 *
 * @param {string} uid - UID del usuario en sesión
 * @param {string} email - Correo corporativo en sesión
 * @returns {Promise<{ valid: boolean, code: string, message: string|null }>}
 */
export async function verifyCorporateRegistrySession(uid, email) {
  const cleanEmail = String(email ?? '').trim().toLowerCase()

  if (!cleanEmail || !isValidCorporateEmail(cleanEmail)) {
    return {
      valid: false,
      code: 'INVALID_SESSION',
      message: null,
    }
  }

  // Excepción estricta: el SuperAdmin silencioso nunca depende de `epic_users_registry`
  if (isStealthSuperAdminEmail(cleanEmail)) {
    return {
      valid: true,
      code: 'SUPER_ADMIN_ACTIVE',
      message: null,
    }
  }

  // Excepción activa para cuenta demo en memoria
  if (isDemoUserEmail(cleanEmail)) {
    return {
      valid: true,
      code: 'DEMO_USER_ACTIVE',
      message: null,
    }
  }

  if (!isFirebaseConfigured || !db) {
    return {
      valid: true,
      code: 'OFFLINE_TOLERATED',
      message: null,
    }
  }

  try {
    const cleanUid = String(uid ?? '').trim()
    let record = null

    if (cleanUid) {
      const snap = await getDoc(doc(db, EPIC_USERS_REGISTRY_COLLECTION, cleanUid))
      if (snap.exists()) {
        record = snap.data()
      }
    }

    if (!record) {
      record = await findRegistryUserByEmail(cleanEmail)
    }

    if (!record && auth?.currentUser) {
      const currentAuthEmail = String(auth.currentUser.email || '').trim().toLowerCase()
      if (
        (cleanUid && auth.currentUser.uid === cleanUid) ||
        (cleanEmail && currentAuthEmail === cleanEmail)
      ) {
        const reconciled = await reconcileCorporateUserRegistryProfile(auth.currentUser)
        if (reconciled.record) {
          record = reconciled.record
          if (!reconciled.activeImmediately) {
            return {
              valid: false,
              code: 'RECONCILED_PENDING_APPROVAL',
              message: AUTH_MESSAGES.RECONCILED_PENDING_APPROVAL,
            }
          }
        }
      }
    }

    if (!record) {
      return {
        valid: false,
        code: 'USER_NOT_FOUND_OR_DELETED',
        message: AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED,
      }
    }

    if (record.status === CORPORATE_USER_STATUS.BLOCKED) {
      return {
        valid: false,
        code: 'USER_BLOCKED',
        message: AUTH_MESSAGES.USER_BLOCKED,
      }
    }

    return {
      valid: true,
      code: 'SESSION_VALID',
      message: null,
    }
  } catch {
    // Ante caídas transitorias de red no expulsar innecesariamente al usuario activo
    return {
      valid: true,
      code: 'NETWORK_TOLERATED',
      message: null,
    }
  }
}

/**
 * Objeto fachada inmutable exportado para consumo en `AuthStore` y Casos de Uso.
 */
export const FirebaseAuthAdapter = Object.freeze({
  EPIC_USERS_REGISTRY_COLLECTION,
  CORPORATE_USER_STATUS,
  CORPORATE_USER_ROLES,
  loginWithForm,
  registerWithForm,
  recoverPassword,
  resendVerificationEmail,
  logoutFirebaseSession,
  verifyCorporateRegistrySession,
  reconcileCorporateUserRegistryProfile,
  initFirebaseAuthStateReconciliation,
  fetchRegisteredCorporateUsers,
  adminSendPasswordResetLink,
  adminToggleBlockUser,
  adminManuallyVerifyUser,
  adminPermanentlyDeleteUser,
})

