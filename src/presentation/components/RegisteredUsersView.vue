<script setup>
/**
 * ============================================================================
 * Componente / Vista: RegisteredUsersView.vue
 * Capa: Presentation / Components (Gobernanza de Cuentas Corporativas)
 * Descripción:
 *   Panel administrativo protegido por el PIN maestro del sistema para auditar
 *   y gestionar las cuentas `@epicapp.io` almacenadas en `epic_users_registry`.
 *
 *   Reglas Estrictas Implementadas:
 *     1. Protegido por el PIN del sistema (`STEALTH_SUPER_ADMIN_DEFAULT_PASS`).
 *        Mientras no se valide el PIN, no consulta ni renderiza el padrón.
 *     2. Oculta SIEMPRE al SuperAdmin (`admin@epicapp.io`) aplicando doble
 *        filtrado de dominio (`filterStealthSuperAdminsFromList` +
 *        `!isStealthSuperAdminEmail`).
 *     3. Al hacer clic sobre cualquier usuario registrado abre el inspector
 *        ejecutivo con las 3 operaciones oficiales:
 *          - Reenviar correo de reseteo de clave (`sendPasswordResetFromAdmin`)
 *          - Bloquear / Desbloquear (`toggleBlockCorporateUserFromAdmin`)
 *          - Eliminar Definitivamente (`deleteCorporateUserPermanentlyFromAdmin`,
 *            invocando la Cloud Function `deleteCorporateAuthUser` para liberar
 *            al 100% el correo `@epicapp.io`).
 *     4. Paleta oscura ejecutiva EPIC (`#090c10`, `#0e1217`, `#0090FF`,
 *        `#00E5FF`, `#BBF900`, esmeralda, ámbar y carmesí) con 0% tonos morados.
 * ============================================================================
 */

import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { storeToRefs } from 'pinia'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronRight,
  Clock,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Mail,
  MailCheck,
  Menu,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  Users,
  X,
} from 'lucide-vue-next'
import Sidebar from './Sidebar.vue'
import FirestoreMaintenanceModal from './FirestoreMaintenanceModal.vue'
import EnvironmentSafetyBadge from './EnvironmentSafetyBadge.vue'
import epicLogo from '@/assets/epic-logo.png'
import { useAuthStore } from '../../state/useAuthStore.js'
import { useAreasStore } from '../stores/areasStore.js'
import {
  ALLOWED_CORPORATE_DOMAIN,
  filterStealthSuperAdminsFromList,
  isStealthSuperAdminEmail,
} from '../../domain/auth/corporateAuthPolicy.js'
import { CORPORATE_USER_STATUS } from '../../infrastructure/auth/FirebaseAuthAdapter.js'

const props = defineProps({
  /**
   * Permite montar `RegisteredUsersView` tanto como vista completa con `Sidebar`
   * (`embedded = false`) como incrustado dentro de otro contenedor (`embedded = true`).
   */
  embedded: {
    type: Boolean,
    default: false,
  },
})

const authStore = useAuthStore()
const areasStore = useAreasStore()

const {
  registeredUsers,
  isRegistryLoading,
  isRegistryPinUnlocked,
  authErrorMessage,
  authSuccessMessage,
} = storeToRefs(authStore)

// ============================================================================
// ESTADO DE INTERFAZ Y DESBLOQUEO POR PIN
// ============================================================================
const isMobileMenuOpen = ref(false)
const pinInput = ref('')
const showPinInput = ref(false)
const pinError = ref('')

const searchQuery = ref('')
const statusFilter = ref('ALL') // 'ALL' | 'ACTIVE' | 'BLOCKED'

// Usuario seleccionado al clicar una fila/tarjeta para ejecutar acciones
const selectedUserUid = ref(null)
const isConfirmingPermanentDelete = ref(false)
const activeAdminOperation = ref(null) // 'reset' | 'block' | 'delete' | null
const modalFeedback = ref({ type: '', text: '' })
const isFirestoreMaintenanceOpen = ref(false)

/**
 * Lista blindada de cuentas corporativas: garantiza en capa de presentación que
 * `admin@epicapp.io` jamás aparezca aunque existiera un documento residual.
 */
const sanitizedCorporateUsers = computed(() =>
  filterStealthSuperAdminsFromList(registeredUsers.value).filter(
    (user) => !isStealthSuperAdminEmail(user?.email)
  )
)

/**
 * Totales en vivo calculados exclusivamente sobre cuentas corporativas visibles.
 */
const totalCount = computed(() => sanitizedCorporateUsers.value.length)
const activeCount = computed(
  () =>
    sanitizedCorporateUsers.value.filter(
      (u) => u.status !== CORPORATE_USER_STATUS.BLOCKED
    ).length
)
const blockedCount = computed(
  () =>
    sanitizedCorporateUsers.value.filter(
      (u) => u.status === CORPORATE_USER_STATUS.BLOCKED
    ).length
)

