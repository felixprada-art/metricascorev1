import test from 'node:test'
import assert from 'node:assert/strict'

import {
  formatCleanSprintTitle,
  resolveSprintExecutiveCutBadge,
  resolveSprintIdentifierBadgeData,
  resolveSprintCsvBadgeData,
  buildSprintIdentitySignature,
  groupSprintsByParity
} from '../src/application/utils/sprintTitleFormatter.js'

test('formatCleanSprintTitle limpia sufijos crípticos [S6-AW · 17C · VISTA], rangos de fecha y modos CSV', () => {
  assert.equal(
    formatCleanSprintTitle('Sprint 6 – App Web [S6-AW · 17C · VISTA]', true),
    'Sprint 6 – App Web'
  )
  assert.equal(
    formatCleanSprintTitle('Sprint 6 (09/11 al 20/11) – App Web [S6-AW · 46C · BASE]', true),
    'Sprint 6 – App Web'
  )
  assert.equal(
    formatCleanSprintTitle('Sprint 4 – App Web — SOLO COLUMNAS VISIBLES (2)', true),
    'Sprint 4 – App Web'
  )
})

test('resolveSprintExecutiveCutBadge y resolveSprintCsvBadgeData generan etiquetas ejecutivas legibles sin corchetes', () => {
  const vistaSprint = {
    id: 'sp-6-vis',
    productId: '004',
    name: 'Sprint 6 – App Web [S6-AW · 17C · VISTA]',
    hasCsvDataset: true,
    csvExportType: 'SOLO_VISIBLES',
    csvColumnCount: 17
  }

  const baseSprint = {
    id: 'sp-6-all',
    productId: '004',
    name: 'Sprint 6 – App Web [S6-AW · 46C · BASE]',
    hasCsvDataset: true,
    csvExportType: 'TODAS_LAS_COLUMNAS',
    csvColumnCount: 46
  }

  const manualSprint = {
    id: 'sp-7-manual',
    productId: '004',
    name: 'Sprint 7 – App Web',
    hasCsvDataset: false
  }

  const execVista = resolveSprintExecutiveCutBadge({ sprint: vistaSprint, areaName: 'App Web' })
  const execBase = resolveSprintExecutiveCutBadge({ sprint: baseSprint, areaName: 'App Web' })
  const execManual = resolveSprintExecutiveCutBadge({ sprint: manualSprint, areaName: 'App Web' })

  assert.equal(execVista.isAllColumns, false)
  assert.equal(execVista.variant, 'summary')
  assert.equal(execVista.label, 'Exportación Resumida (ClickUp)')
  assert.equal(execVista.label.includes('['), false)

  assert.equal(execBase.isAllColumns, true)
  assert.equal(execBase.variant, 'complete')
  assert.equal(execBase.label, 'Exportación Completa (ClickUp)')
  assert.equal(execBase.label.includes('['), false)

  assert.equal(
    resolveSprintIdentifierBadgeData({ exportType: 'BASE', columnCount: 46 }).label,
    'Exportación Completa (ClickUp)'
  )
  assert.equal(
    resolveSprintIdentifierBadgeData({ exportType: 'VISTA', columnCount: 17 }).label,
    'Exportación Resumida (ClickUp)'
  )
  assert.equal(execManual, null)

  // Píldora superior de esquema CSV
  const pillVista = resolveSprintCsvBadgeData({ sprint: vistaSprint })
  const pillBase = resolveSprintCsvBadgeData({ sprint: baseSprint })
  const pillManual = resolveSprintCsvBadgeData({ sprint: manualSprint })

  assert.equal(pillVista.isAllColumns, false)
  assert.equal(pillVista.label, 'CSV Vista Activa · 17 columnas')

  assert.equal(pillBase.isAllColumns, true)
  assert.equal(pillBase.label, 'CSV Completo · 46 columnas')

  assert.equal(pillManual, null)

  // Respeto absoluto al hotfix 0862b9d: firmas de identidad siguen diferenciando ambos cortes
  assert.notEqual(
    buildSprintIdentitySignature({ sprint: vistaSprint }),
    buildSprintIdentitySignature({ sprint: baseSprint })
  )
})

