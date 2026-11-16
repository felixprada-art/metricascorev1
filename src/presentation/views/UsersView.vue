<script setup>
/**
 * ============================================================================
 * Vista: UsersView.vue (Módulo de Gestión de Personal y Asignación de Roles)
 * Capa: Presentation / Views
 * Descripción:
 *   Panel integral para la creación, administración y asignación técnica de usuarios
 *   a las células operativas EPIC.
 *   - Estilo visual Glow Neón Azul (#22D3EE) corporativo estricto.
 *   - Drag & Drop intra-área blindado (bloqueo entre áreas distintas).
 *   - Avatares dinámicos DiceBear con fallback CSS robusto a iniciales.
 *   - Selector dual de Rol / Especialidad con soporte para alta rápida manual.
 *   - Área fija en tarjeta individual (solo lectura).
 *   - Sincronización en tiempo real bidireccional con Cloud Firestore.
 * ============================================================================
 */

import { ref, computed, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { storeToRefs } from 'pinia'
import {
  Users,
  UserPlus,
  ShieldCheck,
  Star,
  Mail,
  Layers,
  Code,
  Search,
  Pencil,
  Trash2,
  GripVertical,
  Plus,
  X,
  Check,
  AlertCircle,
  Shapes,
  Menu,
  ChevronDown,
  Upload,
  Sparkles,
  UserX
} from 'lucide-vue-next'
import MainLayout from '../layouts/MainLayout.vue'
import AreaAlertModal from '../components/AreaAlertModal.vue'
import AppBreadcrumbBar from '../components/AppBreadcrumbBar.vue'
import epicLogo from '@/assets/epic-logo.png'
import { useAreasStore } from '../stores/areasStore.js'
import { useUsersStore } from '../stores/usersStore.js'
import { useSprintsStore } from '../stores/sprintsStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { ICON_MAP, ACCENT_PALETTE } from '../../constants/accentConstants.js'
import {
  computeUserInitials,
  AVATAR_PRESETS,
  normalizeSprintKey
} from '../../domain/entities/User.js'

// ============================================================================
// STORES REACTIVOS
// ============================================================================
const areasStore = useAreasStore()
const usersStore = useUsersStore()
const sprintsStore = useSprintsStore()
const schemaStore = useSchemaCatalogStore()

const { areas } = storeToRefs(areasStore)
const {
  users,
  roles,
  loading,
  error,
  selectedAreaFilter,
  searchQuery,
  totalUsersCount,
  approversCount,
  qaCertifiersCount,
  activeAreasCount,
  groupedUsersByArea,
  availableAreas
} = storeToRefs(usersStore)

// Estado del menú móvil
const isMobileMenuOpen = ref(false)

// ============================================================================
// GESTIÓN DE SPRINTS REALES PARA USUARIOS (100% DINÁMICO, CERO SPRINTS FANTASMA)
// ============================================================================
const availableSprintOptions = computed(() => {
  const storeSprints = sprintsStore?.sprints || []
  const list = []

  if (Array.isArray(storeSprints)) {
    for (const s of storeSprints) {
      if (!s || (!s.name && !s.id) || s.isDefaultDemo) continue
      const sName = String(s.name || s.detectedSprintName || s.id).trim()

      let squadLabel = ''
      if (typeof usersStore?.resolvePortfolioAreaTarget === 'function' && s.productId) {
        const resolved = usersStore.resolvePortfolioAreaTarget(s.productId)
        if (resolved?.areaId && resolved.areaId !== 'area-general') {
          squadLabel = resolved.areaName || ''
        }
      }
      if (!squadLabel && s.productId) {
        const p = String(s.productId).toLowerCase()
        if (p.includes('backend')) squadLabel = 'Backend Core'
        else if (p.includes('blockchain')) squadLabel = 'Blockchain'
        else if (p.includes('web')) squadLabel = 'Web App'
        else if (p.includes('mobile')) squadLabel = 'Mobile App'
        else if (p.includes('sae')) squadLabel = 'SAE'
        else if (p.includes('qa')) squadLabel = 'QA'
      }
      list.push({
        id: s.id,
        productId: s.productId || '',
        name: sName,
        squadLabel,
        displayName: squadLabel ? `${sName} · [${squadLabel}]` : sName
      })
    }
  }

  const seenKey = new Set()
  return list.filter((item) => {
    const key = `${item.productId}::${item.name.toLowerCase()}`
    if (seenKey.has(key)) return false
    seenKey.add(key)
    return true
  })
})

function getAreaTabCount(area) {
  if (!area?.id) return 0
  const allUsers = Array.isArray(users.value) ? users.value : []
  const activeAreas = Array.isArray(areas.value) ? areas.value.filter((a) => a?.active) : []
  if (area.id === 'area-general') {
    return allUsers.filter((u) => {
      if (!u) return false
      if (!u.areaId || u.areaId === 'area-general') return true
      if (typeof usersStore?.doesUserBelongToArea === 'function') {
        return !activeAreas.some((a) => usersStore.doesUserBelongToArea(u, a))
      }
      return false
    }).length
  }
  return allUsers.filter((u) =>
    typeof usersStore?.doesUserBelongToArea === 'function'
      ? usersStore.doesUserBelongToArea(u, area)
      : u?.areaId === area.id
  ).length
}

const newUserSprints = ref([])

function onSelectNewUserSprint(event) {
  const selected = event.target.value
  if (selected && !newUserSprints.value.includes(selected)) {
    newUserSprints.value.push(selected)
  }
  event.target.value = ''
}

function removeNewUserSprint(sp) {
  newUserSprints.value = newUserSprints.value.filter((s) => s !== sp)
}

// ============================================================================
// FORMULARIO DE CREACIÓN DE USUARIOS (CERO AVATARES AUTOMÁTICOS POR DEFECTO)
// ============================================================================
const newUserName = ref('')
const newUserEmail = ref('')
const newUserAreaId = ref('')
const newUserRole = ref('')
const newUserIsApprover = ref(false)
const newUserIsQaCertifier = ref(false)
const newUserAvatarUrl = ref('') // Default estricto vacío: solo iniciales hasta edición manual
const isAvatarSectionOpen = ref(false)
const isCreatingUser = ref(false)
const newAvatarFileInputRef = ref(null)
const editAvatarFileInputRef = ref(null)

/**
 * Convierte una imagen cargada manualmente a un Data URL compacto (128x128) apto para persistencia.
 */
function readImageFileAsCompactDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file || !String(file.type || '').startsWith('image/')) {
      reject(new Error('Selecciona un archivo de imagen válido (PNG, JPG, WEBP o SVG).'))
      return
    }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'))
    reader.onload = () => {
      const dataUrl = String(reader.result || '')
      if (file.type === 'image/svg+xml' || dataUrl.length <= 45000) {
        resolve(dataUrl)
        return
      }
      const img = new Image()
      img.onerror = () => resolve(dataUrl)
      img.onload = () => {
        try {
          const maxDim = 128
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1))
          const w = Math.max(1, Math.round((img.width || maxDim) * scale))
          const h = Math.max(1, Math.round((img.height || maxDim) * scale))
          const canvas = document.createElement('canvas')
          canvas.width = w
          canvas.height = h
          const ctx = canvas.getContext('2d')
          if (!ctx) {
            resolve(dataUrl)
            return
          }
          ctx.drawImage(img, 0, 0, w, h)
          resolve(canvas.toDataURL('image/webp', 0.86))
        } catch {
          resolve(dataUrl)
        }
      }
      img.src = dataUrl
    }
    reader.readAsDataURL(file)
  })
}

async function onUploadNewAvatarFile(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  if (!file) return
  try {
    newUserAvatarUrl.value = await readImageFileAsCompactDataUrl(file)
  } catch (err) {
    triggerAlert('Imagen no válida', err?.message || 'Error al procesar la imagen.', 'warning')
  }
}

function setNoAvatarForNewUser() {
  newUserAvatarUrl.value = ''
}

// ============================================================================
// MODAL DE ALERTAS Y FEEDBACK DEL SISTEMA (AreaAlertModal)
// ============================================================================
const alertModalState = ref({
  open: false,
  title: 'Aviso del Sistema',
  message: '',
  type: 'warning'
})

function triggerAlert(title, message, type = 'warning') {
  alertModalState.value = {
    open: true,
    title,
    message,
    type
  }
}

// Inicializar el selector de área con la primera área activa y suscripción de sprints reales
onMounted(() => {
  isMobileMenuOpen.value = false
  if (sprintsStore && typeof sprintsStore.initRealtimeSubscription === 'function') {
    sprintsStore.initRealtimeSubscription()
  }
  if (usersStore && typeof usersStore.syncAllSprintsWithDatasets === 'function') {
    usersStore.syncAllSprintsWithDatasets()
  }
  if (areas.value && areas.value.length > 0 && !newUserAreaId.value) {
    const firstActive = areas.value.find((a) => a.active) || areas.value[0]
    newUserAreaId.value = firstActive.id
  }
  window.addEventListener('dragover', handleWindowDragOver)
})

watch(
  () => sprintsStore.sprints,
  (newList) => {
    if (
      Array.isArray(newList) &&
      newList.length > 0 &&
      usersStore &&
      typeof usersStore.syncAllSprintsWithDatasets === 'function'
    ) {
      usersStore.syncAllSprintsWithDatasets()
    }
  },
  { deep: true }
)

