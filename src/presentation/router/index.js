/**
 * ============================================================================
 * Enrutador Centralizado de la Aplicación
 * Capa: Presentation / Router
 * Descripción:
 *   Define las rutas principales del sistema:
 *     - Raíz ('/'): Portal Corporativo Único (`CorporateAuthView.vue`)
 *     - Nivel 1: Portafolio / Dashboard ('/dashboard')
 *     - Nivel 2: Sprints del Producto ('/proyecto/:productId/sprints')
 *     - Nivel 3: Métricas y KPIs del Sprint ('/proyecto/:productId/sprints/:sprintId')
 *     - Módulos de Personal ('/users') y Usuarios Registrados con PIN ('/registered-users')
 * ============================================================================
 */

import { createRouter, createWebHistory } from 'vue-router'
import CorporateAuthView from '../views/CorporateAuthView.vue'
import DashboardView from '../views/DashboardView.vue'
import { useAuthStore } from '../../state/useAuthStore.js'

const routes = [
  {
    // Ruta raíz única: Portal de Autenticación y Registro Corporativo (@epicapp.io)
    path: '/',
    name: 'corporate-auth',
    component: CorporateAuthView,
    meta: {
      title: 'Acceso Corporativo',
      fullScreen: true,
      requiresAuth: false
    }
  },
  {
    // Alias compatible para enlaces previos hacia '/auth'
    path: '/auth',
    redirect: '/'
  },
  {
    // Nivel 1: Vista principal del panel de gestión de métricas y portafolio
    path: '/dashboard',
    name: 'dashboard',
    component: DashboardView,
    meta: {
      title: 'Dashboard',
      fullScreen: false,
      requiresAuth: true
    }
  },
  {
    // Módulo de Gestión de Usuarios y Asignación de Roles
    path: '/users',
    name: 'users',
    component: () => import('../views/UsersView.vue'),
    meta: {
      title: 'Gestión de Usuarios',
      fullScreen: false,
      requiresAuth: true
    }
  },
  {
    // Estudio Ejecutivo de Creación y Gestión de KPIs por Sección
    path: '/crear-kpi',
    name: 'create-kpi',
    component: () => import('../views/CreateKpiView.vue'),
    meta: {
      title: 'Crear KPI',
      fullScreen: false,
      requiresAuth: true
    }
  },
  {
    // Padrón Corporativo de Usuarios Registrados (@epicapp.io) protegido con PIN
    path: '/registered-users',
    name: 'registered-users',
    component: () => import('../components/RegisteredUsersView.vue'),
    meta: {
      title: 'Usuarios Registrados',
      fullScreen: false,
      requiresAuth: true
    }
  },
  {
    // Nivel 2: Gestión de Sprints por Producto del Portafolio
    path: '/proyecto/:productId/sprints',
    name: 'product-sprints',
    component: () => import('../views/ProductSprintsView.vue'),
    meta: {
      title: 'Sprints del Proyecto',
      fullScreen: false,
      requiresAuth: true
    }
  },
  {
    // Nivel 3: Dashboard de Métricas y KPIs del Sprint
    path: '/proyecto/:productId/sprints/:sprintId',
    name: 'sprint-metrics',
    component: () => import('../views/SprintMetricsView.vue'),
    meta: {
      title: 'Métricas del Sprint',
      fullScreen: false,
      requiresAuth: true
    }
  }
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes
})

// Actualiza dinámicamente el título de la pestaña del navegador en cada navegación
router.afterEach((to) => {
  document.title = to.meta?.title
    ? `${to.meta.title} | EPIC`
    : 'EPIC | Gestión de Métricas'
})

/**
 * Detecta si la página se cargó por un refresco (F5 / Ctrl+R / botón recargar).
 * Solo se evalúa en la PRIMERA navegación de la sesión del navegador.
 */
function detectPageReload() {
  try {
    const navEntry = performance.getEntriesByType('navigation')[0]
    if (navEntry) return navEntry.type === 'reload'
    return performance.navigation?.type === 1
  } catch {
    return false
  }
}

let isInitialNavigation = true
const pageWasReloaded = detectPageReload()

/**
 * Guard global de navegación y autenticación corporativa:
 *   - Protege rutas internas (`meta.requiresAuth`) redirigiendo a `'/'` (`CorporateAuthView`)
 *     si no existe sesión corporativa activa.
 *   - Si el usuario ya cuenta con sesión activa e ingresa a `'/'`, lo conduce directo
 *     a `'/dashboard'`.
 *   - Al REFRESCAR el navegador en cualquier pantalla interna (Sprints, Métricas,
 *     Usuarios, Áreas, etc.) siempre vuelve al home del sistema: Portafolios (`/dashboard`).
 */
router.beforeEach(async (to, from, next) => {
  const authStore = useAuthStore()

  const isFirstNavigation = isInitialNavigation
  isInitialNavigation = false

  if (authStore.isAuthenticated) {
    await authStore.verifyPersistedCorporateSession()
  }

  if (to.meta?.requiresAuth && !authStore.isAuthenticated) {
    return next({
      name: 'corporate-auth',
      query: { redirect: to.fullPath },
      replace: true
    })
  }

  if (to.name === 'corporate-auth' && authStore.isAuthenticated) {
    return next({ name: 'dashboard', replace: true })
  }

  if (
    isFirstNavigation &&
    pageWasReloaded &&
    authStore.isAuthenticated &&
    to.meta?.requiresAuth &&
    to.fullPath !== '/dashboard'
  ) {
    return next({ path: '/dashboard', replace: true })
  }

  next()
})

export default router
