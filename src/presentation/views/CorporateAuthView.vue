<script setup>
/**
 * ============================================================================
 * Vista Raíz: CorporateAuthView.vue
 * Capa: Presentation / Views (Puerta Única de Autenticación Corporativa)
 * Descripción:
 *   Pantalla principal raíz (`'/'`) del sistema EPIC con estética ejecutiva
 *   Dark Glassmorphism estandarizada en Azul Corporativo (`#0090FF`), libre al
 *   100% de tonos morados y protegida contra fondos blancos de autocompletado:
 *     1. Correo Corporativo con `@epicapp.io` integrado como texto dentro del
 *        mismo campo (sin cajitas ni divisiones laterales): el cursor se ubica
 *        automáticamente delante de `@epicapp.io` para escribir p. ej.
 *        `felix.prada@epicapp.io` manteniendo el dominio fijo e imborrable, y
 *        con borde/acento estandarizado en Azul EPIC (`#0090FF`).
 *     2. Iniciar Sesión (`login`):
 *        - Atiende en el mismo formulario a empleados `@epicapp.io` y al
 *          SuperAdmin (`admin@epicapp.io`) sin pestañas adicionales visibles.
 *        - Enlace `¿Olvidaste tu contraseña?` centrado horizontalmente justo
 *          encima del botón principal con resplandor pulsante (`glow-pulse-cyan`).
 *        - Exhibe los avisos canónicos exactos de dominio:
 *            * "Usuario bloqueado, ponte en contacto con el administrador."
 *            * "Usuario no existe, por favor, regístrese en la plataforma."
 *     3. Registro (`register`):
 *        - Parámetros interactivos en vivo (8+ caracteres, mayúscula + minúscula,
 *          número y coincidencia) y campos de clave que pasan dinámicamente a
 *          verde esmeralda conforme se validan.
 *     4. Recuperar Contraseña (`recover`):
 *        - Despacha enlace seguro de restablecimiento a la cuenta `@epicapp.io`.
 * ============================================================================
 */

import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UserPlus,
} from 'lucide-vue-next'
import epicLogo from '@/assets/epic-logo.png'
import { useAuthStore } from '../../state/useAuthStore.js'
import {
  ALLOWED_CORPORATE_DOMAIN,
  AUTH_MESSAGES,
} from '../../domain/auth/corporateAuthPolicy.js'

const router = useRouter()
const route = useRoute()
const authStore = useAuthStore()

const {
  isAuthenticated,
  isAuthSubmitting,
  authErrorMessage,
  authSuccessMessage,
  lastAuthCode,
} = storeToRefs(authStore)

/**
 * Sufijo fijo institucional que permanece como texto al final del campo de correo.
 */
const FIXED_DOMAIN_SUFFIX = `@${ALLOWED_CORPORATE_DOMAIN}`

// ============================================================================
// ESTADO LOCAL DEL FORMULARIO MULTI-MODO ('login' | 'register' | 'recover')
// ============================================================================
const activeMode = ref('login')
const corporateEmailInputRef = ref(null)

/**
 * Parte local del usuario antes de `@epicapp.io` (ej. `felix.prada`).
 */
const usernameInput = ref('')
const passwordInput = ref('')
const confirmPasswordInput = ref('')

const showPassword = ref(false)
const showConfirmPassword = ref(false)
const localValidationError = ref('')

/**
 * Texto continuo mostrado dentro del único input de Correo Corporativo:
 * siempre conserva `@epicapp.io` al final (ej. `@epicapp.io` -> `felix.prada@epicapp.io`).
 */
const inlineEmailDisplayValue = computed(
  () => `${usernameInput.value}${FIXED_DOMAIN_SUFFIX}`
)

/**
 * Correo corporativo completo validado para enviar al store de autenticación.
 */
const composedCorporateEmail = computed(() => {
  const cleanUser = usernameInput.value.trim().toLowerCase()
  if (!cleanUser) return ''
  return `${cleanUser}${FIXED_DOMAIN_SUFFIX}`
})

/**
 * Verifica que exista un identificador local válido antes del `@epicapp.io`.
 */
const isUsernameSyntaxValid = computed(() => {
  const cleanUser = usernameInput.value.trim()
  if (!cleanUser) return false
  return /^[a-zA-Z0-9._+-]+$/.test(cleanUser)
})

// ============================================================================
// REGLAS INTERACTIVAS DE CONTRASEÑA EN TIEMPO REAL (MODO REGISTRO)
// ============================================================================
const passwordChecks = computed(() => {
  const pwd = passwordInput.value
  const confirmPwd = confirmPasswordInput.value

  const minLength = pwd.length >= 8
  const upperAndLower = /[A-Z]/.test(pwd) && /[a-z]/.test(pwd)
  const hasNumber = /\d/.test(pwd)
  const allPasswordRulesMet = minLength && upperAndLower && hasNumber
  const passwordsMatch =
    confirmPwd.length > 0 && pwd.length > 0 && pwd === confirmPwd

  return {
    minLength,
    upperAndLower,
    hasNumber,
    allPasswordRulesMet,
    passwordsMatch,
  }
})