onUnmounted(() => {
  window.removeEventListener('dragover', handleWindowDragOver)
  stopAutoScroll()
})

async function handleCreateUser() {
  const name = newUserName.value.trim()
  const areaId = newUserAreaId.value
  const role = newUserRole.value.trim()

  if (!name) {
    triggerAlert(
      'Nombre Obligatorio',
      'Debes ingresar el nombre y apellido del usuario antes de registrarlo.',
      'warning'
    )
    return
  }

  if (!areaId) {
    triggerAlert(
      'Área Obligatoria',
      'Debes seleccionar una célula o área técnica asignada para el usuario.',
      'warning'
    )
    return
  }

  if (!role) {
    triggerAlert(
      'Rol Obligatorio',
      'Debes ingresar el rol o especialidad técnica antes de registrar al usuario.',
      'warning'
    )
    return
  }

  isCreatingUser.value = true

  try {
    const manualAvatar = String(newUserAvatarUrl.value || '').trim()
    await usersStore.createUser({
      name,
      areaId,
      role,
      isApprover: newUserIsApprover.value,
      isQaCertifier: newUserIsQaCertifier.value,
      avatar: manualAvatar,
      avatarUrl: manualAvatar,
      assignedSprints: [...newUserSprints.value]
    })

    // Resetear formulario
    newUserName.value = ''
    newUserRole.value = ''
    newUserIsApprover.value = false
    newUserIsQaCertifier.value = false
    newUserAvatarUrl.value = ''
    newUserSprints.value = []

    triggerAlert(
      'Usuario Creado Con Éxito',
      `El usuario «${name}» fue registrado y asignado correctamente a su célula.`,
      'success'
    )
  } catch (err) {
    triggerAlert(
      'Error de Creación',
      err.message || 'Error al crear el usuario en el sistema.',
      'error'
    )
  } finally {
    isCreatingUser.value = false
  }
}

// ============================================================================
// GENERACIÓN Y PURGA DE USUARIOS DEMO (CONTROL MANUAL BAJO DEMANDA)
// ============================================================================
const isGeneratingDemo = ref(false)
const isFlushingDemo = ref(false)

async function handleGenerateDemoUsers() {
  isGeneratingDemo.value = true
  try {
    const list = await usersStore.generateDemoUsersForAreas(5)
    triggerAlert(
      'Usuarios Demo Creados',
      `Se generaron ${list.length} usuarios de prueba (5 por cada célula activa) para validación técnica.`,
      'success'
    )
  } catch (err) {
    triggerAlert('Error', err?.message || 'Error al generar usuarios demo.', 'error')
  } finally {
    isGeneratingDemo.value = false
  }
}

async function handleFlushDemoUsers() {
  if (!confirm('¿Estás seguro de que deseas vaciar y limpiar todos los usuarios de la base de datos a cero?')) {
    return
  }

  isFlushingDemo.value = true
  try {
    const count = await usersStore.flushDemoUsers()
    triggerAlert(
      'Base de Datos Limpia (Flush)',
      `Se eliminaron ${count} usuarios correctamente. La base de datos y el almacenamiento local quedaron limpios a cero.`,
      'success'
    )
  } catch (err) {
    triggerAlert('Error', err?.message || 'Error al limpiar la base de datos.', 'error')
  } finally {
    isFlushingDemo.value = false
  }
}

// ============================================================================
// MODAL DE EDICIÓN DE USUARIO
// ============================================================================
const isEditUserModalOpen = ref(false)
const editingUser = ref(null)
const editUserName = ref('')
const editUserEmail = ref('')
const editUserAreaId = ref('')
const editUserRole = ref('')
const editUserAvatarUrl = ref('')
const editUserIsApprover = ref(false)
const editUserIsQaCertifier = ref(false)
const editUserSprints = ref([])
const isSavingUserEdit = ref(false)

function onSelectEditUserSprint(event) {
  const selected = event.target.value
  if (selected && !editUserSprints.value.includes(selected)) {
    editUserSprints.value.push(selected)
  }
  event.target.value = ''
}

function removeEditUserSprint(sp) {
  editUserSprints.value = editUserSprints.value.filter((s) => s !== sp)
}

async function onUploadEditAvatarFile(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  if (!file) return
  try {
    editUserAvatarUrl.value = await readImageFileAsCompactDataUrl(file)
  } catch (err) {
    triggerAlert('Imagen no válida', err?.message || 'Error al procesar la imagen.', 'warning')
  }
}

function removeEditUserAvatar() {
  editUserAvatarUrl.value = ''
}

function getActiveAssignedSprints(user) {
  if (!user || !Array.isArray(user?.assignedSprints) || user.assignedSprints.length === 0) return []
  const opts = Array.isArray(availableSprintOptions.value) ? availableSprintOptions.value : []
  if (opts.length === 0) return []
  const validKeys = new Set()
  for (const sp of opts) {
    const keys = typeof usersStore?.getAllKeysForSprint === 'function'
      ? usersStore.getAllKeysForSprint(sp?.name, sp?.id)
      : [sp?.name, sp?.id].filter(Boolean)
    for (const k of keys) validKeys.add(k)
  }
  return (user.assignedSprints || []).filter((s) => {
    const userKeys = typeof usersStore?.getAllKeysForSprint === 'function'
      ? usersStore.getAllKeysForSprint(s)
      : [s].filter(Boolean)
    return userKeys.some((uk) => validKeys.has(uk))
  })
}

function openEditUserModal(user) {
  if (!user) return
  editingUser.value = user
  editUserName.value = user?.name || ''
  editUserEmail.value = user?.email || ''
  editUserAreaId.value = user?.areaId || 'area-general'
  editUserRole.value = user?.role || ''
  editUserAvatarUrl.value = String(user?.avatar || user?.avatarUrl || '').trim()
  editUserIsApprover.value = Boolean(user?.isApprover)
  editUserIsQaCertifier.value = Boolean(user?.isQaCertifier)

  const activeSprints = getActiveAssignedSprints(user) || []
  const opts = Array.isArray(availableSprintOptions.value) ? availableSprintOptions.value : []
  const canonicalSprints = activeSprints.map((sp) => {
    const spLower = String(sp || '').trim().toLowerCase()
    const exactOpt = opts.find((o) => String(o?.name || '').trim().toLowerCase() === spLower)
    if (exactOpt) return exactOpt.name
    const spNorm = normalizeSprintKey(sp)
    const normOpt = opts.find((o) => normalizeSprintKey(o?.name) === spNorm)
    return normOpt ? normOpt.name : sp
  })
  editUserSprints.value = Array.from(new Set(canonicalSprints))

  isEditUserModalOpen.value = true
}

function closeEditUserModal() {
  isEditUserModalOpen.value = false
  editingUser.value = null
}

async function handleSaveUserEdit() {
  if (!editingUser.value) return

  const name = editUserName.value.trim()
  const areaId = editUserAreaId.value
  const role = editUserRole.value.trim()

  if (!name) {
    triggerAlert(
      'Nombre Obligatorio',
      'El nombre y apellido no puede quedar vacío.',
      'warning'
    )
    return
  }

  if (!role) {
    triggerAlert(
      'Rol Obligatorio',
      'El rol o especialidad técnica no puede quedar vacío.',
      'warning'
    )
    return
  }

  const email =
    editingUser.value.email ||
    `${name.toLowerCase().replace(/[^a-z0-9]/g, '.')}@internal.io`

  const manualAvatar = String(editUserAvatarUrl.value || '').trim()
  isSavingUserEdit.value = true

  try {
    await usersStore.updateUser(editingUser.value.id, {
      name,
      email,
      areaId,
      role,
      avatar: manualAvatar,
      avatarUrl: manualAvatar,
      isApprover: editUserIsApprover.value,
      isQaCertifier: editUserIsQaCertifier.value,
      assignedSprints: [...editUserSprints.value]
    })
    closeEditUserModal()
    triggerAlert(
      'Usuario Actualizado Con Éxito',
      `Los datos de «${name}» fueron modificados y sincronizados correctamente.`,
      'success'
    )
  } catch (err) {
    triggerAlert(
      'Error de Actualización',
      err.message || 'Error al actualizar usuario.',
      'error'
    )
  } finally {
    isSavingUserEdit.value = false
  }
}

// ============================================================================
// SELECCIÓN Y ELIMINACIÓN DE USUARIOS (INDIVIDUAL Y MASIVA)
// ============================================================================
const selectedUserIds = ref([])
const isDeleteConfirmOpen = ref(false)
const userToDelete = ref(null)
const isBulkDeleteConfirmOpen = ref(false)
const isDeletingUsers = ref(false)

function toggleSelectUser(userId) {
  const index = selectedUserIds.value.indexOf(userId)
  if (index >= 0) {
    selectedUserIds.value.splice(index, 1)
  } else {
    selectedUserIds.value.push(userId)
  }
}

function selectAllInGroup(group) {
  const groupUserIds = group.users.map((u) => u.id)
  const allSelected = groupUserIds.every((id) => selectedUserIds.value.includes(id))
  if (allSelected) {
    selectedUserIds.value = selectedUserIds.value.filter((id) => !groupUserIds.includes(id))
  } else {
    const newSet = new Set([...selectedUserIds.value, ...groupUserIds])
    selectedUserIds.value = Array.from(newSet)
  }
}

function isGroupAllSelected(group) {
  if (!group.users.length) return false
  return group.users.every((u) => selectedUserIds.value.includes(u.id))
}

