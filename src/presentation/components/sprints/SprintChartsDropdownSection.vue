<script setup>
/**
 * ============================================================================
 * Subcomponente: SprintChartsDropdownSection.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Panel Ejecutivo de 5 Gráficas Globales del Sprint (100% Nativo SVG + Tailwind).
 *   Consume exactamente la data ya procesada del Sprint, incluyendo soporte
 *   para épicas directas/huérfanas medidas en KPI y discriminando épicas contenedoras.
 *
 *   Las 5 Vistas Gráficas Principales:
 *     1. 🍩 Gráfica 1: Panorama General del Sprint (Dona Principal con tooltips interactivos hover)
 *     2. 👥 Gráfica 2: Carga y Participación por Desarrollador (alineada en paralelo con Gráfica 1)
 *     3. ⚖️ Gráfica 3: Distribución de Complejidad y Esfuerzo de Valor (con leyenda analítica inferior)
 *     4. 🛡️ Gráfica 4: Distribución de Bugs y Calidad (Segunda Torta de Soporte con ratio de resolución)
 *     5. 🏁 Gráfica 5: Avance Temporal y Estado de Cierre del Sprint (Entregables vs. Épicas Contenedoras)
 *
 *   Paleta Oscura Ejecutiva EPIC (Cian #00E5FF, Azul #0090FF, Lima #BBF900,
 *   Esmeralda #10B981, Ámbar #F59E0B, Rosa #F43F5E, Slate). Cero tonos morados.
 * ============================================================================
 */

import { ref, computed } from 'vue'
import {
  PieChart as PieIcon,
  BarChart3,
  Users,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Layers,
  Flame,
  Check,
  TrendingUp,
  Folder,
  ArrowRight,
  GitFork,
  Grid3X3,
  Info
} from 'lucide-vue-next'
import {
  normalizeComplexityLevel,
  extractIndividualActors
} from '../../../application/metrics/CoreAgileMetricsCalculatorPart1.js'
import {
  classifyClickUpTaskType,
  isProductionDeliveredStatus,
  isContainerEpicTask,
  resolveClickUpStatusDescriptor
} from '../../../domain/schema/clickupStatusVocabulary.js'

const props = defineProps({
  rows: {
    type: Array,
    default: () => []
  },
  hasRealData: {
    type: Boolean,
    default: false
  },
  isDemoActive: {
    type: Boolean,
    default: true
  },
  squadLabel: {
    type: String,
    default: 'Squad'
  }
})

// Filtro de vista ejecutiva: 'all' (Panel Completo 5 Gráficas) | 'panorama' | 'complexity' | 'quality' | 'closure'
const activeFilterView = ref('all')

// Toggle para herramientas de auditoría profunda complementaria (Pipeline y Matriz)
const showDeepAuditTools = ref(false)
const deepAuditMode = ref('pipeline') // 'pipeline' | 'matrix'

// Estados hover interactivos para tooltips avanzados en las donas SVG
const hoveredHealthSlice = ref(null)
const hoveredDevSlice = ref(null)
const hoveredQualitySlice = ref(null)
const hoveredComplexityLevel = ref(null)

// ============================================================================
// FILTRADO Y TRATAMIENTO DE ENTREGABLES (HUs y Épicas Huérfanas en KPI)
// ============================================================================
const deliverableRows = computed(() => {
  if (!Array.isArray(props.rows) || props.rows.length === 0) return []
  return props.rows.filter((r) => {
    if (!r || typeof r !== 'object') return false
    const isEpic = classifyClickUpTaskType(r).isEpic
    if (!isEpic) return true
    // Si la épica no tiene subtareas en el CSV (huérfana), se incluye como entregable medible en KPI
    const hasDescendants = Number.isFinite(r.descendantCount) && r.descendantCount > 0
    return !hasDescendants
  })
})

// Épicas contenedoras puramente estructurales (tienen subtareas en el CSV)
const containerEpicRows = computed(() => {
  if (!Array.isArray(props.rows) || props.rows.length === 0) return []
  return props.rows.filter((r) => {
    if (!r || typeof r !== 'object') return false
    const typeMeta = classifyClickUpTaskType(r)
    return typeMeta.isEpic && isContainerEpicTask(r)
  })
})

// ============================================================================
// 1. GRÁFICA 1: PANORAMA GENERAL DEL SPRINT (DONA PRINCIPAL)
// ============================================================================
const sprintHealthStats = computed(() => {
  const tasks = deliverableRows.value
  const total = tasks.length

  if (total === 0 && props.isDemoActive) {
    return {
      total: 15,
      completedCount: 10,
      completedPct: 67,
      pendingCount: 5,
      pendingPct: 33,
      items: [
        {
          key: 'completed',
          label: 'Aprobado / Entregado',
          count: 10,
          pct: 67,
          color: '#10B981',
          bg: 'bg-emerald-500',
          desc: 'Entregables verificados en producción'
        },
        {
          key: 'validation',
          label: 'En QA / Revisión MR',
          count: 2,
          pct: 13,
          color: '#00E5FF',
          bg: 'bg-[#00E5FF]',
          desc: 'Esperando validación funcional o merge'
        },
        {
          key: 'in_progress',
          label: 'En Desarrollo Activo',
          count: 2,
          pct: 13,
          color: '#F59E0B',
          bg: 'bg-amber-400',
          desc: 'En construcción por los desarrolladores'
        },
        {
          key: 'todo',
          label: 'Por Hacer / Backlog',
          count: 1,
          pct: 7,
          color: '#64748B',
          bg: 'bg-slate-500',
          desc: 'Pendiente de inicio en el ciclo'
        }
      ]
    }
  }

  let completed = 0
  let inValidation = 0
  let inProgress = 0
  let blocked = 0
  let todo = 0

  tasks.forEach((t) => {
    const rawSt = String(t['Status'] || t.status || '').trim().toLowerCase()
    if (isProductionDeliveredStatus(t) || (rawSt.includes('aprobado') && !rawSt.includes('pr'))) {
      completed++
    } else if (rawSt.includes('pr') || rawSt.includes('revis') || rawSt.includes('qa')) {
      inValidation++
    } else if (rawSt.includes('pausado') || rawSt.includes('bloqueado') || rawSt.includes('rechazado')) {
      blocked++
    } else if (rawSt.includes('progreso') || rawSt.includes('activo')) {
      inProgress++
    } else {
      todo++
    }
  })

  const calcPct = (cnt) => (total > 0 ? Math.round((cnt / total) * 100) : 0)
  const items = []

  if (completed > 0) {
    items.push({
      key: 'completed',
      label: 'Aprobado / Entregado',
      count: completed,
      pct: calcPct(completed),
      color: '#10B981',
      bg: 'bg-emerald-500',
      desc: 'Entregables aprobados y verificados'
    })
  }
  if (inValidation > 0) {
    items.push({
      key: 'validation',
      label: 'En QA / Revisión MR',
      count: inValidation,
      pct: calcPct(inValidation),
      color: '#00E5FF',
      bg: 'bg-[#00E5FF]',
      desc: 'En cola de QA o esperando merge request'
    })
  }
  if (inProgress > 0) {
    items.push({
      key: 'in_progress',
      label: 'En Desarrollo Activo',
      count: inProgress,
      pct: calcPct(inProgress),
      color: '#F59E0B',
      bg: 'bg-amber-400',
      desc: 'En desarrollo activo por el equipo'
    })
  }
  if (blocked > 0) {
    items.push({
      key: 'blocked',
      label: 'Pausado / Bloqueado',
      count: blocked,
      pct: calcPct(blocked),
      color: '#F43F5E',
      bg: 'bg-rose-500',
      desc: 'Detenido por dependencias o impedimento'
    })
  }
  if (todo > 0) {
    items.push({
      key: 'todo',
      label: 'Por Hacer / Backlog',
      count: todo,
      pct: calcPct(todo),
      color: '#64748B',
      bg: 'bg-slate-500',
      desc: 'Tareas pendientes de inicio en el ciclo'
    })
  }

  if (items.length === 0) {
    items.push({
      key: 'empty',
      label: 'Sin tareas en el sprint',
      count: 0,
      pct: 0,
      color: '#334155',
      bg: 'bg-slate-700',
      desc: 'No se encontraron entregables activos'
    })
  }

  const pending = total - completed

  return {
    total,
    completedCount: completed,
    completedPct: calcPct(completed),
    pendingCount: pending,
    pendingPct: calcPct(pending),
    items
  }
})

// Tramos SVG para Dona de Panorama General (Retrocompatibilidad)
const svgHealthSlices = computed(() => {
  const items = sprintHealthStats.value.items
  const total = sprintHealthStats.value.total || 1
  const circumference = 2 * Math.PI * 40
  let cumulativePct = 0

  return items.map((item) => {
    const share = item.count / total
    const strokeDasharray = `${(share * circumference).toFixed(2)} ${circumference.toFixed(2)}`
    const strokeDashoffset = `-${(cumulativePct * circumference).toFixed(2)}`
    cumulativePct += share
    return {
      ...item,
      strokeDasharray,
      strokeDashoffset
    }
  })
})

