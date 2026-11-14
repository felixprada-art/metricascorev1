<script>
/**
 * Singleton reactivo a nivel de módulo:
 * Permite que cualquier instancia de Sidebar (en DashboardView, UsersView, etc.)
 * comparta el mismo estado exacto sin parpadeos ni reinicios al navegar.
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
 *   Barra lateral de navegación con estética Glassmorphism, colapso fluido,
 *   centrado geométrico de logo, contador en vivo de áreas y módulo de Usuarios.
 * ============================================================================
 */

import { nextTick } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import {
  Eye,
  EyeOff,
  KeyRound,
  LayoutGrid,
  Layers,
  Lock,
  LogOut,
  ShieldCheck,
  UserPlus,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  Zap
} from 'lucide-vue-next'
import epicLogo from '@/assets/epic-logo.png'
import { useAuthStore } from '../../state/useAuthStore.js'
import { executeMasterSystemFlush } from '../utils/systemFlush.js'

const props = defineProps({
  activeMenu: {
    type: String,
    default: 'dashboard'
  },
  areasCount: {
    type: Number,
    default: 0
  },
  isMobileOpen: {
    type: Boolean,
    default: false
  }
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
  { id: 'areas', label: 'Áreas', icon: Layers, route: '/dashboard?tab=areas' }
]

function toggleSidebar() {
  isSidebarCollapsed.value = !isSidebarCollapsed.value
  try {
    localStorage.setItem(LOCAL_STORAGE_SIDEBAR_KEY, String(isSidebarCollapsed.value))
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
 * Gestiona el clic sobre el ítem inferior "Usuarios Registrados":
 *   - Si el PIN del sistema ya fue validado en la sesión activa, navega directo.
 *   - En caso contrario, despliega el modal de desafío de PIN antes de conceder paso.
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
 * Cierra la sesión corporativa activa y redirige al formulario de autenticación.
 */
async function handleCorporateLogout() {
  emit('update:isMobileOpen', false)
  await authStore.logoutCorporateUser()
  router.push('/')
}

/**
 * Refresco de Caché DEV en caliente (sin borrar portafolios, sprints ni CSVs).
 */
async function handleSidebarMasterFlush() {
  try {
    const executed = await executeMasterSystemFlush({ showConfirmation: false })
    if (executed) {
      window.location.reload()
    }
  } catch (err) {
    console.error('Error al refrescar caché DEV desde el Sidebar:', err)
  }
}
</script>

<template>
  <aside
    aria-label="Navegación principal"
    class="sidebar-glass fixed inset-y-0 left-0 z-50 transform transition-transform duration-300 flex flex-col bg-[#121316]/95 backdrop-blur-xl border-r border-[#0090FF]/30 shadow-[4px_0_24px_-4px_rgba(0,144,255,0.18)] md:static md:translate-x-0 md:h-auto shrink-0 h-full w-[17.5rem]"
    :class="[
      isMobileOpen
        ? 'translate-x-0 shadow-[14px_0_36px_rgba(0,0,0,0.85)]'
        : '-translate-x-full md:translate-x-0',
      isSidebarCollapsed ? 'md:w-20' : 'md:w-64'
    ]"
  >
    <!-- Efecto Glow Neón Azul en la línea divisoria vertical (EPIC #0090FF) -->
    <div
      aria-hidden="true"
      class="pointer-events-none absolute inset-y-0 right-0 w-px bg-gradient-to-b from-transparent via-[#0090FF]/60 to-transparent shadow-[0_0_12px_rgba(0,144,255,0.5)]"
    />

    <!-- Cabecera del Sidebar con Logotipo Centrado -->
    <div
      class="sidebar-logo-header relative shrink-0 border-b border-white/[0.06] transition-all duration-300 ease-in-out h-20 flex items-center justify-center p-0"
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

      <!-- Botón para colapsar en escritorio con micro-interacción azul neón -->
      <button
        v-if="!isSidebarCollapsed"
        type="button"
        title="Colapsar menú lateral"
        class="hidden md:inline-flex cursor-pointer items-center justify-center rounded-lg border border-transparent text-[#8B949E] transition-all duration-200 hover:border-[#0090FF]/40 hover:bg-[#0090FF]/10 hover:text-[#0090FF] hover:shadow-[0_0_12px_rgba(0,144,255,0.25)] absolute right-4 top-1/2 -translate-y-1/2 w-8 h-8"
        @click="toggleSidebar"
      >
        <PanelLeftClose class="h-4.5 w-4.5" />
      </button>

      <!-- Botón para cerrar en móvil (SIEMPRE disponible en móvil) -->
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

          <!-- Botón para expandir en escritorio con estilo y brillo azul neón -->
          <button
            type="button"
            title="Expandir menú lateral"
            class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#0090FF] shadow-[0_0_12px_rgba(0,144,255,0.35)] transition-all duration-200 hover:bg-[#0090FF]/20 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)]"
            @click="toggleSidebar"
          >
            <PanelLeftOpen class="h-4 w-4 text-[#0090FF]" />
          </button>
        </div>
      </template>
    </div>

    <!-- Menú de Navegación Lateral con Dark Glassmorphism y Glow Neón Azul EPIC -->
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
              ? 'bg-[#0090FF]/10 border-l-2 border-[#0090FF] md:border-l-0 text-white shadow-[0_0_16px_rgba(0,144,255,0.22)] md:border md:border-[#0090FF]/25 md:before:absolute md:before:left-0 md:before:top-2.5 md:before:bottom-2.5 md:before:w-[2.5px] md:before:rounded-r-full md:before:bg-[#0090FF] md:before:shadow-[0_0_8px_#0090FF]'
              : 'bg-[#0090FF]/10 border-l-2 border-[#0090FF] border-t-0 border-r-0 border-b-0 text-white shadow-[0_0_16px_rgba(0,144,255,0.22)]'
            : 'border-transparent text-[#8B949E] hover:bg-white/5 hover:text-white'
        ]"
        @click="handleNavClick(item)"
      >
        <!-- Ícono del ítem: Micro-interacción de escala e iluminación azul -->
        <component
          :is="item.icon"
          class="h-4.5 w-4.5 shrink-0 transition-all duration-200 ease-out"
          :class="[
            activeMenu === item.id
              ? 'text-[#0090FF] drop-shadow-[0_0_8px_rgba(0,144,255,0.6)]'
              : 'text-[#8B949E] group-hover:text-white group-hover:scale-105'
          ]"
        />

        <!-- Texto del ítem -->
        <span
          class="flex-1 truncate text-left whitespace-nowrap transition-colors duration-200"
          :class="[
            activeMenu === item.id ? 'text-white font-bold' : 'text-[#8B949E] group-hover:text-white',
            isSidebarCollapsed ? 'block md:hidden' : 'block'
          ]"
        >
          {{ item.label }}
        </span>

        <!-- Tooltip flotante con Dark Glassmorphism en modo colapsado (solo escritorio) -->
        <span
          v-if="isSidebarCollapsed"
          class="pointer-events-none absolute left-full z-50 ml-3.5 hidden md:block rounded-lg border border-white/10 bg-[#121316]/95 backdrop-blur-md px-3 py-1.5 text-xs font-medium whitespace-nowrap text-white opacity-0 shadow-[0_4px_20px_rgba(0,0,0,0.6)] transition-opacity duration-150 group-hover:opacity-100"
        >
          {{ item.label }}
        </span>
      </button>

      <!-- Divisor sutil antes de la acción de purga -->
      <div class="my-2 border-t border-white/[0.08]" />

      <!-- Botón Maestro: Refrescar Caché sin borrar datos en el Menú Principal del Sidebar -->
      <button
        type="button"
        :title="isSidebarCollapsed ? 'Refrescar Caché sin borrar datos' : 'Limpia cachés visuales y recalcula métricas en vivo conservando Portafolios, Sprints y CSVs'"
        class="group relative flex cursor-pointer items-center text-xs font-semibold transition-all duration-200 ease-out sm:text-[13px] border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 hover:border-emerald-400 hover:text-white shadow-[0_0_15px_rgba(16,185,129,0.2)] active:scale-95"
        :class="[
          isSidebarCollapsed
            ? 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl md:mx-auto md:h-11 md:w-11 md:justify-center md:items-center md:px-0 md:gap-0'
            : 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl'
        ]"
        @click="handleSidebarMasterFlush"
      >
        <Zap class="h-4.5 w-4.5 shrink-0 text-amber-400 group-hover:text-amber-300 animate-pulse drop-shadow-[0_0_8px_rgba(245,158,11,0.6)]" />

        <span
          class="flex-1 truncate text-left whitespace-nowrap font-bold text-emerald-200 group-hover:text-white transition-colors duration-200"
          :class="isSidebarCollapsed ? 'block md:hidden' : 'block'"
        >
          Refrescar Caché DEV
        </span>

        <!-- Tooltip flotante con Dark Glassmorphism en modo colapsado (solo escritorio) -->
        <span
          v-if="isSidebarCollapsed"
          class="pointer-events-none absolute left-full z-50 ml-3.5 hidden md:block rounded-lg border border-emerald-500/40 bg-[#0b1410]/95 backdrop-blur-md px-3 py-1.5 text-xs font-medium whitespace-nowrap text-emerald-200 opacity-0 shadow-[0_4px_20px_rgba(16,185,129,0.4)] transition-opacity duration-150 group-hover:opacity-100"
        >
          ⚡ Refrescar Caché sin borrar datos
        </span>
      </button>
    </nav>

    <!-- ====================================================================
         SECCIÓN INFERIOR DEL SIDEBAR: "USUARIOS REGISTRADOS" (CON PIN) + SESIÓN
         ==================================================================== -->
    <div class="mt-auto border-t border-white/[0.06] px-3 pt-3 pb-2 space-y-2">
      <!-- Ítem "Usuarios Registrados" protegido por el PIN del sistema -->
      <button
        type="button"
        :title="isSidebarCollapsed ? 'Usuarios Registrados' : ''"
        class="group relative flex cursor-pointer items-center text-xs font-semibold transition-all duration-200 ease-out sm:text-[13px]"
        :class="[
          isSidebarCollapsed
            ? 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl md:mx-auto md:h-11 md:w-11 md:justify-center md:items-center md:px-0 md:gap-0'
            : 'w-full justify-start gap-3 px-3.5 py-2.5 rounded-xl',
          activeMenu === 'registered-users'
            ? isSidebarCollapsed
              ? 'bg-[#0090FF]/10 border-l-2 border-[#0090FF] md:border-l-0 text-white shadow-[0_0_16px_rgba(0,144,255,0.22)] md:border md:border-[#0090FF]/25'
              : 'bg-[#0090FF]/10 border-l-2 border-[#0090FF] text-white shadow-[0_0_16px_rgba(0,144,255,0.22)]'
            : 'border-transparent text-[#8B949E] hover:bg-white/5 hover:text-white'
        ]"
        @click="handleRegisteredUsersClick"
      >
        <ShieldCheck
          class="h-4.5 w-4.5 shrink-0 transition-all duration-200"
          :class="
            activeMenu === 'registered-users'
              ? 'text-[#00E5FF] drop-shadow-[0_0_8px_rgba(0,229,255,0.6)]'
              : 'text-[#8B949E] group-hover:text-[#00E5FF]'
          "
        />

        <span
          class="flex-1 truncate text-left whitespace-nowrap transition-colors duration-200"
          :class="[
            activeMenu === 'registered-users'
              ? 'text-white font-bold'
              : 'text-[#8B949E] group-hover:text-white',
            isSidebarCollapsed ? 'block md:hidden' : 'block'
          ]"
        >
          Usuarios Registrados
        </span>

        <!-- Indicador de protección por PIN cuando el menú está expandido -->
        <Lock
          v-if="!isRegistryPinUnlocked"
          class="h-3.5 w-3.5 shrink-0 text-amber-400/85"
          :class="isSidebarCollapsed ? 'block md:hidden' : 'block'"
        />

        <!-- Tooltip flotante en modo colapsado -->
        <span
          v-if="isSidebarCollapsed"
          class="pointer-events-none absolute left-full z-50 ml-3.5 hidden md:block rounded-lg border border-white/10 bg-[#121316]/95 backdrop-blur-md px-3 py-1.5 text-xs font-medium whitespace-nowrap text-white opacity-0 shadow-[0_4px_20px_rgba(0,0,0,0.6)] transition-opacity duration-150 group-hover:opacity-100"
        >
          Usuarios Registrados (PIN)
        </span>
      </button>

      <!-- Tarjeta compacta de Sesión Corporativa Activa y Cerrar Sesión -->
      <div
        v-if="isAuthenticated"
        class="rounded-xl border border-white/[0.06] bg-[#0b0d10]/90 p-2"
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
            class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
            @click="handleCorporateLogout"
          >
            <LogOut class="h-3.5 w-3.5" />
          </button>
        </div>

        <!-- Botón compacto de Cerrar Sesión en modo colapsado de escritorio -->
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
      class="px-4 pt-1 pb-4 text-center text-xs text-white opacity-90"
      :class="{ 'md:hidden': isSidebarCollapsed }"
    >
      Epic Technology Developers, C.A v 2.0.0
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
          class="relative w-full max-w-md rounded-2xl border border-amber-400/30 bg-[#0e1217]/95 p-6 text-center shadow-[0_0_50px_-10px_rgba(251,191,36,0.25)] backdrop-blur-xl"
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
            class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/35 bg-amber-400/10 text-amber-300 shadow-[0_0_26px_rgba(251,191,36,0.28)]"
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
            Ingrese el <strong class="text-amber-300">PIN maestro del sistema</strong> para acceder al padrón corporativo y controles de administración.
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
                class="w-full rounded-xl border border-white/10 bg-[#07090c] py-2.5 pl-10 pr-10 text-xs sm:text-sm text-white placeholder-slate-500 transition focus:border-amber-400/60 focus:outline-none"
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
                class="cursor-pointer rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/5"
                @click="closeSidebarPinPrompt"
              >
                Cancelar
              </button>

              <button
                type="submit"
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#BBF900] px-4 py-2 text-xs font-bold text-slate-950 shadow-[0_0_20px_rgba(187,249,0,0.28)] transition hover:bg-[#c6ff1a]"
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
  </aside>
</template>

<style scoped>
.sidebar-glass {
  background: rgba(18, 19, 22, 0.95) !important;
  backdrop-filter: blur(24px) !important;
  -webkit-backdrop-filter: blur(24px) !important;
  border-right: 1px solid rgba(0, 144, 255, 0.25) !important;
  box-shadow: 4px 0 24px -4px rgba(0, 144, 255, 0.18), inset -1px 0 10px rgba(0, 144, 255, 0.05) !important;
}
</style>