function confirmDeleteUser(user) {
  const activeSprints = getActiveAssignedSprints(user)
  if (activeSprints.length > 0) {
    triggerAlert(
      'Operación Bloqueada',
      `No puedes eliminar a «${user.name}» porque está asignado a un sprint (${activeSprints.join(', ')}). Debes desvincularlo primero desde las métricas del Sprint.`,
      'warning'
    )
    return
  }
  userToDelete.value = user
  isDeleteConfirmOpen.value = true
}

async function executeDeleteUser() {
  if (!userToDelete.value) return
  const deletedName = userToDelete.value.name
  const id = String(userToDelete.value.id ?? '').trim()
  if (!id) {
    isDeleteConfirmOpen.value = false
    userToDelete.value = null
    return
  }
  try {
    await usersStore.deleteUser(id)
    selectedUserIds.value = selectedUserIds.value.filter(
      (uid) => String(uid ?? '').trim() !== id
    )
    isDeleteConfirmOpen.value = false
    userToDelete.value = null
    triggerAlert(
      'Usuario Eliminado Con Éxito',
      `El usuario «${deletedName}» fue eliminado y desvinculado correctamente del sistema.`,
      'success'
    )
  } catch (err) {
    console.error('Error al eliminar usuario:', err)
    isDeleteConfirmOpen.value = false
    triggerAlert(
      'Error de Eliminación',
      err?.message || 'Error al eliminar el usuario.',
      'error'
    )
  }
}

function confirmDeleteSelectedUsers() {
  if (selectedUserIds.value.length === 0) return

  const usersWithSprints = users.value.filter(
    (u) => selectedUserIds.value.includes(u.id) && getActiveAssignedSprints(u).length > 0
  )
  if (usersWithSprints.length > 0) {
    const names = usersWithSprints.map((u) => u.name).slice(0, 3).join(', ')
    const extra = usersWithSprints.length > 3 ? ` y ${usersWithSprints.length - 3} más` : ''
    triggerAlert(
      'Operación Bloqueada',
      `No se pueden eliminar usuarios asignados a sprints (${names}${extra}). Debes desvincularlos primero desde las métricas de sus respectivos Sprints.`,
      'warning'
    )
    return
  }

  isBulkDeleteConfirmOpen.value = true
}

async function executeDeleteSelectedUsers() {
  if (selectedUserIds.value.length === 0) return
  const count = selectedUserIds.value.length
  isDeletingUsers.value = true
  try {
    await usersStore.deleteMultipleUsers(selectedUserIds.value)
    selectedUserIds.value = []
    isBulkDeleteConfirmOpen.value = false
    triggerAlert(
      'Usuarios Eliminados Con Éxito',
      `Se han eliminado correctamente ${count} ${count === 1 ? 'usuario' : 'usuarios'} del sistema.`,
      'success'
    )
  } catch (err) {
    console.error('Error al eliminar usuarios seleccionados:', err)
    triggerAlert(
      'Error de Eliminación',
      err.message || 'Error al eliminar los usuarios seleccionados.',
      'error'
    )
  } finally {
    isDeletingUsers.value = false
  }
}

// ============================================================================
// AUTO-SCROLL SUAVE DURANTE DRAG & DROP
// ============================================================================
let autoScrollFrame = null
let autoScrollSpeed = 0

function handleWindowDragOver(event) {
  if (!draggedSquadId.value && !draggedUserId.value) {
    stopAutoScroll()
    return
  }

  const clientY = event.clientY
  const threshold = 140
  const viewportHeight = window.innerHeight

  if (clientY < threshold) {
    // Cerca del borde superior: scroll suave hacia ARRIBA
    const factor = (threshold - clientY) / threshold
    autoScrollSpeed = -Math.max(10, Math.round(factor * 30))
    startAutoScroll()
  } else if (clientY > viewportHeight - threshold) {
    // Cerca del borde inferior: scroll suave hacia ABAJO
    const factor = (clientY - (viewportHeight - threshold)) / threshold
    autoScrollSpeed = Math.max(10, Math.round(factor * 30))
    startAutoScroll()
  } else {
    stopAutoScroll()
  }
}

function startAutoScroll() {
  if (autoScrollFrame) return
  const scrollStep = () => {
    if (autoScrollSpeed !== 0) {
      window.scrollBy({ top: autoScrollSpeed, behavior: 'auto' })
      autoScrollFrame = requestAnimationFrame(scrollStep)
    } else {
      autoScrollFrame = null
    }
  }
  autoScrollFrame = requestAnimationFrame(scrollStep)
}

function stopAutoScroll() {
  autoScrollSpeed = 0
  if (autoScrollFrame) {
    cancelAnimationFrame(autoScrollFrame)
    autoScrollFrame = null
  }
}

// ============================================================================
// DRAG & DROP DE CÉLULAS / SQUADS (ENTRE ÁREAS DE SEPARACIÓN / GAPS)
// ============================================================================
const draggedSquadId = ref(null)
const dragOverSquadId = ref(null)
const dropInsertIndex = ref(null)

function onSquadDragStart(event, areaId) {
  draggedSquadId.value = areaId
  dropInsertIndex.value = null
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/squad-id', String(areaId))
  }
}

function onSquadGapDragOver(event, targetIndex) {
  if (draggedSquadId.value) {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    dropInsertIndex.value = targetIndex
  }
}

function onSquadGapDragLeave(targetIndex) {
  if (dropInsertIndex.value === targetIndex) {
    dropInsertIndex.value = null
  }
}

async function onSquadDropAtIndex(targetIndex) {
  const sourceId = draggedSquadId.value
  draggedSquadId.value = null
  dropInsertIndex.value = null
  dragOverSquadId.value = null
  stopAutoScroll()

  if (!sourceId) return

  await usersStore.reorderGroupedAreas(sourceId, targetIndex)
}

function onSquadDragOver(event, targetAreaId) {
  if (draggedSquadId.value) {
    if (draggedSquadId.value !== targetAreaId) {
      event.preventDefault()
      dragOverSquadId.value = targetAreaId
    }
    return
  }
  handleDragOver(event, targetAreaId)
}

function onSquadDragLeave(areaId) {
  if (dragOverSquadId.value === areaId) {
    dragOverSquadId.value = null
  }
}

async function onSquadDrop(event, targetAreaId) {
  if (draggedSquadId.value) {
    event.preventDefault()
    event.stopPropagation()
    const sourceId = draggedSquadId.value
    draggedSquadId.value = null
    dragOverSquadId.value = null
    dropInsertIndex.value = null
    stopAutoScroll()

    if (!sourceId || sourceId === targetAreaId) return

    await usersStore.reorderGroupedAreas(sourceId, targetAreaId)
    return
  }

  handleDropArea(event, targetAreaId)
}

function onSquadDragEnd() {
  draggedSquadId.value = null
  dragOverSquadId.value = null
  dropInsertIndex.value = null
  stopAutoScroll()
}

// ============================================================================
// DRAG & DROP DE USUARIOS (INTRA-ÁREA E INTER-ÁREA)
// ============================================================================
const draggedUserId = ref(null)
const draggedUserAreaId = ref(null)
const dragOverAreaId = ref(null)

function handleDragStart(event, user, areaId) {
  draggedUserId.value = user.id
  draggedUserAreaId.value = areaId
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', JSON.stringify({ userId: user.id, areaId }))
}

function handleDragOver(event, areaId) {
  if (draggedUserId.value) {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    dragOverAreaId.value = areaId
  }
}

async function handleDropCard(event, targetUser, targetAreaId) {
  event.preventDefault()
  event.stopPropagation()
  dragOverAreaId.value = null
  stopAutoScroll()

  if (!draggedUserId.value) {
    draggedUserId.value = null
    draggedUserAreaId.value = null
    return
  }

  const draggedId = draggedUserId.value
  const sourceAreaId = draggedUserAreaId.value
  draggedUserId.value = null
  draggedUserAreaId.value = null

  if (draggedId === targetUser.id) return

  // Si se soltó en una célula diferente, reasignar al usuario de área (Inter-área)
  if (sourceAreaId !== targetAreaId) {
    const targetArea = areasStore.areas.find((a) => a.id === targetAreaId)
    const newAreaName = targetArea ? targetArea.name : 'General (Pendientes de Asignar a Célula)'
    await usersStore.updateUser(draggedId, {
      areaId: targetAreaId,
      areaName: newAreaName
    })
    return
  }

  // Reordenar dentro de la misma área (Intra-área)
  const areaUsers = users.value
    .filter((u) => u.areaId === targetAreaId)
    .sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0))

  const userIds = areaUsers.map((u) => u.id)
  const fromIndex = userIds.indexOf(draggedId)
  const toIndex = userIds.indexOf(targetUser.id)

  if (fromIndex !== -1 && toIndex !== -1) {
    userIds.splice(fromIndex, 1)
    userIds.splice(toIndex, 0, draggedId)
    await usersStore.reorderUsersWithinArea(targetAreaId, userIds)
  }
}

