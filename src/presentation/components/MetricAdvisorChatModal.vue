<script setup>
/**
 * ============================================================================
 * Componente: MetricAdvisorChatModal.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Botón destacado en cian/lima ("Asistente de Métricas: ¿Qué puedo medir?")
 *   + Modal de Chat interactivo conectado en segundo plano a `askLocalMetricAdvisor`
 *   (`LocalMetricRecommendationEngine` vía Web Worker y `useDynamicMetricsStore`).
 *
 *   Capacidades Principales:
 *   1. Botón disparador ejecutivo de alto contraste en cian `#22D3EE` y lima
 *      `#BEF264` sobre fondo oscuro `#0B0F17` / `#111827` (cero tonos morados).
 *   2. Chips rápidos accionables con 1 clic:
 *      - 'Recomiéndame métricas para este CSV'
 *      - '¿Dónde están los cuellos de botella?'
 *      - '¿Qué cruces hago con los campos nuevos?'
 *      - '¿Cómo se distribuyen los bugs y el apoyo cruzado?'
 *   3. Tarjetas de recetas sugeridas en cada respuesta con botones de 1 clic para:
 *      - '+ Pintar en el Sprint' (crea y pinta inmediatamente en el Sprint actual)
 *      - 'Fijar como Métrica Global' (persiste entre Sprints y Comparativa Multi-Sprint)
 *      - 'Cargar en Constructor' (hidrata el formulario de DynamicCrossMetricBuilder)
 * ============================================================================
 */

import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import {
  Sparkles,
  Send,
  X,
  Pin,
  Plus,
  SlidersHorizontal,
  Loader2,
  CheckCircle2,
  RotateCcw,
  Bot,
  User,
  BarChart3,
  PieChart,
  TrendingUp
} from 'lucide-vue-next'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'

const props = defineProps({
  sprintId: {
    type: String,
    default: ''
  },
  sprintName: {
    type: String,
    default: ''
  },
  squadId: {
    type: String,
    default: ''
  },
  squadLabel: {
    type: String,
    default: ''
  },
  isWebSquad: {
    type: Boolean,
    default: false
  },
  hasRealData: {
    type: Boolean,
    default: false
  },
  hideTrigger: {
    type: Boolean,
    default: false
  },
  isOpen: {
    type: Boolean,
    default: undefined
  }
})

const emit = defineEmits([
  'update:isOpen',
  'load-recipe',
  'recipe-applied'
])

const schemaStore = useSchemaCatalogStore()
const metricsStore = useDynamicMetricsStore()

const userPromptInput = ref('')
const chatScrollContainer = ref(null)
const appliedStatusBySuggestionKey = ref({})
const applyingKey = ref('')
const actionFeedbackBanner = ref('')

// Chips rápidos oficiales del Asistente Recomendador
const OFFICIAL_QUICK_CHIPS = Object.freeze([
  'Recomiéndame métricas para este CSV',
  '¿Dónde están los cuellos de botella?',
  '¿Qué cruces hago con los campos nuevos?',
  '¿Cómo se distribuyen los bugs y el apoyo cruzado?'
])

const isModalVisible = computed({
  get() {
    if (typeof props.isOpen === 'boolean') {
      return props.isOpen
    }
    return Boolean(metricsStore.isAdvisorModalOpen)
  },
  set(val) {
    metricsStore.isAdvisorModalOpen = Boolean(val)
    emit('update:isOpen', Boolean(val))
  }
})

const activeCsvSummaryBadge = computed(() => {
  const count = Array.isArray(schemaStore.prunedRows) ? schemaStore.prunedRows.length : 0
  const newColsCount = Array.isArray(schemaStore.newlyDetectedColumns)
    ? schemaStore.newlyDetectedColumns.length
    : 0
  if (count === 0) return 'Esperando CSV del Sprint'
  return newColsCount > 0
    ? `${count} tareas · +${newColsCount} campo(s) nuevo(s)`
    : `${count} tareas activas en CSV`
})

function openModal() {
  metricsStore.ensureAdvisorWelcomeGreeting()
  isModalVisible.value = true
  scrollToLatestMessage()
}

function closeModal() {
  isModalVisible.value = false
}

function scrollToLatestMessage() {
  nextTick(() => {
    const el = chatScrollContainer.value
    if (el) {
      el.scrollTo({
        top: el.scrollHeight,
        behavior: 'smooth'
      })
    }
  })
}

