import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { isProtectedUserIdentity } from '../src/domain/entities/User.js'
import {
  PROTECTED_IDENTITY_COLLECTIONS,
  FirestorePortfolioRepository,
} from '../src/infrastructure/firebase/FirestorePortfolioRepository.js'
import { useSprintsStore } from '../src/presentation/stores/sprintsStore.js'
import { useUsersStore } from '../src/presentation/stores/usersStore.js'
import { useAreasStore } from '../src/presentation/stores/areasStore.js'
import { useAuthStore } from '../src/state/useAuthStore.js'
import {
  executeBrowserCacheOnlyFlush,
  executeMasterSystemFlush,
  isProtectedStorageKey,
  shouldRemoveOperationalCacheKey,
} from '../src/presentation/utils/systemFlush.js'
import { ACTIVE_CORPORATE_SESSION_KEY } from '../src/infrastructure/storage/clientSessionHygiene.js'
import {
  loginWithForm,
  reconcileCorporateUserRegistryProfile,
} from '../src/infrastructure/auth/FirebaseAuthAdapter.js'

function createMemoryStorage() {
  const store = new Map()
  return {
    get length() {
      return store.size
    },
    key(index) {
      return Array.from(store.keys())[index] ?? null
    },
    getItem(k) {
      return store.has(k) ? store.get(k) : null
    },
    setItem(k, v) {
      store.set(String(k), String(v))
    },
    removeItem(k) {
      store.delete(String(k))
    },
    clear() {
      throw new Error('PROHIBIDO invocar storage.clear() de forma ciega')
    },
    _dump() {
      return Object.fromEntries(store.entries())
    },
  }
}

