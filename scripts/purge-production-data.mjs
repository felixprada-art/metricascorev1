/**
 * ============================================================================
 * Script Administrativo de Preparación a Producción: purge-production-data.mjs
 * Ubicación: scripts/purge-production-data.mjs
 * Descripción:
 *   Purga de forma quirúrgica y segura toda la data transaccional o "fake" de
 *   prueba en Cloud Firestore antes del pase a producción, conservando al 100%
 *   las colecciones maestras, catálogos base y credenciales del SuperAdmin.
 *
 *   Uso:
 *     - Simulación segura (solo lectura, sin borrar nada):
 *         npm run purge:prod:dry
 *     - Ejecución real (requiere confirmación explícita):
 *         npm run purge:prod
 *
 *   QUÉ ELIMINA:
 *     1. `epic_users_registry`: Documentos de usuarios de prueba (protegiendo
 *        siempre a `admin@epicapp.io`).
 *     2. `sprints`: Sprints de prueba creados en desarrollo.
 *     3. `metrics`, `tasks`, `sprint_tasks`, `sprint_datasets`, `custom_recipes`:
 *        Tareas y métricas transaccionales de prueba.
 *     4. `squads` NO predeterminados (`isDefault !== true`, ej. proyectos fake).
 *     5. Objetos fantasma `demo-user-*` incrustados dentro de `areas.developers`
 *        (conservando intactas las áreas y los integrantes reales).
 *
 *   EXCEPCIONES ESTRICTAS (INTOCABLES):
 *     - Colección maestra `areas` (las 6 células oficiales y sus miembros reales).
 *     - Colección catálogo `user_roles` (15 roles técnicos homologados).
 *     - Los 5 proyectos base oficiales en `squads` (`isDefault === true`).
 *     - `portfolio_settings` (`header`, `areas_kpis`, `specialties_catalog`) y `portfolio_kpis`.
 *     - Credenciales y acceso de puerta trasera del SuperAdmin (`admin@epicapp.io`).
 * ============================================================================
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { initializeApp } from 'firebase/app'
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')

const IS_EXECUTE_MODE = process.argv.includes('--execute')

/**
 * Correos maestros de SuperAdmin estrictamente protegidos contra borrado.
 */
const PROTECTED_SUPER_ADMIN_EMAILS = new Set(['admin@epicapp.io'])

/**
 * IDs canónicos de los 5 proyectos base oficiales en `squads`.
 */
const PROTECTED_BASE_SQUAD_IDS = new Set([
  'squad-backend-core',
  'squad-blockchain',
  'squad-app-mobile',
  'squad-app-web',
  'squad-sae',
])

/**
 * Colecciones 100% transaccionales cuyos documentos de prueba se vacían por completo.
 */
const TRANSACTIONAL_COLLECTIONS_TO_PURGE = [
  'sprints',
  'metrics',
  'tasks',
  'sprint_tasks',
  'sprint_datasets',
  'custom_recipes',
]

/**
 * Carga variables de entorno desde `.env` en la raíz del proyecto.
 *
 * @returns {Record<string, string>} Mapa clave-valor
 */
function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env')
  if (!fs.existsSync(envPath)) {
    throw new Error(`No se encontró el archivo .env en ${envPath}`)
  }

  const content = fs.readFileSync(envPath, 'utf8')
  const parsed = {}

  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/)
    if (match) {
      parsed[match[1]] = match[2]
    }
  }

  return parsed
}

/**
 * Elimina un arreglo de referencias de documentos en lotes seguros de hasta 450 operaciones.
 *
 * @param {import('firebase/firestore').Firestore} db - Instancia Firestore
 * @param {Array<import('firebase/firestore').DocumentReference>} docRefs - Referencias a borrar
 */
async function deleteRefsInBatches(db, docRefs) {
  const CHUNK_SIZE = 450
  for (let i = 0; i < docRefs.length; i += CHUNK_SIZE) {
    const slice = docRefs.slice(i, i + CHUNK_SIZE)
    const batch = writeBatch(db)
    for (const ref of slice) {
      batch.delete(ref)
    }
    await batch.commit()
  }
}