// Sectores Polares de la Dona Imponente para Panorama General
const donutHealthSlices = computed(() => {
  const items = sprintHealthStats.value.items
  const total = sprintHealthStats.value.total || 1
  const cx = 100
  const cy = 100
  const innerR = 54
  const outerR = 84
  let currentAngle = -Math.PI / 2 // 12 en punto (-90 deg)

  return items.map((item) => {
    const share = total > 0 ? item.count / total : 0
    const angleSpan = share * (2 * Math.PI)
    const startAngle = currentAngle
    const endAngle = currentAngle + angleSpan
    const midAngle = startAngle + angleSpan / 2
    currentAngle = endAngle

    let path = ''
    if (angleSpan >= 2 * Math.PI - 0.001) {
      path = `M ${cx} ${cy - outerR} A ${outerR} ${outerR} 0 1 1 ${cx} ${cy + outerR} A ${outerR} ${outerR} 0 1 1 ${cx} ${cy - outerR} M ${cx} ${cy - innerR} A ${innerR} ${innerR} 0 1 0 ${cx} ${cy + innerR} A ${innerR} ${innerR} 0 1 0 ${cx} ${cy - innerR} Z`
    } else if (angleSpan > 0.001) {
      const x1 = cx + outerR * Math.cos(startAngle)
      const y1 = cy + outerR * Math.sin(startAngle)
      const x2 = cx + outerR * Math.cos(endAngle)
      const y2 = cy + outerR * Math.sin(endAngle)
      const x3 = cx + innerR * Math.cos(endAngle)
      const y3 = cy + innerR * Math.sin(endAngle)
      const x4 = cx + innerR * Math.cos(startAngle)
      const y4 = cy + innerR * Math.sin(startAngle)
      const largeArc = angleSpan > Math.PI ? 1 : 0

      path = `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`
    }

    const popX = Math.round(Math.cos(midAngle) * 5)
    const popY = Math.round(Math.sin(midAngle) * 5)

    return {
      ...item,
      share,
      startAngle,
      endAngle,
      midAngle,
      path,
      popX,
      popY
    }
  })
})

// ============================================================================
// 2. GRÁFICA 2: CARGA Y PARTICIPACIÓN POR DESARROLLADOR
// ============================================================================
const developerParticipation = computed(() => {
  const tasks = deliverableRows.value
  const totalSprintTasks = tasks.length || (props.isDemoActive ? 15 : 1)
  const devMap = new Map()

  tasks.forEach((t) => {
    const rawAssignees = t['Assignee'] || t.assignee || t['Personas asignadas']
    const assignees = extractIndividualActors(rawAssignees)
    const isCompleted =
      isProductionDeliveredStatus(t) ||
      String(t['Status'] || t.status || '').toLowerCase().includes('aprobado')

    assignees.forEach((name) => {
      if (!devMap.has(name)) {
        devMap.set(name, {
          name,
          completed: 0,
          pending: 0,
          total: 0
        })
      }
      const entry = devMap.get(name)
      if (isCompleted) entry.completed++
      else entry.pending++
      entry.total++
    })
  })

  if (devMap.size === 0 && props.isDemoActive) {
    return [
      { name: 'Daniel Berbesi', total: 6, completed: 5, pending: 1, pct: 40, completedPct: 83 },
      { name: 'Heyzel Moncada', total: 5, completed: 4, pending: 1, pct: 33, completedPct: 80 },
      { name: 'Mariannys Calzadilla', total: 2, completed: 1, pending: 1, pct: 13, completedPct: 50 },
      { name: 'Luis Alejandro García', total: 2, completed: 0, pending: 2, pct: 13, completedPct: 0 }
    ]
  }

  return Array.from(devMap.values())
    .map((d) => ({
      ...d,
      pct: totalSprintTasks > 0 ? Math.round((d.total / totalSprintTasks) * 100) : 0,
      completedPct: d.total > 0 ? Math.round((d.completed / d.total) * 100) : 0
    }))
    .sort((a, b) => b.total - a.total)
})

// Paleta cromática Cyberpunk para Desarrolladores
const devColorsPalette = [
  '#00E5FF', // Cyan
  '#A855F7', // Purple
  '#EC4899', // Pink
  '#3B82F6', // Blue
  '#10B981', // Emerald
  '#F59E0B', // Amber
  '#6366F1', // Indigo
  '#14B8A6', // Teal
  '#F43F5E', // Rose
  '#84CC16', // Lime
  '#EAB308', // Yellow
  '#38BDF8'  // Light blue
]

// Tramos SVG polares para Torta / Dona de Carga por Desarrollador (Tasks by Assignee)
const devPieSlices = computed(() => {
  const devs = developerParticipation.value
  const total = devs.reduce((acc, d) => acc + d.total, 0) || 1
  const cx = 100
  const cy = 100
  const innerR = 52
  const outerR = 84
  let currentAngle = -Math.PI / 2

  return devs.map((dev, idx) => {
    const isUnassigned = dev.name.toLowerCase().includes('sin asignar') || dev.name.toLowerCase().includes('unassigned')
    const color = isUnassigned ? '#64748B' : devColorsPalette[idx % devColorsPalette.length]
    const share = dev.total / total
    const angleSpan = share * (2 * Math.PI)
    const startAngle = currentAngle
    const endAngle = currentAngle + angleSpan
    const midAngle = startAngle + angleSpan / 2
    currentAngle = endAngle

    let path = ''
    if (angleSpan >= 2 * Math.PI - 0.001) {
      path = `M ${cx} ${cy - outerR} A ${outerR} ${outerR} 0 1 1 ${cx} ${cy + outerR} A ${outerR} ${outerR} 0 1 1 ${cx} ${cy - outerR} M ${cx} ${cy - innerR} A ${innerR} ${innerR} 0 1 0 ${cx} ${cy + innerR} A ${innerR} ${innerR} 0 1 0 ${cx} ${cy - innerR} Z`
    } else if (angleSpan > 0.001) {
      const x1 = cx + outerR * Math.cos(startAngle)
      const y1 = cy + outerR * Math.sin(startAngle)
      const x2 = cx + outerR * Math.cos(endAngle)
      const y2 = cy + outerR * Math.sin(endAngle)
      const x3 = cx + innerR * Math.cos(endAngle)
      const y3 = cy + innerR * Math.sin(endAngle)
      const x4 = cx + innerR * Math.cos(startAngle)
      const y4 = cy + innerR * Math.sin(startAngle)
      const largeArc = angleSpan > Math.PI ? 1 : 0

      path = `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`
    }

    const popX = Math.round(Math.cos(midAngle) * 5)
    const popY = Math.round(Math.sin(midAngle) * 5)

    return {
      ...dev,
      color,
      share,
      startAngle,
      endAngle,
      midAngle,
      path,
      popX,
      popY
    }
  })
})

