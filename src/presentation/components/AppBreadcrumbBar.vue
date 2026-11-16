<script setup>
/**
 * ============================================================================
 * Componente: AppBreadcrumbBar.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Barra superior de Breadcrumbs unificada para todas las vistas. Cada elemento
 *   es una etiqueta neutra con hover cian; el último elemento (página activa) usa
 *   siempre el acento lima corporativo `#BEF264`. Incluye al extremo derecho el
 *   indicador estático de entorno y un slot para controles contextuales.
 *
 *   items: [{ label, to?, onClick?, icon?, title? }]
 * ============================================================================
 */
import { RouterLink } from 'vue-router'
import EnvironmentSafetyBadge from './EnvironmentSafetyBadge.vue'

defineProps({
  items: { type: Array, default: () => [] }
})
</script>

<template>
  <div
    class="app-breadcrumb-bar flex flex-col gap-3 border-b border-white/[0.07] pb-4 sm:flex-row sm:items-center sm:justify-between"
  >
    <nav
      aria-label="Migas de pan"
      class="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-300 sm:text-sm"
    >
      <template v-for="(item, idx) in items" :key="`${idx}-${item.label}`">
        <span
          v-if="idx > 0"
          class="select-none px-0.5 font-mono text-sm text-slate-600"
          aria-hidden="true"
          >/</span
        >

        <!-- Página activa: acento lima corporativo -->
        <span
          v-if="idx === items.length - 1"
          class="inline-flex max-w-[300px] items-center gap-1.5 truncate rounded-lg border border-[#BEF264]/45 bg-[#BEF264]/10 px-3.5 py-1.5 font-bold text-[#BEF264] shadow-[0_0_14px_rgba(190,242,100,0.18)] sm:max-w-lg"
          :title="item.title || item.label"
          aria-current="page"
        >
          <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-[#BEF264] shadow-[0_0_8px_#BEF264]" />
          <span class="truncate">{{ item.label }}</span>
        </span>

        <!-- Ancestros navegables -->
        <RouterLink
          v-else-if="item.to"
          :to="item.to"
          class="crumb-chip"
          :title="item.title || item.label"
        >
          <component :is="item.icon" v-if="item.icon" class="h-4 w-4 shrink-0 text-slate-400" />
          <span class="max-w-[220px] truncate">{{ item.label }}</span>
        </RouterLink>

        <button
          v-else-if="item.onClick"
          type="button"
          class="crumb-chip"
          :title="item.title || item.label"
          @click="item.onClick"
        >
          <component :is="item.icon" v-if="item.icon" class="h-4 w-4 shrink-0 text-slate-400" />
          <span class="max-w-[220px] truncate">{{ item.label }}</span>
        </button>

        <span v-else class="crumb-chip crumb-chip--static" :title="item.title || item.label">
          <component :is="item.icon" v-if="item.icon" class="h-4 w-4 shrink-0 text-slate-400" />
          <span class="max-w-[220px] truncate">{{ item.label }}</span>
        </span>
      </template>
    </nav>

    <div class="flex flex-wrap items-center gap-2">
      <slot />
      <EnvironmentSafetyBadge />
    </div>
  </div>
</template>

<style scoped>
.crumb-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  cursor: pointer;
  border-radius: 0.5rem;
  border: 1px solid rgba(255, 255, 255, 0.07);
  background: rgba(255, 255, 255, 0.03);
  padding: 0.375rem 0.75rem;
  color: #cbd5e1;
  transition: all 200ms ease;
}
.crumb-chip:hover {
  color: #ffffff;
  border-color: rgba(34, 211, 238, 0.7);
  box-shadow: 0 0 14px rgba(34, 211, 238, 0.35);
}
.crumb-chip--static {
  cursor: default;
}
.crumb-chip--static:hover {
  border-color: rgba(255, 255, 255, 0.07);
  box-shadow: none;
  color: #cbd5e1;
}
</style>
