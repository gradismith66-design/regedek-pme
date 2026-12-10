import { describe, expect, it } from 'vitest'
import {
  ADMINISTRATIVE_AUTHORIZATION_STATUSES,
  createAdministrativeReportSheets,
  createInspectionReportSheets,
  filterAdministrativePmes,
  getAdministrativeAuthorizationStatus,
  matchesAdministrativeAuthorizationStatus,
} from './administrativeReport.js'

const pme = (id, fields = {}) => ({
  id,
  nom: `PME ${id}`,
  communes: 'Gombe',
  createdAt: '2026-01-15T10:00:00Z',
  dossierStatus: 'DOSSIER_COMPLET',
  authorizationStatus: 'EN_ETUDE_ADMINISTRATIVE',
  authorizationExpiryDate: '',
  ...fields,
})

describe('administrative Excel report data', () => {
  it('covers all requested statuses and identifies expired authorizations', () => {
    expect(ADMINISTRATIVE_AUTHORIZATION_STATUSES.map(status => status.label)).toEqual([
      'Expiré',
      'En étude administrative',
      "En attente d'inspection",
      'En attente de signature',
      'Autorisé',
      'Non conforme',
    ])
    expect(getAdministrativeAuthorizationStatus(pme(1, {
      dossierStatus: 'EN_COURS_DE_VERIFICATION',
    }), '2026-12-03')).toBe('EN_ETUDE_ADMINISTRATIVE')
    expect(getAdministrativeAuthorizationStatus(pme(2, {
      authorizationStatus: 'AUTORISE',
      authorizationExpiryDate: '2026-12-02',
    }), '2026-12-03')).toBe('EXPIRE')
    const expiredAuthorization = pme(3, {
      authorizationStatus: 'AUTORISE',
      authorizationExpiryDate: '2026-12-02',
    })
    expect(matchesAdministrativeAuthorizationStatus(expiredAuthorization, 'EXPIRE', '2026-12-03')).toBe(true)
    expect(matchesAdministrativeAuthorizationStatus(expiredAuthorization, 'AUTORISE', '2026-12-03')).toBe(false)
  })

  it('counts each administrative authorization status independently', () => {
    const records = [
      pme(1, { dossierStatus: 'EN_COURS_DE_VERIFICATION' }),
      pme(2),
      pme(3, { authorizationStatus: 'EN_ATTENTE_INSPECTION' }),
      pme(4, { authorizationStatus: 'EN_ATTENTE_SIGNATURE' }),
      pme(5, { authorizationStatus: 'AUTORISE', authorizationExpiryDate: '2027-01-01' }),
      pme(6, { authorizationStatus: 'NON_CONFORME' }),
      pme(7, { authorizationStatus: 'EXPIRE' }),
      pme(8, { authorizationStatus: 'AUTORISE', authorizationExpiryDate: '2026-01-01' }),
    ]
    const [dashboard, , authorizations] = createAdministrativeReportSheets({
      pmes: records,
      today: '2026-12-03',
    })
    expect(dashboard.rows.slice(2, 8).map(row => row[1])).toEqual([2, 2, 1, 1, 1, 1])
    expect(authorizations.rows.map(row => row[3])).toEqual([
      'Expiré',
      'Expiré',
      'En étude administrative',
      'En étude administrative',
      "En attente d'inspection",
      'En attente de signature',
      'Autorisé',
      'Non conforme',
    ])
  })

  it('filters by commune, administrative status, and inclusive registration dates', () => {
    const records = [
      pme(1, { createdAt: '2026-03-01T10:00:00Z', authorizationStatus: 'AUTORISE' }),
      pme(2, { createdAt: '2026-03-31T10:00:00Z', communes: 'Limete', authorizationStatus: 'AUTORISE' }),
      pme(3, { createdAt: '2026-04-01T10:00:00Z', authorizationStatus: 'NON_CONFORME' }),
    ]
    expect(filterAdministrativePmes(records, {
      commune: 'Gombe',
      authorizationStatus: 'AUTORISE',
      registeredFrom: '2026-03-01',
      registeredTo: '2026-03-31',
      today: '2026-12-03',
    }).map(record => record.id)).toEqual([1])
  })

  it('keeps one row per PME and reports the six independent inspection categories', () => {
    const records = [pme(1), pme(2)]
    const appointments = [
      { id: 11, pmeId: 1, inspectorName: 'Agent A', status: 'PLANIFIEE', scheduledAt: '2026-04-01T09:00:00Z' },
      { id: 12, pmeId: 1, inspectorName: 'Agent A', status: 'EFFECTUEE', scheduledAt: '2026-03-01T09:00:00Z' },
      { id: 13, pmeId: 2, inspectorName: 'Agent B', status: 'REPORTEE', scheduledAt: '2026-04-02T09:00:00Z' },
      { id: 14, pmeId: 2, inspectorName: 'Agent B', status: 'ANNULEE', scheduledAt: '2026-02-01T09:00:00Z' },
      { id: 15, pmeId: 3, inspectorName: 'Agent C', status: 'PLANIFIEE', scheduledAt: '2026-04-03T09:00:00Z' },
      { id: 16, pmeId: 2, inspectorName: 'Agent B', status: 'VALIDEE', scheduledAt: '2026-04-04T09:00:00Z', validatedAt: '2026-04-03T09:00:00Z', validatedBy: 'admin-1', validationReason: 'Documents vérifiés' },
      { id: 17, pmeId: 2, inspectorName: 'Agent B', status: 'REJETEE', scheduledAt: '2026-04-05T09:00:00Z', statusReason: 'Informations incorrectes' },
    ]
    const sheets = createAdministrativeReportSheets({
      pmes: records,
      appointments,
      reports: [{ id: 21, pmeId: 1, appointmentId: 12, date: '2026-03-01', result: 'CONFORME', observations: 'OK' }],
      today: '2026-12-03',
      generatedAt: new Date('2026-12-03T10:00:00Z'),
    })
    expect(sheets).toHaveLength(4)
    expect(sheets[1].rows).toHaveLength(2)
    expect(sheets[3].rows).toHaveLength(6)
    expect(sheets[0].rows.slice(-6).map(row => row[1])).toEqual([1, 1, 1, 1, 1, 1])
    expect(sheets[3].rows[4][3]).toBe('Validée')
    expect(sheets[3].rows[4][5]).toBe('03/04/2026 10:00')
    expect(sheets[3].rows[4][6]).toBe('admin-1')
    expect(sheets[3].rows[4][9]).toContain('Documents vérifiés')
    expect(sheets[3].rows[5][3]).toBe('Rejetée')
    expect(sheets[3].rows[5][9]).toContain('Informations incorrectes')
    expect(sheets.flatMap(sheet => [...sheet.headers, ...sheet.rows.flat()]).join(' '))
      .not.toMatch(/paiement|montant|solde|achat/i)
  })

  it('limits inspector exports to the authorized inspection dataset', () => {
    const sheets = createInspectionReportSheets({
      pmes: [pme(1)],
      appointments: [{ id: 1, pmeId: 1, status: 'PLANIFIEE', scheduledAt: '2026-04-01T09:00:00Z' }],
      reports: [],
    })
    expect(sheets).toHaveLength(2)
    expect(sheets[0].headers[0]).toContain('REGEDEK PME')
    expect(sheets[1].rows).toHaveLength(1)
    expect(sheets[1].headers).not.toContain('Statut de l’autorisation administrative')
  })
})