test('Purgar Data elimina sprints/datasets operativos y devs efímeros CSV, pero conserva intactos usuarios registrados, aprobados y roles en store y repositorio', async () => {
  const mockLocal = createMemoryStorage()
  const mockSession = createMemoryStorage()
  globalThis.localStorage = mockLocal
  globalThis.sessionStorage = mockSession

  // Sembrar llaves protegidas de Firebase Auth y sesión activa + cachés operativos
  const firebaseAuthKey = 'firebase:authUser:AIzaSyTestKey:[DEFAULT]'
  const firebaseTokenPayload = JSON.stringify({ uid: 'uid-corp-1', email: 'ana.qa@epicapp.io' })
  mockLocal.setItem(firebaseAuthKey, firebaseTokenPayload)
  mockLocal.setItem('epic_registered_users', JSON.stringify([{ uid: 'uid-corp-1', email: 'ana.qa@epicapp.io', status: 'ACTIVE' }]))
  mockLocal.setItem('epic_user_roles_v1', JSON.stringify([{ id: 'role-qa-lead', name: 'QA Lead', areaId: 'area-qa' }]))
  mockLocal.setItem('epic_v1_sprint_utf16:sprint-100', 'compressed-lz-data')
  mockSession.setItem(
    ACTIVE_CORPORATE_SESSION_KEY,
    JSON.stringify({
      user: { uid: 'uid-corp-1', email: 'ana.qa@epicapp.io', role: 'USER', status: 'ACTIVE', emailVerified: true },
      isSuperAdmin: false,
    })
  )

  const pinia = createPinia()
  setActivePinia(pinia)

  const authStore = useAuthStore()
  authStore.registeredUsers = [
    {
      uid: 'uid-corp-1',
      email: 'ana.qa@epicapp.io',
      role: 'USER',
      status: 'ACTIVE',
      emailVerified: true,
    },
  ]

  // Estado simulado de colecciones remotas en Firestore
  const remoteDb = {
    sprints: new Map([
      ['sprint-100', { id: 'sprint-100', name: 'Sprint 10 – Backend Core', productId: '001' }],
    ]),
    epic_users_registry: new Map([
      ['uid-corp-1', { uid: 'uid-corp-1', email: 'ana.qa@epicapp.io', status: 'ACTIVE', emailVerified: true }],
    ]),
    user_roles: new Map([
      ['role-qa-lead', { id: 'role-qa-lead', name: 'QA Lead', areaId: 'area-qa' }],
    ]),
    users: new Map([
      [
        'user-registered-1',
        {
          id: 'user-registered-1',
          uid: 'uid-corp-1',
          name: 'Ana QA',
          email: 'ana.qa@epicapp.io',
          areaId: 'area-qa',
          role: 'QA Lead',
          isRegistered: true,
          approved: true,
          status: 'ACTIVE',
          manuallyEdited: true,
          assignedSprints: ['Sprint 10 – Backend Core'],
        },
      ],
      [
        'user-csv-ephemeral-1',
        {
          id: 'user-csv-ephemeral-1',
          name: 'Dev Temporal ClickUp',
          email: 'dev.temporal.clickup@epicapp.io',
          areaId: 'area-backend-core',
          role: 'Desarrollador',
          source: 'clickup_csv',
          manuallyEdited: false,
          assignedSprints: ['Sprint 10 – Backend Core'],
        },
      ],
    ]),
  }

  let registryPurgeAttempted = false
  let rolesPurgeAttempted = false

  const mockRepo = {
    subscribeToSprints: () => () => {},
    subscribeToUsers: () => () => {},
    subscribeToRoles: () => () => {},
    subscribeToAreas: () => () => {},
    purgeAllSprintsCollection: async () => {
      const count = remoteDb.sprints.size
      remoteDb.sprints.clear()
      return count
    },
    deleteSprintsBatch: async (ids) => {
      ids.forEach((id) => remoteDb.sprints.delete(id))
      return ids.length
    },
    purgeEphemeralUsersCollection: async ({ registeredEmails = [], registeredUids = [] } = {}) => {
      let deleted = 0
      for (const [id, docData] of Array.from(remoteDb.users.entries())) {
        if (isProtectedUserIdentity(docData, { registeredEmails, registeredUids })) {
          remoteDb.users.set(id, { ...docData, assignedSprints: [] })
        } else {
          remoteDb.users.delete(id)
          deleted += 1
        }
      }
      return deleted
    },
    deleteMultipleUsers: async (ids) => {
      ids.forEach((id) => remoteDb.users.delete(id))
      return ids.length
    },
    updateUser: async (id, updates) => {
      if (remoteDb.users.has(id)) {
        remoteDb.users.set(id, { ...remoteDb.users.get(id), ...updates })
      }
      return { id, ...updates }
    },
    purgeAllRolesCollection: async () => {
      rolesPurgeAttempted = true
      return 0
    },
    purgeAllRegistryUsersCollection: async () => {
      registryPurgeAttempted = true
      return 0
    },
    purgeDynamicSchemasAndMetricsCollections: async () => 0,
    clearAllAreasDevelopers: async () => {},
    restoreDefaultAreas: async () => [],
    restoreDefaultPortfolio: async () => [],
  }

  const sprintsStore = useSprintsStore()
  const usersStore = useUsersStore()
  const areasStore = useAreasStore()

  sprintsStore.setRepository(mockRepo)
  usersStore.setRepository(mockRepo)
  areasStore.setRepository?.(mockRepo)

  sprintsStore.sprints = [
    { id: 'sprint-100', name: 'Sprint 10 – Backend Core', productId: '001', hasCsvDataset: true },
  ]
  usersStore.users = Array.from(remoteDb.users.values())
  usersStore.roles = Array.from(remoteDb.user_roles.values())

  // Verificar también blindaje directo en FirestorePortfolioRepository real contra colecciones protegidas
  const realRepo = new FirestorePortfolioRepository()
  assert.equal(PROTECTED_IDENTITY_COLLECTIONS.has('epic_users_registry'), true)
  assert.equal(PROTECTED_IDENTITY_COLLECTIONS.has('registered_users'), true)
  assert.equal(PROTECTED_IDENTITY_COLLECTIONS.has('user_roles'), true)
  assert.equal(await realRepo.purgeCollectionWithWriteBatch('epic_users_registry'), 0)
  assert.equal(await realRepo.purgeCollectionWithWriteBatch('user_roles'), 0)
  assert.equal(await realRepo.purgeAllRegistryUsersCollection(), 0)
  assert.equal(await realRepo.purgeAllRolesCollection(), 0)

  const ok = await executeMasterSystemFlush({ showConfirmation: false, repository: mockRepo })
  assert.equal(ok, true)

  // 1. Sprints y datasets operativos eliminados al 100%
  assert.equal(sprintsStore.sprints.length, 0)
  assert.equal(remoteDb.sprints.size, 0)
  assert.equal(mockLocal.getItem('epic_v1_sprint_utf16:sprint-100'), null)

  // 2. Nodos efímeros de ClickUp CSV eliminados, pero usuario registrado/aprobado intacto (con assignedSprints limpio)
  assert.equal(remoteDb.users.has('user-csv-ephemeral-1'), false)
  assert.equal(remoteDb.users.has('user-registered-1'), true)
  assert.deepEqual(remoteDb.users.get('user-registered-1').assignedSprints, [])
  assert.equal(usersStore.users.length, 1)
  assert.equal(usersStore.users[0].id, 'user-registered-1')
  assert.equal(usersStore.users[0].email, 'ana.qa@epicapp.io')
  assert.deepEqual(usersStore.users[0].assignedSprints, [])

  // 3. Padrón `epic_users_registry`, `authStore.registeredUsers`, `roles` y sesión activa 100% intactos
  assert.equal(registryPurgeAttempted, false)
  assert.equal(rolesPurgeAttempted, false)
  assert.equal(remoteDb.epic_users_registry.size, 1)
  assert.equal(remoteDb.user_roles.size, 1)
  assert.equal(authStore.registeredUsers.length, 1)
  assert.equal(usersStore.roles.length, 1)
  assert.equal(mockLocal.getItem(firebaseAuthKey), firebaseTokenPayload)
  assert.notEqual(mockSession.getItem(ACTIVE_CORPORATE_SESSION_KEY), null)
})

