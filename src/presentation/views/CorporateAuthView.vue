<script setup>
/**
 * ============================================================================
 * Vista Raíz: CorporateAuthView.vue
 * Capa: Presentation / Views (Puerta Única de Autenticación Corporativa)
 * Descripción:
 *   Pantalla principal raíz (`'/'`) del sistema EPIC respetando estrictamente la
 *   paleta oscura `#0B0F17` (lienzo / inputs) y `#111827` (superficie ejecutiva)
 *   con acentos lima `#BEF264` y cian `#22D3EE` (cero tonos morados):
 *
 *   Reglas de Negocio y UX:
 *     1. Correo Corporativo Unificado (`@epicapp.io`):
 *        - Sufijo `@epicapp.io` integrado como texto fijo al final del campo; el
 *          cursor se posiciona automáticamente delante del `@` para escribir en
 *          minúsculas (ej. `felix.prada@epicapp.io`).
 *     2. Iniciar Sesión (`login` — Acceso Unificado):
 *        - Atiende en este mismo formulario tradicional tanto a colaboradores
 *          `@epicapp.io` como al SuperAdmin oculto (`admin@epicapp.io`) sin
 *          ninguna pestaña, botón ni indicador visible adicional.
 *        - Renderiza de forma literal y exacta los mensajes canónicos de dominio
 *          definidos en `AUTH_MESSAGES`:
 *            * `AUTH_MESSAGES.USER_BLOCKED`
 *            * `AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED`
 *            * `AUTH_MESSAGES.UNVERIFIED_EMAIL`
 *     3. Registro Corporativo (`register`):
 *        - Validación interactiva en tiempo real de parámetros de contraseña
 *          (mínimo 8 caracteres, mayúscula + minúscula, número y coincidencia).
 *     4. Recuperación de Clave (`recover`):
 *        - Envío seguro de enlace de restablecimiento hacia el correo `@epicapp.io`.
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
 * Sufijo institucional fijo que permanece como texto al final del campo de correo.
 */
const FIXED_DOMAIN_SUFFIX = `@${ALLOWED_CORPORATE_DOMAIN}`

// ============================================================================
// ESTADO LOCAL DEL FORMULARIO MULTI-MODO ('login' | 'register' | 'recover')
// ============================================================================
const activeMode = ref('login')
const corporateEmailInputRef = ref(null)

/**
 * Parte local del usuario antes de `@epicapp.io` (ej. `felix.prada` o `admin`).
 */
const usernameInput = ref('')
const passwordInput = ref('')
const confirmPasswordInput = ref('')

const showPassword = ref(false)
const showConfirmPassword = ref(false)
const localValidationError = ref('')

/**
 * Texto continuo mostrado dentro del único input de Correo Corporativo:
 * conserva lo que escribe el usuario junto con `@epicapp.io` fijo al final.
 */
const inlineEmailDisplayValue = computed(
  () => `${usernameInput.value}${FIXED_DOMAIN_SUFFIX}`
)

/**
 * Detecta en tiempo real si el usuario escribió letras mayúsculas en el correo.
 */
const hasEmailUppercaseError = computed(() =>
  /[A-ZÁÉÍÓÚÜÑ]/.test(usernameInput.value)
)

/**
 * Correo corporativo completo compuesto para validación y envío al store.
 */
const composedCorporateEmail = computed(() => {
  const cleanUser = usernameInput.value.trim()
  if (!cleanUser) return ''
  return `${cleanUser}${FIXED_DOMAIN_SUFFIX}`
})

/**
 * Verifica que exista un identificador local válido exclusivamente en minúsculas antes del `@epicapp.io`.
 */
