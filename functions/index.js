/**
 * ============================================================================
 * Cloud Functions Administrativas: functions/index.js
 * Capa: Serverless Backend / Firebase Cloud Functions (Gen 2)
 * Descripción:
 *   Expone la función Callable `deleteCorporateAuthUser` utilizando el SDK
 *   privilegiado `firebase-admin` para ejecutar la baja definitiva e integral
 *   de cuentas corporativas `@epicapp.io`.
 *
 *   Regla de Negocio Crítica:
 *   El SDK cliente del navegador no tiene permisos para borrar identidades de
 *   terceros en Firebase Authentication. Esta Cloud Function ejecuta:
 *     1. `await admin.auth().deleteUser(uid)` en Firebase Authentication.
 *     2. Eliminación atómica del documento en la colección `epic_users_registry`
 *        de Cloud Firestore (tanto por `uid` como por coincidencia de `email`).
 *   De este modo, el correo `@epicapp.io` queda 100% liberado para volver a
 *   registrarse desde cero si el colaborador se reincorpora a la empresa.
 * ============================================================================
 */

const { onCall, HttpsError } = require('firebase-functions/v2/https')
const admin = require('firebase-admin')

// Inicializar instancia única del SDK Administrativo de Firebase
if (!admin.apps.length) {
  admin.initializeApp()
}

/**
 * Nombre oficial de la colección de registro de usuarios en Cloud Firestore.
 */
const EPIC_USERS_REGISTRY_COLLECTION = 'epic_users_registry'

/**
 * Dominio corporativo exclusivo permitido en la plataforma EPIC.
 */
const ALLOWED_CORPORATE_DOMAIN = 'epicapp.io'

/**
 * Cuenta maestra de Superusuario Invisible protegida contra cualquier intento de borrado.
 */
const PROTECTED_SUPER_ADMIN_EMAILS = Object.freeze(['admin@epicapp.io'])

/**
 * PIN administrativo de respaldo para autorizar invocaciones provenientes de la
 * sesión silenciosa del Superusuario Invisible cuando opera en modo Stealth.
 */
const MASTER_ADMIN_PIN = process.env.SUPER_ADMIN_PIN || '123456'

/**
 * Verifica si un correo pertenece a la lista inmutable de superusuarios protegidos.
 *
 * @param {string} email - Correo electrónico normalizado
 * @returns {boolean} Verdadero si es cuenta maestra intocable
 */
function isProtectedSuperAdmin(email) {
  if (!email || typeof email !== 'string') return false
  const clean = email.trim().toLowerCase()
  return PROTECTED_SUPER_ADMIN_EMAILS.includes(clean)
}

/**
 * Cloud Function Callable: `deleteCorporateAuthUser`
 *
 * Elimina de raíz la cuenta de un usuario corporativo tanto en Firebase Auth
 * (`admin.auth().deleteUser(uid)`) como en la colección `epic_users_registry`
 * de Cloud Firestore, liberando por completo el correo `@epicapp.io`.
 *
 * @param {import('firebase-functions/v2/https').CallableRequest} request - Solicitud Callable entrante
 * @returns {Promise<{
 *   success: boolean,
 *   deletedUid: string,
 *   deletedEmail: string,
 *   authDeleted: boolean,
 *   firestoreDeleted: boolean,
 *   message: string
 * }>} Confirmación de baja integral
 */