// ============================================================================
// 3. GRÁFICA 3: DISTRIBUCIÓN DE COMPLEJIDAD Y ESFUERZO DE VALOR
// ============================================================================
const complexityStats = computed(() => {
  const tasks = deliverableRows.value
  const total = tasks.length

  const counts = {
    Alta: 0,
    Media: 0,
    Baja: 0,
    'Sin especificar': 0
  }

  // Desglose analítico detallado para la leyenda inferior
  const detailedBreakdown = {
    Alta: { count: 0, weightMultiplier: 3, weightLabel: 'Alto Impacto', approved: 0, inValidation: 0, inProgress: 0, todo: 0, devs: new Map() },
    Media: { count: 0, weightMultiplier: 2, weightLabel: 'Impacto Medio', approved: 0, inValidation: 0, inProgress: 0, todo: 0, devs: new Map() },
    Baja: { count: 0, weightMultiplier: 1, weightLabel: 'Rápida Resolución', approved: 0, inValidation: 0, inProgress: 0, todo: 0, devs: new Map() },
    'Sin especificar': { count: 0, weightMultiplier: 0.5, weightLabel: 'Por Ponderar', approved: 0, inValidation: 0, inProgress: 0, todo: 0, devs: new Map() }
  }

  tasks.forEach((t) => {
    const raw =
      t['Complejidad (drop down)'] ||
      t['Complejidad'] ||
      t.complexity ||
      t['complejidad']
    const c = normalizeComplexityLevel(raw)
    const key = c === 'Crítica' ? 'Alta' : (counts[c] !== undefined ? c : 'Sin especificar')
    counts[key]++

    const targetDetail = detailedBreakdown[key]
    targetDetail.count++

    const rawSt = String(t['Status'] || t.status || '').trim().toLowerCase()
    if (isProductionDeliveredStatus(t) || (rawSt.includes('aprobado') && !rawSt.includes('pr'))) {
      targetDetail.approved++
    } else if (rawSt.includes('pr') || rawSt.includes('revis') || rawSt.includes('qa')) {
      targetDetail.inValidation++
    } else if (rawSt.includes('progreso') || rawSt.includes('activo') || rawSt.includes('pausado') || rawSt.includes('bloqueado')) {
      targetDetail.inProgress++
    } else {
      targetDetail.todo++
    }

    const assignees = extractIndividualActors(t['Assignee'] || t.assignee || t['Personas asignadas'])
    assignees.forEach((dev) => {
      targetDetail.devs.set(dev, (targetDetail.devs.get(dev) || 0) + 1)
    })
  })

  // Modo demo
  if (total === 0 && props.isDemoActive) {
    return {
      total: 15,
      items: [
        { key: 'Alta', label: 'Alta Complejidad', count: 4, pct: 27, color: '#F43F5E', bg: 'bg-[#F43F5E]', weightLabel: 'Esfuerzo 3x (Crítico)', approved: 2, inValidation: 1, inProgress: 1, todo: 0, devsFormatted: 'Daniel B. (2), Luis A. (2)' },
        { key: 'Media', label: 'Media Complejidad', count: 6, pct: 40, color: '#00E5FF', bg: 'bg-[#00E5FF]', weightLabel: 'Esfuerzo 2x (Estándar)', approved: 4, inValidation: 1, inProgress: 1, todo: 0, devsFormatted: 'Heyzel M. (3), Daniel B. (3)' },
        { key: 'Baja', label: 'Baja Complejidad', count: 4, pct: 27, color: '#10B981', bg: 'bg-[#10B981]', weightLabel: 'Esfuerzo 1x (Ágil)', approved: 4, inValidation: 0, inProgress: 0, todo: 0, devsFormatted: 'Heyzel M. (2), Daniel B. (1), Mariannys C. (1)' },
        { key: 'Sin especificar', label: 'Sin Especificar', count: 1, pct: 6, color: '#64748B', bg: 'bg-slate-500', weightLabel: 'Sin Clasificar', approved: 0, inValidation: 0, inProgress: 0, todo: 1, devsFormatted: 'Mariannys C. (1)' }
      ]
    }
  }

  const calcPct = (cnt) => (total > 0 ? Math.round((cnt / total) * 100) : 0)

  const items = [
    {
      key: 'Alta',
      label: 'Alta Complejidad',
      count: counts.Alta,
      pct: calcPct(counts.Alta),
      color: '#F43F5E',
      bg: 'bg-[#F43F5E]',
      weightLabel: 'Esfuerzo 3x (Crítico)',
      approved: detailedBreakdown.Alta.approved,
      inValidation: detailedBreakdown.Alta.inValidation,
      inProgress: detailedBreakdown.Alta.inProgress,
      todo: detailedBreakdown.Alta.todo,
      devsFormatted: Array.from(detailedBreakdown.Alta.devs.entries()).map(([k, v]) => `${k} (${v})`).join(', ') || 'Sin asignados'
    },
    {
      key: 'Media',
      label: 'Media Complejidad',
      count: counts.Media,
      pct: calcPct(counts.Media),
      color: '#00E5FF',
      bg: 'bg-[#00E5FF]',
      weightLabel: 'Esfuerzo 2x (Estándar)',
      approved: detailedBreakdown.Media.approved,
      inValidation: detailedBreakdown.Media.inValidation,
      inProgress: detailedBreakdown.Media.inProgress,
      todo: detailedBreakdown.Media.todo,
      devsFormatted: Array.from(detailedBreakdown.Media.devs.entries()).map(([k, v]) => `${k} (${v})`).join(', ') || 'Sin asignados'
    },
    {
      key: 'Baja',
      label: 'Baja Complejidad',
      count: counts.Baja,
      pct: calcPct(counts.Baja),
      color: '#10B981',
      bg: 'bg-[#10B981]',
      weightLabel: 'Esfuerzo 1x (Ágil)',
      approved: detailedBreakdown.Baja.approved,
      inValidation: detailedBreakdown.Baja.inValidation,
      inProgress: detailedBreakdown.Baja.inProgress,
      todo: detailedBreakdown.Baja.todo,
      devsFormatted: Array.from(detailedBreakdown.Baja.devs.entries()).map(([k, v]) => `${k} (${v})`).join(', ') || 'Sin asignados'
    },
    {
      key: 'Sin especificar',
      label: 'Sin Especificar',
      count: counts['Sin especificar'],
      pct: calcPct(counts['Sin especificar']),
      color: '#64748B',
      bg: 'bg-slate-500',
      weightLabel: 'Sin Clasificar',
      approved: detailedBreakdown['Sin especificar'].approved,
      inValidation: detailedBreakdown['Sin especificar'].inValidation,
      inProgress: detailedBreakdown['Sin especificar'].inProgress,
      todo: detailedBreakdown['Sin especificar'].todo,
      devsFormatted: Array.from(detailedBreakdown['Sin especificar'].devs.entries()).map(([k, v]) => `${k} (${v})`).join(', ') || 'Sin asignados'
    }
  ]

  return { total, items }
})

// ============================================================================
// 4. GRÁFICA 4: DISTRIBUCIÓN DE BUGS Y CALIDAD (SEGUNDA TORTA DE SOPORTE)
// ============================================================================
const bugQualityStats = computed(() => {
  const safeRows = Array.isArray(props.rows) ? props.rows : []
  const total = safeRows.length

  if (total === 0 && props.isDemoActive) {
    return {
      total: 71,
      huCount: 12,
      resolvedBugsCount: 28,
      openBugsCount: 20,
      totalBugs: 48,
      bugResolutionRate: 58,
      items: [
        { label: 'Historias de Usuario (HUs)', count: 12, pct: 17, color: '#00E5FF', bg: 'bg-[#00E5FF]', desc: 'Funcionalidad de valor entregada' },
        { label: 'Bugs Resueltos en QA', count: 28, pct: 39, color: '#10B981', bg: 'bg-emerald-500', desc: 'Incidencias resueltas y verificadas' },
        { label: 'Bugs Abiertos / En QA', count: 20, pct: 28, color: '#F43F5E', bg: 'bg-rose-500', desc: 'Defectos activos pendientes de cierre' },
        { label: 'Épicas / Tareas de Estructura', count: 11, pct: 16, color: '#0090FF', bg: 'bg-[#0090FF]', desc: 'Contenedores y tareas generales' }
      ]
    }
  }

  let huCount = 0
  let resolvedBugs = 0
  let openBugs = 0
  let epicCount = 0
  let generalTasks = 0

  safeRows.forEach((r) => {
    const typeMeta = classifyClickUpTaskType(r)
    const isClosed =
      isProductionDeliveredStatus(r) ||
      String(r['Status'] || r.status || '').toLowerCase().includes('aprobado')

    if (typeMeta.isBug) {
      if (isClosed) resolvedBugs++
      else openBugs++
    } else if (typeMeta.isUserStory) {
      huCount++
    } else if (typeMeta.isEpic) {
      epicCount++
    } else {
      generalTasks++
    }
  })

  const totalBugs = resolvedBugs + openBugs
  const bugResolutionRate = totalBugs > 0 ? Math.round((resolvedBugs / totalBugs) * 100) : 100
  const calcPct = (cnt) => (total > 0 ? Math.round((cnt / total) * 100) : 0)

  const items = [
    { label: 'Historias de Usuario (HUs)', count: huCount, pct: calcPct(huCount), color: '#00E5FF', bg: 'bg-[#00E5FF]', desc: 'Entregables funcionales del ciclo' },
    { label: 'Bugs Aprobados en QA', count: resolvedBugs, pct: calcPct(resolvedBugs), color: '#10B981', bg: 'bg-emerald-500', desc: 'Bugs corregidos y aprobados en QA' },
    { label: 'Bugs Abiertos / En QA', count: openBugs, pct: calcPct(openBugs), color: '#F43F5E', bg: 'bg-rose-500', desc: 'Incidencias activas pendientes' }
  ]

  if (epicCount > 0) {
    items.push({ label: 'Épicas Contenedoras', count: epicCount, pct: calcPct(epicCount), color: '#0090FF', bg: 'bg-[#0090FF]', desc: 'Hitos estructurales organizadores' })
  }
  if (generalTasks > 0) {
    items.push({ label: 'Tareas Técnicas / Soporte', count: generalTasks, pct: calcPct(generalTasks), color: '#BBF900', bg: 'bg-[#BBF900]', desc: 'Configuraciones y mantenimiento' })
  }

  return {
    total,
    huCount,
    resolvedBugsCount: resolvedBugs,
    openBugsCount: openBugs,
    totalBugs,
    bugResolutionRate,
    items
  }
})

// Tramos SVG para Dona de Calidad
const svgQualitySlices = computed(() => {
  const items = bugQualityStats.value.items
  const total = bugQualityStats.value.total || 1
  const circumference = 2 * Math.PI * 40
  let cumulativePct = 0

  return items.map((item) => {
    const share = item.count / total
    const strokeDasharray = `${(share * circumference).toFixed(2)} ${circumference.toFixed(2)}`
    const strokeDashoffset = `-${(cumulativePct * circumference).toFixed(2)}`
    cumulativePct += share
    return {
      ...item,
      strokeDasharray,
      strokeDashoffset
    }
  })
})