test('Limpiar Caché borra únicamente llaves operativas epic_* sin invocar clear() ni tocar firebase:authUser:* ni cerrar la sesión activa', async () => {
  const mockLocal = createMemoryStorage()
  const mockSession = createMemoryStorage()
  globalThis.localStorage = mockLocal
  globalThis.sessionStorage = mockSession

  const firebaseAuthKey = 'firebase:authUser:AIzaSyProdKey:[DEFAULT]'
  const firebaseHostKey = 'firebase:host:metricasv3-d6c3a.firebaseio.com'
  const oauthKey = 'oauth_google_state_token'
  const sessionSnapshot = JSON.stringify({
    user: { uid: 'uid-prod-77', email: 'carlos.dev@epicapp.io', role: 'USER', status: 'ACTIVE', emailVerified: true },
    isSuperAdmin: false,
  })

  // Llaves protegidas de identidad / Firebase / OAuth / UI
  mockLocal.setItem(firebaseAuthKey, '{"uid":"uid-prod-77","stsTokenManager":{"accessToken":"tok"}}')
  mockLocal.setItem(firebaseHostKey, 's-usc1c-nss.firebaseio.com')
  mockLocal.setItem(oauthKey, 'oauth-active')
  mockLocal.setItem('epic_registered_users', '[{"uid":"uid-prod-77","email":"carlos.dev@epicapp.io"}]')
  mockLocal.setItem('epic_user_roles_v1', '[{"id":"r1","name":"Backend Dev"}]')
  mockLocal.setItem('epic_sidebar_collapsed_v1', 'true')
  mockSession.setItem(ACTIVE_CORPORATE_SESSION_KEY, sessionSnapshot)
  mockSession.setItem(firebaseAuthKey, '{"uid":"uid-prod-77"}')

  // Llaves de caché operativo que SÍ deben limpiarse
  mockLocal.setItem('epic_sprints_v1', '[{"id":"sp-1"}]')
  mockLocal.setItem('epic_v1_sprint_utf16:sp-1', 'lz-payload-1')
  mockLocal.setItem('epic_v1_metrics_utf16:sp-1', 'lz-metrics-1')
  mockLocal.setItem('epic_v1_parity_blocks_by_squad', '{"001":[["sp-1","sp-2"]]}')
  mockLocal.setItem('epic_csv_schema_lru_cache', '{"cols":46}')
  mockSession.setItem('epic_sprints_v1', '[{"id":"sp-1"}]')

  assert.equal(isProtectedStorageKey(firebaseAuthKey), true)
  assert.equal(isProtectedStorageKey(ACTIVE_CORPORATE_SESSION_KEY), true)
  assert.equal(shouldRemoveOperationalCacheKey(firebaseAuthKey), false)
  assert.equal(shouldRemoveOperationalCacheKey(ACTIVE_CORPORATE_SESSION_KEY), false)
  assert.equal(shouldRemoveOperationalCacheKey('epic_sprints_v1'), true)
  assert.equal(shouldRemoveOperationalCacheKey('epic_v1_sprint_utf16:sp-1'), true)

  const pinia = createPinia()
  setActivePinia(pinia)
  const authStore = useAuthStore()
  assert.equal(authStore.isAuthenticated, true)
  assert.equal(authStore.currentUserEmail, 'carlos.dev@epicapp.io')

  // executeBrowserCacheOnlyFlush fallaría inmediatamente si intentara llamar localStorage.clear() o sessionStorage.clear()
  const flushed = await executeBrowserCacheOnlyFlush()
  assert.equal(flushed, true)

  // Cachés operativos eliminados
  assert.equal(mockLocal.getItem('epic_sprints_v1'), null)
  assert.equal(mockLocal.getItem('epic_v1_sprint_utf16:sp-1'), null)
  assert.equal(mockLocal.getItem('epic_v1_metrics_utf16:sp-1'), null)
  assert.equal(mockLocal.getItem('epic_v1_parity_blocks_by_squad'), null)
  assert.equal(mockLocal.getItem('epic_csv_schema_lru_cache'), null)
  assert.equal(mockSession.getItem('epic_sprints_v1'), null)

  // Firebase Auth, OAuth, roles y sesión activa 100% preservados
  assert.notEqual(mockLocal.getItem(firebaseAuthKey), null)
  assert.equal(mockLocal.getItem(firebaseHostKey), 's-usc1c-nss.firebaseio.com')
  assert.equal(mockLocal.getItem(oauthKey), 'oauth-active')
  assert.notEqual(mockLocal.getItem('epic_registered_users'), null)
  assert.notEqual(mockLocal.getItem('epic_user_roles_v1'), null)
  assert.equal(mockSession.getItem(ACTIVE_CORPORATE_SESSION_KEY), sessionSnapshot)
  assert.equal(authStore.isAuthenticated, true)
  assert.equal(authStore.currentUserEmail, 'carlos.dev@epicapp.io')
})

