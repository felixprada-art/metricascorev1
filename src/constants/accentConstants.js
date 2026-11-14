/**
 * ============================================================================
 * Constantes Centralizadas: accentConstants.js
 * Capa: Cross-Cutting / Constants (DRY & Single Source of Truth)
 * Descripción:
 *   Define la paleta de colores y el catálogo de íconos técnicos del sistema EPIC.
 *   Consumido por:
 *     - DashboardView.vue
 *     - AreaModal.vue
 *     - PortfolioModal.vue
 * ============================================================================
 */

import {
  Server,
  Monitor,
  Smartphone,
  FlaskConical,
  Blocks,
  TriangleAlert,
  Headset,
  GraduationCap,
  Database,
  Cpu,
  Code2,
  Rocket,
  Shapes,
  Users,
  UserCheck,
  Activity,
  Zap,
  Bug,
  CheckCircle2,
  Sparkles,
  Terminal,
  GitBranch,
  GitCommit,
  FileCode,
  Cloud,
  Boxes,
  Infinity as InfinityIcon,
  Layers,
  HardDrive,
  Globe,
  Target,
  ShieldCheck,
  LayoutGrid
} from 'lucide-vue-next'

// ============================================================================
// 1. PALETA DE COLORES DE ALTO CONTRASTE (6 BASE + 5 COMPLEMENTARIOS)
// ============================================================================
export const ACCENT_PALETTE = {
  lime: {
    name: 'Verde Lima',
    hex: '#a3e635',
    swatch: 'bg-lime-400',
    checkColor: 'text-slate-950',
    trackActive: '#a3e635',
    thumbActive: '#000000',
    border: 'rgba(163, 230, 53, 0.4)',
    glow: 'rgba(163, 230, 53, 0.15)',
    badgeBg: 'rgba(163, 230, 53, 0.1)',
    badgeText: '#bef264',
    badgeBorder: 'rgba(163, 230, 53, 0.3)',
    textClass: 'text-lime-300',
    badgeClass: 'border-lime-400/25 bg-lime-400/10 text-lime-300',
    topLine: 'from-transparent via-lime-400/70 to-transparent'
  },
  blue: {
    name: 'Cian / Celeste',
    hex: '#38bdf8',
    swatch: 'bg-sky-400',
    checkColor: 'text-slate-950',
    trackActive: '#38bdf8',
    thumbActive: '#000000',
    border: 'rgba(56, 189, 248, 0.4)',
    glow: 'rgba(56, 189, 248, 0.15)',
    badgeBg: 'rgba(56, 189, 248, 0.1)',
    badgeText: '#7dd3fc',
    badgeBorder: 'rgba(56, 189, 248, 0.3)',
    textClass: 'text-sky-400',
    badgeClass: 'border-sky-400/25 bg-sky-400/10 text-sky-300',
    topLine: 'from-transparent via-sky-400/70 to-transparent'
  },
  rose: {
    name: 'Rosa Fucsia',
    hex: '#f43f5e',
    swatch: 'bg-rose-500',
    checkColor: 'text-white',
    trackActive: '#f43f5e',
    thumbActive: '#ffffff',
    border: 'rgba(244, 63, 94, 0.4)',
    glow: 'rgba(244, 63, 94, 0.15)',
    badgeBg: 'rgba(244, 63, 94, 0.1)',
    badgeText: '#fda4af',
    badgeBorder: 'rgba(244, 63, 94, 0.3)',
    textClass: 'text-rose-400',
    badgeClass: 'border-rose-500/25 bg-rose-500/10 text-rose-400',
    topLine: 'from-transparent via-rose-500/70 to-transparent'
  },
  amber: {
    name: 'Ámbar / Dorado',
    hex: '#fbbf24',
    swatch: 'bg-amber-400',
    checkColor: 'text-slate-950',
    trackActive: '#fbbf24',
    thumbActive: '#000000',
    border: 'rgba(251, 191, 36, 0.4)',
    glow: 'rgba(251, 191, 36, 0.15)',
    badgeBg: 'rgba(251, 191, 36, 0.1)',
    badgeText: '#fde68a',
    badgeBorder: 'rgba(251, 191, 36, 0.3)',
    textClass: 'text-amber-400',
    badgeClass: 'border-amber-400/25 bg-amber-400/10 text-amber-300',
    topLine: 'from-transparent via-amber-400/70 to-transparent'
  },
  purple: {
    name: 'Púrpura / Violeta',
    hex: '#a855f7',
    swatch: 'bg-purple-500',
    checkColor: 'text-white',
    trackActive: '#a855f7',
    thumbActive: '#ffffff',
    border: 'rgba(168, 85, 247, 0.4)',
    glow: 'rgba(168, 85, 247, 0.15)',
    badgeBg: 'rgba(168, 85, 247, 0.1)',
    badgeText: '#d8b4fe',
    badgeBorder: 'rgba(168, 85, 247, 0.3)',
    textClass: 'text-purple-400',
    badgeClass: 'border-purple-500/25 bg-purple-500/10 text-purple-300',
    topLine: 'from-transparent via-purple-400/70 to-transparent'
  },
  emerald: {
    name: 'Verde Menta / Esmeralda',
    hex: '#34d399',
    swatch: 'bg-emerald-400',
    checkColor: 'text-slate-950',
    trackActive: '#34d399',
    thumbActive: '#000000',
    border: 'rgba(52, 211, 153, 0.4)',
    glow: 'rgba(52, 211, 153, 0.15)',
    badgeBg: 'rgba(52, 211, 153, 0.1)',
    badgeText: '#6ee7b7',
    badgeBorder: 'rgba(52, 211, 153, 0.3)',
    textClass: 'text-emerald-400',
    badgeClass: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
    topLine: 'from-transparent via-emerald-400/70 to-transparent'
  },
  indigo: {
    name: 'Índigo Eléctrico',
    hex: '#6366f1',
    swatch: 'bg-indigo-500',
    checkColor: 'text-white',
    trackActive: '#6366f1',
    thumbActive: '#ffffff',
    border: 'rgba(99, 102, 241, 0.4)',
    glow: 'rgba(99, 102, 241, 0.15)',
    badgeBg: 'rgba(99, 102, 241, 0.1)',
    badgeText: '#a5b4fc',
    badgeBorder: 'rgba(99, 102, 241, 0.3)',
    textClass: 'text-indigo-400',
    badgeClass: 'border-indigo-500/25 bg-indigo-500/10 text-indigo-300',
    topLine: 'from-transparent via-indigo-500/70 to-transparent'
  },
  orange: {
    name: 'Naranja Neón',
    hex: '#fb923c',
    swatch: 'bg-orange-400',
    checkColor: 'text-slate-950',
    trackActive: '#fb923c',
    thumbActive: '#000000',
    border: 'rgba(251, 146, 60, 0.4)',
    glow: 'rgba(251, 146, 60, 0.15)',
    badgeBg: 'rgba(251, 146, 60, 0.1)',
    badgeText: '#fed7aa',
    badgeBorder: 'rgba(251, 146, 60, 0.3)',
    textClass: 'text-orange-400',
    badgeClass: 'border-orange-400/25 bg-orange-400/10 text-orange-300',
    topLine: 'from-transparent via-orange-400/70 to-transparent'
  },
  cyan: {
    name: 'Turquesa Profundo',
    hex: '#06b6d4',
    swatch: 'bg-cyan-400',
    checkColor: 'text-slate-950',
    trackActive: '#06b6d4',
    thumbActive: '#000000',
    border: 'rgba(6, 182, 212, 0.4)',
    glow: 'rgba(6, 182, 212, 0.15)',
    badgeBg: 'rgba(6, 182, 212, 0.1)',
    badgeText: '#67e8f9',
    badgeBorder: 'rgba(6, 182, 212, 0.3)',
    textClass: 'text-cyan-400',
    badgeClass: 'border-cyan-400/25 bg-cyan-400/10 text-cyan-300',
    topLine: 'from-transparent via-cyan-400/70 to-transparent'
  },
  cobalt: {
    name: 'Azul Real / Cobalto',
    hex: '#3b82f6',
    swatch: 'bg-blue-500',
    checkColor: 'text-white',
    trackActive: '#3b82f6',
    thumbActive: '#ffffff',
    border: 'rgba(59, 130, 246, 0.4)',
    glow: 'rgba(59, 130, 246, 0.15)',
    badgeBg: 'rgba(59, 130, 246, 0.1)',
    badgeText: '#93c5fd',
    badgeBorder: 'rgba(59, 130, 246, 0.3)',
    textClass: 'text-blue-400',
    badgeClass: 'border-blue-500/25 bg-blue-500/10 text-blue-300',
    topLine: 'from-transparent via-blue-500/70 to-transparent'
  },
  crimson: {
    name: 'Rojo Coral / Carmesí',
    hex: '#ef4444',
    swatch: 'bg-red-500',
    checkColor: 'text-white',
    trackActive: '#ef4444',
    thumbActive: '#ffffff',
    border: 'rgba(239, 68, 68, 0.4)',
    glow: 'rgba(239, 68, 68, 0.15)',
    badgeBg: 'rgba(239, 68, 68, 0.1)',
    badgeText: '#fca5a5',
    badgeBorder: 'rgba(239, 68, 68, 0.3)',
    textClass: 'text-red-400',
    badgeClass: 'border-red-500/25 bg-red-500/10 text-red-300',
    topLine: 'from-transparent via-red-500/70 to-transparent'
  }
}