/**
 * Aplicación reactiva de búsqueda por correo/UID y filtro por estado operativo.
 */
const filteredUsers = computed(() => {
  const queryText = searchQuery.value.trim().toLowerCase()

  return sanitizedCorporateUsers.value.filter((user) => {
    if (
      statusFilter.value === 'ACTIVE' &&
      user.status === CORPORATE_USER_STATUS.BLOCKED
    ) {
      return false
    }
    if (
      statusFilter.value === 'BLOCKED' &&
      user.status !== CORPORATE_USER_STATUS.BLOCKED
    ) {
      return false
    }
    if (!queryText) return true

    const emailMatch = String(user.email || '')
      .toLowerCase()
      .includes(queryText)
    const uidMatch = String(user.uid || '')
      .toLowerCase()
      .includes(queryText)

    return emailMatch || uidMatch
  })
})

/**
 * Referencia reactiva al usuario actualmente abierto en el inspector modal.
 */
const selectedUser = computed(() => {
  if (!selectedUserUid.value) return null
  return (
    sanitizedCorporateUsers.value.find(
      (u) => u.uid === selectedUserUid.value
    ) || null
  )
})

/**
 * Carga inicial automática únicamente cuando el PIN del sistema ya está validado.
 */
onMounted(async () => {
  if (isRegistryPinUnlocked.value) {
    await refreshRegistrySafely()
  }
})

watch(isRegistryPinUnlocked, async (unlocked) => {
  if (unlocked) {
    await refreshRegistrySafely()
  } else {
    selectedUserUid.value = null
    isConfirmingPermanentDelete.value = false
  }
})

/**
 * Consulta en Firestore el padrón actualizado de `epic_users_registry`.
 */
async function refreshRegistrySafely() {
  try {
    await authStore.loadRegisteredCorporateUsers()
  } catch {
    // El mensaje descriptivo ya queda expuesto en `authStore.authErrorMessage`
  }
}

/**
 * Verifica el PIN del sistema ingresado desde la compuerta de seguridad.
 */
async function handleUnlockWithPin() {
  pinError.value = ''
  if (!pinInput.value.trim()) {
    pinError.value = 'Ingrese el PIN maestro del sistema para continuar.'
    return
  }

  const unlocked = authStore.unlockRegistryWithPin(pinInput.value)
  if (!unlocked) {
    pinError.value = 'PIN del sistema incorrecto. Acceso denegado.'
    return
  }

  pinInput.value = ''
  showPinInput.value = false
}

/**
 * Vuelve a cerrar con llave la vista de Usuarios Registrados exigiendo el PIN.
 */
function handleRelockPanel() {
  authStore.lockRegistryPin()
  pinInput.value = ''
  pinError.value = ''
}

/**
 * Abre el modal ejecutivo de gobernanza al clicar en cualquier usuario registrado.
 *
 * @param {Object} user - Registro corporativo `@epicapp.io`
 */
function openUserActionsModal(user) {
  if (!user || isStealthSuperAdminEmail(user.email)) return
  selectedUserUid.value = user.uid
  isConfirmingPermanentDelete.value = false
  modalFeedback.value = { type: '', text: '' }
}

/**
 * Cierra el modal de acciones del usuario seleccionado.
 */
function closeUserActionsModal() {
  if (activeAdminOperation.value) return
  selectedUserUid.value = null
  isConfirmingPermanentDelete.value = false
  modalFeedback.value = { type: '', text: '' }
}

/**
 * 0. Acción Administrativa: Validar y Autorizar correo manualmente sin esperar enlace SMTP.
 */
async function handleManuallyVerifyUser() {
  if (!selectedUser.value || activeAdminOperation.value) return
  activeAdminOperation.value = 'verify'
  modalFeedback.value = { type: '', text: '' }

  try {
    const result = await authStore.manuallyVerifyCorporateUserFromAdmin(
      selectedUser.value.uid
    )
    modalFeedback.value = {
      type: result.success ? 'success' : 'error',
      text: result.message,
    }
    if (result.success && selectedUser.value) {
      selectedUser.value.emailVerified = true
    }
  } finally {
    activeAdminOperation.value = null
  }
}

/**
 * 1. Acción Administrativa: Reenviar correo de reseteo de clave.
 */
async function handleSendPasswordReset() {
  if (!selectedUser.value || activeAdminOperation.value) return
  activeAdminOperation.value = 'reset'
  modalFeedback.value = { type: '', text: '' }

  try {
    const result = await authStore.sendPasswordResetFromAdmin(
      selectedUser.value.email
    )
    modalFeedback.value = {
      type: result.success ? 'success' : 'error',
      text: result.message,
    }
  } finally {
    activeAdminOperation.value = null
  }
}

/**
 * 2. Acción Administrativa: Bloquear o Desbloquear acceso del usuario corporativo.
 */
