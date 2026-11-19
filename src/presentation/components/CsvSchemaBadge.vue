<script setup>
import { computed } from 'vue'
import { FileSpreadsheet } from 'lucide-vue-next'
import { resolveSprintCsvBadgeData } from '../../application/utils/sprintTitleFormatter.js'

const props = defineProps({
  sprint: {
    type: Object,
    default: null
  },
  audit: {
    type: Object,
    default: null
  },
  exportType: {
    type: String,
    default: ''
  },
  columnCount: {
    type: [Number, String],
    default: 0
  },
  label: {
    type: String,
    default: ''
  },
  size: {
    type: String,
    default: 'md' // 'sm' | 'md'
  }
})

const badgeData = computed(() => {
  return resolveSprintCsvBadgeData({
    sprint: props.sprint,
    audit: props.audit,
    exportType: props.exportType,
    columnCount: props.columnCount,
    label: props.label
  })
})
</script>

<template>
  <span
    v-if="badgeData"
    class="inline-flex items-center gap-1.5 rounded-full font-mono font-semibold tracking-wide transition-all shrink-0 select-none"
    :class="[
      props.size === 'sm'
        ? 'px-2.5 py-0.5 text-[11px]'
        : 'px-3 py-1 text-xs sm:text-[13px]',
      badgeData.isAllColumns
        ? 'bg-cyan-500/12 border border-cyan-400/50 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.12)]'
        : 'bg-white/10 border border-slate-300/50 text-slate-100 shadow-[0_0_10px_rgba(255,255,255,0.08)]'
    ]"
  >
    <FileSpreadsheet
      class="shrink-0"
      :class="[
        props.size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5',
        badgeData.isAllColumns ? 'text-cyan-300' : 'text-slate-300'
      ]"
    />
    <span>{{ badgeData.label }}</span>
  </span>
</template>
