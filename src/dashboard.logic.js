import { getAdministrativeAuthorizationStatus } from './administrativeReport.js'
import { isAdministrativeDocumentVerified } from './administrativeWorkflow.js'
import { AUTH_STATUSES, DOSSIER_STATUSES } from './status.js'

export const UNCLASSIFIED_AUTHORIZATION_STATUS = 'NON_RENSEIGNE'
export const UNCLASSIFIED_DOSSIER_STATUS = 'NON_RENSEIGNE'
export const UNCLASSIFIED_DOCUMENT_STATUS = 'NON_RENSEIGNE'

export const DOCUMENT_STATUS_CATEGORIES = [
  { status: 'MANQUANT', label: 'Manquants' },
  { status: 'EN_ATTENTE_DE_VERIFICATION', label: 'En attente de vérification' },
  { status: 'VALIDE', label: 'Validés' },
  { status: 'REJETE', label: 'Rejetés' },
  { status: UNCLASSIFIED_DOCUMENT_STATUS, label: 'Statut non renseigné ou inconnu' },
]
const DOCUMENT_STATUS_CODES = new Set(
  DOCUMENT_STATUS_CATEGORIES
    .filter(({ status }) => status !== UNCLASSIFIED_DOCUMENT_STATUS)
    .map(({ status }) => status),
)

const COMPLETE_DOSSIER_STATUSES = new Set(['DOSSIER_COMPLET', 'VALIDE_ADMINISTRATIVEMENT'])

const documentsForPme = (documents, pmeId) => documents.filter(document => String(document.pmeId) === String(pmeId))
const isIncompleteRequiredDocument = document => document.required && !isAdministrativeDocumentVerified(document)
const isCompleteDossier = (pme, documents) => {
  const requiredDocuments = documentsForPme(documents, pme.id).filter(document => document.required)
  return !pme.isIncomplete
    && COMPLETE_DOSSIER_STATUSES.has(pme.dossierStatus)
    && requiredDocuments.length > 0
    && requiredDocuments.every(document => !isIncompleteRequiredDocument(document))
}

export const isUnclassifiedDossierStatus = status => !DOSSIER_STATUSES.includes(status)

export const getDashboardAuthorizationStatus = (pme, today) => {
  const status = getAdministrativeAuthorizationStatus(pme, today)
  return AUTH_STATUSES.includes(status) ? status : UNCLASSIFIED_AUTHORIZATION_STATUS
}

export const REGULATORY_DASHBOARD_CATEGORIES = [
  { status: 'EXPIRE', label: 'PME expirées' },
  { status: 'EN_ETUDE_ADMINISTRATIVE', label: 'PME en étude administrative' },
  { status: 'EN_ATTENTE_INSPECTION', label: "PME en attente d'inspection" },
  { status: 'EN_ATTENTE_SIGNATURE', label: 'PME en attente de signature' },
  { status: 'AUTORISE', label: 'PME autorisées' },
  { status: UNCLASSIFIED_AUTHORIZATION_STATUS, label: 'Statut réglementaire à vérifier' },
]

export const getRegulatoryDashboardCounts = (pmes, today) => Object.fromEntries(
  REGULATORY_DASHBOARD_CATEGORIES.map(({ status }) => [
    status,
    pmes.filter(pme => getDashboardAuthorizationStatus(pme, today) === status).length,
  ]),
)

export const DOSSIER_DASHBOARD_CATEGORIES = {
  complete: 'Dossiers complets',
  incomplete: 'Dossiers incomplets',
}

export const matchesDossierDashboardCategory = (pme, documents, category) => {
  switch (category) {
    case 'complete':
      return isCompleteDossier(pme, documents)
    case 'incomplete':
      return !isCompleteDossier(pme, documents)
    default:
      return false
  }
}

export const getDossierDashboardCounts = (pmes, documents) => {
  const complete = pmes.filter(pme => isCompleteDossier(pme, documents)).length
  return {
    total: pmes.length,
    complete,
    incomplete: pmes.length - complete,
  }
}

export const getDocumentStatusCounts = documents => Object.fromEntries(
  DOCUMENT_STATUS_CATEGORIES.map(({ status }) => [
    status,
    documents.filter(document => status === UNCLASSIFIED_DOCUMENT_STATUS
      ? !DOCUMENT_STATUS_CODES.has(document.status)
      : document.status === status).length,
  ]),
)

export const getDashboardActivityDateRange = (period, buckets) => {
  if (!buckets.length) return null

  const bucketStartDate = key => period === 'day' ? key : period === 'month' ? `${key}-01` : `${key}-01-01`
  const start = new Date(`${bucketStartDate(buckets[0].key)}T00:00:00+01:00`)
  const endDate = new Date(`${bucketStartDate(buckets[buckets.length - 1].key)}T00:00:00.000Z`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(endDate.getTime())) {
    throw new Error('La période du tableau de bord contient une date invalide.')
  }
  if (period === 'day') endDate.setUTCDate(endDate.getUTCDate() + 1)
  else if (period === 'month') endDate.setUTCMonth(endDate.getUTCMonth() + 1)
  else endDate.setUTCFullYear(endDate.getUTCFullYear() + 1)
  const end = new Date(`${endDate.toISOString().slice(0, 10)}T00:00:00+01:00`)

  return { from: start.toISOString(), to: end.toISOString() }
}