async function handleToggleUserBlock() {
  if (!selectedUser.value || activeAdminOperation.value) return
  activeAdminOperation.value = 'block'
  modalFeedback.value = { type: '', text: '' }

  const shouldBlock =
    selectedUser.value.status !== CORPORATE_USER_STATUS.BLOCKED

  try {
    const result = await authStore.toggleBlockCorporateUserFromAdmin(
      selectedUser.value.uid,
      shouldBlock
    )
    modalFeedback.value = {
      type: result.success ? 'success' : 'error',
      text: result.message,
    }
  } finally {
    activeAdminOperation.value = null
  }
}

/**
 * 3. Acción Administrativa: Eliminar Definitivamente la cuenta corporativa
 *    invocando la Cloud Function `deleteCorporateAuthUser` + limpieza en Firestore,
 *    liberando el correo `@epicapp.io` al 100% para futuros registros desde cero.
 */
async function handlePermanentDeleteUser() {
  if (!selectedUser.value || activeAdminOperation.value) return
  activeAdminOperation.value = 'delete'
  modalFeedback.value = { type: '', text: '' }

  const targetUid = selectedUser.value.uid
  const targetEmail = selectedUser.value.email

  try {
    const result = await authStore.deleteCorporateUserPermanentlyFromAdmin(
      targetUid,
      targetEmail
    )

    if (result.success) {
      selectedUserUid.value = null
      isConfirmingPermanentDelete.value = false
    } else {
      modalFeedback.value = {
        type: 'error',
        text: result.message,
      }
    }
  } finally {
    activeAdminOperation.value = null
  }
}

/**
 * Formatea marcas de tiempo ISO o Timestamps de Firestore a formato ejecutivo legible.
 *
 * @param {string|Object|null|undefined} rawDate - Valor de fecha almacenado
 * @returns {string} Fecha legible en español
 */