const passwordRequirementItems = computed(() => [
  {
    id: 'min-length',
    label: 'Mínimo 8 caracteres',
    met: passwordChecks.value.minLength,
  },
  {
    id: 'upper-lower',
    label: 'Al menos 1 mayúscula y 1 minúscula',
    met: passwordChecks.value.upperAndLower,
  },
  {
    id: 'has-number',
    label: 'Al menos 1 número',
    met: passwordChecks.value.hasNumber,
  },
  {
    id: 'match',
    label: 'Las contraseñas coinciden',
    met: passwordChecks.value.passwordsMatch,
  },
])

const isRegisterPasswordFieldGreen = computed(
  () =>
    activeMode.value === 'register' &&
    passwordChecks.value.allPasswordRulesMet
)

const isRegisterConfirmFieldGreen = computed(
  () =>
    activeMode.value === 'register' &&
    passwordChecks.value.allPasswordRulesMet &&
    passwordChecks.value.passwordsMatch
)

const isRegisterConfirmMismatch = computed(
  () =>
    activeMode.value === 'register' &&
    confirmPasswordInput.value.length > 0 &&
    !passwordChecks.value.passwordsMatch
)

// ============================================================================
// DETECCIÓN DE AVISOS CANÓNICOS DE DOMINIO
// ============================================================================
const displayedError = computed(
  () => localValidationError.value || authErrorMessage.value || ''
)

const isBlockedUserWarning = computed(
  () =>
    lastAuthCode.value === 'USER_BLOCKED' ||
    displayedError.value === AUTH_MESSAGES.USER_BLOCKED
)

const isMissingUserWarning = computed(
  () =>
    lastAuthCode.value === 'USER_NOT_FOUND_OR_DELETED' ||
    displayedError.value === AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED
)

const isUnverifiedEmailWarning = computed(
  () =>
    lastAuthCode.value === 'UNVERIFIED_EMAIL' ||
    displayedError.value === AUTH_MESSAGES.UNVERIFIED_EMAIL
)

onMounted(() => {
  authStore.clearAuthMessages()
  if (isAuthenticated.value) {
    redirectAfterLogin()
  }
})

// ============================================================================
// CONTROL DE CURSOR Y SUFIJO @epicapp.io DENTRO DEL MISMO INPUT DE TEXTO
// ============================================================================

/**
 * Garantiza que el cursor de escritura o selección nunca invada ni sobrepase
 * el texto fijo `@epicapp.io` al hacer clic, enfocar o navegar con el teclado.
 */
function clampCaretBeforeDomain() {
  const el = corporateEmailInputRef.value
  if (!el || typeof el.setSelectionRange !== 'function') return

  const maxCaretIndex = usernameInput.value.length
  const currentStart = el.selectionStart ?? maxCaretIndex
  const currentEnd = el.selectionEnd ?? maxCaretIndex

  if (currentStart > maxCaretIndex || currentEnd > maxCaretIndex) {
    el.setSelectionRange(
      Math.min(currentStart, maxCaretIndex),
      Math.min(currentEnd, maxCaretIndex)
    )
  }
}

/**
 * Impide borrar hacia adelante (`Delete`) o desplazar el cursor más allá del `@`
 * preservando `@epicapp.io` intacto dentro del campo de texto.
 *
 * @param {KeyboardEvent} event - Evento de teclado en el input de correo
 */
function handleInlineEmailKeydown(event) {
  const el = corporateEmailInputRef.value
  if (!el) return

  const maxCaretIndex = usernameInput.value.length
  const start = el.selectionStart ?? 0
  const end = el.selectionEnd ?? 0

  if (event.key === 'Delete' && start === end && start >= maxCaretIndex) {
    event.preventDefault()
    return
  }

  if (event.key === 'ArrowRight' && start === end && start >= maxCaretIndex) {
    event.preventDefault()
    return
  }

  if (event.key === 'End') {
    event.preventDefault()
    if (event.shiftKey) {
      el.setSelectionRange(Math.min(start, maxCaretIndex), maxCaretIndex)
    } else {
      el.setSelectionRange(maxCaretIndex, maxCaretIndex)
    }
  }
}

/**
 * Procesa escritura, pegado o autocompletado en el campo unificado manteniendo
 * siempre `@epicapp.io` como texto fijo al final y restaurando la posición
 * exacta del cursor antes del `@`.
 *
 * @param {Event} event - Evento nativo `input`
 */
function handleInlineEmailInput(event) {
  const el = event.target
  const rawValue = String(el?.value ?? '')
  const rawCaret = el?.selectionStart ?? 0
  const suffixLower = FIXED_DOMAIN_SUFFIX.toLowerCase()

  let extractedUser = ''
  if (rawValue.toLowerCase().endsWith(suffixLower)) {
    extractedUser = rawValue.slice(0, rawValue.length - FIXED_DOMAIN_SUFFIX.length)
  } else if (rawValue.includes('@')) {
    extractedUser = rawValue.split('@')[0]
  } else {
    extractedUser = rawValue
  }

  // Si el usuario pegó un correo completo delante del sufijo fijo, limpiar cualquier @ extra
  if (extractedUser.includes('@')) {
    extractedUser = extractedUser.split('@')[0]
  }

  extractedUser = extractedUser.replace(/\s+/g, '')
  usernameInput.value = extractedUser

  // Sincronizar inmediatamente el DOM con `<usuario>@epicapp.io` y posicionar cursor antes del `@`
  const nextDisplay = `${extractedUser}${FIXED_DOMAIN_SUFFIX}`
  if (el && el.value !== nextDisplay) {
    el.value = nextDisplay
  }

  const nextCaret = Math.min(rawCaret, extractedUser.length)
  nextTick(() => {
    if (corporateEmailInputRef.value) {
      corporateEmailInputRef.value.setSelectionRange(nextCaret, nextCaret)
    }
  })

  clearInlineAlerts()
}

