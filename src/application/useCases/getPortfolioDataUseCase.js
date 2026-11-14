/**
 * ============================================================================
 * Caso de Uso: getPortfolioDataUseCase.js
 * Capa: Application / UseCases
 * Descripción:
 *   Obtiene los proyectos y KPIs directamente desde Cloud Firestore, aplica
 *   las reglas de dominio y retorna los proyectos ordenados según `sortIndex`
 *   o la secuencia lógica corporativa por defecto.
 * ============================================================================
 */

import {
  createPortfolioProject,
  createPortfolioKpi,
  sortPortfolioProjects,
  normalizeProjectSemanticKey
} from '../../domain/entities/Portfolio.js'
import { FirestorePortfolioRepository } from '../../infrastructure/firebase/FirestorePortfolioRepository.js'

export async function getPortfolioDataUseCase(
  repository = new FirestorePortfolioRepository()
) {
  const [rawProjects, rawKpis, rawHeader] = await Promise.all([
    repository.getDashboardProjects(),
    repository.getDashboardKPIs(),
    repository.getDashboardHeader()
  ])

  const normalizedProjects = rawProjects
    .filter((item) => Boolean(item?.name))
    .map((item) => createPortfolioProject(item))

  // Deduplicación defensiva por clave semántica (evita que se muestren proyectos duplicados)
  const seenKeys = new Set()
  const uniqueProjects = []
  for (const item of normalizedProjects) {
    const key = normalizeProjectSemanticKey(item.name)
    if (!seenKeys.has(key)) {
      seenKeys.add(key)
      uniqueProjects.push(item)
    }
  }

  const projects = sortPortfolioProjects(uniqueProjects)

  const kpis = rawKpis
    .map((item) => createPortfolioKpi(item))
    .sort((a, b) => a.order - b.order)

  return {
    projects,
    kpis,
    header: rawHeader
  }
}