function formatAuditTimestamp(rawDate) {
  if (!rawDate) return 'Sin registro'
  try {
    const dateInstance =
      typeof rawDate?.toDate === 'function'
        ? rawDate.toDate()
        : new Date(rawDate)
    if (Number.isNaN(dateInstance.getTime())) return 'Sin registro'

    return new Intl.DateTimeFormat('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(dateInstance)
  } catch {
    return 'Sin registro'
  }
}

/**
 * Calcula las 2 iniciales representativas de un correo `@epicapp.io`.
 *
 * @param {string} email - Correo corporativo
 * @returns {string} Iniciales en mayúsculas
 */
function computeEmailInitials(email) {
  const localPart = String(email || '')
    .split('@')[0]
    .trim()
  if (!localPart) return 'EP'
  const segments = localPart.split(/[._-]+/).filter(Boolean)
  if (segments.length >= 2) {
    return `${segments[0][0]}${segments[1][0]}`.toUpperCase()
  }
  return localPart.slice(0, 2).toUpperCase()
}
</script>

<template>
  <div
    :class="
      embedded
        ? 'w-full text-slate-100 font-sans'
        : 'relative flex min-h-screen w-full flex-col md:flex-row bg-[#090c10] text-slate-100 overflow-x-hidden font-sans'
    "
  >
    <!-- Envoltura de Navegación Principal cuando opera como vista independiente -->
    <template v-if="!embedded">
      <div
        v-if="isMobileMenuOpen"
        class="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs md:hidden"
        @click="isMobileMenuOpen = false"
      />

      <header
        class="sticky top-0 z-30 flex h-14 w-full items-center justify-between border-b border-white/10 bg-[#0e1014]/90 px-4 backdrop-blur-md md:hidden"
      >
        <button
          type="button"
          title="Abrir menú"
          class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
          @click="isMobileMenuOpen = true"
        >
          <Menu class="h-5 w-5" />
        </button>

        <RouterLink to="/dashboard" class="flex items-center justify-center">
          <img
            :src="epicLogo"
            alt="EPIC ewallet"
            class="h-6 w-auto object-contain select-none"
            draggable="false"
          />
        </RouterLink>

        <div class="h-10 w-10 shrink-0" aria-hidden="true" />
      </header>

      <Sidebar
        active-menu="registered-users"
        :areas-count="areasStore.areas.length"
        :is-mobile-open="isMobileMenuOpen"
        @update:is-mobile-open="isMobileMenuOpen = $event"
      />
    </template>

    <!-- ======================================================================
         CONTENIDO PRINCIPAL DEL PADRÓN DE USUARIOS REGISTRADOS
         ====================================================================== -->
    <main
      :class="
        embedded
          ? 'space-y-6'
          : 'min-w-0 flex-1 overflow-x-hidden w-full max-w-full px-4 py-5 sm:px-6 md:px-8 box-border space-y-6 flex flex-col'
      "
    >
      <!-- Encabezado y Migas de Pan Ejecutivas -->
      <div
        class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-white/[0.06] pb-4"
      >
        <nav
          aria-label="Migas de pan"
          class="flex items-center gap-2 text-xs sm:text-sm font-mono text-slate-300 flex-wrap"
        >
          <RouterLink
            to="/dashboard"
            class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-300 transition-all duration-200 hover:text-white hover:border-[#00E5FF] hover:shadow-[0_0_18px_rgba(0,229,255,0.55)]"
          >
            <Layers class="h-4 w-4 text-slate-400" />
            <span>Portafolios</span>
          </RouterLink>

          <span class="text-slate-500 font-mono text-sm px-0.5 select-none">/</span>

          <span
            class="inline-flex items-center gap-1.5 rounded-lg border border-[#0090FF]/40 bg-[#0090FF]/10 px-3.5 py-1.5 font-bold text-white shadow-[0_0_15px_rgba(0,144,255,0.25)]"
            aria-current="page"
          >
            <ShieldCheck class="h-4 w-4 text-[#00E5FF]" />
            <span>Usuarios Registrados (@{{ ALLOWED_CORPORATE_DOMAIN }})</span>
          </span>
        </nav>

        <!-- Controles Superiores y Badge de Entorno Estático -->
        <div class="flex items-center gap-2 flex-wrap">
          <div v-if="isRegistryPinUnlocked" class="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-semibold text-emerald-300 transition-all hover:bg-emerald-500/20 hover:text-emerald-200"
              @click="isFirestoreMaintenanceOpen = true"
            >
              <Database class="h-3.5 w-3.5" />
              <span>Mantenimiento Firestore</span>
            </button>

            <button
              type="button"
              :disabled="isRegistryLoading"
              class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#0090FF]/40 bg-[#0090FF]/10 px-3.5 py-1.5 text-xs font-semibold text-cyan-200 transition-all hover:bg-[#0090FF]/20 hover:border-[#00E5FF] disabled:opacity-50"
              @click="refreshRegistrySafely"
            >
              <RefreshCw
                class="h-3.5 w-3.5"
                :class="{ 'animate-spin': isRegistryLoading }"
              />
              <span>Sincronizar Padrón</span>
            </button>

            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3.5 py-1.5 text-xs font-semibold text-amber-300 transition-all hover:bg-amber-400/20 hover:text-amber-200"
              @click="handleRelockPanel"
            >
              <Lock class="h-3.5 w-3.5" />
              <span>Bloquear con PIN</span>
            </button>
          </div>

          <EnvironmentSafetyBadge />
        </div>
      </div>

      <!-- ====================================================================
           ESTADO 1: COMPUERTA DE SEGURIDAD PROTEGIDA CON EL PIN DEL SISTEMA
           ==================================================================== -->
      <section
        v-if="!isRegistryPinUnlocked"
        aria-labelledby="pin-gate-title"
        class="my-auto mx-auto w-full max-w-md py-10"
      >
        <div
          class="rounded-2xl border border-amber-400/30 bg-[#0e1217]/95 p-6 sm:p-8 text-center shadow-[0_0_50px_-12px_rgba(251,191,36,0.22)] backdrop-blur-xl"
        >
          <div
            class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-400/35 bg-amber-400/10 text-amber-300 shadow-[0_0_28px_rgba(251,191,36,0.28)]"
          >
            <Lock class="h-8 w-8 stroke-[2.2]" />
          </div>

          <h1
            id="pin-gate-title"
            class="text-lg sm:text-xl font-bold tracking-tight text-white"
          >
            Sección Protegida · Usuarios Registrados
          </h1>
          <p class="mt-2 text-xs sm:text-sm leading-relaxed text-slate-400">
            Ingrese el <strong class="text-amber-300">PIN del sistema</strong> para auditar las cuentas corporativas <span class="font-mono text-slate-200">@{{ ALLOWED_CORPORATE_DOMAIN }}</span>, gestionar bloqueos o liberar correos.
          </p>

          <form class="mt-5 space-y-3 text-left" @submit.prevent="handleUnlockWithPin">
            <div class="relative">
              <div
                class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-500"
              >
                <KeyRound class="h-4 w-4" />
              </div>

              <input
                v-model="pinInput"
                :type="showPinInput ? 'text' : 'password'"
                placeholder="PIN maestro del sistema"
                autocomplete="off"
                class="w-full rounded-xl border border-white/10 bg-[#090c10] py-2.5 pl-10 pr-10 text-sm text-white placeholder-slate-500 transition focus:border-amber-400/60 focus:outline-none"
                @input="pinError = ''"
              />

              <button
                type="button"
                class="absolute inset-y-0 right-0 flex cursor-pointer items-center pr-3 text-slate-400 hover:text-white"
                @click="showPinInput = !showPinInput"
              >
                <EyeOff v-if="showPinInput" class="h-4 w-4" />
                <Eye v-else class="h-4 w-4" />
              </button>
            </div>

            <p v-if="pinError" class="text-xs font-medium text-rose-400">
              {{ pinError }}
            </p>

            <button
              type="submit"
              class="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#BBF900] px-5 py-2.5 text-xs sm:text-sm font-bold text-slate-950 shadow-[0_0_22px_rgba(187,249,0,0.28)] transition hover:bg-[#c6ff1a]"
            >
              <Unlock class="h-4 w-4" />
              <span>Desbloquear Usuarios Registrados</span>
            </button>
          </form>
        </div>
      </section>

      <!-- ====================================================================
           ESTADO 2: PANEL DESBLOQUEADO DE CUENTAS @epicapp.io
           ==================================================================== -->
      <template v-else>
        <!-- Tarjetas Ejecutivas de Resumen (0% morado) -->
        <section class="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div
            class="rounded-2xl border border-white/10 bg-[#0e1217]/95 p-4 sm:p-5 shadow-lg"
          >
            <div class="flex items-center justify-between">
              <span class="text-xs font-medium uppercase tracking-wider text-slate-400">
                Cuentas Registradas
              </span>
              <div
                class="flex h-9 w-9 items-center justify-center rounded-xl border border-[#0090FF]/35 bg-[#0090FF]/10 text-[#0090FF]"
              >
                <Users class="h-4.5 w-4.5" />
              </div>
            </div>
            <p class="mt-2 text-2xl sm:text-3xl font-black text-white">
              {{ totalCount }}
            </p>
            <p class="mt-1 text-[11px] text-slate-400">
              Dominio corporativo @{{ ALLOWED_CORPORATE_DOMAIN }}
            </p>
          </div>

          <div
            class="rounded-2xl border border-emerald-500/25 bg-[#0e1217]/95 p-4 sm:p-5 shadow-lg"
          >
            <div class="flex items-center justify-between">
              <span class="text-xs font-medium uppercase tracking-wider text-slate-400">
                Usuarios Activos
              </span>
              <div
                class="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
              >
                <UserCheck class="h-4.5 w-4.5" />
              </div>
            </div>
            <p class="mt-2 text-2xl sm:text-3xl font-black text-emerald-400">
              {{ activeCount }}
            </p>
            <p class="mt-1 text-[11px] text-slate-400">
              Con acceso habilitado a la plataforma
            </p>
          </div>

          <div
            class="rounded-2xl border border-rose-500/25 bg-[#0e1217]/95 p-4 sm:p-5 shadow-lg"
          >
            <div class="flex items-center justify-between">
              <span class="text-xs font-medium uppercase tracking-wider text-slate-400">
                Usuarios Bloqueados
              </span>
              <div
                class="flex h-9 w-9 items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-400"
              >
                <Ban class="h-4.5 w-4.5" />
              </div>
            </div>
            <p class="mt-2 text-2xl sm:text-3xl font-black text-rose-400">
              {{ blockedCount }}
            </p>
            <p class="mt-1 text-[11px] text-slate-400">
              Acceso denegado hasta reactivación
            </p>
          </div>
        </section>

        <!-- Notificaciones Globales de Operaciones -->
        <div
          v-if="authSuccessMessage && !selectedUser"
          class="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          <div class="flex items-center gap-2.5">
            <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-400" />
            <span>{{ authSuccessMessage }}</span>
          </div>
          <button
            type="button"
            class="cursor-pointer text-emerald-300 hover:text-white"
            @click="authStore.clearAuthMessages()"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div
          v-if="authErrorMessage && !selectedUser"
          class="flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <div class="flex items-center gap-2.5">
            <AlertTriangle class="h-4 w-4 shrink-0 text-rose-400" />
            <span>{{ authErrorMessage }}</span>
          </div>
          <button
            type="button"
            class="cursor-pointer text-rose-300 hover:text-white"
            @click="authStore.clearAuthMessages()"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Barra de Búsqueda y Filtros de Estado -->
        <section
          class="rounded-2xl border border-white/10 bg-[#0e1217]/95 p-4 sm:p-5 shadow-xl"
        >
          <div
            class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div class="relative flex-1">
              <Search
                class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-500"
              />
              <input
                v-model="searchQuery"
                type="search"
                :placeholder="`Buscar empleado por correo @${ALLOWED_CORPORATE_DOMAIN} o UID...`"
                class="w-full rounded-xl border border-white/10 bg-[#090c10] py-2.5 pl-10 pr-4 text-xs sm:text-sm text-white placeholder-slate-500 transition focus:border-[#0090FF] focus:outline-none"
              />
            </div>

            <div class="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#090c10] p-1">
              <button
                type="button"
                class="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                :class="
                  statusFilter === 'ALL'
                    ? 'bg-[#0090FF]/20 text-white border border-[#0090FF]/40'
                    : 'text-slate-400 hover:text-white'
                "
                @click="statusFilter = 'ALL'"
              >
                Todos ({{ totalCount }})
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                :class="
                  statusFilter === 'ACTIVE'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'text-slate-400 hover:text-white'
                "
                @click="statusFilter = 'ACTIVE'"
              >
                Activos ({{ activeCount }})
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                :class="
                  statusFilter === 'BLOCKED'
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    : 'text-slate-400 hover:text-white'
                "
                @click="statusFilter = 'BLOCKED'"
              >
                Bloqueados ({{ blockedCount }})
              </button>
            </div>
          </div>

          <p class="mt-3 text-[11px] text-slate-400">
            Haga clic sobre cualquier usuario registrado para <strong class="text-slate-200">reenviar correo de reseteo de clave</strong>, <strong class="text-slate-200">bloquear / desbloquear</strong> su acceso o <strong class="text-slate-200">eliminarlo definitivamente</strong>.
          </p>

          <!-- Estado Cargando -->
          <div
            v-if="isRegistryLoading"
            class="mt-6 flex flex-col items-center justify-center py-12 text-slate-400"
          >
            <Loader2 class="h-7 w-7 animate-spin text-[#0090FF]" />
            <p class="mt-3 text-xs">Consultando cuentas registradas en Cloud Firestore...</p>
          </div>

          <!-- Estado Vacío -->
          <div
            v-else-if="filteredUsers.length === 0"
            class="mt-6 rounded-xl border border-dashed border-white/10 bg-[#090c10]/60 py-12 text-center"
          >
            <Users class="mx-auto h-8 w-8 text-slate-500" />
            <p class="mt-3 text-sm font-semibold text-slate-300">
              No se encontraron cuentas corporativas para el criterio actual
            </p>
            <p class="mt-1 text-xs text-slate-500">
              Las cuentas registradas con correo @{{ ALLOWED_CORPORATE_DOMAIN }} aparecerán aquí automáticamente.
            </p>
          </div>

          <!-- Listado Interactivo de Usuarios Registrados -->
          <div v-else class="mt-4 divide-y divide-white/[0.06]">
            <button
              v-for="user in (filteredUsers || [])"
              :key="user?.uid || user?.email"
              type="button"
              class="group flex w-full cursor-pointer flex-col gap-3 rounded-xl px-3.5 py-3.5 text-left transition-all duration-150 hover:bg-[#0090FF]/[0.08] sm:flex-row sm:items-center sm:justify-between"
              @click="openUserActionsModal(user)"
            >
              <div class="flex items-center gap-3.5 min-w-0">
                <!-- Avatar Tipográfico Ejecutivo -->
                <div
                  class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-xs font-bold tracking-wider"
                  :class="
                    user?.status === CORPORATE_USER_STATUS.BLOCKED
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                      : 'border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF]'
                  "
                >
                  {{ computeEmailInitials(user?.email) }}
                </div>

                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="truncate font-mono text-sm font-semibold text-white group-hover:text-[#00E5FF]">
                      {{ user?.email }}
                    </span>

                    <!-- Píldora de Estado Operativo -->
                    <span
                      class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider"
                      :class="
                        user?.status === CORPORATE_USER_STATUS.BLOCKED
                          ? 'border border-rose-500/40 bg-rose-500/15 text-rose-300'
                          : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      "
                    >
                      <span
                        class="h-1.5 w-1.5 rounded-full"
                        :class="
                          user?.status === CORPORATE_USER_STATUS.BLOCKED
                            ? 'bg-rose-400'
                            : 'bg-emerald-400'
                        "
                      />
                      {{
                        user?.status === CORPORATE_USER_STATUS.BLOCKED
                          ? 'Bloqueado'
                          : 'Activo'
                      }}
                    </span>

                    <!-- Píldora de Verificación de Correo -->
                    <span
                      class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium"
                      :class="
                        user?.emailVerified
                          ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                          : 'border-amber-400/30 bg-amber-400/10 text-amber-300'
                      "
                    >
                      <MailCheck v-if="user?.emailVerified" class="h-3 w-3" />
                      <Mail v-else class="h-3 w-3" />
                      {{
                        user?.emailVerified
                          ? 'Correo verificado'
                          : 'Verificación pendiente'
                      }}
                    </span>
                  </div>

                  <div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                    <span class="inline-flex items-center gap-1">
                      <Clock class="h-3 w-3 text-slate-500" />
                      Alta: {{ formatAuditTimestamp(user?.createdAt) }}
                    </span>
                    <span class="inline-flex items-center gap-1">
                      Último acceso: {{ formatAuditTimestamp(user?.lastLogin) }}
                    </span>
                  </div>
                </div>
              </div>

              <div class="flex items-center justify-end gap-2 text-xs font-semibold text-[#0090FF] group-hover:text-[#00E5FF]">
                <span>Gestionar cuenta</span>
                <ChevronRight class="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </div>
            </button>
          </div>
        </section>
      </template>
    </main>

    <!-- ======================================================================
         MODAL EJECUTIVO DE GOBERNANZA AL CLICAR UN USUARIO REGISTRADO
         ====================================================================== -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-active-class="transition duration-150 ease-in"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-if="selectedUser"
          class="fixed inset-0 z-[130] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          @mousedown.self="closeUserActionsModal"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="manage-corporate-user-title"
            class="relative w-full max-w-lg rounded-2xl border border-white/10 bg-[#0e1217]/95 p-6 shadow-[0_24px_64px_rgba(0,0,0,0.85),0_0_32px_rgba(0,144,255,0.16)] backdrop-blur-xl text-slate-100"
          >
            <!-- Botón Cerrar -->
            <button
              type="button"
              aria-label="Cerrar panel de usuario"
              :disabled="Boolean(activeAdminOperation)"
              class="absolute top-4 right-4 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
              @click="closeUserActionsModal"
            >
              <X class="h-4 w-4" />
            </button>

            <!-- Encabezado con Identidad de la Cuenta -->
            <div class="flex items-start gap-3.5 border-b border-white/10 pb-4 pr-8">
              <div
                class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border text-sm font-bold"
                :class="
                  selectedUser.status === CORPORATE_USER_STATUS.BLOCKED
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                    : 'border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF]'
                "
              >
                {{ computeEmailInitials(selectedUser.email) }}
              </div>

              <div class="min-w-0">
                <h2
                  id="manage-corporate-user-title"
                  class="truncate font-mono text-base sm:text-lg font-bold text-white"
                >
                  {{ selectedUser.email }}
                </h2>
                <div class="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                  <span
                    class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-bold uppercase"
                    :class="
                      selectedUser.status === CORPORATE_USER_STATUS.BLOCKED
                        ? 'border border-rose-500/40 bg-rose-500/15 text-rose-300'
                        : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    "
                  >
                    {{
                      selectedUser.status === CORPORATE_USER_STATUS.BLOCKED
                        ? 'Bloqueado'
                        : 'Activo'
                    }}
                  </span>
                  <!-- Píldora de Verificación en Modal -->
                  <span
                    class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium"
                    :class="
                      selectedUser.emailVerified
                        ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                        : 'border-amber-400/30 bg-amber-400/10 text-amber-300'
                    "
                  >
                    <MailCheck v-if="selectedUser.emailVerified" class="h-3 w-3" />
                    <Mail v-else class="h-3 w-3" />
                    {{
                      selectedUser.emailVerified
                        ? 'Verificado'
                        : 'Pendiente'
                    }}
                  </span>
                  <span class="font-mono text-slate-400">
                    UID: {{ selectedUser.uid }}
                  </span>
                </div>
              </div>
            </div>

            <!-- Metadatos Auditables -->
            <div class="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-white/[0.07] bg-[#090c10] p-3.5 text-xs">
              <div>
                <span class="block text-[11px] text-slate-500">Fecha de registro</span>
                <span class="mt-0.5 block font-medium text-slate-200">
                  {{ formatAuditTimestamp(selectedUser.createdAt) }}
                </span>
              </div>
              <div>
                <span class="block text-[11px] text-slate-500">Último inicio de sesión</span>
                <span class="mt-0.5 block font-medium text-slate-200">
                  {{ formatAuditTimestamp(selectedUser.lastLogin) }}
                </span>
              </div>
            </div>

            <!-- Mensaje de Retroalimentación de Acción -->
            <div
              v-if="modalFeedback.text"
              class="mt-4 rounded-xl border px-3.5 py-2.5 text-xs"
              :class="
                modalFeedback.type === 'success'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              "
            >
              {{ modalFeedback.text }}
            </div>

            <!-- ==============================================================
                 ACCIONES ADMINISTRATIVAS DEL USUARIO
                 ============================================================== -->
            <div class="mt-5 space-y-2.5">
              <!-- 0. Validar / Autorizar correo manualmente sin esperar enlace SMTP -->
              <button
                v-if="!selectedUser.emailVerified"
                type="button"
                :disabled="Boolean(activeAdminOperation)"
                class="flex w-full cursor-pointer items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-left text-xs sm:text-sm font-semibold text-emerald-200 transition hover:border-emerald-400 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                @click="handleManuallyVerifyUser"
              >
                <span class="inline-flex items-center gap-2.5">
                  <Loader2
                    v-if="activeAdminOperation === 'verify'"
                    class="h-4 w-4 animate-spin text-emerald-400"
                  />
                  <ShieldCheck v-else class="h-4 w-4 text-emerald-400" />
                  <span>Validar Correo y Autorizar Acceso</span>
                </span>
                <span class="text-[11px] font-mono text-emerald-300/80">Aprobación Admin</span>
              </button>

              <div
                v-else
                class="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300"
              >
                <span class="inline-flex items-center gap-2">
                  <CheckCircle2 class="h-4 w-4 text-emerald-400" />
                  <span>Correo corporativo verificado y autorizado</span>
                </span>
                <span class="text-[11px] font-mono text-emerald-400/80">Acceso Habilitado</span>
              </div>

              <!-- 1. Reenviar correo de reseteo de clave -->
              <button
                type="button"
                :disabled="Boolean(activeAdminOperation)"
                class="flex w-full cursor-pointer items-center justify-between rounded-xl border border-[#0090FF]/35 bg-[#0090FF]/10 px-4 py-3 text-left text-xs sm:text-sm font-semibold text-cyan-200 transition hover:border-[#00E5FF] hover:bg-[#0090FF]/20 disabled:cursor-not-allowed disabled:opacity-50"
                @click="handleSendPasswordReset"
              >
                <span class="inline-flex items-center gap-2.5">
                  <Loader2
                    v-if="activeAdminOperation === 'reset'"
                    class="h-4 w-4 animate-spin text-[#00E5FF]"
                  />
                  <KeyRound v-else class="h-4 w-4 text-[#00E5FF]" />
                  <span>Reenviar correo de reseteo de clave</span>
                </span>
                <span class="text-[11px] font-mono text-cyan-300/80">Firebase Auth</span>
              </button>

              <!-- 2. Bloquear / Desbloquear -->
              <button
                type="button"
                :disabled="Boolean(activeAdminOperation)"
                class="flex w-full cursor-pointer items-center justify-between rounded-xl border px-4 py-3 text-left text-xs sm:text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50"
                :class="
                  selectedUser.status === CORPORATE_USER_STATUS.BLOCKED
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                    : 'border-amber-400/40 bg-amber-400/10 text-amber-200 hover:bg-amber-400/20'
                "
                @click="handleToggleUserBlock"
              >
                <span class="inline-flex items-center gap-2.5">
                  <Loader2
                    v-if="activeAdminOperation === 'block'"
                    class="h-4 w-4 animate-spin"
                  />
                  <Unlock
                    v-else-if="selectedUser.status === CORPORATE_USER_STATUS.BLOCKED"
                    class="h-4 w-4 text-emerald-400"
                  />
                  <Ban v-else class="h-4 w-4 text-amber-300" />
                  <span>
                    {{
                      selectedUser.status === CORPORATE_USER_STATUS.BLOCKED
                        ? 'Desbloquear acceso del usuario'
                        : 'Bloquear acceso del usuario'
                    }}
                  </span>
                </span>
                <span class="text-[11px] font-mono opacity-80">
                  {{
                    selectedUser.status === CORPORATE_USER_STATUS.BLOCKED
                      ? 'Pasar a ACTIVE'
                      : 'Pasar a BLOCKED'
                  }}
                </span>
              </button>

              <!-- 3. Eliminar Definitivamente (vía Cloud Function deleteCorporateAuthUser) -->
              <div
                v-if="!isConfirmingPermanentDelete"
                class="pt-1"
              >
                <button
                  type="button"
                  :disabled="Boolean(activeAdminOperation)"
                  class="flex w-full cursor-pointer items-center justify-between rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-left text-xs sm:text-sm font-semibold text-rose-200 transition hover:border-rose-400 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                  @click="isConfirmingPermanentDelete = true"
                >
                  <span class="inline-flex items-center gap-2.5">
                    <Trash2 class="h-4 w-4 text-rose-400" />
                    <span>Eliminar Definitivamente</span>
                  </span>
                  <span class="text-[11px] font-mono text-rose-300/80">
                    Liberar correo @{{ ALLOWED_CORPORATE_DOMAIN }}
                  </span>
                </button>
              </div>

              <!-- Confirmación explícita de eliminación definitiva -->
              <div
                v-else
                class="rounded-xl border border-rose-500/50 bg-rose-950/35 p-4 space-y-3"
              >
                <div class="flex items-start gap-2.5 text-xs text-rose-200">
                  <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <p class="leading-relaxed">
                    ¿Confirmas eliminar definitivamente a
                    <strong class="font-mono text-white">{{ selectedUser.email }}</strong>?
                    Se borrará en Firebase Auth (Cloud Function) y en Firestore, dejando el correo <strong class="text-white">100% libre</strong> para volver a registrarse desde cero.
                  </p>
                </div>

                <div class="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    :disabled="activeAdminOperation === 'delete'"
                    class="cursor-pointer rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/5"
                    @click="isConfirmingPermanentDelete = false"
                  >
                    Cancelar
                  </button>

                  <button
                    type="button"
                    :disabled="activeAdminOperation === 'delete'"
                    class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-rose-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-lg shadow-rose-500/25 transition hover:bg-rose-600 disabled:opacity-50"
                    @click="handlePermanentDeleteUser"
                  >
                    <Loader2
                      v-if="activeAdminOperation === 'delete'"
                      class="h-3.5 w-3.5 animate-spin"
                    />
                    <Trash2 v-else class="h-3.5 w-3.5" />
                    <span>Confirmar Eliminación Definitiva</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Modal Administrativo de Mantenimiento y Compactación Segura de Firestore (Dry-Run por defecto) -->
    <FirestoreMaintenanceModal
      v-if="isRegistryPinUnlocked"
      v-model="isFirestoreMaintenanceOpen"
    />
  </div>
</template>
