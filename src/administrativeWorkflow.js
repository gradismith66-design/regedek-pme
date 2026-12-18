export function isAdministrativeDocumentVerified(document) {
  return document.status === 'VALIDE' && Boolean(document.path) && Boolean(document.reviewedBy)
}

export function isAdministrativeDossierReady(dossierStatus, documents) {
  return getAdministrativeDossierIssues(dossierStatus, documents).length === 0
}

export function getAdministrativeDossierIssues(dossierStatus, documents) {
  const issues = []
  if (!['DOSSIER_COMPLET', 'VALIDE_ADMINISTRATIVEMENT'].includes(dossierStatus)) {
    issues.push('Le dossier administratif doit être déclaré complet.')
  }

  const requiredDocuments = documents.filter(document => document.required)
  if (requiredDocuments.length === 0) {
    issues.push('Aucune pièce obligatoire n’est configurée pour ce dossier.')
  }

  for (const document of requiredDocuments) {
    const missing = []
    if (document.status !== 'VALIDE') missing.push('pièce non validée')
    if (!document.path) missing.push('fichier absent')
    if (!document.reviewedBy) missing.push('agent vérificateur non enregistré')
    if (missing.length) issues.push(`${document.name || 'Pièce obligatoire'} : ${missing.join(', ')}.`)
  }

  return issues
}
