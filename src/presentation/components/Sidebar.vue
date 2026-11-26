<script>
/**
 * Singleton reactivo a nivel de módulo:
 * Permite que cualquier instancia de Sidebar (en DashboardView, UsersView,
 * ProductSprintsView, SprintMetricsView y RegisteredUsersView) comparta el
 * mismo estado de colapso sin parpadeos ni reinicios al navegar.
 */
import { ref } from 'vue'

const LOCAL_STORAGE_SIDEBAR_KEY = 'epic_sidebar_collapsed_v1'

function getInitialCollapsedState() {
  if (typeof window === 'undefined') return false
  try {
    return localStorage.getItem(LOCAL_STORAGE_SIDEBAR_KEY) === 'true'
  } catch {
    return false
  }
}

const isSidebarCollapsed = ref(getInitialCollapsedState())
</script>

<script setup>
/**
 * ============================================================================
 * Componente: Sidebar.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Barra lateral de navegación ejecutiva respetando la paleta oscura `#0B0F17` /
 *   `#070A0F` con acentos lima `#BEF264` y cian `#22D3EE` (cero tonos morados):
 *     - Colapso fluido persistente y soporte responsivo móvil.
 *     - Menú operativo superior (`Portafolios`, `Usuarios`, `Áreas`) y botón
 *       `Refrescar Caché DEV`.
 *     - Acceso fijo al pie del Sidebar hacia **'Usuarios Registrados'** protegido
 *       por el PIN maestro del sistema (`isRegistryPinUnlocked`).
 *     - Tarjeta compacta de sesión activa (`@epicapp.io`) y cierre seguro de sesión.
 * ============================================================================
 */

import { nextTick } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  LayoutGrid,
  Layers,
  Lock,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  Zap,
} from 'lucide-vue-next'
import epicLogo from '@/assets/epic-logo.png'
import { useAuthStore } from '../../state/useAuthStore.js'
import {
  executeBrowserCacheOnlyFlush,
  executeMasterSystemFlush,
} from '../utils/systemFlush.js'

