import { describe, expect, it } from 'vitest'
import {
  filterInspectorAppointments,
  getInspectorAppointmentDateRange,
  getInspectorCoordinationCounts,
  getInspectorSignatureCandidates,
  getLatestInspectionAppointment,
} from './inspectionCoordination.js'

describe('coordination du tableau de bord inspecteur', () => {
  it('compte les PME à planifier une seule fois et sépare chaque statut de rendez-vous', () => {
    const pmes = [
      { id: 1, authorizationStatus: 'EN_ATTENTE_INSPECTION' },
      { id: 2, authorizationStatus: 'EN_ATTENTE_INSPECTION' },
      { id: 3, authorizationStatus: 'EN_ETUDE_ADMINISTRATIVE' },
    ]
    const appointments = [
      { id: 10, pmeId: 1, scheduledAt: '2026-12-17T10:00:00Z', status: 'PLANIFIEE' },
      { id: 11, pmeId: 1, status: 'ANNULEE' },
      { id: 12, pmeId: 3, scheduledAt: '2026-12-18T10:00:00Z', status: 'VALIDEE' },
      { id: 13, pmeId: 3, status: 'EFFECTUEE' },
      { id: 14, pmeId: 3, status: 'REPORTEE' },
    ]

    expect(getInspectorCoordinationCounts(pmes, appointments, new Date('2026-12-16T08:00:00Z'))).toEqual({
      pending: 2,
      toSchedule: 1,
      scheduled: 1,
      upcoming: 2,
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

  it('filtre les rendez-vous par référence, localisation, statut et inspecteur sans doublons', () => {
    const appointments = [
      { id: 1, pmeId: 7, scheduledAt: '2026-12-16T08:00:00Z', location: 'Site A', inspectorName: 'IYELI MAMBE JUNOIR', inspectorId: 'm', status: 'PLANIFIEE' },
      { id: 1, pmeId: 7, scheduledAt: '2026-12-16T08:00:00Z', location: 'Site A', inspectorName: 'IYELI MAMBE JUNOIR', inspectorId: 'm', status: 'PLANIFIEE' },
      { id: 2, pmeId: 8, scheduledAt: '2026-12-17T08:00:00Z', location: 'Site B', inspectorName: 'Bembo', inspectorId: 'b', status: 'VALIDEE' },
    ]
    const options = {
      pmes: [
        { id: 7, nom: 'Entreprise A', communes: 'Gombe' },
        { id: 8, nom: 'Entreprise B', communes: 'Limete' },
      ],
      dossierReferences: { 7: 'DOS-007', 8: 'DOS-008' },
      search: 'dos-007',
      commune: 'gombe',
      status: 'PLANIFIEE',
      inspectorId: 'm',
      now: new Date('2026-12-16T08:00:00Z'),
    }

    expect(filterInspectorAppointments(appointments, options).map(appointment => appointment.id)).toEqual([1])
    expect(filterInspectorAppointments(appointments, {
      ...options,
      inspectorId: 'IYELI MAMBE JUNIOR',
      search: '',
      commune: '',
      status: 'TOUS',
    }).map(appointment => appointment.id)).toEqual([1])
  })

  it('calcule les périodes de la semaine et du mois dans le fuseau de Kinshasa', () => {
    const now = new Date('2026-12-16T08:00:00Z')

    expect(getInspectorAppointmentDateRange('WEEK', now)).toEqual({ from: '2026-12-14', to: '2026-12-20' })
    expect(getInspectorAppointmentDateRange('MONTH', now)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  })

  it('ne propose à la signature que la dernière inspection conforme de l’inspecteur', () => {
    const pmes = [
      { id: 1, authorizationStatus: 'EN_ATTENTE_INSPECTION' },
      { id: 2, authorizationStatus: 'EN_ATTENTE_INSPECTION' },
      { id: 3, authorizationStatus: 'EN_ATTENTE_SIGNATURE' },
      { id: 4, authorizationStatus: 'EN_ATTENTE_INSPECTION' },
    ]
    const appointments = [
      { id: 11, pmeId: 1, inspectorId: 'inspecteur-a', status: 'EFFECTUEE' },
      { id: 12, pmeId: 2, inspectorId: 'inspecteur-b', status: 'EFFECTUEE' },
      { id: 13, pmeId: 3, inspectorId: 'inspecteur-a', status: 'EFFECTUEE' },
      { id: 14, pmeId: 4, inspectorId: 'inspecteur-a', status: 'EFFECTUEE' },
    ]
    const reports = [
      { id: 101, pmeId: 1, appointmentId: 11, inspectorId: 'inspecteur-a', result: 'CONFORME', date: '2026-12-10', visitedAt: '2026-12-10T09:00:00Z', inspectorName: 'Agent A', observations: 'Visite concluante', createdAt: '2026-12-10T10:00:00Z' },
      { id: 102, pmeId: 2, appointmentId: 12, inspectorId: 'inspecteur-b', result: 'CONFORME', date: '2026-12-11', visitedAt: '2026-12-11T09:00:00Z', inspectorName: 'Agent B', observations: 'Visite concluante', createdAt: '2026-12-11T10:00:00Z' },
      { id: 103, pmeId: 3, appointmentId: 13, inspectorId: 'inspecteur-a', result: 'CONFORME', date: '2026-12-12', visitedAt: '2026-12-12T09:00:00Z', inspectorName: 'Agent A', observations: 'Visite concluante', createdAt: '2026-12-12T10:00:00Z' },
      { id: 104, pmeId: 4, appointmentId: 14, inspectorId: 'inspecteur-a', result: 'CONFORME', date: '2026-12-12', visitedAt: '2026-12-12T09:00:00Z', inspectorName: 'Agent A', observations: 'Visite concluante', createdAt: '2026-12-12T10:00:00Z' },
      { id: 105, pmeId: 4, appointmentId: 14, inspectorId: 'inspecteur-a', result: 'NON_CONFORME', date: '2026-12-13', visitedAt: '2026-12-13T09:00:00Z', inspectorName: 'Agent A', observations: 'Nouvelle visite non concluante', createdAt: '2026-12-13T10:00:00Z' },
    ]

    expect(getInspectorSignatureCandidates(pmes, appointments, reports, 'inspecteur-a')).toEqual([
      { pme: pmes[0], appointment: appointments[0], report: reports[0] },
    ])
  })
})
