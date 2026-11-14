/**
 * ============================================================================
 * Herramienta Segura de Limpieza y Compactación de Firestore: firestoreCleanup.mjs
 * Ubicación: scripts/firestoreCleanup.mjs
 * Descripción:
 *   Utilidad administrativa protegida (Modo **Dry-Run por defecto**) para:
 *     1. Auditar colecciones activas vs. colecciones huérfanas / prueba / obsoletas
 *        (`test`, `tmp`, `tasks`, `sprint_tasks`, `sprint_datasets`, `custom_recipes`,
 *        `metrics`) y cascarones demo vacíos.
 *     2. Compactar sin pérdida los documentos existentes en `sprints` eliminando
 *        campos pesados residuales (`Task Content`, `Latest Comment`, `Due Date`,
 *        CSV crudo) tanto en raíz como dentro de `compressedDatasetBase64`,
 *        preservando intactos el 100% de los sprints válidos, sus tareas hidratadas,
 *        versiones/plataformas extraídas y su `ingestionAudit`.
 *
 *   Uso Seguro:
 *     - Simulación de solo lectura (Dry-Run por defecto):
 *         npm run firestore:cleanup
 *         node scripts/firestoreCleanup.mjs --env=prod
 *         node scripts/firestoreCleanup.mjs --env=dev
 *
 *     - Ejecución real (EXIGE confirmación doble explícita del projectId):
 *         node scripts/firestoreCleanup.mjs --env=prod --execute --confirm-project=metricasv2
 *         (Opcional si `firestore.rules` exige sesión activa:
 *          --email=admin@epicapp.io --password=...)
 * ============================================================================
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { runFirestoreMaintenance } from '../src/infrastructure/firebase/firestoreMaintenanceService.js'
import { isPlaceholderEnvValue } from '../src/firebase.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')

/**
 * Parsea argumentos CLI del tipo `--flag` o `--key=value`.
 */
function parseCliArgs(argv) {
  const parsed = {}
  for (const rawArg of argv) {
    if (!rawArg.startsWith('--')) continue
    const eqIdx = rawArg.indexOf('=')
    if (eqIdx === -1) {
      parsed[rawArg.slice(2)] = true
    } else {
      const k = rawArg.slice(2, eqIdx)
      const v = rawArg.slice(eqIdx + 1)
      parsed[k] = v
    }
  }
  return parsed
}

/**
 * Carga variables de entorno respetando la jerarquía de ambiente (`dev` vs `prod`)
 * sin credenciales hardcoded en el script.
 */
function loadEnvironmentVariables(targetEnv = 'prod') {
  const normalized = String(targetEnv || 'prod').trim().toLowerCase()
  const isDev = normalized === 'dev' || normalized === 'development' || normalized === 'staging'
  const candidateFiles = isDev
    ? ['.env', '.env.local', '.env.development', '.env.development.local']
    : ['.env', '.env.local', '.env.production', '.env.production.local']

  const envMap = { ...process.env }

  for (const relFile of candidateFiles) {
    const fullPath = path.join(ROOT_DIR, relFile)
    if (!fs.existsSync(fullPath)) continue
    const content = fs.readFileSync(fullPath, 'utf8')
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eqIndex = trimmed.indexOf('=')
      if (eqIndex === -1) continue
      const key = trimmed.slice(0, eqIndex).trim()
      const val = trimmed.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '')
      envMap[key] = val
    }
  }

  return envMap
}