const isUsernameSyntaxValid = computed(() => {
  const cleanUser = usernameInput.value.trim()
  if (!cleanUser || hasEmailUppercaseError.value) return false
  return /^[a-z0-9._+-]+$/.test(cleanUser)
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

const isRegisterPasswordFieldValid = computed(
  () =>
    activeMode.value === 'register' &&
    passwordChecks.value.allPasswordRulesMet
)

const isRegisterConfirmFieldValid = computed(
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
// RESOLUCIÓN EXACTA DE LOS MENSAJES CANÓNICOS DE DOMINIO (`AUTH_MESSAGES`)
// ============================================================================
const rawDisplayedError = computed(
  () => localValidationError.value || authErrorMessage.value || ''
)

const isBlockedUserWarning = computed(
  () =>
    !localValidationError.value &&
    (lastAuthCode.value === 'USER_BLOCKED' ||
      rawDisplayedError.value === AUTH_MESSAGES.USER_BLOCKED)
)

const isMissingUserWarning = computed(
  () =>
    !localValidationError.value &&
    (lastAuthCode.value === 'USER_NOT_FOUND_OR_DELETED' ||
      rawDisplayedError.value === AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED)
)

const isUnverifiedEmailWarning = computed(
  () =>
    !localValidationError.value &&
    (lastAuthCode.value === 'UNVERIFIED_EMAIL' ||
      rawDisplayedError.value === AUTH_MESSAGES.UNVERIFIED_EMAIL)
)

/**
 * Garantiza que los estados canónicos de dominio exhiban literalmente el texto
 * oficial de `AUTH_MESSAGES` sin alteraciones.
 */
const displayedError = computed(() => {
  if (localValidationError.value) return localValidationError.value
  if (isBlockedUserWarning.value) return AUTH_MESSAGES.USER_BLOCKED
  if (isMissingUserWarning.value) return AUTH_MESSAGES.USER_NOT_FOUND_OR_DELETED
  if (isUnverifiedEmailWarning.value) return AUTH_MESSAGES.UNVERIFIED_EMAIL
  return rawDisplayedError.value
})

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
 * siempre `@epicapp.io` como texto fijo al final y restaurando el cursor antes del `@`.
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

  const nextDisplay = `${extractedUser}${FIXED_DOMAIN_SUFFIX}`
  const didRewriteDomValue = Boolean(el && el.value !== nextDisplay)
  const nextCaret = Math.min(rawCaret, extractedUser.length)

  if (didRewriteDomValue) {
    el.value = nextDisplay
    if (typeof el.setSelectionRange === 'function') {
      el.setSelectionRange(nextCaret, nextCaret)
    }
  }

  if (didRewriteDomValue || rawCaret > extractedUser.length) {
    nextTick(() => {
      if (
        corporateEmailInputRef.value &&
        typeof corporateEmailInputRef.value.setSelectionRange === 'function'
      ) {
        corporateEmailInputRef.value.setSelectionRange(nextCaret, nextCaret)
      }
    })
  }

  clearInlineAlerts()
}

/**
 * Cambia entre las vistas públicas del formulario conservando el identificador escrito.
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
 * Procesa el envío del formulario corporativo según la vista activa:
 * Login tradicional (+ SuperAdmin silencioso), Registro @epicapp.io o Recuperación.
 */
async function handleAuthSubmit() {
  localValidationError.value = ''

  if (hasEmailUppercaseError.value) {
    localValidationError.value =
      'No se admiten letras mayúsculas en el correo corporativo. Escríbalo únicamente en minúsculas.'
    nextTick(() => {
      corporateEmailInputRef.value?.focus()
      clampCaretBeforeDomain()
    })
    return
  }

  if (!usernameInput.value.trim() || !isUsernameSyntaxValid.value) {
    localValidationError.value =
      'Escriba su nombre de usuario en minúsculas antes de @epicapp.io (ej. felix.prada).'
    nextTick(() => {
      corporateEmailInputRef.value?.focus()
      clampCaretBeforeDomain()
    })
    return
  }

  const fullCorporateEmail = composedCorporateEmail.value

  // --------------------------------------------------------------------------
  // 1. INICIAR SESIÓN (Colaboradores @epicapp.io + SuperAdmin oculto admin@epicapp.io)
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
  // 2. REGISTRO CORPORATIVO (@epicapp.io) CON PARÁMETROS DE SEGURIDAD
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
 * Reenvía el enlace oficial de verificación de correo para cuentas recién creadas.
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
</script>

<template>
  <!--
    Lienzo Raíz EPIC (#0B0F17) + Superficie Ejecutiva (#111827):
    Acentos exclusivos en Lima (#BEF264) y Cian (#22D3EE), 0% tonos morados
    y blindaje completo contra fondos blancos de autocompletado del navegador.
  -->
  <main
    class="relative flex min-h-screen w-full flex-col items-center justify-between overflow-hidden bg-[#0B0F17] px-4 py-6 text-slate-100 font-sans sm:px-6 lg:px-8"
  >
    <!-- Halos ambientales sutiles en Cian (#22D3EE) y Lima (#BEF264) — Cero Morado -->
    <div
      aria-hidden="true"
      class="pointer-events-none absolute -top-40 left-1/2 h-[28rem] w-[42rem] -translate-x-1/2 rounded-full bg-[#22D3EE]/[0.08] blur-[130px]"
    />
    <div
      aria-hidden="true"
      class="pointer-events-none absolute -bottom-44 right-1/4 h-[22rem] w-[32rem] rounded-full bg-[#BEF264]/[0.05] blur-[120px]"
    />

    <!-- Espaciador superior para centrado vertical simétrico -->
    <div aria-hidden="true" class="h-2 shrink-0" />

    <!-- ======================================================================
         TARJETA CENTRAL DE AUTENTICACIÓN CORPORATIVA (#111827)
         ====================================================================== -->
    <Transition appear name="card-reveal">
      <section
        aria-labelledby="corporate-auth-heading"
        class="relative z-10 my-auto w-full max-w-md py-4"
      >
        <div
          class="rounded-2xl border border-white/10 bg-[#111827]/95 p-6 sm:p-8 shadow-[0_24px_64px_rgba(0,0,0,0.78),0_0_32px_rgba(34,211,238,0.12)] backdrop-blur-xl"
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
                <span class="text-[#BEF264] drop-shadow-[0_0_18px_rgba(190,242,100,0.45)] font-black">EPIC</span>
              </template>
              <template v-else-if="activeMode === 'register'">
                Registro Corporativo
                <span class="text-[#BEF264] drop-shadow-[0_0_16px_rgba(190,242,100,0.4)]">@{{ ALLOWED_CORPORATE_DOMAIN }}</span>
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
                Escriba su nombre corporativo delante de
                <span class="font-mono text-[#22D3EE]">@{{ ALLOWED_CORPORATE_DOMAIN }}</span>
                y defina su contraseña segura.
              </template>
              <template v-else>
                Indique su correo institucional para recibir el enlace seguro de restablecimiento.
              </template>
            </p>
          </div>

          <!-- Pestañas Públicas Únicas: Iniciar Sesión y Registrarse (Sin pestañas extras para SuperAdmin) -->
          <div
            v-if="activeMode !== 'recover'"
            role="tablist"
            aria-label="Modo de acceso corporativo"
            class="mb-6 grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-[#0B0F17] p-1"
          >
            <button
              type="button"
              role="tab"
              :aria-selected="activeMode === 'login'"
              class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-all duration-200"
              :class="
                activeMode === 'login'
                  ? 'bg-[#22D3EE]/15 text-white border border-[#22D3EE]/50 shadow-[0_0_16px_rgba(34,211,238,0.22)]'
                  : 'border border-transparent text-slate-400 hover:text-white hover:bg-white/[0.04]'
              "
              @click="switchMode('login')"
            >
              <UserCheck
                class="h-3.5 w-3.5"
                :class="activeMode === 'login' ? 'text-[#22D3EE]' : 'text-slate-400'"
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
                  ? 'bg-[#22D3EE]/15 text-white border border-[#22D3EE]/50 shadow-[0_0_16px_rgba(34,211,238,0.22)]'
                  : 'border border-transparent text-slate-400 hover:text-white hover:bg-white/[0.04]'
              "
              @click="switchMode('register')"
            >
              <UserPlus
                class="h-3.5 w-3.5"
                :class="activeMode === 'register' ? 'text-[#22D3EE]' : 'text-slate-400'"
              />
              <span>Registrarse</span>
            </button>
          </div>

          <!-- Enlace de retorno cuando está en Recuperar Contraseña -->
          <div v-else class="mb-5">
            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#22D3EE] transition hover:text-white"
              @click="switchMode('login')"
            >
              <ArrowLeft class="h-3.5 w-3.5" />
              <span>Volver a Iniciar Sesión</span>
            </button>
          </div>

          <!-- ================================================================
               AVISOS CANÓNICOS EXACTOS DE `AUTH_MESSAGES`
               ================================================================ -->
          <div
            v-if="displayedError"
            role="alert"
            class="mb-5 flex flex-col items-center justify-center rounded-2xl border px-5 py-5 text-center text-xs leading-relaxed transition-all"
            :class="[
              isMissingUserWarning || isUnverifiedEmailWarning
                ? 'border-[#BEF264]/35 bg-[#BEF264]/[0.07] text-slate-100 shadow-[0_0_32px_-10px_rgba(190,242,100,0.24)]'
                : 'border-rose-500/45 bg-rose-500/[0.08] text-rose-100 shadow-[0_0_32px_-10px_rgba(244,63,94,0.28)]'
            ]"
          >
            <!-- Ícono Superior Centrado -->
            <div
              class="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border"
              :class="
                isMissingUserWarning || isUnverifiedEmailWarning
                  ? 'border-[#BEF264]/35 bg-[#BEF264]/12 text-[#BEF264] shadow-[0_0_16px_rgba(190,242,100,0.24)]'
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

            <!-- Texto Exacto de `AUTH_MESSAGES` o Validación -->
            <p class="max-w-[340px] text-balance text-center text-xs sm:text-[13px] font-medium leading-relaxed text-white">
              {{ displayedError }}
            </p>

            <!-- Recordatorio de Bandeja de Spam cuando el correo no está verificado -->
            <p
              v-if="isUnverifiedEmailWarning"
              class="mt-3 mx-auto inline-flex items-center justify-center rounded-full border border-[#BEF264]/30 bg-[#BEF264]/[0.10] px-3.5 py-1.5 text-balance text-center text-[11.5px] font-normal lowercase leading-snug text-[#ecfccb]"
            >
              <span>
                verifica también tu carpeta de
                <strong class="font-semibold text-[#BEF264]">correo no deseado (spam)</strong>
              </span>
            </p>

            <!-- Acción Directa: Ir a Registro cuando el usuario no existe -->
            <button
              v-if="isMissingUserWarning && activeMode === 'login'"
              type="button"
              class="mt-4 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#BEF264] px-5 py-2 text-xs font-bold text-[#0B0F17] shadow-[0_0_18px_rgba(190,242,100,0.28)] transition hover:bg-[#d2f982] active:scale-[0.98]"
              @click="switchMode('register')"
            >
              <UserPlus class="h-3.5 w-3.5" />
              <span>Ir a Registro @{{ ALLOWED_CORPORATE_DOMAIN }}</span>
            </button>

            <!-- Acción Directa: Reenviar enlace de verificación -->
            <button
              v-if="isUnverifiedEmailWarning && activeMode === 'login'"
              type="button"
              :disabled="isAuthSubmitting"
              class="mt-4 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#BEF264] px-5 py-2 text-xs font-bold text-[#0B0F17] shadow-[0_0_18px_rgba(190,242,100,0.28)] transition hover:bg-[#d2f982] active:scale-[0.98] disabled:opacity-50"
              @click="handleResendVerification"
            >
              <RefreshCw
                class="h-3.5 w-3.5"
                :class="{ 'animate-spin': isAuthSubmitting }"
              />
              <span>Reenviar enlace de verificación</span>
            </button>
          </div>

          <!-- Banner de Confirmación en Lima (#BEF264) -->
          <div
            v-if="authSuccessMessage && !displayedError"
            role="status"
            class="mb-5 flex flex-col items-center justify-center rounded-2xl border border-[#BEF264]/35 bg-[#BEF264]/[0.07] px-5 py-5 text-center text-xs leading-relaxed text-slate-100 shadow-[0_0_32px_-10px_rgba(190,242,100,0.24)]"
          >
            <div
              class="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-[#BEF264]/35 bg-[#BEF264]/12 text-[#BEF264] shadow-[0_0_16px_rgba(190,242,100,0.24)]"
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
              class="mt-3 mx-auto inline-flex items-center justify-center rounded-full border border-[#BEF264]/30 bg-[#BEF264]/[0.10] px-3.5 py-1.5 text-balance text-center text-[11.5px] font-normal lowercase leading-snug text-[#ecfccb]"
            >
              <span>
                verifica también tu carpeta de
                <strong class="font-semibold text-[#BEF264]">correo no deseado (spam)</strong>
              </span>
            </p>

            <button
              v-if="activeMode !== 'login'"
              type="button"
              class="mt-4 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#BEF264] px-5 py-2 text-xs font-bold text-[#0B0F17] shadow-[0_0_18px_rgba(190,242,100,0.28)] transition hover:bg-[#d2f982] active:scale-[0.98]"
              @click="switchMode('login')"
            >
              <span>Ir a Iniciar Sesión</span>
              <ArrowRight class="h-3.5 w-3.5" />
            </button>
          </div>

          <!-- ================================================================
               FORMULARIO CORPORATIVO UNIFICADO (#0B0F17 + #22D3EE + #BEF264)
               ================================================================ -->
          <form class="space-y-4" @submit.prevent="handleAuthSubmit">
            <!-- 1. Correo Corporativo: UN SOLO CAMPO con `@epicapp.io` fijo -->
            <div>
              <label
                for="corporate-inline-email-input"
                class="mb-1.5 block text-xs font-semibold text-slate-300"
              >
                Correo Corporativo
              </label>

              <div
                class="group relative rounded-xl border bg-[#0B0F17] transition-all duration-200"
                :class="
                  hasEmailUppercaseError
                    ? 'border-red-500/80 focus-within:border-red-500 focus-within:ring-1 focus-within:ring-red-500/50 focus-within:shadow-[0_0_16px_rgba(239,68,68,0.22)]'
                    : isUsernameSyntaxValid
                      ? 'border-[#22D3EE]/55 focus-within:border-[#22D3EE] focus-within:ring-1 focus-within:ring-[#22D3EE]/55 focus-within:shadow-[0_0_16px_rgba(34,211,238,0.22)]'
                      : 'border-white/10 focus-within:border-[#22D3EE] focus-within:ring-1 focus-within:ring-[#22D3EE]/55 focus-within:shadow-[0_0_16px_rgba(34,211,238,0.22)]'
                "
              >
                <div
                  class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 transition-colors"
                  :class="
                    hasEmailUppercaseError
                      ? 'text-red-400'
                      : isUsernameSyntaxValid
                        ? 'text-[#22D3EE]'
                        : 'text-slate-500 group-focus-within:text-[#22D3EE]'
                  "
                >
                  <Mail class="h-4 w-4" />
                </div>

                <input
                  id="corporate-inline-email-input"
                  ref="corporateEmailInputRef"
                  :value="inlineEmailDisplayValue"
                  type="text"
                  inputmode="email"
                  required
                  autocomplete="username"
                  autocapitalize="none"
                  spellcheck="false"
                  :aria-invalid="hasEmailUppercaseError ? 'true' : 'false'"
                  class="epic-dark-input w-full rounded-xl bg-transparent py-2.5 pl-10 pr-4 text-sm text-white placeholder-slate-500 focus:outline-none"
                  @focus="clampCaretBeforeDomain"
                  @click="clampCaretBeforeDomain"
                  @mouseup="clampCaretBeforeDomain"
                  @keydown="handleInlineEmailKeydown"
                  @input="handleInlineEmailInput"
                />
              </div>

              <p
                v-if="hasEmailUppercaseError"
                role="alert"
                class="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-red-400"
              >
                <AlertTriangle class="h-3.5 w-3.5 shrink-0 text-red-400" />
                <span>
                  No se admiten letras mayúsculas. Ingrese su correo únicamente en minúsculas.
                </span>
              </p>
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
                  v-if="isRegisterPasswordFieldValid"
                  class="inline-flex items-center gap-1 text-[11px] font-semibold text-[#BEF264]"
                >
                  <Check class="h-3 w-3 stroke-[2.5]" />
                  Segura
                </span>
              </div>

              <div
                class="group relative rounded-xl border transition-all duration-200"
                :class="
                  isRegisterPasswordFieldValid
                    ? 'border-[#BEF264]/70 bg-[#10180d] shadow-[0_0_16px_rgba(190,242,100,0.18)]'
                    : 'border-white/10 bg-[#0B0F17] focus-within:border-[#22D3EE] focus-within:ring-1 focus-within:ring-[#22D3EE]/55 focus-within:shadow-[0_0_16px_rgba(34,211,238,0.22)]'
                "
              >
                <div
                  class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 transition-colors"
                  :class="
                    isRegisterPasswordFieldValid
                      ? 'text-[#BEF264]'
                      : 'text-slate-500 group-focus-within:text-[#22D3EE]'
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
                    isRegisterPasswordFieldValid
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
                    v-if="isRegisterConfirmFieldValid"
                    class="inline-flex items-center gap-1 text-[11px] font-semibold text-[#BEF264]"
                  >
                    <Check class="h-3 w-3 stroke-[2.5]" />
                    Verificada
                  </span>
                </div>

                <div
                  class="group relative rounded-xl border transition-all duration-200"
                  :class="
                    isRegisterConfirmFieldValid
                      ? 'border-[#BEF264]/70 bg-[#10180d] shadow-[0_0_16px_rgba(190,242,100,0.18)]'
                      : isRegisterConfirmMismatch
                        ? 'border-amber-400/55 bg-[#0B0F17]'
                        : 'border-white/10 bg-[#0B0F17] focus-within:border-[#22D3EE] focus-within:ring-1 focus-within:ring-[#22D3EE]/55 focus-within:shadow-[0_0_16px_rgba(34,211,238,0.22)]'
                  "
                >
                  <div
                    class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 transition-colors"
                    :class="
                      isRegisterConfirmFieldValid
                        ? 'text-[#BEF264]'
                        : isRegisterConfirmMismatch
                          ? 'text-amber-300'
                          : 'text-slate-500 group-focus-within:text-[#22D3EE]'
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
                      isRegisterConfirmFieldValid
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
                class="rounded-xl border border-white/[0.08] bg-[#0B0F17]/90 p-3.5 space-y-2"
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
                        ? 'text-[#BEF264] font-medium'
                        : 'text-slate-500'
                    "
                  >
                    <CheckCircle2
                      v-if="rule.met"
                      class="h-3.5 w-3.5 shrink-0 text-[#BEF264] drop-shadow-[0_0_6px_rgba(190,242,100,0.45)]"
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

            <!-- Enlace "¿Olvidaste tu contraseña?" centrado horizontalmente encima del botón -->
            <div
              v-if="activeMode === 'login'"
              class="flex items-center justify-center pt-1"
            >
              <button
                type="button"
                class="cursor-pointer text-center text-xs font-medium text-[#22D3EE] transition hover:text-white hover:underline underline-offset-4"
                @click="switchMode('recover')"
              >
                ¿Olvidaste tu contraseña?
              </button>
            </div>

            <!-- Botón Principal en Lima (#BEF264) con Glow Pulsante Cian (#22D3EE) -->
            <div class="pt-1.5">
              <button
                type="submit"
                :disabled="isAuthSubmitting"
                class="glow-btn-epic group inline-flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-[#BEF264] px-6 py-3.5 text-sm font-bold text-[#0B0F17] transition-all duration-300 ease-in-out hover:-translate-y-0.5 hover:scale-[1.015] hover:bg-[#d2f982] focus:ring-2 focus:ring-[#22D3EE] focus:ring-offset-2 focus:ring-offset-[#111827] focus:outline-none active:translate-y-0 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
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
          </form>
        </div>
      </section>
    </Transition>

    <!-- Pie institucional homologado -->
    <footer class="relative z-10 mt-auto p-2 text-center text-xs text-slate-400">
      Epic Technology Developers, C.A v 1.0.0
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
 * Resplandor Neón Pulsante Cian (#22D3EE) sobre Botón Lima (#BEF264)
 * ============================================================================ */
.glow-btn-epic {
  animation: glow-pulse-cyan 3s infinite ease-in-out;
}

@keyframes glow-pulse-cyan {
  0%,
  100% {
    box-shadow:
      0 0 10px rgba(34, 211, 238, 0.38),
      0 0 18px rgba(190, 242, 100, 0.25);
  }
  50% {
    box-shadow:
      0 0 26px rgba(34, 211, 238, 0.85),
      0 0 42px rgba(34, 211, 238, 0.5);
  }
}

/* ============================================================================
 * Blindaje contra Fondo Blanco de Autofill en Campos Oscuros (#0B0F17) / Verdes
 * ============================================================================ */
.epic-dark-input:-webkit-autofill,
.epic-dark-input:-webkit-autofill:hover,
.epic-dark-input:-webkit-autofill:focus,
.epic-dark-input:-webkit-autofill:active {
  -webkit-box-shadow: 0 0 0 1000px #0b0f17 inset !important;
  box-shadow: 0 0 0 1000px #0b0f17 inset !important;
  -webkit-text-fill-color: #ffffff !important;
  caret-color: #ffffff !important;
}

.epic-green-input:-webkit-autofill,
.epic-green-input:-webkit-autofill:hover,
.epic-green-input:-webkit-autofill:focus,
.epic-green-input:-webkit-autofill:active {
  -webkit-box-shadow: 0 0 0 1000px #10180d inset !important;
  box-shadow: 0 0 0 1000px #10180d inset !important;
  -webkit-text-fill-color: #ffffff !important;
  caret-color: #ffffff !important;
}
</style>
