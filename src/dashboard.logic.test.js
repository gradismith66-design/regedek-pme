import { describe, expect, it } from 'vitest'
import {
  getDossierDashboardCounts,
  getRegulatoryDashboardCounts,
  matchesDossierDashboardCategory,
  REGULATORY_DASHBOARD_CATEGORIES,
} from './dashboard.logic.js'

const pme = (id, dossierStatus, fields = {}) => ({ id, dossierStatus, ...fields })
const document = (pmeId, status, required = true) => ({ pmeId, status, required })

describe('indicateurs du tableau de bord', () => {
  it('compte les six statuts réglementaires, en tenant compte des autorisations expirées', () => {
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
      'PME non conformes',
    ])
    expect(getRegulatoryDashboardCounts(records, '2026-12-14')).toEqual({
      EXPIRE: 2,
      EN_ETUDE_ADMINISTRATIVE: 1,
      EN_ATTENTE_INSPECTION: 1,
      EN_ATTENTE_SIGNATURE: 1,
      AUTORISE: 1,
      NON_CONFORME: 1,
    })
  })

  it('calcule les dossiers complets comme reçus moins incomplets (88 reçus, 81 incomplets, 7 complets)', () => {
    const records = [
      ...Array.from({ length: 81 }, (_, index) => pme(index + 1, 'DOSSIER_INCOMPLET')),
      ...Array.from({ length: 7 }, (_, index) => pme(index + 82, 'DOSSIER_COMPLET')),
      pme(89, 'DOSSIER_NON_SOUMIS'),
    ]

    expect(getDossierDashboardCounts(records, [])).toEqual({
      received: 88,
      incomplete: 81,
      complete: 7,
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
      received: 4,
      incomplete: 3,
      complete: 1,
    })
    expect(matchesDossierDashboardCategory(records[0], documents, 'incomplete')).toBe(true)
    expect(matchesDossierDashboardCategory(records[1], documents, 'complete')).toBe(false)
    expect(matchesDossierDashboardCategory(records[2], documents, 'complete')).toBe(false)
    expect(matchesDossierDashboardCategory(records[3], documents, 'complete')).toBe(true)
    expect(matchesDossierDashboardCategory(records[4], documents, 'received')).toBe(false)
  })

  it('reflète automatiquement une correction documentaire et ne fournit pas de catégorie manquants', () => {
    const submitted = pme(1, 'DOSSIER_RECU')
    const receivedDocument = document(1, 'EN_ATTENTE_DE_VERIFICATION')

    expect(getDossierDashboardCounts([submitted], [receivedDocument])).toEqual({
      received: 1,
      incomplete: 1,
      complete: 0,
    })
    expect(getDossierDashboardCounts([submitted], [document(1, 'VALIDE')])).toEqual({
      received: 1,
      incomplete: 0,
      complete: 1,
    })
    expect(Object.keys(getDossierDashboardCounts([submitted], [])).sort()).toEqual(['complete', 'incomplete', 'received'])
  })
})