function formatKb(bytes) {
  return `${(Number(bytes || 0) / 1024).toFixed(2)} KB`
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2))
  const targetEnv = String(args.env || 'prod').trim().toLowerCase()
  const wantsExecute = Boolean(args.execute) && !args['dry-run']
  const confirmProject = String(args['confirm-project'] || '').trim()
  const skipOrphans = Boolean(args['no-orphans'])
  const skipCompaction = Boolean(args['no-compact'])

  const envVars = loadEnvironmentVariables(targetEnv)
  const firebaseConfig = {
    apiKey: envVars.VITE_FIREBASE_API_KEY || '',
    authDomain: envVars.VITE_FIREBASE_AUTH_DOMAIN || '',
    projectId: envVars.VITE_FIREBASE_PROJECT_ID || '',
    storageBucket: envVars.VITE_FIREBASE_STORAGE_BUCKET || '',
    messagingSenderId: envVars.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
    appId: envVars.VITE_FIREBASE_APP_ID || '',
  }

  if (
    isPlaceholderEnvValue(firebaseConfig.apiKey) ||
    isPlaceholderEnvValue(firebaseConfig.projectId)
  ) {
    console.error(
      `[ABORTADO] Las credenciales de Firebase para --env=${targetEnv} no están configuradas con valores reales.`
    )
    console.error(
      'Revise .env.development.local o .env.production antes de ejecutar la utilidad.'
    )
    process.exit(1)
  }

  // Confirmación doble obligatoria para salir del modo Dry-Run
  if (wantsExecute && confirmProject !== firebaseConfig.projectId) {
    console.error(
      '\n[BLOQUEO DE SEGURIDAD — CONFIRMACIÓN DOBLE REQUERIDA]'
    )
    console.error(
      `Ha solicitado --execute sobre el proyecto "${firebaseConfig.projectId}", pero falta confirmar explícitamente el destino.`
    )
    console.error(
      `Para autorizar la ejecución real repita el comando agregando: --confirm-project=${firebaseConfig.projectId}\n`
    )
    process.exit(1)
  }

  const isExecuteMode = wantsExecute && confirmProject === firebaseConfig.projectId

  console.log('======================================================================')
  console.log(' UTILIDAD DE MANTENIMIENTO Y COMPACTACIÓN SEGURA DE FIRESTORE')
  console.log(` Ambiente seleccionado : ${envVars.VITE_APP_ENV || targetEnv}`)
  console.log(` Proyecto Firebase     : ${firebaseConfig.projectId}`)
  console.log(
    ` Modo de operación     : ${
      isExecuteMode
        ? 'EJECUCIÓN REAL (CONFIRMADA)'
        : 'DRY-RUN (SIMULACIÓN SEGURA — SOLO LECTURA)'
    }`
  )
  console.log('======================================================================\n')

  const app = initializeApp(firebaseConfig, `firestore-cleanup-${Date.now()}`)
  const auth = getAuth(app)
  const db = getFirestore(app)

  const authEmail = String(args.email || envVars.FIREBASE_ADMIN_EMAIL || '').trim()
  const authPassword = String(args.password || envVars.FIREBASE_ADMIN_PASSWORD || '')

  if (authEmail && authPassword) {
    console.log(`[AUTH] Autenticando sesión administrativa (${authEmail})...`)
    await signInWithEmailAndPassword(auth, authEmail, authPassword)
  }

  try {
    const report = await runFirestoreMaintenance({
      targetDb: db,
      execute: isExecuteMode,
      cleanOrphans: !skipOrphans,
      compactSprints: !skipCompaction,
    })

    console.log('1. INVENTARIO DE COLECCIONES ACTIVAS:')
    for (const item of report.activeInventory) {
      const statusTxt = item.accessible
        ? `${item.count} doc(s)`
        : `sin lectura directa (${item.note})`
      console.log(`   - ${item.collection.padEnd(24)} : ${statusTxt}`)
    }

    console.log('\n2. COLECCIONES HUÉRFANAS / PRUEBA / OBSOLETAS:')
    if (report.orphanCollections.length === 0 && report.demoShellsDetectedCount === 0) {
      console.log('   - Ninguna colección huérfana ni documento demo residual detectado.')
    } else {
      for (const orphan of report.orphanCollections) {
        console.log(`   - ${orphan.collection}: ${orphan.count} doc(s) huérfanos`)
      }
      if (report.demoShellsDetectedCount > 0) {
        console.log(
          `   - Cascarones demo vacíos en sprints: ${report.demoShellsDetectedCount}`
        )
      }
    }

    console.log('\n3. AUDITORÍA Y COMPACTACIÓN DE SPRINTS VÁLIDOS (100% CONSERVADOS):')
    console.log(`   - Sprints válidos auditados       : ${report.validSprintsCount}`)
    console.log(
      `   - Sprints con campos residuales   : ${report.sprintsNeedingCompactionCount}`
    )
    console.log(`   - Peso total antes                : ${formatKb(report.totalBytesBefore)}`)
    console.log(`   - Peso total después              : ${formatKb(report.totalBytesAfter)}`)
    console.log(`   - Espacio recuperable / ahorrado  : ${formatKb(report.totalSavedBytes)}`)

    for (const sp of report.sprintReports) {
      const details =
        sp.status === 'NEEDS_COMPACTION' || sp.status === 'COMPACTED'
          ? `ahorro ${formatKb(sp.savedBytes)} | raíz:[${sp.rootResidualKeys.join(',')}] filas:[${sp.rowResidualKeys.join(',')}]`
          : 'óptimo (sin residuos)'
      console.log(
        `   * [${sp.status}] ${sp.id} — "${sp.name}" (${sp.rowsCount} tareas) -> ${details}`
      )
    }

    console.log('\n======================================================================')
    if (isExecuteMode) {
      console.log(
        ` MANTENIMIENTO APLICADO: ${report.sprintsCompactedCount} sprint(s) compactados, ${report.deletedOrphanDocsCount} doc(s) huérfanos eliminados.`
      )
    } else {
      console.log(' DRY-RUN FINALIZADO: Ningún documento fue modificado ni eliminado.')
      console.log(
        ` Para aplicar cambios ejecute: node scripts/firestoreCleanup.mjs --env=${targetEnv} --execute --confirm-project=${firebaseConfig.projectId}`
      )
    }
    console.log('======================================================================')
  } finally {
    if (auth.currentUser) {
      await signOut(auth).catch(() => {})
    }
  }

  process.exit(0)
}

main().catch((err) => {
  console.error('\n[ERROR EN MANTENIMIENTO DE FIRESTORE]:', err?.message || err)
  process.exit(1)
})