async function handleDropArea(event, targetAreaId) {
  event.preventDefault()
  dragOverAreaId.value = null
  stopAutoScroll()

  if (!draggedUserId.value) {
    draggedUserId.value = null
    draggedUserAreaId.value = null
    return
  }

  const draggedId = draggedUserId.value
  const sourceAreaId = draggedUserAreaId.value
  draggedUserId.value = null
  draggedUserAreaId.value = null

  // Si se soltó en una célula diferente, reasignar al usuario de área (Inter-área)
  if (sourceAreaId !== targetAreaId) {
    const targetArea = areasStore.areas.find((a) => a.id === targetAreaId)
    const newAreaName = targetArea ? targetArea.name : 'General (Pendientes de Asignar a Célula)'
    await usersStore.updateUser(draggedId, {
      areaId: targetAreaId,
      areaName: newAreaName
    })
    return
  }

  // Si es dentro de la misma área, mover al final (Intra-área)
  const areaUsers = users.value
    .filter((u) => u.areaId === targetAreaId)
    .sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0))

  const userIds = areaUsers.map((u) => u.id)
  const fromIndex = userIds.indexOf(draggedId)
  if (fromIndex !== -1 && fromIndex !== userIds.length - 1) {
    userIds.splice(fromIndex, 1)
    userIds.push(draggedId)
    await usersStore.reorderUsersWithinArea(targetAreaId, userIds)
  }
}

function handleDragEnd() {
  draggedUserId.value = null
  draggedUserAreaId.value = null
  dragOverAreaId.value = null
  stopAutoScroll()
}

// Breadcrumbs unificados: Portafolios / Gestión de Personal / Alta de usuarios
const breadcrumbItems = computed(() => [
  { label: 'Portafolios', to: '/dashboard', icon: Layers },
  { label: 'Gestión de Personal', icon: Users },
  { label: 'Crear Usuarios y Asignación de Área' }
])
</script>

