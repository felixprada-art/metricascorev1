<script setup>
/**
 * ============================================================================
 * Componente Modal Administrativo: FirestoreMaintenanceModal.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Herramienta visual protegida (solo visible para Admin desbloqueado con PIN /
 *   SuperAdmin) que opera en modo **Dry-Run por defecto** y exige **confirmación
 *   doble** antes de aplicar:
 *     1. Eliminación de colecciones huérfanas/deprecadas (`test`, `tmp`, `tasks`,
 *        `sprint_tasks`, `sprint_datasets`, `custom_recipes`, `metrics`) y cascarones demo.
 *     2. Compactación sin pérdida de documentos `sprints` (removiendo `Task Content`,
 *        `Latest Comment`, `Due Date` y CSV crudo residual, preservando el 100%
 *        de sprints válidos, tareas hidratadas e `ingestionAudit`).
 * ============================================================================
 */

import { computed, ref, watch } from 'vue'
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-vue-next'
import { appEnv, firebaseConfig } from '../../infrastructure/firebase/config.js'
import { runFirestoreMaintenance } from '../../infrastructure/firebase/firestoreMaintenanceService.js'

const props = defineProps({
  modelValue: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['update:modelValue'])

const isRunning = ref(false)
const report = ref(null)
const errorMessage = ref('')

// Controles de alcance
const cleanOrphansEnabled = ref(true)
const compactSprintsEnabled = ref(true)

// Compuerta de confirmación doble para salir de Dry-Run
const showExecuteGate = ref(false)
const confirmStepOneChecked = ref(false)
const confirmStepTwoWord = ref('')

const expectedConfirmToken = computed(
  () => firebaseConfig.projectId || 'CONFIRMAR'
)

const isDoubleConfirmed = computed(
  () =>
    confirmStepOneChecked.value &&
    confirmStepTwoWord.value.trim() === expectedConfirmToken.value
)

const hasPendingWork = computed(() => {
  if (!report.value) return false
  return (
    report.value.sprintsNeedingCompactionCount > 0 ||
    report.value.orphanDocsDetectedCount > 0 ||
    report.value.demoShellsDetectedCount > 0
  )
})

function formatKb(bytes) {
  return `${(Number(bytes || 0) / 1024).toFixed(2)} KB`
}

function resetConfirmationGate() {
  showExecuteGate.value = false
  confirmStepOneChecked.value = false
  confirmStepTwoWord.value = ''
}

function closeModal() {
  if (isRunning.value) return
  resetConfirmationGate()
  emit('update:modelValue', false)
}

async function executeDryRun() {
  isRunning.value = true
  errorMessage.value = ''
  resetConfirmationGate()

  try {
    report.value = await runFirestoreMaintenance({
      execute: false,
      cleanOrphans: cleanOrphansEnabled.value,
      compactSprints: compactSprintsEnabled.value,
    })
  } catch (err) {
    errorMessage.value =
      err?.message || 'No fue posible ejecutar la auditoría Dry-Run en Firestore.'
  } finally {
    isRunning.value = false
  }
}

async function executeConfirmedMaintenance() {
  if (!isDoubleConfirmed.value || isRunning.value) return
  isRunning.value = true
  errorMessage.value = ''

  try {
    report.value = await runFirestoreMaintenance({
      execute: true,
      cleanOrphans: cleanOrphansEnabled.value,
      compactSprints: compactSprintsEnabled.value,
    })
    resetConfirmationGate()
  } catch (err) {
    errorMessage.value =
      err?.message || 'Error al ejecutar la compactación/limpieza en Firestore.'
  } finally {
    isRunning.value = false
  }
}

watch(
  () => props.modelValue,
  (isOpen) => {
    if (isOpen) {
      executeDryRun()
    }
  }
)
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="modelValue"
        class="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        @click.self="closeModal"
      >
        <div
          class="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0e1217] text-slate-100 shadow-[0_24px_70px_rgba(0,0,0,0.85)]"
        >
          <!-- Cabecera -->
          <div
            class="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#090c10] px-6 py-4"
          >
            <div class="flex items-center gap-3">
              <div
                class="flex h-10 w-10 items-center justify-center rounded-xl border border-[#0090FF]/40 bg-[#0090FF]/12 text-[#00E5FF]"
              >
                <Database class="h-5 w-5" />
              </div>
              <div>
                <div class="flex items-center gap-2 flex-wrap">
                  <h2 class="text-base font-semibold text-white">
                    Mantenimiento y Compactación Segura de Firestore
                  </h2>
                  <span
                    class="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300"
                  >
                    Dry-Run por defecto
                  </span>
                </div>
                <p class="text-xs text-slate-400">
                  Proyecto activo:
                  <span class="font-mono text-slate-200">{{
                    firebaseConfig.projectId || 'sin-configurar'
                  }}</span>
                  · Ambiente:
                  <span class="font-mono text-amber-300">{{ appEnv }}</span>
                </p>
              </div>
            </div>

            <div class="flex items-center gap-2">
              <button
                type="button"
                :disabled="isRunning"
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#0090FF]/40 bg-[#0090FF]/10 px-3.5 py-1.5 text-xs font-medium text-cyan-200 transition hover:bg-[#0090FF]/20 disabled:opacity-50"
                @click="executeDryRun"
              >
                <RefreshCw
                  class="h-3.5 w-3.5"
                  :class="{ 'animate-spin': isRunning }"
                />
                <span>Simular Dry-Run</span>
              </button>

              <button
                type="button"
                :disabled="isRunning"
                class="cursor-pointer rounded-xl border border-white/10 p-2 text-slate-400 transition hover:bg-white/5 hover:text-white"
                @click="closeModal"
              >
                <X class="h-4 w-4" />
              </button>
            </div>
          </div>

          <!-- Cuerpo desplazable -->
          <div class="flex-1 space-y-5 overflow-y-auto p-6">
            <!-- Error -->
            <div
              v-if="errorMessage"
              class="flex items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200"
            >
              <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{{ errorMessage }}</span>
            </div>

            <!-- Estado cargando inicial -->
            <div
              v-if="isRunning && !report"
              class="flex flex-col items-center justify-center py-12 text-slate-400"
            >
              <Loader2 class="mb-3 h-7 w-7 animate-spin text-[#00E5FF]" />
              <p class="text-sm">
                Auditando colecciones y payloads de Sprints en modo solo lectura (Dry-Run)...
              </p>
            </div>

            <template v-if="report">
              <!-- Banner de modo ejecutado -->
              <div
                class="flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm"
                :class="
                  report.mode === 'EXECUTE'
                    ? 'border-[#BBF900]/40 bg-[#BBF900]/10 text-slate-100'
                    : 'border-[#0090FF]/35 bg-[#0090FF]/10 text-slate-200'
                "
              >
                <div class="flex items-center gap-2.5">
                  <CheckCircle2
                    v-if="report.mode === 'EXECUTE'"
                    class="h-4 w-4 shrink-0 text-[#BBF900]"
                  />
                  <ShieldCheck
                    v-else
                    class="h-4 w-4 shrink-0 text-[#00E5FF]"
                  />
                  <span v-if="report.mode === 'EXECUTE'">
                    Compactación completada: {{ report.sprintsCompactedCount }} sprint(s) optimizados y
                    {{ report.deletedOrphanDocsCount + report.deletedDemoShellsCount }} documento(s) residuales limpiados.
                  </span>
                  <span v-else>
                    Diagnóstico <strong>Dry-Run</strong> completado (ningún documento ha sido modificado). 100% de sprints válidos protegidos.
                  </span>
                </div>
              </div>

              <!-- Resumen KPI -->
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div class="rounded-xl border border-white/10 bg-[#090c10] p-4">
                  <p class="text-xs text-slate-400">Sprints Válidos Intactos</p>
                  <p class="mt-1 text-2xl font-semibold text-emerald-400">
                    {{ report.validSprintsCount }}
                  </p>
                  <p class="mt-0.5 text-xs text-slate-500">100% preservados</p>
                </div>

                <div class="rounded-xl border border-white/10 bg-[#090c10] p-4">
                  <p class="text-xs text-slate-400">Sprints por Compactar</p>
                  <p class="mt-1 text-2xl font-semibold text-amber-300">
                    {{ report.sprintsNeedingCompactionCount }}
                  </p>
                  <p class="mt-0.5 text-xs text-slate-500">
                    Task Content / Latest Comment
                  </p>
                </div>

                <div class="rounded-xl border border-white/10 bg-[#090c10] p-4">
                  <p class="text-xs text-slate-400">Docs Huérfanos / Prueba</p>
                  <p class="mt-1 text-2xl font-semibold text-cyan-300">
                    {{ report.orphanDocsDetectedCount + report.demoShellsDetectedCount }}
                  </p>
                  <p class="mt-0.5 text-xs text-slate-500">
                    test, tmp, esquemas deprecados
                  </p>
                </div>

                <div class="rounded-xl border border-white/10 bg-[#090c10] p-4">
                  <p class="text-xs text-slate-400">Ahorro en Firestore</p>
                  <p class="mt-1 text-2xl font-semibold text-[#BBF900]">
                    {{ formatKb(report.totalSavedBytes) }}
                  </p>
                  <p class="mt-0.5 text-xs text-slate-500">
                    {{ formatKb(report.totalBytesBefore) }} → {{ formatKb(report.totalBytesAfter) }}
                  </p>
                </div>
              </div>

              <!-- Inventario de colecciones activas vs huérfanas -->
              <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div class="rounded-xl border border-white/10 bg-[#090c10] p-4">
                  <h3 class="mb-2.5 text-xs font-medium uppercase tracking-wider text-slate-400">
                    Colecciones Activas Auditadas
                  </h3>
                  <ul class="space-y-1.5 text-sm">
                    <li
                      v-for="col in report.activeInventory"
                      :key="col.collection"
                      class="flex items-center justify-between rounded-lg bg-white/[0.02] px-3 py-1.5"
                    >
                      <span class="font-mono text-slate-300">{{ col.collection }}</span>
                      <span class="text-xs text-emerald-400">
                        {{ col.accessible ? `${col.count} docs` : col.note }}
                      </span>
                    </li>
                  </ul>
                </div>

                <div class="rounded-xl border border-white/10 bg-[#090c10] p-4">
                  <h3 class="mb-2.5 text-xs font-medium uppercase tracking-wider text-slate-400">
                    Colecciones Huérfanas / Prueba Detectadas
                  </h3>
                  <div
                    v-if="
                      report.orphanCollections.length === 0 &&
                      report.demoShellsDetectedCount === 0
                    "
                    class="py-6 text-center text-sm text-slate-400"
                  >
                     Base limpia: 0 documentos en colecciones obsoletas (`test`, `tmp`, `tasks`, `sprint_datasets`, `metrics`).
                  </div>
                  <ul v-else class="space-y-1.5 text-sm">
                    <li
                      v-for="orph in report.orphanCollections"
                      :key="orph.collection"
                      class="flex items-center justify-between rounded-lg border border-amber-400/20 bg-amber-400/[0.05] px-3 py-1.5"
                    >
                      <span class="font-mono text-amber-200">{{ orph.collection }}</span>
                      <span class="text-xs text-amber-300">{{ orph.count }} docs</span>
                    </li>
                    <li
                      v-if="report.demoShellsDetectedCount > 0"
                      class="flex items-center justify-between rounded-lg border border-amber-400/20 bg-amber-400/[0.05] px-3 py-1.5"
                    >
                      <span class="font-mono text-amber-200">sprints (cascarones demo sin CSV)</span>
                      <span class="text-xs text-amber-300">{{ report.demoShellsDetectedCount }} docs</span>
                    </li>
                  </ul>
                </div>
              </div>

              <!-- Detalle de Sprints auditados -->
              <div class="rounded-xl border border-white/10 bg-[#090c10] p-4">
                <h3 class="mb-3 text-xs font-medium uppercase tracking-wider text-slate-400">
                  Estado de Compactación de Sprints ({{ report.sprintReports.length }})
                </h3>
                <div class="max-h-56 space-y-2 overflow-y-auto pr-1">
                  <div
                    v-for="sp in report.sprintReports"
                    :key="sp.id"
                    class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0e1217] px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <p class="font-medium text-slate-200">{{ sp.name }}</p>
                      <p class="text-xs text-slate-400">
                        <span class="font-mono">{{ sp.id }}</span> · {{ sp.rowsCount }} tareas hidratadas ·
                        Audit: {{ sp.preservedAudit ? 'Intacto' : 'N/A' }}
                      </p>
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="font-mono text-xs text-slate-400">
                        {{ formatKb(sp.bytesBefore) }}
                        <template v-if="sp.savedBytes > 0">
                          → {{ formatKb(sp.bytesAfter) }} (-{{ formatKb(sp.savedBytes) }})
                        </template>
                      </span>
                      <span
                        class="rounded-full px-2.5 py-0.5 text-xs font-medium"
                        :class="
                          sp.status === 'OPTIMAL' || sp.status === 'COMPACTED'
                            ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            : 'border border-amber-400/35 bg-amber-400/10 text-amber-300'
                        "
                      >
                        {{
                          sp.status === 'OPTIMAL'
                            ? 'Óptimo'
                            : sp.status === 'COMPACTED'
                              ? 'Compactado'
                              : 'Compactable'
                        }}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Compuerta de Confirmación Doble -->
              <div
                v-if="hasPendingWork"
                class="rounded-xl border border-amber-400/35 bg-amber-400/[0.05] p-4 space-y-3"
              >
                <div class="flex items-center justify-between gap-3 flex-wrap">
                  <div class="flex items-center gap-2 text-sm font-medium text-amber-200">
                    <ShieldAlert class="h-4 w-4 text-amber-400" />
                    <span>Ejecución Protegida (Requiere Confirmación Doble)</span>
                  </div>

                  <button
                    v-if="!showExecuteGate"
                    type="button"
                    class="cursor-pointer rounded-xl border border-amber-400/40 bg-amber-400/15 px-3.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-400/25"
                    @click="showExecuteGate = true"
                  >
                    Habilitar Aplicación de Cambios...
                  </button>
                </div>

                <div v-if="showExecuteGate" class="space-y-3 pt-2 border-t border-white/10">
                  <div class="flex flex-wrap gap-4 text-sm text-slate-300">
                    <label class="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        v-model="cleanOrphansEnabled"
                        type="checkbox"
                        class="rounded border-white/20 bg-[#090c10]"
                      />
                      <span>Eliminar colecciones huérfanas / prueba</span>
                    </label>
                    <label class="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        v-model="compactSprintsEnabled"
                        type="checkbox"
                        class="rounded border-white/20 bg-[#090c10]"
                      />
                      <span>Compactar Sprints (sin tocar tareas hidratadas ni audit)</span>
                    </label>
                  </div>

                  <!-- Paso 1 de confirmación -->
                  <label class="flex items-start gap-2.5 text-sm text-slate-200 cursor-pointer">
                    <input
                      v-model="confirmStepOneChecked"
                      type="checkbox"
                      class="mt-1 rounded border-white/20 bg-[#090c10]"
                    />
                    <span>
                      <strong>Confirmación 1/2:</strong> Verifiqué el reporte Dry-Run y confirmo aplicar el saneamiento conservando intactos los {{ report.validSprintsCount }} sprints válidos.
                    </span>
                  </label>

                  <!-- Paso 2 de confirmación -->
                  <div class="space-y-1.5">
                    <label class="block text-xs text-slate-400">
                      <strong>Confirmación 2/2:</strong> Escriba exactamente el ID del proyecto
                      <code class="rounded bg-white/10 px-1.5 py-0.5 font-mono text-amber-300">{{ expectedConfirmToken }}</code>
                      para desbloquear el botón:
                    </label>
                    <div class="flex flex-wrap items-center gap-3">
                      <input
                        v-model="confirmStepTwoWord"
                        type="text"
                        :placeholder="expectedConfirmToken"
                        class="rounded-xl border border-white/15 bg-[#090c10] px-3.5 py-2 font-mono text-sm text-white placeholder-slate-600 focus:border-[#0090FF] focus:outline-none"
                      />
                      <button
                        type="button"
                        :disabled="!isDoubleConfirmed || isRunning"
                        class="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#BBF900] px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-[#c8ff29] disabled:cursor-not-allowed disabled:opacity-40"
                        @click="executeConfirmedMaintenance"
                      >
                        <Loader2 v-if="isRunning" class="h-4 w-4 animate-spin" />
                        <Sparkles v-else class="h-4 w-4" />
                        <span>Ejecutar Saneamiento Confirmado</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