watch(
  () => metricsStore.advisorChatMessages.length,
  () => {
    if (isModalVisible.value) {
      scrollToLatestMessage()
    }
  }
)

watch(
  () => isModalVisible.value,
  (open) => {
    if (open) {
      metricsStore.ensureAdvisorWelcomeGreeting()
      scrollToLatestMessage()
    }
  }
)

function handleEscapeKey(event) {
  if (event.key === 'Escape' && isModalVisible.value) {
    closeModal()
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleEscapeKey)
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleEscapeKey)
  }
})

async function submitAdvisorQuery(customPrompt = '') {
  const cleanText = String(customPrompt || userPromptInput.value || '').trim()
  if (!cleanText || metricsStore.isAdvisorThinking) return

  if (!customPrompt) {
    userPromptInput.value = ''
  }
  actionFeedbackBanner.value = ''

  try {
    await metricsStore.sendPromptToMetricAdvisor(cleanText, {
      sprintName: props.sprintName,
      squadId: props.squadId || props.squadLabel,
      isWebSquad: props.isWebSquad
    })
    scrollToLatestMessage()
  } catch (err) {
    actionFeedbackBanner.value =
      err?.message || 'No fue posible consultar al Asistente de Métricas.'
  }
}

function handleClearConversation() {
  appliedStatusBySuggestionKey.value = {}
  actionFeedbackBanner.value = ''
  metricsStore.clearAdvisorChat()
  scrollToLatestMessage()
}

function buildSuggestionKey(messageId, suggestion, idx) {
  return `${messageId}:${suggestion?.id || suggestion?.title || idx}`
}

function resolveChartTypeBadge(suggestion) {
  const rawType = String(
    suggestion?.recipe?.preferredChartType ||
      suggestion?.preferredChartType ||
      'bar'
  ).toLowerCase()
  if (rawType === 'area' || rawType === 'line') {
    return { label: 'Área', icon: TrendingUp }
  }
  if (rawType === 'doughnut' || rawType === 'donut' || rawType === 'pie') {
    return { label: 'Torta', icon: PieChart }
  }
  return { label: 'Barras', icon: BarChart3 }
}

async function handlePaintOrPinSuggestion(messageId, suggestion, idx, wantPinnedGlobal = false) {
  const key = buildSuggestionKey(messageId, suggestion, idx)
  if (applyingKey.value) return

  applyingKey.value = `${key}:${wantPinnedGlobal ? 'pin' : 'sprint'}`
  actionFeedbackBanner.value = ''

  try {
    const evaluated = await metricsStore.applyAdvisorSuggestedRecipe(suggestion, {
      isPinnedGlobal: wantPinnedGlobal,
      sprintId: props.sprintId
    })

    appliedStatusBySuggestionKey.value = {
      ...appliedStatusBySuggestionKey.value,
      [key]: wantPinnedGlobal ? 'PINNED' : 'PAINTED'
    }

    const recipeTitle = evaluated?.name || suggestion?.title || 'Métrica recomendada'
    actionFeedbackBanner.value = wantPinnedGlobal
      ? `📌 "${recipeTitle}" fijada como Métrica Global y pintada en el Sprint.`
      : `✨ "${recipeTitle}" creada y pintada exitosamente en el Sprint actual.`

    emit('recipe-applied', {
      evaluated,
      isPinnedGlobal: wantPinnedGlobal
    })
  } catch (err) {
    actionFeedbackBanner.value =
      err?.message || 'No se pudo aplicar la receta sugerida sobre el CSV actual.'
  } finally {
    applyingKey.value = ''
  }
}

function handleLoadInBuilder(suggestion) {
  const recipePayload = suggestion?.recipe || suggestion
  if (!recipePayload) return
  emit('load-recipe', recipePayload)
  closeModal()
}

/**
 * Parsea de forma segura negritas (`**texto**`) y código inline (`` `campo` ``)
 * sin recurrir a `v-html`.
 */