export const COLOR_OPTIONS = Object.entries(ACCENT_PALETTE).map(([id, item]) => ({
  id,
  label: item.name,
  swatch: item.swatch,
  checkColor: item.checkColor,
  badge: item.badgeClass,
  text: item.textClass,
  topLine: item.topLine,
  hex: item.hex
}))

// ============================================================================
// 2. CATÁLOGO DE ÍCONOS TÉCNICOS POR DISCIPLINA
// ============================================================================
export const ICON_MAP = {
  server: Server,
  monitor: Monitor,
  mobile: Smartphone,
  flask: FlaskConical,
  blocks: Blocks,
  alert: TriangleAlert,
  headset: Headset,
  academic: GraduationCap,
  database: Database,
  cpu: Cpu,
  code: Code2,
  rocket: Rocket,
  shapes: Shapes,
  users: Users,
  'user-check': UserCheck,
  activity: Activity,
  zap: Zap,
  bug: Bug,
  'check-circle': CheckCircle2,
  sparkles: Sparkles,
  terminal: Terminal,
  'git-branch': GitBranch,
  'git-commit': GitCommit,
  'file-code': FileCode,
  cloud: Cloud,
  boxes: Boxes,
  infinity: InfinityIcon,
  layers: Layers,
  'hard-drive': HardDrive,
  globe: Globe,
  target: Target,
  'shield-check': ShieldCheck,
  'layout-grid': LayoutGrid
}

