import { describe, expect, it } from 'vitest'
import { isAdministrativeDossierReady } from './administrativeWorkflow.js'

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
})
