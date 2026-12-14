import { describe, expect, it } from 'vitest'
import { getDossierDashboardCounts, matchesDossierDashboardCategory } from './dashboard.logic.js'

const pme = (id, dossierStatus, fields = {}) => ({ id, dossierStatus, ...fields })
const document = (pmeId, status, required = true) => ({ pmeId, status, required })

describe('indicateurs du suivi des dossiers', () => {
  it('compte chaque PME reçue une seule fois et garde les catégories dans le suivi', () => {
    const pmes = [
      pme(1, 'DOSSIER_NON_SOUMIS'),
      pme(2, 'DOSSIER_RECU'),
      pme(3, 'DOSSIER_INCOMPLET'),
      pme(4, 'DOSSIER_COMPLET'),
      pme(5, 'VALIDE_ADMINISTRATIVEMENT'),
      pme(6, 'EN_COURS_DE_VERIFICATION'),
      pme(7, 'DOCUMENTS_MANQUANTS'),
    ]

    expect(getDossierDashboardCounts(pmes, [])).toEqual({
      received: 6,
      incomplete: 2,
      missing: 2,
      complete: 2,
    })
  })

  it('identifie les pièces requises manquantes sans compter plusieurs fois la même PME', () => {
    const pmes = [
      pme(1, 'DOSSIER_RECU'),
      pme(2, 'DOSSIER_COMPLET'),
      pme(3, 'DOSSIER_COMPLET'),
      pme(4, 'DOSSIER_COMPLET'),
    ]
    const documents = [
      document(1, 'MANQUANT'),
      document(1, 'REJETE'),
      document(2, 'VALIDE'),
      document(2, 'EN_ATTENTE_DE_VERIFICATION'),
      document(3, 'MANQUANT', false),
      document(4, 'MANQUANT'),
    ]

    expect(getDossierDashboardCounts(pmes, documents)).toEqual({
      received: 4,
      incomplete: 2,
      missing: 2,
      complete: 1,
    })
    expect(matchesDossierDashboardCategory(pmes[1], documents, 'complete')).toBe(false)
    expect(matchesDossierDashboardCategory(pmes[3], documents, 'incomplete')).toBe(true)
    expect(matchesDossierDashboardCategory(pmes[3], documents, 'complete')).toBe(false)
  })

  it('exclut les dossiers non soumis des dossiers reçus et inclut les pièces rejetées parmi les manquants', () => {
    const notSubmitted = pme(1, 'DOSSIER_NON_SOUMIS')
    const submitted = pme(2, 'DOSSIER_RECU')
    const documents = [document(2, 'REJETE')]

    expect(matchesDossierDashboardCategory(notSubmitted, documents, 'received')).toBe(false)
    expect(matchesDossierDashboardCategory(notSubmitted, documents, 'missing')).toBe(true)
    expect(matchesDossierDashboardCategory(submitted, documents, 'incomplete')).toBe(true)
    expect(matchesDossierDashboardCategory(submitted, documents, 'missing')).toBe(true)
  })
})
