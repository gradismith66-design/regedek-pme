import { describe, expect, it } from 'vitest'
import {
  getDashboardActivityDateRange,
  getDashboardAuthorizationStatus,
  getDocumentStatusCounts,
  getDossierDashboardCounts,
  isUnclassifiedDossierStatus,
  getRegulatoryDashboardCounts,
  matchesDossierDashboardCategory,
  REGULATORY_DASHBOARD_CATEGORIES,
  UNCLASSIFIED_AUTHORIZATION_STATUS,
  UNCLASSIFIED_DOCUMENT_STATUS,
} from './dashboard.logic.js'

const pme = (id, dossierStatus, fields = {}) => ({ id, dossierStatus, ...fields })
const document = (pmeId, status, required = true) => ({
  pmeId,
  status,
  required,
  path: status === 'VALIDE' ? 'verified.pdf' : null,
  reviewedBy: status === 'VALIDE' ? 'agent-id' : null,
})

describe('indicateurs du tableau de bord', () => {
  it('affiche les statuts réglementaires demandés, sans les PME non conformes', () => {
    const records = [
      pme(1, 'DOSSIER_COMPLET', { authorizationStatus: 'EXPIRE' }),
      pme(2, 'DOSSIER_COMPLET', { authorizationStatus: 'EN_ETUDE_ADMINISTRATIVE' }),
      pme(3, 'DOSSIER_COMPLET', { authorizationStatus: 'EN_ATTENTE_INSPECTION' }),
      pme(4, 'DOSSIER_COMPLET', { authorizationStatus: 'EN_ATTENTE_SIGNATURE' }),
      pme(5, 'DOSSIER_COMPLET', { authorizationStatus: 'AUTORISE', authorizationExpiryDate: '2027-01-01' }),
      pme(6, 'DOSSIER_COMPLET', { authorizationStatus: 'NON_CONFORME' }),
      pme(7, 'DOSSIER_COMPLET', { authorizationStatus: 'AUTORISE', authorizationExpiryDate: '2026-01-01' }),
    ]

    expect(REGULATORY_DASHBOARD_CATEGORIES.map(category => category.label)).toEqual([
      'PME expirées',
      'PME en étude administrative',
      "PME en attente d'inspection",
      'PME en attente de signature',
      'PME autorisées',
      'Statut réglementaire à vérifier',
    ])
    expect(getRegulatoryDashboardCounts(records, '2026-12-14')).toEqual({
      EXPIRE: 2,
      EN_ETUDE_ADMINISTRATIVE: 1,
      EN_ATTENTE_INSPECTION: 1,
      EN_ATTENTE_SIGNATURE: 1,
      AUTORISE: 1,
      [UNCLASSIFIED_AUTHORIZATION_STATUS]: 0,
    })
  })

  it('ne classe pas un statut réglementaire absent ou inconnu en étude administrative', () => {
    const records = [
      pme(1, 'DOSSIER_COMPLET', { authorizationStatus: null }),
      pme(2, 'DOSSIER_COMPLET', { authorizationStatus: 'STATUT_INCONNU' }),
      pme(3, 'DOSSIER_COMPLET', { authorizationStatus: 'EN_ETUDE_ADMINISTRATIVE' }),
    ]

    expect(getDashboardAuthorizationStatus(records[0], '2026-12-14')).toBe(UNCLASSIFIED_AUTHORIZATION_STATUS)
    expect(getRegulatoryDashboardCounts(records, '2026-12-14')).toEqual({
      EXPIRE: 0,
      EN_ETUDE_ADMINISTRATIVE: 1,
      EN_ATTENTE_INSPECTION: 0,
      EN_ATTENTE_SIGNATURE: 0,
      AUTORISE: 0,
      [UNCLASSIFIED_AUTHORIZATION_STATUS]: 2,
    })
  })

  it('répartit tous les dossiers en complets et incomplets, y compris les non soumis', () => {
    const records = [
      ...Array.from({ length: 81 }, (_, index) => pme(index + 1, 'DOSSIER_INCOMPLET')),
      ...Array.from({ length: 7 }, (_, index) => pme(index + 82, 'DOSSIER_COMPLET')),
      pme(89, 'DOSSIER_NON_SOUMIS'),
    ]
    const docs = Array.from({ length: 7 }, (_, index) => document(index + 82, 'VALIDE'))

    expect(getDossierDashboardCounts(records, docs)).toEqual({
      total: 89,
      complete: 7,
      incomplete: 82,
    })
  })

  it('compte une PME reçue une seule fois et classe pièces manquantes, rejetées ou en vérification comme incompletes', () => {
    const records = [
      pme(1, 'DOSSIER_RECU'),
      pme(2, 'DOSSIER_COMPLET'),
      pme(3, 'DOSSIER_COMPLET', { isIncomplete: true }),
      pme(4, 'DOSSIER_COMPLET'),
      pme(5, 'DOSSIER_NON_SOUMIS'),
    ]
    const documents = [
      document(1, 'MANQUANT'),
      document(1, 'REJETE'),
      document(2, 'VALIDE'),
      document(2, 'EN_ATTENTE_DE_VERIFICATION'),
      document(3, 'MANQUANT', false),
      document(4, 'VALIDE'),
    ]

    expect(getDossierDashboardCounts(records, documents)).toEqual({
      total: 5,
      complete: 1,
      incomplete: 4,
    })
    expect(matchesDossierDashboardCategory(records[0], documents, 'incomplete')).toBe(true)
    expect(matchesDossierDashboardCategory(records[1], documents, 'complete')).toBe(false)
    expect(matchesDossierDashboardCategory(records[2], documents, 'complete')).toBe(false)
    expect(matchesDossierDashboardCategory(records[3], documents, 'complete')).toBe(true)
    expect(matchesDossierDashboardCategory(records[4], documents, 'incomplete')).toBe(true)
  })

  it('reflète une correction documentaire et conserve une partition exhaustive', () => {
    const submitted = pme(1, 'DOSSIER_RECU')
    const receivedDocument = document(1, 'EN_ATTENTE_DE_VERIFICATION')

    expect(getDossierDashboardCounts([submitted], [receivedDocument])).toEqual({
      total: 1,
      complete: 0,
      incomplete: 1,
    })
    const administrativelyComplete = { ...submitted, dossierStatus: 'DOSSIER_COMPLET' }
    expect(getDossierDashboardCounts([administrativelyComplete], [document(1, 'VALIDE')])).toEqual({
      total: 1,
      complete: 1,
      incomplete: 0,
    })
    expect(Object.keys(getDossierDashboardCounts([submitted], [])).sort()).toEqual([
      'complete', 'incomplete', 'total',
    ])
  })

  it('requires validated files and reviewer traces for a dossier to count as complete', () => {
    expect(getDossierDashboardCounts([
      pme(1, 'DOSSIER_COMPLET'),
      pme(2, 'REJETE_ADMINISTRATIVEMENT'),
    ], [
      { pmeId: 1, required: true, status: 'VALIDE', path: null, reviewedBy: 'agent-id' },
      { pmeId: 2, required: true, status: 'VALIDE', path: 'valid.pdf', reviewedBy: 'agent-id' },
    ])).toEqual({
      total: 2,
      complete: 0,
      incomplete: 2,
    })
  })

  it('compte les statuts absents ou inconnus comme incomplets', () => {
    const records = [
      pme(1, 'DOSSIER_NON_SOUMIS'),
      pme(2, 'DOSSIER_RECU'),
      pme(3, null),
      pme(4, 'STATUT_INATTENDU'),
    ]

    expect(getDossierDashboardCounts(records, [])).toEqual({
      total: 4,
      complete: 0,
      incomplete: 4,
    })
    expect(records.slice(2).every(record => isUnclassifiedDossierStatus(record.dossierStatus))).toBe(true)
    expect(matchesDossierDashboardCategory(records[2], [], 'incomplete')).toBe(true)
  })

  it('répartit chaque document dans un état exclusif, y compris les statuts inconnus', () => {
    const records = [
      { status: 'MANQUANT' },
      { status: 'EN_ATTENTE_DE_VERIFICATION' },
      { status: 'VALIDE' },
      { status: 'REJETE' },
      { status: null },
      { status: 'INATTENDU' },
    ]
    const counts = getDocumentStatusCounts(records)

    expect(counts).toEqual({
      MANQUANT: 1,
      EN_ATTENTE_DE_VERIFICATION: 1,
      VALIDE: 1,
      REJETE: 1,
      [UNCLASSIFIED_DOCUMENT_STATUS]: 2,
    })
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(records.length)
  })

  it('borne les activités aux dates et périodes affichées, en heure de Kinshasa', () => {
    expect(getDashboardActivityDateRange('day', [
      { key: '2026-12-17' },
      { key: '2026-12-18' },
    ])).toEqual({
      from: '2026-12-16T23:00:00.000Z',
      to: '2026-12-18T23:00:00.000Z',
    })
    expect(getDashboardActivityDateRange('month', [{ key: '2026-12' }])).toEqual({
      from: '2026-11-30T23:00:00.000Z',
      to: '2026-12-31T23:00:00.000Z',
    })
    expect(getDashboardActivityDateRange('year', [{ key: '2026' }])).toEqual({
      from: '2025-12-31T23:00:00.000Z',
      to: '2026-12-31T23:00:00.000Z',
    })
  })
})
