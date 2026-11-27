import test from 'node:test'
import assert from 'node:assert/strict'
import {
  enrichRowsWithHierarchy,
  normalizeSprintIdentifier,
} from '../src/domain/schema/taskHierarchy.js'
import {
  CSV_EXPORT_MODES,
  analyzeCsvPreIngestion,
  buildCanonicalHomologatedSprintName,
} from '../src/infrastructure/csv/csvIngestionValidator.js'
import { parseAndPruneCsv } from '../src/infrastructure/csv/CsvIngestionAdapter.js'

test('normalizeSprintIdentifier homologa variantes con squad o guiones sin confundir fechas ni años', () => {
  assert.equal(
    normalizeSprintIdentifier('Sprint Blockchain - 11 (16/11 - 27/11)'),
    'sprint-11'
  )
  assert.equal(
    normalizeSprintIdentifier('Sprint - 11 - Blockchain (16 Nov – 27 Nov)'),
    'sprint-11'
  )
  assert.equal(
    normalizeSprintIdentifier('Sprint 10 – Blockchain (16 Nov – 20 Nov)'),
    'sprint-10'
  )
  assert.equal(
    normalizeSprintIdentifier('Sprint App Mobile 9 (11/16-11/27)'),
    'sprint-9'
  )
  assert.equal(
    normalizeSprintIdentifier('Sprint Blockchain (16/11 - 27/11)'),
    'sprint blockchain (16/11 - 27/11)'
  )
  assert.equal(
    normalizeSprintIdentifier('Sprint Q4 2026'),
    'sprint q4 2026'
  )
})

test('buildCanonicalHomologatedSprintName unifica Sprint - 11 y Sprint Blockchain - 11 sin doble guión', () => {
  const fromHyphen = buildCanonicalHomologatedSprintName({
    rawSprintText: 'Sprint - 11 (16/11 - 27/11)',
    fileName: '2026-11-27T15_54_15.188Z Epic - Desarrollo De Software - Sprint Blockchain.csv',
    areaName: 'Blockchain',
    startIso: '2026-11-16',
    endIso: '2026-11-27',
    exportType: CSV_EXPORT_MODES.VISIBLE_COLUMNS,
  })
  const fromSquadInline = buildCanonicalHomologatedSprintName({
    rawSprintText: 'Sprint Blockchain - 11 (16/11 - 27/11)',
    fileName: '2026-11-27T15_54_15.188Z Epic - Desarrollo De Software - Sprint Blockchain.csv',
    areaName: 'Blockchain',
    startIso: '2026-11-16',
    endIso: '2026-11-27',
    exportType: CSV_EXPORT_MODES.VISIBLE_COLUMNS,
  })

  assert.equal(
    fromHyphen,
    'Sprint 11 – Blockchain (16 Nov – 27 Nov) — SOLO COLUMNAS VISIBLES'
  )
  assert.equal(
    fromSquadInline,
    'Sprint 11 – Blockchain (16 Nov – 27 Nov) — SOLO COLUMNAS VISIBLES'
  )
})