/**
 * Cambia entre las vistas del formulario conservando el identificador escrito.
 *
 * @param {'login' | 'register' | 'recover'} nextMode - Vista a activar
 */
function switchMode(nextMode) {
  activeMode.value = nextMode
  localValidationError.value = ''
  authStore.clearAuthMessages()
  passwordInput.value = ''
  confirmPasswordInput.value = ''
  showPassword.value = false
  showConfirmPassword.value = false
}

function clearInlineAlerts() {
  if (localValidationError.value) {
    localValidationError.value = ''
  }
  if (authErrorMessage.value) {
    authStore.clearAuthMessages()
  }
}

function redirectAfterLogin() {
  const targetRedirect =
    typeof route.query?.redirect === 'string' &&
    route.query.redirect.startsWith('/') &&
    route.query.redirect !== '/' &&
    !route.query.redirect.startsWith('/auth')
      ? route.query.redirect
      : '/dashboard'

  router.replace(targetRedirect)
}

/**
 * Procesa el envío del formulario corporativo según la vista activa.
 */
async function handleAuthSubmit() {
  localValidationError.value = ''

  if (!usernameInput.value.trim() || !isUsernameSyntaxValid.value) {
    localValidationError.value =
      'Escriba su nombre de usuario antes de @epicapp.io (ej. felix.prada).'
    nextTick(() => {
      corporateEmailInputRef.value?.focus()
      clampCaretBeforeDomain()
    })
    return
  }

  const fullCorporateEmail = composedCorporateEmail.value

  // --------------------------------------------------------------------------
  // 1. INICIAR SESIÓN (Empleados @epicapp.io + SuperAdmin silencioso)
  // --------------------------------------------------------------------------
  if (activeMode.value === 'login') {
    if (!passwordInput.value) {
      localValidationError.value = 'Por favor, ingrese su contraseña.'
      return
    }

    const result = await authStore.loginCorporateUser(
      fullCorporateEmail,
      passwordInput.value
    )
    if (result?.success) {
      redirectAfterLogin()
    }
    return
  }

  // --------------------------------------------------------------------------
  // 2. REGISTRO CORPORATIVO CON VALIDACIÓN DE PARÁMETROS DE CLAVE
  // --------------------------------------------------------------------------
  if (activeMode.value === 'register') {
    if (!passwordChecks.value.allPasswordRulesMet) {
      localValidationError.value =
        'La contraseña debe cumplir todos los parámetros de seguridad indicados.'
      return
    }

    if (!passwordChecks.value.passwordsMatch) {
      localValidationError.value =
        'Las contraseñas ingresadas no coinciden. Verifíquelas e intente de nuevo.'
      return
    }

    const result = await authStore.registerCorporateUser(
      fullCorporateEmail,
      passwordInput.value
    )
    if (result?.success) {
      passwordInput.value = ''
      confirmPasswordInput.value = ''
    }
    return
  }

  // --------------------------------------------------------------------------
  // 3. RECUPERAR CONTRASEÑA (@epicapp.io)
  // --------------------------------------------------------------------------
  if (activeMode.value === 'recover') {
    await authStore.requestCorporatePasswordReset(fullCorporateEmail)
  }
}

/**
 * Reenvía el enlace de verificación o confirma si el filtro corporativo ya lo validó.
 */
async function handleResendVerification() {
  if (!composedCorporateEmail.value || !passwordInput.value) {
    localValidationError.value =
      'Mantenga su correo y contraseña escritos para verificar o reenviar el enlace.'
    return
  }

  await authStore.resendCorporateVerificationEmail(
    composedCorporateEmail.value,
    passwordInput.value
  )
}

/**
 * Inicia sesión determinista con Google Workspace (`@epicapp.io`) vía OAuth Popup.
 */
async function handleGoogleOAuthLogin() {
  localValidationError.value = ''
  const result = await authStore.loginCorporateUserWithGoogle()
  if (result?.success) {
    redirectAfterLogin()
  }
}
</script>

