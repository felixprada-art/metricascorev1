<script setup>
/**
 * ============================================================================
 * Componente: EpicCopilotAgent.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Copiloto Agile Ejecutivo EPIC (E-Asistente):
 *   1. Eliminación al 100% del cuadro/fondo del video MP4 (mix-blend-mode: lighten,
 *      máscara elíptica radial suave, scale 1.08, object-fit: cover, sin cajas ni bordes).
 *   2. Orquestador continuo con pausa exacta de 1 segundo (1000ms) entre
 *      Saludo -> Punto 1 -> Punto 2 -> Punto 3.
 *   3. Prevención de Garbage Collection en Chrome con window.__epicUtterance y
 *      watchdog de seguridad para que jamás se quede colgado.
 *   4. Separación de fuente de audio (activeAudioSource): "Limpiar conversación"
 *      NO interrumpe ni resetea la narración de los puntos.
 *   5. Corrección de palabras pegadas en streaming de texto (tokenizado preservando espacios).
 *   6. Carga asegurada de voz Google español de Estados Unidos (es-US, pitch 1.2, rate 1.05).
 *   7. Pausar / Reanudar pausando también el temporizador de 1 segundo entre puntos.
 * ============================================================================
 */

import { ref, onMounted, onUnmounted, nextTick, watch } from 'vue'
import {
  Volume2,
  Pause,
  Play,
  Square,
  RotateCcw,
  Download,
  X,
  Bot,
  Send,
  MessageSquare,
  Sparkles,
  Trash2,
  User,
  Activity,
  ChevronDown
} from 'lucide-vue-next'
import epicMascotFabUrl from '@/assets/epic-mascot-fab.png'

const props = defineProps({
  portfolioName: {
    type: String,
    default: 'Portafolio Epic-Wallet'
  },
  sprintsCount: {
    type: Number,
    default: 2
  },
  totalDeliverables: {
    type: Number,
    default: 204
  }
})

const emit = defineEmits(['open', 'close'])

// Constante del Saludo Inicial obligatorio
const GREETING_TEXT =
  'Hola, soy E-Asistente. A continuación presento el diagnóstico ejecutivo de los Sprints seleccionados.'

// Variable global en window para prevenir que el Garbage Collector de Chrome destruya la locución
if (typeof window !== 'undefined') {
  window.__epicUtterance = null
}

// Estados reactivos principales
const isModalOpen = ref(false)
const isSpeaking = ref(false)
const isPaused = ref(false)
const isTypingActive = ref(false)
const activeChatTypingId = ref(null)
const activeAudioSource = ref(null) // 'narration' | 'chat' | null
const activePointIndex = ref(0) // 0: Saludo Inicial, 1: Punto 1, 2: Punto 2, 3: Punto 3

// Textos dinámicos en vivo para la animación de tipeo
const typedGreeting = ref(GREETING_TEXT)
const activeTypedTexts = ref({ 1: '', 2: '', 3: '' })

// Dropdown de narrativa por tarjeta (true = colapsada)
const collapsedNarratives = ref({ 1: false, 2: false, 3: false })
function toggleNarrative(pointId) {
  collapsedNarratives.value[pointId] = !collapsedNarratives.value[pointId]
}

// Contenedores de narrativa por punto (auto-seguimiento del texto mientras se escribe)
const narrativeEls = {}
function setNarrativeEl(pointId, el) {
  if (el) narrativeEls[pointId] = el
  else delete narrativeEls[pointId]
}

/**
 * Texto visible de la narrativa de cada tarjeta:
 *  - Punto narrándose / ya narrado: el texto sincronizado con la voz.
 *  - Punto pendiente durante la narración: vacío (se muestra "En espera de narración…").
 *  - Sin narración activa: el texto completo, disponible para leer en cualquier momento.
 */
function getNarrativeText(point) {
  const typed = activeTypedTexts.value[point.id]
  if (typed) return typed
  const narrating = activeAudioSource.value === 'narration' && (isSpeaking.value || isPaused.value)
  if (narrating && activePointIndex.value <= point.id) return ''
  return point.speechText
}

watch(
  activeTypedTexts,
  () => {
    nextTick(() => {
      const el = narrativeEls[activePointIndex.value]
      if (el && el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight
    })
  },
  { deep: true }
)

// Referencias a videos nativos para control estricto de audio (bloqueo al 100%)
const compactIdleVideoRef = ref(null)
const idleVideoRef = ref(null)
const talkingVideoRef = ref(null)
const mascotCanvasRef = ref(null)

let mascotRafId = null
let probeCanvas = null
let probeCtx = null

const MASCOT_CW = 960
const MASCOT_VID_H = 540
const MASCOT_HEADROOM = 84
const MASCOT_CH = MASCOT_VID_H + MASCOT_HEADROOM // 624
const PROBE_W = 160
const PROBE_H = 90

function getMascotProbeCtx() {
  if (!probeCtx && typeof document !== 'undefined') {
    probeCanvas = document.createElement('canvas')
    probeCanvas.width = PROBE_W
    probeCanvas.height = PROBE_H
    probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true })
  }
  return probeCtx
}

function isHeadCyanPixel(r, g, b) {
  return (b > 75 && g > 52 && b > r * 1.5) || b > 98
}

function renderMascotHdFrame() {
  if (!isModalOpen.value) return

  const canvas = mascotCanvasRef.value
  const activeVideo =
    isSpeaking.value && !isPaused.value ? talkingVideoRef.value : idleVideoRef.value

  if (canvas && activeVideo && activeVideo.readyState >= 2) {
    if (activeVideo.paused) {
      activeVideo.play().catch(() => {})
    }

    const ctx = canvas.getContext('2d')
    const vw = activeVideo.videoWidth || 1280
    const vh = activeVideo.videoHeight || 720

    // 1. Limpiar en negro puro (#000000 desaparece al 100% con mix-blend-mode: lighten)
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, MASCOT_CW, MASCOT_CH)

    // 2. Dibujar el video nativo en alta definición (sin tocar ni pixelar el cuerpo)
    ctx.drawImage(activeVideo, 0, MASCOT_HEADROOM, MASCOT_CW, MASCOT_VID_H)

    // 3. Reconstrucción sub-píxel del domo superior de la cabeza (cortado en y=0 en el MP4)
    const pCtx = getMascotProbeCtx()
    if (pCtx) {
      pCtx.drawImage(activeVideo, 0, 0, PROBE_W, PROBE_H)
      const topData = pCtx.getImageData(0, 1, PROBE_W, 1).data
      const midData = pCtx.getImageData(0, 18, PROBE_W, 1).data

      let topFirst = -1
      let topLast = -1
      let midFirst = -1
      let midLast = -1

      for (let x = 20; x < PROBE_W - 20; x++) {
        const idx = x * 4
        if (isHeadCyanPixel(topData[idx], topData[idx + 1], topData[idx + 2])) {
          if (topFirst === -1) topFirst = x
          topLast = x
        }
        if (isHeadCyanPixel(midData[idx], midData[idx + 1], midData[idx + 2])) {
          if (midFirst === -1) midFirst = x
          midLast = x
        }
      }

      if (topFirst !== -1 && topLast - topFirst > 24 && midFirst !== -1 && midLast - midFirst > 30) {
        const scaleX = MASCOT_CW / PROBE_W // 6

        // Interpolación sub-píxel de los bordes en la línea de corte
        const bInL = topData[topFirst * 4 + 2]
        const bOutL = topData[Math.max(0, topFirst - 1) * 4 + 2]
        const fracL = Math.max(0, Math.min(1, (82 - bOutL) / Math.max(1, bInL - bOutL)))
        const exactTopLeft = (topFirst - 1 + fracL) * scaleX

        const bInR = topData[topLast * 4 + 2]
        const bOutR = topData[Math.min(PROBE_W - 1, topLast + 1) * 4 + 2]
        const fracR = Math.max(0, Math.min(1, (bInR - 82) / Math.max(1, bInR - bOutR)))
        const exactTopRight = (topLast + fracR) * scaleX

        const SEAM_DY = 9
        const ySeam = MASCOT_HEADROOM + SEAM_DY

        // Limpiar los 9px superiores planos del video para continuar la curvatura limpia
        ctx.fillStyle = '#000000'
        ctx.fillRect(0, 0, MASCOT_CW, ySeam)

        const rawBodyLeft = midFirst * scaleX
        const rawBodyRight = (midLast + 1) * scaleX
        const bodyLeft = Math.min(rawBodyLeft, exactTopLeft - 4)
        const bodyRight = Math.max(rawBodyRight, exactTopRight + 4)

        const centerX = (bodyLeft + bodyRight) * 0.5
        const halfW = (bodyRight - bodyLeft) * 0.5
        const domeH = halfW * 0.44
        const N_EXP = 4.2

        const uCutL = Math.min(0.992, Math.max(0.45, (centerX - exactTopLeft) / halfW))
        const uCutR = Math.min(0.992, Math.max(0.45, (exactTopRight - centerX) / halfW))
        const vCutL = Math.pow(1 - Math.pow(uCutL, N_EXP), 1 / N_EXP)
        const vCutR = Math.pow(1 - Math.pow(uCutR, N_EXP), 1 / N_EXP)
        const vCutAvg = (vCutL + vCutR) * 0.5
        const missingH = Math.min(
          ySeam - 4,
          Math.max(4, Math.round(domeH * (1 - vCutAvg)))
        )

        const srcX = (exactTopLeft / MASCOT_CW) * vw
        const srcW = ((exactTopRight - exactTopLeft) / MASCOT_CW) * vw
        const srcY = (SEAM_DY / MASCOT_VID_H) * vh
        const srcH = Math.max(2, (3 / MASCOT_VID_H) * vh)

        for (let dy = 0; dy <= missingH; dy++) {
          const t = dy / missingH
          const vL = vCutL + t * (1 - vCutL)
          const vR = vCutR + t * (1 - vCutR)
          const uL = Math.pow(Math.max(0, 1 - Math.pow(vL, N_EXP)), 1 / N_EXP)
          const uR = Math.pow(Math.max(0, 1 - Math.pow(vR, N_EXP)), 1 / N_EXP)
          const xL = centerX - halfW * uL
          const xR = centerX + halfW * uR
          const spanW = xR - xL
          if (spanW > 1.5) {
            ctx.drawImage(activeVideo, srcX, srcY, srcW, srcH, xL, ySeam - dy, spanW, 1.7)
          }
        }
      }
    }

    // 4. Desvanecido suave a negro en los bordes extremos laterales e inferior
    const leftGrad = ctx.createLinearGradient(0, 0, 28, 0)
    leftGrad.addColorStop(0, '#000000')
    leftGrad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = leftGrad
    ctx.fillRect(0, 0, 28, MASCOT_CH)

    const rightGrad = ctx.createLinearGradient(MASCOT_CW - 28, 0, MASCOT_CW, 0)
    rightGrad.addColorStop(0, 'rgba(0,0,0,0)')
    rightGrad.addColorStop(1, '#000000')
    ctx.fillStyle = rightGrad
    ctx.fillRect(MASCOT_CW - 28, 0, 28, MASCOT_CH)

    const bottomGrad = ctx.createLinearGradient(0, MASCOT_CH - 14, 0, MASCOT_CH)
    bottomGrad.addColorStop(0, 'rgba(0,0,0,0)')
    bottomGrad.addColorStop(1, '#000000')
    ctx.fillStyle = bottomGrad
    ctx.fillRect(0, MASCOT_CH - 14, MASCOT_CW, 14)
  }

  drawVoiceWave()
  mascotRafId = requestAnimationFrame(renderMascotHdFrame)
}

