export function isAdministrativeDossierReady(dossierStatus, documents) {
  const requiredDocuments = documents.filter(document => document.required)
  return ['DOSSIER_COMPLET', 'VALIDE_ADMINISTRATIVEMENT'].includes(dossierStatus)
    && requiredDocuments.length > 0
    && requiredDocuments.every(document =>
      document.status === 'VALIDE' && Boolean(document.path) && Boolean(document.reviewedBy))
}