test('Auto-reconciliación defensiva recrea en Firestore la ficha de un usuario autenticado en Firebase Auth cuya entrada fue borrada previamente', async () => {
  const persistedRegistry = new Map()

  const deps = {
    getExistingByUid: async (uid) => persistedRegistry.get(uid) || null,
    findExistingByEmail: async (email) => {
      for (const docData of persistedRegistry.values()) {
        if (docData.email === email) return docData
      }
      return null
    },
    persistRegistryDocs: async (uid, _email, record) => {
      persistedRegistry.set(uid, { ...record })
    },
  }

  // Caso 1: Usuario con emailVerified=false en Firebase Auth (dependía de aprobación manual Admin antes de purga accidental)
  const pendingAuthUser = {
    uid: 'uid-purged-pending',
    email: 'nuevo.ing@epicapp.io',
    emailVerified: false,
    metadata: { creationTime: '2026-11-01T12:00:00.000Z' },
  }

  const pendingResult = await reconcileCorporateUserRegistryProfile(pendingAuthUser, deps)
  assert.equal(pendingResult.reconciled, true)
  assert.equal(pendingResult.activeImmediately, false)
  assert.equal(persistedRegistry.has('uid-purged-pending'), true)
  assert.equal(persistedRegistry.get('uid-purged-pending').status, 'ACTIVE')
  assert.equal(persistedRegistry.get('uid-purged-pending').approvalStatus, 'PENDING_ADMIN_APPROVAL')
  assert.equal(persistedRegistry.get('uid-purged-pending').emailVerified, false)

  // Caso 2: Usuario con correo ya verificado en Firebase Auth se reactiva de inmediato
  const verifiedAuthUser = {
    uid: 'uid-purged-verified',
    email: 'verificado.qa@epicapp.io',
    emailVerified: true,
    metadata: { creationTime: '2026-10-15T09:30:00.000Z' },
  }

  const verifiedResult = await reconcileCorporateUserRegistryProfile(verifiedAuthUser, deps)
  assert.equal(verifiedResult.reconciled, true)
  assert.equal(verifiedResult.activeImmediately, true)
  assert.equal(persistedRegistry.get('uid-purged-verified').emailVerified, true)
  assert.equal(persistedRegistry.get('uid-purged-verified').approved, true)
})