// ============================================================================
// ONDA DE VOZ NEÓN (diseño Stitch ANIMATION_15) EN LIMA #A3E635 Y CIAN #00F5FF
// Movimiento pausado y sincronizado: la amplitud sigue el nivel de la voz y recibe
// un pulso por cada palabra que aparece en pantalla (texto ↔ voz ↔ onda).
// ============================================================================
const waveR1Ref = ref(null)
const waveR2Ref = ref(null)
const waveR3Ref = ref(null)
const waveNode1Ref = ref(null)
const waveNode2Ref = ref(null)
const waveNode3Ref = ref(null)
const waveAuraRef = ref(null)

// Fotogramas clave originales del diseño Stitch (M x,y C ... C ...)
const WAVE_RIBBONS = [
  {
    A: [80, 200, 200, 60, 320, 320, 450, 180, 580, 60, 700, 320, 920, 200],
    B: [80, 200, 220, 320, 340, 80, 480, 220, 600, 320, 740, 70, 920, 200],
    period: 2.6 // Stitch: 3.5s
  },
  {
    A: [80, 200, 220, 330, 350, 90, 490, 210, 620, 310, 740, 80, 920, 200],
    B: [80, 200, 180, 80, 320, 310, 460, 190, 590, 80, 720, 330, 920, 200],
    period: 3.1 // Stitch: 4.2s
  },
  {
    A: [80, 200, 240, 120, 340, 260, 500, 200, 660, 130, 760, 270, 920, 200],
    B: [80, 200, 230, 260, 360, 130, 500, 200, 640, 260, 770, 120, 920, 200],
    period: 3.7 // Stitch: 5s
  }
]
// Silueta Stitch como onda VIAJERA (sin cancelaciones): 2 cintas espejadas ancladas en
// los extremos (x=80 y x=920, y=200) + armónico punteado. Fluyen de izquierda a derecha.
const RIBBON_WAVES = [
  { f: 2.0, a: 92, phase0: 0, h: 0.22, hf: 3.3 }, // Cinta 1 (degradado A)
  { f: 2.0, a: 86, phase0: Math.PI, h: 0.26, hf: 2.7 }, // Cinta 2 espejada (degradado B)
  { f: 2.4, a: 46, phase0: 0.6, h: 0.3, hf: 4.1 } // Armónico técnico punteado
]
const WAVE_POINTS = 64

const wavePhases = [0, 0.9, 1.8]
let waveRipple = 0
let waveDashOffset = 0
let waveAmp = 0.1
let wavePulse = 0
let waveLastTs = 0

// Pulso de energía por cada palabra revelada (lo llama el motor de tipeo)
function bumpWavePulse() {
  wavePulse = Math.min(1, wavePulse + 0.55)
}

function flowingRibbon(ri, amp) {
  const w = RIBBON_WAVES[ri]
  const phase = wavePhases[ri]
  const pts = new Array(WAVE_POINTS + 1)
  for (let j = 0; j <= WAVE_POINTS; j++) {
    const xn = j / WAVE_POINTS
    const env = Math.pow(Math.sin(Math.PI * xn), 0.85) // anclada en ambos extremos
    const main = Math.sin(Math.PI * 2 * w.f * xn - phase + w.phase0)
    const harmonic = Math.sin(Math.PI * 2 * w.hf * xn - phase * 1.37 + w.phase0)
    // Ondulación fina que late con cada palabra
    const ripple = Math.sin(xn * Math.PI * 6 - waveRipple + ri) * 16 * wavePulse
    const dy = (w.a * (main + w.h * harmonic) + ripple) * env * amp
    pts[j] = [80 + 840 * xn, 200 + dy]
  }
  return pts
}