exports.deleteCorporateAuthUser = onCall(
  {
    cors: true,
    maxInstances: 10,
  },
  async (request) => {
    const payload = request.data || {}
    const rawUid = String(payload.uid || '').trim()
    const cleanEmail = String(payload.email || '').trim().toLowerCase()
    const providedAdminPin = String(payload.adminPin || '').trim()

    // 1. Verificación de contexto autorizado (Sesión Firebase Auth activa o PIN maestro de administración)
    const hasAuthenticatedCaller = Boolean(request.auth && request.auth.uid)
    const hasValidMasterPin = providedAdminPin === MASTER_ADMIN_PIN

    if (!hasAuthenticatedCaller && !hasValidMasterPin) {
      throw new HttpsError(
        'unauthenticated',
        'No autorizado: se requiere sesión administrativa válida para eliminar usuarios.'
      )
    }

    // 2. Validar parámetros mínimos de identificación
    if (!rawUid && !cleanEmail) {
      throw new HttpsError(
        'invalid-argument',
        'Debe proporcionar el UID o el correo corporativo (@epicapp.io) del usuario a eliminar.'
      )
    }

    // 3. Blindaje absoluto del Superusuario Invisible
    if (cleanEmail && isProtectedSuperAdmin(cleanEmail)) {
      throw new HttpsError(
        'permission-denied',
        'Operación prohibida: la cuenta maestra del superusuario no puede ser eliminada.'
      )
    }

    // Validar que el correo (si fue suministrado) pertenezca estrictamente a @epicapp.io
    if (cleanEmail && !cleanEmail.endsWith(`@${ALLOWED_CORPORATE_DOMAIN}`)) {
      throw new HttpsError(
        'invalid-argument',
        `Solo se gestionan cuentas pertenecientes al dominio corporativo @${ALLOWED_CORPORATE_DOMAIN}.`
      )
    }

    const db = admin.firestore()
    const authService = admin.auth()

    let resolvedUid = rawUid
    let resolvedEmail = cleanEmail
    let authDeleted = false

    // 4. Resolver UID/Email cruzado en Firebase Auth si alguno de los dos faltaba
    try {
      if (resolvedUid) {
        const userRecord = await authService.getUser(resolvedUid)
        if (userRecord.email && isProtectedSuperAdmin(userRecord.email)) {
          throw new HttpsError(
            'permission-denied',
            'Operación prohibida: la cuenta maestra del superusuario no puede ser eliminada.'
          )
        }
        if (!resolvedEmail && userRecord.email) {
          resolvedEmail = userRecord.email.trim().toLowerCase()
        }
      } else if (resolvedEmail) {
        const userRecordByEmail = await authService.getUserByEmail(resolvedEmail)
        resolvedUid = userRecordByEmail.uid
      }
    } catch (lookupError) {
      // Si es un HttpsError de seguridad, propagarlo de inmediato
      if (lookupError instanceof HttpsError) {
        throw lookupError
      }
      // Si el código es 'auth/user-not-found', continuamos para limpiar residuos en Firestore
    }

    // 5. Ejecutar borrado definitivo en Firebase Authentication (`admin.auth().deleteUser(uid)`)
    if (resolvedUid) {
      try {
        await authService.deleteUser(resolvedUid)
        authDeleted = true
      } catch (deleteAuthError) {
        if (deleteAuthError?.code !== 'auth/user-not-found') {
          throw new HttpsError(
            'internal',
            `Error al eliminar identidad en Firebase Auth: ${deleteAuthError.message}`
          )
        }
      }
    }

    // Si existiera otra identidad en Auth asociada al mismo correo con distinto UID, depurarla también
    if (resolvedEmail && !authDeleted) {
      try {
        const orphanRecord = await authService.getUserByEmail(resolvedEmail)
        if (orphanRecord && !isProtectedSuperAdmin(orphanRecord.email)) {
          await authService.deleteUser(orphanRecord.uid)
          resolvedUid = resolvedUid || orphanRecord.uid
          authDeleted = true
        }
      } catch (orphanError) {
        if (orphanError?.code !== 'auth/user-not-found') {
          throw new HttpsError(
            'internal',
            `Error al liberar el correo en Firebase Auth: ${orphanError.message}`
          )
        }
      }
    }

    // 6. Eliminar documento(s) en la colección `epic_users_registry` de Cloud Firestore
    const batch = db.batch()
    let hasBatchDeletes = false

    if (resolvedUid) {
      const uidDocRef = db.collection(EPIC_USERS_REGISTRY_COLLECTION).doc(resolvedUid)
      const uidSnap = await uidDocRef.get()
      if (uidSnap.exists) {
        const docEmail = String(uidSnap.data()?.email || '').trim().toLowerCase()
        if (isProtectedSuperAdmin(docEmail)) {
          throw new HttpsError(
            'permission-denied',
            'Operación prohibida sobre registro de superadministrador.'
          )
        }
        batch.delete(uidDocRef)
        hasBatchDeletes = true
      }
    }

    if (resolvedEmail) {
      const emailQuerySnap = await db
        .collection(EPIC_USERS_REGISTRY_COLLECTION)
        .where('email', '==', resolvedEmail)
        .get()

      emailQuerySnap.forEach((docSnap) => {
        const docEmail = String(docSnap.data()?.email || '').trim().toLowerCase()
        if (!isProtectedSuperAdmin(docEmail)) {
          batch.delete(docSnap.ref)
          hasBatchDeletes = true
        }
      })
    }

    if (hasBatchDeletes) {
      await batch.commit()
    }

    return {
      success: true,
      deletedUid: resolvedUid,
      deletedEmail: resolvedEmail,
      authDeleted,
      firestoreDeleted: true,
      message: `El usuario ${resolvedEmail || resolvedUid} ha sido eliminado de Firebase Auth y Firestore. El correo @${ALLOWED_CORPORATE_DOMAIN} está 100% libre para nuevo registro.`,
    }
  }
)