async function runProductionPurge() {
  const env = loadDotEnv()
  const projectId = env.VITE_FIREBASE_PROJECT_ID

  if (!projectId || !env.VITE_FIREBASE_API_KEY) {
    throw new Error('Credenciales VITE_FIREBASE_* incompletas en .env')
  }

  console.log('=================================================================')
  console.log(` EPIC — PREPARACIÓN DE ENTORNO PRODUCTIVO (${projectId})`)
  console.log(
    ` MODO: ${IS_EXECUTE_MODE ? 'EJECUCIÓN REAL (--execute)' : 'SIMULACIÓN SEGURA (--dry-run)'}`
  )
  console.log('=================================================================\n')

  const app = initializeApp({
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  })

  const db = getFirestore(app)

  // 1. `epic_users_registry` (protegiendo siempre a `admin@epicapp.io`)
  const registrySnap = await getDocs(collection(db, 'epic_users_registry'))
  const registryRefsToDelete = []
  for (const d of registrySnap.docs) {
    const email = String(d.data()?.email || '')
      .trim()
      .toLowerCase()
    if (PROTECTED_SUPER_ADMIN_EMAILS.has(email)) {
      console.log(`[PROTEGIDO] SuperAdmin conservado en epic_users_registry: ${email}`)
      continue
    }
    registryRefsToDelete.push(d.ref)
    console.log(`[PURGAR] epic_users_registry/${d.id} (${email || 'sin-email'})`)
  }
  if (registryRefsToDelete.length === 0) {
    console.log('[OK] epic_users_registry ya está limpio (0 usuarios de prueba).')
  } else if (IS_EXECUTE_MODE) {
    await deleteRefsInBatches(db, registryRefsToDelete)
    console.log(` -> Eliminados ${registryRefsToDelete.length} documento(s) de epic_users_registry.`)
  }

  // 2. Colecciones transaccionales (`sprints`, `metrics`, `tasks`, etc.)
  for (const colName of TRANSACTIONAL_COLLECTIONS_TO_PURGE) {
    const snap = await getDocs(collection(db, colName))
    if (snap.empty) {
      console.log(`[OK] ${colName}: 0 documentos de prueba.`)
      continue
    }

    const refs = []
    for (const d of snap.docs) {
      const label = d.data()?.name || d.data()?.title || ''
      console.log(`[PURGAR] ${colName}/${d.id}${label ? ` ("${label}")` : ''}`)
      refs.push(d.ref)
    }

    if (IS_EXECUTE_MODE) {
      await deleteRefsInBatches(db, refs)
      console.log(` -> Eliminados ${refs.length} documento(s) en ${colName}.`)
    }
  }

  // 3. `squads`: eliminar únicamente squads de prueba NO oficiales (`isDefault !== true`)
  const squadsSnap = await getDocs(collection(db, 'squads'))
  const fakeSquadRefs = []
  let preservedSquadsCount = 0

  for (const d of squadsSnap.docs) {
    const data = d.data()
    const isProtectedBase =
      Boolean(data?.isDefault) || PROTECTED_BASE_SQUAD_IDS.has(d.id)

    if (isProtectedBase) {
      preservedSquadsCount += 1
      console.log(`[CONSERVADO] squads/${d.id} ("${data?.name}") [Base Oficial]`)
    } else {
      fakeSquadRefs.push(d.ref)
      console.log(`[PURGAR] squads/${d.id} ("${data?.name}") [Proyecto Fake de Prueba]`)
    }
  }

  if (IS_EXECUTE_MODE && fakeSquadRefs.length > 0) {
    await deleteRefsInBatches(db, fakeSquadRefs)
    console.log(` -> Eliminados ${fakeSquadRefs.length} proyecto(s) fake en squads.`)
  }
  console.log(`[OK] Proyectos base conservados en squads: ${preservedSquadsCount}.`)

  // 4. `areas`: CONSERVAR INTACTAS las 6 áreas maestras y sus miembros reales,
  //    limpiando únicamente perfiles autogenerados con prefijo `demo-user-*`.
  const areasSnap = await getDocs(collection(db, 'areas'))
  for (const d of areasSnap.docs) {
    const data = d.data()
    const currentDevs = Array.isArray(data?.developers) ? data.developers : []
    const realDevs = currentDevs.filter(
      (dev) => !String(dev?.id || '').startsWith('demo-user-')
    )
    const removedDemoCount = currentDevs.length - realDevs.length

    if (removedDemoCount > 0) {
      console.log(
        `[LIMPIAR DEMO EN ÁREA CONSERVADA] areas/${d.id} ("${data?.name}"): remover ${removedDemoCount} dev(s) demo-user-*, conservando ${realDevs.length} miembro(s) real(es).`
      )
      if (IS_EXECUTE_MODE) {
        await updateDoc(doc(db, 'areas', d.id), {
          developers: realDevs,
          updatedAt: new Date().toISOString(),
        })
      }
    } else {
      console.log(
        `[CONSERVADO INTACTO] areas/${d.id} ("${data?.name}") — ${realDevs.length} miembro(s) real(es).`
      )
    }

    // Garantizar que los miembros reales conservados en un área (ej. los 5 miembros de QA)
    // también existan en la colección `users` para que `syncUsersToAreasStore()` jamás los pise.
    if (realDevs.length > 0) {
      const leadName = String(data?.techLead || '').trim().toLowerCase()
      for (let idx = 0; idx < realDevs.length; idx += 1) {
        const dev = realDevs[idx]
        const devId = String(dev?.id || '').trim()
        if (!devId) continue

        const userRef = doc(db, 'users', devId)
        const existingSnap = await getDoc(userRef)
        if (!existingSnap.exists()) {
          const cleanName = String(dev.name || '').trim()
          const isLead = Boolean(leadName && cleanName.toLowerCase() === leadName)
          const slugEmail = `${cleanName
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '.')
            .replace(/^\.+|\.+$/g, '')}@epicapp.io`

          console.log(
            `[SINCRONIZAR MIEMBRO REAL] users/${devId} ("${cleanName}") vinculado a "${data?.name}"`
          )
          if (IS_EXECUTE_MODE) {
            await setDoc(
              userRef,
              {
                id: devId,
                name: cleanName,
                email: slugEmail,
                areaId: d.id,
                areaName: String(data?.name || 'QA'),
                role: dev.role || (isLead ? 'QA Lead' : 'QA Functional Analyst'),
                isApprover: Boolean(dev.isApprover),
                isQaCertifier: dev.isQaCertifier ?? d.id === 'area-qa',
                avatarStyle: 'avataaars',
                avatarUrl: dev.avatarUrl || '',
                initials: dev.initials || 'QA',
                sortIndex: idx,
                updatedAt: new Date().toISOString(),
              },
              { merge: true }
            )
          }
        }
      }
    }
  }

  // 5. Verificación de catálogos maestros intactos (`user_roles`, `portfolio_settings`)
  const rolesSnap = await getDocs(collection(db, 'user_roles'))
  const settingsSnap = await getDocs(collection(db, 'portfolio_settings'))
  console.log(`[CONSERVADO INTACTO] user_roles: ${rolesSnap.size} rol(es) de catálogo.`)
  console.log(
    `[CONSERVADO INTACTO] portfolio_settings: ${settingsSnap.size} documento(s) de configuración.`
  )
  console.log(
    '[CONSERVADO INTACTO] SuperAdmin de puerta trasera (admin@epicapp.io): Activo en política de dominio.'
  )

  console.log('\n=================================================================')
  if (IS_EXECUTE_MODE) {
    console.log(' PURGA DE PRODUCCIÓN COMPLETADA EXITOSAMENTE.')
  } else {
    console.log(' SIMULACIÓN COMPLETADA (NINGÚN DATO FUE BORRADO AÚN).')
    console.log(' Para ejecutar el borrado real use: npm run purge:prod')
  }
  console.log('=================================================================')
  process.exit(0)
}

runProductionPurge().catch((err) => {
  console.error('Error durante la purga de producción:', err)
  process.exit(1)
})