test('loginWithForm evita pre-chequeo anónimo, omite reload redundante en usuarios verificados y no bloquea por escritura de lastLogin', async () => {
  const callSequence = []
  let resolveSlowLastLogin = null
  const slowLastLoginPromise = new Promise((resolve) => {
    resolveSlowLastLogin = resolve
  })

  const result = await loginWithForm('felix.prada@epicapp.io', 'ClaveSegura123', {
    ensureReady: () => {
      callSequence.push('ensureReady')
    },
    awaitPersistence: async () => {
      callSequence.push('awaitPersistence')
    },
    signIn: async (email) => {
      callSequence.push(`signIn:${email}`)
      return {
        user: {
          uid: 'uid-fast-1',
          email,
          emailVerified: true,
        },
      }
    },
    reloadUser: async () => {
      callSequence.push('reloadUser')
    },
    getRegistryDoc: async (uid) => {
      callSequence.push(`getRegistryDoc:${uid}`)
      return {
        exists: true,
        data: {
          uid,
          email: 'felix.prada@epicapp.io',
          role: 'USER',
          status: 'ACTIVE',
          emailVerified: true,
          createdAt: '2026-10-01T00:00:00.000Z',
        },
      }
    },
    persistLastLogin: async (uid) => {
      callSequence.push(`persistLastLoginStart:${uid}`)
      await slowLastLoginPromise
      callSequence.push(`persistLastLoginEnd:${uid}`)
    },
    signOutSession: async () => {
      callSequence.push('signOutSession')
    },
  })

  // El login se resuelve inmediatamente sin esperar a que termine `persistLastLogin` ni invocar `reloadUser`
  assert.equal(result.success, true)
  assert.equal(result.code, 'SUCCESS')
  assert.deepEqual(callSequence, [
    'ensureReady',
    'awaitPersistence',
    'signIn:felix.prada@epicapp.io',
    'getRegistryDoc:uid-fast-1',
    'persistLastLoginStart:uid-fast-1',
  ])
  assert.equal(callSequence.includes('persistLastLoginEnd:uid-fast-1'), false)

  // Resolver la escritura en segundo plano y verificar que concluye limpiamente
  resolveSlowLastLogin()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(callSequence.includes('persistLastLoginEnd:uid-fast-1'), true)
})

