<script>
import { ref as createSharedTooltipRef } from 'vue'

const activeTooltipId = createSharedTooltipRef(null)
const pinnedTooltipId = createSharedTooltipRef(null)
let tooltipUidCounter = 0
let mountedTooltipInstances = 0
let activePinnedReposition = null
let activePinnedInsideCheck = null

export function hasPinnedPortfolioTooltip() {
  return pinnedTooltipId.value !== null
}

export function dismissActivePortfolioTooltip() {
  if (pinnedTooltipId.value !== null || activeTooltipId.value !== null) {
    pinnedTooltipId.value = null
    activeTooltipId.value = null
    activePinnedReposition = null
    activePinnedInsideCheck = null
    return true
  }
  return false
}

function handleAnyScrollTooltip() {
  if (pinnedTooltipId.value !== null) {
    if (typeof activePinnedReposition === 'function') {
      activePinnedReposition()
    }
    return
  }
  if (activeTooltipId.value !== null) {
    activeTooltipId.value = null
  }
}

function handleGlobalPointerDown(event) {
  if (pinnedTooltipId.value === null) return
  if (typeof activePinnedInsideCheck === 'function' && activePinnedInsideCheck(event.target)) {
    return
  }
  dismissActivePortfolioTooltip()
}

function handleGlobalKeydown(event) {
  if (event.key !== 'Escape') return
  if (pinnedTooltipId.value !== null) {
    dismissActivePortfolioTooltip()
    event.stopPropagation()
  } else if (activeTooltipId.value !== null) {
    activeTooltipId.value = null
  }
}

function registerGlobalScrollGuard() {
  if (typeof window === 'undefined') return
  if (mountedTooltipInstances === 0) {
    window.addEventListener('scroll', handleAnyScrollTooltip, {
      capture: true,
      passive: true,
    })
    document.addEventListener('mousedown', handleGlobalPointerDown, true)
    window.addEventListener('keydown', handleGlobalKeydown, true)
  }
  mountedTooltipInstances += 1
}

function unregisterGlobalScrollGuard() {
  if (typeof window === 'undefined') return
  mountedTooltipInstances = Math.max(0, mountedTooltipInstances - 1)
  if (mountedTooltipInstances === 0) {
    window.removeEventListener('scroll', handleAnyScrollTooltip, {
      capture: true,
    })
    document.removeEventListener('mousedown', handleGlobalPointerDown, true)
    window.removeEventListener('keydown', handleGlobalKeydown, true)
  }
}
</script>

<script setup>
/**
 * ============================================================================
 * Componente: PortfolioFixedTooltip.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Tooltip ejecutivo oscuro estandarizado con `Teleport to="body"`, soporte
 *   Hover + Click-to-Pin (`pinned`), indicador visual de fijado con cierre `×`,
 *   cierre al clic externo o `Escape` y exclusión mutua reactiva global.
 * ============================================================================
 */

import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

defineOptions({
  inheritAttrs: false,
})

const props = defineProps({
  width: {
    type: Number,
    default: 310,
  },
  disabled: {
    type: Boolean,
    default: false,
  },
  fill: {
    type: Boolean,
    default: false,
  },
  pinnable: {
    type: Boolean,
    default: true,
  },
})

const instanceId = ++tooltipUidCounter
const triggerRef = ref(null)
const tooltipRef = ref(null)
const coords = ref({ top: 0, left: 0, placement: 'top' })

const isPinned = computed(() => !props.disabled && pinnedTooltipId.value === instanceId)
const isOpen = computed(
  () => !props.disabled && (isPinned.value || activeTooltipId.value === instanceId)
)

function isTargetInsideCurrentTooltip(target) {
  if (!target) return false
  return Boolean(triggerRef.value?.contains(target) || tooltipRef.value?.contains(target))
}

function updateTooltipPosition() {
  if (!triggerRef.value || typeof window === 'undefined') return
  const rect = triggerRef.value.getBoundingClientRect()
  const vw = window.innerWidth || 1280
  const vh = window.innerHeight || 800
  const tooltipW = Math.min(props.width, vw - 24)
  const tooltipH = tooltipRef.value?.offsetHeight || 110

  let left = rect.left + rect.width / 2 - tooltipW / 2
  left = Math.max(12, Math.min(left, vw - tooltipW - 12))

  const fitsAbove = rect.top - tooltipH - 12 >= 8
  const placement = fitsAbove || rect.bottom + tooltipH + 12 > vh ? 'top' : 'bottom'
  const top = placement === 'top' ? Math.max(8, rect.top - 10) : rect.bottom + 10

  coords.value = { top, left, placement }
}

async function syncPositionNextTick() {
  updateTooltipPosition()
  await nextTick()
  if (isOpen.value) {
    updateTooltipPosition()
  }
}

function showTooltip() {
  if (props.disabled) return
  if (pinnedTooltipId.value !== null && pinnedTooltipId.value !== instanceId) return
  activeTooltipId.value = instanceId
  syncPositionNextTick()
}

