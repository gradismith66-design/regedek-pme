import { describe, expect, it } from 'vitest'
import {
  getAdministrativeDossierIssues,
  isAdministrativeDossierReady,
} from './administrativeWorkflow.js'

describe('validation du dossier administratif avant inspection', () => {
  it('exige un statut de dossier complet et au moins une pièce requise validée', () => {
    expect(isAdministrativeDossierReady('DOSSIER_COMPLET', [])).toBe(false)
    expect(isAdministrativeDossierReady('EN_COURS_DE_VERIFICATION', [
      { required: true, status: 'VALIDE', path: '12/id.pdf', reviewedBy: 'agent-id' },
    ])).toBe(false)
  })

  it('refuse une pièce sans fichier ou sans trace de validation', () => {
    expect(isAdministrativeDossierReady('DOSSIER_COMPLET', [
      { required: true, status: 'VALIDE', path: '12/id.pdf', reviewedBy: null },
    ])).toBe(false)
    expect(isAdministrativeDossierReady('DOSSIER_COMPLET', [
      { required: true, status: 'VALIDE', path: null, reviewedBy: 'agent-id' },
    ])).toBe(false)
  })

  it('accepte les pièces obligatoires validées et ignore les pièces facultatives', () => {
    expect(isAdministrativeDossierReady('VALIDE_ADMINISTRATIVEMENT', [
      { required: true, status: 'VALIDE', path: '12/id.pdf', reviewedBy: 'agent-id' },
      { required: false, status: 'MANQUANT', path: null, reviewedBy: null },
    ])).toBe(true)
  })

  it('explique chaque prérequis manquant pour la validation administrative', () => {
    expect(getAdministrativeDossierIssues('EN_COURS_DE_VERIFICATION', [
      {
        name: 'Statuts',
        required: true,
        status: 'EN_ATTENTE_DE_VERIFICATION',
        path: null,
        reviewedBy: null,
      },
    ])).toEqual([
      'Le dossier administratif doit être déclaré complet.',
      'Statuts : pièce non validée, fichier absent, agent vérificateur non enregistré.',
    ])
  })

  it('signale quand aucune pièce obligatoire n’est configurée', () => {
    expect(getAdministrativeDossierIssues('DOSSIER_COMPLET', [])).toEqual([
      'Aucune pièce obligatoire n’est configurée pour ce dossier.',
    ])
  })
})