export const ICON_OPTIONS = [
  // Desarrollo & Código
  { id: 'code', label: 'Código / APIs' },
  { id: 'terminal', label: 'Terminal / CLI' },
  { id: 'git-branch', label: 'Git Branch' },
  { id: 'git-commit', label: 'Git Commit' },
  { id: 'file-code', label: 'Archivo de Código' },
  { id: 'cpu', label: 'Microservicios / CPU' },

  // Plataformas & Frontend
  { id: 'monitor', label: 'App Web / Frontend' },
  { id: 'mobile', label: 'App Mobile' },
  { id: 'globe', label: 'Red / API Global' },

  // DevOps, Cloud & CI/CD
  { id: 'server', label: 'Servidor Backend' },
  { id: 'cloud', label: 'Cloud Computing' },
  { id: 'boxes', label: 'Contenedores / Docker' },
  { id: 'infinity', label: 'CI/CD Pipelines' },
  { id: 'alert', label: 'Incidentes / SRE' },

  // QA, Testing & Automatización
  { id: 'flask', label: 'QA / Testing' },
  { id: 'bug', label: 'Control de Bugs' },
  { id: 'check-circle', label: 'Pruebas Exitosas' },
  { id: 'sparkles', label: 'Automatización' },

  // Bases de Datos & Arquitectura
  { id: 'database', label: 'Base de Datos' },
  { id: 'layers', label: 'Arquitectura de Capas' },
  { id: 'hard-drive', label: 'Almacenamiento' },
  { id: 'blocks', label: 'Blockchain / Smart Contracts' },

  // Gestión, Métricas & Seguridad
  { id: 'rocket', label: 'Lanzamientos' },
  { id: 'target', label: 'Metas / Sprints' },
  { id: 'activity', label: 'Métricas / Telemetría' },
  { id: 'zap', label: 'Rendimiento' },
  { id: 'shield-check', label: 'Seguridad' },
  { id: 'shapes', label: 'Células / Módulos' },
  { id: 'layout-grid', label: 'Tableros' },
  { id: 'users', label: 'Equipo / Devs' },
  { id: 'user-check', label: 'Liderazgo Técnico' }
]

/**
 * Resuelve el color de acento seguro con fallback en 'lime'.
 */
export function resolveAccentConfig(accentKey) {
  return ACCENT_PALETTE[accentKey] || ACCENT_PALETTE.lime
}