test('loginWithForm mantiene bloqueo estricto (BLOCKED / UNVERIFIED_EMAIL) y loginCorporateUser evita segunda lectura en verifyPersistedCorporateSession', async () => {
  let reloadCalls = 0
  let signOutCalls = 0

  const blockedRes = await loginWithForm('bloqueado@epicapp.io', 'ClaveSegura123', {
    ensureReady: () => {},
    awaitPersistence: async () => {},
    signIn: async (email) => ({ user: { uid: 'uid-blocked', email, emailVerified: true } }),
    reloadUser: async () => {
      reloadCalls += 1
    },
    getRegistryDoc: async () => ({
      exists: true,
      data: { uid: 'uid-blocked', email: 'bloqueado@epicapp.io', status: 'BLOCKED', emailVerified: true },
    }),
    persistLastLogin: async () => {},
    signOutSession: async () => {
      signOutCalls += 1
    },
  })

  assert.equal(blockedRes.success, false)
  assert.equal(blockedRes.code, 'USER_BLOCKED')
  assert.equal(reloadCalls, 0)
  assert.equal(signOutCalls, 1)

  // Si emailVerified es false tanto en token como en Firestore, sí ejecuta `reloadUser` de respaldo antes de rechazar
  const unverifiedRes = await loginWithForm('pendiente@epicapp.io', 'ClaveSegura123', {
    ensureReady: () => {},
    awaitPersistence: async () => {},
    signIn: async (email) => ({ user: { uid: 'uid-unverified', email, emailVerified: false } }),
    reloadUser: async () => {
      reloadCalls += 1
    },
    getRegistryDoc: async () => ({
      exists: true,
      data: { uid: 'uid-unverified', email: 'pendiente@epicapp.io', status: 'ACTIVE', emailVerified: false },
    }),
    persistLastLogin: async () => {},
    signOutSession: async () => {
      signOutCalls += 1
    },
  })

  assert.equal(unverifiedRes.success, false)
  assert.equal(unverifiedRes.code, 'UNVERIFIED_EMAIL')
  assert.equal(reloadCalls, 1)
  assert.equal(signOutCalls, 2)

  // Verificar en useAuthStore que tras loginCorporateUser exitoso, verifyPersistedCorporateSession resuelve true al instante
  const mockLocal = createMemoryStorage()
  const mockSession = createMemoryStorage()
  globalThis.localStorage = mockLocal
  globalThis.sessionStorage = mockSession

  const pinia = createPinia()
  setActivePinia(pinia)
  const authStore = useAuthStore()

  const loginRes = await authStore.loginCorporateUser(
    'felix.prada@epicapp.io',
    'ClaveSegura123',
    async () => ({
      success: true,
      ok: true,
      code: 'SUCCESS',
      message: 'Sesión iniciada correctamente.',
      isSuperAdmin: false,
      user: {
        uid: 'uid-fast-1',
        email: 'felix.prada@epicapp.io',
        role: 'USER',
        status: 'ACTIVE',
        emailVerified: true,
      },
    })
  )

  assert.equal(loginRes.success, true)
  assert.equal(authStore.isAuthenticated, true)
  assert.equal(await authStore.verifyPersistedCorporateSession(), true)
})

test('usuario demo (demo@epicapp.io) inicia sesión con clave 123456 y persiste su sesión', async () => {
  const mockLocal = createMemoryStorage()
  const mockSession = createMemoryStorage()
  globalThis.localStorage = mockLocal
  globalThis.sessionStorage = mockSession

  setActivePinia(createPinia())
  const authStore = useAuthStore()

  const wrongRes = await authStore.loginCorporateUser('demo@epicapp.io', 'clave-erronea')
  assert.equal(wrongRes.success, false)
  assert.equal(wrongRes.code, 'INVALID_CREDENTIALS')

  const okRes = await authStore.loginCorporateUser('demo@epicapp.io', '123456')
  assert.equal(okRes.success, true)
  assert.equal(okRes.code, 'DEMO_USER_SUCCESS')
  assert.equal(authStore.isAuthenticated, true)
  assert.equal(authStore.currentUserEmail, 'demo@epicapp.io')
  assert.equal(await authStore.verifyPersistedCorporateSession(), true)
})