const props = defineProps({
  activeMenu: {
    type: String,
    default: 'dashboard',
  },
  areasCount: {
    type: Number,
    default: 0,
  },
  isMobileOpen: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['update:isMobileOpen', 'select:menu'])

const router = useRouter()
const authStore = useAuthStore()
const { isAuthenticated, currentUserEmail, isRegistryPinUnlocked } =
  storeToRefs(authStore)

// Estado del modal de verificación de PIN para el ítem inferior "Usuarios Registrados"
const isPinPromptOpen = ref(false)
const sidebarPinInput = ref('')
const showSidebarPin = ref(false)
const sidebarPinError = ref('')
const sidebarPinInputRef = ref(null)

const navItems = [
  { id: 'dashboard', label: 'Portafolios', icon: LayoutGrid, route: '/dashboard' },
  { id: 'users', label: 'Usuarios', icon: UserPlus, route: '/users' },
  { id: 'create-kpi', label: 'Crear KPI', icon: Sparkles, route: '/crear-kpi' },
  { id: 'areas', label: 'Áreas', icon: Layers, route: '/dashboard?tab=areas' },
]

function toggleSidebar() {
  isSidebarCollapsed.value = !isSidebarCollapsed.value
  try {
    localStorage.setItem(
      LOCAL_STORAGE_SIDEBAR_KEY,
      String(isSidebarCollapsed.value)
    )
  } catch (e) {
    console.warn('Error guardando estado de sidebar:', e)
  }
}

function handleNavClick(item) {
  emit('select:menu', item.id)
  emit('update:isMobileOpen', false)
  if (item.route) {
    router.push(item.route)
  }
}

/**
 * Gestiona el clic sobre el acceso inferior "Usuarios Registrados":
 *   - Si el PIN maestro ya fue validado en la sesión activa, navega directo.
 *   - En caso contrario, despliega el modal de desafío de PIN antes de conceder acceso.
 */
function handleRegisteredUsersClick() {
  emit('update:isMobileOpen', false)
  if (isRegistryPinUnlocked.value) {
    emit('select:menu', 'registered-users')
    router.push('/registered-users')
    return
  }

  sidebarPinInput.value = ''
  showSidebarPin.value = false
  sidebarPinError.value = ''
  isPinPromptOpen.value = true
  nextTick(() => {
    sidebarPinInputRef.value?.focus()
  })
}

function closeSidebarPinPrompt() {
  isPinPromptOpen.value = false
  sidebarPinInput.value = ''
  showSidebarPin.value = false
  sidebarPinError.value = ''
}

function submitSidebarPinUnlock() {
  sidebarPinError.value = ''
  if (!sidebarPinInput.value.trim()) {
    sidebarPinError.value = 'Por favor, ingrese el PIN del sistema.'
    return
  }

  const ok = authStore.unlockRegistryWithPin(sidebarPinInput.value)
  if (!ok) {
    sidebarPinError.value = 'PIN del sistema incorrecto. Acceso denegado.'
    return
  }

  closeSidebarPinPrompt()
  emit('select:menu', 'registered-users')
  router.push('/registered-users')
}

/**
 * Cierra la sesión corporativa activa y redirige al formulario de autenticación raíz.
 */
async function handleCorporateLogout() {
  emit('update:isMobileOpen', false)
  await authStore.logoutCorporateUser()
  router.push('/')
}

const isCleaningBrowserCache = ref(false)
const isFlushingDevCache = ref(false)
const isPurgeConfirmModalOpen = ref(false)

/**
 * BOTÓN 1 — `Limpiar Caché` (no destructivo):
 * Limpia solo `localStorage`, `sessionStorage` y caché volátil en memoria del navegador,
 * y vuelve a hidratar los datos desde Cloud Firestore sin eliminar nada de la base de datos.
 */
async function handleSidebarCleanCache() {
  if (isCleaningBrowserCache.value || isFlushingDevCache.value) return
  isCleaningBrowserCache.value = true
  try {
    await executeBrowserCacheOnlyFlush()
    emit('update:isMobileOpen', false)
  } catch (err) {
    console.error('Error al ejecutar Limpiar Caché desde el Sidebar:', err)
  } finally {
    isCleaningBrowserCache.value = false
  }
}

function openPurgeDataConfirmModal() {
  if (isFlushingDevCache.value) return
  isPurgeConfirmModalOpen.value = true
}

function closePurgeDataConfirmModal() {
  if (isFlushingDevCache.value) return
  isPurgeConfirmModalOpen.value = false
}

/**
 * BOTÓN 2 — Botón Rojo `Purgar Data` (acción destructiva confirmada en modal):
 * Borra en Cloud Firestore y memoria local todos los Sprints, usuarios registrados,
 * roles y desarrolladores de áreas, conservando los 5 proyectos semilla en `squads`,
 * las 6 `areas` base vacías y la sesión `admin` en memoria.
 */
async function confirmSidebarMasterPurge() {
  if (isFlushingDevCache.value) return
  isFlushingDevCache.value = true
  try {
    await executeMasterSystemFlush({
      showConfirmation: false,
      onBeforeResubscribe: async () => {
        isPurgeConfirmModalOpen.value = false
        emit('update:isMobileOpen', false)
        const currentPath = router.currentRoute.value?.path || ''
        if (
          currentPath &&
          currentPath !== '/dashboard' &&
          currentPath !== '/users' &&
          currentPath !== '/crear-kpi' &&
          currentPath !== '/registered-users'
        ) {
          await router.replace('/dashboard')
        }
      }
    })
  } catch (err) {
    console.error('Error al ejecutar Purgar Data desde el Sidebar:', err)
  } finally {
    isFlushingDevCache.value = false
  }
}
</script>

<template>
  <aside
    aria-label="Navegación principal"
    class="sidebar-glass fixed inset-y-0 left-0 z-50 transform transition-transform duration-300 flex flex-col bg-[#0B0F17]/95 backdrop-blur-xl border-r border-[#22D3EE]/25 shadow-[4px_0_24px_-4px_rgba(34,211,238,0.14)] md:static md:translate-x-0 md:h-auto shrink-0 h-full w-[17.5rem]"
    :class="[
      isMobileOpen
        ? 'translate-x-0 shadow-[14px_0_36px_rgba(0,0,0,0.85)]'
        : '-translate-x-full md:translate-x-0',
      isSidebarCollapsed ? 'md:w-20' : 'md:w-64'
    ]"
  >
    <!-- Línea divisoria vertical con acento Cian (#22D3EE) -->
    <div
      aria-hidden="true"
      class="pointer-events-none absolute inset-y-0 right-0 w-px bg-gradient-to-b from-transparent via-[#22D3EE]/55 to-transparent shadow-[0_0_12px_rgba(34,211,238,0.4)]"
    />

    <!-- Cabecera del Sidebar con Logotipo Centrado -->
    <div
      class="sidebar-logo-header relative shrink-0 border-b border-white/[0.07] transition-all duration-300 ease-in-out h-20 flex items-center justify-center p-0"
      :class="{
        'md:flex-col md:h-auto md:gap-3 md:px-2 md:py-4': isSidebarCollapsed
      }"
      style="width: 100%;"
    >
      <!-- Logotipo completo (visible en móvil siempre; en desktop solo si NO está colapsado) -->
      <div
        class="epic-logo-container flex items-center justify-center w-full"
        :class="{ 'md:hidden': isSidebarCollapsed }"
      >
        <RouterLink
          to="/dashboard"
          title="Ir a Portafolios"
          class="flex items-center justify-center transition-opacity hover:opacity-90"
          @click="emit('update:isMobileOpen', false)"
        >
          <img
            :src="epicLogo"
            alt="EPIC ewallet"
            class="epic-logo-img block h-auto w-32 object-contain select-none"
            draggable="false"
          />
        </RouterLink>
      </div>

      <!-- Botón para colapsar en escritorio con micro-interacción cian -->
      <button
        v-if="!isSidebarCollapsed"
        type="button"
        title="Colapsar menú lateral"
        class="hidden md:inline-flex cursor-pointer items-center justify-center rounded-lg border border-transparent text-slate-400 transition-all duration-200 hover:border-[#22D3EE]/40 hover:bg-[#22D3EE]/10 hover:text-[#22D3EE] hover:shadow-[0_0_12px_rgba(34,211,238,0.22)] absolute right-4 top-1/2 -translate-y-1/2 w-8 h-8"
        @click="toggleSidebar"
      >
        <PanelLeftClose class="h-4.5 w-4.5" />
      </button>

      <!-- Botón para cerrar en móvil -->
      <button
        type="button"
        title="Cerrar menú"
        class="inline-flex md:hidden cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white absolute right-4 top-1/2 -translate-y-1/2 w-8 h-8"
        @click="emit('update:isMobileOpen', false)"
      >
        <X class="h-5 w-5" />
      </button>

      <!-- Isotipo cuando está colapsado en escritorio -->
      <template v-if="isSidebarCollapsed">
        <div class="hidden md:flex md:flex-col md:items-center md:gap-3 w-full">
          <RouterLink
            to="/dashboard"
            title="EPIC ewallet - Ir a Portafolios"
            class="relative h-10 w-10 shrink-0 overflow-hidden bg-transparent transition-transform duration-200 hover:scale-105"
          >
            <img
              :src="epicLogo"
              alt="Isotipo EPIC"
              class="absolute bottom-0 left-0 h-[50.5px] w-auto max-w-none bg-transparent select-none"
              draggable="false"
            />
          </RouterLink>

          <button
            type="button"
            title="Expandir menú lateral"
            class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#22D3EE]/40 bg-[#22D3EE]/10 text-[#22D3EE] shadow-[0_0_12px_rgba(34,211,238,0.3)] transition-all duration-200 hover:bg-[#22D3EE]/20 hover:border-[#22D3EE]/70"
            @click="toggleSidebar"
          >
            <PanelLeftOpen class="h-4 w-4 text-[#22D3EE]" />
          </button>
        </div>
      </template>
    </div>

    <!-- Menú Principal de Navegación Lateral -->
    <nav class="mt-4 flex-1 space-y-2 px-3">
      <button
        v-for="item in navItems"
        :key="item.id"
        type="button"
        :title="isSidebarCollapsed ? item.label : ''"
        class="group relative flex cursor-pointer items-center text-xs font-semibold transition-all duration-200 ease-out sm:text-[13px]"
        :class="[
          isSidebarCollapsed
            ? 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl md:mx-auto md:h-11 md:w-11 md:justify-center md:items-center md:px-0 md:gap-0'
            : 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl',
          activeMenu === item.id
            ? isSidebarCollapsed
              ? 'bg-[#22D3EE]/12 border-l-2 border-[#22D3EE] md:border-l-0 text-white shadow-[0_0_16px_rgba(34,211,238,0.2)] md:border md:border-[#22D3EE]/30 md:before:absolute md:before:left-0 md:before:top-2.5 md:before:bottom-2.5 md:before:w-[2.5px] md:before:rounded-r-full md:before:bg-[#22D3EE] md:before:shadow-[0_0_8px_#22D3EE]'
              : 'bg-[#22D3EE]/12 border-l-2 border-[#22D3EE] border-t-0 border-r-0 border-b-0 text-white shadow-[0_0_16px_rgba(34,211,238,0.2)]'
            : 'border border-transparent text-slate-400 hover:bg-[#22D3EE]/10 hover:border-[#22D3EE]/45 hover:text-white hover:shadow-[0_0_18px_rgba(34,211,238,0.35)]'
        ]"
        @click="handleNavClick(item)"
      >
        <component
          :is="item.icon"
          class="h-4.5 w-4.5 shrink-0 transition-all duration-200 ease-out"
          :class="[
            activeMenu === item.id
              ? 'text-[#22D3EE] drop-shadow-[0_0_8px_rgba(34,211,238,0.6)]'
              : 'text-slate-400 group-hover:text-[#22D3EE] group-hover:scale-105 group-hover:drop-shadow-[0_0_8px_rgba(34,211,238,0.6)]'
          ]"
        />

        <span
          class="flex-1 truncate text-left whitespace-nowrap transition-colors duration-200"
          :class="[
            activeMenu === item.id ? 'text-white font-bold' : 'text-slate-400 group-hover:text-white group-hover:drop-shadow-[0_0_6px_rgba(34,211,238,0.3)]',
            isSidebarCollapsed ? 'block md:hidden' : 'block'
          ]"
        >
          {{ item.label }}
        </span>

        <span
          v-if="isSidebarCollapsed"
          class="pointer-events-none absolute left-full z-50 ml-3.5 hidden md:block rounded-lg border border-white/[0.07] bg-[#0B0F17]/95 backdrop-blur-md px-3 py-1.5 text-xs font-medium whitespace-nowrap text-white opacity-0 shadow-[0_4px_20px_rgba(0,0,0,0.6)] transition-opacity duration-150 group-hover:opacity-100"
        >
          {{ item.label }}
        </span>
      </button>

      <!-- Divisor sutil antes de las acciones de Caché y Purga -->
      <div class="my-2 border-t border-white/[0.08]" />

      <!-- Botón 1 — Limpiar Caché (estilo rojo, rehidrata desde Firestore sin borrar BD) -->
      <button
        type="button"
        :disabled="isCleaningBrowserCache || isFlushingDevCache"
        :title="isSidebarCollapsed ? 'Limpiar Caché (Rehidratar desde Firestore)' : 'Limpia solo localStorage, sessionStorage y caché en memoria, rehidratando desde Cloud Firestore sin borrar datos en la BD'"
        class="group relative flex cursor-pointer items-center text-xs font-semibold transition-all duration-200 ease-out sm:text-[13px] bg-red-600/20 border border-red-500/60 text-red-400 hover:bg-red-600 hover:text-white shadow-[0_0_15px_rgba(239,68,68,0.16)] hover:shadow-[0_0_24px_rgba(239,68,68,0.45)] active:scale-95 disabled:opacity-50 disabled:cursor-wait"
        :class="[
          isSidebarCollapsed
            ? 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl md:mx-auto md:h-11 md:w-11 md:justify-center md:items-center md:px-0 md:gap-0'
            : 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl'
        ]"
        @click="handleSidebarCleanCache"
      >
        <RefreshCw
          class="h-4.5 w-4.5 shrink-0 text-red-400 group-hover:text-white transition-transform duration-300"
          :class="{ 'animate-spin': isCleaningBrowserCache }"
        />

        <span
          class="flex-1 truncate text-left whitespace-nowrap font-bold text-red-400 group-hover:text-white transition-colors duration-200"
          :class="isSidebarCollapsed ? 'block md:hidden' : 'block'"
        >
          {{ isCleaningBrowserCache ? 'Limpiando Caché...' : 'Limpiar Caché' }}
        </span>

        <span
          v-if="isSidebarCollapsed"
          class="pointer-events-none absolute left-full z-50 ml-3.5 hidden md:block rounded-lg border border-red-500/50 bg-[#0B0F17]/95 backdrop-blur-md px-3 py-1.5 text-xs font-medium whitespace-nowrap text-red-400 opacity-0 shadow-[0_4px_20px_rgba(0,0,0,0.6)] transition-opacity duration-150 group-hover:opacity-100"
        >
          Limpiar Caché (Rehidratar desde Firestore)
        </span>
      </button>

      <!-- Botón 2 — Botón Rojo Purgar Data (acción destructiva sobre data operativa, conservando cuentas y accesos) -->
      <button
        type="button"
        :disabled="isFlushingDevCache || isCleaningBrowserCache"
        :title="isSidebarCollapsed ? 'Purgar Data (Eliminar Sprints y datasets operativos conservando usuarios registrados)' : 'Elimina Sprints y datasets operativos en Cloud Firestore y memoria local, conservando intactas las cuentas de usuarios registrados y permisos de acceso'"
        class="group relative flex cursor-pointer items-center text-xs font-semibold transition-all duration-200 ease-out sm:text-[13px] bg-red-600/20 border border-red-500/60 text-red-400 hover:bg-red-600 hover:text-white shadow-[0_0_15px_rgba(239,68,68,0.16)] hover:shadow-[0_0_24px_rgba(239,68,68,0.45)] active:scale-95 disabled:opacity-50 disabled:cursor-wait"
        :class="[
          isSidebarCollapsed
            ? 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl md:mx-auto md:h-11 md:w-11 md:justify-center md:items-center md:px-0 md:gap-0'
            : 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl'
        ]"
        @click="openPurgeDataConfirmModal"
      >
        <Trash2 class="h-4.5 w-4.5 shrink-0 text-red-400 group-hover:text-white transition-colors duration-200" />

        <span
          class="flex-1 truncate text-left whitespace-nowrap font-bold text-red-400 group-hover:text-white transition-colors duration-200"
          :class="isSidebarCollapsed ? 'block md:hidden' : 'block'"
        >
          {{ isFlushingDevCache ? 'Purgando Data...' : 'Purgar Data' }}
        </span>

        <span
          v-if="isSidebarCollapsed"
          class="pointer-events-none absolute left-full z-50 ml-3.5 hidden md:block rounded-lg border border-red-500/50 bg-[#0B0F17]/95 backdrop-blur-md px-3 py-1.5 text-xs font-medium whitespace-nowrap text-red-400 opacity-0 shadow-[0_4px_20px_rgba(0,0,0,0.6)] transition-opacity duration-150 group-hover:opacity-100"
        >
          ⚠️ Purgar Data (Firestore + Local)
        </span>
      </button>
    </nav>

    <!-- ====================================================================
         PIE DEL SIDEBAR: ACCESO 'USUARIOS REGISTRADOS' (PROTEGIDO CON PIN) + SESIÓN
         ==================================================================== -->
    <div class="mt-auto border-t border-white/[0.07] px-3 pt-3 pb-2 space-y-2">
      <!-- Acceso 'Usuarios Registrados' protegido por el PIN del sistema -->
      <button
        type="button"
        :title="isSidebarCollapsed ? 'Usuarios Registrados (PIN)' : ''"
        class="group relative flex cursor-pointer items-center text-xs font-semibold transition-all duration-200 ease-out sm:text-[13px]"
        :class="[
          isSidebarCollapsed
            ? 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl md:mx-auto md:h-11 md:w-11 md:justify-center md:items-center md:px-0 md:gap-0'
            : 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl',
          activeMenu === 'registered-users'
            ? isSidebarCollapsed
              ? 'bg-[#22D3EE]/12 border-l-2 border-[#22D3EE] md:border-l-0 text-white shadow-[0_0_16px_rgba(34,211,238,0.2)] md:border md:border-[#22D3EE]/30'
              : 'bg-[#22D3EE]/12 border-l-2 border-[#22D3EE] text-white shadow-[0_0_16px_rgba(34,211,238,0.2)]'
            : 'border border-transparent text-slate-400 hover:bg-[#22D3EE]/10 hover:border-[#22D3EE]/45 hover:text-white hover:shadow-[0_0_18px_rgba(34,211,238,0.35)]'
        ]"
        @click="handleRegisteredUsersClick"
      >
        <ShieldCheck
          class="h-4.5 w-4.5 shrink-0 transition-all duration-200"
          :class="
            activeMenu === 'registered-users'
              ? 'text-[#22D3EE] drop-shadow-[0_0_8px_rgba(34,211,238,0.6)]'
              : isRegistryPinUnlocked
                ? 'text-[#BEF264]'
                : 'text-slate-400 group-hover:text-[#22D3EE] group-hover:scale-105 group-hover:drop-shadow-[0_0_8px_rgba(34,211,238,0.6)]'
          "
        />

        <span
          class="flex-1 truncate text-left whitespace-nowrap transition-colors duration-200"
          :class="[
            activeMenu === 'registered-users'
              ? 'text-white font-bold'
              : 'text-slate-400 group-hover:text-white group-hover:drop-shadow-[0_0_6px_rgba(34,211,238,0.3)]',
            isSidebarCollapsed ? 'block md:hidden' : 'block'
          ]"
        >
          Usuarios Registrados
        </span>

        <!-- Candado indicador de protección por PIN cuando el menú está expandido -->
        <Lock
          v-if="!isRegistryPinUnlocked"
          class="h-3.5 w-3.5 shrink-0 text-amber-400/90"
          :class="isSidebarCollapsed ? 'block md:hidden' : 'block'"
        />

        <!-- Tooltip flotante en modo colapsado -->
        <span
          v-if="isSidebarCollapsed"
          class="pointer-events-none absolute left-full z-50 ml-3.5 hidden md:block rounded-lg border border-white/[0.07] bg-[#0B0F17]/95 backdrop-blur-md px-3 py-1.5 text-xs font-medium whitespace-nowrap text-white opacity-0 shadow-[0_4px_20px_rgba(0,0,0,0.6)] transition-opacity duration-150 group-hover:opacity-100"
        >
          Usuarios Registrados (PIN)
        </span>
      </button>

      <!-- Tarjeta compacta de Sesión Corporativa Activa y Cerrar Sesión -->
      <div
        v-if="isAuthenticated"
        class="rounded-xl border border-white/[0.07] bg-[#070A0F]/90 p-2"
        :class="{ 'md:flex md:justify-center md:p-1.5': isSidebarCollapsed }"
      >
        <div
          class="flex items-center justify-between gap-2"
          :class="{ 'md:hidden': isSidebarCollapsed }"
        >
          <div class="min-w-0 flex-1 px-1">
            <span class="block text-[10px] uppercase tracking-wider text-slate-500">
              Sesión activa
            </span>
            <span class="block truncate font-mono text-[11px] font-medium text-slate-200">
              {{ currentUserEmail }}
            </span>
          </div>

          <button
            type="button"
            title="Cerrar sesión"
            class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/[0.07] text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
            @click="handleCorporateLogout"
          >
            <LogOut class="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          v-if="isSidebarCollapsed"
          type="button"
          title="Cerrar sesión"
          class="hidden md:inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-300"
          @click="handleCorporateLogout"
        >
          <LogOut class="h-4 w-4" />
        </button>
      </div>
    </div>

    <!-- Pie de página con versión en Sidebar -->
    <div
      class="px-2.5 pt-1 pb-4 text-center text-[10.5px] tracking-tight whitespace-nowrap text-slate-400"
      :class="{ 'md:hidden': isSidebarCollapsed }"
    >
      Epic Technology Developers, C.A v 1.0.0
    </div>

    <!-- Modal Ejecutivo de Desafío de PIN para ingresar a "Usuarios Registrados" -->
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
          v-if="isPinPromptOpen"
          class="fixed inset-0 z-[140] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          @mousedown.self="closeSidebarPinPrompt"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sidebar-pin-modal-title"
            class="relative w-full max-w-md rounded-2xl border border-[#22D3EE]/30 bg-[#0B0F17]/95 p-6 text-center shadow-[0_24px_56px_-10px_rgba(0,0,0,0.85),0_0_32px_rgba(34,211,238,0.16)] backdrop-blur-xl"
          >
            <button
              type="button"
              aria-label="Cerrar ventana"
              class="absolute top-4 right-4 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
              @click="closeSidebarPinPrompt"
            >
              <X class="h-4 w-4" />
            </button>

            <div
              class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#22D3EE]/35 bg-[#22D3EE]/10 text-[#22D3EE] shadow-[0_0_24px_rgba(34,211,238,0.25)]"
            >
              <Lock class="h-7 w-7 stroke-[2.2]" />
            </div>

            <h2
              id="sidebar-pin-modal-title"
              class="text-lg font-bold tracking-tight text-white"
            >
              Usuarios Registrados · Acceso con PIN
            </h2>
            <p class="mt-1.5 text-xs sm:text-sm leading-relaxed text-slate-300">
              Ingrese el <strong class="text-[#BEF264]">PIN maestro del sistema</strong> para acceder al padrón corporativo y controles de administración.
            </p>

            <form class="mt-4 space-y-3 text-left" @submit.prevent="submitSidebarPinUnlock">
              <div class="relative">
                <div
                  class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-500"
                >
                  <KeyRound class="h-4 w-4" />
                </div>

                <input
                  ref="sidebarPinInputRef"
                  v-model="sidebarPinInput"
                  :type="showSidebarPin ? 'text' : 'password'"
                  placeholder="PIN del sistema"
                  autocomplete="off"
                  class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] py-2.5 pl-10 pr-10 text-xs sm:text-sm text-white placeholder-slate-500 transition focus:border-[#22D3EE] focus:ring-1 focus:ring-[#22D3EE]/45 focus:outline-none"
                  @input="sidebarPinError = ''"
                />

                <button
                  type="button"
                  class="absolute inset-y-0 right-0 flex cursor-pointer items-center pr-3 text-slate-400 hover:text-white"
                  @click="showSidebarPin = !showSidebarPin"
                >
                  <EyeOff v-if="showSidebarPin" class="h-4 w-4" />
                  <Eye v-else class="h-4 w-4" />
                </button>
              </div>

              <p v-if="sidebarPinError" class="text-xs font-medium text-rose-400">
                {{ sidebarPinError }}
              </p>

              <div class="mt-4 flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  class="cursor-pointer rounded-xl border border-white/[0.07] px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/5"
                  @click="closeSidebarPinPrompt"
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#BEF264] px-4 py-2 text-xs font-bold text-[#070A0F] shadow-[0_0_20px_rgba(190,242,100,0.28)] transition hover:bg-[#d2f982]"
                >
                  <ShieldCheck class="h-3.5 w-3.5" />
                  <span>Verificar PIN</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </Transition>
    </Teleport>
    <!-- Modal Obligatorio de Confirmación para el Botón Rojo "Purgar Data" -->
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
          v-if="isPurgeConfirmModalOpen"
          class="fixed inset-0 z-[150] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
          @mousedown.self="closePurgeDataConfirmModal"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sidebar-purge-modal-title"
            class="relative w-full max-w-md rounded-2xl border border-red-500/50 bg-[#0B0F17]/95 p-6 text-left shadow-[0_24px_56px_-10px_rgba(0,0,0,0.9),0_0_36px_rgba(239,68,68,0.22)] backdrop-blur-xl"
          >
            <button
              type="button"
              aria-label="Cerrar ventana"
              :disabled="isFlushingDevCache"
              class="absolute top-4 right-4 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white disabled:opacity-50"
              @click="closePurgeDataConfirmModal"
            >
              <X class="h-4 w-4" />
            </button>

            <div class="flex items-center gap-3.5 mb-4">
              <div
                class="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-red-500/50 bg-red-600/20 text-red-400 shadow-[0_0_24px_rgba(239,68,68,0.3)]"
              >
                <AlertTriangle class="h-6 w-6 stroke-[2.2]" />
              </div>
              <div>
                <h2
                  id="sidebar-purge-modal-title"
                  class="text-base sm:text-lg font-bold tracking-tight text-white"
                >
                  Confirmar Purga Total de Data
                </h2>
                <p class="text-xs text-red-400 font-semibold">
                  Acción destructiva en Cloud Firestore y memoria local
                </p>
              </div>
            </div>

            <div class="space-y-2.5 rounded-xl border border-red-500/25 bg-red-950/20 p-3.5 text-xs leading-relaxed text-slate-300">
              <p>
                Se eliminarán permanentemente los <strong class="text-white">Sprints y datasets operativos</strong> en <strong class="text-white">Cloud Firestore</strong> y en la <strong class="text-white">memoria local</strong>:
              </p>
              <ul class="list-disc pl-4 space-y-1 text-slate-300">
                <li>Todos los <strong class="text-red-300">Sprints</strong>, métricas dinámicas y sus tareas/datasets CSV.</li>
                <li>Los <strong class="text-red-300">Desarrolladores efímeros extraídos de ClickUp CSV</strong> (reseteando las 6 áreas a <code class="text-red-300">developers: []</code>).</li>
              </ul>
              <p class="pt-1 text-[11px] text-slate-300 border-t border-white/[0.06]">
                <strong class="text-emerald-400">Identidad y Accesos Protegidos:</strong> Se conservarán intactas todas las <strong class="text-emerald-300">cuentas de usuarios registrados</strong> (<code class="text-slate-200">Firebase Auth</code> / <code class="text-slate-200">epic_users_registry</code>), aprobaciones, <strong class="text-emerald-300">roles y permisos de acceso</strong> (<code class="text-slate-200">user_roles</code>), así como los 5 proyectos semilla en <code class="text-slate-200">squads</code> y las 6 <code class="text-slate-200">areas</code> base.
              </p>
            </div>

            <div class="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                :disabled="isFlushingDevCache"
                class="cursor-pointer rounded-xl border border-white/[0.1] px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
                @click="closePurgeDataConfirmModal"
              >
                Cancelar
              </button>

              <button
                type="button"
                :disabled="isFlushingDevCache"
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-red-600 border border-red-500 px-4 py-2 text-xs font-bold text-white shadow-[0_0_20px_rgba(239,68,68,0.4)] transition hover:bg-red-500 disabled:opacity-50 disabled:cursor-wait"
                @click="confirmSidebarMasterPurge"
              >
                <Trash2 class="h-3.5 w-3.5" />
                <span>{{ isFlushingDevCache ? 'Purgando Data...' : 'Sí, Purgar Data' }}</span>
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </aside>
</template>

<style scoped>
.sidebar-glass {
  background: rgba(17, 24, 39, 0.95) !important;
  backdrop-filter: blur(24px) !important;
  -webkit-backdrop-filter: blur(24px) !important;
  border-right: 1px solid rgba(34, 211, 238, 0.25) !important;
  box-shadow: 4px 0 24px -4px rgba(34, 211, 238, 0.14), inset -1px 0 10px rgba(34, 211, 238, 0.04) !important;
}
</style>
