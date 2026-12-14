import { getAdministrativeAuthorizationStatus } from './administrativeReport.js'
import { AUTH_STATUSES } from './status.js'

const RECEIVED_DOSSIER_STATUSES = new Set([
  'DOSSIER_RECU',
  'DOSSIER_INCOMPLET',
  'DOCUMENTS_MANQUANTS',
  'EN_COURS_DE_VERIFICATION',
  'DOSSIER_COMPLET',
  'VALIDE_ADMINISTRATIVEMENT',
  'REJETE_ADMINISTRATIVEMENT',
])

const INCOMPLETE_DOSSIER_STATUSES = new Set(['DOSSIER_INCOMPLET', 'DOCUMENTS_MANQUANTS'])

const documentsForPme = (documents, pmeId) => documents.filter(document => String(document.pmeId) === String(pmeId))
const isIncompleteRequiredDocument = document => document.required && document.status !== 'VALIDE'
const isIncompleteDossier = (pme, documents) => pme.isIncomplete
  || INCOMPLETE_DOSSIER_STATUSES.has(pme.dossierStatus)
  || documentsForPme(documents, pme.id).some(isIncompleteRequiredDocument)

export const REGULATORY_DASHBOARD_CATEGORIES = [
  { status: 'EXPIRE', label: 'PME expirées' },
  { status: 'EN_ETUDE_ADMINISTRATIVE', label: 'PME en étude administrative' },
  { status: 'EN_ATTENTE_INSPECTION', label: "PME en attente d'inspection" },
  { status: 'EN_ATTENTE_SIGNATURE', label: 'PME en attente de signature' },
  { status: 'AUTORISE', label: 'PME autorisées' },
  { status: 'NON_CONFORME', label: 'PME non conformes' },
]

export const getRegulatoryDashboardCounts = (pmes, today) => Object.fromEntries(
  AUTH_STATUSES.map(status => [
    status,
    pmes.filter(pme => getAdministrativeAuthorizationStatus(pme, today) === status).length,
  ]),
)

export const DOSSIER_DASHBOARD_CATEGORIES = {
  received: 'Dossiers reçus',
  incomplete: 'Dossiers incomplets',
  complete: 'Dossiers complets',
}

export const matchesDossierDashboardCategory = (pme, documents, category) => {
  const isReceived = RECEIVED_DOSSIER_STATUSES.has(pme.dossierStatus)
  if (!isReceived) return false

  const isIncomplete = isIncompleteDossier(pme, documents)
  switch (category) {
    case 'received':
      return true
    case 'incomplete':
      return isIncomplete
    case 'complete':
      return !isIncomplete
    default:
      return false
  }
}

export const getDossierDashboardCounts = (pmes, documents) => {
  const received = pmes.filter(pme => RECEIVED_DOSSIER_STATUSES.has(pme.dossierStatus))
  const incomplete = received.filter(pme => isIncompleteDossier(pme, documents)).length
  return {
    received: received.length,
    incomplete,
    complete: received.length - incomplete,
  }
}