// ============================================================================
// 5. GRÁFICA 5: AVANCE TEMPORAL O ESTADO DE CIERRE DEL SPRINT
// ============================================================================
const sprintClosureStats = computed(() => {
  const deliverables = deliverableRows.value
  const containerEpics = containerEpicRows.value

  let deliverablesCompleted = 0
  deliverables.forEach((r) => {
    if (isProductionDeliveredStatus(r) || String(r['Status'] || r.status || '').toLowerCase().includes('aprobado')) {
      deliverablesCompleted++
    }
  })

  const deliverablesTotal = deliverables.length || (props.isDemoActive ? 15 : 0)
  const deliverablesDone = deliverables.length > 0 ? deliverablesCompleted : (props.isDemoActive ? 10 : 0)
  const deliverablesPending = deliverablesTotal - deliverablesDone
  const deliverablesPct = deliverablesTotal > 0 ? Math.round((deliverablesDone / deliverablesTotal) * 100) : 0

  let containerEpicsCompleted = 0
  containerEpics.forEach((r) => {
    if (isProductionDeliveredStatus(r) || String(r['Status'] || r.status || '').toLowerCase().includes('aprobado')) {
      containerEpicsCompleted++
    }
  })

  const containerEpicsTotal = containerEpics.length || (props.isDemoActive ? 2 : 0)
  const containerEpicsDone = containerEpics.length > 0 ? containerEpicsCompleted : 0
  const containerEpicsPending = containerEpicsTotal - containerEpicsDone
  const containerEpicsPct = containerEpicsTotal > 0 ? Math.round((containerEpicsDone / containerEpicsTotal) * 100) : 0

  return {
    globalProgressPct: deliverablesPct,
    deliverablesTotal,
    deliverablesDone,
    deliverablesPending,
    deliverablesPct,
    containerEpicsTotal,
    containerEpicsDone,
    containerEpicsPending,
    containerEpicsPct,
    isFullyClosed: deliverablesPct === 100 && deliverablesTotal > 0
  }
})

// ============================================================================
// AUDITORÍA PROFUNDA COMPLEMENTARIA (Pipeline de 6 etapas y Matriz de Esfuerzo)
// ============================================================================
const flowPipelineStages = computed(() => {
  const tasks = deliverableRows.value
  const stages = [
    { id: '1', key: 'por_hacer', name: 'POR HACER', Alta: 0, Media: 0, Baja: 0, other: 0, total: 0, color: '#64748B' },
    { id: '2', key: 'activo', name: 'EN PROGRESO', Alta: 0, Media: 0, Baja: 0, other: 0, total: 0, color: '#F59E0B' },
    { id: '3', key: 'revision', name: 'EN REVISIÓN', Alta: 0, Media: 0, Baja: 0, other: 0, total: 0, color: '#00E5FF' },
    { id: '4', key: 'pr_aprobado', name: 'PR APROBADO', Alta: 0, Media: 0, Baja: 0, other: 0, total: 0, color: '#3B82F6' },
    { id: '5', key: 'qa', name: 'EN QA', Alta: 0, Media: 0, Baja: 0, other: 0, total: 0, color: '#06B6D4' },
    { id: '6', key: 'aprobado', name: 'APROBADO', Alta: 0, Media: 0, Baja: 0, other: 0, total: 0, color: '#10B981' }
  ]

  tasks.forEach((t) => {
    const rawSt = String(t['Status'] || t.status || '').trim().toLowerCase()
    const rawComp = t['Complejidad (drop down)'] || t['Complejidad'] || t.complexity || t['complejidad']
    const c = normalizeComplexityLevel(rawComp)
    const compKey = c === 'Crítica' ? 'Alta' : c

    let targetStage = stages[0]
    if (rawSt.includes('aprobado') && !rawSt.includes('pr')) targetStage = stages[5]
    else if (rawSt.includes('pr')) targetStage = stages[3]
    else if (rawSt.includes('revis')) targetStage = stages[2]
    else if (rawSt.includes('qa')) targetStage = stages[4]
    else if (rawSt.includes('progreso') || rawSt.includes('activo') || rawSt.includes('pausado') || rawSt.includes('bloqueado') || rawSt.includes('rechazado')) targetStage = stages[1]

    if (targetStage[compKey] !== undefined) {
      targetStage[compKey]++
    } else {
      targetStage.other++
    }
    targetStage.total++
  })

  if (tasks.length === 0 && props.isDemoActive) {
    return [
      { id: '1', key: 'por_hacer', name: 'POR HACER', Alta: 0, Media: 0, Baja: 0, other: 0, total: 0, color: '#64748B' },
      { id: '2', key: 'activo', name: 'EN PROGRESO', Alta: 0, Media: 0, Baja: 0, other: 0, total: 0, color: '#F59E0B' },
      { id: '3', key: 'revision', name: 'EN REVISIÓN', Alta: 1, Media: 1, Baja: 0, other: 0, total: 2, color: '#00E5FF' },
      { id: '4', key: 'pr_aprobado', name: 'PR APROBADO', Alta: 1, Media: 1, Baja: 0, other: 0, total: 2, color: '#3B82F6' },
      { id: '5', key: 'qa', name: 'EN QA', Alta: 0, Media: 0, Baja: 1, other: 0, total: 1, color: '#06B6D4' },
      { id: '6', key: 'aprobado', name: 'APROBADO', Alta: 2, Media: 4, Baja: 4, other: 0, total: 10, color: '#10B981' }
    ]
  }

  return stages
})
</script>

