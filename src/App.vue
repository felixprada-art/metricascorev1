<script setup>
/**
 * ============================================================================
 * Componente Raíz: App.vue
 * Descripción:
 *   Punto de montaje limpio para las vistas gestionadas por Vue Router. Fija el
 *   fondo base ejecutivo `#070A0F` y monta en `<body>` el micro-tooltip global
 *   `position: fixed` para las siglas `NAD` (No asignado por el Dev), evitando
 *   recortes por contenedores `overflow-auto` / `overflow-hidden`.
 * ============================================================================
 */

import { reactive, ref, onMounted, onBeforeUnmount } from 'vue'
import { RouterView } from 'vue-router'

const nadTipEl = ref(null)
const nadTooltip = reactive({
  visible: false,
  text: 'NAD: No asignado por el Dev',
  top: 0,
  left: 0
})

let activeNadTrigger = null

function hideNadTooltip() {
  if (!nadTooltip.visible && !activeNadTrigger) return
  nadTooltip.visible = false
  activeNadTrigger = null
}

function positionNadTooltip(triggerEl) {
  if (!triggerEl || typeof window === 'undefined') return
  const rect = triggerEl.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) {
    hideNadTooltip()
    return
  }

  const tipNode = nadTipEl.value
  const tipW = tipNode?.offsetWidth || 192
  const tipH = tipNode?.offsetHeight || 26
  const vw = window.innerWidth || document.documentElement.clientWidth || 1024

  let left = rect.left + rect.width / 2 - tipW / 2
  left = Math.max(12, Math.min(vw - tipW - 12, left))

  let top = rect.top - tipH - 8
  if (top < 12) {
    top = rect.bottom + 8
  }

  nadTooltip.left = Math.round(left)
  nadTooltip.top = Math.round(top)
  nadTooltip.visible = true
}

function handleDocumentMouseOver(event) {
  const target = event.target
  if (!target || typeof target.closest !== 'function') return
  const trigger = target.closest('[data-nad-tip], .nad-tip, .nc-badge')
  if (!trigger) {
    if (activeNadTrigger) hideNadTooltip()
    return
  }

  if (trigger.hasAttribute('title')) {
    trigger.removeAttribute('title')
  }

  const tipText =
    trigger.getAttribute('data-nad-tip') ||
    trigger.getAttribute('data-tip') ||
    'NAD: No asignado por el Dev'

  activeNadTrigger = trigger
  nadTooltip.text = tipText
  positionNadTooltip(trigger)
}

function handleDocumentMouseOut(event) {
  if (!activeNadTrigger) return
  const related = event.relatedTarget
  if (related && activeNadTrigger.contains(related)) return
  hideNadTooltip()
}

onMounted(() => {
  if (typeof document === 'undefined') return
  document.addEventListener('mouseover', handleDocumentMouseOver, { passive: true })
  document.addEventListener('mouseout', handleDocumentMouseOut, { passive: true })
  document.addEventListener('scroll', hideNadTooltip, { capture: true, passive: true })
  document.addEventListener('mousedown', hideNadTooltip, { capture: true, passive: true })
  window.addEventListener('resize', hideNadTooltip, { passive: true })
})

onBeforeUnmount(() => {
  if (typeof document === 'undefined') return
  document.removeEventListener('mouseover', handleDocumentMouseOver)
  document.removeEventListener('mouseout', handleDocumentMouseOut)
  document.removeEventListener('scroll', hideNadTooltip, { capture: true })
  document.removeEventListener('mousedown', hideNadTooltip, { capture: true })
  window.removeEventListener('resize', hideNadTooltip)
})
</script>

<template>
  <div class="app-root min-h-screen w-full bg-[#070A0F] text-slate-100">
    <RouterView />

    <Teleport to="body">
      <div
        ref="nadTipEl"
        role="tooltip"
        aria-hidden="true"
        class="epic-global-nad-tooltip"
        :style="{
          top: `${nadTooltip.top}px`,
          left: `${nadTooltip.left}px`,
          opacity: nadTooltip.visible ? 1 : 0,
          visibility: nadTooltip.visible ? 'visible' : 'hidden'
        }"
      >
        {{ nadTooltip.text }}
      </div>
    </Teleport>
  </div>
</template>