test('groupSprintsByParity agrupa cortes hermanos estrictamente de 2 en 2 (PAR 1, PAR 2...) con Exportación Resumida arriba y Exportación Completa abajo', () => {
  const sprintsList = [
    // Cargado primero el corte completo (abajo dentro del par esperado)
    {
      id: 'sprint-6-complete',
      productId: '004',
      name: 'Sprint 6 - App Web [S6-AW · 46C · BASE]',
      startDate: '09/11/2026',
      endDate: '20/11/2026',
      hasCsvDataset: true,
      csvExportType: 'TODAS_LAS_COLUMNAS',
      csvColumnCount: 46
    },
    // Sprint individual con un único corte CSV (no debe envolverse en GRUPO PARIDAD)
    {
      id: 'sprint-5-single',
      productId: '004',
      name: 'Sprint 5 – App Web',
      startDate: '26/10/2026',
      endDate: '06/11/2026',
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 15
    },
    // Corte resumido hermano de Sprint 6 incluso si no estaba adyacente originalmente
    {
      id: 'sprint-6-summary',
      productId: '004',
      name: 'Sprint 6 – App Web [S6-AW · 17C · VISTA]',
      startDate: '09/11/2026',
      endDate: '20/11/2026',
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 17
    }
  ]

  const grouped = groupSprintsByParity(sprintsList)
  assert.equal(grouped.length, 2)

  // Grupo 1: Par de Sprint 6
  const groupSprint6 = grouped[0]
  assert.equal(groupSprint6.isParityGroup, true)
  assert.equal(groupSprint6.cutsCount, 2)
  assert.equal(groupSprint6.headerSuffixText, 'SPRINT 6 – APP WEB (2 CORTES)')
  // Orden consistente: 1ro Exportación Resumida arriba, 2do Exportación Completa abajo
  assert.deepEqual(
    groupSprint6.sprints.map((s) => s.id),
    ['sprint-6-summary', 'sprint-6-complete']
  )

  // Grupo 2: Sprint 5 individual (fallback limpio sin contenedor falso de 2 cortes)
  const groupSprint5 = grouped[1]
  assert.equal(groupSprint5.isParityGroup, false)
  assert.equal(groupSprint5.cutsCount, 1)
  assert.deepEqual(
    groupSprint5.sprints.map((s) => s.id),
    ['sprint-5-single']
  )

  // Escenario de 4 cortes con el mismo nombre limpio + 1 corte suelto => partición estricta 2 + 2 + 1
  const fourPlusOneSameSprint = [
    {
      id: 's10-all-1',
      productId: '001',
      name: 'Sprint 10 – Backend Core [S10-BC · 42C · BASE]',
      hasCsvDataset: true,
      csvExportType: 'TODAS_LAS_COLUMNAS',
      csvColumnCount: 42
    },
    {
      id: 's10-vis-1',
      productId: '001',
      name: 'Sprint 10 – Backend Core [S10-BC · 15C · VISTA]',
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 15
    },
    {
      id: 's10-vis-2',
      productId: '001',
      name: 'Sprint 10 – Backend Core (2)',
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 15
    },
    {
      id: 's10-all-2',
      productId: '001',
      name: 'Sprint 10 – Backend Core',
      hasCsvDataset: true,
      csvExportType: 'TODAS_LAS_COLUMNAS',
      csvColumnCount: 46
    },
    {
      id: 's10-vis-orphan',
      productId: '001',
      name: 'Sprint 10 – Backend Core',
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 17
    }
  ]

  const partitioned = groupSprintsByParity(fourPlusOneSameSprint)
  assert.equal(partitioned.length, 3)

  assert.equal(partitioned[0].isParityGroup, true)
  assert.equal(partitioned[0].sprints.length, 2)
  assert.deepEqual(
    partitioned[0].sprints.map((s) => s.id),
    ['s10-vis-1', 's10-all-1']
  )
  assert.equal(partitioned[0].headerSuffixText, 'SPRINT 10 – BACKEND CORE (2 CORTES · PAR 1)')

  assert.equal(partitioned[1].isParityGroup, true)
  assert.equal(partitioned[1].sprints.length, 2)
  assert.deepEqual(
    partitioned[1].sprints.map((s) => s.id),
    ['s10-vis-2', 's10-all-2']
  )
  assert.equal(partitioned[1].headerSuffixText, 'SPRINT 10 – BACKEND CORE (2 CORTES · PAR 2)')

  assert.equal(partitioned[2].isParityGroup, false)
  assert.equal(partitioned[2].sprints.length, 1)
  assert.deepEqual(
    partitioned[2].sprints.map((s) => s.id),
    ['s10-vis-orphan']
  )
})