function tokenizeFormattedText(rawText) {
  const text = String(rawText || '')
  if (!text) return []

  const paragraphs = text.split(/\n\n+/)
  return paragraphs.map((paragraph) => {
    const tokens = []
    const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g
    let lastIdx = 0
    let match = pattern.exec(paragraph)

    while (match !== null) {
      if (match.index > lastIdx) {
        tokens.push({
          type: 'text',
          value: paragraph.slice(lastIdx, match.index)
        })
      }
      const rawToken = match[0]
      if (rawToken.startsWith('**') && rawToken.endsWith('**')) {
        tokens.push({
          type: 'bold',
          value: rawToken.slice(2, -2)
        })
      } else if (rawToken.startsWith('`') && rawToken.endsWith('`')) {
        tokens.push({
          type: 'code',
          value: rawToken.slice(1, -1)
        })
      }
      lastIdx = match.index + rawToken.length
      match = pattern.exec(paragraph)
    }

    if (lastIdx < paragraph.length) {
      tokens.push({
        type: 'text',
        value: paragraph.slice(lastIdx)
      })
    }

    return tokens
  })
}

defineExpose({
  openModal,
  closeModal
})
</script>

<template>
  <div class="inline-flex items-center">
    <!-- ================================================================== -->
    <!-- BOTÓN DESTACADO EN CIAN / LIMA: ASISTENTE DE MÉTRICAS              -->
    <!-- ================================================================== -->
    <button
      v-if="!hideTrigger"
      type="button"
      class="group cursor-pointer relative inline-flex items-center gap-2.5 rounded-xl border border-[#22D3EE]/65 bg-gradient-to-r from-[#22D3EE]/20 via-[#111827] to-[#BEF264]/20 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white shadow-[0_0_22px_rgba(34,211,238,0.25)] transition-all duration-300 ease-out hover:border-[#BEF264] hover:shadow-[0_0_28px_rgba(190,242,100,0.4)] active:scale-[0.99]"
      @click="openModal"
    >
      <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#22D3EE] text-[#0B0F17] shadow-[0_0_12px_rgba(34,211,238,0.65)] transition-transform duration-300 group-hover:scale-105 group-hover:bg-[#BEF264]">
        <Sparkles class="h-3.5 w-3.5" />
      </span>
      <span class="tracking-tight">
        Asistente de Métricas: <span class="text-[#BEF264]">¿Qué puedo medir?</span>
      </span>
    </button>

    <!-- ================================================================== -->
    <!-- MODAL INTERACTIVO DE CHAT CONECTADO A `askLocalMetricAdvisor`      -->
    <!-- ================================================================== -->
    <Teleport to="body">
      <div
        v-if="isModalVisible"
        class="fixed inset-0 z-[9999] flex items-center justify-center bg-black/85 p-2 sm:p-4 backdrop-blur-md"
        @click.self="closeModal"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Asistente de Métricas: ¿Qué puedo medir?"
          class="relative flex w-[95vw] max-w-4xl max-h-[90vh] flex-col overflow-hidden rounded-2xl border border-[#22D3EE]/45 bg-[#0B0F17] text-slate-100 shadow-[0_0_70px_rgba(0,0,0,0.95)]"
        >
          <!-- Cabecera Ejecutiva del Modal -->
          <header class="flex items-start justify-between gap-4 border-b border-white/10 bg-[#111827] px-4 sm:px-6 py-4 pr-14 relative shrink-0">
            <div class="flex items-start gap-3 min-w-0">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#22D3EE]/55 bg-[#22D3EE]/15 text-[#22D3EE] shadow-[0_0_16px_rgba(34,211,238,0.28)]">
                <Bot class="h-5 w-5" />
              </div>

              <div class="space-y-1 min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="rounded-md border border-[#BEF264]/50 bg-[#BEF264]/15 px-2 py-0.5 text-[10px] font-mono font-black uppercase tracking-wider text-[#BEF264]">
                    RECOMENDADOR INTELIGENTE · MOTOR LOCAL CSV
                  </span>
                  <span class="rounded-full border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2.5 py-0.5 text-[10px] font-mono font-bold text-[#22D3EE]">
                    {{ activeCsvSummaryBadge }}
                  </span>
                  <span
                    v-if="isWebSquad"
                    class="rounded-full border border-[#BEF264]/35 bg-[#BEF264]/10 px-2 py-0.5 text-[10px] font-mono font-bold text-[#BEF264]"
                  >
                    App Web · Horas Activas
                  </span>
                </div>

                <h3 class="text-base sm:text-lg font-black text-white tracking-tight">
                  Asistente de Métricas: ¿Qué puedo medir en {{ sprintName || 'este Sprint' }}?
                </h3>
                <p class="text-xs text-slate-400 leading-relaxed">
                  Analiza densidad real de columnas, cuellos de botella en Revisión/QA, bugs y campos nuevos del CSV para sugerirte cruces listos para pintar en 1 clic.
                </p>
              </div>
            </div>

            <div class="absolute top-4 right-4 flex items-center gap-1.5">
              <button
                type="button"
                class="cursor-pointer inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-400 hover:border-white/25 hover:text-white transition"
                title="Reiniciar conversación"
                @click="handleClearConversation"
              >
                <RotateCcw class="h-4 w-4" />
              </button>
              <button
                type="button"
                class="cursor-pointer inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-slate-300 hover:bg-white/15 hover:text-white transition"
                title="Cerrar modal"
                @click="closeModal"
              >
                <X class="h-4 w-4" />
              </button>
            </div>
          </header>

          <!-- Barra de Chips Rápidos Interactivos -->
          <div class="border-b border-white/10 bg-[#0e1420] px-4 sm:px-6 py-3 shrink-0 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                Consultas Rápidas sobre este CSV:
              </span>
              <span class="text-[10px] font-mono text-slate-500 hidden sm:inline">
                Clic en un chip para diagnosticar al instante
              </span>
            </div>

            <div class="flex items-center gap-2 flex-wrap">
              <button
                v-for="chip in OFFICIAL_QUICK_CHIPS"
                :key="chip"
                type="button"
                :disabled="metricsStore.isAdvisorThinking"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-full border border-[#22D3EE]/35 bg-[#111827] px-3 py-1.5 text-[11px] font-mono font-semibold text-[#22D3EE] transition-all duration-200 hover:border-[#BEF264]/70 hover:bg-[#BEF264]/12 hover:text-[#BEF264] disabled:opacity-50"
                @click="submitAdvisorQuery(chip)"
              >
                <Sparkles class="h-3 w-3 shrink-0" />
                <span>{{ chip }}</span>
              </button>
            </div>
          </div>

          <!-- Aviso de confirmación al pintar o fijar una receta -->
          <div
            v-if="actionFeedbackBanner"
            class="flex items-center justify-between gap-3 border-b border-[#BEF264]/35 bg-[#BEF264]/12 px-4 sm:px-6 py-2.5 text-xs font-mono text-[#BEF264] shrink-0"
          >
            <div class="flex items-center gap-2 min-w-0">
              <CheckCircle2 class="h-4 w-4 shrink-0" />
              <span class="truncate">{{ actionFeedbackBanner }}</span>
            </div>
            <button
              type="button"
              class="cursor-pointer text-[11px] font-bold underline hover:text-white shrink-0"
              @click="actionFeedbackBanner = ''"
            >
              Ocultar
            </button>
          </div>

          <!-- Historial Conversacional + Recetas Accionables con 1 Clic -->
          <div
            ref="chatScrollContainer"
            class="custom-advisor-scroll flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-[#0B0F17]"
          >
            <div
              v-for="msg in metricsStore.advisorChatMessages"
              :key="msg.id"
              class="flex flex-col gap-2"
              :class="msg.role === 'user' ? 'items-end' : 'items-start'"
            >
              <!-- Burbuja del Mensaje -->
              <div
                class="max-w-[92%] sm:max-w-[86%] rounded-2xl border p-3.5 sm:p-4 space-y-3"
                :class="
                  msg.role === 'user'
                    ? 'border-[#BEF264]/45 bg-[#BEF264]/12 text-white'
                    : 'border-white/10 bg-[#111827]/95 text-slate-200 shadow-lg'
                "
              >
                <div class="flex items-center gap-2 text-[10px] font-mono uppercase tracking-wider">
                  <template v-if="msg.role === 'user'">
                    <User class="h-3.5 w-3.5 text-[#BEF264]" />
                    <span class="font-bold text-[#BEF264]">Tu Consulta</span>
                  </template>
                  <template v-else>
                    <Bot class="h-3.5 w-3.5 text-[#22D3EE]" />
                    <span class="font-bold text-[#22D3EE]">Analista Ágil EPIC</span>
                  </template>
                </div>

                <!-- Párrafos formateados de manera segura -->
                <div class="space-y-2 text-xs sm:text-[13px] leading-relaxed">
                  <p
                    v-for="(pTokens, pIdx) in tokenizeFormattedText(msg.content)"
                    :key="`${msg.id}-p-${pIdx}`"
                  >
                    <template v-for="(tok, tIdx) in pTokens" :key="`${msg.id}-t-${pIdx}-${tIdx}`">
                      <strong v-if="tok.type === 'bold'" class="font-extrabold text-white">{{ tok.value }}</strong>
                      <code
                        v-else-if="tok.type === 'code'"
                        class="rounded border border-[#22D3EE]/30 bg-[#0B0F17] px-1.5 py-0.5 font-mono text-[11px] text-[#22D3EE]"
                      >{{ tok.value }}</code>
                      <span v-else>{{ tok.value }}</span>
                    </template>
                  </p>
                </div>

                <!-- Hallazgos ejecutivos del CSV (`highlights`) -->
                <ul
                  v-if="msg.highlights?.length"
                  class="space-y-1.5 rounded-xl border border-white/10 bg-[#0B0F17]/80 p-3 text-[11px] text-slate-300"
                >
                  <li
                    v-for="(hl, hIdx) in msg.highlights"
                    :key="`${msg.id}-hl-${hIdx}`"
                    class="flex items-start gap-2"
                  >
                    <span class="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#BEF264]" />
                    <span>
                      <template
                        v-for="(tok, tIdx) in tokenizeFormattedText(hl)[0] || []"
                        :key="`${msg.id}-hlt-${hIdx}-${tIdx}`"
                      >
                        <strong v-if="tok.type === 'bold'" class="font-bold text-white">{{ tok.value }}</strong>
                        <code
                          v-else-if="tok.type === 'code'"
                          class="rounded bg-[#111827] px-1 py-0.2 font-mono text-[10.5px] text-[#22D3EE]"
                        >{{ tok.value }}</code>
                        <span v-else>{{ tok.value }}</span>
                      </template>
                    </span>
                  </li>
                </ul>

                <!-- Tarjetas de Recetas Sugeridas con Botones de 1 Clic -->
                <div
                  v-if="msg.suggestedRecipes?.length"
                  class="grid grid-cols-1 gap-2.5 pt-1"
                >
                  <article
                    v-for="(sug, sIdx) in msg.suggestedRecipes"
                    :key="buildSuggestionKey(msg.id, sug, sIdx)"
                    class="rounded-xl border border-white/10 bg-[#0B0F17] p-3.5 transition-all duration-200 hover:border-[#22D3EE]/50 space-y-2.5"
                  >
                    <div class="flex items-start justify-between gap-2 flex-wrap">
                      <div class="space-y-1 min-w-0 flex-1">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span
                            v-if="sug.badgeLabel"
                            class="rounded border border-[#22D3EE]/40 bg-[#22D3EE]/12 px-2 py-0.5 text-[10px] font-mono font-bold text-[#22D3EE]"
                          >
                            {{ sug.badgeLabel }}
                          </span>
                          <span class="inline-flex items-center gap-1 rounded border border-white/10 bg-[#111827] px-2 py-0.5 text-[10px] font-mono text-slate-300">
                            <component :is="resolveChartTypeBadge(sug).icon" class="h-3 w-3 text-[#BEF264]" />
                            <span>{{ resolveChartTypeBadge(sug).label }}</span>
                          </span>
                          <span
                            v-if="appliedStatusBySuggestionKey[buildSuggestionKey(msg.id, sug, sIdx)]"
                            class="inline-flex items-center gap-1 rounded-full border border-[#BEF264]/50 bg-[#BEF264]/15 px-2 py-0.5 text-[10px] font-mono font-bold text-[#BEF264]"
                          >
                            <CheckCircle2 class="h-3 w-3" />
                            <span>
                              {{
                                appliedStatusBySuggestionKey[buildSuggestionKey(msg.id, sug, sIdx)] === 'PINNED'
                                  ? 'Fijada Global'
                                  : 'Pintada en Sprint'
                              }}
                            </span>
                          </span>
                        </div>

                        <h4 class="text-xs sm:text-sm font-extrabold text-white">
                          {{ sug.title || sug.recipe?.name }}
                        </h4>
                        <p v-if="sug.rationale" class="text-[11px] text-slate-400 leading-relaxed">
                          {{ sug.rationale }}
                        </p>
                      </div>
                    </div>

                    <!-- Botones de Acción en 1 Clic -->
                    <div class="flex items-center gap-2 flex-wrap pt-1 border-t border-white/5">
                      <button
                        type="button"
                        :disabled="Boolean(applyingKey)"
                        class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg bg-[#BEF264] px-3 py-1.5 text-[11px] font-mono font-extrabold text-[#0B0F17] shadow-[0_0_14px_rgba(190,242,100,0.25)] hover:bg-[#d4f97f] transition disabled:opacity-50"
                        @click="handlePaintOrPinSuggestion(msg.id, sug, sIdx, false)"
                      >
                        <Loader2
                          v-if="applyingKey === `${buildSuggestionKey(msg.id, sug, sIdx)}:sprint`"
                          class="h-3.5 w-3.5 animate-spin"
                        />
                        <Plus v-else class="h-3.5 w-3.5" />
                        <span>+ Pintar en el Sprint</span>
                      </button>

                      <button
                        type="button"
                        :disabled="Boolean(applyingKey)"
                        class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[#22D3EE]/55 bg-[#22D3EE]/15 px-3 py-1.5 text-[11px] font-mono font-bold text-[#22D3EE] hover:bg-[#22D3EE]/25 hover:text-white transition disabled:opacity-50"
                        @click="handlePaintOrPinSuggestion(msg.id, sug, sIdx, true)"
                      >
                        <Loader2
                          v-if="applyingKey === `${buildSuggestionKey(msg.id, sug, sIdx)}:pin`"
                          class="h-3.5 w-3.5 animate-spin"
                        />
                        <Pin v-else class="h-3.5 w-3.5" />
                        <span>Fijar como Métrica Global</span>
                      </button>

                      <button
                        type="button"
                        class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-mono text-slate-300 hover:border-white/30 hover:text-white transition"
                        @click="handleLoadInBuilder(sug)"
                      >
                        <SlidersHorizontal class="h-3.5 w-3.5 text-slate-400" />
                        <span>Editar en Constructor</span>
                      </button>
                    </div>
                  </article>
                </div>
              </div>
            </div>

            <!-- Indicador de procesamiento del Web Worker -->
            <div
              v-if="metricsStore.isAdvisorThinking"
              class="inline-flex items-center gap-2.5 rounded-2xl border border-[#22D3EE]/35 bg-[#111827] px-4 py-3 text-xs font-mono text-[#22D3EE]"
            >
              <Loader2 class="h-4 w-4 animate-spin" />
              <span>Analizando densidad de columnas, estados y cruces del CSV...</span>
            </div>
          </div>

          <!-- Formulario Inferior de Consulta Libre -->
          <form
            class="flex items-center gap-2.5 border-t border-white/10 bg-[#111827] px-4 sm:px-6 py-3.5 shrink-0"
            @submit.prevent="submitAdvisorQuery()"
          >
            <input
              v-model="userPromptInput"
              type="text"
              placeholder="Ej: ¿Dónde están los cuellos de botella o qué cruces hago con los campos nuevos?"
              class="flex-1 rounded-xl border border-white/15 bg-[#0B0F17] px-3.5 py-2.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:border-[#22D3EE] focus:outline-none"
            />
            <button
              type="submit"
              :disabled="metricsStore.isAdvisorThinking || !userPromptInput.trim()"
              class="cursor-pointer inline-flex items-center gap-2 rounded-xl bg-[#22D3EE] px-4 py-2.5 text-xs font-mono font-black text-[#0B0F17] shadow-[0_0_16px_rgba(34,211,238,0.3)] hover:bg-[#5ce1f5] transition disabled:opacity-45"
            >
              <Send class="h-4 w-4" />
              <span class="hidden sm:inline">Preguntar</span>
            </button>
          </form>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.custom-advisor-scroll::-webkit-scrollbar {
  width: 6px;
}
.custom-advisor-scroll::-webkit-scrollbar-track {
  background: rgba(11, 15, 23, 0.6);
}
.custom-advisor-scroll::-webkit-scrollbar-thumb {
  background: rgba(34, 211, 238, 0.25);
  border-radius: 9999px;
}
.custom-advisor-scroll::-webkit-scrollbar-thumb:hover {
  background: rgba(190, 242, 100, 0.55);
}
</style>