<template>
  <MainLayout
    v-model:mobile-open="isMobileMenuOpen"
    active-menu="users"
    :areas-count="areasStore.areas.length"
    main-class="space-y-6"
  >
      <!-- Barra superior de Breadcrumbs unificada -->
      <AppBreadcrumbBar :items="breadcrumbItems" />

      <!-- 2. Formulario Principal: Crear Nuevo Usuario con Acento Verde Neón -->
      <section class="rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-5 sm:p-6 shadow-2xl backdrop-blur-xl">
        <div class="flex items-start justify-between gap-4 border-b border-white/[0.07] pb-4">
          <div class="flex items-center gap-3">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#BEF264]/40 bg-[#BEF264]/10 text-[#BEF264] shadow-[0_0_16px_rgba(190,242,100,0.25)]">
              <UserPlus class="h-5 w-5 stroke-[2.2]" />
            </div>
            <div>
              <h2 class="text-base sm:text-lg font-bold text-white tracking-tight">
                Crear Nuevo Usuario
              </h2>
              <p class="text-xs text-slate-400">
                Alta directa en el catálogo de personal técnico y vinculación a célula operativa.
              </p>
            </div>
          </div>
        </div>

        <form novalidate class="mt-5 space-y-4" @submit.prevent="handleCreateUser">
          <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
            <!-- Nombre y Apellido -->
            <div>
              <label class="mb-1.5 block text-xs font-medium text-slate-300">
                NOMBRE Y APELLIDO <span class="text-[#BEF264]">*</span>
              </label>
              <div class="relative">
                <Users class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <input
                  v-model="newUserName"
                  type="text"
                  placeholder="Ej. Camila Morales"
                  class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] pl-9 pr-3.5 py-2.5 text-xs text-white placeholder-slate-500 transition focus:border-[#BEF264]/70 focus:outline-none focus:ring-1 focus:ring-[#BEF264]/30"
                />
              </div>
            </div>

            <!-- Área Asignada con Chevron estilizado sin bordes sobrantes -->
            <div>
              <label class="mb-1.5 block text-xs font-medium text-slate-300">
                ÁREA ASIGNADA <span class="text-[#BEF264]">*</span>
              </label>
              <div class="relative">
                <Layers class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <select
                  v-model="newUserAreaId"
                  class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] pl-9 pr-9 py-2.5 text-xs text-white appearance-none cursor-pointer transition focus:border-[#BEF264]/70 focus:outline-none focus:ring-1 focus:ring-[#BEF264]/30"
                >
                  <option value="" disabled>Selecciona una célula</option>
                  <option
                    v-for="area in (availableAreas || [])"
                    :key="area?.id"
                    :value="area?.id"
                  >
                    {{ area?.name }}
                  </option>
                </select>
                <ChevronDown class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
              </div>
            </div>

            <!-- Rol / Especialidad (100% Manual) -->
            <div>
              <label class="mb-1.5 block text-xs font-medium text-slate-300">
                ROL / ESPECIALIDAD <span class="text-[#BEF264]">*</span>
              </label>
              <div class="relative">
                <Code class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <input
                  v-model="newUserRole"
                  type="text"
                  placeholder="Ej. Lead Core Engineer"
                  class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] pl-9 pr-3.5 py-2.5 text-xs text-white placeholder-slate-500 transition focus:border-[#BEF264]/70 focus:outline-none focus:ring-1 focus:ring-[#BEF264]/30"
                />
              </div>
            </div>
          </div>

          <!-- Selector Desplegable / Ocultable de Opciones de Avatar -->
          <div class="rounded-xl border border-white/[0.07] bg-[#070A0F]/70 transition-all duration-200 overflow-hidden">
            <!-- Cabecera con Título, Estado y Botón Flecha Abajo en la Esquina -->
            <div
              class="flex items-center justify-between p-3.5 cursor-pointer select-none transition hover:bg-white/[0.02]"
              @click="isAvatarSectionOpen = !isAvatarSectionOpen"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <div class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.03] text-[#BEF264]">
                  <Sparkles class="h-3.5 w-3.5" />
                </div>
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-xs font-bold text-slate-200 uppercase tracking-wider">
                      OPCIONES DE AVATAR
                    </span>
                    <span
                      class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-medium transition"
                      :class="
                        newUserAvatarUrl
                          ? 'border-[#BEF264]/40 bg-[#BEF264]/10 text-[#BEF264]'
                          : 'border-white/[0.07] bg-white/[0.04] text-slate-400'
                      "
                    >
                      {{ newUserAvatarUrl ? 'Avatar Ilustrado Activo' : 'Sin Avatar (Iniciales por Defecto)' }}
                    </span>
                  </div>
                  <p class="text-[11px] text-slate-400 truncate mt-0.5">
                    {{ isAvatarSectionOpen ? 'Haz clic para ocultar el panel de avatares.' : 'Haz clic o presiona la flecha para desplegar catálogo (robots, pájaros, diversidad).' }}
                  </p>
                </div>
              </div>

              <!-- Botón Flecha Abajo en la Esquina -->
              <div class="flex items-center gap-2 shrink-0 ml-3">
                <button
                  type="button"
                  class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.04] text-slate-300 transition hover:border-[#BEF264]/50 hover:bg-white/10 hover:text-[#BEF264]"
                  :title="isAvatarSectionOpen ? 'Ocultar Opciones de Avatar' : 'Mostrar Opciones de Avatar'"
                  @click.stop="isAvatarSectionOpen = !isAvatarSectionOpen"
                >
                  <ChevronDown
                    class="h-4 w-4 transition-transform duration-200"
                    :class="{ 'rotate-180 text-[#BEF264]': isAvatarSectionOpen }"
                  />
                </button>
              </div>
            </div>

            <!-- Contenido Desplegable (Catálogo Variado) -->
            <div v-show="isAvatarSectionOpen" class="p-3.5 pt-0 space-y-3 border-t border-white/[0.07]">
              <!-- Barra de Acciones Rápidas -->
              <div class="flex flex-wrap items-center justify-between gap-2 pt-2.5">
                <span class="text-[11px] text-slate-400">
                  Selecciona cualquier avatar del catálogo o mantén las iniciales.
                </span>

                <!-- Botones Sin Avatar y Subir Imagen Manual -->
                <div class="flex items-center gap-2">
                  <input
                    ref="newAvatarFileInputRef"
                    type="file"
                    accept="image/*"
                    class="hidden"
                    @change="onUploadNewAvatarFile"
                  />
                  <button
                    type="button"
                    class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition"
                    :class="
                      newUserAvatarUrl === ''
                        ? 'border-[#BEF264]/60 bg-[#BEF264]/15 text-[#BEF264] shadow-[0_0_10px_rgba(190,242,100,0.2)]'
                        : 'border-white/[0.07] bg-white/[0.02] text-slate-400 hover:border-white/20 hover:text-white'
                    "
                    @click="setNoAvatarForNewUser"
                  >
                    <UserX class="h-3.5 w-3.5" />
                    <span>Sin Avatar (Solo Iniciales)</span>
                  </button>

                  <button
                    type="button"
                    class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.07] bg-white/[0.04] px-2.5 py-1 text-xs font-semibold text-slate-300 hover:bg-white/10 hover:text-white transition"
                    @click="newAvatarFileInputRef?.click()"
                  >
                    <Upload class="h-3.5 w-3.5 text-[#22D3EE]" />
                    <span>Cargar imagen</span>
                  </button>
                </div>
              </div>

              <!-- Fila de Avatar Actual + Todos los Presets en Miniatura -->
              <div class="flex items-center gap-3 overflow-x-auto pb-1 pt-1">
                <!-- Preview actual -->
                <div class="flex items-center gap-2.5 shrink-0 pr-3 border-r border-white/[0.07]">
                  <div class="relative flex h-11 w-11 items-center justify-center overflow-hidden rounded-full border-2 border-[#BEF264] bg-slate-800 shadow-[0_0_12px_rgba(190,242,100,0.35)]">
                    <span class="font-bold text-xs text-white select-none">
                      {{ computeUserInitials(newUserName || 'Usuario') }}
                    </span>
                    <img
                      v-if="newUserAvatarUrl"
                      :src="newUserAvatarUrl"
                      alt="Avatar Preview"
                      class="absolute inset-0 h-full w-full object-cover"
                    />
                  </div>
                  <div class="text-[11px] text-slate-400">
                    <p class="font-bold text-white text-xs">{{ newUserAvatarUrl ? 'Ilustrado' : 'Iniciales' }}</p>
                    <p class="text-[10px] text-slate-500">Seleccionado</p>
                  </div>
                </div>

                <!-- Carrusel de Todos los Presets -->
                <div class="flex items-center gap-2 min-w-0">
                  <button
                    v-for="preset in AVATAR_PRESETS"
                    :key="preset.id"
                    type="button"
                    :title="preset.label"
                    class="relative h-9 w-9 shrink-0 cursor-pointer overflow-hidden rounded-full border-2 transition-all hover:scale-110"
                    :class="
                      newUserAvatarUrl === preset.url
                        ? 'border-[#BEF264] ring-2 ring-[#BEF264]/40 scale-105 shadow-[0_0_12px_rgba(190,242,100,0.3)]'
                        : 'border-white/15 opacity-70 hover:opacity-100 hover:border-white/40'
                    "
                    @click="newUserAvatarUrl = preset.url"
                  >
                    <img :src="preset.url" :alt="preset.label" class="h-full w-full object-cover" loading="lazy" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Fila de Permisos Clave y Botón de Creación -->
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-3 border-t border-white/[0.07]">
            <!-- Toggles de Permisos -->
            <div class="flex flex-wrap items-center gap-3">
              <span class="text-xs font-bold text-slate-400 uppercase tracking-wider">
                PERMISOS CLAVE:
              </span>

              <!-- Toggle: Aprobador Código PR/MR -->
              <button
                type="button"
                class="inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all duration-200"
                :class="
                  newUserIsApprover
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.25)]'
                    : 'border-white/[0.07] bg-white/[0.02] text-slate-400 hover:border-white/20 hover:text-slate-200'
                "
                @click="newUserIsApprover = !newUserIsApprover"
              >
                <Star
                  class="h-3.5 w-3.5"
                  :class="newUserIsApprover ? 'fill-amber-400 text-amber-400' : 'text-slate-500'"
                />
                <span>Aprobador Código PR/MR</span>
                <span
                  class="h-1.5 w-1.5 rounded-full"
                  :class="newUserIsApprover ? 'bg-amber-400' : 'bg-slate-600'"
                />
              </button>

              <!-- Toggle: Certificador QA -->
              <button
                type="button"
                class="inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all duration-200"
                :class="
                  newUserIsQaCertifier
                    ? 'border-blue-500/50 bg-blue-500/15 text-blue-300 shadow-[0_0_12px_rgba(59,130,246,0.25)]'
                    : 'border-white/[0.07] bg-white/[0.02] text-slate-400 hover:border-white/20 hover:text-slate-200'
                "
                @click="newUserIsQaCertifier = !newUserIsQaCertifier"
              >
                <ShieldCheck
                  class="h-3.5 w-3.5"
                  :class="newUserIsQaCertifier ? 'text-blue-400' : 'text-slate-500'"
                />
                <span>Certificador QA</span>
                <span
                  class="h-1.5 w-1.5 rounded-full"
                  :class="newUserIsQaCertifier ? 'bg-blue-400' : 'bg-slate-600'"
                />
              </button>
            </div>

            <!-- Botón Submit en el Verde del Sistema (#BEF264) -->
            <button
              type="submit"
              :disabled="isCreatingUser"
              class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#BEF264] px-6 py-2.5 text-xs font-bold text-black uppercase tracking-wider shadow-[0_0_20px_rgba(190,242,100,0.35)] transition-all hover:bg-[#a6df00] active:scale-95 disabled:opacity-50"
            >
              <UserPlus class="h-4 w-4 stroke-[2.4]" />
              <span>{{ isCreatingUser ? 'Asignando...' : '+ Crear y Asignar Usuario' }}</span>
            </button>
          </div>
        </form>
      </section>

      <!-- 3. Tira de Métricas Clave (4 KPIs Superiores) -->
      <section class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <!-- Total Usuarios -->
        <article class="rounded-2xl border border-white/[0.07] bg-[#0B0F17]/80 p-4 backdrop-blur-md">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              TOTAL USUARIOS
            </span>
            <div class="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.03] text-slate-300">
              <Users class="h-4 w-4" />
            </div>
          </div>
          <p class="mt-2 text-2xl sm:text-3xl font-extrabold text-white">
            {{ totalUsersCount }}
          </p>
          <p class="mt-0.5 text-xs text-slate-500">
            Equipo homologado
          </p>
        </article>

        <!-- Aprobadores -->
        <article class="rounded-2xl border border-amber-500/20 bg-[#0B0F17]/80 p-4 backdrop-blur-md shadow-[0_0_16px_rgba(245,158,11,0.06)]">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              APROBADORES
            </span>
            <div class="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400">
              <Star class="h-4 w-4 fill-amber-400" />
            </div>
          </div>
          <p class="mt-2 text-2xl sm:text-3xl font-extrabold text-white">
            {{ approversCount }}
          </p>
          <p class="mt-0.5 text-xs text-slate-500">
            Firma y merge PR
          </p>
        </article>

        <!-- Certificadores -->
        <article class="rounded-2xl border border-blue-500/20 bg-[#0B0F17]/80 p-4 backdrop-blur-md shadow-[0_0_16px_rgba(59,130,246,0.06)]">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              CERTIFICADORES
            </span>
            <div class="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-400">
              <ShieldCheck class="h-4 w-4" />
            </div>
          </div>
          <p class="mt-2 text-2xl sm:text-3xl font-extrabold text-white">
            {{ qaCertifiersCount }}
          </p>
          <p class="mt-0.5 text-xs text-slate-500">
            Validación staging
          </p>
        </article>

        <!-- Áreas Activas -->
        <article class="rounded-2xl border border-[#22D3EE]/25 bg-[#0B0F17]/80 p-4 backdrop-blur-md shadow-[0_0_16px_rgba(34,211,238,0.08)]">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              ÁREAS ACTIVAS
            </span>
            <div class="flex h-8 w-8 items-center justify-center rounded-lg border border-[#22D3EE]/30 bg-[#22D3EE]/10 text-[#22D3EE]">
              <Shapes class="h-4 w-4" />
            </div>
          </div>
          <p class="mt-2 text-2xl sm:text-3xl font-extrabold text-white">
            {{ activeAreasCount }}
          </p>
          <p class="mt-0.5 text-xs text-slate-500">
            Estructura operativa
          </p>
        </article>
      </section>

      <!-- 4. Barra de Filtros por Área y Buscador Predictivo (Azul EPIC) -->
      <section class="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <!-- Pestañas de filtrado rápido con el Verde del Sistema (#BEF264) -->
        <div class="flex flex-wrap items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            class="cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all duration-150"
            :class="
              selectedAreaFilter === 'all'
                ? 'bg-[#BEF264] text-black font-bold shadow-[0_0_16px_rgba(190,242,100,0.35)]'
                : 'border border-white/[0.07] bg-white/[0.03] text-slate-400 hover:bg-white/[0.06] hover:text-white'
            "
            @click="selectedAreaFilter = 'all'"
          >
            Todos ({{ totalUsersCount }})
          </button>

          <button
            v-for="area in (availableAreas || [])"
            :key="area?.id"
            type="button"
            class="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition-all duration-150"
            :class="
              selectedAreaFilter === area?.id
                ? 'bg-[#BEF264] text-black font-bold shadow-[0_0_16px_rgba(190,242,100,0.35)]'
                : 'border border-white/[0.07] bg-white/[0.03] text-slate-400 hover:bg-white/[0.06] hover:text-white'
            "
            @click="selectedAreaFilter = area?.id"
          >
            {{ area?.name }}
            ({{ getAreaTabCount(area) }})
          </button>
        </div>

        <!-- Buscador por nombre o cargo -->
        <div class="relative w-full md:w-72 shrink-0">
          <Search class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="Filtrar por nombre o cargo..."
            class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] pl-8.5 pr-3 py-2 text-xs text-white placeholder-slate-500 transition focus:border-[#BEF264]/70 focus:outline-none focus:ring-1 focus:ring-[#BEF264]/30"
          />
        </div>
      </section>

      <!-- Barra de Acción Masiva Flotante: Usuarios Seleccionados -->
      <Transition
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="opacity-0 -translate-y-2 scale-98"
        enter-to-class="opacity-100 translate-y-0 scale-100"
        leave-active-class="transition duration-150 ease-in"
        leave-from-class="opacity-100 translate-y-0 scale-100"
        leave-to-class="opacity-0 -translate-y-2 scale-98"
      >
        <div
          v-if="selectedUserIds.length > 0"
          class="sticky top-4 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-[#0B0F17]/95 px-4 py-3 shadow-[0_0_25px_rgba(244,63,94,0.2)] backdrop-blur-xl"
        >
          <div class="flex items-center gap-3">
            <div class="flex h-8 w-8 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/15 text-rose-400">
              <Trash2 class="h-4 w-4" />
            </div>
            <div>
              <p class="text-xs font-bold text-white">
                {{ selectedUserIds.length }} {{ selectedUserIds.length === 1 ? 'usuario seleccionado' : 'usuarios seleccionados' }}
              </p>
              <p class="text-[11px] text-slate-400">
                Puedes eliminar la selección actual en un solo clic.
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <button
              type="button"
              class="cursor-pointer rounded-xl border border-white/[0.07] bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white transition"
              @click="selectedUserIds = []"
            >
              Deseleccionar todos
            </button>
            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-rose-600/30 transition active:scale-95"
              @click="confirmDeleteSelectedUsers"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <span>Eliminar ({{ selectedUserIds.length }})</span>
            </button>
          </div>
        </div>
      </Transition>

      <!-- 5. Directorio de Miembros Agrupados por Célula Oficial -->
      <section class="space-y-6">
        <!-- Mensaje cuando la búsqueda no arroja ningún resultado -->
        <div
          v-if="searchQuery.trim() && groupedUsersByArea.length === 0"
          class="rounded-2xl border border-white/5 bg-[#0B0F17]/60 p-10 text-center backdrop-blur-md"
        >
          <Search class="mx-auto h-8 w-8 text-slate-500 mb-2 opacity-50" />
          <p class="text-sm font-bold text-white">No se encontraron usuarios</p>
          <p class="mt-1 text-xs text-slate-400">
            No existen miembros ni cargos que coincidan con «{{ searchQuery }}».
          </p>
        </div>

        <template v-for="(group, groupIndex) in (groupedUsersByArea || [])" :key="group?.area?.id || groupIndex">
          <!-- Zona de Inserción Superior (antes de la primera célula) -->
          <div
            v-if="groupIndex === 0 && draggedSquadId"
            class="relative py-2 cursor-pointer transition-all duration-200"
            @dragover.prevent.stop="onSquadGapDragOver($event, 0)"
            @dragleave="onSquadGapDragLeave(0)"
            @drop.prevent.stop="onSquadDropAtIndex(0)"
          >
            <div
              class="h-2 w-full rounded-full transition-all duration-200"
              :class="
                dropInsertIndex === 0
                  ? 'bg-[#BEF264] shadow-[0_0_20px_#BEF264] scale-y-125'
                  : 'bg-white/10 border border-dashed border-[#BEF264]/40'
              "
            />
          </div>

          <div
            class="rounded-2xl border border-white/[0.07] bg-[#0B0F17]/70 p-4 sm:p-5 backdrop-blur-md transition-all duration-200"
            :class="{
              'ring-2 ring-[#22D3EE]/60 bg-[#0B0F17]/90 shadow-[0_0_24px_rgba(34,211,238,0.18)]': dragOverAreaId === group?.area?.id && !draggedSquadId,
              'opacity-40 scale-98': draggedSquadId === group?.area?.id
            }"
            @dragover="handleDragOver($event, group?.area?.id)"
            @drop="handleDropArea($event, group?.area?.id)"
          >
            <!-- Encabezado de la Célula -->
            <div class="flex items-center justify-between border-b border-white/[0.07] pb-3 mb-4">
              <div class="flex items-center gap-2.5">
                <!-- Botón de Drag & Drop para la Célula / Squad -->
                <div
                  title="Arrastrar para reordenar célula en las zonas de separación"
                  class="cursor-grab active:cursor-grabbing p-1 text-slate-500 hover:text-slate-300 transition"
                  draggable="true"
                  @dragstart="onSquadDragStart($event, group?.area?.id)"
                  @dragend="onSquadDragEnd"
                >
                  <GripVertical class="h-4 w-4" />
                </div>

                <div
                  class="flex h-7 w-7 items-center justify-center rounded-lg border"
                  :style="{
                    backgroundColor: `${(ACCENT_PALETTE[group?.area?.accent] || ACCENT_PALETTE.lime).hex}20`,
                    borderColor: `${(ACCENT_PALETTE[group?.area?.accent] || ACCENT_PALETTE.lime).hex}50`,
                    color: (ACCENT_PALETTE[group?.area?.accent] || ACCENT_PALETTE.lime).hex
                  }"
                >
                  <component
                    :is="ICON_MAP[group?.area?.icon] || ICON_MAP.server"
                    class="h-3.5 w-3.5"
                  />
                </div>

                <h3 class="text-sm sm:text-base font-bold text-white">
                  {{ group?.area?.name }}
                </h3>

                <span class="rounded-full border border-white/[0.07] bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-400">
                  {{ group?.totalCount || 0 }} {{ (group?.totalCount || 0) === 1 ? 'miembro' : 'miembros' }}
                </span>
              </div>

              <!-- Botón opcional para seleccionar/deseleccionar todos en la célula -->
              <button
                v-if="(group?.users || []).length > 0"
                type="button"
                class="cursor-pointer text-xs font-medium text-slate-400 hover:text-white transition flex items-center gap-1.5"
                @click="selectAllInGroup(group)"
              >
                <span
                  class="flex h-3.5 w-3.5 items-center justify-center rounded border transition"
                  :class="isGroupAllSelected(group) ? 'border-rose-500 bg-rose-500 text-white' : 'border-white/30 bg-transparent'"
                >
                  <Check v-if="isGroupAllSelected(group)" class="h-2.5 w-2.5 stroke-[3]" />
                </span>
                <span class="text-[11px]">{{ isGroupAllSelected(group) ? 'Deseleccionar célula' : 'Seleccionar célula' }}</span>
              </button>
            </div>

            <!-- Si el área no tiene miembros registrados o que coincidan con la búsqueda -->
            <div
              v-if="(group?.users || []).length === 0"
              class="py-8 px-4 text-center text-xs border border-dashed border-white/[0.07] rounded-xl bg-white/[0.01] flex flex-col items-center justify-center gap-1.5"
            >
              <template v-if="searchQuery.trim()">
                <span class="text-slate-400 font-medium">No se encontraron miembros coincidentes con «{{ searchQuery }}»</span>
                <span class="text-[11px] text-slate-500">Prueba con otro término de búsqueda.</span>
              </template>
              <template v-else-if="group?.area?.id === 'area-general'">
                <span class="text-slate-300 font-semibold text-xs">Sin usuarios pendientes de asignar célula</span>
                <span class="text-[11px] text-slate-500">Los usuarios cargados desde el CSV de un Sprint caerán aquí automáticamente, o puedes arrastrar usuarios a esta sección.</span>
              </template>
              <template v-else>
                <span class="text-slate-400 font-medium">No hay miembros asignados a esta célula</span>
                <span class="text-[11px] text-slate-500">Arrastra tarjetas de usuarios desde General u otras células para asignarlos aquí.</span>
              </template>
            </div>

            <!-- Cuadrícula de Tarjetas de Usuario (Drag & Drop Intra-Área) -->
            <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
              <article
                v-for="user in (group?.users || [])"
                :key="user?.id"
                draggable="true"
                class="group relative rounded-xl border border-white/[0.07] bg-[#070A0F]/80 p-3.5 transition-all duration-200 hover:border-white/25 hover:shadow-lg hover:shadow-black/40"
                :class="{
                  'opacity-40 scale-95': draggedUserId === user?.id,
                  'border-rose-500/50 bg-rose-500/[0.04] ring-1 ring-rose-500/30 shadow-[0_0_15px_rgba(244,63,94,0.15)]': (selectedUserIds || []).includes(user?.id)
                }"
                @dragstart="handleDragStart($event, user, group?.area?.id)"
                @dragover="handleDragOver($event, group?.area?.id)"
                @drop="handleDropCard($event, user, group?.area?.id)"
                @dragend="handleDragEnd"
              >
                <!-- Cabecera de Tarjeta: Círculo Limpio de Iniciales (o Avatar Manual) + Controles de Acción -->
                <div class="flex items-center justify-between gap-2">
                  <div class="relative h-10 w-10 shrink-0 overflow-hidden rounded-full border border-white/15 bg-slate-800/90 shadow-sm flex items-center justify-center">
                    <span class="font-bold font-mono text-xs text-slate-200 tracking-tight select-none">
                      {{ computeUserInitials(user?.name) }}
                    </span>
                    <img
                      v-if="String(user?.avatar || user?.avatarUrl || '').trim()"
                      :src="user.avatar || user.avatarUrl"
                      :alt="user?.name || 'Usuario'"
                      class="absolute inset-0 h-full w-full object-cover"
                      loading="lazy"
                      @error="$event.target.style.display = 'none'"
                    />
                  </div>

                  <!-- Botones de Acción (Checkbox de Selección / Editar / Borrar / Grip Handle) -->
                  <div class="flex items-center gap-1 shrink-0 opacity-90 group-hover:opacity-100 transition-opacity">
                    <!-- Checkbox de Selección -->
                    <label
                      title="Seleccionar usuario"
                      class="cursor-pointer flex items-center justify-center p-1 rounded transition hover:bg-white/10"
                      @click.stop
                    >
                      <input
                        type="checkbox"
                        :checked="(selectedUserIds || []).includes(user?.id)"
                        @change="toggleSelectUser(user?.id)"
                        class="h-3.5 w-3.5 rounded border-white/30 bg-[#070A0F] text-rose-500 accent-rose-500 focus:ring-0 cursor-pointer transition"
                      />
                    </label>

                    <button
                      type="button"
                      title="Editar usuario"
                      class="cursor-pointer rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white transition"
                      @click="openEditUserModal(user)"
                    >
                      <Pencil class="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      title="Eliminar usuario"
                      class="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400 transition"
                      @click="confirmDeleteUser(user)"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>

                    <div
                      title="Arrastrar para reordenar dentro del área"
                      class="cursor-grab active:cursor-grabbing p-1 text-slate-500 hover:text-slate-300"
                    >
                      <GripVertical class="h-3.5 w-3.5" />
                    </div>
                  </div>
                </div>

                <!-- Identidad Completa a Ancho Total (sin compresión por íconos) -->
                <div class="mt-2.5 min-w-0 w-full">
                  <p
                    class="text-sm font-bold text-white leading-snug break-words group-hover:text-[#BEF264] transition-colors"
                    :title="user?.name"
                  >
                    {{ user?.name }}
                  </p>
                  <p
                    class="text-xs text-slate-400 mt-0.5 leading-snug break-words"
                    :title="user?.role"
                  >
                    {{ user?.role }}
                  </p>
                </div>

                <!-- Fila Intermedia: Etiqueta Fija de Área Asignada + Sprints Vinculados -->
                <div class="mt-3 flex flex-wrap items-center gap-1.5">
                  <span class="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    ÁREA:
                  </span>
                  <span class="truncate rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
                    {{ group?.area?.name }}
                  </span>
                  <span
                    v-if="getActiveAssignedSprints(user).length > 0"
                    class="rounded-md border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#22D3EE]"
                    :title="getActiveAssignedSprints(user).join(' · ')"
                  >
                    {{ getActiveAssignedSprints(user).length }} {{ getActiveAssignedSprints(user).length === 1 ? 'Sprint' : 'Sprints' }}
                  </span>
                </div>

                <!-- Fila Inferior: Badges de Permisos Clave -->
                <div class="mt-3 flex items-center gap-2 pt-2.5 border-t border-white/[0.07]">
                  <!-- Insignia Aprobador -->
                  <span
                    class="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold tracking-wide"
                    :class="
                      user?.isApprover
                        ? 'border border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border border-white/5 bg-white/[0.02] text-slate-500'
                    "
                  >
                    <Star class="h-3 w-3" :class="user?.isApprover ? 'fill-amber-400 text-amber-400' : 'text-slate-600'" />
                    <span>{{ user?.isApprover ? 'Aprobador PR' : 'Sin Firma' }}</span>
                  </span>

                  <!-- Insignia Certificador QA -->
                  <span
                    class="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold tracking-wide"
                    :class="
                      user?.isQaCertifier
                        ? 'border border-blue-500/40 bg-blue-500/15 text-blue-300'
                        : 'border border-white/5 bg-white/[0.02] text-slate-500'
                    "
                  >
                    <ShieldCheck class="h-3 w-3" :class="user?.isQaCertifier ? 'text-blue-400' : 'text-slate-600'" />
                    <span>{{ user?.isQaCertifier ? 'Certif. QA' : 'Sin QA' }}</span>
                  </span>
                </div>
              </article>
            </div>
          </div>

          <!-- Zona de Inserción Entre Células (en las áreas de separación / gaps) -->
          <div
            v-if="draggedSquadId"
            class="relative py-2 cursor-pointer transition-all duration-200"
            @dragover.prevent.stop="onSquadGapDragOver($event, groupIndex + 1)"
            @dragleave="onSquadGapDragLeave(groupIndex + 1)"
            @drop.prevent.stop="onSquadDropAtIndex(groupIndex + 1)"
          >
            <div
              class="h-2 w-full rounded-full transition-all duration-200"
              :class="
                dropInsertIndex === groupIndex + 1
                  ? 'bg-[#BEF264] shadow-[0_0_20px_#BEF264] scale-y-125'
                  : 'bg-white/10 border border-dashed border-[#BEF264]/40'
              "
            />
          </div>
        </template>
      </section>

      <!-- Pie global de la aplicación -->
      <div class="mt-auto p-4 text-center text-xs text-white opacity-90">
        Epic Technology Developers, C.A v 1.0.0
      </div>
    <template #overlays>

    <!-- ====================================================================
         MODAL 2: EDITAR USUARIO (Acento Azul EPIC #22D3EE)
         ==================================================================== -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-300 ease-out"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-active-class="transition duration-200 ease-in"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-if="isEditUserModalOpen"
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md overflow-y-auto"
          @mousedown.self="closeEditUserModal"
        >
          <div class="relative w-full max-w-lg rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-5 sm:p-6 shadow-2xl backdrop-blur-xl">
            <!-- Cabecera -->
            <div class="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <div class="flex items-center gap-2.5">
                <div class="flex h-9 w-9 items-center justify-center rounded-xl border border-[#BEF264]/40 bg-[#BEF264]/10 text-[#BEF264] shadow-[0_0_12px_rgba(190,242,100,0.25)]">
                  <Pencil class="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 class="text-base font-bold text-white">
                    Editar Datos del Usuario
                  </h3>
                  <p class="text-xs text-slate-400">
                    Modifica la asignación, cargo o privilegios operativos.
                  </p>
                </div>
              </div>

              <button
                type="button"
                class="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                @click="closeEditUserModal"
              >
                <X class="h-5 w-5" />
              </button>
            </div>

            <!-- Formulario de Edición -->
            <form novalidate class="mt-4 space-y-3.5" @submit.prevent="handleSaveUserEdit">
              <div>
                <label class="mb-1 block text-xs font-medium text-slate-300">Nombre y Apellido</label>
                <input
                  v-model="editUserName"
                  type="text"
                  class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] px-3.5 py-2 text-xs text-white focus:border-[#BEF264]/70 focus:outline-none focus:ring-1 focus:ring-[#BEF264]/30"
                />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="mb-1 block text-xs font-medium text-slate-300">Área Asignada</label>
                  <select
                    v-model="editUserAreaId"
                    class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] px-3 py-2 text-xs text-white focus:border-[#BEF264]/70 focus:outline-none focus:ring-1 focus:ring-[#BEF264]/30 cursor-pointer"
                  >
                    <option
                      v-for="area in (availableAreas || [])"
                      :key="area?.id"
                      :value="area?.id"
                    >
                      {{ area?.name }}
                    </option>
                  </select>
                </div>

                <div>
                  <label class="mb-1 block text-xs font-medium text-slate-300">Rol / Especialidad</label>
                  <input
                    v-model="editUserRole"
                    type="text"
                    class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] px-3.5 py-2 text-xs text-white focus:border-[#BEF264]/70 focus:outline-none focus:ring-1 focus:ring-[#BEF264]/30"
                  />
                </div>
              </div>

              <!-- Selector de Avatar Manual en Edición (Cargar imagen, URL o Catálogo) -->
              <div class="rounded-xl border border-white/[0.07] bg-[#070A0F]/80 p-3 space-y-2.5">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <label class="text-xs font-medium text-slate-300">Avatar del Usuario (Edición Manual)</label>
                  <div class="flex items-center gap-2">
                    <input
                      ref="editAvatarFileInputRef"
                      type="file"
                      accept="image/*"
                      class="hidden"
                      @change="onUploadEditAvatarFile"
                    />
                    <button
                      type="button"
                      class="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition"
                      :class="
                        editUserAvatarUrl === ''
                          ? 'border-[#BEF264]/60 bg-[#BEF264]/15 text-[#BEF264]'
                          : 'border-white/[0.07] bg-white/[0.02] text-slate-400 hover:text-white'
                      "
                      @click="removeEditUserAvatar"
                    >
                      <UserX class="h-3 w-3" />
                      <span>Quitar Avatar (Iniciales)</span>
                    </button>
                    <button
                      type="button"
                      class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-[11px] font-semibold text-slate-300 hover:bg-white/10 hover:text-white transition"
                      @click="editAvatarFileInputRef?.click()"
                    >
                      <Upload class="h-3 w-3 text-[#22D3EE]" />
                      <span>Cargar imagen</span>
                    </button>
                  </div>
                </div>

                <input
                  v-model="editUserAvatarUrl"
                  type="text"
                  placeholder="Opcional: pega una URL de imagen o usa «Cargar imagen»..."
                  class="w-full rounded-lg border border-white/[0.07] bg-[#0B0F17] px-2.5 py-1.5 text-[11px] font-mono text-slate-200 placeholder-slate-500 focus:border-[#22D3EE]/60 focus:outline-none"
                />

                <div class="flex items-center gap-3 overflow-x-auto pb-1 pt-0.5">
                  <!-- Preview actual de edición -->
                  <div class="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/20 bg-slate-800/90">
                    <span class="font-bold font-mono text-xs text-slate-200 select-none">
                      {{ computeUserInitials(editUserName || editingUser?.name || 'U') }}
                    </span>
                    <img
                      v-if="editUserAvatarUrl"
                      :src="editUserAvatarUrl"
                      alt="Avatar"
                      class="absolute inset-0 h-full w-full object-cover"
                      @error="$event.target.style.display = 'none'"
                    />
                  </div>

                  <!-- Presets opcionales para selección manual -->
                  <div class="flex items-center gap-1.5 min-w-0">
                    <button
                      v-for="preset in AVATAR_PRESETS"
                      :key="'edit-' + preset.id"
                      type="button"
                      :title="preset.label"
                      class="relative h-8 w-8 shrink-0 cursor-pointer overflow-hidden rounded-full border transition-all hover:scale-110"
                      :class="
                        editUserAvatarUrl === preset.url
                          ? 'border-[#BEF264] ring-2 ring-[#BEF264]/40 scale-105'
                          : 'border-white/15 opacity-60 hover:opacity-100 hover:border-white/40'
                      "
                      @click="editUserAvatarUrl = preset.url"
                    >
                      <img :src="preset.url" :alt="preset.label" class="h-full w-full object-cover" loading="lazy" />
                    </button>
                  </div>
                </div>
              </div>

              <!-- Sprints Asignados en Edición (Dropdown Oficial con Fondo Negro Puro #000000 y Letras Blancas #FFFFFF) -->
              <div class="rounded-xl border border-white/[0.07] bg-[#070A0F]/80 p-3.5 space-y-3">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <label class="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                    SPRINT ASIGNADO / EQUIPO ACTIVO
                  </label>
                </div>

                <!-- Select Desplegable Oficial con Fondo Negro (#000000) y Letras Blancas (#FFFFFF) -->
                <div class="relative">
                  <select
                    :value="''"
                    @change="onSelectEditUserSprint($event)"
                    class="w-full rounded-xl border border-white/[0.07] bg-black text-white px-3.5 py-2.5 text-xs appearance-none transition pr-9 cursor-pointer focus:border-[#22D3EE]/70 focus:outline-none focus:ring-1 focus:ring-[#22D3EE]/30"
                    style="background-color: #000000 !important; color: #ffffff !important; -webkit-text-fill-color: #ffffff !important;"
                  >
                    <option
                      value=""
                      disabled
                      selected
                      hidden
                      class="bg-black text-white"
                      style="background-color: #000000 !important; color: #ffffff !important;"
                    >
                      {{ (availableSprintOptions || []).length > 0 ? '➕ Selecciona un Sprint para asignar...' : 'Sin sprints registrados en el sistema' }}
                    </option>
                    <option
                      v-for="sp in (availableSprintOptions || [])"
                      :key="'edit-opt-' + sp?.id"
                      :value="sp?.name"
                      class="bg-black text-white"
                      style="background-color: #000000 !important; color: #ffffff !important;"
                    >
                      {{ sp?.displayName }} {{ (editUserSprints || []).includes(sp?.name) ? '✓ (Ya asignado)' : '' }}
                    </option>
                  </select>
                  <ChevronDown class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-white" />
                </div>

                <!-- Sprints Asignados Actualmente (Píldoras con Botón X para retirar) -->
                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <span class="text-[11px] font-mono text-slate-400 mr-1">Asignado a:</span>
                  <template v-if="(editUserSprints || []).length > 0">
                    <span
                      v-for="sp in (editUserSprints || [])"
                      :key="'edit-badge-' + sp"
                      class="inline-flex items-center gap-1.5 rounded-lg border border-[#22D3EE]/50 bg-[#22D3EE]/10 px-2.5 py-1 text-xs font-semibold text-[#22D3EE] shadow-[0_0_10px_rgba(34,211,238,0.15)]"
                    >
                      <span class="h-1.5 w-1.5 rounded-full bg-[#22D3EE]" />
                      <span>{{ sp }}</span>
                      <button
                        type="button"
                        title="Retirar del sprint"
                        class="ml-0.5 rounded p-0.5 hover:bg-[#22D3EE]/20 text-[#22D3EE] hover:text-white transition cursor-pointer"
                        @click="removeEditUserSprint(sp)"
                      >
                        <X class="h-3 w-3" />
                      </button>
                    </span>
                  </template>
                  <span v-else class="text-xs font-mono text-slate-500 italic">
                    Sin sprints asignados (el usuario no sumará a ningún sprint)
                  </span>
                </div>
              </div>

              <!-- Toggles de Permisos -->
              <div class="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  class="inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition"
                  :class="
                    editUserIsApprover
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.25)]'
                      : 'border-white/[0.07] bg-white/[0.02] text-slate-400'
                  "
                  @click="editUserIsApprover = !editUserIsApprover"
                >
                  <Star class="h-3.5 w-3.5" :class="editUserIsApprover ? 'fill-amber-400 text-amber-400' : 'text-slate-500'" />
                  <span>Aprobador PR</span>
                </button>

                <button
                  type="button"
                  class="inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition"
                  :class="
                    editUserIsQaCertifier
                      ? 'border-blue-500/50 bg-blue-500/15 text-blue-300 shadow-[0_0_12px_rgba(59,130,246,0.25)]'
                      : 'border-white/[0.07] bg-white/[0.02] text-slate-400'
                  "
                  @click="editUserIsQaCertifier = !editUserIsQaCertifier"
                >
                  <ShieldCheck class="h-3.5 w-3.5" :class="editUserIsQaCertifier ? 'text-blue-400' : 'text-slate-500'" />
                  <span>Certificador QA</span>
                </button>
              </div>

              <!-- Botones Modal con Glow Azul -->
              <div class="mt-5 flex items-center justify-end gap-2.5 pt-3 border-t border-white/[0.07]">
                <button
                  type="button"
                  class="rounded-xl border border-white/[0.07] px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/5"
                  @click="closeEditUserModal"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  :disabled="isSavingUserEdit"
                  class="rounded-xl bg-[#BEF264] px-5 py-2 text-xs font-bold text-black transition hover:bg-[#a6df00] shadow-[0_0_16px_rgba(190,242,100,0.3)] disabled:opacity-50"
                >
                  {{ isSavingUserEdit ? 'Guardando...' : 'Guardar Cambios' }}
                </button>
              </div>
            </form>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- ====================================================================
         MODAL 3: CONFIRMACIÓN DE ELIMINACIÓN DE USUARIO
         ==================================================================== -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-300 ease-out"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-active-class="transition duration-200 ease-in"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-if="isDeleteConfirmOpen"
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
          @mousedown.self="isDeleteConfirmOpen = false"
        >
          <div class="relative w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#0B0F17] p-5 sm:p-6 shadow-2xl backdrop-blur-xl">
            <div class="flex items-start gap-3">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
                <Trash2 class="h-5 w-5" />
              </div>
              <div>
                <h3 class="text-base font-bold text-white">
                  ¿Eliminar Usuario?
                </h3>
                <p class="mt-1 text-xs text-slate-400 leading-relaxed">
                  ¿Estás seguro de que deseas eliminar a
                  <span class="font-bold text-white">«{{ userToDelete?.name }}»</span>?
                  Esta acción desvinculará al miembro del área y eliminará su registro de Cloud Firestore.
                </p>
              </div>
            </div>

            <div class="mt-5 flex items-center justify-end gap-2.5 pt-3 border-t border-white/[0.07]">
              <button
                type="button"
                class="rounded-xl border border-white/[0.07] px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/5"
                @click="isDeleteConfirmOpen = false"
              >
                Cancelar
              </button>
              <button
                type="button"
                class="rounded-xl bg-rose-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-600 shadow-md shadow-rose-500/20"
                @click="executeDeleteUser"
              >
                Sí, Eliminar
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- ====================================================================
         MODAL 4: CONFIRMACIÓN DE ELIMINACIÓN MÚLTIPLE DE USUARIOS
         ==================================================================== -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-300 ease-out"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-active-class="transition duration-200 ease-in"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-if="isBulkDeleteConfirmOpen"
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
          @mousedown.self="isBulkDeleteConfirmOpen = false"
        >
          <div class="relative w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#0B0F17] p-5 sm:p-6 shadow-2xl backdrop-blur-xl">
            <div class="flex items-start gap-3">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
                <Trash2 class="h-5 w-5" />
              </div>
              <div>
                <h3 class="text-base font-bold text-white">
                  ¿Eliminar {{ selectedUserIds.length }} {{ selectedUserIds.length === 1 ? 'Usuario' : 'Usuarios' }}?
                </h3>
                <p class="mt-1 text-xs text-slate-400 leading-relaxed">
                  ¿Estás seguro de que deseas eliminar permanentemente a los
                  <span class="font-bold text-white">{{ selectedUserIds.length }} usuarios seleccionados</span>?
                  Esta acción desvinculará a los miembros de sus células y eliminará sus registros de Cloud Firestore.
                </p>
              </div>
            </div>

            <div class="mt-5 flex items-center justify-end gap-2.5 pt-3 border-t border-white/[0.07]">
              <button
                type="button"
                :disabled="isDeletingUsers"
                class="rounded-xl border border-white/[0.07] px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/5 disabled:opacity-50"
                @click="isBulkDeleteConfirmOpen = false"
              >
                Cancelar
              </button>
              <button
                type="button"
                :disabled="isDeletingUsers"
                class="rounded-xl bg-rose-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-600 shadow-md shadow-rose-500/20 disabled:opacity-50"
                @click="executeDeleteSelectedUsers"
              >
                {{ isDeletingUsers ? 'Eliminando...' : `Sí, Eliminar (${selectedUserIds.length})` }}
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- ====================================================================
         MODAL DE ALERTAS Y FEEDBACK DEL SISTEMA (AreaAlertModal)
         ==================================================================== -->
    <AreaAlertModal
      v-model:open="alertModalState.open"
      :title="alertModalState.title"
      :message="alertModalState.message"
      :type="alertModalState.type"
    />
    </template>
  </MainLayout>
</template>