<template>
  <div class="space-y-6">
    <!-- ================================================================== -->
    <!-- BARRA SUPERIOR EJECUTIVA: SELECTOR DE VISTAS Y ORIGEN DE DATOS     -->
    <!-- ================================================================== -->
    <div class="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
      <div class="flex flex-wrap items-center gap-1.5 p-1 rounded-xl border border-white/10 bg-black/40 backdrop-blur-md">
        <!-- Tab 1: Panel Completo (5 Gráficas) -->
        <button
          type="button"
          @click="activeFilterView = 'all'"
          :class="[
            activeFilterView === 'all'
              ? 'bg-[#0090FF]/25 text-white border border-[#0090FF]/60 shadow-[0_0_16px_rgba(0,144,255,0.4)] font-bold'
              : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
          ]"
          class="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-mono transition-all duration-200 cursor-pointer"
        >
          <PieIcon class="h-3.5 w-3.5 text-[#00E5FF]" />
          <span>🌟 Panel Completo (5 Gráficas)</span>
        </button>

        <!-- Tab 2: Panorama & Devs -->
        <button
          type="button"
          @click="activeFilterView = 'panorama'"
          :class="[
            activeFilterView === 'panorama'
              ? 'bg-[#00E5FF]/20 text-[#00E5FF] border border-[#00E5FF]/50 shadow-[0_0_14px_rgba(0,229,255,0.3)] font-bold'
              : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
          ]"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono transition-all duration-200 cursor-pointer"
        >
          <Users class="h-3.5 w-3.5" />
          <span>1. Panorama & Carga Dev</span>
        </button>

        <!-- Tab 3: Complejidad y Valor -->
        <button
          type="button"
          @click="activeFilterView = 'complexity'"
          :class="[
            activeFilterView === 'complexity'
              ? 'bg-[#BBF900]/20 text-[#BBF900] border border-[#BBF900]/50 shadow-[0_0_14px_rgba(187,249,0,0.3)] font-bold'
              : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
          ]"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono transition-all duration-200 cursor-pointer"
        >
          <Flame class="h-3.5 w-3.5" />
          <span>2. Complejidad & Esfuerzo</span>
        </button>

        <!-- Tab 4: Bugs y Calidad -->
        <button
          type="button"
          @click="activeFilterView = 'quality'"
          :class="[
            activeFilterView === 'quality'
              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/50 shadow-[0_0_14px_rgba(244,63,94,0.3)] font-bold'
              : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
          ]"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono transition-all duration-200 cursor-pointer"
        >
          <ShieldCheck class="h-3.5 w-3.5" />
          <span>3. Calidad & Bugs</span>
        </button>

        <!-- Tab 5: Cierre del Sprint -->
        <button
          type="button"
          @click="activeFilterView = 'closure'"
          :class="[
            activeFilterView === 'closure'
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 shadow-[0_0_14px_rgba(16,185,129,0.3)] font-bold'
              : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
          ]"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono transition-all duration-200 cursor-pointer"
        >
          <TrendingUp class="h-3.5 w-3.5" />
          <span>4. Cierre & Épicas</span>
        </button>
      </div>

      <!-- Pill informativo de origen de datos y botón de auditoría profunda -->
      <div class="flex items-center gap-3">
        <button
          type="button"
          @click="showDeepAuditTools = !showDeepAuditTools"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/10 bg-white/[0.04] text-xs font-mono text-slate-300 hover:text-[#00E5FF] hover:border-[#00E5FF]/50 transition-all cursor-pointer"
          :title="showDeepAuditTools ? 'Ocultar Pipeline/Matriz' : 'Ver Pipeline de 6 etapas y Matriz detallada'"
        >
          <GitFork class="h-3.5 w-3.5 text-cyan-400" />
          <span>{{ showDeepAuditTools ? 'Cerrar Auditoría Profunda' : 'Auditoría Etapas' }}</span>
        </button>

        <div class="flex items-center gap-2 text-xs font-mono text-slate-400">
          <span class="h-2 w-2 rounded-full" :class="hasRealData ? 'bg-[#BBF900] animate-pulse' : 'bg-slate-500'" />
          <span class="font-bold text-white">{{ hasRealData ? `${deliverableRows.length} Entregables Medidos` : 'Modo Demostrativo' }}</span>
        </div>
      </div>
    </div>

    <!-- ================================================================== -->
    <!-- AUDITORÍA PROFUNDA COMPLEMENTARIA (Colapsable: Pipeline 6 etapas)   -->
    <!-- ================================================================== -->
    <div v-if="showDeepAuditTools" class="rounded-2xl border border-cyan-500/30 bg-[#12161f]/95 p-5 shadow-2xl backdrop-blur-xl space-y-4">
      <div class="flex items-center justify-between border-b border-white/10 pb-3">
        <div class="flex items-center gap-2">
          <GitFork class="h-4 w-4 text-[#00E5FF]" />
          <h4 class="text-sm font-bold text-white tracking-tight">
            Pipeline de Flujo Operativo Oficial ClickUp (6 Etapas)
          </h4>
        </div>
        <span class="text-xs font-mono text-cyan-300">Auditoría Estructural de Ciclo</span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div
          v-for="(stage, idx) in flowPipelineStages"
          :key="stage.id"
          class="rounded-xl border border-white/10 bg-slate-900/80 p-3.5 flex flex-col justify-between"
        >
          <span
            class="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase tracking-wider border w-fit"
            :style="{ color: stage.color, borderColor: `${stage.color}40`, backgroundColor: `${stage.color}15` }"
          >
            0{{ idx + 1 }} · {{ stage.name }}
          </span>
          <div class="my-2">
            <span class="font-mono text-2xl font-black text-white block">{{ stage.total }}</span>
            <span class="text-[10px] text-slate-400 uppercase font-mono">{{ stage.total === 1 ? 'entregable' : 'entregables' }}</span>
          </div>
          <div class="pt-2 border-t border-white/5 space-y-1 text-[10px] font-mono">
            <div class="flex justify-between text-rose-400"><span>Alta:</span><strong>{{ stage.Alta }}</strong></div>
            <div class="flex justify-between text-[#00E5FF]"><span>Media:</span><strong>{{ stage.Media }}</strong></div>
            <div class="flex justify-between text-emerald-400"><span>Baja:</span><strong>{{ stage.Baja }}</strong></div>
          </div>
        </div>
      </div>
    </div>

    <!-- ================================================================== -->
    <!-- NIVEL 1: GRÁFICAS 1 Y 2 EN PARALELO (PANORAMA GENERAL & CARGA DEV) -->
    <!-- ================================================================== -->
    <div
      v-if="activeFilterView === 'all' || activeFilterView === 'panorama'"
      class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch"
    >
      <!-- ================================================================ -->
      <!-- GRÁFICA 1: PANORAMA GENERAL DEL SPRINT (DONA PRINCIPAL CON HOVER)-->
      <!-- ================================================================ -->
      <article class="lg:col-span-5 rounded-2xl border border-white/10 bg-[#171a22]/90 p-5 sm:p-6 shadow-2xl backdrop-blur-xl flex flex-col justify-between relative">
        <header class="mb-4">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2.5">
              <span class="p-2 rounded-xl bg-[#0090FF]/15 border border-[#0090FF]/40 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.3)]">
                <PieIcon class="h-4 w-4" />
              </span>
              <div>
                <h4 class="text-base font-bold text-white tracking-tight">
                  1. Panorama General del Sprint
                </h4>
                <p class="text-xs text-slate-400">
                  Salud global y estado de los entregables medidos
                </p>
              </div>
            </div>
            <span class="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-mono font-bold text-emerald-400">
              {{ sprintHealthStats.completedPct }}% Éxito
            </span>
          </div>
        </header>

        <!-- Contenedor de la Dona Imponente Central -->
        <div class="flex justify-center items-center py-2 relative">
          <div class="relative w-56 h-56 flex items-center justify-center">
            <svg class="w-full h-full select-none" viewBox="0 0 200 200">
              <!-- Círculo base de fondo sutil -->
              <circle
                cx="100"
                cy="100"
                r="69"
                fill="none"
                stroke="#1e293b"
                stroke-width="30"
                opacity="0.4"
              />
              <!-- Sectores SVG con Hover Interactivo Pop-out -->
              <path
                v-for="(slice, sIdx) in donutHealthSlices"
                :key="'slice-path-' + sIdx"
                v-show="slice.count > 0 && slice.path"
                :d="slice.path"
                :fill="slice.color"
                stroke="#171a22"
                stroke-width="2.5"
                class="polar-slice cursor-pointer"
                :class="hoveredHealthSlice && hoveredHealthSlice.key !== slice.key ? 'opacity-35' : 'opacity-100'"
                :style="hoveredHealthSlice?.key === slice.key ? {
                  transform: `translate(${slice.popX}px, ${slice.popY}px)`,
                  filter: `drop-shadow(0 0 10px ${slice.color}99)`
                } : {}"
                @mouseenter="hoveredHealthSlice = slice"
                @mouseleave="hoveredHealthSlice = null"
              />
            </svg>

            <!-- Centro dinámico de la Dona con dimensiones estables y crossfade -->
            <div class="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div class="w-28 h-28 flex flex-col items-center justify-center text-center overflow-hidden">
                <transition name="fade" mode="out-in">
                  <div
                    v-if="hoveredHealthSlice"
                    :key="hoveredHealthSlice.key"
                    class="w-full flex flex-col items-center justify-center text-center select-none"
                  >
                    <span
                      class="font-mono text-3xl font-black tracking-tight flex items-center justify-center h-8"
                      :style="{ color: hoveredHealthSlice.color }"
                    >
                      {{ hoveredHealthSlice.count }}
                    </span>
                    <span class="text-[10px] font-bold font-mono tracking-wider uppercase text-white truncate max-w-[105px] h-4 flex items-center justify-center">
                      {{ hoveredHealthSlice.label }}
                    </span>
                    <span class="text-[10px] font-mono text-slate-400 h-4 flex items-center justify-center">
                      {{ hoveredHealthSlice.pct }}% del Sprint
                    </span>
                  </div>
                  <div
                    v-else
                    key="default-health-state"
                    class="w-full flex flex-col items-center justify-center text-center select-none"
                  >
                    <span class="font-mono text-3xl font-black text-white tracking-tight flex items-center justify-center h-8">
                      {{ sprintHealthStats.total }}
                    </span>
                    <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono h-4 flex items-center justify-center">
                      HUs Totales
                    </span>
                    <span class="text-[10px] font-mono font-bold text-emerald-400 h-4 flex items-center justify-center">
                      {{ sprintHealthStats.completedPct }}% Éxito
                    </span>
                  </div>
                </transition>
              </div>
            </div>
          </div>
        </div>

        <!-- Desglose Ejecutivo de Estados con Micro-Barras de Progreso -->
        <div class="space-y-2 mt-4 flex-1 flex flex-col justify-center">
          <div
            v-for="item in sprintHealthStats.items"
            :key="item.key"
            @mouseenter="hoveredHealthSlice = item"
            @mouseleave="hoveredHealthSlice = null"
            class="rounded-xl border p-2.5 sm:p-3 transition-all duration-200 cursor-pointer"
            :class="hoveredHealthSlice?.key === item.key
              ? 'bg-white/10 border-white/20 shadow-[0_0_15px_rgba(0,0,0,0.5)] scale-[1.01]'
              : 'bg-slate-900/60 border-white/5 hover:border-white/15 hover:bg-slate-900/80'"
          >
            <!-- Fila Superior: Nombre del Estado y Métrica Principal -->
            <div class="flex items-center justify-between text-xs font-mono">
              <div class="flex items-center gap-2">
                <span
                  class="h-2.5 w-2.5 rounded-full shrink-0 transition-transform duration-200"
                  :class="hoveredHealthSlice?.key === item.key ? 'scale-125' : ''"
                  :style="{ backgroundColor: item.color, boxShadow: `0 0 8px ${item.color}88` }"
                />
                <span class="font-bold text-white tracking-tight">{{ item.label }}</span>
              </div>
              <div class="flex items-center gap-1.5 font-mono">
                <span class="font-black text-sm" :style="{ color: item.color }">{{ item.count }}</span>
                <span class="text-slate-400 text-[11px]">HUs</span>
                <span
                  class="px-1.5 py-0.5 rounded text-[10px] font-bold"
                  :style="{ backgroundColor: `${item.color}20`, color: item.color }"
                >
                  {{ item.pct }}%
                </span>
              </div>
            </div>

            <!-- Micro-Barra de Progreso Proporcional -->
            <div class="h-1.5 w-full rounded-full bg-slate-800/90 overflow-hidden mt-2 relative">
              <div
                class="h-full rounded-full transition-all duration-500"
                :style="{
                  width: `${item.pct}%`,
                  backgroundColor: item.color,
                  boxShadow: hoveredHealthSlice?.key === item.key ? `0 0 8px ${item.color}` : 'none'
                }"
              />
            </div>

            <!-- Fila Inferior: Contexto / Descripción -->
            <div class="flex items-center justify-between mt-1.5 text-[10px] font-mono text-slate-400">
              <span class="truncate max-w-[260px]">{{ item.desc }}</span>
              <span v-if="item.key === 'delivered'" class="text-emerald-400 font-bold shrink-0">Completadas</span>
              <span v-else-if="item.key === 'qa'" class="text-[#00E5FF] font-bold shrink-0">En Validación</span>
              <span v-else-if="item.key === 'blocked'" class="text-rose-400 font-bold shrink-0">Impedimento</span>
              <span v-else class="text-slate-400 shrink-0">Pendiente</span>
            </div>
          </div>
        </div>

        <!-- Footer Resumen Consolidado -->
        <footer class="mt-4 pt-3 border-t border-white/5 flex items-center justify-between text-xs font-mono text-slate-400">
          <span>Salud de Entrega Global</span>
          <span class="text-emerald-400 font-bold">
            {{ sprintHealthStats.completedCount }} de {{ sprintHealthStats.total }} entregables ({{ sprintHealthStats.completedPct }}%)
          </span>
        </footer>
      </article>

      <!-- ================================================================ -->
      <!-- GRÁFICA 2: CARGA Y PARTICIPACIÓN POR DESARROLLADOR               -->
      <!-- ================================================================ -->
      <article class="lg:col-span-7 rounded-2xl border border-white/10 bg-[#171a22]/90 p-5 sm:p-6 shadow-2xl backdrop-blur-xl flex flex-col justify-between">
        <header class="mb-4">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2.5">
              <span class="p-2 rounded-xl bg-[#BBF900]/15 border border-[#BBF900]/40 text-[#BBF900] shadow-[0_0_12px_rgba(187,249,0,0.3)]">
                <Users class="h-4 w-4" />
              </span>
              <div>
                <h4 class="text-base font-bold text-white tracking-tight">
                  2. Carga y Participación por Desarrollador
                </h4>
                <p class="text-xs text-slate-400">
                  Volumen y ritmo de entrega por integrante del equipo
                </p>
              </div>
            </div>
            <span class="rounded-full border border-[#0090FF]/40 bg-[#0090FF]/10 px-2.5 py-0.5 text-xs font-mono font-bold text-[#00E5FF]">
              {{ developerParticipation.length }} Desarrolladores Activos
            </span>
          </div>
        </header>

        <!-- Contenido Gráfica 2: Torta de Asignación (Tasks by Assignee) + Lista Compacta Interactiva -->
        <div class="grid grid-cols-1 md:grid-cols-12 gap-5 items-center my-auto py-2">
          <!-- Columna 1: Torta / Dona de Carga por Desarrollador -->
          <div class="md:col-span-5 flex justify-center items-center relative">
            <div class="relative w-52 h-52 flex items-center justify-center">
              <svg class="w-full h-full select-none" viewBox="0 0 200 200">
                <!-- Círculo base de fondo sutil -->
                <circle
                  cx="100"
                  cy="100"
                  r="68"
                  fill="none"
                  stroke="#1e293b"
                  stroke-width="32"
                  opacity="0.4"
                />
                <!-- Tramos de la Torta por Desarrollador con Pop-Out y Hover -->
                <path
                  v-for="(slice, sIdx) in devPieSlices"
                  :key="'dev-slice-' + sIdx"
                  v-show="slice.total > 0 && slice.path"
                  :d="slice.path"
                  :fill="slice.color"
                  stroke="#171a22"
                  stroke-width="2"
                  class="polar-slice cursor-pointer"
                  :class="hoveredDevSlice && hoveredDevSlice.name !== slice.name ? 'opacity-30' : 'opacity-100'"
                  :style="hoveredDevSlice?.name === slice.name ? {
                    transform: `translate(${slice.popX}px, ${slice.popY}px)`,
                    filter: `drop-shadow(0 0 12px ${slice.color}99)`
                  } : {}"
                  @mouseenter="hoveredDevSlice = slice"
                  @mouseleave="hoveredDevSlice = null"
                />
              </svg>

              <!-- Centro dinámico de la Torta de Desarrolladores -->
              <div class="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div class="w-28 h-28 flex flex-col items-center justify-center text-center overflow-hidden">
                  <transition name="fade" mode="out-in">
                    <div
                      v-if="hoveredDevSlice"
                      :key="hoveredDevSlice.name"
                      class="w-full flex flex-col items-center justify-center text-center select-none"
                    >
                      <span
                        class="font-mono text-2xl font-black tracking-tight flex items-center justify-center h-8"
                        :style="{ color: hoveredDevSlice.color }"
                      >
                        {{ hoveredDevSlice.total }}
                      </span>
                      <span class="text-[10px] font-bold font-mono tracking-wider uppercase text-white truncate max-w-[105px] h-4 flex items-center justify-center">
                        {{ hoveredDevSlice.name }}
                      </span>
                      <span class="text-[9px] font-mono text-slate-400 h-4 flex items-center justify-center">
                        {{ hoveredDevSlice.pct }}% Carga ({{ hoveredDevSlice.completed }} ok)
                      </span>
                    </div>
                    <div
                      v-else
                      key="default-dev-state"
                      class="w-full flex flex-col items-center justify-center text-center select-none"
                    >
                      <span class="font-mono text-2xl font-black text-white tracking-tight flex items-center justify-center h-8">
                        {{ sprintHealthStats.total }}
                      </span>
                      <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono h-4 flex items-center justify-center">
                        HUs Asignadas
                      </span>
                      <span class="text-[10px] font-mono font-bold text-[#00E5FF] h-4 flex items-center justify-center">
                        {{ developerParticipation.length }} Desarrolladores
                      </span>
                    </div>
                  </transition>
                </div>
              </div>
            </div>
          </div>

          <!-- Columna 2: Lista Compacta Scrolleable de Desarrolladores -->
          <div class="md:col-span-7 flex flex-col justify-center">
            <div class="max-h-[310px] overflow-y-auto pr-1.5 space-y-2 custom-dev-scrollbar">
              <div
                v-for="dev in devPieSlices"
                :key="dev.name"
                @mouseenter="hoveredDevSlice = dev"
                @mouseleave="hoveredDevSlice = null"
                class="rounded-xl border p-2 sm:p-2.5 transition-all duration-200 cursor-pointer"
                :class="hoveredDevSlice?.name === dev.name
                  ? 'bg-white/10 border-white/20 shadow-md scale-[1.01]'
                  : 'bg-slate-900/60 border-white/5 hover:border-white/15 hover:bg-slate-900/80'"
              >
                <!-- Fila Superior: Nombre del Dev + Badge de Color + Contador -->
                <div class="flex items-center justify-between text-xs font-mono">
                  <div class="flex items-center gap-2 truncate max-w-[180px] sm:max-w-[210px]">
                    <div
                      class="h-5 w-5 rounded-full flex items-center justify-center font-bold text-[10px] shrink-0"
                      :style="{ backgroundColor: `${dev.color}25`, color: dev.color, border: `1px solid ${dev.color}60` }"
                    >
                      {{ dev.name.charAt(0) }}
                    </div>
                    <span class="font-bold text-white text-xs truncate tracking-tight">{{ dev.name }}</span>
                  </div>

                  <div class="flex items-center gap-1.5 shrink-0 text-xs font-mono">
                    <span class="font-bold text-emerald-400 text-[11px]">{{ dev.completed }} ✓</span>
                    <span class="font-black text-sm" :style="{ color: dev.color }">{{ dev.total }}</span>
                    <span class="text-slate-400 text-[10px]">HUs</span>
                    <span
                      class="px-1.5 py-0.5 rounded text-[10px] font-bold"
                      :style="{ backgroundColor: `${dev.color}20`, color: dev.color }"
                    >
                      {{ dev.pct }}%
                    </span>
                  </div>
                </div>

                <!-- Micro-Barra de Avance Personal -->
                <div class="h-1.5 w-full rounded-full bg-slate-800/90 overflow-hidden mt-1.5 relative">
                  <div
                    class="h-full rounded-full transition-all duration-500"
                    :style="{
                      width: `${dev.completedPct}%`,
                      backgroundColor: dev.color,
                      boxShadow: hoveredDevSlice?.name === dev.name ? `0 0 8px ${dev.color}` : 'none'
                    }"
                  />
                </div>

                <!-- Fila Inferior: Métricas de Avance -->
                <div class="flex items-center justify-between mt-1 text-[9px] font-mono text-slate-400">
                  <span>Avance: <strong class="text-emerald-400">{{ dev.completedPct }}% completado</strong></span>
                  <span>{{ dev.pending > 0 ? `${dev.pending} pendientes` : 'Al día' }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Footer Resumen -->
        <footer class="mt-4 pt-3 border-t border-white/5 flex items-center justify-between text-xs font-mono text-slate-400">
          <span>Total Entregables en el Equipo: <strong class="text-white">{{ sprintHealthStats.total }} HUs</strong></span>
          <span class="text-cyan-300 font-bold">Balance de Carga Equitativo</span>
        </footer>
      </article>
    </div>

    <!-- ================================================================== -->
    <!-- NIVEL 2: GRÁFICA 3: DISTRIBUCIÓN DE COMPLEJIDAD Y ESFUERZO DE VALOR-->
    <!-- ================================================================== -->
    <article
      v-if="activeFilterView === 'all' || activeFilterView === 'complexity'"
      class="rounded-2xl border border-white/10 bg-[#171a22]/90 p-5 sm:p-6 shadow-2xl backdrop-blur-xl space-y-6"
    >
      <header class="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-4">
        <div class="flex items-center gap-2.5">
          <span class="p-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-400 shadow-[0_0_12px_rgba(244,63,94,0.3)]">
            <Flame class="h-4 w-4" />
          </span>
          <div>
            <h4 class="text-base font-bold text-white tracking-tight">
              3. Distribución de Complejidad y Esfuerzo de Valor
            </h4>
            <p class="text-xs text-slate-400">
              Desglose analítico de carga técnica ponderada por niveles de esfuerzo
            </p>
          </div>
        </div>

        <span class="text-xs font-mono px-3 py-1 rounded-full border border-white/10 bg-black/40 text-slate-300">
          Total Historias: <strong class="text-[#BBF900]">{{ complexityStats.total }} HUs</strong>
        </span>
      </header>

      <!-- 4 Tarjetas Métricas Superiores de Complejidad -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          v-for="item in complexityStats.items"
          :key="item.key"
          @mouseenter="hoveredComplexityLevel = item.key"
          @mouseleave="hoveredComplexityLevel = null"
          class="rounded-xl border p-4 transition-all duration-200 cursor-pointer"
          :class="[
            hoveredComplexityLevel === item.key ? 'border-white/30 bg-slate-800/80 scale-[1.02]' : 'border-white/5 bg-slate-900/60',
            item.key === 'Alta' ? 'hover:border-rose-500/50' : '',
            item.key === 'Media' ? 'hover:border-cyan-500/50' : '',
            item.key === 'Baja' ? 'hover:border-emerald-500/50' : ''
          ]"
        >
          <div class="flex items-center justify-between text-xs font-mono mb-2">
            <span class="flex items-center gap-1.5 font-bold" :style="{ color: item.color }">
              <span class="h-2 w-2 rounded-full" :style="{ backgroundColor: item.color }" />
              {{ item.label }}
            </span>
            <span class="text-[10px] px-2 py-0.5 rounded bg-black/40 text-slate-300 font-bold">
              {{ item.weightLabel }}
            </span>
          </div>

          <div class="flex items-baseline justify-between my-2">
            <span class="font-mono text-3xl font-black text-white">
              {{ item.count }}
            </span>
            <span class="font-mono text-sm font-bold" :style="{ color: item.color }">
              {{ item.pct }}%
            </span>
          </div>

          <!-- Barra de progreso individual -->
          <div class="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden mt-2">
            <div
              class="h-full rounded-full transition-all duration-500"
              :style="{ width: `${item.pct}%`, backgroundColor: item.color }"
            />
          </div>
        </div>
      </div>

      <!-- Barra Segmentada Visual Continua -->
      <div class="space-y-1.5">
        <div class="flex justify-between items-center text-xs font-mono text-slate-400">
          <span>Proporción continua de esfuerzo en el Sprint:</span>
          <span>100% de la carga de valor</span>
        </div>
        <div class="h-3 w-full rounded-full bg-slate-800 flex overflow-hidden border border-white/5">
          <div
            v-for="item in complexityStats.items"
            :key="item.key"
            :style="{ width: `${item.pct}%`, backgroundColor: item.color }"
            class="h-full transition-all duration-300"
            :title="`${item.label}: ${item.count} HUs (${item.pct}%)`"
          />
        </div>
      </div>

      <!-- ================================================================ -->
      <!-- LEYENDA INFERIOR ANALÍTICA DETALLADA: ESTADOS Y USUARIOS          -->
      <!-- ================================================================ -->
      <div class="pt-4 border-t border-white/10 space-y-3">
        <div class="flex items-center justify-between">
          <h5 class="text-xs font-mono font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <Layers class="h-3.5 w-3.5 text-[#00E5FF]" />
            Desglose Operativo por Nivel de Complejidad, Estados y Asignación
          </h5>
          <span class="text-[11px] font-mono text-slate-400">Trazabilidad Cruzada</span>
        </div>

        <div class="overflow-x-auto rounded-xl border border-white/5 bg-black/30">
          <table class="w-full text-left text-xs font-mono">
            <thead class="bg-[#111319] text-[10px] uppercase tracking-wider text-slate-400 border-b border-white/10">
              <tr>
                <th class="p-3">Nivel de Complejidad</th>
                <th class="p-3 text-center">Total HUs</th>
                <th class="p-3 text-center text-emerald-400">Aprobadas</th>
                <th class="p-3 text-center text-cyan-300">En Validación / QA</th>
                <th class="p-3 text-center text-amber-300">En Progreso</th>
                <th class="p-3 text-center text-slate-400">Por Hacer</th>
                <th class="p-3 text-right">Desarrolladores Asignados</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-white/5">
              <tr
                v-for="item in complexityStats.items"
                :key="item.key"
                class="hover:bg-white/[0.03] transition-colors"
                :class="hoveredComplexityLevel === item.key ? 'bg-white/[0.05]' : ''"
              >
                <td class="p-3 font-bold" :style="{ color: item.color }">
                  <div class="flex items-center gap-2">
                    <span class="h-2 w-2 rounded-full" :style="{ backgroundColor: item.color }" />
                    <span>{{ item.label }}</span>
                  </div>
                </td>
                <td class="p-3 text-center font-bold text-white">{{ item.count }} ({{ item.pct }}%)</td>
                <td class="p-3 text-center text-emerald-400 font-bold">{{ item.approved }}</td>
                <td class="p-3 text-center text-cyan-300 font-bold">{{ item.inValidation }}</td>
                <td class="p-3 text-center text-amber-300 font-bold">{{ item.inProgress }}</td>
                <td class="p-3 text-center text-slate-400">{{ item.todo }}</td>
                <td class="p-3 text-right text-slate-300 truncate max-w-xs" :title="item.devsFormatted">
                  {{ item.devsFormatted }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </article>

    <!-- ================================================================== -->
    <!-- NIVEL 3: GRÁFICAS 4 Y 5 EN PARALELO (BUGS/CALIDAD & CIERRE SPRINT) -->
    <!-- ================================================================== -->
    <div
      v-if="activeFilterView === 'all' || activeFilterView === 'quality' || activeFilterView === 'closure'"
      class="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch"
    >
      <!-- ================================================================ -->
      <!-- GRÁFICA 4: DISTRIBUCIÓN DE BUGS Y CALIDAD (SEGUNDA TORTA)        -->
      <!-- ================================================================ -->
      <article
        v-if="activeFilterView === 'all' || activeFilterView === 'quality'"
        class="rounded-2xl border border-white/10 bg-[#171a22]/90 p-5 sm:p-6 shadow-2xl backdrop-blur-xl flex flex-col justify-between"
      >
        <header class="mb-4">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2.5">
              <span class="p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.3)]">
                <ShieldCheck class="h-4 w-4" />
              </span>
              <div>
                <h4 class="text-base font-bold text-white tracking-tight">
                  4. Distribución de Bugs y Calidad
                </h4>
                <p class="text-xs text-slate-400">
                  Proporción de incidencias y reportes de QA vs. HUs de valor
                </p>
              </div>
            </div>
            <span class="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-mono font-bold text-emerald-400">
              {{ bugQualityStats.bugResolutionRate }}% Resueltos
            </span>
          </div>
        </header>

        <!-- Donut SVG Central de Calidad -->
        <div class="flex justify-center items-center py-4 relative">
          <div class="relative w-52 h-52 flex items-center justify-center">
            <svg class="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r="40"
                fill="none"
                stroke="#1e293b"
                stroke-width="12"
              />
              <circle
                v-for="(slice, sIdx) in svgQualitySlices"
                :key="sIdx"
                cx="50"
                cy="50"
                r="40"
                fill="none"
                :stroke="slice.color"
                :stroke-width="hoveredQualitySlice?.label === slice.label ? '14' : '12'"
                :stroke-dasharray="slice.strokeDasharray"
                :stroke-dashoffset="slice.strokeDashoffset"
                stroke-linecap="round"
                class="transition-all duration-300 ease-in-out cursor-pointer"
                :class="hoveredQualitySlice?.label === slice.label ? 'opacity-100 drop-shadow-[0_2px_5px_rgba(0,0,0,0.5)]' : 'opacity-90 hover:opacity-100'"
                @mouseenter="hoveredQualitySlice = slice"
                @mouseleave="hoveredQualitySlice = null"
              />
            </svg>

            <!-- Centro dinámico de Calidad con dimensiones estables y crossfade suave -->
            <div class="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div class="w-36 h-28 flex flex-col items-center justify-center text-center overflow-hidden">
                <transition name="fade" mode="out-in">
                  <div
                    v-if="hoveredQualitySlice"
                    :key="hoveredQualitySlice.label"
                    class="w-full flex flex-col items-center justify-center text-center select-none"
                  >
                    <span
                      class="font-mono text-2xl font-black tracking-tight flex items-center justify-center h-8"
                      :style="{ color: hoveredQualitySlice.color }"
                    >
                      {{ hoveredQualitySlice.count }}
                    </span>
                    <span class="text-[11px] font-bold font-mono tracking-wider uppercase text-white truncate max-w-[130px] h-4 flex items-center justify-center">
                      {{ hoveredQualitySlice.label }}
                    </span>
                    <span class="text-[10px] font-mono text-slate-400 h-4 flex items-center justify-center">
                      {{ hoveredQualitySlice.pct }}% del Total
                    </span>
                  </div>
                  <div
                    v-else
                    key="default-quality-state"
                    class="w-full flex flex-col items-center justify-center text-center select-none"
                  >
                    <span class="font-mono text-2xl font-black text-white tracking-tight flex items-center justify-center h-8">
                      {{ bugQualityStats.totalBugs }}
                    </span>
                    <span class="text-[11px] font-bold uppercase tracking-wider text-rose-400 font-mono h-4 flex items-center justify-center">
                      Bugs Totales
                    </span>
                    <span class="text-[10px] font-mono text-slate-400 h-4 flex items-center justify-center">
                      {{ bugQualityStats.resolvedBugsCount }} resueltos
                    </span>
                  </div>
                </transition>
              </div>
            </div>
          </div>
        </div>

        <!-- Tooltip Informativo Flotante Inferior de Calidad -->
        <div class="min-h-[38px] p-2 rounded-xl bg-black/40 border border-white/5 flex items-center justify-center text-center text-xs font-mono mb-3">
          <span v-if="hoveredQualitySlice" class="text-slate-200 flex items-center gap-1.5">
            <span class="h-2 w-2 rounded-full" :style="{ backgroundColor: hoveredQualitySlice.color }" />
            <strong :style="{ color: hoveredQualitySlice.color }">{{ hoveredQualitySlice.label }}:</strong>
            <span>{{ hoveredQualitySlice.desc }} ({{ hoveredQualitySlice.count }} · {{ hoveredQualitySlice.pct }}%)</span>
          </span>
          <span v-else class="text-slate-400">
            Ratio de Incidencias: 1 Bug por cada {{ (bugQualityStats.huCount > 0 ? (bugQualityStats.totalBugs / bugQualityStats.huCount).toFixed(1) : 0) }} HUs
          </span>
        </div>

        <!-- Leyenda de Calidad -->
        <footer class="pt-3 border-t border-white/5 grid grid-cols-2 gap-2 text-xs font-mono">
          <div
            v-for="item in bugQualityStats.items"
            :key="item.label"
            @mouseenter="hoveredQualitySlice = item"
            @mouseleave="hoveredQualitySlice = null"
            class="flex items-center justify-between rounded-lg px-2.5 py-1.5 border transition cursor-pointer"
            :class="hoveredQualitySlice?.label === item.label ? 'bg-white/10 border-white/20' : 'bg-black/25 border-white/5 hover:border-white/15'"
          >
            <div class="flex items-center gap-1.5 truncate">
              <span class="h-2 w-2 rounded-full shrink-0" :style="{ backgroundColor: item.color }" />
              <span class="truncate text-slate-300">{{ item.label }}</span>
            </div>
            <span class="font-bold text-white shrink-0 ml-1">{{ item.count }} ({{ item.pct }}%)</span>
          </div>
        </footer>
      </article>

      <!-- ================================================================ -->
      <!-- GRÁFICA 5: AVANCE TEMPORAL O ESTADO DE CIERRE DEL SPRINT         -->
      <!-- ================================================================ -->
      <article
        v-if="activeFilterView === 'all' || activeFilterView === 'closure'"
        class="rounded-2xl border border-white/10 bg-[#171a22]/90 p-5 sm:p-6 shadow-2xl backdrop-blur-xl flex flex-col justify-between"
      >
        <header class="mb-4">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2.5">
              <span class="p-2 rounded-xl bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 shadow-[0_0_12px_rgba(6,182,212,0.3)]">
                <TrendingUp class="h-4 w-4" />
              </span>
              <div>
                <h4 class="text-base font-bold text-white tracking-tight">
                  5. Avance Temporal y Estado de Cierre
                </h4>
                <p class="text-xs text-slate-400">
                  Consolidación de entregables vs. épicas estructurales del sprint
                </p>
              </div>
            </div>
            <span
              class="rounded-full border px-2.5 py-0.5 text-xs font-mono font-bold"
              :class="sprintClosureStats.isFullyClosed ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400' : 'border-[#0090FF]/40 bg-[#0090FF]/15 text-[#00E5FF]'"
            >
              {{ sprintClosureStats.isFullyClosed ? 'Sprint Completado' : 'En Ejecución Activa' }}
            </span>
          </div>
        </header>

        <!-- Bloque de Avance Consolidado -->
        <div class="space-y-5 my-auto">
          <!-- Guarismo Central Grande -->
          <div class="p-4 rounded-xl bg-black/40 border border-white/5 flex items-center justify-between">
            <div>
              <span class="text-xs font-mono uppercase tracking-wider text-slate-400 block">
                Avance Ponderado de Cierre
              </span>
              <span class="font-mono text-4xl font-black text-white tracking-tight mt-1 block">
                {{ sprintClosureStats.globalProgressPct }}%
              </span>
              <span class="text-[11px] font-mono text-slate-400">
                {{ sprintClosureStats.deliverablesDone }} de {{ sprintClosureStats.deliverablesTotal }} entregables terminados
              </span>
            </div>

            <!-- Gran medidor circular simple -->
            <div class="relative w-20 h-20 flex items-center justify-center">
              <svg class="w-full h-full -rotate-90 transform" viewBox="0 0 36 36">
                <path
                  class="text-slate-800"
                  stroke-width="3.5"
                  stroke="currentColor"
                  fill="none"
                  d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
                <path
                  class="text-[#00E5FF] transition-all duration-700"
                  stroke-dasharray="100, 100"
                  :stroke-dashoffset="100 - sprintClosureStats.globalProgressPct"
                  stroke-width="3.5"
                  stroke-linecap="round"
                  stroke="currentColor"
                  fill="none"
                  d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
              </svg>
              <span class="absolute font-mono text-xs font-bold text-white">{{ sprintClosureStats.globalProgressPct }}%</span>
            </div>
          </div>

          <!-- Comparativa 1: Entregables Directos (HUs + Épicas huérfanas en KPI) -->
          <div class="rounded-xl border border-white/5 bg-slate-900/60 p-3.5 space-y-2">
            <div class="flex items-center justify-between text-xs font-mono">
              <span class="flex items-center gap-1.5 font-bold text-white">
                <CheckCircle2 class="h-3.5 w-3.5 text-emerald-400" />
                Entregables Directos (Miden KPI)
              </span>
              <span class="font-bold text-emerald-400">
                {{ sprintClosureStats.deliverablesDone }} / {{ sprintClosureStats.deliverablesTotal }} ({{ sprintClosureStats.deliverablesPct }}%)
              </span>
            </div>
            <div class="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                class="h-full bg-gradient-to-r from-[#0090FF] to-emerald-400 transition-all duration-500 rounded-full"
                :style="{ width: `${sprintClosureStats.deliverablesPct}%` }"
              />
            </div>
            <div class="flex justify-between text-[10px] font-mono text-slate-400">
              <span>HUs + Épicas Huérfanas</span>
              <span>{{ sprintClosureStats.deliverablesPending }} pendientes</span>
            </div>
          </div>

          <!-- Comparativa 2: Épicas Contenedoras de Estructura -->
          <div class="rounded-xl border border-white/5 bg-slate-900/60 p-3.5 space-y-2">
            <div class="flex items-center justify-between text-xs font-mono">
              <span class="flex items-center gap-1.5 font-bold text-slate-200">
                <Folder class="h-3.5 w-3.5 text-[#0090FF]" />
                Épicas Contenedoras (Estructurales)
              </span>
              <span class="font-bold text-cyan-300">
                {{ sprintClosureStats.containerEpicsDone }} / {{ sprintClosureStats.containerEpicsTotal }}
              </span>
            </div>
            <div class="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                class="h-full bg-[#0090FF] transition-all duration-500 rounded-full"
                :style="{ width: `${sprintClosureStats.containerEpicsPct}%` }"
              />
            </div>
            <div class="flex justify-between text-[10px] font-mono text-slate-400">
              <span>Hitos contenedores con subtareas en CSV</span>
              <span>Excluidas de conteo de KPI</span>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <footer class="mt-4 pt-3 border-t border-white/5 flex items-center justify-between text-xs font-mono text-slate-400">
          <span>Control de Cierre de Sprint</span>
          <span class="text-[#BBF900] font-bold">Trazabilidad Consolidada 100%</span>
        </footer>
      </article>
    </div>
  </div>
</template>

<style scoped>
/* Transición Crossfade suave con opacidad y sutil escalado para el centro de la dona */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s ease-in-out, transform 0.3s ease-in-out;
}

.fade-enter-from {
  opacity: 0;
  transform: scale(0.95);
}

.fade-leave-to {
  opacity: 0;
  transform: scale(1.05);
}

/* Transiciones interactivas para sectores SVG polares */
.polar-slice {
  transition: transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.25s ease, filter 0.25s ease;
}

.polar-callout {
  transition: opacity 0.25s ease;
}

/* Scrollbar fino cyberpunk para la lista de desarrolladores */
.custom-dev-scrollbar::-webkit-scrollbar {
  width: 5px;
}
.custom-dev-scrollbar::-webkit-scrollbar-track {
  background: rgba(255, 255, 255, 0.03);
  border-radius: 9999px;
}
.custom-dev-scrollbar::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.15);
  border-radius: 9999px;
}
.custom-dev-scrollbar::-webkit-scrollbar-thumb:hover {
  background: rgba(0, 229, 255, 0.4);
}
</style>