test('Lote de 2 Sprints distintos (Sprint Blockchain - 11 y Sprint 10) pasa pre-validación e ingesta completa sin descartar filas', () => {
  const csvSprint11 = [
    'Task ID,Task Name,Status,Priority,Task Type,Assignee,Sprints,Parent ID,Complejidad (drop down),Aprobador MR (users),Start Date,Fecha de Fin (DES) (date),Folder,List,Space',
    'ep11a,Epica Smart Contracts,en progreso,high,Epic,"[Heyzel M.]","[Sprint Blockchain - 11 (16/11 - 27/11)]","",3,"[]",2026-11-16,2026-11-27,Desarrollo De Software,Sprint Blockchain,Epic',
    't11a,Implementar contrato staking,aprobado,normal,Task,"[Daniel B.]","[Sprint Blockchain - 11 (16/11 - 27/11)]",ep11a,2,"[Heyzel M.]",2026-11-16,2026-11-20,Desarrollo De Software,Sprint Blockchain,Epic',
    't11b,Pruebas unitarias vault,listo para qa,normal,Task,"[Heyzel M.]","[]",ep11a,1,"[]",2026-11-18,2026-11-25,Desarrollo De Software,Sprint Blockchain,Epic',
  ].join('\n')

  const csvSprint10 = [
    'Task ID,Task Name,Status,Priority,Task Type,Assignee,Sprints,Parent ID,Complejidad (drop down),Aprobador MR (users),Start Date,Fecha de Fin (DES) (date),Folder,List,Space',
    'ep10a,Epica Wallet Core,aprobado,high,Epic,"[Daniel B.]","[Sprint 10 (16/11 - 20/11)]","",3,"[]",2026-11-16,2026-11-20,Desarrollo De Software,Sprint Blockchain,Epic',
    't10a,Integrar firma EIP-712,aprobado,normal,Task,"[Heyzel M.]","[Sprint 10 (16/11 - 20/11)]",ep10a,2,"[Daniel B.]",2026-11-16,2026-11-19,Desarrollo De Software,Sprint Blockchain,Epic',
  ].join('\n')

  const audit11 = analyzeCsvPreIngestion(csvSprint11, {
    fileName: 'sprint11.csv',
    currentSquadId: '002',
    currentSquadName: 'Blockchain',
  })
  const audit10 = analyzeCsvPreIngestion(csvSprint10, {
    fileName: 'sprint10.csv',
    currentSquadId: '002',
    currentSquadName: 'Blockchain',
  })

  assert.equal(audit11.isCorruptBlocked, false)
  assert.equal(audit10.isCorruptBlocked, false)

  // Incluso sin activeSprintHint (usando solo el nombre homologado o con guion), debe reconocer las tareas
  const parsed11 = parseAndPruneCsv(csvSprint11, {
    squadId: '002',
    squadName: 'Blockchain',
    productId: '002',
    sprintName: 'Sprint - 11 - Blockchain (16 Nov – 27 Nov)',
  })
  const parsed10 = parseAndPruneCsv(csvSprint10, {
    squadId: '002',
    squadName: 'Blockchain',
    productId: '002',
    sprintName: 'Sprint 10 – Blockchain (16 Nov – 20 Nov)',
  })

  assert.equal(parsed11.officialSprintRows.length, 3)
  assert.equal(parsed10.officialSprintRows.length, 2)
})

test('CSVs con Sprints vacío ([]) conservan el Sprint inyectado tras enrichRowsWithHierarchy y aceptan nombre custom vía activeSprintHint', () => {
  const csvEmptySprints = [
    'Task ID,Task Name,Status,Task Type,Assignee,Sprints,Parent ID,Folder,List',
    't1,Contrato NFT,en progreso,Task,"[Heyzel M.]","[]","",Desarrollo De Software,Sprint Blockchain',
    't2,Indexador Eventos,aprobado,Task,"[Daniel B.]","[]","",Desarrollo De Software,Sprint Blockchain',
  ].join('\n')

  const parsed = parseAndPruneCsv(csvEmptySprints, {
    squadId: '002',
    squadName: 'Blockchain',
    productId: '002',
    sprintName: 'Mi Nombre Editado En Modal',
    activeSprintHint: 'Sprint Blockchain',
  })

  assert.equal(parsed.officialSprintRows.length, 2)
  assert.equal(parsed.officialSprintRows[0].sprintInherited, true)
  assert.equal(parsed.officialSprintRows[0]['Sprints'], 'Sprint Blockchain')

  const reEnriched = enrichRowsWithHierarchy(parsed.prunedRows, {
    targetSprintName: 'Sprint Blockchain',
    squadId: '002',
    squadName: 'Blockchain',
  })
  assert.equal(
    reEnriched.filter((r) => r.isOfficialSprintTask !== false).length,
    2
  )
})