test('groupSprintsByParity respeta el orden manual Drag & Drop (sortIndex) entre secciones de 2 en 2 y permite reordenar bloques en todos los squads', () => {
  // Simular tarjetas reordenadas manualmente entre PAR 1 y PAR 2 mediante Drag & Drop (sortIndex asignado)
  const reorderedSameSprint = [
    {
      id: 's10-vis-1',
      productId: '004',
      name: 'Sprint 10 – App Web',
      sortIndex: 0,
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 17
    },
    {
      id: 's10-vis-2',
      productId: '004',
      name: 'Sprint 10 – App Web',
      sortIndex: 1,
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 17
    },
    {
      id: 's10-all-1',
      productId: '004',
      name: 'Sprint 10 – App Web',
      sortIndex: 2,
      hasCsvDataset: true,
      csvExportType: 'TODAS_LAS_COLUMNAS',
      csvColumnCount: 46
    },
    {
      id: 's10-all-2',
      productId: '004',
      name: 'Sprint 10 – App Web',
      sortIndex: 3,
      hasCsvDataset: true,
      csvExportType: 'TODAS_LAS_COLUMNAS',
      csvColumnCount: 46
    }
  ]

  const groupedManual = groupSprintsByParity(reorderedSameSprint)
  assert.equal(groupedManual.length, 2)
  assert.deepEqual(
    groupedManual[0].sprints.map((s) => s.id),
    ['s10-vis-1', 's10-vis-2'],
    'NO debe hacer snap-back cuando el usuario intercambia tarjetas entre PAR 1 y PAR 2'
  )
  assert.deepEqual(
    groupedManual[1].sprints.map((s) => s.id),
    ['s10-all-1', 's10-all-2']
  )
  assert.equal(groupedManual[0].headerSuffixText, 'SPRINT 10 – APP WEB (2 CORTES · PAR 1)')
  assert.equal(groupedManual[1].headerSuffixText, 'SPRINT 10 – APP WEB (2 CORTES · PAR 2)')

  // Simular mover un bloque completo GRUPO PARIDAD (PAR 2 antes de PAR 1 o Sprint 9 antes de Sprint 10)
  const movedGroupAcrossSprints = [
    {
      id: 's9-vis',
      productId: '002',
      name: 'Sprint 9 – Blockchain',
      sortIndex: 0,
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 15
    },
    {
      id: 's9-all',
      productId: '002',
      name: 'Sprint 9 – Blockchain',
      sortIndex: 1,
      hasCsvDataset: true,
      csvExportType: 'TODAS_LAS_COLUMNAS',
      csvColumnCount: 42
    },
    {
      id: 's10-all',
      productId: '002',
      name: 'Sprint 10 – Blockchain',
      sortIndex: 2,
      hasCsvDataset: true,
      csvExportType: 'TODAS_LAS_COLUMNAS',
      csvColumnCount: 42
    },
    {
      id: 's10-vis',
      productId: '002',
      name: 'Sprint 10 – Blockchain',
      sortIndex: 3,
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 15
    }
  ]

  const groupedCross = groupSprintsByParity(movedGroupAcrossSprints)
  assert.equal(groupedCross.length, 2)
  assert.deepEqual(groupedCross[0].sprints.map((s) => s.id), ['s9-vis', 's9-all'])
  assert.deepEqual(groupedCross[1].sprints.map((s) => s.id), ['s10-all', 's10-vis'])

  // Incluso si se mezclan sprints con distinto título mediante Drag & Drop o sortIndex heredado,
  // NUNCA debe romper los grupos poniéndolos de 1 en 1: se mantienen estrictamente de 2 en 2.
  const mixedCrossSprintOrder = [
    {
      id: 's10-vis',
      productId: '001',
      name: 'Sprint 10 – Backend Core',
      sortIndex: 0,
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 15
    },
    {
      id: 's9-vis',
      productId: '001',
      name: 'Sprint 9 – Backend Core',
      sortIndex: 1,
      hasCsvDataset: true,
      csvExportType: 'SOLO_VISIBLES',
      csvColumnCount: 15
    },
    {
      id: 's10-all',
      productId: '001',
      name: 'Sprint 10 – Backend Core',
      sortIndex: 2,
      hasCsvDataset: true,
      csvExportType: 'TODAS_LAS_COLUMNAS',
      csvColumnCount: 46
    },
    {
      id: 's9-all',
      productId: '001',
      name: 'Sprint 9 – Backend Core',
      sortIndex: 3,
      hasCsvDataset: true,
      csvExportType: 'TODAS_LAS_COLUMNAS',
      csvColumnCount: 46
    }
  ]

  // 1) Con ignoreSortIndex: true (estado inicial limpio antes de Drag & Drop), re-empareja de 2 en 2 por Sprint
  const healedPairs = groupSprintsByParity(mixedCrossSprintOrder, { ignoreSortIndex: true })
  assert.equal(healedPairs.length, 2)
  assert.equal(healedPairs[0].isParityGroup, true)
  assert.deepEqual(healedPairs[0].sprints.map((s) => s.id), ['s10-vis', 's10-all'])
  assert.equal(healedPairs[1].isParityGroup, true)
  assert.deepEqual(healedPairs[1].sprints.map((s) => s.id), ['s9-vis', 's9-all'])

  // 2) Con manualBlocks explícitos tras intercambiar tarjetas entre bloques de 2 en 2, mantiene 2 en 2 sin caer a 1 en 1
  const swappedManualBlocks = groupSprintsByParity(mixedCrossSprintOrder, {
    manualBlocks: [
      ['s10-vis', 's9-all'],
      ['s9-vis', 's10-all']
    ]
  })
  assert.equal(swappedManualBlocks.length, 2)
  assert.equal(swappedManualBlocks[0].isParityGroup, true)
  assert.equal(swappedManualBlocks[0].cutsCount, 2)
  assert.deepEqual(swappedManualBlocks[0].sprints.map((s) => s.id), ['s10-vis', 's9-all'])
  assert.equal(swappedManualBlocks[1].isParityGroup, true)
  assert.equal(swappedManualBlocks[1].cutsCount, 2)
  assert.deepEqual(swappedManualBlocks[1].sprints.map((s) => s.id), ['s9-vis', 's10-all'])
})
