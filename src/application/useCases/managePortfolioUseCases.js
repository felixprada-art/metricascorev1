/**
 * ============================================================================
 * Casos de Uso de Mutación: managePortfolioUseCases.js
 * Capa: Application / UseCases
 * Descripción:
 *   Casos de uso asíncronos para crear, actualizar, reordenar (`sortIndex`) y
 *   eliminar proyectos directamente en Cloud Firestore.
 * ============================================================================
 */

import {
  createPortfolioProject,
  sortPortfolioProjects
} from '../../domain/entities/Portfolio.js'
import { FirestorePortfolioRepository } from '../../infrastructure/firebase/FirestorePortfolioRepository.js'

export async function createPortfolioProjectUseCase(
  payload,
  repository = new FirestorePortfolioRepository()
) {
  const entity = createPortfolioProject(payload)
  const saved = await repository.createDashboardProject(entity)
  return createPortfolioProject(saved)
}

export async function updatePortfolioProjectUseCase(
  payload,
  repository = new FirestorePortfolioRepository()
) {
  if (!payload?.id) {
    throw new Error('Se requiere el identificador del proyecto para actualizarlo.')
  }

  const entity = createPortfolioProject(payload)
  const updated = await repository.updateDashboardProject(entity.id, entity)
  return createPortfolioProject(updated)
}

export async function reorderPortfolioProjectsUseCase(
  orderedProjects = [],
  repository = new FirestorePortfolioRepository()
) {
  const indexedEntities = orderedProjects.map((project, index) =>
    createPortfolioProject({
      ...project,
      sortIndex: index
    })
  )

  await repository.updateProjectsSortOrder(indexedEntities)
  return sortPortfolioProjects(indexedEntities)
}

export async function updatePortfolioHeaderUseCase(
  headerPayload,
  repository = new FirestorePortfolioRepository()
) {
  const cleanTitle = String(headerPayload?.title ?? '').trim()
  if (!cleanTitle) {
    throw new Error('El título del portafolio no puede estar vacío.')
  }

  return repository.saveDashboardHeader({
    ...headerPayload,
    title: cleanTitle
  })
}

export async function deletePortfolioProjectUseCase(
  projectId,
  adminOverride = false,
  repository = new FirestorePortfolioRepository()
) {
  const cleanId = String(projectId ?? '').trim()
  if (!cleanId) {
    throw new Error('Se requiere el identificador del proyecto para eliminarlo.')
  }

  return repository.deleteDashboardProject(cleanId, adminOverride)
}