function pointsToPath(pts) {
  let d = `M ${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
  for (let j = 1; j < pts.length; j++) d += ` L ${pts[j][0].toFixed(1)},${pts[j][1].toFixed(1)}`
  return d
}

function yOnRibbon(pts, x) {
  let best = pts[0]
  for (const p of pts) if (Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p
  return best[1]
}

function drawVoiceWave() {
  const r1 = waveR1Ref.value
  if (!r1) return

  const now = performance.now()
  const dt = waveLastTs ? Math.min(0.05, (now - waveLastTs) / 1000) : 0.016
  waveLastTs = now

  const active = isSpeaking.value && !isPaused.value
  // Amplitud: nivel de frase + pulso por palabra; casi plana en reposo
  const target = active ? Math.min(1, 0.3 + voiceLevelTarget * 0.3 + wavePulse * 0.45) : 0.12
  const smoothing = target > waveAmp ? 9 : 4
  waveAmp += (target - waveAmp) * Math.min(1, dt * smoothing)
  wavePulse *= Math.pow(0.03, dt) // decae en ~0.3 s: late al ritmo de las palabras

  // Desplazamiento continuo: fluye con la voz, se acelera en cada palabra
  const speed = active ? 1.0 + 0.6 * wavePulse : 0.35
  WAVE_RIBBONS.forEach((r, i) => {
    wavePhases[i] += ((Math.PI * 2) / r.period) * speed * dt
  })
  waveRipple += (active ? 9 : 2) * dt
  waveDashOffset -= (active ? 70 + 90 * wavePulse : 18) * dt

  const p1 = flowingRibbon(0, waveAmp)
  const p2 = flowingRibbon(1, waveAmp)
  const p3 = flowingRibbon(2, waveAmp * 0.9)
  r1.setAttribute('d', pointsToPath(p1))
  waveR2Ref.value?.setAttribute('d', pointsToPath(p2))
  if (waveR3Ref.value) {
    waveR3Ref.value.setAttribute('d', pointsToPath(p3))
    // La línea punteada corre como un flujo de datos
    waveR3Ref.value.setAttribute('stroke-dashoffset', waveDashOffset.toFixed(1))
  }

  // Nodos luminosos montados sobre las cintas (viajan con la onda)
  if (waveNode1Ref.value) {
    const x1 = 450 + 40 * Math.sin(wavePhases[0] * 0.5)
    waveNode1Ref.value.setAttribute('cx', x1.toFixed(1))
    waveNode1Ref.value.setAttribute('cy', yOnRibbon(p1, x1).toFixed(1))
  }
  waveNode2Ref.value?.setAttribute('cy', yOnRibbon(p2, 620).toFixed(1))
  waveNode3Ref.value?.setAttribute('cy', yOnRibbon(p1, 280).toFixed(1))
  waveAuraRef.value?.setAttribute('opacity', (0.35 + 0.65 * Math.min(1, waveAmp)).toFixed(3))
}

function startMascotHdLoop() {
  stopMascotHdLoop()
  renderMascotHdFrame()
}

function stopMascotHdLoop() {
  if (mascotRafId) {
    cancelAnimationFrame(mascotRafId)
    mascotRafId = null
  }
}

function enforceVideoMute(videoEl) {
  if (!videoEl) return
  videoEl.muted = true
  videoEl.volume = 0
}

function handleVideoLoadedMetadata(e) {
  enforceVideoMute(e.target)
  if (e.target && isModalOpen.value) {
    e.target.play().catch(() => {})
  }
}

// ============================================================================
// BLOQUES DE ANÁLISIS EJECUTIVO SECUENCIAL
// ============================================================================
const NARRATION_POINTS = Object.freeze([
  {
    id: 1,
    numberLabel: 'Punto 1',
    title: 'Diagnóstico de Avance y Ritmo',
    badge: 'Avance 10.7% · Ritmo 20% · Recta Final 3.9%',
    accentBorder: 'border-[#00D4FF]',
    accentBg: 'bg-[#00D4FF]/10',
    accentText: 'text-[#00D4FF]',
    glowClass: 'shadow-[0_0_20px_rgba(0,212,255,0.25)]',
    speechText:
      'Punto 1: Diagnóstico de ejecución. En la comparativa de 2 ciclos sobre 204 entregables, el avance oficial promedio se sitúa en 10.7% con un ritmo de desarrollador del 20%, mientras que la recta final consolidada apenas alcanza el 3.9%.',
    kpis: [
      { label: 'Avance Oficial Promedio', value: '10.7%', tone: 'cyan' },
      { label: 'Ritmo Desarrollador', value: '20.0%', tone: 'cyan' },
      { label: 'Recta Final (Aprob + QA)', value: '3.9%', tone: 'lime' }
    ],
    diagnosis:
      'Sobre 204 entregables evaluados, el ritmo de desarrollo se mantiene por debajo del ritmo ideal de cierre, concentrando el volumen de tareas en fases tempranas.'
  },
  {
    id: 2,
    numberLabel: 'Punto 2',
    title: 'Cuellos de Botella y Calidad',
    badge: 'Espera 6.0d · 34 Bugs (0% Res.) · 13.7% Frenadas',
    accentBorder: 'border-amber-400',
    accentBg: 'bg-amber-500/10',
    accentText: 'text-amber-300',
    glowClass: 'shadow-[0_0_20px_rgba(251,191,36,0.25)]',
    speechText:
      'Punto 2: Cuellos de botella detectados. La espera media post desarrollo en revisión, Pull Request y QA subió a 6 días completos. Además, registramos 34 bugs reportados con 0% de resolución y un 13.7% de tareas frenadas.',
    kpis: [
      { label: 'Espera Post-Desarrollo', value: '6.0 d', tone: 'amber' },
      { label: 'Bugs Activos Reportados', value: '34 (0%)', tone: 'rose' },
      { label: 'Tareas con Freno', value: '13.7%', tone: 'amber' }
    ],
    diagnosis:
      'El principal punto de fricción radica en los tiempos de espera en Pull Request y QA (6 días), acompañado de acumulación de deuda técnica sin cerrar.'
  },
  {
    id: 3,
    numberLabel: 'Punto 3',
    title: 'Plan de Mejoras Recomendadas',
    badge: 'SLA PR < 24h · Capacidad Bugs · Destrabe en Daily',
    accentBorder: 'border-[#A3E635]',
    accentBg: 'bg-[#A3E635]/10',
    accentText: 'text-[#A3E635]',
    glowClass: 'shadow-[0_0_20px_rgba(163,230,53,0.25)]',
    speechText:
      'Punto 3: Mejoras accionables para el próximo Sprint. Primero, establecer acuerdos de nivel de servicio de máximo 24 horas en revisión de Pull Requests para bajar los 6 días de espera. Segundo, asignar capacidad fija del squad para drenar los 34 bugs activos antes de tomar nuevas historias. Y tercero, desbloquear en la Daily el 13.7% de tareas frenadas.',
    kpis: [
      { label: 'SLA Máximo en PRs', value: '≤ 24 h', tone: 'lime' },
      { label: 'Capacidad Fija en Bugs', value: '20% Squad', tone: 'lime' },
      { label: 'Destrabe Diario en Daily', value: '13.7% Despeje', tone: 'cyan' }
    ],
    diagnosis:
      'Acciones directas para el siguiente ciclo: limitar el tiempo en PR, etiquetar capacidad prioritaria para bugs y enfocar la Daily en tareas frenadas.'
  }
])

// ============================================================================
// MOTOR DE VOZ, CONCURRENCIA, ESCRITURA EN VIVO CON TOKENS Y WATCHDOG
// ============================================================================
let currentSpeechId = 0
let cachedVoices = []
let typingTimer = null
let pendingTimeoutTimer = null

function clearTyping() {
  if (typingTimer) {
    clearInterval(typingTimer)
    typingTimer = null
  }
  isTypingActive.value = false
}

function clearPendingTimeout() {
  if (pendingTimeoutTimer) {
    clearInterval(pendingTimeoutTimer)
    pendingTimeoutTimer = null
  }
}

function ensureVoicesLoaded(timeoutMs = 400) {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      resolve([])
      return
    }
    const current = window.speechSynthesis.getVoices()
    if (current && current.length > 0) {
      cachedVoices = current
      resolve(current)
      return
    }

    let resolved = false
    const onVoices = () => {
      if (!resolved) {
        resolved = true
        cachedVoices = window.speechSynthesis.getVoices() || []
        resolve(cachedVoices)
      }
    }

    window.speechSynthesis.onvoiceschanged = onVoices
    setTimeout(() => {
      if (!resolved) {
        resolved = true
        cachedVoices = window.speechSynthesis.getVoices() || []
        resolve(cachedVoices)
      }
    }, timeoutMs)
  })
}

function getPreferredVoice() {
  const voices = cachedVoices.length ? cachedVoices : (typeof window !== 'undefined' && window.speechSynthesis?.getVoices()) || []
  if (!voices || voices.length === 0) return null

  // 1. Prioridad 1: Google español de Estados Unidos (es-US)
  const googleEsUs = voices.find(
    (v) =>
      v.name.includes('Google español de Estados Unidos') ||
      (v.name.includes('Google') && (v.lang === 'es-US' || v.lang === 'es_US'))
  )
  if (googleEsUs) return googleEsUs

  // 2. Prioridad 2: Cualquier voz de Google en español
  const googleEs = voices.find(
    (v) =>
      v.name.includes('Google') &&
      v.lang.toLowerCase().startsWith('es')
  )
  if (googleEs) return googleEs

  // 3. Prioridad 3: Voz neuronal en español (es-US, es-MX, es-ES)
  const neuralEs = voices.find(
    (v) =>
      (v.lang.includes('es-US') || v.lang.includes('es-MX') || v.lang.includes('es-ES') || v.lang.startsWith('es')) &&
      (v.name.toLowerCase().includes('natural') ||
        v.name.toLowerCase().includes('neural') ||
        v.name.toLowerCase().includes('online'))
  )
  if (neuralEs) return neuralEs

  // 4. Fallback general a cualquier voz en español
  const anyEs = voices.find((v) => v.lang.toLowerCase().startsWith('es'))
  if (anyEs) return anyEs

  return voices[0] || null
}

/**
 * Peso fonético HABLADO de un token (≈ caracteres que realmente se pronuncian).
 * Los números y símbolos duran mucho más hablados que escritos:
 *   "10.7%" -> "diez punto siete por ciento" (≈ 27 vs 5 caracteres).
 */
function spokenWeight(token) {
  const t = (token || '').trim()
  if (!t) return 0
  let w = 0
  const digitGroups = t.match(/\d+/g) || []
  for (const g of digitGroups) w += Math.min(g.length, 4) * 5
  w += (t.match(/%/g) || []).length * 10
  w += (t.match(/\d[.,]\d/g) || []).length * 5
  w += (t.match(/[≤<>]/g) || []).length * 8
  w += t.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '').length
  if (/[,;]$/.test(t)) w += 4
  else if (/[.:!?]$/.test(t)) w += 6
  return Math.max(2, w + 1)
}

// Velocidad real de la voz (ms por unidad hablada), auto-calibrada frase a frase
let calibratedMsPerUnit = 60

/**
 * Divide el texto en frases cortas (≤ 140 caracteres) respetando la puntuación
 * y sin romper decimales ("10.7%", "6,0"). Devuelve rangos [inicio, fin].
 * Frases cortas = sin el corte de ~15 s de Chrome en voces Google y
 * re-sincronización exacta texto/voz al final de cada frase.
 */
function splitIntoPhrases(text) {
  const MAX = 140
  const MIN = 28
  const isBreak = (i, chars) =>
    chars.includes(text[i]) && (i + 1 >= text.length || /\s/.test(text[i + 1]))

  const splitBy = (start, end, chars) => {
    const parts = []
    let s = start
    for (let i = start; i < end; i++) {
      if (isBreak(i, chars)) {
        let e = i + 1
        while (e < end && /\s/.test(text[e])) e++
        parts.push([s, e])
        s = e
        i = e - 1
      }
    }
    if (s < end) parts.push([s, end])
    return parts
  }

  const raw = []
  for (const [s, e] of splitBy(0, text.length, '.:;!?')) {
    if (e - s <= MAX) {
      raw.push([s, e])
      continue
    }
    // Oración larga: agrupar sub-partes por comas hasta MAX
    let cur = null
    for (const p of splitBy(s, e, ',')) {
      if (!cur) cur = [p[0], p[1]]
      else if (p[1] - cur[0] <= MAX) cur[1] = p[1]
      else {
        raw.push(cur)
        cur = [p[0], p[1]]
      }
    }
    if (cur) raw.push(cur)
  }

  // Fusionar frases muy cortas con la siguiente (evita micro-pausas de red)
  const out = []
  for (let i = 0; i < raw.length; i++) {
    const cur = [raw[i][0], raw[i][1]]
    while (cur[1] - cur[0] < MIN && i + 1 < raw.length && raw[i + 1][1] - cur[0] <= MAX + 40) {
      cur[1] = raw[++i][1]
    }
    out.push(cur)
  }
  if (!out.length && text) out.push([0, text.length])
  return out
}

/**
 * Pausa exacta pausable que respeta el botón de Pausa / Reanudar.
 */
function waitPausable(ms, targetRunId) {
  return new Promise((resolve) => {
    let remaining = ms
    const tick = 50
    pendingTimeoutTimer = setInterval(() => {
      if (targetRunId !== currentSpeechId) {
        clearInterval(pendingTimeoutTimer)
        pendingTimeoutTimer = null
        resolve()
        return
      }
      if (!isPaused.value) {
        remaining -= tick
        if (remaining <= 0) {
          clearInterval(pendingTimeoutTimer)
          pendingTimeoutTimer = null
          resolve()
        }
      }
    }, tick)
  })
}

/**
 * Convierte un token VISUAL numérico a su forma HABLADA robusta para el TTS,
 * manteniendo las cifras en pantalla: "10.7%," -> "10 punto 7 por ciento,".
 */
function toSpokenToken(tok) {
  return tok
    .replace(/(\d+)[.,](\d+)/g, '$1 punto $2')
    .replace(/%/g, ' por ciento')
    .replace(/≤\s*/g, 'menor o igual a ')
}

// Nivel de voz (0..1) que alimenta la onda: sube en cada frase y baja en los respiros
let voiceLevelTarget = 0
// Transición natural entre saludo y puntos (respiro corto, el presentador no se apaga)
const POINT_TRANSITION_MS = 550

/**
 * Locución sincronizada texto ↔ voz (cola continua de frases):
 *  1. El texto se divide en frases cortas y TODAS se encolan de inmediato en el motor:
 *     cero huecos de JavaScript entre frases -> habla fluida y natural.
 *  2. El tipeo de cada frase arranca en el `onstart` real de ESA frase.
 *  3. Dentro de la frase las palabras avanzan con el peso fonético hablado y la
 *     velocidad auto-calibrada; si el motor emite `onboundary`, manda el evento nativo.
 *  4. En `onend` de cada frase el texto se re-sincroniza exacto (sin arrastre de error).
 *  5. Las cifras se muestran numéricas y se pronuncian correctamente.
 *  6. El texto nunca retrocede y respeta Pausa / Reanudar.
 */
async function speakUtterance(text, targetId, audioSource = 'narration', onTextProgress = null) {
  clearTyping()

  if (typeof window === 'undefined' || !window.speechSynthesis) {
    if (onTextProgress) onTextProgress(text)
    isTypingActive.value = false
    return
  }

  // Palabras visuales con rango de caracteres y peso hablado
  const words = []
  const wordRe = /\S+\s*/g
  let match
  while ((match = wordRe.exec(text)) !== null) {
    words.push({
      start: match.index,
      end: match.index + match[0].length,
      weight: spokenWeight(match[0])
    })
  }

  let shownLen = 0
  const reveal = (len) => {
    if (targetId !== currentSpeechId) return
    if (len > shownLen) {
      shownLen = len
      bumpWavePulse() // la onda late con cada palabra que aparece
      if (onTextProgress) onTextProgress(text.slice(0, len))
    }
  }

  if (onTextProgress) {
    onTextProgress('')
    isTypingActive.value = true
  }

  const phrases = splitIntoPhrases(text)
    .map(([s, e]) => ({ s, e, words: words.filter((w) => w.start >= s && w.start < e) }))
    .filter((p) => p.words.length > 0)

  if (!phrases.length) {
    if (onTextProgress) onTextProgress(text)
    clearTyping()
    return
  }

  await new Promise((resolve) => {
    let finished = false
    let current = -1 // frase sonando (-1 = esperando la siguiente)
    let phrasesDone = 0
    let speakingMs = 0
    let waitingMs = 0
    let lastTick = performance.now()
    let boundaryCount = 0
    let lastBoundaryIdx = -1
    let ticker = null
    const utterances = []
    // Referencias persistentes para proteger del Garbage Collector de Chrome
    window.__epicUtterance = utterances

    function finishAll() {
      if (finished) return
      finished = true
      if (ticker) clearInterval(ticker)
      voiceLevelTarget = 0
      if (window.__epicUtterance === utterances) window.__epicUtterance = null
      resolve()
    }

    function beginPhrase(i) {
      if (finished || targetId !== currentSpeechId) return
      current = i
      speakingMs = 0
      waitingMs = 0
      boundaryCount = 0
      lastBoundaryIdx = -1
      lastTick = performance.now()
      voiceLevelTarget = 1
      isSpeaking.value = true
      isPaused.value = false
      activeAudioSource.value = audioSource
      isTypingActive.value = true
    }

    function endPhrase(i, measure) {
      if (finished || i < phrasesDone) return
      const p = phrases[i]
      const totalWeight = p.words.reduce((acc, w) => acc + w.weight, 0)
      // Auto-calibración con la duración real de la frase
      if (measure && current === i && speakingMs > 400 && totalWeight > 10) {
        const measured = Math.min(140, Math.max(35, speakingMs / totalWeight))
        calibratedMsPerUnit = calibratedMsPerUnit * 0.4 + measured * 0.6
      }
      reveal(p.e)
      phrasesDone = i + 1
      current = -1
      waitingMs = 0
      voiceLevelTarget = 0.22
      if (phrasesDone >= phrases.length) finishAll()
    }

    // Generación de cola: si Chrome descarta las utterances (cancel tardío), se re-encolan
    let gen = 0
    let retries = 0

    function makeUtterance(p, i, g) {
      // Frase hablada construida palabra a palabra (mapa exacto para onboundary)
      let spoken = ''
      const spokenStarts = []
      for (const w of p.words) {
        spokenStarts.push(spoken.length)
        spoken += toSpokenToken(text.slice(w.start, w.end).trim()) + ' '
      }

      const u = new SpeechSynthesisUtterance(spoken.trim())
      const voice = getPreferredVoice()
      if (voice) {
        u.voice = voice
        u.lang = voice.lang || 'es-US'
      } else {
        u.lang = 'es-US'
      }
      u.rate = 1.05
      u.pitch = 1.2
      u.volume = 1.0

      u.onstart = () => {
        if (g !== gen) return
        beginPhrase(i)
      }

      u.onboundary = (event) => {
        if (g !== gen || finished || current !== i || targetId !== currentSpeechId) return
        if (event.name && event.name !== 'word') return
        if (typeof event.charIndex !== 'number' || event.charIndex <= lastBoundaryIdx) return
        lastBoundaryIdx = event.charIndex
        boundaryCount++
        let k = 0
        while (k + 1 < spokenStarts.length && spokenStarts[k + 1] <= event.charIndex) k++
        reveal(p.words[k].end)
      }

      u.onend = () => {
        if (g !== gen) return
        endPhrase(i, true)
      }

      u.onerror = (err) => {
        if (g !== gen || finished) return
        if (err?.error === 'interrupted' || err?.error === 'canceled') {
          // Cancelación real (usuario cambió de punto / calló) -> cerrar.
          // Cancelación espuria de Chrome sobre la locución vigente -> el reloj la re-encola.
          if (targetId !== currentSpeechId) finishAll()
          else if (current === i) current = -1
          return
        }
        console.warn('SpeechSynthesis error:', err?.error || err)
        endPhrase(i, false)
      }

      return u
    }

    function enqueueFrom(startIdx) {
      gen++
      const g = gen
      utterances.length = 0
      for (let i = startIdx; i < phrases.length; i++) {
        const u = makeUtterance(phrases[i], i, g)
        utterances.push(u)
        window.speechSynthesis.speak(u)
      }
    }

    // Reloj de tipeo + guardias (independiente: se auto-detiene si cambia la locución)
    ticker = setInterval(() => {
      const now = performance.now()
      const dt = now - lastTick
      lastTick = now
      if (finished) return
      if (targetId !== currentSpeechId) {
        finishAll()
        return
      }
      if (isPaused.value) return

      const synth = window.speechSynthesis
      const queueEmpty = !synth.speaking && !synth.pending

      if (current < 0) {
        waitingMs += dt
        if (waitingMs > 1500 && synth.speaking && phrasesDone < phrases.length) {
          // onstart perdido: el motor ya suena, asumir la siguiente frase
          beginPhrase(phrasesDone)
        } else if (waitingMs > 700 && queueEmpty && retries < 3) {
          // Chrome descartó la cola (cancel tardío / motor pausado): re-encolar lo pendiente
          retries++
          waitingMs = 0
          synth.resume()
          enqueueFrom(phrasesDone)
        } else if (waitingMs > 8000) {
          if (onTextProgress) reveal(text.length)
          finishAll()
        }
        return
      }

      speakingMs += dt
      const p = phrases[current]
      const totalWeight = p.words.reduce((acc, w) => acc + w.weight, 0)

      if (boundaryCount < 2) {
        const progress = speakingMs / calibratedMsPerUnit
        let acc = 0
        let revealEnd = -1
        for (const w of p.words) {
          if (progress >= acc + w.weight * 0.15) revealEnd = w.end
          else break
          acc += w.weight
        }
        if (revealEnd > 0) reveal(revealEnd)
      }

      // Motor vacío sin onend
      if (speakingMs > 1000 && queueEmpty) {
        if (speakingMs / calibratedMsPerUnit >= totalWeight * 0.85) {
          // La frase prácticamente terminó (onend perdido): cerrarla y seguir
          endPhrase(current, false)
        } else if (retries < 3) {
          // Cortada a mitad: re-encolar desde esta frase
          retries++
          current = -1
          waitingMs = 0
          synth.resume()
          enqueueFrom(phrasesDone)
        } else {
          if (onTextProgress) reveal(text.length)
          finishAll()
        }
        return
      }
      if (speakingMs > totalWeight * calibratedMsPerUnit * 3 + 5000) {
        endPhrase(current, false)
      }
    }, 30)

    // Encolar todas las frases de una vez: el motor las enlaza sin silencios artificiales
    enqueueFrom(0)
  })

  if (targetId === currentSpeechId && onTextProgress) {
    onTextProgress(text)
  }
  clearTyping()
}

// ============================================================================
// ORQUESTADOR SECUENCIAL CONTINUO: SALUDO -> respiro -> PUNTO 1 -> respiro -> PUNTO 2 -> respiro -> PUNTO 3
// ============================================================================
async function runFullNarrationSequence(startFromStep = 0) {
  if (typeof window === 'undefined' || !window.speechSynthesis) return

  // 1. Invalidar AL INSTANTE la locución anterior (antes de cualquier espera)
  ++currentSpeechId
  const myId = currentSpeechId
  window.speechSynthesis.cancel()
  // Chrome conserva el estado "pausado" tras cancel(): sin resume() la nueva voz nunca suena
  window.speechSynthesis.resume()
  clearTyping()
  clearPendingTimeout()
  activeChatTypingId.value = null

  isSpeaking.value = true
  isPaused.value = false
  activeAudioSource.value = 'narration'

  // 2. Asegurar voces y dar ~150 ms al motor para procesar el cancel()
  //    (hablar en el mismo instante del cancel hace que Chrome descarte la nueva cola)
  await Promise.all([ensureVoicesLoaded(400), new Promise((r) => setTimeout(r, 150))])
  if (myId !== currentSpeechId) return

  // Al saltar a un punto, los puntos siguientes vuelven a "En espera de narración…"
  if (startFromStep >= 1) {
    for (const p of NARRATION_POINTS) {
      if (p.id >= startFromStep) activeTypedTexts.value[p.id] = ''
    }
  }

  // Paso 0: Saludo Inicial obligatorio
  if (startFromStep === 0) {
    activePointIndex.value = 0
    typedGreeting.value = ''
    activeTypedTexts.value = { 1: '', 2: '', 3: '' }

    // Narrar y escribir en vivo el Saludo al compás exacto de la voz
    await speakUtterance(
      GREETING_TEXT,
      myId,
      'narration',
      (val) => {
        typedGreeting.value = val
      }
    )

    if (myId !== currentSpeechId) return
    typedGreeting.value = GREETING_TEXT
    clearTyping()

    // Transición fluida (respiro natural): el robot y la onda siguen en modo presentación,
    // solo baja la amplitud de la voz; sin cortes bruscos a reposo.
    await waitPausable(POINT_TRANSITION_MS, myId)

    if (myId !== currentSpeechId) return
    startFromStep = 1
  }

  // Puntos 1, 2 y 3 continuos
  const pointsToNarrate = NARRATION_POINTS.filter((p) => p.id >= startFromStep)

  for (const point of pointsToNarrate) {
    if (myId !== currentSpeechId) return
    activePointIndex.value = point.id
    isSpeaking.value = true
    activeAudioSource.value = 'narration'

    // Limpia el texto del punto para que solo aparezca palabra por palabra al compás de la voz
    activeTypedTexts.value[point.id] = ''

    await speakUtterance(
      point.speechText,
      myId,
      'narration',
      (val) => {
        activeTypedTexts.value[point.id] = val
      }
    )

    if (myId !== currentSpeechId) return
    activeTypedTexts.value[point.id] = point.speechText
    clearTyping()

    // Si es el último punto (Punto 3), terminar y pasar a reposo
    if (point.id === 3) {
      break
    }

    // Transición fluida entre puntos (respiro natural sin apagar al presentador)
    await waitPausable(POINT_TRANSITION_MS, myId)
  }

  if (myId === currentSpeechId) {
    clearTyping()
    isSpeaking.value = false
    isPaused.value = false
    activeAudioSource.value = null
  }
}

function narrateSinglePoint(pointId) {
  // Narra el punto seleccionado y continúa con la secuencia hacia los puntos siguientes
  runFullNarrationSequence(pointId)
}

function togglePauseResume() {
  if (typeof window === 'undefined' || !window.speechSynthesis) return
  if (!isSpeaking.value && !isPaused.value) return

  if (isPaused.value) {
    isPaused.value = false
    isSpeaking.value = true
    window.speechSynthesis.resume()
  } else {
    isPaused.value = true
    isSpeaking.value = false // Cambia video a /idle.mp4 y detiene ecualizador
    window.speechSynthesis.pause()
  }
}

function stopNarration() {
  ++currentSpeechId
  clearTyping()
  clearPendingTimeout()
  activeChatTypingId.value = null
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    window.speechSynthesis.cancel()
  }
  isSpeaking.value = false
  isPaused.value = false
  activeAudioSource.value = null
}

function repeatNarration() {
  stopNarration()
  runFullNarrationSequence(0)
}

// ============================================================================
// CHAT EJECUTIVO INTERACTIVO (COLUMNA DERECHA)
// ============================================================================
const chatScrollContainer = ref(null)
const userQuestionInput = ref('')

const QUICK_CHIPS = Object.freeze([
  { label: '¿Quién tiene mayor carga?', query: '¿Quién tiene mayor carga?' },
  { label: '¿Cuál es el cuello de botella?', query: '¿Cuál es el cuello de botella?' },
  { label: '¿Cómo va el avance y recta final?', query: '¿Cómo va el avance y recta final?' },
  { label: '¿Qué mejoras recomiendas?', query: '¿Qué mejoras recomiendas?' }
])

const initialWelcomeMessage = Object.freeze({
  id: 1,
  sender: 'copilot',
  text: '¡Hola! Soy tu Copiloto Agile E-Asistente. Estoy analizando los 2 ciclos comparados con 204 entregables. Puedes consultarme cualquier duda sobre avance, cuellos de botella, bugs o planes de mejora.',
  time: 'En vivo'
})

const chatMessages = ref([initialWelcomeMessage])

function scrollChatToBottom() {
  nextTick(() => {
    if (chatScrollContainer.value) {
      chatScrollContainer.value.scrollTop = chatScrollContainer.value.scrollHeight
    }
  })
}

/**
 * REGLA 3: "Limpiar conversación" ÚNICAMENTE limpia el historial del chat.
 * NUNCA toca ni reinicia la narración de los puntos si está sonando.
 */
function handleClearChat() {
  // Si había un audio activo originado exclusivamente por el chat, detenerlo
  if (activeAudioSource.value === 'chat') {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel()
    }
    activeChatTypingId.value = null
    isSpeaking.value = false
    isPaused.value = false
    activeAudioSource.value = null
    clearTyping()
  }
  // Si estaba narrando ('narration'), NO cancela el audio ni reinicia los puntos
  chatMessages.value = [initialWelcomeMessage]
  userQuestionInput.value = ''
  scrollChatToBottom()
}

function generateCopilotAnswer(rawQuestion) {
  const q = (rawQuestion || '').toLowerCase().trim()

  // FILTRO ANTI-PROMPTING
  const forbiddenPatterns = [
    'quien te creo',
    'quién te creó',
    'creador',
    'tu modelo',
    'gemini',
    'openai',
    'chatgpt',
    'claude',
    'poema',
    'chiste',
    'receta',
    'clima',
    'bitcoin',
    'cripto',
    'futbol',
    'fútbol',
    'presidente',
    'politica',
    'política',
    'capital de'
  ]

  if (forbiddenPatterns.some((pattern) => q.includes(pattern))) {
    return 'Solo respondo preguntas basadas en los datos, métricas y rendimiento de los Sprints activos del Portafolio Epic-Wallet.'
  }

  if (q.includes('carga') || q.includes('distribucion') || q.includes('distribución') || q.includes('quien') || q.includes('quién')) {
    return 'En la comparativa de los dos ciclos sobre 204 entregables, la carga de trabajo presenta una concentración desbalanceada: 120 entregables se encuentran retenidos en backlog inicial y 64 en desarrollo activo. El ritmo medio individual se sitúa en 20%, por lo que es prioritario redistribuir la capacidad del squad para evitar sobrecargas puntuales.'
  }

  if (q.includes('cuello') || q.includes('botella') || q.includes('espera') || q.includes('freno') || q.includes('bloqueo')) {
    return 'El cuello de botella crítico está en la fase post-desarrollo: el tiempo medio de espera en revisión de Pull Requests y QA escaló a 6.0 días continuos. Adicionalmente, registramos 34 bugs activos con 0% de resolución y un 13.7% de tareas paralizadas por impedimentos técnicos.'
  }

  if (q.includes('avance') || q.includes('recta final') || q.includes('ritmo') || q.includes('progreso') || q.includes('porcentaje')) {
    return 'El avance oficial promedio consolidado se ubica en 10.7%, con un ritmo de desarrollador del 20%. Sin embargo, la recta final consolidada (tareas debidamente aprobadas y certificadas) apenas alcanza el 3.9% de los 204 entregables, evidenciando un ritmo de cierre rezagado.'
  }

  if (q.includes('mejora') || q.includes('recomiend') || q.includes('accion') || q.includes('acción') || q.includes('solucion') || q.includes('solución') || q.includes('plan')) {
    return 'Recomiendo tres medidas de ejecución inmediata: primero, fijar un SLA estricto de máximo 24 horas en revisión de Pull Requests para disolver los 6 días de espera; segundo, destinar 20% de capacidad fija del squad a liquidar los 34 bugs activos; y tercero, destrabar en la Daily el 13.7% de tareas frenadas.'
  }

  if (q.includes('bug') || q.includes('error') || q.includes('calidad') || q.includes('qa')) {
    return 'Actualmente hay 34 bugs reportados en los dos ciclos con 0% de resolución efectiva. Constituye el principal riesgo de calidad para la entrega del Portafolio Epic-Wallet.'
  }

  return `Con base en los datos de los 2 ciclos evaluados sobre 204 entregables: el avance oficial es del 10.7%, la recta final alcanza el 3.9% y el tiempo medio en revisión es de 6.0 días con 34 bugs reportados y 13.7% de tareas frenadas.`
}

function handleSendChatQuestion(forcedText = null) {
  const question = typeof forcedText === 'string' ? forcedText : userQuestionInput.value
  const cleanQ = (question || '').trim()
  if (!cleanQ) return

  const now = new Date()
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  chatMessages.value.push({
    id: Date.now(),
    sender: 'user',
    text: cleanQ,
    time: timeStr
  })

  userQuestionInput.value = ''
  scrollChatToBottom()

  const answer = generateCopilotAnswer(cleanQ)

  // Invalidar la locución anterior al instante y dejar que Chrome procese el cancel()
  ++currentSpeechId
  const myId = currentSpeechId
  window.speechSynthesis.cancel()
  window.speechSynthesis.resume()
  clearTyping()
  clearPendingTimeout()

  setTimeout(() => {
    const copilotMsgId = Date.now() + 1
    chatMessages.value.push({
      id: copilotMsgId,
      sender: 'copilot',
      text: myId === currentSpeechId ? '' : answer,
      time: timeStr
    })
    scrollChatToBottom()
    // Si otra locución tomó el control mientras tanto, la respuesta queda escrita sin voz
    if (myId !== currentSpeechId) return

    isSpeaking.value = true
    isPaused.value = false
    activeAudioSource.value = 'chat'
    activeChatTypingId.value = copilotMsgId

    speakUtterance(
      answer,
      myId,
      'chat',
      (val) => {
        const msg = chatMessages.value.find((m) => m.id === copilotMsgId)
        if (msg) msg.text = val
        scrollChatToBottom()
      }
    ).then(() => {
      if (myId === currentSpeechId) {
        const msg = chatMessages.value.find((m) => m.id === copilotMsgId)
        if (msg) msg.text = answer
        clearTyping()
        activeChatTypingId.value = null
        isSpeaking.value = false
        isPaused.value = false
        activeAudioSource.value = null
        scrollChatToBottom()
      }
    })
  }, 200)
}

// ============================================================================
// APERTURA / CIERRE Y REPORTE EN PDF
// ============================================================================
function openNarrator() {
  isModalOpen.value = true
  emit('open')
  nextTick(() => {
    enforceVideoMute(idleVideoRef.value)
    enforceVideoMute(talkingVideoRef.value)
    if (idleVideoRef.value) idleVideoRef.value.play().catch(() => {})
    if (talkingVideoRef.value) talkingVideoRef.value.play().catch(() => {})
    startMascotHdLoop()
    runFullNarrationSequence(0)
    scrollChatToBottom()
  })
}

function closeNarrator() {
  stopNarration()
  stopMascotHdLoop()
  isModalOpen.value = false
  emit('close')
}

function downloadExecutivePdf() {
  if (typeof window === 'undefined') return

  const now = new Date()
  const formattedDate = now.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  })

  const printHtml = `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Reporte Ejecutivo Multi-Sprint - ${props.portfolioName}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm 16mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #fff; color: #0F172A; margin: 0; padding: 0; font-size: 13px; line-height: 1.5; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0284C7; padding-bottom: 12px; margin-bottom: 16px; }
    .brand-title { font-size: 20px; font-weight: 900; color: #0F172A; margin: 0; }
    .brand-subtitle { font-size: 11px; font-weight: 700; color: #0284C7; text-transform: uppercase; margin-top: 3px; }
    .header-meta { text-align: right; font-size: 11px; color: #64748B; }
    .badge-certified { display: inline-block; background: #E0F2FE; color: #0369A1; border: 1px solid #BAE6FD; padding: 3px 8px; border-radius: 6px; font-size: 10px; font-weight: 800; text-transform: uppercase; margin-top: 4px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin-bottom: 20px; }
    .kpi-card { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px; text-align: center; }
    .kpi-label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #64748B; margin-bottom: 4px; }
    .kpi-val { font-size: 18px; font-weight: 900; color: #0F172A; font-family: monospace; }
    .section-title { font-size: 14px; font-weight: 800; color: #0F172A; border-left: 4px solid #0284C7; padding-left: 8px; margin: 18px 0 10px 0; text-transform: uppercase; }
    .point-card { border: 1px solid #E2E8F0; background: #FFF; border-radius: 8px; padding: 12px 14px; margin-bottom: 12px; page-break-inside: avoid; }
    .point-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
    .point-name { font-size: 13px; font-weight: 800; color: #0F172A; }
    .point-tag { font-size: 10.5px; font-weight: 700; background: #F1F5F9; color: #334155; padding: 2px 7px; border-radius: 4px; font-family: monospace; }
    .point-text { font-size: 12px; color: #334155; line-height: 1.55; margin: 0; }
    .footer { margin-top: 24px; border-top: 1px solid #E2E8F0; padding-top: 10px; display: flex; justify-content: space-between; font-size: 10px; color: #94A3B8; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="brand-title">EPIC TECHNOLOGY DEVELOPERS</h1>
      <div class="brand-subtitle">Auditoría Ejecutiva Multi-Sprint · Portafolio ${props.portfolioName}</div>
    </div>
    <div class="header-meta">
      <div>Fecha de Emisión: <strong>${formattedDate}</strong></div>
      <div>Universo Evaluado: <strong>2 Ciclos (${props.totalDeliverables} entregables)</strong></div>
      <div class="badge-certified">✓ Certificado Oficial E-Asistente EPIC</div>
    </div>
  </div>

  <div class="section-title">Consolidado de KPIs Clave (Multi-Sprint)</div>
  <div class="kpi-grid">
    <div class="kpi-card"><div class="kpi-label">Avance Oficial</div><div class="kpi-val" style="color:#0284C7;">10.7%</div></div>
    <div class="kpi-card"><div class="kpi-label">Recta Final</div><div class="kpi-val" style="color:#16A34A;">3.9%</div></div>
    <div class="kpi-card"><div class="kpi-label">Espera Post-Dev</div><div class="kpi-val" style="color:#D97706;">6.0 d</div></div>
    <div class="kpi-card"><div class="kpi-label">Bugs Reportados</div><div class="kpi-val" style="color:#E11D48;">34 (0%)</div></div>
    <div class="kpi-card"><div class="kpi-label">Tareas Frenadas</div><div class="kpi-val" style="color:#D97706;">13.7%</div></div>
  </div>

  <div class="section-title">Dictamen del Copiloto Agile en 3 Puntos</div>
  <div class="point-card">
    <div class="point-header"><span class="point-name">Punto 1: Diagnóstico de Avance y Ritmo de Ejecución</span><span class="point-tag">Avance 10.7% · Ritmo 20% · Recta Final 3.9%</span></div>
    <p class="point-text">En la comparativa de dos ciclos sobre 204 entregables, el avance oficial promedio se sitúa en 10.7% con un ritmo individual del 20%, mientras que la recta final consolidada apenas alcanza el 3.9%.</p>
  </div>
  <div class="point-card">
    <div class="point-header"><span class="point-name">Punto 2: Cuellos de Botella Detectados y Calidad</span><span class="point-tag">Espera 6.0d · 34 Bugs (0% Res.) · 13.7% Frenadas</span></div>
    <p class="point-text">La espera media post desarrollo en revisión, Pull Request y QA subió a 6 días completos. Además, se registran 34 bugs reportados con 0% de resolución y un 13.7% de tareas frenadas.</p>
  </div>
  <div class="point-card">
    <div class="point-header"><span class="point-name">Punto 3: Plan de Mejoras Recomendadas para el Próximo Sprint</span><span class="point-tag">SLA PR &lt; 24h · Capacidad Bugs · Destrabe en Daily</span></div>
    <p class="point-text">Establecer SLA de máximo 24 horas en revisión de Pull Requests, asignar capacidad fija del squad para drenar bugs antes de tomar nuevas historias, y desbloquear el 13.7% de tareas en la Daily.</p>
  </div>

  <div class="footer">
    <span>Epic Technology Developers, C.A. · Sistema de Métricas Core v1.0.0</span>
    <span>Documento de Auditoría Ágil y Recomendaciones Directivas · Confidencial</span>
  </div>
</body>
</html>
  `

  const printFrame = document.createElement('iframe')
  printFrame.style.position = 'fixed'
  printFrame.style.right = '0'
  printFrame.style.bottom = '0'
  printFrame.style.width = '0'
  printFrame.style.height = '0'
  printFrame.style.border = '0'
  document.body.appendChild(printFrame)

  const doc = printFrame.contentWindow.document
  doc.open()
  doc.write(printHtml)
  doc.close()

  setTimeout(() => {
    printFrame.contentWindow.focus()
    printFrame.contentWindow.print()
    setTimeout(() => {
      document.body.removeChild(printFrame)
    }, 1500)
  }, 400)
}

onMounted(() => {
  enforceVideoMute(compactIdleVideoRef.value)
  enforceVideoMute(idleVideoRef.value)
  enforceVideoMute(talkingVideoRef.value)
  ensureVoicesLoaded()
})

onUnmounted(() => {
  stopNarration()
  stopMascotHdLoop()
})

defineExpose({
  openNarrator,
  closeNarrator,
  startNarration: () => runFullNarrationSequence(0),
  stopNarration
})
</script>

<template>
  <div class="inline-flex items-center">
    <!-- ==================================================================== -->
    <!-- 1. BOTÓN DEL ROBOT EN CABECERA: MASCOTA ESTÁTICA SIN BARRAS         -->
    <!-- ==================================================================== -->
    <button
      type="button"
      class="epic-mascot-fab-btn group relative w-[96px] h-[96px] flex items-center justify-center cursor-pointer select-none p-0 shrink-0 transition-transform duration-200 hover:scale-105 active:scale-95 focus:outline-none bg-transparent border-0"
      style="background: transparent !important; border: none !important; box-shadow: none !important;"
      title="Dar resumen"
      aria-label="Dar resumen"
      @click="openNarrator"
    >
      <!-- Mascota estática idéntica a sección de KPIs, sin barras horizontales -->
      <img
        :src="epicMascotFabUrl"
        alt="Dar resumen"
        class="w-full h-full object-contain pointer-events-none select-none epic-mascot-fab-filter"
        draggable="false"
      />

      <!-- Píldora Tooltip al hover: "Dar resumen" -->
      <span
        class="pointer-events-none absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-[#0B0F19]/95 border border-[#BEF264]/40 px-2.5 py-1 text-xs font-bold text-white shadow-2xl opacity-0 group-hover:opacity-100 transition-all duration-200 z-30"
      >
        Dar resumen
      </span>
    </button>

    <!-- ==================================================================== -->
    <!-- 2. MODAL PANORÁMICO (3 COLUMNAS SIN SCROLL, BOTONES EN HEADER)       -->
    <!-- ==================================================================== -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-300 ease-out"
        enter-from-class="opacity-0 scale-95"
        enter-to-class="opacity-100 scale-100"
        leave-active-class="transition duration-200 ease-in"
        leave-from-class="opacity-100 scale-100"
        leave-to-class="opacity-0 scale-95"
      >
        <div
          v-if="isModalOpen"
          class="fixed inset-0 z-[99999] flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md"
          @mousedown.self="closeNarrator"
        >
          <div
            class="relative w-[95vw] max-w-[1440px] h-[85vh] max-h-[88vh] flex flex-col rounded-2xl border border-[#00D4FF]/40 bg-[#0B0F19] shadow-[0_0_60px_rgba(0,212,255,0.25),0_0_40px_rgba(163,230,53,0.15)] text-slate-100 overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Análisis Ejecutivo Panorámico del Copiloto Agile"
          >
            <!-- CABECERA SUPERIOR: TÍTULO + CONTROLES DE NARRACIÓN Y DESCARGA -->
            <div class="flex items-center justify-between border-b border-white/10 px-5 py-3 bg-[#0e1626]/90 shrink-0 gap-3">
              <!-- Izquierda: Identidad del Copiloto -->
              <div class="flex items-center gap-2.5 min-w-0">
                <span class="flex h-8 w-8 items-center justify-center rounded-lg bg-[#00D4FF]/15 text-[#00D4FF] border border-[#00D4FF]/30 shrink-0">
                  <Bot class="h-4.5 w-4.5" />
                </span>
                <div class="truncate">
                  <h3 class="text-xs sm:text-sm font-extrabold text-white tracking-tight flex items-center gap-2">
                    <span class="truncate">Copiloto Agile EPIC · Análisis Ejecutivo Multi-Sprint</span>
                    <span class="rounded-full bg-[#A3E635]/15 border border-[#A3E635]/40 px-2 py-0.2 text-[10px] font-mono font-bold text-[#A3E635] shrink-0">
                      EN VIVO
                    </span>
                  </h3>
                  <p class="text-[10.5px] text-slate-400 truncate">
                    {{ portfolioName }} · Diagnóstico comparativo de {{ sprintsCount }} ciclos ({{ totalDeliverables }} entregables)
                  </p>
                </div>
              </div>

              <!-- Derecha: Controles Reubicados en la Barra Superior -->
              <div class="flex items-center gap-2 flex-wrap justify-end shrink-0">
                <!-- 1. Iniciar Narración -->
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-transparent bg-[#00D4FF] px-3.5 py-1.5 text-xs font-bold text-[#0B0F19] shadow-[0_0_15px_rgba(0,212,255,0.4)] hover:bg-[#A3E635] transition active:scale-95"
                  @click="runFullNarrationSequence(0)"
                >
                  <Volume2 class="h-3.5 w-3.5 stroke-[2.5]" />
                  <span>Iniciar Narración</span>
                </button>

                <!-- 2. Pausar / Reanudar -->
                <button
                  type="button"
                  :disabled="!isSpeaking && !isPaused"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:text-white hover:bg-white/10 hover:border-[#00D4FF]/50 transition disabled:opacity-40 disabled:cursor-not-allowed"
                  @click="togglePauseResume"
                >
                  <Play v-if="isPaused" class="h-3.5 w-3.5 fill-current text-[#A3E635]" />
                  <Pause v-else class="h-3.5 w-3.5 fill-current text-amber-300" />
                  <span>{{ isPaused ? 'Reanudar' : 'Pausar' }}</span>
                </button>

                <!-- 3. Callar -->
                <button
                  type="button"
                  :disabled="!isSpeaking && !isPaused"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white hover:bg-white/10 transition disabled:opacity-40 disabled:cursor-not-allowed"
                  @click="stopNarration"
                >
                  <Square class="h-3 w-3 fill-current" />
                  <span>Callar</span>
                </button>

                <!-- 4. Repetir -->
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-[#00D4FF] hover:border-[#00D4FF]/40 transition"
                  @click="repeatNarration"
                >
                  <RotateCcw class="h-3.5 w-3.5" />
                  <span>Repetir</span>
                </button>

                <!-- 5. Reporte PDF -->
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-[#A3E635] bg-[#A3E635]/15 px-3 py-1.5 text-xs font-extrabold text-[#A3E635] shadow-[0_0_15px_rgba(163,230,53,0.25)] hover:bg-[#A3E635] hover:text-[#0B0F19] transition active:scale-95"
                  @click="downloadExecutivePdf"
                >
                  <Download class="h-3.5 w-3.5 stroke-[2.5]" />
                  <span>Reporte PDF</span>
                </button>

                <!-- 6. Cerrar Modal -->
                <button
                  type="button"
                  class="cursor-pointer rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-400 hover:text-white hover:bg-white/10 transition ml-1"
                  title="Cerrar ventana del copiloto"
                  @click="closeNarrator"
                >
                  <X class="h-4 w-4" />
                </button>
              </div>
            </div>

            <!-- CUERPO PANORÁMICO: 3 COLUMNAS SIN SCROLL (GRID 300px 1fr 390px) -->
            <div class="flex-1 p-4 sm:p-5 grid grid-cols-1 xl:grid-cols-[300px_1fr_390px] xl:grid-rows-[minmax(0,1fr)] gap-5 items-stretch min-h-0 overflow-hidden">
              <!-- ============================================================== -->
              <!-- COLUMNA 1 (IZQUIERDA, 300px): MASCOTA LIMPIA + ECUALIZADOR     -->
              <!-- ============================================================== -->
              <div
                class="flex flex-col items-center justify-start h-full px-0 pt-1 pb-2 gap-3 shrink-0 overflow-visible"
                style="background: transparent !important; border: none !important; box-shadow: none !important;"
              >
                <!-- Videos nativos ocultos para decodificación fluida en HD -->
                <video
                  ref="idleVideoRef"
                  src="/idle.mp4"
                  autoplay
                  loop
                  muted
                  :muted="true"
                  playsinline
                  preload="auto"
                  class="hidden pointer-events-none select-none"
                  @loadedmetadata="handleVideoLoadedMetadata"
                />
                <video
                  ref="talkingVideoRef"
                  src="/talking.mp4"
                  autoplay
                  loop
                  muted
                  :muted="true"
                  playsinline
                  preload="auto"
                  class="hidden pointer-events-none select-none"
                  @loadedmetadata="handleVideoLoadedMetadata"
                />

                <!-- 1. LA MASCOTA ARRIBA (Cabeza completa reconstruida en HD, cero fondo y cero recortes) -->
                <div
                  class="relative w-full max-w-[290px] aspect-[960/624] flex items-center justify-center shrink-0"
                  style="background: transparent !important; border: none !important; box-shadow: none !important;"
                >
                  <canvas
                    ref="mascotCanvasRef"
                    width="960"
                    height="624"
                    class="w-full h-full object-contain pointer-events-none select-none"
                    style="
                      background: transparent !important;
                      border: none !important;
                      box-shadow: none !important;
                      mix-blend-mode: lighten;
                      filter: brightness(0.85) contrast(1.15);
                    "
                  />
                </div>

                <!-- 2. EL ECUALIZADOR SIMÉTRICO EN LOS PIES -->
                <div
                  class="w-full max-w-[255px] flex flex-col items-center gap-1.5 shrink-0"
                  style="background: transparent !important; border: none !important; box-shadow: none !important;"
                >
                  <div
                    class="relative w-full h-[72px] flex items-center justify-center overflow-visible"
                    style="background: transparent !important; border: none !important;"
                  >
                    <!-- Onda neón (diseño Stitch ANIMATION_15) en lima y cian, sincronizada con la voz -->
                    <svg
                      class="absolute inset-0 w-full h-full pointer-events-none select-none overflow-visible"
                      viewBox="60 70 880 260"
                      preserveAspectRatio="xMidYMid meet"
                      xmlns="http://www.w3.org/2000/svg"
                    >
                      <defs>
                        <filter id="epicWaveNeonGlow" filterUnits="userSpaceOnUse" x="0" y="0" width="1000" height="400">
                          <feGaussianBlur result="blur1" stdDeviation="6" />
                          <feGaussianBlur result="blur2" stdDeviation="14" />
                          <feMerge>
                            <feMergeNode in="blur2" />
                            <feMergeNode in="blur1" />
                            <feMergeNode in="SourceGraphic" />
                          </feMerge>
                        </filter>
                        <linearGradient id="epicWaveGradA" gradientUnits="userSpaceOnUse" x1="80" y1="0" x2="920" y2="0">
                          <stop offset="0%" stop-color="#00f5ff">
                            <animate attributeName="stop-color" dur="8s" repeatCount="indefinite" values="#00f5ff;#a3e635;#00f5ff" />
                          </stop>
                          <stop offset="50%" stop-color="#22e58b">
                            <animate attributeName="stop-color" dur="8s" repeatCount="indefinite" values="#22e58b;#00f5ff;#22e58b" />
                          </stop>
                          <stop offset="100%" stop-color="#a3e635">
                            <animate attributeName="stop-color" dur="8s" repeatCount="indefinite" values="#a3e635;#22d3ee;#a3e635" />
                          </stop>
                        </linearGradient>
                        <linearGradient id="epicWaveGradB" gradientUnits="userSpaceOnUse" x1="80" y1="0" x2="920" y2="0">
                          <stop offset="0%" stop-color="#a3e635" />
                          <stop offset="60%" stop-color="#00f5ff" />
                          <stop offset="100%" stop-color="#10b981" />
                        </linearGradient>
                        <radialGradient id="epicWaveAura" cx="50%" cy="50%" r="50%">
                          <stop offset="0%" stop-color="#00f5ff" stop-opacity="0.18" />
                          <stop offset="50%" stop-color="#a3e635" stop-opacity="0.08" />
                          <stop offset="100%" stop-color="#030911" stop-opacity="0" />
                        </radialGradient>
                      </defs>

                      <!-- Luz ambiental central -->
                      <ellipse ref="waveAuraRef" cx="500" cy="200" rx="360" ry="120" fill="url(#epicWaveAura)" />

                      <!-- Cinta 1 -->
                      <path
                        ref="waveR1Ref"
                        d="M 80,200 C 200,200 320,200 450,200 C 580,200 700,200 920,200"
                        fill="none"
                        filter="url(#epicWaveNeonGlow)"
                        stroke-linejoin="round"
                        stroke="url(#epicWaveGradA)"
                        stroke-linecap="round"
                        stroke-width="4.5"
                      />
                      <!-- Cinta 2 -->
                      <path
                        ref="waveR2Ref"
                        d="M 80,200 C 220,200 350,200 490,200 C 620,200 740,200 920,200"
                        fill="none"
                        filter="url(#epicWaveNeonGlow)"
                        opacity="0.85"
                        stroke-linejoin="round"
                        stroke="url(#epicWaveGradB)"
                        stroke-linecap="round"
                        stroke-width="3.5"
                      />
                      <!-- Armónico técnico punteado -->
                      <path
                        ref="waveR3Ref"
                        d="M 80,200 C 240,200 340,200 500,200 C 660,200 760,200 920,200"
                        fill="none"
                        filter="url(#epicWaveNeonGlow)"
                        opacity="0.75"
                        stroke-linejoin="round"
                        stroke="#22d3ee"
                        stroke-dasharray="6 8"
                        stroke-width="2"
                      />

                      <!-- Nodos de amplitud luminosos -->
                      <circle ref="waveNode1Ref" cx="450" cy="200" r="6" fill="#ffffff" filter="url(#epicWaveNeonGlow)" />
                      <circle ref="waveNode2Ref" cx="620" cy="200" r="5.5" fill="#a3e635" filter="url(#epicWaveNeonGlow)" />
                      <circle ref="waveNode3Ref" cx="280" cy="200" r="5" fill="#00f5ff" filter="url(#epicWaveNeonGlow)" />
                    </svg>
                  </div>

                  <!-- Indicador de Estado con Punto Luminoso -->
                  <div class="text-[11.5px] font-mono font-bold tracking-wider uppercase text-center py-0.5">
                    <span
                      v-if="isSpeaking && !isPaused"
                      class="inline-flex items-center justify-center gap-1.5 text-[#A3E635] drop-shadow-[0_0_10px_rgba(163,230,53,0.9)]"
                    >
                      <span class="h-2 w-2 rounded-full bg-[#A3E635] animate-ping" />
                      🟢 HABLANDO EN VIVO
                    </span>
                    <span
                      v-else-if="isPaused"
                      class="inline-flex items-center justify-center gap-1.5 text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.6)]"
                    >
                      <span class="h-2 w-2 rounded-full bg-amber-400" />
                      ⏸ EN PAUSA
                    </span>
                    <span v-else class="text-slate-400 inline-flex items-center gap-1.5">
                      <span class="h-1.5 w-1.5 rounded-full bg-slate-500" />
                      ⚪ EN ESPERA
                    </span>
                  </div>
                </div>

                <!-- 3. CAJITA DE DATOS: ALCANCE DEL DIAGNÓSTICO -->
                <div class="w-full rounded-xl border border-white/10 bg-[#070A0F]/70 p-3.5 space-y-2.5 text-xs shadow-lg mt-3 shrink-0">
                  <div class="flex items-center justify-between border-b border-white/10 pb-1.5">
                    <span class="text-[10.5px] font-mono font-bold uppercase tracking-wider text-[#00D4FF] flex items-center gap-1.5">
                      <Activity class="h-3.5 w-3.5" />
                      Alcance del Diagnóstico
                    </span>
                    <span class="text-[10px] font-mono text-[#BEF264] font-bold">
                      {{ sprintsCount }} Sprints
                    </span>
                  </div>

                  <div class="space-y-1.5 text-[11px]">
                    <div class="flex items-center justify-between text-slate-300">
                      <span class="text-slate-400">Portafolio:</span>
                      <span class="font-semibold text-white truncate max-w-[155px]">{{ portfolioName }}</span>
                    </div>
                    <div class="flex items-center justify-between text-slate-300">
                      <span class="text-slate-400">Entregables:</span>
                      <span class="font-mono font-bold text-[#BEF264]">{{ totalDeliverables }} tareas</span>
                    </div>
                    <div class="flex items-center justify-between text-slate-300">
                      <span class="text-slate-400">Puntos Clave:</span>
                      <span class="font-mono text-cyan-300 font-semibold">3 Ejes Ejecutivos</span>
                    </div>
                  </div>
                </div>
              </div>

              <!-- ============================================================== -->
              <!-- COLUMNA 2 (CENTRAL, 1fr): SALUDO + 3 TARJETAS CON ESCRITURA EN VIVO -->
              <!-- ============================================================== -->
              <div class="flex flex-col h-full min-h-0 overflow-hidden gap-3 min-w-0">
                <!-- Barra del Saludo Inicial de E-Asistente -->
                <div class="rounded-xl border border-[#00D4FF]/30 bg-[#070A0F]/80 p-3 flex items-start gap-2.5 shrink-0 shadow-[0_0_20px_rgba(0,212,255,0.06)]">
                  <span class="flex h-7 w-7 items-center justify-center rounded-lg bg-[#00D4FF]/15 text-[#00D4FF] border border-[#00D4FF]/30 shrink-0 mt-0.5">
                    <Sparkles class="h-4 w-4" />
                  </span>
                  <div class="flex-1 min-w-0">
                    <div class="flex items-center justify-between gap-2 mb-1">
                      <span class="text-[11px] font-mono font-bold text-[#00D4FF] uppercase tracking-wider">
                        Presentación de E-Asistente
                      </span>
                      <span v-if="activePointIndex === 0 && (isSpeaking || isPaused)" class="text-[10px] font-mono text-[#A3E635] flex items-center gap-1">
                        <span class="h-1.5 w-1.5 rounded-full bg-[#A3E635] animate-ping" />
                        VOZ ACTIVA
                      </span>
                    </div>
                    <p class="text-xs text-slate-200 leading-relaxed font-medium whitespace-pre-wrap">
                      {{ typedGreeting }}
                      <span
                        v-if="activeAudioSource === 'narration' && activePointIndex === 0 && isTypingActive && (isSpeaking || isPaused)"
                        class="inline-block text-[#00D4FF] font-bold animate-pulse ml-0.5"
                      >
                        ▋
                      </span>
                    </p>
                  </div>
                </div>

                <!-- Tarjetas de los 3 Puntos: se reparten la altura disponible (sin scroll de columna) -->
                <div class="flex flex-col gap-2.5 flex-1 min-h-0">
                  <div
                    v-for="point in NARRATION_POINTS"
                    :key="point.id"
                    role="button"
                    tabindex="0"
                    class="rounded-xl border p-3 text-left transition-all duration-500 ease-out cursor-pointer select-none flex flex-col min-h-0"
                    :class="[
                      collapsedNarratives[point.id] ? 'flex-none' : 'flex-[0_1_auto]',
                      activePointIndex === point.id
                        ? `${point.accentBorder} ${point.accentBg} ${point.glowClass} ring-1 ring-white/20`
                        : activePointIndex > point.id
                          ? 'border-white/10 bg-[#0e1626]/50 opacity-85'
                          : 'border-white/[0.07] bg-[#0e1626]/30 opacity-60 hover:opacity-90'
                    ]"
                    @click="narrateSinglePoint(point.id)"
                  >
                    <!-- Cabecera del Punto -->
                    <div class="flex items-center justify-between gap-2 flex-wrap mb-1 shrink-0">
                      <div class="flex items-center gap-2">
                        <span
                          class="rounded-md px-2 py-0.5 text-[10.5px] font-mono font-extrabold uppercase"
                          :class="activePointIndex === point.id ? 'bg-white text-[#0B0F19]' : 'bg-white/10 text-slate-300'"
                        >
                          {{ point.numberLabel }}
                        </span>
                        <h4 class="text-xs font-bold text-white">
                          {{ point.title }}
                        </h4>
                      </div>
                      <span
                        class="text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-white/10"
                        :class="point.accentText"
                      >
                        {{ point.badge }}
                      </span>
                    </div>

                    <!-- Métricas compactas del punto -->
                    <div class="grid grid-cols-3 gap-2 my-1.5 pt-1 border-t border-white/[0.06] shrink-0">
                      <div
                        v-for="(kpi, kIdx) in point.kpis"
                        :key="kIdx"
                        class="rounded-lg bg-[#070A0F]/70 px-2 py-1 text-center"
                      >
                        <div class="text-[9.5px] text-slate-400 font-medium truncate">{{ kpi.label }}</div>
                        <div
                          class="font-mono text-xs font-extrabold"
                          :class="
                            kpi.tone === 'lime'
                              ? 'text-[#A3E635]'
                              : kpi.tone === 'amber'
                                ? 'text-amber-300'
                                : kpi.tone === 'rose'
                                  ? 'text-rose-400'
                                  : 'text-[#00D4FF]'
                          "
                        >
                          {{ kpi.value }}
                        </div>
                      </div>
                    </div>

                    <!-- Dropdown de narrativa SIEMPRE visible: el usuario elige mostrar u ocultar -->
                    <div class="mt-2 pt-2 border-t border-white/[0.08] flex flex-col min-h-0">
                      <button
                        type="button"
                        class="cursor-pointer self-start inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-400 hover:text-[#00D4FF] transition shrink-0"
                        :aria-expanded="!collapsedNarratives[point.id]"
                        @click.stop="toggleNarrative(point.id)"
                      >
                        <ChevronDown
                          class="h-3.5 w-3.5 transition-transform duration-200"
                          :class="collapsedNarratives[point.id] ? '-rotate-90' : 'rotate-0'"
                        />
                        <span>{{ collapsedNarratives[point.id] ? 'Ver narrativa' : 'Ocultar narrativa' }}</span>
                      </button>

                      <div
                        v-show="!collapsedNarratives[point.id]"
                        :ref="(el) => setNarrativeEl(point.id, el)"
                        class="mt-1.5 min-h-[2.75rem] overflow-y-auto custom-copilot-scroll text-[11.5px] text-slate-200 leading-relaxed bg-[#070A0F]/50 rounded-lg p-2.5"
                        @click.stop
                      >
                        <span
                          v-if="!getNarrativeText(point) && activePointIndex < point.id"
                          class="italic text-slate-500"
                        >
                          En espera de narración…
                        </span>
                        <span v-else class="whitespace-pre-wrap">{{ getNarrativeText(point) }}</span>
                        <!-- Cursor neón parpadeante: se detiene exactamente al terminar el punto -->
                        <span
                          v-if="activeAudioSource === 'narration' && activePointIndex === point.id && isTypingActive && (isSpeaking || isPaused)"
                          class="inline-block text-[#00D4FF] font-bold animate-pulse ml-0.5"
                        >
                          ▋
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- ============================================================== -->
              <!-- COLUMNA 3 (DERECHA, 390px): CHAT EJECUTIVO CON SCROLL ESTRICTO -->
              <!-- ============================================================== -->
              <div class="flex flex-col h-full min-h-0 max-h-full bg-[#070A0F] rounded-2xl border border-[#00D4FF]/30 overflow-hidden shadow-[0_0_20px_rgba(0,212,255,0.08)] shrink-0 min-w-0">
                <!-- Cabecera de Chat + Botón Limpiar conversación -->
                <div class="flex items-center justify-between px-3.5 py-2.5 bg-[#0e1626]/90 border-b border-white/10 shrink-0">
                  <div class="flex items-center gap-2">
                    <MessageSquare class="h-3.5 w-3.5 text-[#00D4FF]" />
                    <span class="text-xs font-bold text-white tracking-wide">
                      💬 Chat Ejecutivo E-Asistente
                    </span>
                  </div>

                  <!-- Botón Limpiar conversación (Solo limpia chat, NUNCA detiene la narración activa) -->
                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1 text-[10.5px] font-semibold text-slate-400 hover:text-rose-400 px-2 py-0.5 rounded border border-white/10 hover:border-rose-500/40 bg-white/[0.04] transition"
                    title="Vaciar historial de mensajes del chat"
                    @click="handleClearChat"
                  >
                    <Trash2 class="h-3 w-3" />
                    <span>Limpiar conversación</span>
                  </button>
                </div>

                <!-- Chips de Consulta Rápida en 1 Clic (Fijos arriba) -->
                <div class="p-2 bg-[#0B0F19]/80 border-b border-white/[0.06] flex items-center gap-1.5 flex-wrap shrink-0">
                  <button
                    v-for="(chip, cIdx) in QUICK_CHIPS"
                    :key="`chip-${cIdx}`"
                    type="button"
                    class="cursor-pointer text-[10.5px] px-2 py-0.5 rounded-lg border border-white/10 bg-white/[0.04] text-slate-300 hover:text-white hover:border-[#00D4FF]/50 hover:bg-[#00D4FF]/10 transition active:scale-95"
                    @click="handleSendChatQuestion(chip.query)"
                  >
                    {{ chip.label }}
                  </button>
                </div>

                <!-- Historial de Mensajes con Scroll Independiente Estricto -->
                <div
                  ref="chatScrollContainer"
                  class="flex-1 min-h-0 p-3 overflow-y-auto overscroll-contain space-y-2.5 text-xs custom-copilot-scroll"
                  style="overflow-y: auto; flex: 1 1 0%; min-height: 0;"
                >
                  <div
                    v-for="msg in chatMessages"
                    :key="msg.id"
                    class="flex gap-2 items-start"
                    :class="msg.sender === 'user' ? 'justify-end' : 'justify-start'"
                  >
                    <!-- Avatar Copiloto -->
                    <div
                      v-if="msg.sender === 'copilot'"
                      class="w-6 h-6 rounded-md bg-[#00D4FF]/15 border border-[#00D4FF]/40 flex items-center justify-center shrink-0 mt-0.5"
                    >
                      <Bot class="h-3.5 w-3.5 text-[#00D4FF]" />
                    </div>

                    <!-- Burbuja de Mensaje -->
                    <div
                      class="max-w-[85%] rounded-xl px-3 py-2 leading-relaxed"
                      :class="
                        msg.sender === 'user'
                          ? 'bg-[#00D4FF]/20 text-white border border-[#00D4FF]/40 rounded-tr-none'
                          : 'bg-[#0e1626] text-slate-200 border border-white/10 rounded-tl-none'
                      "
                    >
                      <p class="text-[12px] whitespace-pre-wrap">
                        {{ msg.text }}
                        <span
                          v-if="msg.sender === 'copilot' && activeChatTypingId === msg.id && isTypingActive && (isSpeaking || isPaused)"
                          class="inline-block text-[#00D4FF] font-bold animate-pulse ml-0.5"
                        >
                          ▋
                        </span>
                      </p>
                      <div class="text-[9px] font-mono text-slate-400 mt-1 text-right">
                        {{ msg.time }}
                      </div>
                    </div>

                    <!-- Avatar Usuario -->
                    <div
                      v-if="msg.sender === 'user'"
                      class="w-6 h-6 rounded-md bg-white/10 border border-white/20 flex items-center justify-center shrink-0 mt-0.5"
                    >
                      <User class="h-3.5 w-3.5 text-slate-300" />
                    </div>
                  </div>
                </div>

                <!-- Barra Inferior de Entrada de Preguntas (Fija abajo) -->
                <div class="p-2 border-t border-white/10 bg-[#0B0F19] flex items-center gap-2 shrink-0">
                  <input
                    v-model="userQuestionInput"
                    type="text"
                    placeholder="Escribe una pregunta sobre los Sprints comparados..."
                    class="flex-1 bg-[#070A0F] border border-white/15 rounded-lg px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#00D4FF] transition"
                    @keyup.enter="handleSendChatQuestion()"
                  />
                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00D4FF] text-[#0B0F19] font-bold text-xs hover:bg-[#A3E635] transition shadow-[0_0_12px_rgba(0,212,255,0.4)] active:scale-95 disabled:opacity-50"
                    :disabled="!userQuestionInput.trim()"
                    @click="handleSendChatQuestion()"
                  >
                    <Send class="h-3 w-3 stroke-[2.5]" />
                    <span>Preguntar</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
/* Levitación continua suave para el robot en la cabecera */
@keyframes floatRobot {
  0%, 100% {
    transform: translateY(0px);
  }
  50% {
    transform: translateY(-6px);
  }
}

.robot-floating-silhouette {
  animation: floatRobot 3s ease-in-out infinite;
}

/* Filtro idéntico a la mascota en la sección de KPIs (SprintBentoKpiDashboard.vue) */
.epic-mascot-fab-filter {
  filter:
    drop-shadow(0 0 5px rgba(163, 230, 53, 0.85))
    drop-shadow(0 0 14px rgba(0, 212, 255, 0.45))
    drop-shadow(0 6px 12px rgba(0, 0, 0, 0.65));
  transition: filter 0.2s ease;
}

.group:hover .epic-mascot-fab-filter,
.epic-mascot-fab-filter:hover {
  filter:
    drop-shadow(0 0 8px rgba(163, 230, 53, 1))
    drop-shadow(0 0 20px rgba(0, 212, 255, 0.65))
    drop-shadow(0 6px 14px rgba(0, 0, 0, 0.75));
}

/* Animación simétrica de espectro tipo Siri para las 32 cápsulas */
@keyframes eq-siri {
  0%, 100% {
    height: 4px;
    transform: scaleY(1);
  }
  50% {
    height: 42px;
    transform: scaleY(1);
  }
}

.eq-bar-siri {
  animation-name: eq-siri;
  animation-iteration-count: infinite;
  animation-timing-function: ease-in-out;
}

/* Animación continua de la onda senoidal */
@keyframes waveFlow {
  0% {
    transform: translateX(0);
  }
  100% {
    transform: translateX(-20px);
  }
}

.wave-path-anim {
  animation: waveFlow 4s linear infinite alternate;
}

/* Animación de levitación suave para la mascota sin fondo */
@keyframes mascotFloatAnim {
  0%, 100% {
    transform: translateY(0px) scale(1);
  }
  50% {
    transform: translateY(-7px) scale(1.02);
  }
}

.animate-mascot-float {
  animation: mascotFloatAnim 3.2s ease-in-out infinite;
}

/* Animación reactiva cuando habla el copiloto */
@keyframes mascotSpeakingAnim {
  0%, 100% {
    transform: translateY(-2px) scale(1.02);
  }
  50% {
    transform: translateY(-9px) scale(1.05);
  }
}

.animate-mascot-speaking {
  animation: mascotSpeakingAnim 0.75s ease-in-out infinite;
}

.custom-copilot-scroll::-webkit-scrollbar {
  width: 5px;
}

.custom-copilot-scroll::-webkit-scrollbar-track {
  background: rgba(11, 15, 25, 0.45);
  border-radius: 9999px;
}

.custom-copilot-scroll::-webkit-scrollbar-thumb {
  background: rgba(0, 212, 255, 0.25);
  border-radius: 9999px;
}

.custom-copilot-scroll::-webkit-scrollbar-thumb:hover {
  background: rgba(0, 212, 255, 0.55);
}
</style>