<template>
  <!--
    Lienzo Único Raíz EPIC (#090c10):
    Estética oscura ejecutiva estandarizada en Azul Corporativo (#0090FF),
    cero tonos morados y protección total contra fondos blancos de autofill.
  -->
  <main
    class="relative flex min-h-screen w-full flex-col items-center justify-between overflow-hidden bg-[#090c10] px-4 py-6 text-slate-100 font-sans sm:px-6 lg:px-8"
  >
    <!-- Halos ambientales ejecutivos en Azul Corporativo (#0090FF) -->
    <div
      aria-hidden="true"
      class="pointer-events-none absolute -top-40 left-1/2 h-[28rem] w-[42rem] -translate-x-1/2 rounded-full bg-[#0090FF]/[0.09] blur-[130px]"
    />
    <div
      aria-hidden="true"
      class="pointer-events-none absolute -bottom-44 right-1/4 h-[22rem] w-[32rem] rounded-full bg-[#0090FF]/[0.06] blur-[120px]"
    />

    <!-- Espaciador superior para centrado vertical simétrico -->
    <div aria-hidden="true" class="h-2 shrink-0" />

    <!-- ======================================================================
         TARJETA CENTRAL DE AUTENTICACIÓN CORPORATIVA
         ====================================================================== -->
    <Transition appear name="card-reveal">
      <section
        aria-labelledby="corporate-auth-heading"
        class="relative z-10 my-auto w-full max-w-md py-4"
      >
        <div
          class="rounded-2xl border border-white/10 bg-[#0e1217]/95 p-6 sm:p-8 shadow-[0_24px_64px_rgba(0,0,0,0.75),0_0_32px_rgba(0,144,255,0.14)] backdrop-blur-xl"
        >
          <!-- Logotipo Oficial EPIC -->
          <div class="mb-5 flex flex-col items-center text-center">
            <img
              :src="epicLogo"
              alt="EPIC ewallet"
              class="mb-4 h-auto w-40 object-contain select-none transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] hover:scale-[1.03] drop-shadow-[0_12px_28px_rgba(0,0,0,0.7)]"
              draggable="false"
            />

            <h1
              id="corporate-auth-heading"
              class="text-xl sm:text-2xl font-bold tracking-tight text-white"
            >
              <template v-if="activeMode === 'login'">
                Acceso Corporativo
                <span class="text-[#BBF900] drop-shadow-[0_0_18px_rgba(187,249,0,0.55)] font-black">EPIC</span>
              </template>
              <template v-else-if="activeMode === 'register'">
                Registro Corporativo
                <span class="text-[#BBF900] drop-shadow-[0_0_16px_rgba(187,249,0,0.45)]">@{{ ALLOWED_CORPORATE_DOMAIN }}</span>
              </template>
              <template v-else>
                Recuperar Contraseña
              </template>
            </h1>

            <p class="mt-1.5 text-xs sm:text-[13px] leading-relaxed text-slate-400">
              <template v-if="activeMode === 'login'">
                Ingrese con sus credenciales institucionales para acceder a los portafolios y métricas de ingeniería.
              </template>
              <template v-else-if="activeMode === 'register'">
                Escriba su nombre corporativo delante de <span class="font-mono text-slate-200">@{{ ALLOWED_CORPORATE_DOMAIN }}</span> y defina su contraseña segura.
              </template>
              <template v-else>
                Indique su correo institucional para recibir el enlace seguro de restablecimiento.
              </template>
            </p>
          </div>

          <!-- Pestañas Públicas Estandarizadas en Azul Corporativo (#0090FF) -->
          <div
            v-if="activeMode !== 'recover'"
            role="tablist"
            aria-label="Modo de acceso corporativo"
            class="mb-6 grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-[#090c10] p-1"
          >
            <button
              type="button"
              role="tab"
              :aria-selected="activeMode === 'login'"
              class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-all duration-200"
              :class="
                activeMode === 'login'
                  ? 'bg-[#0090FF]/15 text-white border border-[#0090FF]/50 shadow-[0_0_16px_rgba(0,144,255,0.25)]'
                  : 'border border-transparent text-slate-400 hover:text-white hover:bg-white/[0.03]'
              "
              @click="switchMode('login')"
            >
              <UserCheck
                class="h-3.5 w-3.5"
                :class="activeMode === 'login' ? 'text-[#0090FF]' : 'text-slate-400'"
              />
              <span>Iniciar Sesión</span>
            </button>

            <button
              type="button"
              role="tab"
              :aria-selected="activeMode === 'register'"
              class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-all duration-200"
              :class="
                activeMode === 'register'
                  ? 'bg-[#0090FF]/15 text-white border border-[#0090FF]/50 shadow-[0_0_16px_rgba(0,144,255,0.25)]'
                  : 'border border-transparent text-slate-400 hover:text-white hover:bg-white/[0.03]'
              "
              @click="switchMode('register')"
            >
              <UserPlus
                class="h-3.5 w-3.5"
                :class="activeMode === 'register' ? 'text-[#0090FF]' : 'text-slate-400'"
              />
              <span>Registrarse</span>
            </button>
          </div>

          <!-- Enlace de retorno cuando está en Recuperar Contraseña -->
          <div v-else class="mb-5">
            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#0090FF] transition hover:text-white"
              @click="switchMode('login')"
            >
              <ArrowLeft class="h-3.5 w-3.5" />
              <span>Volver a Iniciar Sesión</span>
            </button>
          </div>

          <!-- ================================================================
               AVISOS OFICIALES DE DOMINIO Y ESTADO DE CUENTA (HOMOLOGADOS EN VERDE #BBF900)
               ================================================================ -->
          <div
            v-if="displayedError"
            role="alert"
            class="mb-5 flex flex-col items-center justify-center rounded-2xl border px-5 py-5 text-center text-xs leading-relaxed transition-all"
            :class="[
              isMissingUserWarning || isUnverifiedEmailWarning
                ? 'border-[#BBF900]/35 bg-[#BBF900]/[0.06] text-slate-100 shadow-[0_0_32px_-10px_rgba(187,249,0,0.24)]'
                : 'border-rose-500/45 bg-rose-500/[0.08] text-rose-100 shadow-[0_0_32px_-10px_rgba(244,63,94,0.28)]'
            ]"
          >
            <!-- Ícono Superior Centrado -->
            <div
              class="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border"
              :class="
                isMissingUserWarning || isUnverifiedEmailWarning
                  ? 'border-[#BBF900]/35 bg-[#BBF900]/12 text-[#BBF900] shadow-[0_0_16px_rgba(187,249,0,0.24)]'
                  : 'border-rose-500/45 bg-rose-500/15 text-rose-400 shadow-[0_0_18px_rgba(244,63,94,0.28)]'
              "
            >
              <Mail
                v-if="isUnverifiedEmailWarning"
                class="h-5 w-5 stroke-[2.2]"
              />
              <UserPlus
                v-else-if="isMissingUserWarning"
                class="h-5 w-5 stroke-[2.2]"
              />
              <ShieldAlert
                v-else-if="isBlockedUserWarning"
                class="h-5 w-5 stroke-[2.2]"
              />
              <AlertTriangle
                v-else
                class="h-5 w-5 stroke-[2.2]"
              />
            </div>

            <!-- Texto Exacto Centrado y Balanceado -->
            <p class="max-w-[340px] text-balance text-center text-xs sm:text-[13px] font-medium leading-relaxed text-white">
              {{ displayedError }}
            </p>

            <!-- Aviso Estético Centrado en Minúsculas y Verde Lima (#BBF900) -->
            <p
              v-if="isUnverifiedEmailWarning"
              class="mt-3 mx-auto inline-flex items-center justify-center rounded-full border border-[#BBF900]/30 bg-[#BBF900]/[0.10] px-3.5 py-1.5 text-balance text-center text-[11.5px] font-normal lowercase leading-snug text-[#e4fc82]"
            >
              <span>
                verifica también tu carpeta de
                <strong class="font-semibold text-[#BBF900]">correo no deseado (spam)</strong>
              </span>
            </p>

            <!-- Botón Centrado en Verde Lima: Ir a Registro cuando el usuario no existe -->
            <button
              v-if="isMissingUserWarning && activeMode === 'login'"
              type="button"
              class="mt-4 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#BBF900] px-5 py-2 text-xs font-bold text-slate-950 shadow-[0_0_18px_rgba(187,249,0,0.28)] transition hover:bg-[#b5f244] active:scale-[0.98]"
              @click="switchMode('register')"
            >
              <UserPlus class="h-3.5 w-3.5" />
              <span>Ir a Registro @{{ ALLOWED_CORPORATE_DOMAIN }}</span>
            </button>

            <!-- Botón Centrado en Verde Lima: Reenviar enlace de verificación -->
            <button
              v-if="isUnverifiedEmailWarning && activeMode === 'login'"
              type="button"
              :disabled="isAuthSubmitting"
              class="mt-4 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#BBF900] px-5 py-2 text-xs font-bold text-slate-950 shadow-[0_0_18px_rgba(187,249,0,0.28)] transition hover:bg-[#b5f244] active:scale-[0.98] disabled:opacity-50"
              @click="handleResendVerification"
            >
              <RefreshCw
                class="h-3.5 w-3.5"
                :class="{ 'animate-spin': isAuthSubmitting }"
              />
              <span>Reenviar enlace de verificación</span>
            </button>
          </div>

          <!-- Banner de Confirmación Centrado y Homologado en Verde Lima (#BBF900) -->
          <div
            v-if="authSuccessMessage && !displayedError"
            role="status"
            class="mb-5 flex flex-col items-center justify-center rounded-2xl border border-[#BBF900]/35 bg-[#BBF900]/[0.06] px-5 py-5 text-center text-xs leading-relaxed text-slate-100 shadow-[0_0_32px_-10px_rgba(187,249,0,0.24)]"
          >
            <div
              class="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-[#BBF900]/35 bg-[#BBF900]/12 text-[#BBF900] shadow-[0_0_16px_rgba(187,249,0,0.24)]"
            >
              <CheckCircle2 class="h-5 w-5 stroke-[2.2]" />
            </div>

            <p class="max-w-[340px] text-balance text-center text-xs sm:text-[13px] font-medium leading-relaxed text-white">
              {{ authSuccessMessage }}
            </p>

            <p
              v-if="
                lastAuthCode === 'REGISTERED_VERIFICATION_SENT' ||
                lastAuthCode === 'VERIFICATION_RESENT' ||
                lastAuthCode === 'PASSWORD_RESET_SENT'
              "
              class="mt-3 mx-auto inline-flex items-center justify-center rounded-full border border-[#BBF900]/30 bg-[#BBF900]/[0.10] px-3.5 py-1.5 text-balance text-center text-[11.5px] font-normal lowercase leading-snug text-[#e4fc82]"
            >
              <span>
                verifica también tu carpeta de
                <strong class="font-semibold text-[#BBF900]">correo no deseado (spam)</strong>
              </span>
            </p>

            <button
              v-if="activeMode !== 'login'"
              type="button"
              class="mt-4 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#BBF900] px-5 py-2 text-xs font-bold text-slate-950 shadow-[0_0_18px_rgba(187,249,0,0.28)] transition hover:bg-[#b5f244] active:scale-[0.98]"
              @click="switchMode('login')"
            >
              <span>Ir a Iniciar Sesión</span>
              <ArrowRight class="h-3.5 w-3.5" />
            </button>
          </div>

          <!-- ================================================================
               FORMULARIO CORPORATIVO ESTANDARIZADO EN AZUL (#0090FF)
               ================================================================ -->
          <form class="space-y-4" @submit.prevent="handleAuthSubmit">
            <!-- 1. Correo Corporativo: UN SOLO CAMPO con `@epicapp.io` como texto adentro y borde Azul EPIC -->
            <div>
              <label
                for="corporate-inline-email-input"
                class="mb-1.5 block text-xs font-semibold text-slate-300"
              >
                Correo Corporativo
              </label>

              <div
                class="group relative rounded-xl border bg-[#090c10] transition-all duration-200 focus-within:border-[#0090FF] focus-within:ring-1 focus-within:ring-[#0090FF]/55 focus-within:shadow-[0_0_16px_rgba(0,144,255,0.22)]"
                :class="
                  isUsernameSyntaxValid
                    ? 'border-[#0090FF]/55'
                    : 'border-white/10'
                "
              >
                <div
                  class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 transition-colors"
                  :class="
                    isUsernameSyntaxValid
                      ? 'text-[#0090FF]'
                      : 'text-slate-500 group-focus-within:text-[#0090FF]'
                  "
                >
                  <Mail class="h-4 w-4" />
                </div>

                <input
                  id="corporate-inline-email-input"
                  ref="corporateEmailInputRef"
                  :value="inlineEmailDisplayValue"
                  type="email"
                  required
                  autocomplete="username"
                  autocapitalize="none"
                  spellcheck="false"
                  class="epic-dark-input w-full rounded-xl bg-transparent py-2.5 pl-10 pr-4 text-sm text-white placeholder-slate-500 focus:outline-none"
                  @focus="clampCaretBeforeDomain"
                  @click="clampCaretBeforeDomain"
                  @mouseup="clampCaretBeforeDomain"
                  @keydown="handleInlineEmailKeydown"
                  @input="handleInlineEmailInput"
                />
              </div>
            </div>

            <!-- 2. Campo Contraseña (visible en Iniciar Sesión y Registro) -->
            <div v-if="activeMode !== 'recover'">
              <div class="mb-1.5 flex items-center justify-between">
                <label
                  for="corporate-password-input"
                  class="block text-xs font-semibold text-slate-300"
                >
                  Contraseña
                </label>

                <span
                  v-if="isRegisterPasswordFieldGreen"
                  class="inline-flex items-center gap-1 text-[11px] font-semibold text-[#BBF900]"
                >
                  <Check class="h-3 w-3 stroke-[2.5]" />
                  Segura
                </span>
              </div>

              <div
                class="group relative rounded-xl border transition-all duration-200"
                :class="
                  isRegisterPasswordFieldGreen
                    ? 'border-[#BBF900]/70 bg-[#111708] shadow-[0_0_16px_rgba(187,249,0,0.2)]'
                    : 'border-white/10 bg-[#090c10] focus-within:border-[#0090FF] focus-within:ring-1 focus-within:ring-[#0090FF]/55 focus-within:shadow-[0_0_16px_rgba(0,144,255,0.22)]'
                "
              >
                <div
                  class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 transition-colors"
                  :class="
                    isRegisterPasswordFieldGreen
                      ? 'text-[#BBF900]'
                      : 'text-slate-500 group-focus-within:text-[#0090FF]'
                  "
                >
                  <Lock class="h-4 w-4" />
                </div>

                <input
                  id="corporate-password-input"
                  v-model="passwordInput"
                  :type="showPassword ? 'text' : 'password'"
                  required
                  :autocomplete="
                    activeMode === 'login' ? 'current-password' : 'new-password'
                  "
                  :placeholder="
                    activeMode === 'login'
                      ? 'Ingrese su contraseña'
                      : 'Cree su contraseña segura'
                  "
                  class="w-full rounded-xl bg-transparent py-2.5 pl-10 pr-10 text-sm text-white placeholder-slate-500 focus:outline-none"
                  :class="
                    isRegisterPasswordFieldGreen
                      ? 'epic-green-input'
                      : 'epic-dark-input'
                  "
                  @input="clearInlineAlerts"
                />

                <button
                  type="button"
                  :aria-label="
                    showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'
                  "
                  class="absolute inset-y-0 right-0 flex cursor-pointer items-center pr-3 text-slate-400 transition hover:text-white"
                  @click="showPassword = !showPassword"
                >
                  <EyeOff v-if="showPassword" class="h-4 w-4" />
                  <Eye v-else class="h-4 w-4" />
                </button>
              </div>
            </div>

            <!-- 3. Campo Confirmar Contraseña + Parámetros en Vivo (exclusivo en Registro) -->
            <template v-if="activeMode === 'register'">
              <div>
                <div class="mb-1.5 flex items-center justify-between">
                  <label
                    for="corporate-confirm-password-input"
                    class="block text-xs font-semibold text-slate-300"
                  >
                    Confirmar Contraseña
                  </label>

                  <span
                    v-if="isRegisterConfirmFieldGreen"
                    class="inline-flex items-center gap-1 text-[11px] font-semibold text-[#BBF900]"
                  >
                    <Check class="h-3 w-3 stroke-[2.5]" />
                    Verificada
                  </span>
                </div>

                <div
                  class="group relative rounded-xl border transition-all duration-200"
                  :class="
                    isRegisterConfirmFieldGreen
                      ? 'border-[#BBF900]/70 bg-[#111708] shadow-[0_0_16px_rgba(187,249,0,0.2)]'
                      : isRegisterConfirmMismatch
                        ? 'border-amber-400/55 bg-[#090c10]'
                        : 'border-white/10 bg-[#090c10] focus-within:border-[#0090FF] focus-within:ring-1 focus-within:ring-[#0090FF]/55 focus-within:shadow-[0_0_16px_rgba(0,144,255,0.22)]'
                  "
                >
                  <div
                    class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 transition-colors"
                    :class="
                      isRegisterConfirmFieldGreen
                        ? 'text-[#BBF900]'
                        : isRegisterConfirmMismatch
                          ? 'text-amber-300'
                          : 'text-slate-500 group-focus-within:text-[#0090FF]'
                    "
                  >
                    <KeyRound class="h-4 w-4" />
                  </div>

                  <input
                    id="corporate-confirm-password-input"
                    v-model="confirmPasswordInput"
                    :type="showConfirmPassword ? 'text' : 'password'"
                    required
                    autocomplete="new-password"
                    placeholder="Repita su contraseña"
                    class="w-full rounded-xl bg-transparent py-2.5 pl-10 pr-10 text-sm text-white placeholder-slate-500 focus:outline-none"
                    :class="
                      isRegisterConfirmFieldGreen
                        ? 'epic-green-input'
                        : 'epic-dark-input'
                    "
                    @input="clearInlineAlerts"
                  />

                  <button
                    type="button"
                    :aria-label="
                      showConfirmPassword
                        ? 'Ocultar confirmación'
                        : 'Mostrar confirmación'
                    "
                    class="absolute inset-y-0 right-0 flex cursor-pointer items-center pr-3 text-slate-400 transition hover:text-white"
                    @click="showConfirmPassword = !showConfirmPassword"
                  >
                    <EyeOff v-if="showConfirmPassword" class="h-4 w-4" />
                    <Eye v-else class="h-4 w-4" />
                  </button>
                </div>
              </div>

              <!-- Panel de Parámetros de Contraseña en Vivo -->
              <div
                class="rounded-xl border border-white/[0.08] bg-[#090c10]/85 p-3.5 space-y-2"
                aria-live="polite"
              >
                <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Parámetros de contraseña
                </p>

                <ul class="grid grid-cols-1 gap-1.5">
                  <li
                    v-for="rule in passwordRequirementItems"
                    :key="rule.id"
                    class="flex items-center gap-2 text-xs transition-colors duration-200"
                    :class="
                      rule.met
                        ? 'text-[#BBF900] font-medium'
                        : 'text-slate-500'
                    "
                  >
                    <CheckCircle2
                      v-if="rule.met"
                      class="h-3.5 w-3.5 shrink-0 text-[#BBF900] drop-shadow-[0_0_6px_rgba(187,249,0,0.5)]"
                    />
                    <Circle
                      v-else
                      class="h-3.5 w-3.5 shrink-0 text-slate-600"
                    />
                    <span>{{ rule.label }}</span>
                  </li>
                </ul>
              </div>
            </template>

            <!-- Enlace "¿Olvidaste tu contraseña?" CENTRADO horizontalmente encima del botón -->
            <div
              v-if="activeMode === 'login'"
              class="flex items-center justify-center pt-1"
            >
              <button
                type="button"
                class="cursor-pointer text-center text-xs font-medium text-[#00E5FF] transition hover:text-white hover:underline underline-offset-4"
                @click="switchMode('recover')"
              >
                ¿Olvidaste tu contraseña?
              </button>
            </div>

            <!-- Botón Principal Verde Lima Original EPIC (#BBF900) con Glow Pulsante Cyan (#00E5FF) -->
            <div class="pt-1.5">
              <button
                type="submit"
                :disabled="isAuthSubmitting"
                class="glow-btn-epic group inline-flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-[#BBF900] px-6 py-3.5 text-sm font-bold text-slate-950 transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:scale-[1.015] hover:bg-[#b5f244] focus:ring-2 focus:ring-[#00E5FF] focus:ring-offset-2 focus:ring-offset-[#0e1217] focus:outline-none active:translate-y-0 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Loader2 v-if="isAuthSubmitting" class="h-4 w-4 animate-spin" />
                <template v-else>
                  <span v-if="activeMode === 'login'">Iniciar Sesión</span>
                  <span v-else-if="activeMode === 'register'">
                    Registrar Cuenta @{{ ALLOWED_CORPORATE_DOMAIN }}
                  </span>
                  <span v-else>Enviar Enlace de Recuperación</span>
                  <ArrowRight
                    class="h-4 w-4 transition-transform duration-300 ease-in-out group-hover:translate-x-1"
                  />
                </template>
              </button>
            </div>

            <!-- Acceso Corporativo Unificado con Google OAuth (@epicapp.io) -->
            <div v-if="activeMode !== 'recover'" class="pt-2 space-y-3">
              <div class="relative flex items-center py-0.5">
                <div class="flex-grow border-t border-white/10" />
                <span class="mx-3 shrink-0 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  o acceso institucional OAuth
                </span>
                <div class="flex-grow border-t border-white/10" />
              </div>

              <button
                type="button"
                :disabled="isAuthSubmitting"
                class="inline-flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-full border border-white/15 bg-[#090c10] px-5 py-3 text-xs sm:text-sm font-medium text-slate-200 transition-all duration-200 hover:border-[#0090FF]/60 hover:bg-[#0090FF]/10 hover:text-white focus:ring-2 focus:ring-[#0090FF]/50 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                @click="handleGoogleOAuthLogin"
              >
                <svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.2.8 3.9 1.5l2.7-2.6C16.9 3.3 14.7 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12S6.7 21.6 12 21.6c6.9 0 9.1-4.8 9.1-7.3 0-.5-.1-.9-.1-1.3H12z"
                  />
                  <path
                    fill="#34A853"
                    d="M3.5 7.3l3.2 2.4C7.6 7.4 9.6 6 12 6c1.9 0 3.2.8 3.9 1.5l2.7-2.6C16.9 3.3 14.7 2.4 12 2.4 8.3 2.4 5.1 4.5 3.5 7.3z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M12 21.6c2.6 0 4.8-.9 6.4-2.4l-3-2.5c-.8.6-1.9 1-3.4 1-3.9 0-5.2-2.6-5.5-3.8l-3.2 2.5c1.6 3.1 4.9 5.2 8.7 5.2z"
                  />
                  <path
                    fill="#4285F4"
                    d="M21.1 14.3c0-.5-.1-.9-.1-1.3H12v3.9h5.5c-.3 1.3-1.1 2.4-2.1 3.1l3 2.5c1.8-1.7 2.7-4.2 2.7-8.2z"
                  />
                </svg>
                <span>Continuar con Google (@{{ ALLOWED_CORPORATE_DOMAIN }})</span>
              </button>
            </div>
          </form>
        </div>
      </section>
    </Transition>

    <!-- Pie institucional homologado -->
    <footer class="relative z-10 mt-auto p-2 text-center text-xs text-slate-400">
      Epic Technology Developers, C.A v 2.0.0
    </footer>
  </main>
</template>

<style scoped>
/* ============================================================================
 * Entrada Óptica Suave de la Tarjeta Ejecutiva
 * ============================================================================ */
.card-reveal-enter-active {
  transition:
    opacity 0.75s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.75s cubic-bezier(0.16, 1, 0.3, 1),
    filter 0.75s cubic-bezier(0.16, 1, 0.3, 1);
}

.card-reveal-enter-from {
  opacity: 0;
  transform: translateY(18px) scale(0.97);
  filter: blur(8px);
}

.card-reveal-enter-to {
  opacity: 1;
  transform: translateY(0) scale(1);
  filter: blur(0);
}

/* ============================================================================
 * Resplandor Neón Pulsante Cian (#00E5FF) sobre Botón Verde Lima (#BBF900)
 * ============================================================================ */
.glow-btn-epic {
  animation: glow-pulse-cyan 3s infinite ease-in-out;
}

@keyframes glow-pulse-cyan {
  0%,
  100% {
    box-shadow:
      0 0 10px rgba(0, 229, 255, 0.4),
      0 0 18px rgba(187, 249, 0, 0.25);
  }
  50% {
    box-shadow:
      0 0 28px rgba(0, 229, 255, 0.95),
      0 0 44px rgba(0, 229, 255, 0.6);
  }
}

/* ============================================================================
 * Blindaje Específico contra Fondo Blanco de Autofill en Campos Oscuros / Verdes
 * ============================================================================ */
.epic-dark-input:-webkit-autofill,
.epic-dark-input:-webkit-autofill:hover,
.epic-dark-input:-webkit-autofill:focus,
.epic-dark-input:-webkit-autofill:active {
  -webkit-box-shadow: 0 0 0 1000px #090c10 inset !important;
  box-shadow: 0 0 0 1000px #090c10 inset !important;
  -webkit-text-fill-color: #ffffff !important;
  caret-color: #ffffff !important;
}

.epic-green-input:-webkit-autofill,
.epic-green-input:-webkit-autofill:hover,
.epic-green-input:-webkit-autofill:focus,
.epic-green-input:-webkit-autofill:active {
  -webkit-box-shadow: 0 0 0 1000px #111708 inset !important;
  box-shadow: 0 0 0 1000px #111708 inset !important;
  -webkit-text-fill-color: #ffffff !important;
  caret-color: #ffffff !important;
}
</style>