function hideTooltip() {
  if (isPinned.value) return
  if (activeTooltipId.value === instanceId) {
    activeTooltipId.value = null
  }
}

function unpinTooltip(event) {
  if (event) event.stopPropagation()
  if (pinnedTooltipId.value === instanceId) {
    pinnedTooltipId.value = null
    activePinnedReposition = null
    activePinnedInsideCheck = null
  }
  if (activeTooltipId.value === instanceId) {
    activeTooltipId.value = null
  }
}

function handleTriggerClick(event) {
  if (props.disabled || !props.pinnable) return
  event.stopPropagation()
  if (isPinned.value) {
    unpinTooltip()
    return
  }
  pinnedTooltipId.value = instanceId
  activeTooltipId.value = instanceId
  syncPositionNextTick()
}

watch(isPinned, (pinned) => {
  if (pinned) {
    activePinnedReposition = updateTooltipPosition
    activePinnedInsideCheck = isTargetInsideCurrentTooltip
  } else if (pinnedTooltipId.value === null) {
    activePinnedReposition = null
    activePinnedInsideCheck = null
  }
})

onMounted(() => {
  registerGlobalScrollGuard()
})

onBeforeUnmount(() => {
  unpinTooltip()
  unregisterGlobalScrollGuard()
})
</script>

<template>
  <span
    ref="triggerRef"
    v-bind="$attrs"
    class="pf-tooltip-trigger"
    :class="{
      'pf-tooltip-trigger--fill': fill,
      'pf-tooltip-trigger--pinnable': pinnable && !disabled,
      'pf-tooltip-trigger--pinned': isPinned,
    }"
    :data-pinned="isPinned ? 'true' : 'false'"
    @mouseenter="showTooltip"
    @mouseleave="hideTooltip"
    @focusin="showTooltip"
    @focusout="hideTooltip"
    @click="handleTriggerClick"
  >
    <slot :is-pinned="isPinned" />
  </span>

  <Teleport to="body">
    <div
      v-if="isOpen"
      ref="tooltipRef"
      role="tooltip"
      class="pf-tooltip-bubble"
      :class="{ 'pf-tooltip-bubble--pinned': isPinned }"
      :style="{
        width: `${width}px`,
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        transform: coords.placement === 'top' ? 'translateY(-100%)' : 'none',
      }"
      @click.stop
    >
      <div v-if="isPinned" class="pf-tooltip-pinbar">
        <span class="pf-tooltip-pin-badge">Fijado</span>
        <button
          type="button"
          class="pf-tooltip-close-btn"
          aria-label="Cerrar detalle fijado"
          @click.stop="unpinTooltip"
        >
          ×
        </button>
      </div>
      <slot name="content" :is-pinned="isPinned" :close="unpinTooltip" />
    </div>
  </Teleport>
</template>

<style scoped>
.pf-tooltip-trigger {
  display: inline-flex;
  max-width: 100%;
  box-sizing: border-box;
}

.pf-tooltip-trigger--pinnable {
  cursor: pointer;
}

.pf-tooltip-trigger--fill {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
}

.pf-tooltip-trigger--pinned > :first-child {
  outline: 1px solid rgba(34, 211, 238, 0.85);
  box-shadow: 0 0 14px rgba(34, 211, 238, 0.25);
}

.pf-tooltip-bubble {
  position: fixed;
  z-index: 220;
  max-width: calc(100vw - 24px);
  padding: 12px;
  border-radius: 12px;
  border: 1px solid rgba(34, 211, 238, 0.38);
  background: rgba(9, 15, 29, 0.98);
  color: #e2e8f0;
  font-size: 12px;
  line-height: 1.5;
  box-shadow: 0 14px 38px rgba(0, 0, 0, 0.88);
  backdrop-filter: blur(10px);
  pointer-events: none;
  box-sizing: border-box;
}

.pf-tooltip-bubble--pinned {
  pointer-events: auto;
  border-color: rgba(163, 230, 53, 0.65);
  box-shadow:
    0 16px 42px rgba(0, 0, 0, 0.92),
    0 0 20px rgba(163, 230, 53, 0.14);
}

.pf-tooltip-pinbar {
  float: right;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: -2px -2px 4px 10px;
}

.pf-tooltip-pin-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid rgba(163, 230, 53, 0.48);
  background: rgba(163, 230, 53, 0.14);
  color: #bef264;
  font-size: 9.5px;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  line-height: 1.3;
}

.pf-tooltip-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 19px;
  height: 19px;
  padding: 0;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: rgba(15, 23, 42, 0.95);
  color: #cbd5e1;
  font-size: 13px;
  font-weight: 800;
  line-height: 1;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease;
}

.pf-tooltip-close-btn:hover {
  border-color: rgba(244, 63, 94, 0.65);
  color: #ffffff;
}
</style>
