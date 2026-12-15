import { describe, expect, it } from 'vitest'
import { getInspectorCoordinationCounts, getLatestInspectionAppointment } from './inspectionCoordination.js'

describe('coordination du tableau de bord inspecteur', () => {
  it('compte les PME à planifier une seule fois et sépare chaque statut de rendez-vous', () => {
    const pmes = [
      { id: 1, authorizationStatus: 'EN_ATTENTE_INSPECTION' },
      { id: 2, authorizationStatus: 'EN_ATTENTE_INSPECTION' },
      { id: 3, authorizationStatus: 'EN_ETUDE_ADMINISTRATIVE' },
    ]
    const appointments = [
      { id: 10, pmeId: 1, status: 'PLANIFIEE' },
      { id: 11, pmeId: 1, status: 'ANNULEE' },
      { id: 12, pmeId: 3, status: 'VALIDEE' },
      { id: 13, pmeId: 3, status: 'EFFECTUEE' },
      { id: 14, pmeId: 3, status: 'REPORTEE' },
    ]

    expect(getInspectorCoordinationCounts(pmes, appointments)).toEqual({
      pending: 2,
      toSchedule: 1,
      scheduled: 1,
      confirmed: 1,
      toPerform: 3,
      completed: 1,
      postponed: 1,
      cancelled: 1,
    })
  })

  it('retourne le rendez-vous le plus récemment créé pour la PME', () => {
    const appointments = [
      { id: 12, pmeId: 9, createdAt: '2026-12-10T10:00:00Z' },
      { id: 14, pmeId: '9', createdAt: '2026-12-11T10:00:00Z' },
      { id: 15, pmeId: 3, createdAt: '2026-12-12T10:00:00Z' },
    ]

    expect(getLatestInspectionAppointment(appointments, 9)).toBe(appointments[1])
  })
})
