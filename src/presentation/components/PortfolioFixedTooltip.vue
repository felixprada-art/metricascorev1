<script>
import { ref as createSharedTooltipRef } from 'vue'

const activeTooltipId = createSharedTooltipRef(null)
let tooltipUidCounter = 0
let mountedTooltipInstances = 0

function handleAnyScrollCloseTooltip() {
  if (activeTooltipId.value !== null) {
    activeTooltipId.value = null
  }
}

function registerGlobalScrollGuard() {
  if (typeof window === 'undefined') return
  if (mountedTooltipInstances === 0) {
    window.addEventListener('scroll', handleAnyScrollCloseTooltip, {
      capture: true,
      passive: true,
    })
  }
  mountedTooltipInstances += 1
}

function unregisterGlobalScrollGuard() {
  if (typeof window === 'undefined') return
  mountedTooltipInstances = Math.max(0, mountedTooltipInstances - 1)
  if (mountedTooltipInstances === 0) {
    window.removeEventListener('scroll', handleAnyScrollCloseTooltip, {
      capture: true,
    })
  }
}
</script>

<script setup>
/**
 * ============================================================================
 * Componente: PortfolioFixedTooltip.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Tooltip ejecutivo oscuro fijo con `Teleport to="body"`, `position: fixed`,
 *   `pointer-events: none` y control global `activeTooltipId` para garantizar
 *   máximo 1 tooltip abierto a la vez y cierre inmediato en `mouseleave`/`scroll`.
 * ============================================================================
 */

import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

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
})

const instanceId = ++tooltipUidCounter
const triggerRef = ref(null)
const tooltipRef = ref(null)
const coords = ref({ top: 0, left: 0, placement: 'top' })

const isOpen = computed(() => !props.disabled && activeTooltipId.value === instanceId)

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

async function showTooltip() {
  if (props.disabled) return
  activeTooltipId.value = instanceId
  updateTooltipPosition()
  await nextTick()
  if (activeTooltipId.value === instanceId) {
    updateTooltipPosition()
  }
}

function hideTooltip() {
  if (activeTooltipId.value === instanceId) {
    activeTooltipId.value = null
  }
}

onMounted(() => {
  registerGlobalScrollGuard()
})

onBeforeUnmount(() => {
  hideTooltip()
  unregisterGlobalScrollGuard()
})
</script>

<template>
  <span
    ref="triggerRef"
    v-bind="$attrs"
    class="pf-tooltip-trigger"
    :class="{ 'pf-tooltip-trigger--fill': fill }"
    @mouseenter="showTooltip"
    @mouseleave="hideTooltip"
    @focusin="showTooltip"
    @focusout="hideTooltip"
  >
    <slot />
  </span>

  <Teleport to="body">
    <div
      v-if="isOpen"
      ref="tooltipRef"
      role="tooltip"
      class="pf-tooltip-bubble"
      :style="{
        width: `${width}px`,
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        transform: coords.placement === 'top' ? 'translateY(-100%)' : 'none',
      }"
    >
      <slot name="content" />
    </div>
  </Teleport>
</template>

<style scoped>
.pf-tooltip-trigger {
  display: inline-flex;
  max-width: 100%;
  box-sizing: border-box;
}

.pf-tooltip-trigger--fill {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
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
</style>
