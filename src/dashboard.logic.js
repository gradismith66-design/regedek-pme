const RECEIVED_DOSSIER_STATUSES = new Set([
  'DOSSIER_RECU',
  'DOSSIER_INCOMPLET',
  'DOCUMENTS_MANQUANTS',
  'EN_COURS_DE_VERIFICATION',
  'DOSSIER_COMPLET',
  'VALIDE_ADMINISTRATIVEMENT',
  'REJETE_ADMINISTRATIVEMENT',
])

const COMPLETE_DOSSIER_STATUSES = new Set([
  'DOSSIER_COMPLET',
  'VALIDE_ADMINISTRATIVEMENT',
])

const documentsForPme = (documents, pmeId) => documents.filter(document => String(document.pmeId) === String(pmeId))
const isMissingDocument = document => document.required && ['MANQUANT', 'REJETE'].includes(document.status)
const isUnverifiedRequiredDocument = document => document.required && document.status !== 'VALIDE'

export const DOSSIER_DASHBOARD_CATEGORIES = {
  received: 'Dossiers reçus',
  incomplete: 'Dossiers incomplets',
  missing: 'Dossiers manquants',
  complete: 'Dossiers complets',
}

export const matchesDossierDashboardCategory = (pme, documents, category) => {
  const pmeDocuments = documentsForPme(documents, pme.id)
  const hasMissingDocument = pmeDocuments.some(isMissingDocument)
  const isReceived = RECEIVED_DOSSIER_STATUSES.has(pme.dossierStatus)

  switch (category) {
    case 'received':
      return isReceived
    case 'incomplete':
      return isReceived && (
        ['DOSSIER_INCOMPLET', 'DOCUMENTS_MANQUANTS'].includes(pme.dossierStatus)
        || hasMissingDocument
      )
    case 'missing':
      return pme.dossierStatus === 'DOSSIER_NON_SOUMIS'
        || pme.dossierStatus === 'DOCUMENTS_MANQUANTS'
        || hasMissingDocument
    case 'complete':
      return isReceived
        && COMPLETE_DOSSIER_STATUSES.has(pme.dossierStatus)
        && !pmeDocuments.some(isUnverifiedRequiredDocument)
    default:
      return true
  }
}

export const getDossierDashboardCounts = (pmes, documents) => Object.fromEntries(
  Object.keys(DOSSIER_DASHBOARD_CATEGORIES).map(category => [
    category,
    pmes.filter(pme => matchesDossierDashboardCategory(pme, documents, category)).length,
  ]),
)
