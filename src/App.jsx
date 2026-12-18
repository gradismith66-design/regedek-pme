import { lazy, Suspense, useState, useEffect, useMemo, useRef } from 'react'
import { supabase } from './supabase.js'
import { AUTH_LABELS, AUTH_STATUSES, DOSSIER_LABELS, DOSSIER_STATUSES, statutExp, statutActivite } from './status.js'
import { getInspectionAgentName, INSPECTION_AGENT_NAMES, isInspectionOnlyRole } from './inspectionAgents.js'
import { shouldHideInspectionTab } from './staffExperience.js'
import {
  getAdministrativeDossierIssues,
  isAdministrativeDocumentVerified,
} from './administrativeWorkflow.js'
import { COMMUNES_KINSHASA, parseCommunes } from './communes.js'
import {
  createAdministrativeReportSheets,
  createInspectionReportSheets,
  getAdministrativeAuthorizationStatus,
  matchesAdministrativeAuthorizationStatus,
} from './administrativeReport.js'
import './inspection.css'
import {
  getOfflineSummary,
  purgePrivateOfflineData,
  quarantineUserOfflineOperations,
  releaseQuarantinedOfflineOperations,
} from './offlineStore.js'
import { syncPendingOfflineOperations } from './offlineSync.js'
import { fetchPmeIdsByAuthorizationStatus } from './authorizationQuery.js'
import {
  filterInspectorAppointments,
  getInspectorAppointmentDateKey,
  getInspectorCoordinationCounts,
  getInspectorSignatureCandidates,
  getLatestInspectionAppointment,
} from './inspectionCoordination.js'
import {
  getDashboardActivityDateRange,
  getDashboardAuthorizationStatus,
  DOCUMENT_STATUS_CATEGORIES,
  getDocumentStatusCounts,
  DOSSIER_DASHBOARD_CATEGORIES,
  getDossierDashboardCounts,
  getRegulatoryDashboardCounts,
  isUnclassifiedDossierStatus,
  matchesDossierDashboardCategory,
  REGULATORY_DASHBOARD_CATEGORIES,
  UNCLASSIFIED_AUTHORIZATION_STATUS,
  UNCLASSIFIED_DOSSIER_STATUS,
} from './dashboard.logic.js'
const TerrainApp = lazy(() => import('./Terrain.jsx'))
const BagSales = lazy(() => import('./BagSales.jsx'))

const Tag = ({ s }) => <span className={`tag ${s.cls}`}>{s.label}</span>
const fmt = (d) => d ? d.split('-').reverse().join('/') : '—'
const localDateTimeInput = value => {
  const date = new Date(value)
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 16)
}
const normalize = (v) => (v ?? '').toString().trim()
const supabaseProjectHost = import.meta.env.VITE_SUPABASE_URL?.match(/^https?:\/\/([^/]+)/)?.[1] || 'inconnu'
const FIRST_ADMIN_EMAIL = 'gradismith66@gmail.com'
const INSPECTION_APPOINTMENT_LABELS = { PLANIFIEE: 'Planifiée', VALIDEE: 'Validée', EFFECTUEE: 'Effectuée', REPORTEE: 'Reportée', ANNULEE: 'Annulée', REJETEE: 'Rejetée' }
const INSPECTOR_PERMISSION_LABELS = {
  'pme.read': 'Consulter les PME accessibles',
  'document.read': 'Consulter les documents accessibles',
  'inspection.read': 'Consulter les inspections et rendez-vous',
  'inspection.create': 'Enregistrer et valider les comptes rendus',
  'inspection.attachments.manage': 'Gérer les pièces jointes d’inspection',
  'inspection.schedule.read': 'Consulter les planifications',
  'inspection.schedule.validate': 'Confirmer un rendez-vous',
  'inspection.schedule.reject': 'Rejeter un rendez-vous',
  'inspection.schedule.reschedule': 'Reporter un rendez-vous',
  'inspection.schedule.manage_assigned': 'Modifier ses rendez-vous attribués',
  'inspection.schedule.assign': 'Affecter les rendez-vous aux inspecteurs',
  'inspection.schedule.cancel': 'Annuler un rendez-vous',
  'settings.read': 'Consulter les réglages',
}
const PHYSICAL_DOCUMENT_STATUSES = ['ATTENDU', 'PRESENTE', 'MANQUANT', 'NON_CONFORME']
const PHYSICAL_DOCUMENT_LABELS = { ATTENDU: 'Attendu', PRESENTE: 'Présenté', MANQUANT: 'Manquant', NON_CONFORME: 'Non conforme' }
const PHYSICAL_DOCUMENT_SUGGESTIONS = ['Documents administratifs', 'Pièce d’identité du représentant', 'RCCM', 'Document d’autorisation', 'Agrément']
const DOSSIER_COLORS = { DOSSIER_NON_SOUMIS: 'gris', DOSSIER_RECU: 'bleu', DOSSIER_INCOMPLET: 'orange', DOCUMENTS_MANQUANTS: 'rouge-clair', EN_COURS_DE_VERIFICATION: 'violet', DOSSIER_COMPLET: 'bleu-fonce', VALIDE_ADMINISTRATIVEMENT: 'vert', REJETE_ADMINISTRATIVEMENT: 'rouge' }
const AUTH_COLORS = { EXPIRE: 'rouge', EN_ETUDE_ADMINISTRATIVE: 'bleu', EN_ATTENTE_INSPECTION: 'orange', EN_ATTENTE_SIGNATURE: 'violet', AUTORISE: 'vert', NON_CONFORME: 'rouge' }
const MORATORIUM_WARNING_DAYS = 15
const MORATORIUM_STATUS_LABELS = { active: 'Moratoire en cours', soon: 'Expire prochainement', expired: 'Moratoire expiré', upcoming: 'À venir', none: 'Aucun moratoire attribué' }
const MORATORIUM_STATUS_COLORS = { active: 'vert', soon: 'orange', expired: 'rouge', upcoming: 'bleu', none: 'gris' }
const PURCHASE_STATUS_LABELS = { EN_ATTENTE: 'En attente de validation', VALIDE: 'Validé', ANNULE: 'Annulé' }
const PURCHASE_STATUS_COLORS = { EN_ATTENTE: 'orange', VALIDE: 'vert', ANNULE: 'gris' }
const DEFAULT_BAG_PRICE_CDF = 700
const DEFAULT_CDF_PER_USD = 2300
const ACTIVITY_LABELS = {
  'pme.created': 'PME ajoutée', 'pme.updated': 'PME modifiée', 'pme.archived': 'PME archivée',
  'pme.restored': 'PME restaurée', 'pme.dossier.updated': 'Dossier administratif modifié',
  'authorization.updated': 'Autorisation ou agrément modifié', 'purchase.created': 'Achat enregistré',
  'purchase.updated': 'Achat modifié', 'purchase.deleted': 'Achat supprimé',
  'document.created': 'Pièce justificative ajoutée', 'document.updated': 'Pièce justificative modifiée',
  'document.deleted': 'Pièce justificative supprimée', 'inspection.created': 'Inspection enregistrée',
  'staff.invited': 'Compte invité', 'staff.role.updated': 'Rôle utilisateur modifié',
  'staff.permission.updated': 'Permission personnalisée modifiée', 'settings.updated': 'Paramètres modifiés',
  'moratorium.created': 'Moratoire accordé', 'purchase.status.updated': 'Statut d’achat modifié',
}
const ACTIVITY_FIELD_LABELS = {
  nom: 'nom de l’entreprise',
  type: 'catégorie',
  num_aut: 'numéro d’autorisation historique',
  date_aut: 'date d’autorisation historique',
  exp_aut: 'expiration d’autorisation historique',
  date_agr: 'date d’agrément ministériel',
  exp_agr: 'expiration d’agrément ministériel',
  contact: 'personne à contacter',
  fonction: 'fonction du contact',
  tel: 'numéro de téléphone',
  email: 'adresse e-mail de contact',
  adresse: 'adresse',
  communes: 'communes desservies',
  quartiers: 'quartiers desservis',
  statut_juridique: 'statut juridique',
  nb_autorisations: 'nombre d’autorisations',
  note: 'remarque',
  dossier_status: 'statut du dossier',
  dossier_observations: 'observations du dossier',
  authorization_status: 'statut de l’autorisation',
  authorization_reference: 'référence de l’autorisation',
  authorization_issue_date: 'date de délivrance',
  authorization_expiry_date: 'date d’expiration',
  authorization_observations: 'observations de l’autorisation',
  non_compliance_reason: 'motif de non-conformité',
  authorization_change_reason: 'motif de décision',
  authority_signer_name: 'nom du signataire',
  authority_signer_title: 'fonction du signataire',
  designation: 'désignation',
  qte: 'quantité',
  unite: 'unité',
  prix_unitaire: 'prix unitaire',
  devise: 'devise',
  document_name: 'nom du document',
  is_required: 'caractère obligatoire du document',
  status: 'statut',
  observations: 'observations',
  rejection_reason: 'motif de rejet',
  result: 'résultat de l’inspection',
  inspection_date: 'date de l’inspection',
}
const activitySnapshots = activity => ({
  before: activity.details?.before && typeof activity.details.before === 'object' ? activity.details.before : null,
  after: activity.details?.after && typeof activity.details.after === 'object'
    ? activity.details.after
    : activity.details && !activity.details.before && !activity.details.after
      ? activity.details
      : null,
})
const changedActivityFields = (activity, extraFields = []) => {
  const { before, after } = activitySnapshots(activity)
  const fields = new Set(extraFields)
  if (before && after) {
    for (const key of Object.keys(ACTIVITY_FIELD_LABELS)) {
      if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) fields.add(key)
    }
  }
  if (activity.operation === 'pme.dossier.updated' && activity.details?.old_status !== activity.details?.new_status) fields.add('dossier_status')
  if (activity.operation === 'pme.dossier.updated' && activity.details?.observations != null) fields.add('dossier_observations')
  if (activity.operation === 'purchase.status.updated') fields.add('status')
  return [...fields].map(field => field === 'status' && activity.operation === 'purchase.status.updated'
    ? 'statut de validation'
    : ACTIVITY_FIELD_LABELS[field]).filter(Boolean)
}
const getActivityContext = (activity, pmes = [], achats = []) => {
  const { before, after } = activitySnapshots(activity)
  const pmeId = activity.pme_id
    ?? after?.pme_id
    ?? before?.pme_id
    ?? (activity.entity_type === 'pme' ? activity.entity_id : null)
  const pme = pmes.find(item => String(item.id) === String(pmeId))
  const pmeName = pme?.nom || after?.nom || before?.nom || 'la PME'
  const purchase = activity.purchase_id
    ? achats.find(item => String(item.id) === String(activity.purchase_id))
    : null
  const itemName = after?.document_name || before?.document_name || after?.name || before?.name
    || purchase?.designation || ''
  const pmeSubject = pme?.nom || after?.nom || before?.nom || (pmeId ? 'la PME' : '')
  const subject = activity.entity_type === 'document' && itemName
    ? `${itemName}${pmeSubject ? ` — ${pmeSubject}` : ''}`
    : pmeSubject
      || (activity.entity_type === 'staff'
        ? `Compte ${activity.entity_id || 'utilisateur'}`
        : '')
      || (activity.entity_type === 'settings' ? 'Paramètres de l’application' : '')
      || (activity.entity_type === 'purchase' ? 'Achat' : '')
      || ACTIVITY_LABELS[activity.operation]
      || 'Élément concerné'
  return { before, after, pme, pmeName: pmeSubject || 'la PME', itemName, subject }
}
const getActivityChanges = activity => {
  if (activity.operation === 'purchase.status.updated') return ''
  const changed = changedActivityFields(activity)
  return changed.length ? `Champs concernés : ${changed.join(', ')}.` : ''
}
const getActivityActionLabel = activity => activity.operation === 'purchase.status.updated'
  ? activity.details?.new_status === 'VALIDE'
    ? 'Achat validé'
    : activity.details?.new_status === 'ANNULE'
      ? 'Achat annulé'
      : 'Achat remis en attente'
  : activity.operation === 'authorization.updated'
    ? (() => {
      const { before, after } = activitySnapshots(activity)
      return after?.authorization_status === 'AUTORISE' && before?.authorization_status !== 'AUTORISE'
        ? 'Autorisation accordée'
        : 'Autorisation ou agrément modifié'
    })()
    : ACTIVITY_LABELS[activity.operation] || activity.operation
const getActivitySummary = (activity, pmes = [], achats = []) => {
  const actor = activity.actor_name || 'Un administrateur'
  const { before, after, pme, pmeName, itemName } = getActivityContext(activity, pmes, achats)
  const changedText = getActivityChanges(activity)
  const withChanges = changedText ? ` ${changedText}` : ''
  const prefix = `L’administrateur ${actor}`
  switch (activity.operation) {
    case 'pme.created': return `${prefix} a ajouté la PME ${pmeName}.`
    case 'pme.updated': return `${prefix} a modifié les informations de ${pmeName}.${withChanges}`
    case 'pme.archived': return `${prefix} a archivé la PME ${pmeName}.`
    case 'pme.restored': return `${prefix} a restauré la PME ${pmeName}.`
    case 'pme.dossier.updated': return `${prefix} a modifié le dossier administratif de ${pmeName}.${withChanges}`
    case 'authorization.updated':
      return after?.authorization_status === 'AUTORISE' && before?.authorization_status !== 'AUTORISE'
        ? `${prefix} a accordé une autorisation à ${pmeName}.${withChanges}`
        : `${prefix} a modifié l’autorisation de ${pmeName}.${withChanges}`
    case 'purchase.created': return `${prefix} a enregistré un achat${pme ? ` pour ${pmeName}` : ''}.`
    case 'purchase.updated': return `${prefix} a modifié l’achat${pme ? ` de ${pmeName}` : ''}.${withChanges}`
    case 'purchase.status.updated': {
      const verb = activity.details?.new_status === 'VALIDE'
        ? 'a validé un achat'
        : activity.details?.new_status === 'ANNULE'
          ? 'a annulé un achat'
          : 'a remis un achat en attente'
      return `${prefix} ${verb}${pme ? ` pour ${pmeName}` : ''}.`
    }
    case 'purchase.deleted': return `${prefix} a supprimé un achat${pme ? ` de ${pmeName}` : ''}.`
    case 'moratorium.created': return `${prefix} a accordé un moratoire à ${pmeName}.`
    case 'document.created': return `${prefix} a ajouté le document « ${itemName || 'document administratif'} » pour ${pmeName}.`
    case 'document.updated': return `${prefix} a modifié le document « ${itemName || 'document administratif'} » de ${pmeName}.${withChanges}`
    case 'document.deleted': return `${prefix} a supprimé un document administratif de ${pmeName}.`
    case 'inspection.created': return `${prefix} a enregistré une inspection pour ${pmeName}.${withChanges}`
    case 'staff.invited': return `${prefix} a invité un nouvel administrateur.`
    case 'staff.role.updated': return `${prefix} a modifié le rôle d’un administrateur.`
    case 'staff.permission.updated': return `${prefix} a modifié les permissions d’un administrateur.`
    case 'settings.updated': return `${prefix} a modifié les paramètres de l’application.`
    default: return `${prefix} a effectué l’opération « ${ACTIVITY_LABELS[activity.operation] || 'mise à jour'} ».`
  }
}
const dossierTag = status => ({ label: DOSSIER_LABELS[status] || 'Dossier non soumis', cls: DOSSIER_COLORS[status] || 'gris' })
const todayKinshasa = () => {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Africa/Kinshasa', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const part = type => parts.find(item => item.type === type)?.value || ''
  return `${part('year')}-${part('month')}-${part('day')}`
}
const isAuthorizationExpired = (status, expiry) => status === 'EXPIRE'
  || (status === 'AUTORISE' && Boolean(expiry) && expiry < todayKinshasa())
const authTag = (status, expiry) => {
  const resolvedStatus = getDashboardAuthorizationStatus({
    authorizationStatus: status,
    authorizationExpiryDate: expiry,
  }, todayKinshasa())
  return resolvedStatus === UNCLASSIFIED_AUTHORIZATION_STATUS
    ? { label: 'Statut réglementaire à vérifier', cls: 'gris' }
    : { label: AUTH_LABELS[resolvedStatus], cls: AUTH_COLORS[resolvedStatus] || 'bleu' }
}
const VIDE = { nom: '', type: 'MENAGE', numAut: '', dateAut: '', expAut: '', dateAgr: '', expAgr: '', contact: '', tel: '', email: '', adresse: '', communes: '', quartiers: '', statutJuridique: '', source: 'saisie manuelle', note: '', dossierStatus: 'DOSSIER_NON_SOUMIS', dossierObservations: '', authorizationStatus: 'EN_ETUDE_ADMINISTRATIVE', authorizationReference: '', authorizationIssueDate: '', authorizationExpiryDate: '', authorizationObservations: '', nonComplianceReason: '', authorizationChangeReason: '', authoritySignerName: '', authoritySignerTitle: '' }

const toPme = (p) => ({
  id: p.id, nom: p.nom, type: p.type, createdAt: p.created_at, updatedAt: p.updated_at, numAut: p.num_aut, dateAut: p.date_aut || '', expAut: p.exp_aut || '',
  dateAgr: p.date_agr || '', expAgr: p.exp_agr || '', contact: p.contact, fonction: p.fonction, tel: p.tel,
  email: p.email, adresse: p.adresse, communes: p.communes, quartiers: p.quartiers,
  statutJuridique: p.statut_juridique, source: p.source, nbAutorisations: p.nb_autorisations, note: p.note,
  dossierStatus: p.dossier_status, dossierObservations: p.dossier_observations || '',
  authorizationStatus: p.authorization_status, authorizationReference: p.authorization_reference || '',
  authorizationIssueDate: p.authorization_issue_date || '', authorizationExpiryDate: p.authorization_expiry_date || '',
  authorizationObservations: p.authorization_observations || '', nonComplianceReason: p.non_compliance_reason || '',
  authorizationAgentId: p.authorization_agent_id, authorizationUpdatedAt: p.authorization_updated_at,
  dossierUpdatedAt: p.dossier_updated_at, dossierUpdatedBy: p.dossier_updated_by,
  authoritySignerName: p.authority_signer_name || '', authoritySignerTitle: p.authority_signer_title || '',
  authorizationSubmittedToDgAt: p.authorization_submitted_to_dg_at || '',
  verificationToken: p.authorization_verification_token, archivedAt: p.archived_at,
})
const toDocument = d => ({ id: d.id, pmeId: d.pme_id, name: d.document_name, required: d.is_required, status: d.status, path: d.storage_path, filename: d.original_filename, mime: d.mime_type, size: d.file_size, observations: d.observations, rejectionReason: d.rejection_reason, reviewedBy: d.reviewed_by, createdAt: d.created_at, updatedAt: d.updated_at })
const toInspection = x => ({ id: x.id, pmeId: x.pme_id, appointmentId: x.appointment_id, result: x.result, observations: x.observations, date: x.inspection_date, visitedAt: x.visited_at, visitLatitude: x.visit_latitude, visitLongitude: x.visit_longitude, visitLocationStatus: x.visit_location_status, nonConformities: x.non_conformities, recommendations: x.recommendations, followUp: x.follow_up, inspectorId: x.inspector_id, inspectorName: x.inspector_name, createdAt: x.created_at })
const toAppointment = x => ({ id: x.id, pmeId: x.pme_id, scheduledAt: x.scheduled_at, location: x.location, inspectorId: x.inspector_id, inspectorName: x.inspector_name, instructions: x.instructions, status: x.status, statusReason: x.status_reason || '', statusObservations: x.status_observations || '', validationReason: x.validation_reason || '', validatedAt: x.validated_at || null, validatedBy: x.validated_by || null, createdBy: x.created_by, updatedBy: x.updated_by, createdAt: x.created_at, updatedAt: x.updated_at })
const toInspectionNotification = row => ({
  id: row.id,
  pmeId: row.pme_id,
  pmeName: row.pme_name,
  dossierReference: row.dossier_reference,
  oldStatus: row.old_status,
  newStatus: row.new_status,
  transitionReason: row.transition_reason,
  validatedBy: row.validated_by,
  validatedByName: row.validated_by_name,
  createdAt: row.created_at,
  readAt: row.read_at,
})
const toPendingInspection = row => ({
  pmeId: row.pme_id,
  pmeName: row.pme_name,
  dossierReference: row.dossier_reference,
  address: row.address,
  communes: row.communes,
  contactName: row.contact_name,
  phone: row.phone,
  contactRole: row.contact_role,
  dossierObservations: row.dossier_observations,
  authorizationObservations: row.authorization_observations,
  transmittedAt: row.transmitted_at,
  validatedBy: row.validated_by,
  validatedByName: row.validated_by_name,
  validationReason: row.validation_reason,
  requiredDocuments: row.required_documents || [],
})
const toInspectionAttachment = x => ({ id: x.id, pmeId: x.pme_id, appointmentId: x.appointment_id, reportId: x.report_id, path: x.storage_path, fileName: x.file_name, mimeType: x.mime_type, fileSize: x.file_size, uploadedBy: x.uploaded_by, uploadedAt: x.uploaded_at, isActive: x.is_active, captureSource: x.capture_source, capturedAt: x.captured_at, latitude: x.latitude, longitude: x.longitude, locationStatus: x.location_status })
const toPhysicalInspectionDocument = x => ({ id: x.id, pmeId: x.pme_id, appointmentId: x.appointment_id, name: x.document_name, expected: x.is_expected, status: x.status, observations: x.observations, checkedAt: x.checked_at, checkedBy: x.checked_by, createdBy: x.created_by, updatedBy: x.updated_by, createdAt: x.created_at, updatedAt: x.updated_at })
const toHistory = h => ({ ...h, actor: h.actor_id })
const toAchat = (a) => ({
  id: a.id, pmeId: a.pme_id, date: a.date, qte: a.qte, detail: a.detail || [],
  designation: a.designation || '', unite: a.unite || 'sacs',
  prixUnitaire: a.prix_unitaire, devise: a.devise || '', montantTotal: a.montant_total,
  exchangeRateCdfPerUsd: a.taux_cdf_par_usd, montantCdf: a.montant_cdf, montantUsd: a.montant_usd,
  status: a.status || 'VALIDE',
})
const toMoratorium = row => ({
  id: row.id, pmeId: row.pme_id, startsOn: row.starts_on, expiresOn: row.expires_on,
  durationDays: row.duration_days, reason: row.reason, observations: row.observations || '',
  attachmentPath: row.attachment_path || '', attachmentName: row.attachment_name || '',
  grantedByName: row.granted_by_name || 'Non renseigné', grantedByEmail: row.granted_by_email || '',
  createdAt: row.created_at,
})
const sortMoratoriaLatestFirst = rows => [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
const isTrashBagPurchase = purchase => {
  const designation = normalize(purchase.designation).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-_]+/g, ' ')
  const unit = normalize(purchase.unite).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-_]+/g, ' ')
  return /\bsacs?\s*(?:(?:a|pour)\s*)?poubelles?\b/.test(designation)
    && /^sacs?(?:\s+poubelles?)?$/.test(unit)
}
const getPurchaseAmounts = purchase => {
  const total = Number(purchase.montantTotal)
  const cdf = purchase.montantCdf == null
    ? (purchase.devise === 'CDF' && purchase.montantTotal != null ? total : null)
    : Number(purchase.montantCdf)
  const usd = purchase.montantUsd == null
    ? (purchase.devise === 'USD' && purchase.montantTotal != null ? total : null)
    : Number(purchase.montantUsd)
  return { cdf, usd }
}
const formatMoney = (amount, currency) => amount == null
  ? '—'
  : `${Number(amount).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
const getMoratoriumStatus = (moratorium, today) => {
  if (!moratorium) return { code: 'none', daysRemaining: null }
  const daysUntilStart = Math.ceil((Date.parse(`${moratorium.startsOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000)
  const daysRemaining = Math.ceil((Date.parse(`${moratorium.expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000)
  if (daysUntilStart > 0) return { code: 'upcoming', daysRemaining, daysUntilStart }
  if (daysRemaining < 0) return { code: 'expired', daysRemaining }
  if (daysRemaining <= MORATORIUM_WARNING_DAYS) return { code: 'soon', daysRemaining }
  return { code: 'active', daysRemaining }
}
const pmePayload = (p) => ({
  nom: p.nom.trim(), type: p.type || '', num_aut: p.numAut || '', date_aut: p.dateAut || null, exp_aut: p.expAut || null,
  date_agr: p.dateAgr || null, exp_agr: p.expAgr || null, contact: p.contact || '', fonction: p.fonction || '',
  tel: p.tel || '', email: p.email || '', adresse: p.adresse || '', communes: p.communes || '', quartiers: p.quartiers || '',
  statut_juridique: p.statutJuridique || '', source: p.source || '', nb_autorisations: Number(p.nbAutorisations ?? 1), note: p.note || '',
})
const fetchAll = async (table, orderColumn, ascending = true) => {
  const all = []
  let offset = 0
  let total = 0
  do {
    const { data, error, count } = await supabase.from(table).select('*', { count: 'exact' })
      .order(orderColumn, { ascending }).range(offset, offset + 499)
    if (error) throw error
    all.push(...data)
    total = count ?? all.length
    if (!data.length) break
    offset += data.length
  } while (offset < total)
  return all
}
const isMissingSchemaTable = (error, table) => error?.code === 'PGRST205'
  && String(error.message || '').includes(`public.${table}`)

const dateKeyInKinshasa = value => {
  if (!value) return ''
  const date = String(value)
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Africa/Kinshasa', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(date))
  const part = type => parts.find(item => item.type === type)?.value || ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

const makeDashboardBuckets = (period, now = new Date()) => {
  const today = dateKeyInKinshasa(now.toISOString())
  const [year, month, day] = today.split('-').map(Number)
  const size = period === 'day' ? 14 : period === 'month' ? 12 : 5
  return Array.from({ length: size }, (_, index) => {
    const offset = index - size + 1
    const date = period === 'day'
      ? new Date(Date.UTC(year, month - 1, day + offset))
      : period === 'month'
        ? new Date(Date.UTC(year, month - 1 + offset, 1))
        : new Date(Date.UTC(year + offset, 0, 1))
    const key = period === 'day'
      ? date.toISOString().slice(0, 10)
      : period === 'month'
        ? date.toISOString().slice(0, 7)
        : date.toISOString().slice(0, 4)
    const label = period === 'day'
      ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: '2-digit', month: '2-digit' }).format(date)
      : period === 'month'
        ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'short' }).format(date).replace('.', '')
        : key
    return { key, label }
  })
}

const bucketKeyFor = (value, period) => {
  const date = dateKeyInKinshasa(value)
  return period === 'day' ? date : period === 'month' ? date.slice(0, 7) : date.slice(0, 4)
}

const aggregateBuckets = (items, buckets, period, getDate, getValue = () => 1) => {
  const values = new Map(buckets.map(bucket => [bucket.key, 0]))
  for (const item of items) {
    const key = bucketKeyFor(getDate(item), period)
    if (values.has(key)) values.set(key, values.get(key) + Number(getValue(item) || 0))
  }
  return buckets.map(bucket => ({ ...bucket, value: values.get(bucket.key) }))
}

function HorizontalBarChart({ title, data, format = value => value.toLocaleString('fr-FR'), note }) {
  const max = Math.max(1, ...data.map(item => item.value))
  const colors = ['#245b91', '#348b78', '#bf7a2a', '#7357a3', '#bd5260', '#3985a8', '#788b3f', '#9b6549']
  return <section className="dashboard-chart" aria-label={title}>
    <h3>{title}</h3>
    {note && <p className="chart-note">{note}</p>}
    {data.length ? <div className="horizontal-bars" role="list">
      {data.map((item, index) => <div className="horizontal-bar-row" role="listitem" key={item.label} style={{ '--bar-color': colors[index % colors.length] }}>
        <span className="horizontal-bar-label">{item.label}</span>
        <span className="horizontal-bar-track"><span className="horizontal-bar-fill" style={{ width: `${item.value ? Math.max(2, item.value / max * 100) : 0}%` }} /></span>
        <strong className="horizontal-bar-value">{format(item.value)}</strong>
      </div>)}
    </div> : <p className="chart-empty">Aucune donnée disponible pour cette période.</p>}
  </section>
}

function DashboardStatSection({ title, cards, chart, note }) {
  return <section className="dashboard-stat-section">
    <div className="dashboard-stat-summary">
      <h2>{title}</h2>
      <div className="cards dashboard-stat-cards">
        {cards.map(card => <div className={`card${card.onClick ? '' : ' static'}`} key={card.label} onClick={card.onClick}>
          <b>{typeof card.value === 'number' ? card.value.toLocaleString('fr-FR') : card.value}</b><span>{card.label}</span>
        </div>)}
      </div>
      {note && <p className="metric-note">{note}</p>}
    </div>
    <div className="dashboard-stat-visual">{chart}</div>
  </section>
}

function DashboardPrioritySection({ title, cards, className = '', note }) {
  return <section className={`dashboard-priority-section ${className}`}>
    <h2>{title}</h2>
    {note && <p className="metric-note">{note}</p>}
    <div className="dashboard-priority-cards">
      {cards.map(card => <button
        className={`dashboard-priority-card ${card.tone}`}
        key={card.label}
        onClick={card.onClick}
        aria-label={`Consulter ${card.label.toLowerCase()} : ${card.value} PME`}
      >
        <strong>{card.value.toLocaleString('fr-FR')}</strong>
        <span>{card.label}</span>
        <small>Consulter la liste <span aria-hidden="true">→</span></small>
      </button>)}
    </div>
  </section>
}

function TrendBarChart({ title, data, format = value => value.toLocaleString('fr-FR'), note }) {
  const max = Math.max(1, ...data.map(item => item.value))
  return <section className="dashboard-chart" aria-label={title}>
    <h3>{title}</h3>
    {note && <p className="chart-note">{note}</p>}
    {data.length ? <div className="trend-scroll">
      <div className="trend-bars" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(24px, 1fr))` }}>
        {data.map((item, index) => <div className="trend-bar-column" key={item.key} title={`${item.label} : ${format(item.value)}`} style={{ '--trend-color': ['#245b91', '#348b78', '#bf7a2a', '#7357a3', '#bd5260', '#3985a8', '#788b3f', '#9b6549'][index % 8] }}>
          <strong>{format(item.value)}</strong>
          <div className="trend-bar-area"><span style={{ height: `${item.value ? Math.max(3, item.value / max * 100) : 0}%` }} /></div>
          <small>{item.label}</small>
        </div>)}
      </div>
    </div> : <p className="chart-empty">Aucune donnée disponible pour cette période.</p>}
  </section>
}

export default function App() {
  const isTerrainRoute = window.location.pathname.replace(/\/+$/, '') === '/terrain'
  const [session, setSession] = useState(undefined)
  const [networkAvailable, setNetworkAvailable] = useState(navigator.onLine)
  const [accessRefreshRevision, setAccessRefreshRevision] = useState(0)
  const sessionRef = useRef(null)
  const [role, setRole] = useState(null)
  const [permissions, setPermissions] = useState([])
  const [permissionsVerified, setPermissionsVerified] = useState(false)
  const [dataReady, setDataReady] = useState(false)
  const [accessError, setAccessError] = useState('')
  const [bootstrapAvailable, setBootstrapAvailable] = useState(null)
  const [authBusy, setAuthBusy] = useState(false)
  const [authNotice, setAuthNotice] = useState('')
  const [passwordRecovery, setPasswordRecovery] = useState(false)
  const [pmes, setPmes] = useState([])
  const [archivedPmes, setArchivedPmes] = useState([])
  const [achats, setAchats] = useState([])
  const [moratoria, setMoratoria] = useState([])
  const [moratoriaAvailable, setMoratoriaAvailable] = useState(true)
  const [documents, setDocuments] = useState([])
  const [inspections, setInspections] = useState([])
  const [inspectionAppointments, setInspectionAppointments] = useState([])
  const [inspectionAgents, setInspectionAgents] = useState([])
  const [inspectionAppointmentHistory, setInspectionAppointmentHistory] = useState([])
  const [inspectionNotifications, setInspectionNotifications] = useState([])
  const [pendingInspectionDetails, setPendingInspectionDetails] = useState([])
  const [physicalInspectionDocuments, setPhysicalInspectionDocuments] = useState([])
  const [inspectionDocumentHistory, setInspectionDocumentHistory] = useState([])
  const [inspectionAttachments, setInspectionAttachments] = useState([])
  const [inspectionAttachmentHistory, setInspectionAttachmentHistory] = useState([])
  const [inspectorDashboardStats, setInspectorDashboardStats] = useState(null)
  const [dossierHistory, setDossierHistory] = useState([])
  const [authorizationHistory, setAuthorizationHistory] = useState([])
  const [verificationResult, setVerificationResult] = useState(undefined)
  const [certificate, setCertificate] = useState(null)
  const [cfg, setCfg] = useState({
    alerte: 30, inactif: 90,
    taux_cdf_par_usd: DEFAULT_CDF_PER_USD,
  })
  const [pricingDraft, setPricingDraft] = useState({ taux_cdf_par_usd: DEFAULT_CDF_PER_USD })
  const [purchasePricingAvailable, setPurchasePricingAvailable] = useState(false)
  const [purchaseBusy, setPurchaseBusy] = useState(false)
  const purchaseSubmissionLock = useRef(false)
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState('dash')
  const [summaryQuery, setSummaryQuery] = useState('')
  const [summaryAuthorizationFilter, setSummaryAuthorizationFilter] = useState('')
  const [summaryMoratoriumFilter, setSummaryMoratoriumFilter] = useState('')
  const [summarySort, setSummarySort] = useState('name')
  const [summarySortDirection, setSummarySortDirection] = useState('asc')
  const [moratoriumFormOpen, setMoratoriumFormOpen] = useState(false)
  const [moratoriumHistoryPme, setMoratoriumHistoryPme] = useState(null)
  const [moratoriumBusy, setMoratoriumBusy] = useState(false)
  const [moratoriumNotice, setMoratoriumNotice] = useState('')
  const [moratoriumToday, setMoratoriumToday] = useState(todayKinshasa())
  const moratoriumSubmissionLock = useRef(false)
  const [dashboardPeriod, setDashboardPeriod] = useState('month')
  const [dashboardActivities, setDashboardActivities] = useState([])
  const [dashboardActivityBusy, setDashboardActivityBusy] = useState(false)
  const [q, setQ] = useState('')
  const [fType, setFType] = useState('')
  const [fCommune, setFCommune] = useState('')
  const [fRegisteredFrom, setFRegisteredFrom] = useState('')
  const [fRegisteredTo, setFRegisteredTo] = useState('')
  const [fStatAut, setFStatAut] = useState('')
  const [fStatMin, setFStatMin] = useState('')
  const [fDossierStatus, setFDossierStatus] = useState('')
  const [fDashboardDossierCategory, setFDashboardDossierCategory] = useState('')
  const [fAuthorizationStatus, setFAuthorizationStatus] = useState('')
  const [authorizationQueryStatus, setAuthorizationQueryStatus] = useState('')
  const [authorizationFilterIds, setAuthorizationFilterIds] = useState([])
  const [authorizationFilterCount, setAuthorizationFilterCount] = useState(0)
  const [authorizationFilterLoading, setAuthorizationFilterLoading] = useState(false)
  const authorizationQueryRequest = useRef(0)
  const [fInspectorArchiveState, setFInspectorArchiveState] = useState('all')
  const [fYear, setFYear] = useState('')
  const [fTransaction, setFTransaction] = useState('')
  const [fRenewal, setFRenewal] = useState('')
  const [fIncomplete, setFIncomplete] = useState(false)
  const [edit, setEdit] = useState(null)
  const [achatFor, setAchatFor] = useState(null)
  const [detail, setDetail] = useState(null)
  const [staffUsers, setStaffUsers] = useState([])
  const [readerAssignments, setReaderAssignments] = useState([])
  const [readerAssignmentAudit, setReaderAssignmentAudit] = useState([])
  const [staffUsersBusy, setStaffUsersBusy] = useState(false)
  const [activityRows, setActivityRows] = useState([])
  const [recentActivities, setRecentActivities] = useState([])
  const [activityFilters, setActivityFilters] = useState({ actor: '', operation: '', from: '', to: '' })
  const [activityBusy, setActivityBusy] = useState(false)
  const [activityNotification, setActivityNotification] = useState('')
  const [unreadActivityCount, setUnreadActivityCount] = useState(0)
  const activityEntitiesRef = useRef({ pmes: [], achats: [] })
  activityEntitiesRef.current = { pmes: [...pmes, ...archivedPmes], achats }

  useEffect(() => {
    const updateNetwork = () => {
      setNetworkAvailable(navigator.onLine)
      if (!navigator.onLine) {
        purgePrivateOfflineData(sessionRef.current?.user?.id).catch(error => {
          console.error('Échec de la purge des copies privées hors connexion.', error)
          setNotice(`Les copies privées locales n’ont pas pu être purgées : ${error.message}`)
        })
        if (!isTerrainRoute) {
          setPmes([]); setArchivedPmes([]); setAchats([]); setDocuments([]); setInspections([])
          setInspectionAppointments([]); setInspectionAppointmentHistory([])
          setPhysicalInspectionDocuments([]); setInspectionDocumentHistory([])
          setInspectionAttachments([]); setInspectionAttachmentHistory([])
          setDossierHistory([]); setAuthorizationHistory([]); setMoratoria([])
          setDashboardActivities([]); setActivityRows([]); setRecentActivities([])
          setStaffUsers([]); setReaderAssignments([]); setReaderAssignmentAudit([])
          setEdit(null); setAchatFor(null); setDetail(null)
          setMoratoriumFormOpen(false); setMoratoriumHistoryPme(null)
          setNotice('Connexion perdue : les données privées et les formulaires ont été masqués jusqu’à une nouvelle vérification serveur.')
        }
      }
    }
    window.addEventListener('online', updateNetwork)
    window.addEventListener('offline', updateNetwork)
    updateNetwork()
    return () => {
      window.removeEventListener('online', updateNetwork)
      window.removeEventListener('offline', updateNetwork)
    }
  }, [])

  useEffect(() => {
    if (!isTerrainRoute || networkAvailable || !session?.user?.id) return
    purgePrivateOfflineData(session.user.id).catch(error => {
      console.error('Échec de la purge des copies privées locales au chargement hors connexion.', error)
      setNotice(`Les copies privées locales n’ont pas pu être purgées : ${error.message}`)
    })
  }, [isTerrainRoute, networkAvailable, session?.user?.id])

  useEffect(() => {
    const revalidateOnResume = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        setAccessRefreshRevision(revision => revision + 1)
      }
    }
    document.addEventListener('visibilitychange', revalidateOnResume)
    return () => document.removeEventListener('visibilitychange', revalidateOnResume)
  }, [])

  useEffect(() => {
    if (!supabase) return
    let active = true
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true)
      if (isTerrainRoute && event === 'TOKEN_REFRESHED') {
        setAccessRefreshRevision(revision => revision + 1)
      }
      const previousUserId = sessionRef.current?.user?.id
      const nextUserId = nextSession?.user?.id
      if (previousUserId && (event === 'SIGNED_OUT' || nextUserId !== previousUserId)) {
        Promise.all([
          quarantineUserOfflineOperations(previousUserId),
          purgePrivateOfflineData(previousUserId),
        ]).catch(error => {
          console.error('Impossible de protéger les données terrain locales après la déconnexion.', error)
          setAuthNotice(`Les données locales n’ont pas pu être sécurisées : ${error.message}`)
        })
      }
      sessionRef.current = nextSession
      setSession(nextSession)
    })
    supabase.auth.getSession()
      .then(sessionResult => {
        if (!active) return
        if (sessionResult.error) setAuthNotice(`Impossible de charger la session : ${sessionResult.error.message}`)
        sessionRef.current = sessionResult.data?.session ?? null
        setSession(sessionResult.data?.session ?? null)
        return supabase.rpc('admin_bootstrap_available')
      })
      .then(bootstrapResult => {
        if (!active || !bootstrapResult) return
        if (bootstrapResult.error) {
          setBootstrapAvailable(false)
          if (!sessionRef.current) {
            setAuthNotice(`Initialisation admin indisponible : ${bootstrapResult.error.message}. Vérifie que les migrations REGEDEK PME sont appliquées sur le projet Supabase configuré.`)
          }
        } else {
          setBootstrapAvailable(Boolean(bootstrapResult.data))
        }
      })
      .catch(error => {
        if (!active) return
        setBootstrapAvailable(false)
        if (!sessionRef.current) {
          setSession(null)
          setAuthNotice(`Impossible de joindre Supabase : ${error.message}`)
        }
      })
    return () => { active = false; subscription.unsubscribe() }
  }, [])

  const verificationToken = new URLSearchParams(window.location.search).get('verification')
  useEffect(() => {
    if (!verificationToken || !supabase) return
    let active = true
    supabase.rpc('verify_pme_authorization', { verification_token: verificationToken }).then(({ data, error }) => {
      if (!active) return
      if (error) setVerificationResult({ error: error.message })
      else setVerificationResult(Array.isArray(data) ? data[0] || null : data || null)
    })
    return () => { active = false }
  }, [verificationToken])

  useEffect(() => {
    if (!supabase || session === undefined) return
    let cancelled = false
    setDataReady(false); setRole(null); setPermissions([]); setPermissionsVerified(false); setAccessError(''); setNotice(''); setMoratoria([]); setMoratoriaAvailable(true)
    setPmes([]); setArchivedPmes([]); setAchats([]); setDocuments([]); setInspections([]); setInspectionAppointments([])
    setInspectionNotifications([]); setPendingInspectionDetails([])
    setInspectionAgents([])
    setInspectionAppointmentHistory([]); setPhysicalInspectionDocuments([]); setInspectionDocumentHistory([])
    setInspectionAttachments([]); setInspectionAttachmentHistory([]); setDossierHistory([]); setAuthorizationHistory([])
    setInspectorDashboardStats(null)
    setStaffUsers([]); setReaderAssignments([]); setReaderAssignmentAudit([])
    const load = async () => {
      if (!session) {
        setRole(null); setPermissions([]); setPmes([]); setArchivedPmes([]); setAchats([]); setDataReady(true)
        return
      }
      if (isTerrainRoute && !networkAvailable) {
        setRole('offline')
        setPermissions([])
        setPermissionsVerified(false)
        setPmes([]); setArchivedPmes([]); setAchats([])
        setMoratoria([]); setDocuments([]); setInspections([]); setInspectionAppointments([])
        setInspectionAppointmentHistory([]); setPhysicalInspectionDocuments([]); setInspectionDocumentHistory([])
        setInspectionAttachments([]); setInspectionAttachmentHistory([]); setDossierHistory([]); setAuthorizationHistory([])
        setDataReady(true)
        return
      }

      let staff = null
      const { data, error } = await supabase.from('staff_profiles').select('role').eq('user_id', session.user.id).maybeSingle()
      if (error) throw error
      staff = data
      if (!staff && session.user.email?.toLowerCase() === FIRST_ADMIN_EMAIL) {
        const { data: canBootstrap, error: bootstrapCheckError } = await supabase.rpc('admin_bootstrap_available')
        if (bootstrapCheckError) throw bootstrapCheckError
        setBootstrapAvailable(Boolean(canBootstrap))
        if (canBootstrap) {
          const { error: bootstrapError } = await supabase.rpc('bootstrap_first_admin')
          if (bootstrapError) throw bootstrapError
          const result = await supabase.from('staff_profiles').select('role').eq('user_id', session.user.id).single()
          staff = result.data
          if (result.error) throw result.error
          setBootstrapAvailable(false)
        }
      }
      const nextRole = staff?.role ?? null
      if (!nextRole) {
        if (cancelled) return
        setRole(null); setPermissions([]); setPmes([]); setAchats([]); setDataReady(true)
        return
      }
      const { data: currentPermissions, error: permissionError } = await supabase.rpc('my_permissions')
      if (permissionError) throw permissionError
      try {
        await purgePrivateOfflineData(session.user.id)
      } catch (error) {
        setNotice(`Les anciennes copies PME et documents n’ont pas pu être purgées : ${error.message}`)
      }
      if (currentPermissions?.includes('inspection.create')) {
        try {
          await releaseQuarantinedOfflineOperations(session.user.id)
        } catch (error) {
          setNotice(`Les brouillons en quarantaine n’ont pas pu être réactivés : ${error.message}`)
        }
      }
      setPermissionsVerified(true)
      if (nextRole === 'disabled') {
        if (cancelled) return
        setRole(null); setPermissions([]); setPmes([]); setArchivedPmes([]); setAchats([]); setDataReady(true)
        return
      }
      if (!currentPermissions?.length) {
        try {
          await quarantineUserOfflineOperations(session.user.id)
        } catch (error) {
          setAuthNotice(`Les opérations locales n’ont pas pu être mises en quarantaine : ${error.message}`)
        }
        if (cancelled) return
        setRole(null); setPermissions([]); setPmes([]); setArchivedPmes([]); setAchats([]); setDataReady(true)
        return
      }
      if (nextRole === 'inspecteur' && !isTerrainRoute) {
        const { error: dueInspectionsError } = await supabase.rpc('activate_due_assigned_inspections')
        if (dueInspectionsError) throw dueInspectionsError
        const [
          inspectorPmeRows,
          statsResult,
          inspectionRows,
          appointmentRows,
          appointmentHistoryRows,
          pendingInspectionResult,
          notificationRows,
          documentRows,
          physicalDocumentRows,
          physicalDocumentHistoryRows,
          attachmentRows,
          attachmentHistoryRows,
        ] = await Promise.all([
          fetchAll('pmes', 'id'),
          supabase.rpc('inspector_dashboard_stats'),
          fetchAll('pme_inspection_reports', 'inspection_date', false),
          fetchAll('pme_inspection_appointments', 'scheduled_at', false),
          fetchAll('pme_inspection_appointment_history', 'created_at', false),
          supabase.rpc('list_inspector_pending_pmes'),
          fetchAll('pme_inspection_notifications', 'created_at', false),
          fetchAll('pme_documents', 'created_at', false),
          fetchAll('pme_physical_inspection_documents', 'created_at', false),
          fetchAll('pme_physical_inspection_document_history', 'created_at', false),
          fetchAll('pme_inspection_attachments', 'uploaded_at', false),
          fetchAll('pme_inspection_attachment_history', 'created_at', false),
        ])
        if (statsResult.error) throw statsResult.error
        if (pendingInspectionResult.error) throw pendingInspectionResult.error
        if (cancelled) return
        const registryPmes = inspectorPmeRows.map(toPme)
        setRole(nextRole); setPermissions(currentPermissions); setPmes(registryPmes); setArchivedPmes([])
        setAchats([]); setMoratoria([])
        setDocuments(documentRows.map(toDocument))
        setInspections(inspectionRows.map(toInspection))
        setInspectionAppointments(appointmentRows.map(toAppointment))
        setInspectionAppointmentHistory(appointmentHistoryRows)
        setInspectionNotifications(notificationRows.map(toInspectionNotification))
        setPendingInspectionDetails((pendingInspectionResult.data || []).map(toPendingInspection))
        setPhysicalInspectionDocuments(physicalDocumentRows.map(toPhysicalInspectionDocument))
        setInspectionDocumentHistory(physicalDocumentHistoryRows)
        setInspectionAttachments(attachmentRows.map(toInspectionAttachment))
        setInspectionAttachmentHistory(attachmentHistoryRows)
        setDossierHistory([]); setAuthorizationHistory([])
        setInspectorDashboardStats(Array.isArray(statsResult.data) ? statsResult.data[0] || null : statsResult.data)
        setDataReady(true)
        return
      }
      if (isTerrainRoute) {
        if (cancelled) return
        setRole(nextRole); setPermissions(currentPermissions || []); setPmes([]); setArchivedPmes([]); setAchats([])
        setMoratoria([]); setDocuments([]); setInspections([]); setInspectionAppointments([])
        setInspectionAppointmentHistory([]); setPhysicalInspectionDocuments([]); setInspectionDocumentHistory([])
        setInspectionAttachments([]); setInspectionAttachmentHistory([]); setDossierHistory([]); setAuthorizationHistory([])
        setDataReady(true)
        return
      }
      const inspectionAccess = currentPermissions?.includes('inspection.read')
      const [pmeRows, achatRows, settingsResult, documentRows, dossierRows, authorizationRows, inspectionRows, appointmentRows, appointmentHistoryRows, physicalDocumentRows, physicalDocumentHistoryRows, attachmentRows, attachmentHistoryRows] = await Promise.all([
        fetchAll('pmes', 'id'),
        fetchAll('achats', 'date', false),
        supabase.from('settings').select('*').eq('id', true).single(),
        fetchAll('pme_documents', 'created_at', false),
        fetchAll('pme_dossier_history', 'created_at', false),
        fetchAll('pme_authorization_history', 'created_at', false),
        inspectionAccess ? fetchAll('pme_inspection_reports', 'inspection_date', false) : Promise.resolve([]),
        inspectionAccess ? fetchAll('pme_inspection_appointments', 'scheduled_at', false) : Promise.resolve([]),
        inspectionAccess ? fetchAll('pme_inspection_appointment_history', 'created_at', false) : Promise.resolve([]),
        inspectionAccess ? fetchAll('pme_physical_inspection_documents', 'created_at', false) : Promise.resolve([]),
        inspectionAccess ? fetchAll('pme_physical_inspection_document_history', 'created_at', false) : Promise.resolve([]),
        inspectionAccess ? fetchAll('pme_inspection_attachments', 'uploaded_at', false) : Promise.resolve([]),
        inspectionAccess ? fetchAll('pme_inspection_attachment_history', 'created_at', false) : Promise.resolve([]),
      ])
      if (settingsResult.error) throw settingsResult.error
      let moratoriumRows = []
      try {
        moratoriumRows = await fetchAll('pme_moratoria', 'created_at', false)
      } catch (error) {
        if (!isMissingSchemaTable(error, 'pme_moratoria')) throw error
        setMoratoriaAvailable(false)
      }
      if (cancelled) return
      const allPmes = pmeRows.map(toPme)
      const settings = settingsResult.data
      setRole(nextRole); setPermissions(currentPermissions); setPmes(allPmes.filter(p => !p.archivedAt)); setArchivedPmes(allPmes.filter(p => p.archivedAt)); setAchats(achatRows.map(toAchat)); setMoratoria(sortMoratoriaLatestFirst(moratoriumRows.map(toMoratorium))); setDocuments(documentRows.map(toDocument)); setInspections(inspectionRows.map(toInspection)); setInspectionAppointments(appointmentRows.map(toAppointment)); setInspectionAppointmentHistory(appointmentHistoryRows); setPhysicalInspectionDocuments(physicalDocumentRows.map(toPhysicalInspectionDocument)); setInspectionDocumentHistory(physicalDocumentHistoryRows); setInspectionAttachments(attachmentRows.map(toInspectionAttachment)); setInspectionAttachmentHistory(attachmentHistoryRows); setDossierHistory(dossierRows.map(toHistory)); setAuthorizationHistory(authorizationRows.map(toHistory)); setCfg({
        ...settings,
        taux_cdf_par_usd: settings.taux_cdf_par_usd ?? DEFAULT_CDF_PER_USD,
      }); setPricingDraft({
        taux_cdf_par_usd: settings.taux_cdf_par_usd ?? DEFAULT_CDF_PER_USD,
      }); setPurchasePricingAvailable(
        Object.prototype.hasOwnProperty.call(settings, 'taux_cdf_par_usd'),
      ); setDataReady(true)
    }
    load().catch(async error => {
      if (cancelled) return
      if (isTerrainRoute && !navigator.onLine) {
        setNetworkAvailable(false)
        return
      }
      setAccessError(error.message)
      setPermissionsVerified(false)
      setDataReady(true)
    })
    return () => { cancelled = true }
  }, [session?.user?.id, session === null, networkAvailable, accessRefreshRevision])

  const signIn = async ({ email, password }) => {
    setAuthBusy(true); setAuthNotice('')
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) setAuthNotice(error.message)
    setAuthBusy(false)
  }
  const createFirstAdmin = async ({ password }) => {
    setAuthBusy(true); setAuthNotice('')
    const { data, error } = await supabase.auth.signUp({
      email: FIRST_ADMIN_EMAIL,
      password,
      options: { emailRedirectTo: window.location.origin },
    })
    if (error) {
      const message = error.message.toLowerCase()
      setAuthNotice(message.includes('already registered') || message.includes('already exists')
        ? `Le compte ${FIRST_ADMIN_EMAIL} existe déjà. Retourne à la connexion; après connexion, son rôle admin sera activé.`
        : error.message)
    }
    else if (data.session) setAuthNotice('Compte créé. Vérification et attribution du rôle administrateur en cours…')
    else if (data.user && (data.user.identities?.length ?? 0) === 0) setAuthNotice(`Le compte ${FIRST_ADMIN_EMAIL} existe déjà. Retourne à la connexion ou utilise « Mot de passe oublié ? »; après connexion, son rôle admin sera activé.`)
    else setAuthNotice(`Un lien de vérification a été envoyé à ${FIRST_ADMIN_EMAIL}. Ouvre-le pour terminer la création du compte admin.`)
    setAuthBusy(false)
  }
  const resetPassword = async ({ email }) => {
    setAuthBusy(true); setAuthNotice('')
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin })
    setAuthNotice(error ? error.message : 'Si un compte existe pour cette adresse, un lien de réinitialisation a été envoyé.')
    setAuthBusy(false)
  }
  const saveNewPassword = async ({ password }) => {
    setAuthBusy(true); setAuthNotice('')
    const { error } = await supabase.auth.updateUser({ password })
    if (error) setAuthNotice(error.message)
    else setPasswordRecovery(false)
    setAuthBusy(false)
  }
  const signOut = async () => {
    setAuthNotice('')
    try {
      const summary = await getOfflineSummary(session?.user?.id)
      if (summary.operations > 0) {
        const accepted = window.confirm(
          `${summary.operations} opération(s) terrain non synchronisée(s) et ${summary.photos} pièce(s) jointe(s) resteront conservées sur cet appareil, mises en quarantaine et non chiffrées. Elles ne seront réactivées qu’après une nouvelle connexion au même compte et une revalidation serveur. Continuer la déconnexion ?`,
        )
        if (!accepted) return
      }
      await quarantineUserOfflineOperations(session?.user?.id)
      await purgePrivateOfflineData(session?.user?.id)
    } catch (error) {
      setAuthNotice(`Les données terrain locales n’ont pas pu être sécurisées : ${error.message}`)
      console.error('Échec de la protection des données terrain locales.', error)
      return
    }
    const { error } = await supabase.auth.signOut()
    if (error) setAuthNotice(`Déconnexion impossible : ${error.message}`)
  }

  const hasPermission = permission => permissions.includes(permission)
  const canEdit = hasPermission('pme.update')
  const canCreatePme = hasPermission('pme.create')
  const canCreatePurchase = hasPermission('purchase.create')
  const canUpdatePurchase = hasPermission('purchase.update')
  const canDeletePurchase = hasPermission('purchase.delete')
  const canValidatePurchases = hasPermission('purchase.validate')
  const canManageMoratoria = hasPermission('moratorium.manage')
  const canReadSummary = hasPermission('pme.read') && hasPermission('purchase.read')
  const canManageDossier = hasPermission('pme.dossier.manage')
  const canManageAuthorization = hasPermission('pme.authorization.manage')
  const canArchivePme = role === 'admin' && hasPermission('pme.archive')
  const canDeletePme = role === 'admin' && hasPermission('pme.delete')
  const canAccessInspections = permissionsVerified && networkAvailable && [
    'inspection.read',
    'inspection.create',
    'inspection.schedule',
    'inspection.schedule.assign',
    'inspection.update',
    'inspection.documents.manage',
  ].some(hasPermission)
  const canCreateInspection = permissionsVerified && networkAvailable && hasPermission('inspection.create')
  const canReadInspections = permissionsVerified && networkAvailable && hasPermission('inspection.read')
  const canManageAssignedAppointments = permissionsVerified && networkAvailable
    && role === 'inspecteur' && canReadInspections && canCreateInspection
  const canAssignInspectionAppointments = permissionsVerified && networkAvailable
    && role === 'inspecteur' && hasPermission('inspection.schedule.assign')
  const canEditAssignedAppointments = permissionsVerified && networkAvailable
    && role === 'inspecteur' && hasPermission('inspection.schedule.manage_assigned')
  const canCancelInspectionSchedules = permissionsVerified && networkAvailable
    && role === 'inspecteur' && hasPermission('inspection.schedule.cancel')
  const canValidateInspectionSchedules = permissionsVerified && networkAvailable
    && role === 'inspecteur' && hasPermission('inspection.schedule.validate')
  const canRejectInspectionSchedules = permissionsVerified && networkAvailable
    && role === 'inspecteur' && hasPermission('inspection.schedule.reject')
  const canRescheduleInspectionSchedules = permissionsVerified && networkAvailable
    && role === 'inspecteur' && hasPermission('inspection.schedule.reschedule')
  const inspectionOnlyRole = isInspectionOnlyRole(role)
  const activeTab = tab
  const canScheduleInspections = permissionsVerified && networkAvailable && (
    hasPermission('inspection.schedule')
    || (role === 'inspecteur' && hasPermission('inspection.schedule.assign'))
    || (role === 'inspecteur' && hasPermission('inspection.attachments.manage'))
  )
  const canUpdateInspections = permissionsVerified && networkAvailable && hasPermission('inspection.update')
  const canManagePhysicalInspectionDocuments = permissionsVerified && networkAvailable && hasPermission('inspection.documents.manage')
  const canManageInspectionAttachments = permissionsVerified && networkAvailable
    && (hasPermission('inspection.attachments.manage') || hasPermission('inspection.schedule'))
  const canRemoveInspectionAttachments = permissionsVerified && networkAvailable && hasPermission('inspection.schedule')
  const canDraftInspection = canCreateInspection
  const canDraftInspectionAttachments = canManageInspectionAttachments
  const canManageDocuments = hasPermission('document.upload') || hasPermission('document.update')
  const canReviewDocuments = hasPermission('document.review')
  const canDeleteDocuments = hasPermission('document.delete')
  const canManageStaff = hasPermission('staff.manage')
  const canReadActivities = hasPermission('activity.read')
  const canReadReports = hasPermission('reports.read')
  const hidePmeInspectionsTab = shouldHideInspectionTab(session?.user?.email)
  const usesSuperAdminDashboard = role === 'admin' || hidePmeInspectionsTab
  const canExportAllData = hasPermission('pme.read')
    && hasPermission('purchase.read')
    && (role === 'agent' || canManageStaff)
  const reportError = (error) => setNotice(`Opération impossible : ${error.message}`)
  const resetAuthorizationFilter = () => {
    authorizationQueryRequest.current += 1
    setFAuthorizationStatus('')
    setAuthorizationQueryStatus('')
    setAuthorizationFilterIds([])
    setAuthorizationFilterCount(0)
    setAuthorizationFilterLoading(false)
  }
  const loadAuthorizationStatusFilter = async status => {
    const requestId = ++authorizationQueryRequest.current
    setAuthorizationQueryStatus(status)
    setAuthorizationFilterIds([])
    setAuthorizationFilterCount(0)
    setAuthorizationFilterLoading(true)
    try {
      const result = await fetchPmeIdsByAuthorizationStatus(supabase, status, todayKinshasa())
      if (requestId !== authorizationQueryRequest.current) return false
      setAuthorizationFilterIds(result.ids)
      setAuthorizationFilterCount(result.count)
      return true
    } catch (error) {
      if (requestId === authorizationQueryRequest.current) {
        setAuthorizationFilterIds([])
        setAuthorizationFilterCount(0)
        reportError(error)
      }
      return false
    } finally {
      if (requestId === authorizationQueryRequest.current) setAuthorizationFilterLoading(false)
    }
  }
  const selectAuthorizationStatus = status => {
    if (!status) {
      resetAuthorizationFilter()
      return
    }
    setFAuthorizationStatus(status)
    if (status === UNCLASSIFIED_AUTHORIZATION_STATUS) {
      authorizationQueryRequest.current += 1
      setAuthorizationQueryStatus('')
      setAuthorizationFilterIds([])
      setAuthorizationFilterCount(0)
      setAuthorizationFilterLoading(false)
      return
    }
    void loadAuthorizationStatusFilter(status)
  }

  useEffect(() => {
    if (!canManageAssignedAppointments || tab !== 'inspections') return
    let active = true
    const activateDueAppointments = async () => {
      const { data, error } = await supabase.rpc('activate_due_assigned_inspections')
      if (error) throw error
      if (Number(data) < 1 || !active) return
      const [appointmentRows, historyRows] = await Promise.all([
        fetchAll('pme_inspection_appointments', 'scheduled_at'),
        fetchAll('pme_inspection_appointment_history', 'created_at', false),
      ])
      if (!active) return
      setInspectionAppointments(appointmentRows.map(toAppointment))
      setInspectionAppointmentHistory(historyRows)
    }
    const timer = window.setInterval(() => {
      activateDueAppointments().catch(reportError)
    }, 60_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [canManageAssignedAppointments, tab])

  useEffect(() => {
    const refreshToday = () => {
      const currentDay = todayKinshasa()
      setMoratoriumToday(previous => previous === currentDay ? previous : currentDay)
    }
    const timer = window.setInterval(refreshToday, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (tab !== 'users' || !canManageStaff) return
    let active = true
    setStaffUsersBusy(true)
    Promise.all([
      supabase.rpc('admin_list_staff'),
      supabase.rpc('admin_list_reader_pme_assignments'),
      supabase.rpc('admin_list_reader_pme_assignment_audit'),
    ]).then(([staffResult, assignmentResult, auditResult]) => {
      if (!active) return
      const error = staffResult.error || assignmentResult.error || auditResult.error
      if (error) reportError(error)
      else {
        setStaffUsers(staffResult.data || [])
        setReaderAssignments(assignmentResult.data || [])
        setReaderAssignmentAudit(auditResult.data || [])
      }
      setStaffUsersBusy(false)
    }).catch(error => {
      if (!active) return
      reportError(error)
      setStaffUsersBusy(false)
    })
    return () => { active = false }
  }, [tab, canManageStaff])

  useEffect(() => {
    if (!permissionsVerified || !(
      permissions.includes('inspection.schedule')
      || permissions.includes('inspection.schedule.assign')
    )) {
      setInspectionAgents([])
      return
    }
    let active = true
    supabase.rpc('list_inspection_agents').then(({ data, error }) => {
      if (!active) return
      if (error) reportError(error)
      else setInspectionAgents(data || [])
    }).catch(reportError)
    return () => { active = false }
  }, [permissionsVerified, permissions])

  useEffect(() => {
    if (tab === 'inspections' && (!canReadInspections || hidePmeInspectionsTab)) setTab('dash')
  }, [tab, canReadInspections, hidePmeInspectionsTab])

  useEffect(() => {
    if (isTerrainRoute || !canReadActivities) return
    let active = true
    const loadLatest = async () => {
      const { data, error } = await supabase.from('staff_activity_log').select('*')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(5)
      if (!active) return
      if (error) reportError(error)
      else setRecentActivities(data || [])
    }
    loadLatest()
    const channel = supabase.channel('staff-activity-notifications')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'staff_activity_log' }, payload => {
        if (!active) return
        const activity = payload.new
        setRecentActivities(current => [activity, ...current.filter(item => item.id !== activity.id)].slice(0, 5))
        setDashboardActivities(current => [activity, ...current.filter(item => item.id !== activity.id)])
        if (activity.actor_id !== session?.user?.id) {
          if (tab !== 'activity') setUnreadActivityCount(current => current + 1)
          setActivityNotification(getActivitySummary(
            activity,
            activityEntitiesRef.current.pmes,
            activityEntitiesRef.current.achats,
          ))
        }
      })
      .subscribe(status => {
        if (active && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          setNotice('Les notifications en temps réel sont indisponibles. Consulte l’onglet Activités pour actualiser le journal.')
        }
      })
    return () => {
      active = false
      supabase.removeChannel(channel)
    }
  }, [isTerrainRoute, canReadActivities, session?.user?.id, tab])

  useEffect(() => {
    if (isTerrainRoute || role !== 'inspecteur' || !session?.user?.id || !networkAvailable) return
    let active = true
    const channel = supabase.channel(`pme-inspection-inbox-${session.user.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'pme_inspection_notifications',
        filter: `recipient_id=eq.${session.user.id}`,
      }, payload => {
        if (!active) return
        if (payload.eventType === 'INSERT') {
          const notification = toInspectionNotification(payload.new)
          setInspectionNotifications(current => [
            notification,
            ...current.filter(item => item.id !== notification.id),
          ].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))))
          setNotice(`Nouvelle PME à inspecter : ${notification.pmeName} (${notification.dossierReference}).`)
          void supabase.from('pmes').select('*').eq('id', notification.pmeId).maybeSingle()
            .then(({ data, error }) => {
              if (!active) return
              if (error) {
                setNotice(`Notification reçue, mais la fiche PME n’a pas pu être actualisée : ${error.message}`)
                return
              }
              if (data) {
                const updatedPme = toPme(data)
                setPmes(current => current.some(pme => String(pme.id) === String(updatedPme.id))
                  ? current.map(pme => String(pme.id) === String(updatedPme.id) ? updatedPme : pme)
                  : [...current, updatedPme])
              }
            })
          void supabase.rpc('list_inspector_pending_pmes').then(({ data, error }) => {
            if (!active) return
            if (error) setNotice(`Notification reçue, mais la liste des inspections n’a pas pu être actualisée : ${error.message}`)
            else setPendingInspectionDetails((data || []).map(toPendingInspection))
          })
        } else if (payload.eventType === 'UPDATE') {
          const notification = toInspectionNotification(payload.new)
          setInspectionNotifications(current => current.map(item => item.id === notification.id ? notification : item))
        }
      })
      .subscribe(status => {
        if (active && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          setNotice('Les alertes d’inspection en temps réel sont indisponibles. Actualise les notifications.')
        }
      })

    return () => {
      active = false
      supabase.removeChannel(channel)
    }
  }, [isTerrainRoute, role, session?.user?.id, networkAvailable])

  useEffect(() => {
    if (isTerrainRoute || role !== 'inspecteur' || !canReadInspections || !session?.user?.id) return
    let active = true
    let refreshTimer
    const refreshInspectionData = async () => {
      try {
        const [appointmentRows, reportRows, historyRows] = await Promise.all([
          fetchAll('pme_inspection_appointments', 'scheduled_at', false),
          fetchAll('pme_inspection_reports', 'inspection_date', false),
          fetchAll('pme_inspection_appointment_history', 'created_at', false),
        ])
        if (!active) return
        setInspectionAppointments(appointmentRows.map(toAppointment))
        setInspections(reportRows.map(toInspection))
        setInspectionAppointmentHistory(historyRows)
      } catch (error) {
        if (active) reportError(error)
      }
    }
    const channel = supabase.channel(`pme-inspection-appointments-${session.user.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'pme_inspection_appointments',
      }, () => {
        if (!active) return
        window.clearTimeout(refreshTimer)
        refreshTimer = window.setTimeout(() => { void refreshInspectionData() }, 150)
      })
      .subscribe(status => {
        if (active && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          setNotice('Les rendez-vous en temps réel sont indisponibles. Actualise la page pour récupérer les dernières données.')
        }
      })
    return () => {
      active = false
      window.clearTimeout(refreshTimer)
      supabase.removeChannel(channel)
    }
  }, [isTerrainRoute, role, canReadInspections, session?.user?.id])

  useEffect(() => {
    if (isTerrainRoute || !['dash', 'summary'].includes(tab) || !session?.user?.id || !role) return
    let active = true
    let refreshInProgress = false
    let refreshRequested = false
    let refreshTimer
    const refresh = async () => {
      if (!active || document.visibilityState !== 'visible') return
      if (refreshInProgress) {
        refreshRequested = true
        return
      }
      refreshInProgress = true
      try {
        do {
          refreshRequested = false
          try {
            const [pmeRows, purchaseRows, documentRows] = await Promise.all([
              fetchAll('pmes', 'id'),
              fetchAll('achats', 'date', false),
              fetchAll('pme_documents', 'created_at', false),
            ])
            if (!active) return
            const allPmes = pmeRows.map(toPme)
            setPmes(allPmes.filter(pme => !pme.archivedAt))
            setArchivedPmes(allPmes.filter(pme => pme.archivedAt))
            setAchats(purchaseRows.map(toAchat))
            setDocuments(documentRows.map(toDocument))
            if (moratoriaAvailable) {
              try {
                const moratoriaRows = sortMoratoriaLatestFirst((await fetchAll('pme_moratoria', 'created_at', false)).map(toMoratorium))
                if (active) setMoratoria(moratoriaRows)
              } catch (error) {
                if (active && isMissingSchemaTable(error, 'pme_moratoria')) setMoratoriaAvailable(false)
                else if (active) reportError(error)
              }
            }
          } catch (error) {
            if (active) reportError(error)
          }
        } while (active && refreshRequested && document.visibilityState === 'visible')
      } finally {
        refreshInProgress = false
      }
    }
    const scheduleRefresh = () => {
      window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => { void refresh() }, 200)
    }
    const channel = supabase.channel(`administrative-dashboard-${session.user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pmes' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'achats' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pme_documents' }, scheduleRefresh)
      .subscribe(status => {
        if (active && status === 'SUBSCRIBED') scheduleRefresh()
        else if (active && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          setNotice('La mise à jour instantanée du tableau de bord est indisponible. L’actualisation périodique reste active.')
        }
      })
    const interval = window.setInterval(() => { void refresh() }, 30_000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      window.clearInterval(interval)
      window.clearTimeout(refreshTimer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
      supabase.removeChannel(channel)
    }
  }, [isTerrainRoute, tab, session?.user?.id, role, moratoriaAvailable])

  useEffect(() => {
    if (isTerrainRoute || tab !== 'activity' || !canReadActivities) return
    let active = true
    setActivityBusy(true)
    setActivityRows([])
    let query = supabase.from('staff_activity_log').select('*')
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(500)
    if (activityFilters.actor.trim()) query = query.ilike('actor_email', `%${activityFilters.actor.trim()}%`)
    if (activityFilters.operation) query = query.eq('operation', activityFilters.operation)
    if (activityFilters.from) query = query.gte('created_at', new Date(`${activityFilters.from}T00:00:00.000Z`).toISOString())
    if (activityFilters.to) {
      const toExclusive = new Date(`${activityFilters.to}T00:00:00.000Z`)
      toExclusive.setUTCDate(toExclusive.getUTCDate() + 1)
      query = query.lt('created_at', toExclusive.toISOString())
    }
    query.then(({ data, error }) => {
      if (!active) return
      if (error) reportError(error)
      else setActivityRows(data || [])
      setActivityBusy(false)
    }).catch(error => {
      if (!active) return
      reportError(error)
      setActivityBusy(false)
    })
    return () => { active = false }
  }, [isTerrainRoute, tab, canReadActivities, session?.user?.id, activityFilters.actor, activityFilters.operation, activityFilters.from, activityFilters.to])

  const reloadStaffUsers = async () => {
    let staffResult
    let assignmentResult
    let auditResult
    try {
      [staffResult, assignmentResult, auditResult] = await Promise.all([
        supabase.rpc('admin_list_staff'),
        supabase.rpc('admin_list_reader_pme_assignments'),
        supabase.rpc('admin_list_reader_pme_assignment_audit'),
      ])
    } catch (error) {
      reportError(error)
      return false
    }
    const error = staffResult.error || assignmentResult.error || auditResult.error
    if (error) { reportError(error); return false }
    setStaffUsers(staffResult.data || [])
    setReaderAssignments(assignmentResult.data || [])
    setReaderAssignmentAudit(auditResult.data || [])
    return true
  }
  const changeStaffRole = async (email, nextRole) => {
    const { error } = await supabase.rpc('admin_set_staff_role', { p_email: email, p_role: nextRole })
    if (error) { reportError(error); return }
    setNotice(`Rôle mis à jour pour ${email}.`)
    await reloadStaffUsers()
  }
  const changeCustomPermission = async (email, permission, enabled) => {
    const { error } = await supabase.rpc('admin_set_custom_permission', { p_email: email, p_permission: permission, p_enabled: enabled })
    if (error) { reportError(error); return }
    await reloadStaffUsers()
  }
  const changeReaderPmeAssignment = async (readerUserId, pmeId, assigned) => {
    setStaffUsersBusy(true)
    try {
      const { error } = await supabase.rpc('admin_set_reader_pme_assignment', {
        p_reader_user_id: readerUserId,
        p_pme_id: pmeId,
        p_assigned: assigned,
      })
      if (error) reportError(error)
      else {
        setNotice(assigned ? 'PME attribuée au Lecteur.' : 'Affectation PME retirée au Lecteur.')
        await reloadStaffUsers()
      }
    } catch (error) {
      reportError(error)
    } finally {
      setStaffUsersBusy(false)
    }
  }
  const inviteStaff = async ({ email, role: invitedRole }) => {
    setStaffUsersBusy(true)
    const { data, error } = await supabase.functions.invoke('manage-staff', {
      body: { action: 'invite', email, role: invitedRole },
    })
    if (error) reportError(error)
    else setNotice(data?.message || `Invitation envoyée à ${email}.`)
    await reloadStaffUsers()
    setStaffUsersBusy(false)
  }

  const rows = useMemo(() => [...pmes].sort((a, b) => a.id - b.id).map((p, index) => {
    const mine = achats.filter(a => a.pmeId === p.id).sort((a, b) => b.date.localeCompare(a.date))
    const dernier = mine[0]?.date || ''
    const totalSacs = mine.reduce((s, a) => s + Number(a.qte || 0), 0)
    const sAut = statutExp(p.expAut, cfg.alerte)
    const sAgr = statutExp(p.expAgr, cfg.alerte)
    const sAct = statutActivite(dernier, cfg.inactif)
    const transaction = (Number(p.nbAutorisations || 1) > 1 || normalize(p.source).toLowerCase().includes('renouv')) ? 'Renouvellement' : 'Nouvelle autorisation'
    const year = (p.dateAut || p.expAut || '').slice(0, 4)
    const isIncomplete = !p.nom || !p.type || !p.numAut || !p.dateAut || !p.expAut || !p.adresse || !p.tel
    const communes = parseCommunes(p.communes)

    return { ...p, numero: index + 1, mine, dernier, totalSacs, sAut, sAgr, sAct, transaction, year, isIncomplete, communes }
  }), [pmes, achats, cfg])

  const dashboardBuckets = useMemo(() => makeDashboardBuckets(dashboardPeriod), [dashboardPeriod])
  const dashboardPmes = [...pmes, ...archivedPmes]
  const dashboardPmeTrend = aggregateBuckets(dashboardPmes, dashboardBuckets, dashboardPeriod, pme => pme.createdAt)
  const dashboardPurchaseTrend = aggregateBuckets(achats, dashboardBuckets, dashboardPeriod, purchase => purchase.date)
  const validatedPurchases = achats.filter(purchase => purchase.status === 'VALIDE')
  const dashboardAmountTrends = ['CDF', 'USD'].map(currency => ({
    currency,
    data: aggregateBuckets(
      validatedPurchases.filter(purchase => getPurchaseAmounts(purchase)[currency === 'CDF' ? 'cdf' : 'usd'] != null),
      dashboardBuckets,
      dashboardPeriod,
      purchase => purchase.date,
      purchase => getPurchaseAmounts(purchase)[currency === 'CDF' ? 'cdf' : 'usd'],
    ),
  })).filter(series => validatedPurchases.some(purchase => getPurchaseAmounts(purchase)[series.currency === 'CDF' ? 'cdf' : 'usd'] != null))
  const dashboardActivityTrend = aggregateBuckets(dashboardActivities, dashboardBuckets, dashboardPeriod, activity => activity.created_at)
  const activityTotalsByStaff = Object.entries(dashboardActivities.reduce((totals, activity) => {
    const key = bucketKeyFor(activity.created_at, dashboardPeriod)
    if (dashboardBuckets.some(bucket => bucket.key === key)) {
      const name = activity.actor_name || 'Nom non renseigné'
      totals[name] = (totals[name] || 0) + 1
    }
    return totals
  }, {})).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
  const dashboardActivityByStaff = activityTotalsByStaff.length <= 8
    ? activityTotalsByStaff
    : [
      ...activityTotalsByStaff.slice(0, 7),
      {
        label: `Autres (${activityTotalsByStaff.length - 7})`,
        value: activityTotalsByStaff.slice(7).reduce((sum, item) => sum + item.value, 0),
      },
    ]
  const dashboardPurchaseTotals = ['CDF', 'USD'].map(currency => ({
    currency,
    amount: validatedPurchases.reduce((sum, purchase) => sum + (getPurchaseAmounts(purchase)[currency === 'CDF' ? 'cdf' : 'usd'] || 0), 0),
  })).filter(total => validatedPurchases.some(purchase => getPurchaseAmounts(purchase)[total.currency === 'CDF' ? 'cdf' : 'usd'] != null))
  const summaryYear = Number(moratoriumToday.slice(0, 4))
  const moratoriumByPme = new Map()
  for (const moratorium of moratoria) {
    if (!moratoriumByPme.has(moratorium.pmeId)) moratoriumByPme.set(moratorium.pmeId, moratorium)
  }
  const summaryRows = pmes.map(pme => {
    const moratorium = moratoriumByPme.get(pme.id) || null
    const moratoriumStatus = getMoratoriumStatus(moratorium, moratoriumToday)
    const authorizationStatus = getAdministrativeAuthorizationStatus(pme, moratoriumToday)
    const annualTrashBags = achats.filter(purchase => {
      if (purchase.pmeId !== pme.id || purchase.status !== 'VALIDE' || !isTrashBagPurchase(purchase)) return false
      const purchaseYear = Number(String(purchase.date || '').slice(0, 4))
      return purchaseYear === summaryYear && purchase.date <= moratoriumToday
    })
    const trashBagQuantity = annualTrashBags.reduce((sum, purchase) => sum + Number(purchase.qte || 0), 0)
    const trashBagAmounts = annualTrashBags.reduce((totals, purchase) => {
      const amounts = getPurchaseAmounts(purchase)
      if (amounts.cdf != null) { totals.cdf += amounts.cdf; totals.cdfCount += 1 }
      if (amounts.usd != null) { totals.usd += amounts.usd; totals.usdCount += 1 }
      return totals
    }, { cdf: 0, usd: 0, cdfCount: 0, usdCount: 0 })
    if (!annualTrashBags.length) {
      trashBagAmounts.cdf = 0
      trashBagAmounts.usd = 0
    } else {
      if (!trashBagAmounts.cdfCount) trashBagAmounts.cdf = null
      if (!trashBagAmounts.usdCount) trashBagAmounts.usd = null
    }
    return { pme, moratorium, moratoriumStatus, authorizationStatus, trashBagQuantity, trashBagAmounts }
  })
  const filteredSummaryRows = summaryRows
    .filter(row => !summaryQuery.trim() || row.pme.nom.toLowerCase().includes(summaryQuery.trim().toLowerCase()))
    .filter(row => !summaryAuthorizationFilter || row.authorizationStatus === summaryAuthorizationFilter)
    .filter(row => !summaryMoratoriumFilter || row.moratoriumStatus.code === summaryMoratoriumFilter)
    .sort((a, b) => {
      const direction = summarySortDirection === 'asc' ? 1 : -1
      if (summarySort === 'expiry') {
        if (!a.moratorium) return b.moratorium ? 1 : 0
        if (!b.moratorium) return -1
        return a.moratorium.expiresOn.localeCompare(b.moratorium.expiresOn) * direction
      }
      if (summarySort === 'bags') return (a.trashBagQuantity - b.trashBagQuantity) * direction
      return a.pme.nom.localeCompare(b.pme.nom, 'fr', { sensitivity: 'base' }) * direction
    })
  useEffect(() => {
    if (isTerrainRoute || tab !== 'dash' || !canReadActivities || !dashboardBuckets.length) return
    let active = true
    setDashboardActivityBusy(true)
    const loadDashboardActivities = async () => {
      try {
        let offset = 0
        const all = []
        while (true) {
          const { data, error } = await supabase.from('staff_activity_log')
            .select('id, created_at, actor_name')
            .gte('created_at', getDashboardActivityDateRange(dashboardPeriod, dashboardBuckets).from)
            .lt('created_at', getDashboardActivityDateRange(dashboardPeriod, dashboardBuckets).to)
            .order('created_at', { ascending: true })
            .range(offset, offset + 499)
          if (error) throw error
          all.push(...data)
          if (data.length < 500) break
          offset += data.length
        }
        if (active) setDashboardActivities(all)
      } catch (error) {
        if (active) {
          setNotice(`Impossible de charger les activités du tableau de bord : ${error.message}`)
          setDashboardActivities([])
        }
      } finally {
        if (active) setDashboardActivityBusy(false)
      }
    }
    loadDashboardActivities()
    return () => { active = false }
  }, [isTerrainRoute, tab, canReadActivities, dashboardBuckets[0]?.key])

  const communeOptions = useMemo(() => [
    ...COMMUNES_KINSHASA,
    ...new Set(rows.flatMap(r => r.communes).filter(commune => !COMMUNES_KINSHASA.includes(commune))),
  ], [rows])
  const yearOptions = useMemo(() => Array.from(new Set(rows.map(r => r.year).filter(Boolean))).sort((a, b) => b.localeCompare(a)), [rows])
  const documentStats = id => {
    const current = documents.filter(d => d.pmeId === id)
    return { asked: current.filter(d => d.required).length, received: current.filter(d => Boolean(d.path)).length, approved: current.filter(d => d.status === 'VALIDE').length, pending: current.filter(d => d.status === 'EN_ATTENTE_DE_VERIFICATION').length, missing: current.filter(d => d.required && ['MANQUANT', 'REJETE'].includes(d.status)).length }
  }
  const dossierTrackingCounts = useMemo(() => getDossierDashboardCounts(rows, documents), [rows, documents])
  const activePmeIds = useMemo(() => new Set(rows.map(pme => String(pme.id))), [rows])
  const activePmeDocuments = useMemo(
    () => documents.filter(document => activePmeIds.has(String(document.pmeId))),
    [documents, activePmeIds],
  )
  const documentStatusCounts = useMemo(
    () => getDocumentStatusCounts(activePmeDocuments),
    [activePmeDocuments],
  )
  const regulatoryTrackingCounts = useMemo(
    () => getRegulatoryDashboardCounts(rows, moratoriumToday),
    [rows, moratoriumToday],
  )

  const filtered = rows.filter(r =>
    (!q || [r.id, r.numero, String(r.numero).padStart(3, '0'), r.nom, r.contact, r.numAut, r.authorizationReference, r.adresse, r.tel].join(' ').toLowerCase().includes(q.trim().toLowerCase())) &&
    (role !== 'inspecteur' || fInspectorArchiveState === 'all' || (fInspectorArchiveState === 'archived' ? Boolean(r.archivedAt) : !r.archivedAt)) &&
    (!fType || r.type === fType) &&
    (!fCommune || r.communes.includes(fCommune)) &&
    (!fRegisteredFrom || String(r.createdAt || '').slice(0, 10) >= fRegisteredFrom) &&
    (!fRegisteredTo || String(r.createdAt || '').slice(0, 10) <= fRegisteredTo) &&
    (!fStatAut || r.sAut.label === fStatAut) &&
    (!fStatMin || r.sAgr.label === fStatMin) &&
    (!fDossierStatus || (fDossierStatus === UNCLASSIFIED_DOSSIER_STATUS
      ? isUnclassifiedDossierStatus(r.dossierStatus)
      : r.dossierStatus === fDossierStatus)) &&
    (!fAuthorizationStatus || (
      fAuthorizationStatus === UNCLASSIFIED_AUTHORIZATION_STATUS
        ? getDashboardAuthorizationStatus(r, todayKinshasa()) === UNCLASSIFIED_AUTHORIZATION_STATUS
        : authorizationQueryStatus === fAuthorizationStatus
          && authorizationFilterIds.includes(r.id)
          && matchesAdministrativeAuthorizationStatus(r, fAuthorizationStatus, todayKinshasa())
    )) &&
    (!fYear || r.year === fYear) &&
    (!fTransaction || r.transaction === fTransaction) &&
    (!fRenewal || (fRenewal === 'oui' ? r.transaction === 'Renouvellement' : r.transaction !== 'Renouvellement')) &&
    (!fDashboardDossierCategory || matchesDossierDashboardCategory(r, documents, fDashboardDossierCategory)) &&
    (!fIncomplete || r.isIncomplete || documentStats(r.id).missing > 0))

  const count = (f) => rows.filter(f).length
  const horsRegistre = count(r => !normalize(r.source).toLowerCase().includes('registre'))
  const registreSansEcheance = count(r => normalize(r.source).toLowerCase().includes('registre') && !r.expAut)
  const savePme = async (p) => {
    const result = p.id
      ? await supabase.from('pmes').update(pmePayload(p)).eq('id', p.id).select().single()
      : await supabase.from('pmes').insert(pmePayload(p)).select().single()
    if (result.error) { reportError(result.error); return false }
    const saved = toPme(result.data)
    setPmes(current => p.id ? current.map(x => x.id === p.id ? saved : x) : [...current, saved]); setEdit(null); setNotice(p.id ? 'Informations de la PME modifiées et enregistrées directement.' : 'PME enregistrée.'); return true
  }
  const saveDossier = async (id, patch) => {
    const { data, error } = await supabase.from('pmes').update({
      dossier_status: patch.status, dossier_observations: patch.observations,
    }).eq('id', id).select().single()
    if (error) { reportError(error); return false }
    const { data: currentRow, error: refreshError } = await supabase.from('pmes')
      .select('*').eq('id', id).maybeSingle()
    if (refreshError) {
      reportError(new Error(`Dossier enregistré, mais son statut final n’a pas pu être rechargé : ${refreshError.message}`))
      return true
    }
    const savedPme = currentRow ? toPme(currentRow) : toPme(data)
    setPmes(current => current.map(pme => pme.id === id ? savedPme : pme))
    try {
      const history = await fetchAll('pme_dossier_history', 'created_at', false)
      setDossierHistory(history.map(toHistory))
    } catch (historyError) {
      reportError(new Error(`Dossier enregistré, mais l’historique n’a pas pu être rechargé : ${historyError.message}`))
      return true
    }
    setNotice(savedPme.authorizationStatus === 'EN_ATTENTE_INSPECTION'
      ? 'Dossier complet : la PME passe automatiquement en attente d’inspection.'
      : 'Statut du dossier enregistré.')
    return true
  }
  const saveAuthorization = async (id, patch) => {
    const { data, error } = await supabase.from('pmes').update({
      authorization_reference: patch.reference,
      authorization_issue_date: patch.issueDate || null, authorization_expiry_date: patch.expiryDate || null,
      authorization_observations: patch.observations, non_compliance_reason: patch.nonComplianceReason,
      authority_signer_name: patch.signerName,
      authority_signer_title: patch.signerTitle,
    }).eq('id', id).select().single()
    if (error) { reportError(error); return false }
    setPmes(current => current.map(p => p.id === id ? toPme(data) : p))
    const history = await fetchAll('pme_authorization_history', 'created_at', false)
    setAuthorizationHistory(history.map(toHistory)); setNotice('Décision d’autorisation enregistrée.'); return true
  }
  const transitionAuthorization = async (id, status, reason, details = {}) => {
    if (!permissionsVerified || !networkAvailable) {
      reportError(new Error('Une connexion vérifiée est requise pour faire progresser le circuit réglementaire.'))
      return false
    }
    let result
    try {
      result = await supabase.rpc('transition_pme_authorization', {
        p_pme_id: id,
        p_new_status: status,
        p_reason: normalize(reason),
        p_authorization_reference: details.reference || null,
        p_issue_date: details.issueDate || null,
        p_expiry_date: details.expiryDate || null,
        p_signer_name: details.signerName || null,
        p_signer_title: details.signerTitle || null,
        p_observations: details.observations || null,
        p_non_compliance_reason: details.nonComplianceReason || null,
      })
    } catch (requestError) {
      reportError(requestError instanceof Error
        ? requestError
        : new Error('La connexion au serveur a échoué pendant la transition.'))
      return false
    }
    const { data, error } = result
    if (error) { reportError(error); return false }
    const savedRow = Array.isArray(data) ? data[0] : data
    if (!savedRow) {
      reportError(new Error('Supabase n’a retourné aucune PME après la transition.'))
      return false
    }
    const savedPme = toPme(savedRow)
    setPmes(current => current.map(pme => pme.id === savedPme.id ? savedPme : pme))
    let historyWarning = ''
    try {
      const history = await fetchAll('pme_authorization_history', 'created_at', false)
      setAuthorizationHistory(history.map(toHistory))
    } catch (historyError) {
      historyWarning = `Transition enregistrée, mais l’historique n’a pas pu être rechargé : ${historyError.message}`
    }
    if (fAuthorizationStatus) void loadAuthorizationStatusFilter(fAuthorizationStatus)
    setNotice(historyWarning || `Statut réglementaire mis à jour : ${AUTH_LABELS[status] || status}.`)
    return true
  }
  const markInspectionNotificationRead = async notification => {
    if (!session?.user?.id || notification.readAt) return true
    const readAt = new Date().toISOString()
    const { data, error } = await supabase.from('pme_inspection_notifications')
      .update({ read_at: readAt })
      .eq('id', notification.id)
      .eq('recipient_id', session.user.id)
      .is('read_at', null)
      .select()
      .maybeSingle()
    if (error) {
      reportError(error)
      return false
    }
    if (data) {
      const saved = toInspectionNotification(data)
      setInspectionNotifications(current => current.map(item => item.id === saved.id ? saved : item))
    }
    return true
  }
  const refreshDossierHistory = async () => {
    try {
      const history = await fetchAll('pme_dossier_history', 'created_at', false)
      setDossierHistory(history.map(toHistory))
      return ''
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
  const saveDocument = async (document, file) => {
    const pmeId = detail?.id
    if (!pmeId || !document.name.trim()) return false
    let path = document.path || null
    if (file) {
      if (file.size > 10 * 1024 * 1024) { setNotice('Le fichier dépasse la limite de 10 Mo.'); return false }
      const safeName = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')
      path = `${pmeId}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await supabase.storage.from('pme-documents').upload(path, file, { contentType: file.type, upsert: false })
      if (uploadError) { reportError(uploadError); return false }
    }
    const payload = { pme_id: pmeId, document_name: document.name.trim(), is_required: document.required, status: path ? 'EN_ATTENTE_DE_VERIFICATION' : 'MANQUANT', storage_path: path, original_filename: file?.name || document.filename || '', mime_type: file?.type || document.mime || '', file_size: file?.size ?? document.size ?? null, observations: document.observations || '', rejection_reason: '' }
    const { data, error } = document.id
      ? await supabase.from('pme_documents').update(payload).eq('id', document.id).select().single()
      : await supabase.from('pme_documents').insert({ ...payload, created_by: session.user.id }).select().single()
    if (error) {
      if (file && path) {
        const { error: cleanupError } = await supabase.storage.from('pme-documents').remove([path])
        if (cleanupError) {
          setNotice(`Enregistrement impossible : ${error.message}. Le fichier temporaire n’a pas pu être nettoyé : ${cleanupError.message}.`)
          return false
        }
      }
      reportError(error)
      return false
    }
    setDocuments(current => document.id ? current.map(d => d.id === document.id ? toDocument(data) : d) : [toDocument(data), ...current])
    let cleanupWarning = ''
    if (file && document.path && document.path !== path) {
      const { error: cleanupError } = await supabase.storage.from('pme-documents').remove([document.path])
      if (cleanupError) cleanupWarning = `Document remplacé, mais l’ancien fichier n’a pas pu être nettoyé : ${cleanupError.message}.`
    }
    const historyError = await refreshDossierHistory()
    const historyWarning = historyError ? `L’historique n’a pas pu être rechargé : ${historyError}.` : ''
    setNotice([cleanupWarning, historyWarning].filter(Boolean).join(' ') || 'Document enregistré.')
    return true
  }
  const deleteDocument = async doc => {
    const { error } = await supabase.from('pme_documents').delete().eq('id', doc.id)
    if (error) { reportError(error); return }
    setDocuments(current => current.filter(d => d.id !== doc.id))
    let cleanupWarning = ''
    if (doc.path) {
      const { error: storageError } = await supabase.storage.from('pme-documents').remove([doc.path])
      if (storageError) cleanupWarning = `Document retiré du dossier, mais le fichier stocké n’a pas pu être nettoyé : ${storageError.message}.`
    }
    const historyError = await refreshDossierHistory()
    const historyWarning = historyError ? `L’historique n’a pas pu être rechargé : ${historyError}.` : ''
    setNotice([cleanupWarning, historyWarning].filter(Boolean).join(' ') || 'Document supprimé.')
  }
  const reviewDocument = async (doc, status, reason = '') => {
    const { data, error } = await supabase.from('pme_documents').update({ status, rejection_reason: reason, reviewed_by: session.user.id }).eq('id', doc.id).select().single()
    if (error) { reportError(error); return }
    setDocuments(current => current.map(d => d.id === doc.id ? toDocument(data) : d))
    setNotice('Pièce vérifiée et enregistrée.')
    const [pmeRefresh, dossierHistoryRefresh, authorizationHistoryRefresh] = await Promise.allSettled([
      supabase.from('pmes').select('*').eq('id', doc.pmeId).maybeSingle(),
      fetchAll('pme_dossier_history', 'created_at', false),
      fetchAll('pme_authorization_history', 'created_at', false),
    ])
    if (pmeRefresh.status === 'rejected') reportError(pmeRefresh.reason)
    else if (pmeRefresh.value.error) reportError(pmeRefresh.value.error)
    else if (pmeRefresh.value.data) {
      const savedPme = toPme(pmeRefresh.value.data)
      setPmes(current => current.map(pme => pme.id === savedPme.id ? savedPme : pme))
    }
    if (dossierHistoryRefresh.status === 'rejected') reportError(dossierHistoryRefresh.reason)
    else setDossierHistory(dossierHistoryRefresh.value.map(toHistory))
    if (authorizationHistoryRefresh.status === 'rejected') reportError(authorizationHistoryRefresh.reason)
    else setAuthorizationHistory(authorizationHistoryRefresh.value.map(toHistory))
    if (pmeRefresh.status === 'fulfilled'
        && !pmeRefresh.value.error
        && pmeRefresh.value.data?.authorization_status === 'EN_ATTENTE_INSPECTION') {
      setNotice(`Pièce validée. ${pmeRefresh.value.data.nom} passe automatiquement en attente d’inspection.`)
    }
  }
  const updateDocumentObservations = async (doc, observations) => {
    const { data, error } = await supabase.from('pme_documents').update({ observations }).eq('id', doc.id).select().single()
    if (error) { reportError(error); return }
    setDocuments(current => current.map(d => d.id === doc.id ? toDocument(data) : d))
  }
  const syncOfflineOperations = userId => syncPendingOfflineOperations({ supabase, userId })
  const saveInspection = async (pmeId, report) => {
    if (!permissionsVerified || !canAccessInspections || !canCreateInspection) {
      reportError(new Error('Votre session ne dispose pas de la permission pour enregistrer un compte rendu.'))
      return false
    }
    let data
    let error
    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => controller.abort(), 20000)
    try {
      if (role === 'inspecteur' && !report.appointmentId) {
        const result = await supabase.rpc('save_inspector_visit_report', {
          p_operation_id: crypto.randomUUID(),
          p_pme_id: pmeId,
          p_result: report.result,
          p_observations: report.observations,
          p_inspection_date: report.date || undefined,
          p_inspector_name: report.inspectorName.trim(),
          p_visited_at: report.visitedAt || null,
          p_recommendations: report.recommendations || '',
          p_follow_up: report.followUp || '',
          p_non_conformities: report.nonConformities || '',
          p_visit_latitude: report.visitLatitude ?? null,
          p_visit_longitude: report.visitLongitude ?? null,
          p_visit_location_status: report.visitLocationStatus || 'unavailable',
        }).abortSignal(controller.signal)
        data = Array.isArray(result.data) ? result.data[0] : result.data
        error = result.error
      } else {
        const result = await supabase.from('pme_inspection_reports').insert({
          pme_id: pmeId,
          appointment_id: report.appointmentId || null,
          result: report.result,
          observations: report.observations,
          inspection_date: report.date || undefined,
          visited_at: report.visitedAt || null,
          non_conformities: report.nonConformities || '',
          recommendations: report.recommendations || '',
          follow_up: report.followUp || '',
          visit_latitude: report.visitLatitude ?? null,
          visit_longitude: report.visitLongitude ?? null,
          visit_location_status: report.visitLocationStatus || 'unavailable',
          inspector_name: report.inspectorName.trim(),
        }).abortSignal(controller.signal).select().single()
        data = result.data
        error = result.error
      }
    } catch (requestError) {
      void Promise.all([
        fetchAll('pme_inspection_appointments', 'scheduled_at', false),
        fetchAll('pme_inspection_reports', 'inspection_date', false),
      ]).then(([appointmentRows, reportRows]) => {
        setInspectionAppointments(appointmentRows.map(toAppointment))
        setInspections(reportRows.map(toInspection))
      }).catch(() => {})
      reportError(controller.signal.aborted
        ? new Error('Le serveur ne répond pas après 20 secondes. Vérifiez le compte rendu avant de réessayer.')
        : new Error(requestError instanceof Error ? requestError.message : 'La connexion au serveur a échoué.'))
      return false
    } finally {
      window.clearTimeout(timeoutId)
    }
    if (error) { reportError(error); return false }
    if (!data) { reportError(new Error('Le serveur n’a retourné aucun compte rendu.')); return false }
    setInspections(current => [toInspection(data), ...current])
    if (data.appointment_id) {
      const statusController = new AbortController()
      const statusTimeoutId = window.setTimeout(() => statusController.abort(), 15000)
      let appointmentResult
      try {
        appointmentResult = await supabase.from('pme_inspection_appointments').select('*')
          .eq('id', data.appointment_id)
          .abortSignal(statusController.signal)
          .maybeSingle()
      } catch (statusError) {
        void fetchAll('pme_inspection_appointments', 'scheduled_at', false)
          .then(rows => setInspectionAppointments(rows.map(toAppointment)))
          .catch(() => {})
        setNotice(statusController.signal.aborted
          ? 'Compte rendu enregistré, mais la confirmation du nouveau statut a dépassé 15 secondes. Actualisez la liste.'
          : `Compte rendu enregistré, mais le statut n’a pas pu être vérifié : ${statusError.message}`)
        return { ...data, appointmentStatus: null }
      } finally {
        window.clearTimeout(statusTimeoutId)
      }
      if (appointmentResult.error || !appointmentResult.data) {
        setNotice(`Compte rendu enregistré, mais le statut du rendez-vous n’a pas pu être vérifié : ${appointmentResult.error?.message || 'rendez-vous introuvable'}`)
        return { ...data, appointmentStatus: null }
      }
      const updatedAppointment = toAppointment(appointmentResult.data)
      setInspectionAppointments(current => current.map(item => item.id === updatedAppointment.id ? updatedAppointment : item))
      const statusMessage = updatedAppointment.status === 'EFFECTUEE'
        ? 'Compte rendu enregistré. Inspection marquée effectuée.'
        : `Compte rendu enregistré. Le statut reste « ${INSPECTION_APPOINTMENT_LABELS[updatedAppointment.status] || updatedAppointment.status} ».`
      setNotice(statusMessage)
      void fetchAll('pme_inspection_appointment_history', 'created_at', false)
        .then(setInspectionAppointmentHistory)
        .catch(historyError => setNotice(`${statusMessage} Historique non actualisé : ${historyError.message}`))
      return { ...data, appointmentStatus: updatedAppointment.status }
    }
    setNotice('Compte rendu enregistré.')
    return data
  }
  const transitionInspectionAppointment = async (appointmentId, status, scheduledAt, reason, observations) => {
    const inspectorTransition = role === 'inspecteur' && (
      (status === 'VALIDEE' && canValidateInspectionSchedules)
      || (status === 'REJETEE' && canRejectInspectionSchedules)
      || (status === 'REPORTEE' && canRescheduleInspectionSchedules)
      || (status === 'ANNULEE' && canCancelInspectionSchedules)
    )
    if (!permissionsVerified || !networkAvailable || (!canUpdateInspections && !inspectorTransition)) {
      reportError(new Error('Votre session ne dispose pas des autorisations nécessaires pour cette transition.'))
      return false
    }
    const reasonText = normalize(reason)
    if (!reasonText) {
      reportError(new Error('Le motif de cette action est obligatoire.'))
      return false
    }
    const scheduledDate = status === 'REPORTEE' ? new Date(scheduledAt) : null
    if (status === 'REPORTEE' && (!Number.isFinite(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now())) {
      reportError(new Error('Choisissez une nouvelle date et une heure futures valides.'))
      return false
    }
    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => controller.abort(), 20000)
    let result
    try {
      result = await supabase.rpc('transition_inspection_appointment', {
        p_appointment_id: appointmentId,
        p_status: status,
        p_scheduled_at: scheduledDate?.toISOString() || null,
        p_reason: reasonText,
        p_observations: normalize(observations),
      }).abortSignal(controller.signal)
    } catch (error) {
      if (controller.signal.aborted) {
        void fetchAll('pme_inspection_appointments', 'scheduled_at', false)
          .then(rows => setInspectionAppointments(rows.map(toAppointment)))
          .catch(() => {})
      }
      reportError(controller.signal.aborted
        ? new Error('Le serveur ne répond pas après 20 secondes. Actualisez la liste avant de réessayer.')
        : new Error(error instanceof Error ? error.message : 'La connexion au serveur a échoué.'))
      return false
    } finally {
      window.clearTimeout(timeoutId)
    }
    if (result.error) { reportError(result.error); return false }
    const savedRow = Array.isArray(result.data) ? result.data[0] : result.data
    if (!savedRow) {
      reportError(new Error('Le serveur n’a retourné aucun rendez-vous après la transition.'))
      return false
    }
    const saved = toAppointment(savedRow)
    setInspectionAppointments(current => current.map(item => item.id === saved.id ? saved : item))
    const successMessage = status === 'VALIDEE'
      ? 'Inspection validée avec succès.'
      : status === 'REPORTEE'
        ? 'Inspection reportée avec succès.'
        : status === 'REJETEE'
          ? 'Rendez-vous rejeté avec succès.'
          : 'Inspection annulée avec succès.'
    setNotice(successMessage)
    void fetchAll('pme_inspection_appointment_history', 'created_at', false)
      .then(setInspectionAppointmentHistory)
      .catch(error => setNotice(`${successMessage} Historique non actualisé : ${error.message}`))
    return true
  }
  const saveInspectionAppointment = async appointment => {
    const assignedInspectorEdit = Boolean(
      appointment.id
      && role === 'inspecteur'
      && canEditAssignedAppointments
      && String(appointment.inspectorId) === String(session.user.id),
    )
    const supervisorAssignment = Boolean(
      !appointment.id
      && role === 'inspecteur'
      && canAssignInspectionAppointments,
    )
    if (!permissionsVerified || !canAccessInspections
      || (!appointment.id && !canScheduleInspections && !supervisorAssignment)
      || (appointment.id && !canUpdateInspections && !assignedInspectorEdit)) {
      reportError(new Error('Votre session ne dispose pas des autorisations nécessaires pour enregistrer ce rendez-vous.'))
      return false
    }
    if (!appointment.pmeId || !appointment.location.trim() || !appointment.inspectorId || !appointment.inspectorName.trim()) {
      reportError(new Error('Sélectionnez une PME, un inspecteur et renseignez le lieu de l’inspection.'))
      return false
    }
    const scheduledAt = new Date(appointment.scheduledAt)
    if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) {
      reportError(new Error('Choisissez une date et une heure futures valides pour le rendez-vous.'))
      return false
    }
    const sharedPayload = {
      scheduled_at: scheduledAt.toISOString(),
      location: appointment.location.trim(),
      inspector_id: appointment.inspectorId || null,
      inspector_name: appointment.inspectorName.trim(),
      instructions: appointment.instructions.trim(),
    }
    const payload = appointment.id
      ? { ...sharedPayload, updated_by: session.user.id }
      : { ...sharedPayload, pme_id: appointment.pmeId, status: 'PLANIFIEE', created_by: session.user.id, updated_by: session.user.id }
    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => controller.abort(), 20000)
    let result
    try {
      result = appointment.id
        ? assignedInspectorEdit
          ? await supabase.rpc('update_assigned_inspection_appointment_details', {
            p_appointment_id: appointment.id,
            p_scheduled_at: scheduledAt.toISOString(),
            p_location: appointment.location.trim(),
            p_instructions: appointment.instructions.trim(),
            p_reason: normalize(appointment.modificationReason),
          }).abortSignal(controller.signal)
          : await supabase.from('pme_inspection_appointments').update(payload).eq('id', appointment.id).abortSignal(controller.signal).select().single()
        : await supabase.from('pme_inspection_appointments').insert(payload).abortSignal(controller.signal).select().single()
    } catch (error) {
      if (controller.signal.aborted) {
        void fetchAll('pme_inspection_appointments', 'scheduled_at', false)
          .then(rows => setInspectionAppointments(rows.map(toAppointment)))
          .catch(() => {})
      }
      reportError(controller.signal.aborted
        ? new Error('Le serveur ne répond pas après 20 secondes. Vérifiez la liste avant de réessayer.')
        : new Error(error instanceof Error ? error.message : 'La connexion au serveur a échoué.'))
      return false
    } finally {
      window.clearTimeout(timeoutId)
    }
    if (result.error) { reportError(result.error); return false }
    const savedRow = Array.isArray(result.data) ? result.data[0] : result.data
    if (!savedRow) { reportError(new Error('Le serveur n’a retourné aucun rendez-vous.')); return false }
    const saved = toAppointment(savedRow)
    setInspectionAppointments(current => appointment.id
      ? current.some(item => String(item.id) === String(saved.id))
        ? current.map(item => String(item.id) === String(saved.id) ? saved : item)
        : [saved, ...current]
      : [saved, ...current.filter(item => String(item.id) !== String(saved.id))])
    const successMessage = appointment.id ? 'Rendez-vous d’inspection modifié avec succès.' : 'Inspection planifiée avec succès.'
    setNotice(successMessage)
    void fetchAll('pme_inspection_appointment_history', 'created_at', false)
      .then(setInspectionAppointmentHistory)
      .catch(error => setNotice(`${successMessage} Historique non actualisé : ${error.message}`))
    return true
  }
  const savePhysicalInspectionDocument = async document => {
    if (!canManagePhysicalInspectionDocuments) return false
    const payload = {
      pme_id: document.pmeId,
      appointment_id: document.appointmentId || null,
      document_name: document.name.trim(),
      is_expected: document.expected,
      status: document.status,
      observations: document.observations.trim(),
      checked_at: document.status === 'ATTENDU' ? null : document.checkedAt || todayKinshasa(),
      checked_by: document.status === 'ATTENDU' ? null : session.user.id,
    }
    const result = document.id
      ? await supabase.from('pme_physical_inspection_documents').update(payload).eq('id', document.id).select().single()
      : await supabase.from('pme_physical_inspection_documents').insert({ ...payload, created_by: session.user.id, updated_by: session.user.id }).select().single()
    if (result.error) { reportError(result.error); return false }
    const saved = toPhysicalInspectionDocument(result.data)
    setPhysicalInspectionDocuments(current => document.id
      ? current.map(item => item.id === saved.id ? saved : item)
      : [saved, ...current])
    let historyWarning = ''
    try {
      const history = await fetchAll('pme_physical_inspection_document_history', 'created_at', false)
      setInspectionDocumentHistory(history)
    } catch (error) {
      historyWarning = ` Le document est enregistré, mais l’historique n’a pas pu être rechargé : ${error.message}`
    }
    setNotice(historyWarning || 'Document physique d’inspection enregistré et historisé.')
    return true
  }
  const uploadInspectionAttachments = async ({ pmeId, appointmentId = null, reportId = null, files }) => {
    if (!permissionsVerified || !canManageInspectionAttachments || !canAccessInspections) return false
    let failed = false
    for (const file of files) {
      const extension = file.name.split('.').pop()?.toLowerCase() || ''
      const mimeType = file.type || ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' })[extension]
      if (!['image/jpeg', 'image/png', 'application/pdf'].includes(mimeType) || file.size > 10 * 1024 * 1024) {
        setNotice(`Pièce ignorée : ${file.name}. Formats autorisés : JPG, JPEG, PNG et PDF (10 Mo maximum).`)
        failed = true
        continue
      }
      const safeName = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')
      const parent = appointmentId ? `appointment-${appointmentId}` : `report-${reportId}`
      const path = `${pmeId}/${parent}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await supabase.storage.from('pme-inspection-files').upload(path, file, {
        contentType: mimeType,
        upsert: false,
      })
      if (uploadError) {
        reportError(uploadError)
        failed = true
        continue
      }
      const { data, error } = await supabase.from('pme_inspection_attachments').insert({
        pme_id: pmeId,
        appointment_id: appointmentId,
        report_id: reportId,
        storage_path: path,
        file_name: file.name,
        mime_type: mimeType,
        file_size: file.size,
        uploaded_by: session.user.id,
        capture_source: file.captureSource || 'gallery',
        captured_at: file.capturedAt || null,
        latitude: file.latitude ?? null,
        longitude: file.longitude ?? null,
        location_status: file.locationStatus || 'unavailable',
      }).select().single()
      if (error) {
        const { error: cleanupError } = await supabase.storage.from('pme-inspection-files').remove([path])
        reportError(cleanupError
          ? new Error(`${error.message}. Fichier temporaire non nettoyé : ${cleanupError.message}`)
          : error)
        failed = true
        continue
      }
      setInspectionAttachments(current => [toInspectionAttachment(data), ...current])
    }
    try {
      const history = await fetchAll('pme_inspection_attachment_history', 'created_at', false)
      setInspectionAttachmentHistory(history)
    } catch (error) {
      setNotice(`Pièce(s) jointe(s) enregistrée(s), mais l’historique n’a pas pu être rechargé : ${error.message}`)
      return !failed
    }
    if (!failed) setNotice('Pièce(s) jointe(s) ajoutée(s) à l’inspection.')
    return !failed
  }
  const removeInspectionAttachment = async attachment => {
    if (!canRemoveInspectionAttachments || !canAccessInspections) return false
    const { data, error } = await supabase.from('pme_inspection_attachments')
      .update({ is_active: false, deleted_by: session.user.id, deleted_at: new Date().toISOString() })
      .eq('id', attachment.id)
      .eq('is_active', true)
      .select()
      .single()
    if (error) { reportError(error); return false }
    setInspectionAttachments(current => current.map(item => item.id === attachment.id ? toInspectionAttachment(data) : item))
    try {
      const history = await fetchAll('pme_inspection_attachment_history', 'created_at', false)
      setInspectionAttachmentHistory(history)
    } catch (historyError) {
      setNotice(`Pièce retirée de l’inspection; l’historique n’a pas pu être rechargé : ${historyError.message}`)
      return true
    }
    setNotice('Pièce retirée de l’inspection; son historique est conservé.')
    return true
  }
  const openInspectionAttachment = async attachment => {
    const { data, error } = await supabase.storage.from('pme-inspection-files').createSignedUrl(attachment.path, 60)
    if (error) { reportError(error); return }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
  }
  const downloadInspectionAttachment = async attachment => {
    const { data, error } = await supabase.storage.from('pme-inspection-files').download(attachment.path)
    if (error) { reportError(error); return }
    const url = URL.createObjectURL(data)
    const link = document.createElement('a')
    link.href = url
    link.download = attachment.fileName
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const previewInspectionAttachment = async attachment => {
    const { data, error } = await supabase.storage.from('pme-inspection-files').createSignedUrl(attachment.path, 60)
    if (error) { reportError(error); return null }
    return data.signedUrl
  }
  const getDocumentUrl = async doc => {
    const { data, error } = await supabase.storage.from('pme-documents').createSignedUrl(doc.path, 60)
    if (error) { reportError(error); return null }
    return data.signedUrl
  }
  const openDocument = async doc => {
    const url = await getDocumentUrl(doc)
    if (url) window.open(url, '_blank', 'noopener,noreferrer')
  }
  const openCertificate = pme => {
    if (pme.authorizationStatus !== 'AUTORISE' || !pme.authorizationReference || !pme.authorizationIssueDate || !pme.authorizationExpiryDate || !pme.authoritySignerName || !pme.authoritySignerTitle || pme.authorizationExpiryDate < todayKinshasa()) return
    const verifyUrl = new URL(window.location.href)
    verifyUrl.search = ''; verifyUrl.hash = ''
    verifyUrl.searchParams.set('verification', pme.verificationToken)
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&format=svg&data=${encodeURIComponent(verifyUrl.toString())}`
    setCertificate({ pme, verifyUrl: verifyUrl.toString(), qrUrl })
  }
  const setPmeArchived = async (pme, archived) => {
    if (!canArchivePme || !confirm(archived
      ? `Archiver ${pme.nom} ? Ses achats, documents et historiques seront conservés.`
      : `Restaurer ${pme.nom} dans la liste active ?`)) return
    const { error } = await supabase.rpc('set_pme_archived', { p_pme_id: pme.id, p_archived: archived })
    if (error) { reportError(error); return }
    if (archived) {
      setPmes(current => current.filter(item => item.id !== pme.id))
      setArchivedPmes(current => [{ ...pme, archivedAt: new Date().toISOString() }, ...current])
    } else {
      setArchivedPmes(current => current.filter(item => item.id !== pme.id))
      setPmes(current => [...current, { ...pme, archivedAt: null }])
    }
    setDetail(null)
  }
  const deletePme = async pme => {
    if (!canDeletePme || !confirm(`Supprimer définitivement ${pme.nom} ? La suppression sera refusée si des achats, documents ou historiques y sont encore rattachés.`)) return
    const { error } = await supabase.from('pmes').delete().eq('id', pme.id)
    if (error) { reportError(error); return }
    setPmes(current => current.filter(item => item.id !== pme.id))
    setArchivedPmes(current => current.filter(item => item.id !== pme.id))
    setDetail(null)
    setNotice('PME supprimée.')
  }
  const saveAchat = async (a) => {
    if (purchaseSubmissionLock.current) return false
    purchaseSubmissionLock.current = true
    setPurchaseBusy(true)
    try {
    const isTrashBag = isTrashBagPurchase(a)
    if (isTrashBag && !purchasePricingAvailable) {
      reportError(new Error('Applique d’abord la migration de tarification des achats sur le projet Supabase GTWM.'))
      return false
    }
    const hasPrice = isTrashBag || (a.prixUnitaire !== '' && a.prixUnitaire != null)
    const payload = {
      pme_id: a.pmeId, date: a.date, qte: Number(a.qte), detail: a.detail || [],
      designation: isTrashBag ? 'Sacs-poubelle' : a.designation?.trim() || '',
      unite: isTrashBag ? 'sacs' : a.unite?.trim() || 'sacs',
      prix_unitaire: isTrashBag ? DEFAULT_BAG_PRICE_CDF : hasPrice ? Number(a.prixUnitaire) : null,
      devise: isTrashBag ? 'CDF' : hasPrice ? a.devise : null,
    }
    const { data, error } = a.id
      ? await supabase.from('achats').update(payload).eq('id', a.id).select().single()
      : await supabase.from('achats').insert(payload).select().single()
    if (error) { reportError(error); return false }
    setAchats(current => a.id ? current.map(item => item.id === a.id ? toAchat(data) : item) : [...current, toAchat(data)])
    setAchatFor(null); setNotice(a.id ? 'Achat modifié et enregistré.' : 'Achat enregistré.'); return true
    } catch (error) {
      reportError(error); return false
    } finally {
      purchaseSubmissionLock.current = false
      setPurchaseBusy(false)
    }
  }
  const delAchat = async (id) => {
    if (!canDeletePurchase || !confirm('Supprimer cet achat ?')) return
    const { error } = await supabase.from('achats').delete().eq('id', id)
    if (error) { reportError(error); return }
    setAchats(current => current.filter(a => a.id !== id))
  }
  const updatePurchaseStatus = async (purchase, status) => {
    if (!canValidatePurchases || !['EN_ATTENTE', 'VALIDE', 'ANNULE'].includes(status)) return
    const { data, error } = await supabase.from('achats').update({ status }).eq('id', purchase.id).select().single()
    if (error) { reportError(error); return }
    setAchats(current => current.map(item => item.id === purchase.id ? toAchat(data) : item))
    setNotice(`Achat ${status === 'VALIDE' ? 'validé' : status === 'ANNULE' ? 'annulé' : 'remis en attente'}.`)
  }
  const saveMoratorium = async form => {
    if (!canManageMoratoria || !moratoriaAvailable || moratoriumSubmissionLock.current) return
    moratoriumSubmissionLock.current = true
    setMoratoriumBusy(true)
    let uploadedPath = ''
    try {
      if (form.file) {
        const extension = form.file.name.split('.').pop()?.toLowerCase() || ''
        const safeName = form.file.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(-100)
        const uniquePart = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`
        uploadedPath = `${form.pmeId}/${uniquePart}-${safeName || `justificatif.${extension}`}`
        const { error: uploadError } = await supabase.storage.from('pme-moratoria').upload(uploadedPath, form.file, {
          contentType: form.file.type,
          upsert: false,
        })
        if (uploadError) throw uploadError
      }
      const { data, error } = await supabase.from('pme_moratoria').insert({
        pme_id: Number(form.pmeId),
        starts_on: form.startsOn,
        expires_on: form.expiresOn,
        reason: form.reason.trim(),
        observations: form.observations.trim(),
        attachment_path: uploadedPath || null,
        attachment_name: form.file?.name || null,
      }).select().single()
      if (error) throw error
      setMoratoria(current => sortMoratoriaLatestFirst([toMoratorium(data), ...current]))
      setMoratoriumFormOpen(false)
      setMoratoriumNotice(`Moratoire enregistré pour ${pmes.find(pme => pme.id === Number(form.pmeId))?.nom || 'la PME'}.`)
    } catch (error) {
      if (uploadedPath) {
        const { error: cleanupError } = await supabase.storage.from('pme-moratoria').remove([uploadedPath])
        if (cleanupError) {
          setMoratoriumNotice(`Le moratoire n’a pas été enregistré (${error.message}) et le justificatif temporaire n’a pas pu être supprimé (${cleanupError.message}).`)
          setMoratoriumBusy(false)
          return
        }
      }
      setMoratoriumNotice(`Impossible d’enregistrer le moratoire : ${error.message}`)
    } finally {
      moratoriumSubmissionLock.current = false
      setMoratoriumBusy(false)
    }
  }
  const openMoratoriumAttachment = async moratorium => {
    if (!moratorium.attachmentPath) return
    const newWindow = window.open('about:blank', '_blank')
    if (!newWindow) {
      setNotice('Autorise les fenêtres contextuelles pour ouvrir le justificatif.')
      return
    }
    newWindow.opener = null
    const { data, error } = await supabase.storage.from('pme-moratoria').createSignedUrl(moratorium.attachmentPath, 60)
    if (error) {
      newWindow.close()
      reportError(error)
      return
    }
    newWindow.location.replace(data.signedUrl)
  }
  const saveSettings = async (next) => {
    const payload = { alerte: next.alerte, inactif: next.inactif }
    if (purchasePricingAvailable) payload.taux_cdf_par_usd = next.taux_cdf_par_usd
    const { error } = await supabase.from('settings').update(payload).eq('id', true)
    if (error) reportError(error)
    else setCfg(next)
  }
  const savePurchasePricing = () => {
    if (!Number.isFinite(Number(pricingDraft.taux_cdf_par_usd)) || Number(pricingDraft.taux_cdf_par_usd) <= 0) {
      reportError(new Error('Le taux CDF/USD doit être un nombre positif.'))
      return
    }
    saveSettings({ ...cfg, ...pricingDraft })
  }
  const exportInspectionReport = () => {
    try {
      const url = URL.createObjectURL(createXlsxBlob(createInspectionReportSheets({
        pmes: pmes.map(pme => ({ ...pme, communes: pme.communes || '' })),
        appointments: inspectionAppointments,
        reports: inspections,
      })))
      const link = document.createElement('a')
      link.href = url
      link.download = `rapport-inspections-attribuees-${todayKinshasa()}.xlsx`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice('Rapport des inspections autorisées téléchargé.')
    } catch (error) {
      reportError(error)
    }
  }

  if (!supabase) return <Gate title="Configuration requise">Ajoute VITE_SUPABASE_URL et VITE_SUPABASE_PUBLISHABLE_KEY aux variables d’environnement.</Gate>
  if (verificationToken) return <PublicVerification result={verificationResult} />
  if (session === undefined) return <Gate title="Connexion à REGEDEK PME">Chargement de la session…</Gate>
  if (session && passwordRecovery) return <PasswordRecovery busy={authBusy} notice={authNotice} onSave={saveNewPassword} />
  if (!session) return <AuthScreen bootstrapAvailable={bootstrapAvailable} busy={authBusy} notice={authNotice} onSignIn={signIn} onCreateFirstAdmin={createFirstAdmin} onResetPassword={resetPassword} />
  if (!dataReady) return <Gate title="Chargement du registre">Vérification de ton accès et récupération des données…</Gate>
  if (accessError) return <Gate title="Impossible de charger le registre">Le compte est connecté, mais la vérification de son accès ou le chargement des données a échoué : {accessError}. Projet Supabase utilisé : {supabaseProjectHost}. Vérifie que les migrations et le cache de schéma sont à jour dans ce projet.</Gate>
  if (!role) return <AccessDenied notice={authNotice} onSignOut={signOut} />
  if (isTerrainRoute && inspectionOnlyRole) return <Gate title="Espace inspecteur">Ouvre l’espace principal pour accéder au tableau de bord, aux inspections attribuées et aux réglages de ton compte. <a href="/">Continuer</a></Gate>
  if (isTerrainRoute) return <Suspense fallback={<Gate title="Espace terrain">Chargement de l’interface mobile…</Gate>}><TerrainApp
    key={session.user.id}
    session={session}
    role={role}
    inspectorName={getInspectionAgentName({ email: session.user.email, display_name: session.user.user_metadata?.full_name || session.user.user_metadata?.name })}
    permissions={permissions}
    permissionsVerified={permissionsVerified}
    canReadInspections={permissionsVerified && canReadInspections}
    canCreateInspection={permissionsVerified && canCreateInspection}
    canManageInspectionAttachments={permissionsVerified && canManageInspectionAttachments}
    canDraftInspection={canDraftInspection}
    canDraftInspectionAttachments={canDraftInspectionAttachments}
    onSyncOfflineOperations={syncOfflineOperations}
    notice={notice}
    onClearNotice={() => setNotice('')}
    onSignOut={signOut}
    onSaveInspection={saveInspection}
    onUploadInspectionAttachments={uploadInspectionAttachments}
    onOpenDocument={openDocument}
  /></Suspense>
  if (inspectionOnlyRole) return <InspectorWorkspace
    tab={tab}
    setTab={setTab}
    session={session}
    permissions={permissions}
    permissionsVerified={permissionsVerified}
    networkAvailable={networkAvailable}
    stats={inspectorDashboardStats}
    appointments={inspectionAppointments}
    agents={inspectionAgents}
    reports={inspections}
    pmes={pmes}
    authorizationHistory={authorizationHistory}
    inspectionNotifications={inspectionNotifications}
    pendingInspectionDetails={pendingInspectionDetails}
    history={inspectionAppointmentHistory}
    attachments={inspectionAttachments}
    attachmentHistory={inspectionAttachmentHistory}
    canCreateInspection={canCreateInspection}
    canManageAssignedAppointments={canManageAssignedAppointments}
    canAssignInspectionAppointments={canAssignInspectionAppointments}
    canEditAssignedAppointments={canEditAssignedAppointments}
    canCancelInspectionSchedules={canCancelInspectionSchedules}
    canValidateInspectionSchedules={canValidateInspectionSchedules}
    canRejectInspectionSchedules={canRejectInspectionSchedules}
    canRescheduleInspectionSchedules={canRescheduleInspectionSchedules}
    canScheduleInspections={canScheduleInspections}
    canExportInspections={permissionsVerified && canReadInspections}
    onExportInspections={exportInspectionReport}
    canManageAttachments={canManageInspectionAttachments}
    canRemoveAttachments={canRemoveInspectionAttachments}
    notice={notice}
    onSignOut={signOut}
    onSaveReport={saveInspection}
    onTransitionAuthorization={transitionAuthorization}
    onMarkInspectionNotificationRead={markInspectionNotificationRead}
    onTransitionAppointment={transitionInspectionAppointment}
    onSaveAppointment={saveInspectionAppointment}
    onUpload={uploadInspectionAttachments}
    onOpen={openInspectionAttachment}
    onDownload={downloadInspectionAttachment}
    onPreview={previewInspectionAttachment}
    onRemove={removeInspectionAttachment}
  />

  const exportCsv = () => {
    const h = ['N° PME','Entreprise','Catégorie','Statut du dossier PME','Statut d’autorisation REGEDEK','Référence autorisation','Date délivrance','Expiration décision','Statut échéance historique','Date agrément','Expiration agrément','Statut ministériel','Téléphone','Adresse','Communes','Dernier achat','Total sacs','Activité']
    const l = filtered.map(r => [r.numero, r.nom, r.type, DOSSIER_LABELS[r.dossierStatus], AUTH_LABELS[r.authorizationStatus], r.authorizationReference || r.numAut, r.authorizationIssueDate || r.dateAut, r.authorizationExpiryDate || r.expAut, r.sAut.label, r.dateAgr, r.expAgr, r.sAgr.label, r.tel, r.adresse, r.communes.join('; '), r.dernier, r.totalSacs, r.sAct.label])
    const csv = [h, ...l].map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })); a.download = 'pme_autorisees_regedek.csv'; a.click()
  }

  const exportAdministrativeReport = () => {
    try {
      const reportPmes = filtered.map(row => ({ ...row, communes: row.communes.join('; ') }))
      const responsibleAgentNames = new Map(
        [...staffUsers, ...inspectionAgents]
          .filter(agent => agent.user_id && agent.email)
          .map(agent => [String(agent.user_id), agent.email]),
      )
      const sheets = createAdministrativeReportSheets({
        pmes: reportPmes,
        appointments: canReadInspections ? inspectionAppointments : [],
        reports: canReadInspections ? inspections : [],
        today: todayKinshasa(),
        generatedAt: new Date(),
        canReadInspections,
        responsibleAgentNames,
      })
      const url = URL.createObjectURL(createXlsxBlob(sheets))
      const link = document.createElement('a')
      link.href = url
      link.download = `rapport-suivi-administratif-pme-${todayKinshasa()}.xlsx`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice(`Rapport administratif téléchargé : ${reportPmes.length.toLocaleString('fr-FR')} PME correspondant aux filtres actifs.`)
    } catch (error) {
      reportError(error)
    }
  }

  const exportAllDataExcel = () => {
    try {
      const allPmes = [...pmes, ...(canArchivePme ? archivedPmes : [])]
      const pmeNames = new Map(allPmes.map(pme => [String(pme.id), pme.nom]))
      const cell = value => value == null
        ? ''
        : typeof value === 'object'
          ? JSON.stringify(value)
          : value
      const sheet = (name, headers, rows) => ({
        name,
        headers,
        rows: rows.map(row => row.map(cell)),
      })
      const sheets = [
        sheet('PME', [
          'ID', 'Nom', 'Type', 'Date de création', 'N° autorisation historique', 'Date autorisation historique',
          'Expiration autorisation historique', 'Date agrément', 'Expiration agrément', 'Contact', 'Fonction',
          'Téléphone', 'E-mail', 'Adresse', 'Communes', 'Quartiers', 'Statut juridique', 'Source',
          'Nombre autorisations', 'Remarque', 'Statut du dossier', 'Observations du dossier',
          'Statut autorisation', 'Référence autorisation', 'Date délivrance', 'Expiration décision',
          'Observations autorisation', 'Motif non-conformité', 'Motif décision', 'Nom signataire',
          'Fonction signataire', 'Date de mise à jour du dossier', 'Date de mise à jour autorisation',
          'Date d’archivage',
        ], allPmes.map(pme => [
          pme.id, pme.nom, pme.type, pme.createdAt, pme.numAut, pme.dateAut, pme.expAut, pme.dateAgr,
          pme.expAgr, pme.contact, pme.fonction, pme.tel, pme.email, pme.adresse, pme.communes,
          pme.quartiers, pme.statutJuridique, pme.source, pme.nbAutorisations, pme.note, pme.dossierStatus,
          pme.dossierObservations, pme.authorizationStatus, pme.authorizationReference,
          pme.authorizationIssueDate, pme.authorizationExpiryDate, pme.authorizationObservations,
          pme.nonComplianceReason, pme.authorizationChangeReason, pme.authoritySignerName,
          pme.authoritySignerTitle, pme.dossierUpdatedAt, pme.authorizationUpdatedAt, pme.archivedAt,
        ])),
        sheet('Achats', [
          'ID', 'PME ID', 'PME', 'Date', 'Quantité', 'Désignation', 'Unité', 'Prix unitaire', 'Devise',
          'Montant total enregistré', 'Taux CDF/USD appliqué', 'Montant CDF', 'Montant USD', 'Statut', 'Détails',
        ], achats.map(achat => [
          achat.id, achat.pmeId, pmeNames.get(String(achat.pmeId)), achat.date, achat.qte,
          achat.designation, achat.unite, achat.prixUnitaire, achat.devise, achat.montantTotal,
          achat.exchangeRateCdfPerUsd, achat.montantCdf, achat.montantUsd, achat.status, achat.detail,
        ])),
        sheet('Documents', [
          'ID', 'PME ID', 'PME', 'Document', 'Obligatoire', 'Statut', 'Nom du fichier', 'Type MIME',
          'Taille (octets)', 'Observations', 'Motif de rejet', 'Créé le', 'Modifié le',
        ], documents.map(document => [
          document.id, document.pmeId, pmeNames.get(String(document.pmeId)), document.name,
          document.required, document.status, document.filename, document.mime, document.size,
          document.observations, document.rejectionReason, document.createdAt, document.updatedAt,
        ])),
        sheet('Inspections', [
          'ID', 'PME ID', 'PME', 'Résultat', 'Observations', 'Date inspection', 'Nom inspecteur', 'Inspecteur ID', 'Créé le',
        ], inspections.map(inspection => [
          inspection.id, inspection.pmeId, pmeNames.get(String(inspection.pmeId)), inspection.result,
          inspection.observations, inspection.date, inspection.inspectorName, inspection.inspectorId, inspection.createdAt,
        ])),
        sheet('Rendez-vous inspections', [
          'ID', 'PME ID', 'PME', 'Date et heure', 'Lieu', 'Nom inspecteur', 'Inspecteur ID', 'Statut', 'Instructions',
          'Créé par', 'Modifié par', 'Créé le', 'Modifié le',
        ], inspectionAppointments.map(appointment => [
          appointment.id, appointment.pmeId, pmeNames.get(String(appointment.pmeId)),
          appointment.scheduledAt, appointment.location, appointment.inspectorName, appointment.inspectorId,
          appointment.status, appointment.instructions, appointment.createdBy,
          appointment.updatedBy, appointment.createdAt, appointment.updatedAt,
        ])),
        sheet('Historique rendez-vous', [
          'ID', 'Rendez-vous ID', 'PME ID', 'PME', 'Action', 'Avant', 'Après', 'Utilisateur ID', 'Date',
        ], inspectionAppointmentHistory.map(event => [
          event.id, event.appointment_id, event.pme_id, pmeNames.get(String(event.pme_id)),
          event.action, event.before_data, event.after_data, event.actor_id, event.created_at,
        ])),
        sheet('Documents physiques', [
          'ID', 'PME ID', 'PME', 'Document', 'Attendu', 'Statut', 'Observations',
          'Date de vérification', 'Vérifié par', 'Créé par', 'Modifié par', 'Créé le', 'Modifié le',
        ], physicalInspectionDocuments.map(document => [
          document.id, document.pmeId, pmeNames.get(String(document.pmeId)), document.name,
          document.expected, document.status, document.observations, document.checkedAt,
          document.checkedBy, document.createdBy, document.updatedBy, document.createdAt, document.updatedAt,
        ])),
        sheet('Historique documents physiques', [
          'ID', 'Document ID', 'PME ID', 'PME', 'Action', 'Avant', 'Après', 'Utilisateur ID', 'Date',
        ], inspectionDocumentHistory.map(event => [
          event.id, event.document_id, event.pme_id, pmeNames.get(String(event.pme_id)),
          event.action, event.before_data, event.after_data, event.actor_id, event.created_at,
        ])),
        sheet('Historique dossiers', [
          'ID', 'PME ID', 'PME', 'Type événement', 'Ancien statut', 'Nouveau statut', 'Observations',
          'ID document', 'Détails', 'Utilisateur ID', 'Date',
        ], dossierHistory.map(history => [
          history.id, history.pme_id, pmeNames.get(String(history.pme_id)), history.event_type,
          history.old_status, history.new_status, history.observations, history.document_id,
          history.details, history.actor_id, history.created_at,
        ])),
        sheet('Historique autorisations', [
          'ID', 'PME ID', 'PME', 'Ancien statut', 'Nouveau statut', 'Motif', 'Référence autorisation',
          'Date délivrance', 'Expiration', 'Observations', 'Signataire', 'Fonction signataire',
          'Utilisateur ID', 'Date',
        ], authorizationHistory.map(history => [
          history.id, history.pme_id, pmeNames.get(String(history.pme_id)), history.old_status,
          history.new_status, history.reason, history.authorization_reference, history.issue_date,
          history.expiry_date, history.observations, history.signer_name, history.signer_title,
          history.actor_id, history.created_at,
        ])),
      ]
      if (moratoriaAvailable) {
        sheets.splice(2, 0, sheet('Moratoires', [
          'ID', 'PME ID', 'PME', 'Début', 'Fin', 'Durée (jours)', 'Motif', 'Observations',
          'Justificatif', 'Administrateur', 'E-mail administrateur', 'Créé le',
        ], moratoria.map(moratorium => [
          moratorium.id, moratorium.pmeId, pmeNames.get(String(moratorium.pmeId)),
          moratorium.startsOn, moratorium.expiresOn, moratorium.durationDays, moratorium.reason,
          moratorium.observations, moratorium.attachmentName, moratorium.grantedByName,
          moratorium.grantedByEmail, moratorium.createdAt,
        ])))
      }
      sheets.push(sheet('Paramètres', ['Paramètre', 'Valeur'], [
        ['Délai d’alerte (jours)', cfg.alerte],
        ['Seuil d’inactivité (jours)', cfg.inactif],
        ['Taux CDF par USD', cfg.taux_cdf_par_usd],
      ]))
      const blob = createXlsxBlob(sheets)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `export-complet-regedek-${todayKinshasa()}.xlsx`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice(moratoriaAvailable
        ? 'Le classeur Excel contenant les données accessibles a été téléchargé.'
        : 'Le classeur Excel a été téléchargé. Les moratoires ont été omis car leur table n’est pas disponible sur ce projet Supabase.')
    } catch (error) {
      reportError(error)
    }
  }

  const go = (stat, field = 'fStatAut') => {
    setFStatAut(field === 'fStatAut' ? stat : '')
    setFStatMin(field === 'fStatMin' ? stat : '')
    setFDossierStatus(''); setFDashboardDossierCategory(''); resetAuthorizationFilter()
    setQ(''); setFType(''); setFCommune(''); setFRegisteredFrom(''); setFRegisteredTo(''); setFYear(''); setFTransaction(''); setFRenewal(''); setFIncomplete(false)
    setTab('pme')
  }

  const showIncomplete = () => {
    go('')
    setFIncomplete(true)
  }
  const goDossier = status => { setFDossierStatus(status); setFDashboardDossierCategory(''); resetAuthorizationFilter(); setFStatAut(''); setFStatMin(''); setQ(''); setFType(''); setFCommune(''); setFRegisteredFrom(''); setFRegisteredTo(''); setFYear(''); setFTransaction(''); setFRenewal(''); setFIncomplete(false); setTab('pme') }
  const goDossierCategory = category => { setFDashboardDossierCategory(category); setFDossierStatus(''); resetAuthorizationFilter(); setFStatAut(''); setFStatMin(''); setQ(''); setFType(''); setFCommune(''); setFRegisteredFrom(''); setFRegisteredTo(''); setFYear(''); setFTransaction(''); setFRenewal(''); setFIncomplete(false); setTab('pme') }
  const goAuthorization = status => {
    setFDossierStatus('')
    setFDashboardDossierCategory('')
    setFStatAut('')
    setFStatMin('')
    setQ('')
    setFType('')
    setFCommune('')
    setFRegisteredFrom('')
    setFRegisteredTo('')
    setFYear('')
    setFTransaction('')
    setFRenewal('')
    setFIncomplete(false)
    setTab('pme')
    selectAuthorizationStatus(status)
  }

  const dossierDashboardCards = [
    { label: 'Dossiers total', value: dossierTrackingCounts.total, onClick: () => goDossier('') },
    ...Object.entries(DOSSIER_DASHBOARD_CATEGORIES).map(([category, label]) => ({
      category,
      label,
      value: dossierTrackingCounts[category],
      onClick: () => goDossierCategory(category),
    })),
  ]
  const documentStatusDashboardCards = [
    ...DOCUMENT_STATUS_CATEGORIES.map(({ status, label }) => ({
      label,
      value: documentStatusCounts[status],
    })),
  ]
  const documentDashboardCards = [
    { label: 'Documents demandés', value: activePmeDocuments.filter(doc => doc.required).length, onClick: showIncomplete },
    { label: 'Documents reçus', value: activePmeDocuments.filter(doc => Boolean(doc.path)).length, onClick: showIncomplete },
    { label: 'Documents validés avec fichier et trace de contrôle', value: activePmeDocuments.filter(isAdministrativeDocumentVerified).length, onClick: showIncomplete },
    { label: 'Pièces obligatoires à régulariser', value: activePmeDocuments.filter(doc => doc.required && !isAdministrativeDocumentVerified(doc)).length, onClick: showIncomplete },
    { label: 'En attente de vérification', value: activePmeDocuments.filter(doc => doc.status === 'EN_ATTENTE_DE_VERIFICATION').length, onClick: showIncomplete },
  ]
  const authorizationDashboardCards = AUTH_STATUSES.filter(status => status !== 'NON_CONFORME').map(status => ({
    label: AUTH_LABELS[status],
    value: count(row => getDashboardAuthorizationStatus(row, moratoriumToday) === status),
    onClick: () => goAuthorization(status),
  }))
  authorizationDashboardCards.push({
    label: 'Statut réglementaire à vérifier',
    value: regulatoryTrackingCounts[UNCLASSIFIED_AUTHORIZATION_STATUS],
    onClick: () => goAuthorization(UNCLASSIFIED_AUTHORIZATION_STATUS),
  })
  const regulatoryDashboardCards = REGULATORY_DASHBOARD_CATEGORIES.map((card, index) => ({
    ...card,
    tone: ['tone-red', 'tone-blue', 'tone-orange', 'tone-purple', 'tone-green', 'tone-blue'][index],
    value: regulatoryTrackingCounts[card.status],
    onClick: () => goAuthorization(card.status),
  }))
  const dossierTrackingCards = [
    { label: 'Dossiers total', value: dossierTrackingCounts.total, tone: 'tone-blue', onClick: () => goDossier('') },
    ...Object.entries(DOSSIER_DASHBOARD_CATEGORIES).map(([category, label], index) => ({
      category,
      label,
      value: dossierTrackingCounts[category],
      tone: ['tone-green', 'tone-orange'][index],
      onClick: () => goDossierCategory(category),
    })),
  ]
  const historicalAuthorizationCards = [
    { label: 'Dossiers PME suivis', value: rows.length, onClick: () => go('') },
    ...['Valide', 'Expiré', 'À renouveler', 'Non renseigné', 'À vérifier'].map(status => ({
      label: status === 'Valide' ? 'Autorisations en cours' : status === 'Non renseigné' ? "Dates d'expiration non renseignées" : status === 'À vérifier' ? 'Dates REGEDEK à vérifier' : `Autorisations ${status.toLowerCase()}`,
      value: count(row => row.sAut.label === status),
      onClick: () => go(status),
    })),
  ]
  const ministerialDashboardCards = ['Valide', 'Expiré', 'À renouveler', 'Non renseigné', 'À vérifier'].map(status => ({
    label: status === 'Valide' ? 'Agréments valides' : status === 'Non renseigné' ? "Dates d'agrément non renseignées" : status === 'À vérifier' ? "Dates d'agrément à vérifier" : `Agréments ${status.toLowerCase()}`,
    value: count(row => row.sAgr.label === status),
    onClick: () => go(status, 'fStatMin'),
  }))
  const qualityDashboardCards = [{
    label: 'Dossiers incomplets ou dates à vérifier',
    value: count(row => matchesDossierDashboardCategory(row, documents, 'incomplete')
      || isUnclassifiedDossierStatus(row.dossierStatus)
      || row.sAut.label === 'À vérifier' || row.sAgr.label === 'À vérifier'),
    onClick: showIncomplete,
  }]
  const purchaseDashboardCards = [
    { label: 'Achats enregistrés', value: achats.length },
    ...dashboardPurchaseTotals.map(total => ({
      label: `Montant total — ${total.currency}`,
      value: `${total.amount.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${total.currency}`,
    })),
  ]
  const activityDashboardCards = dashboardActivityByStaff.map(item => ({ label: item.label, value: item.value }))
  const summaryExportData = filteredSummaryRows.map(row => [
    row.pme.nom,
    AUTH_LABELS[row.authorizationStatus] || row.authorizationStatus || 'Non renseigné',
    MORATORIUM_STATUS_LABELS[row.moratoriumStatus.code],
    row.moratoriumStatus.daysRemaining,
    row.moratorium?.expiresOn || '',
    row.trashBagQuantity,
    row.trashBagAmounts.cdf,
    row.trashBagAmounts.usd,
  ])
  const exportSummaryExcel = () => {
    const blob = createXlsxBlob([{
      name: 'Tableau recapitulatif',
      headers: ['Nom de la PME', 'Statut de l’autorisation', 'Statut du moratoire', 'Jours avant expiration', 'Date de fin du moratoire', `Sacs achetés en ${summaryYear}`, `Montant CDF en ${summaryYear}`, `Équivalent USD en ${summaryYear}`],
      rows: summaryExportData,
    }])
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `tableau-recapitulatif-pme-${summaryYear}.xlsx`
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const exportSummaryPdf = () => {
    const printWindow = window.open('', '_blank')
    if (!printWindow) {
      setNotice('Autorise les fenêtres contextuelles pour ouvrir l’export PDF.')
      return
    }
    const headers = ['Nom de la PME', 'Statut de l’autorisation', 'Statut du moratoire', 'Jours restants', 'Fin du moratoire', `Sacs achetés en ${summaryYear}`, `Montant CDF en ${summaryYear}`, `Équivalent USD en ${summaryYear}`]
    const rows = summaryExportData.map(row => row.map(value => `<td>${xmlEscape(value == null ? '—' : value)}</td>`).join(''))
    printWindow.document.open()
    printWindow.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Tableau récapitulatif des PME</title><style>@page{size:A4 landscape;margin:14mm}body{font-family:Arial,sans-serif;color:#1d2b3a}h1{color:#102a46}p{color:#4b5c70;font-size:12px}table{width:100%;border-collapse:collapse;font-size:10px}th,td{border:1px solid #dce5ee;padding:7px;text-align:left}th{color:#fff;background:#183c63}tbody tr:nth-child(even){background:#f2f6fb}</style></head><body><h1>Tableau récapitulatif des PME</h1><p>REGEDEK PME · Données au ${xmlEscape(fmt(moratoriumToday))} · Achats validés pour l’année civile ${summaryYear}</p><table><thead><tr>${headers.map(header => `<th>${xmlEscape(header)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row}</tr>`).join('')}</tbody></table><script>window.onload=()=>window.print()</script></body></html>`)
    printWindow.document.close()
    setNotice('La fenêtre d’impression est ouverte. Choisis « Enregistrer au format PDF ».')
  }
  const sortSummaryBy = key => {
    if (summarySort === key) setSummarySortDirection(current => current === 'asc' ? 'desc' : 'asc')
    else {
      setSummarySort(key)
      setSummarySortDirection('asc')
    }
  }

  return (<>
    <header className="app-header">
      <Brand compact />
      {!inspectionOnlyRole && canExportAllData && <button className="btn sec" onClick={exportAllDataExcel}>Télécharger toutes les données Excel</button>}
      {!inspectionOnlyRole && <a className="btn sec" href="/terrain">Interface terrain</a>}
      {session && <button className="btn sec sign-out" onClick={signOut}>Se déconnecter</button>}
    </header>
    <div className="app-navigation">
      <nav aria-label="Navigation principale">
        {(inspectionOnlyRole
          ? [['inspections', 'Inspections PME']]
          : [['dash', 'Tableau de bord'], ['pme', 'PME AUTORISÉES'], ...(canReadInspections && !hidePmeInspectionsTab ? [['inspections', 'Inspections PME']] : []), ...(canReadSummary ? [['summary', 'TABLEAU RÉCAPITULATIF']] : []), ...(canArchivePme ? [['archived', 'PME archivées']] : []), ['achats', 'Achats'], ...(canManageStaff ? [['users', 'Utilisateurs']] : []), ...(canReadActivities ? [['activity', 'Activités']] : []), ...(canReadReports ? [['reports', 'Rapports']] : []), ['cfg', 'Réglages']]).map(([k, l]) =>
          <button key={k} className={activeTab === k ? 'on' : ''} onClick={() => { setTab(k); if (k === 'activity') setUnreadActivityCount(0); if (k !== 'pme') { setFStatAut(''); setFStatMin(''); resetAuthorizationFilter() } }}>
            {l}{k === 'activity' && unreadActivityCount > 0 && <span className="activity-count">{unreadActivityCount}</span>}
          </button>)}
      </nav>
    </div>
    <main>
      {notice && <p role="alert" className="notice">{notice}</p>}
      {activityNotification && <p className="activity-notification" role="status">{activityNotification}<button className="btn sec" onClick={() => setActivityNotification('')}>Fermer</button></p>}
      {activeTab === 'dash' && (usesSuperAdminDashboard ? <div className="admin-dashboard">
        <div className="admin-dashboard-heading">
          <div><p>REGEDEK PME</p><h1>Tableau de bord</h1></div>
          <span>Connecté : {session?.user?.email}</span>
        </div>
        <DashboardPrioritySection
          title="Situation réglementaire REGEDEK"
          className="regulatory-priority"
          cards={regulatoryDashboardCards}
          note={`Répartition des statuts réglementaires affichés : ${authorizationDashboardCards.reduce((sum, card) => sum + card.value, 0)} PME actives.`}
        />
        <DashboardPrioritySection
          title="Suivi administratif des dossiers des PME"
          className="dossier-priority"
          cards={dossierTrackingCards}
          note={`Dossiers total : ${dossierTrackingCounts.total} = ${dossierTrackingCounts.complete} complets + ${dossierTrackingCounts.incomplete} incomplets. Tout dossier qui ne remplit pas les critères de complétude est compté comme incomplet.`}
        />
        <section className="dashboard-visualizations">
          <div className="dashboard-visualizations-heading">
            <div><h2>Histogrammes et graphiques</h2><p>Évolutions et répartitions calculées à partir des données accessibles.</p></div>
            <label className="period-filter">Regrouper les évolutions par
              <select value={dashboardPeriod} onChange={event => setDashboardPeriod(event.target.value)}>
                <option value="day">Jour — 14 derniers jours</option>
                <option value="month">Mois — 12 derniers mois</option>
                <option value="year">Année — 5 dernières années</option>
              </select>
            </label>
          </div>
          <div className="dashboard-chart-grid">
            <HorizontalBarChart
              title="PME par situation réglementaire"
              data={regulatoryDashboardCards.map(card => ({ label: card.label, value: card.value }))}
            />
            <HorizontalBarChart
              title="Dossiers complets et incomplets"
              data={dossierDashboardCards.slice(1).map(card => ({ label: card.label, value: card.value }))}
            />
            <TrendBarChart
              title="Évolution des enregistrements PME"
              data={dashboardPmeTrend}
              note="Cette série inclut les PME actives et archivées; les répartitions de statut portent sur le registre actif."
            />
            <TrendBarChart
              title="Évolution du nombre d’achats"
              data={dashboardPurchaseTrend}
              note="Nombre d’achats enregistrés dans chaque période affichée."
            />
            {dashboardAmountTrends.length
              ? dashboardAmountTrends.map(series => <TrendBarChart
                key={series.currency}
                title={`Évolution des montants — ${series.currency}`}
                data={series.data}
                format={value => value.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}
                note="Les équivalents utilisent le taux enregistré pour chaque achat; les achats historiques sans taux ne sont pas convertis."
              />)
              : <section className="dashboard-chart"><h3>Montants d’achats validés</h3><p className="chart-empty">Aucun achat validé avec un montant enregistré; aucun montant n’est estimé à partir des quantités.</p></section>}
            {canReadActivities && <>
              <HorizontalBarChart
                title="Activités par administrateur"
                data={dashboardActivityByStaff}
                note="Les agents au-delà des sept premiers sont regroupés sous « Autres »."
              />
              <TrendBarChart
                title="Évolution des activités"
                data={dashboardActivityTrend}
                note={dashboardActivityBusy ? 'Actualisation des activités…' : `${dashboardActivityTrend.reduce((sum, item) => sum + item.value, 0).toLocaleString('fr-FR')} activités dans les périodes affichées.`}
              />
            </>}
          </div>
        </section>
      </div> : <>
        <div className="dashboard-period-toolbar">
          <p>Statistiques réelles du registre; les achats se mettent à jour automatiquement.</p>
          <label className="period-filter">Regrouper les évolutions par
            <select value={dashboardPeriod} onChange={event => setDashboardPeriod(event.target.value)}>
              <option value="day">Jour — 14 derniers jours</option>
              <option value="month">Mois — 12 derniers mois</option>
              <option value="year">Année — 5 dernières années</option>
            </select>
          </label>
        </div>
        <DashboardStatSection
          title="Suivi administratif des dossiers PME"
          cards={dossierDashboardCards}
          note={`Total : ${dossierTrackingCounts.total} = ${dossierTrackingCounts.complete} dossiers complets + ${dossierTrackingCounts.incomplete} dossiers incomplets. Un dossier complet exige un statut complet, des pièces obligatoires avec fichier et la trace de validation; cela ne vaut pas autorisation REGEDEK.`}
          chart={<div className="dashboard-chart-stack">
            <HorizontalBarChart title="Répartition des dossiers" data={dossierDashboardCards.slice(1).map(card => ({ label: card.label, value: card.value }))} />
            <TrendBarChart
              title="Évolution des enregistrements PME"
              data={dashboardPmeTrend}
              note="Cette série inclut les PME actives et archivées; les répartitions de statut portent sur le registre actif."
            />
          </div>}
        />
        <DashboardStatSection
          title="Documents administratifs"
          cards={documentDashboardCards}
          note={`Les indicateurs couvrent les documents des PME actives et peuvent se chevaucher. La répartition par état totalise ${documentStatusDashboardCards.reduce((sum, card) => sum + card.value, 0)} / ${activePmeDocuments.length} documents.`}
          chart={<HorizontalBarChart title="Documents par état" data={documentStatusDashboardCards} />}
        />
        <DashboardStatSection
          title="Situation réglementaire REGEDEK"
          cards={authorizationDashboardCards}
          note={`Répartition des statuts affichés : ${authorizationDashboardCards.reduce((sum, card) => sum + card.value, 0)} PME. Les statuts inconnus restent dans « Statut réglementaire à vérifier ».`}
          chart={<HorizontalBarChart title="PME par décision réglementaire" data={authorizationDashboardCards.map(card => ({ label: card.label, value: card.value }))} />}
        />
        <DashboardStatSection
          title="Anciennes échéances REGEDEK et agréments ministériels"
          cards={historicalAuthorizationCards}
          note={`Parmi les dossiers sans échéance, ${horsRegistre} proviennent uniquement d’achats ou d’enquêtes et ${registreSansEcheance} sont de source registre sans date d’expiration.`}
          chart={<HorizontalBarChart title="Échéances REGEDEK historiques" data={historicalAuthorizationCards.slice(1).map(card => ({ label: card.label, value: card.value }))} />}
        />
        <DashboardStatSection
          title="Agréments ministériels"
          cards={ministerialDashboardCards}
          chart={<HorizontalBarChart title="Statut des agréments ministériels" data={ministerialDashboardCards.map(card => ({ label: card.label, value: card.value }))} />}
        />
        <DashboardStatSection
          title="Qualité des dossiers"
          cards={qualityDashboardCards}
          chart={<HorizontalBarChart title="Dossiers à vérifier" data={qualityDashboardCards.map(card => ({ label: card.label, value: card.value }))} />}
        />
        <DashboardStatSection
          title="Achats"
          cards={purchaseDashboardCards}
          chart={<div className="dashboard-chart-stack">
            <TrendBarChart
              title="Évolution du nombre d’achats"
              data={dashboardPurchaseTrend}
              note="Nombre d’achats enregistrés dans chaque période affichée."
            />
            {dashboardAmountTrends.length
              ? dashboardAmountTrends.map(series => <TrendBarChart key={series.currency} title={`Évolution des montants — ${series.currency}`} data={series.data} format={value => value.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} note="Montants des achats validés uniquement; les équivalents utilisent le taux enregistré pour chaque achat et les historiques sans taux ne sont pas convertis." />)
              : <section className="dashboard-chart"><h3>Montants d’achats validés</h3><p className="chart-empty">Aucun achat validé avec un montant enregistré; aucun montant n’est estimé à partir des quantités.</p></section>}
          </div>}
        />
        {canReadActivities && <DashboardStatSection
          title="Activités des administrateurs"
          cards={activityDashboardCards}
          note={dashboardActivityBusy ? 'Actualisation des activités…' : `${dashboardActivityTrend.reduce((sum, item) => sum + item.value, 0).toLocaleString('fr-FR')} activités dans les périodes affichées.`}
          chart={<div className="dashboard-chart-stack">
            <HorizontalBarChart
              title="Activités par administrateur"
              data={dashboardActivityByStaff}
              note="Les agents au-delà des sept premiers sont regroupés sous « Autres »."
            />
            <TrendBarChart title="Évolution des activités" data={dashboardActivityTrend} />
          </div>}
        />}
        <h2>À surveiller</h2>
        <Table
          rows={rows.filter(r => r.authorizationStatus !== 'AUTORISE' || r.dossierStatus !== 'VALIDE_ADMINISTRATIVEMENT' || documentStats(r.id).missing > 0 || r.sAut.label !== 'Valide' || r.sAgr.label !== 'Valide' || r.isIncomplete || r.sAct.label !== 'Active')}
          onOpen={setDetail}
          onEdit={pme => setEdit(pme)}
          onArchive={pme => setPmeArchived(pme, true)}
          onDelete={deletePme}
          canEdit={canEdit}
          canArchive={canArchivePme}
          canDelete={canDeletePme}
        />
        {canReadActivities && <section className="recent-activity">
          <div className="row"><h2>Activités récentes</h2><button className="btn sec" onClick={() => setTab('activity')}>Consulter le journal</button></div>
          <ActivityEntries rows={recentActivities} pmes={[...pmes, ...archivedPmes]} achats={achats} />
        </section>}
      </>)}

      {activeTab === 'pme' && <>
        {fDashboardDossierCategory && <div className="dashboard-filter-notice" role="status">
          <span>Filtre du tableau de bord : <strong>{DOSSIER_DASHBOARD_CATEGORIES[fDashboardDossierCategory]
            || (fDashboardDossierCategory === 'notSubmitted' ? 'Dossiers non soumis' : 'Statut de dossier à vérifier')}</strong></span>
          <button className="btn sec" onClick={() => setFDashboardDossierCategory('')}>Effacer le filtre</button>
        </div>}
        {fAuthorizationStatus && <div className="dashboard-filter-notice" role="status">
          <span>
            {fAuthorizationStatus === UNCLASSIFIED_AUTHORIZATION_STATUS ? 'Registre actif — ' : 'Résultats Supabase — '}
            <strong>{fAuthorizationStatus === UNCLASSIFIED_AUTHORIZATION_STATUS
              ? 'Statut réglementaire à vérifier'
              : AUTH_LABELS[fAuthorizationStatus]}</strong>:
            {' '}{authorizationFilterLoading
              ? 'chargement…'
              : `${(fAuthorizationStatus === UNCLASSIFIED_AUTHORIZATION_STATUS
                ? rows.filter(row => getDashboardAuthorizationStatus(row, moratoriumToday) === UNCLASSIFIED_AUTHORIZATION_STATUS).length
                : authorizationFilterCount).toLocaleString('fr-FR')} PME`}
          </span>
          <button className="btn sec" onClick={() => selectAuthorizationStatus('')}>Voir toutes les PME</button>
        </div>}
        <div className="bar filters">
          <input placeholder="Recherche par N° PME, entreprise, autorisation ou téléphone" value={q} onChange={e => setQ(e.target.value)} />
          {role === 'inspecteur' && <select aria-label="Filtrer les PME archivées" value={fInspectorArchiveState} onChange={e => setFInspectorArchiveState(e.target.value)}>
            <option value="all">Toutes les PME, actives et archivées</option>
            <option value="active">Non archivées</option>
            <option value="archived">Archivées</option>
          </select>}
          <select value={fType} onChange={e => setFType(e.target.value)}>
            <option value="">Catégorie</option>
            {[...new Set(rows.map(r => r.type).filter(Boolean))].sort().map(v => <option key={v} value={v}>{v}</option>)}
          </select>
          <select value={fCommune} onChange={e => setFCommune(e.target.value)}>
            <option value="">Commune</option>
            {communeOptions.map(v => <option key={v} value={v}>{v}</option>)}
          </select>
          <label>Enregistré du <input aria-label="Enregistrée à partir du" type="date" value={fRegisteredFrom} onChange={e => setFRegisteredFrom(e.target.value)} /></label>
          <label>Au <input aria-label="Enregistrée jusqu’au" type="date" value={fRegisteredTo} onChange={e => setFRegisteredTo(e.target.value)} /></label>
          <select value={fStatAut} onChange={e => setFStatAut(e.target.value)}>
            <option value="">Échéance historique REGEDEK</option>
            {['Valide', 'À renouveler', 'Expiré', 'Non renseigné', 'À vérifier'].map(s => <option key={s}>{s}</option>)}
          </select>
          <select aria-label="Statut du dossier PME" value={fDossierStatus} onChange={e => { setFDashboardDossierCategory(''); setFDossierStatus(e.target.value) }}>
            <option value="">Statut du dossier PME</option>
            {DOSSIER_STATUSES.map(s => <option key={s} value={s}>{DOSSIER_LABELS[s]}</option>)}
            <option value={UNCLASSIFIED_DOSSIER_STATUS}>Statut de dossier à vérifier</option>
          </select>
          <select aria-label="Statut de l'autorisation administrative" value={fAuthorizationStatus} onChange={e => selectAuthorizationStatus(e.target.value)}>
            <option value="">Statut de l’autorisation administrative</option>
            {AUTH_STATUSES.map(s => <option key={s} value={s}>{AUTH_LABELS[s]}</option>)}
            <option value={UNCLASSIFIED_AUTHORIZATION_STATUS}>Statut réglementaire à vérifier</option>
          </select>
          <select value={fStatMin} onChange={e => setFStatMin(e.target.value)}>
            <option value="">Statut ministériel</option>
            {['Valide', 'À renouveler', 'Expiré', 'Non renseigné', 'À vérifier'].map(s => <option key={s}>{s}</option>)}
          </select>
          <select value={fYear} onChange={e => setFYear(e.target.value)}>
            <option value="">Année</option>
            {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <select value={fTransaction} onChange={e => setFTransaction(e.target.value)}>
            <option value="">Type de transaction</option>
            {['Nouvelle autorisation', 'Renouvellement'].map(v => <option key={v}>{v}</option>)}
          </select>
          <select value={fRenewal} onChange={e => setFRenewal(e.target.value)}>
            <option value="">Renouvellements</option>
            <option value="oui">Oui</option>
            <option value="non">Non</option>
          </select>
          <label className="check"><input type="checkbox" checked={fIncomplete} onChange={e => { setFDashboardDossierCategory(''); setFIncomplete(e.target.checked) }} /> Dossiers incomplets</label>
          {canCreatePme && <button className="btn" onClick={() => setEdit({ ...VIDE })}>+ Nouvelle PME</button>}
          {hasPermission('reports.read') && <button className="btn sec" onClick={exportCsv}>Exporter CSV</button>}
          {canReadReports && <button className="btn sec" onClick={exportAdministrativeReport}>Télécharger le rapport Excel</button>}
        </div>
        <Table
          rows={filtered}
          appointments={canReadInspections ? inspectionAppointments : []}
          onOpen={setDetail}
          onEdit={pme => setEdit(pme)}
          onArchive={pme => setPmeArchived(pme, true)}
          onDelete={deletePme}
          canEdit={canEdit}
          canArchive={canArchivePme}
          canDelete={canDeletePme}
        />
      </>}

      {activeTab === 'inspections' && canReadInspections && <InspectionPlanning
        appointments={inspectionAppointments}
        pmes={pmes}
        agents={inspectionAgents}
        reports={inspections}
        history={inspectionAppointmentHistory}
        attachments={inspectionAttachments}
        attachmentHistory={inspectionAttachmentHistory}
        canSchedule={canScheduleInspections}
        canUpdate={canUpdateInspections}
        canCreateInspection={canCreateInspection}
        canManageAssignedAppointments={canManageAssignedAppointments}
        canAssignInspectionAppointments={canAssignInspectionAppointments}
        canValidateInspectionSchedules={canValidateInspectionSchedules}
        canRejectInspectionSchedules={canRejectInspectionSchedules}
        canRescheduleInspectionSchedules={canRescheduleInspectionSchedules}
        canManageAttachments={canManageInspectionAttachments}
        canRemoveAttachments={canRemoveInspectionAttachments}
        currentUserId={session.user.id}
        currentUserName={getInspectionAgentName({ email: session.user.email, display_name: session.user.user_metadata?.full_name || session.user.user_metadata?.name })}
        onTransitionAuthorization={transitionAuthorization}
        onSave={saveInspectionAppointment}
        onSaveReport={saveInspection}
        onTransitionAppointment={transitionInspectionAppointment}
        onUpload={uploadInspectionAttachments}
        onOpen={openInspectionAttachment}
        onDownload={downloadInspectionAttachment}
        onPreview={previewInspectionAttachment}
        onRemove={removeInspectionAttachment}
      />}

      {activeTab === 'archived' && canArchivePme && <ArchivedPmeTable rows={archivedPmes} onRestore={pme => setPmeArchived(pme, false)} onDelete={deletePme} canDelete={canDeletePme} />}

      {activeTab === 'summary' && canReadSummary && <section className="pme-summary">
        <div className="row summary-heading">
          <div><h2>TABLEAU RÉCAPITULATIF DES PME</h2><p>Échéances calculées au {fmt(moratoriumToday)} · achats de sacs validés en {summaryYear} (année de Kinshasa).</p></div>
          <div className="row summary-actions">
            <button className="btn sec" disabled={!moratoriaAvailable} onClick={exportSummaryPdf}>Exporter PDF</button>
            <button className="btn sec" disabled={!moratoriaAvailable} onClick={exportSummaryExcel}>Exporter Excel</button>
            {canManageMoratoria && <button className="btn" disabled={!pmes.length || !moratoriaAvailable} onClick={() => { setMoratoriumNotice(''); setMoratoriumFormOpen(true) }}>Attribuer un moratoire</button>}
          </div>
        </div>
        {!moratoriaAvailable && <p role="alert" className="notice">Le tableau des moratoires n’est pas encore activé sur ce projet Supabase. Dans le projet <strong>{supabaseProjectHost}</strong>, applique le script SQL <strong>supabase/migrations/20261118100000_pme_moratoria_and_purchase_validation.sql</strong>, puis recharge l’application. Les autres rubriques restent disponibles; l’attribution de moratoires et les exports récapitulatifs sont désactivés jusqu’à l’application du script.</p>}
        {moratoriumNotice && <p role="status" className="notice">{moratoriumNotice}</p>}
        <div className="bar filters summary-filters">
          <input aria-label="Rechercher une PME" placeholder="Rechercher par nom de PME" value={summaryQuery} onChange={event => setSummaryQuery(event.target.value)} />
          <select aria-label="Filtrer par statut de l’autorisation administrative" value={summaryAuthorizationFilter} onChange={event => setSummaryAuthorizationFilter(event.target.value)}>
            <option value="">Tous les statuts d’autorisation</option>
            {AUTH_STATUSES.map(status => <option key={status} value={status}>{AUTH_LABELS[status]}</option>)}
          </select>
          <select aria-label="Filtrer par statut du moratoire" value={summaryMoratoriumFilter} disabled={!moratoriaAvailable} onChange={event => setSummaryMoratoriumFilter(event.target.value)}>
            <option value="">Tous les statuts du moratoire</option>
            {Object.entries(MORATORIUM_STATUS_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
          <select aria-label="Trier le tableau" value={`${summarySort}:${summarySortDirection}`} onChange={event => { const [key, direction] = event.target.value.split(':'); setSummarySort(key); setSummarySortDirection(direction) }}>
            <option value="name:asc">Trier par nom (A–Z)</option><option value="name:desc">Trier par nom (Z–A)</option>
            <option value="expiry:asc" disabled={!moratoriaAvailable}>Expiration du moratoire (plus proche)</option><option value="expiry:desc" disabled={!moratoriaAvailable}>Expiration du moratoire (plus éloignée)</option>
            <option value="bags:desc">Achats de sacs (plus nombreux)</option><option value="bags:asc">Achats de sacs (moins nombreux)</option>
          </select>
        </div>
        <div className="tw summary-table-wrap"><table className="summary-table">
          <thead><tr><th>Nom de la PME</th><th>Statut de l’autorisation</th><th>Statut du moratoire</th><th><button className="table-sort" onClick={() => sortSummaryBy('expiry')}>Jours restants · expiration</button></th><th><button className="table-sort" onClick={() => sortSummaryBy('bags')}>Sacs achetés en {summaryYear}</button></th><th>Total en CDF</th><th>Équivalent USD</th><th>Actions</th></tr></thead>
          <tbody>{filteredSummaryRows.map(row => <tr key={row.pme.id}>
            <td><button className="summary-company-link" onClick={() => setDetail(row.pme)}>{row.pme.nom}</button></td>
            <td><Tag s={{ label: AUTH_LABELS[row.authorizationStatus] || row.authorizationStatus || 'Non renseigné', cls: AUTH_COLORS[row.authorizationStatus] || 'gris' }} /></td>
            <td>{moratoriaAvailable ? <><Tag s={{ label: MORATORIUM_STATUS_LABELS[row.moratoriumStatus.code], cls: MORATORIUM_STATUS_COLORS[row.moratoriumStatus.code] }} />{row.moratorium && <small className="summary-date">Du {fmt(row.moratorium.startsOn)} au {fmt(row.moratorium.expiresOn)}</small>}</> : 'Indisponible'}</td>
            <td>{!moratoriaAvailable ? '—' : !row.moratorium ? '—' : row.moratoriumStatus.daysRemaining < 0 ? `Expiré depuis ${Math.abs(row.moratoriumStatus.daysRemaining)} j` : row.moratoriumStatus.code === 'upcoming' ? `Débute dans ${row.moratoriumStatus.daysUntilStart} j` : `${row.moratoriumStatus.daysRemaining} j`}</td>
            <td>{row.trashBagQuantity.toLocaleString('fr-FR')}</td>
            <td>{formatMoney(row.trashBagAmounts.cdf, 'CDF')}</td>
            <td>{formatMoney(row.trashBagAmounts.usd, 'USD')}</td>
            <td><div className="row summary-row-actions">
              {row.moratorium && <button className="btn sec" onClick={() => setMoratoriumHistoryPme(row.pme)}>Historique</button>}
              {row.moratorium?.attachmentPath && <button className="btn sec" onClick={() => openMoratoriumAttachment(row.moratorium)}>Justificatif</button>}
            </div></td>
          </tr>)}</tbody>
        </table></div>
        {!filteredSummaryRows.length && <p className="summary-empty">Aucune PME ne correspond aux filtres.</p>}
        <p className="metric-note">Seuls les achats validés dont la désignation identifie des sacs-poubelle et dont l’unité est « sac(s) » sont comptés. Les achats annulés et les anciennes désignations non renseignées sont exclus. L’historique des années précédentes est conservé.</p>
      </section>}

      {activeTab === 'achats' && <>
        <div className="bar">{canCreatePurchase && <button className="btn" onClick={() => setAchatFor({ pmeId: pmes[0]?.id, date: new Date().toISOString().slice(0, 10), qte: '', designation: 'Sacs-poubelle', unite: 'sacs', prixUnitaire: DEFAULT_BAG_PRICE_CDF, devise: 'CDF' })}>+ Enregistrer un achat</button>}</div>
        <div className="tw"><table><thead><tr><th>Date</th><th>PME</th><th>Produit / service</th><th>Quantité</th><th>Total en CDF</th><th>Équivalent USD</th><th>Statut</th><th></th></tr></thead><tbody>
          {[...achats].sort((a, b) => b.date.localeCompare(a.date)).map(a => <tr key={a.id}>
            <td>{fmt(a.date)}</td><td>{rows.find(p => p.id === a.pmeId)?.numero ?? '—'} — {[...pmes, ...archivedPmes].find(p => p.id === a.pmeId)?.nom || '?'}</td><td>{a.designation || '—'}</td>
            <td>{Number(a.qte).toLocaleString('fr')} {a.unite || 'sacs'}</td><td>{formatMoney(getPurchaseAmounts(a).cdf, 'CDF')}</td><td>{formatMoney(getPurchaseAmounts(a).usd, 'USD')}</td>
            <td><Tag s={{ label: PURCHASE_STATUS_LABELS[a.status], cls: PURCHASE_STATUS_COLORS[a.status] }} /></td>
            <td>{(canUpdatePurchase || canDeletePurchase || canValidatePurchases) && <div className="row">
              {canValidatePurchases && a.status !== 'VALIDE' && <button className="btn sec" onClick={() => updatePurchaseStatus(a, 'VALIDE')}>Valider</button>}
              {canValidatePurchases && a.status !== 'ANNULE' && <button className="btn sec" onClick={() => updatePurchaseStatus(a, 'ANNULE')}>Annuler</button>}
              {canUpdatePurchase && <button className="btn sec" onClick={() => setAchatFor(a)}>Modifier</button>}
              {canDeletePurchase && <button className="btn sec" onClick={() => delAchat(a.id)}>Suppr.</button>}
            </div>}</td></tr>)}
        </tbody></table></div>
        {(hasPermission('purchase.read') || canCreatePurchase) && <Suspense fallback={<p role="status">Chargement du suivi des sacs…</p>}>
          <BagSales session={session} canRead={hasPermission('purchase.read')} canCreate={canCreatePurchase} canUpdate={canUpdatePurchase} />
        </Suspense>}
      </>}

      {activeTab === 'users' && canManageStaff && <StaffManager
        users={staffUsers}
        readerAssignments={readerAssignments}
        readerAssignmentAudit={readerAssignmentAudit}
        pmes={[...pmes, ...archivedPmes]}
        busy={staffUsersBusy}
        onRoleChange={changeStaffRole}
        onPermissionChange={changeCustomPermission}
        onReaderAssignmentChange={changeReaderPmeAssignment}
        onInvite={inviteStaff}
      />}

      {activeTab === 'activity' && canReadActivities && <ActivityLog
        rows={activityRows}
        busy={activityBusy}
        filters={activityFilters}
        onChange={setActivityFilters}
        pmes={[...pmes, ...archivedPmes]}
        achats={achats}
      />}

      {activeTab === 'reports' && canReadReports && <ReportCenter
        pmes={[...pmes, ...archivedPmes]}
        achats={achats}
        documents={documents}
      />}

      {activeTab === 'cfg' && <div className="box" style={{ margin: 0 }}>
        <h2>Règles et montants des achats</h2>
        <div className="grid">
          <div><label>Alerte « À renouveler » (jours avant expiration)</label><input type="number" value={cfg.alerte} disabled={!hasPermission('settings.update')} onChange={e => saveSettings({ ...cfg, alerte: +e.target.value })} /></div>
          <div><label>PME « Inactive » après (jours sans achat)</label><input type="number" value={cfg.inactif} disabled={!hasPermission('settings.update')} onChange={e => saveSettings({ ...cfg, inactif: +e.target.value })} /></div>
          {purchasePricingAvailable && <>
            <div><label>Taux de conversion (CDF pour 1 USD)</label><input type="number" min="0.01" step="0.01" value={pricingDraft.taux_cdf_par_usd} disabled={!hasPermission('settings.update')} onChange={e => setPricingDraft(current => ({ ...current, taux_cdf_par_usd: e.target.value }))} /></div>
            {hasPermission('settings.update') && <div className="full"><button className="btn" onClick={savePurchasePricing}>Enregistrer le prix et le taux</button></div>}
          </>}
        </div>
        {!purchasePricingAvailable && <p className="metric-note">Les paramètres des achats seront disponibles après application de la migration de tarification Supabase.</p>}
        {!hasPermission('settings.update') && <p>Seul un utilisateur autorisé peut modifier ces règles.</p>}
      </div>}
    </main>

    {edit && <PmeForm p={edit} busy={false} onSave={savePme} onClose={() => setEdit(null)} />}
    {achatFor && <AchatForm a={achatFor} pmes={pmes} bagPriceCdf={DEFAULT_BAG_PRICE_CDF} cdfPerUsd={cfg.taux_cdf_par_usd} pricingAvailable={purchasePricingAvailable} busy={purchaseBusy} onSave={saveAchat} onClose={() => setAchatFor(null)} />}
    {moratoriumFormOpen && <MoratoriumForm pmes={pmes} today={moratoriumToday} busy={moratoriumBusy} onSave={saveMoratorium} onClose={() => setMoratoriumFormOpen(false)} />}
    {moratoriumHistoryPme && <MoratoriumHistory
      pme={moratoriumHistoryPme}
      rows={moratoria.filter(item => item.pmeId === moratoriumHistoryPme.id)}
      today={moratoriumToday}
      onOpenAttachment={openMoratoriumAttachment}
      onClose={() => setMoratoriumHistoryPme(null)}
    />}
      {detail && (() => { const r = rows.find(x => x.id === detail.id); if (!r) return null; const pmeDocs = documents.filter(d => d.pmeId === r.id); const pmeInspections = inspections.filter(x => x.pmeId === r.id); const pmeAppointments = inspectionAppointments.filter(x => String(x.pmeId) === String(r.id)); const appointmentEvents = inspectionAppointmentHistory.filter(h => String(h.pme_id) === String(r.id)); const dossierEvents = dossierHistory.filter(h => h.pme_id === r.id); const authorizationEvents = authorizationHistory.filter(h => h.pme_id === r.id); const docStats = documentStats(r.id); return (
      <div className="modal" onClick={() => setDetail(null)}><div className={`box detail${isAuthorizationExpired(r.authorizationStatus, r.authorizationExpiryDate) ? ' pme-expired-detail' : ''}`} onClick={e => e.stopPropagation()}>
        <h2>PME n° {r.numero} — {r.nom} <small>({r.type || '—'})</small></h2>
        <div className="status-summary"><div><span>STATUT DU DOSSIER PME</span><Tag s={dossierTag(r.dossierStatus)} /></div><div><span>STATUT D'AUTORISATION REGEDEK</span><Tag s={authTag(r.authorizationStatus, r.authorizationExpiryDate)} /></div></div>
        <p><strong>Contact :</strong> {r.contact || '—'} · <strong>Tél :</strong> {r.tel || '—'} · <strong>E-mail :</strong> {r.email || '—'}<br />
          <strong>Adresse :</strong> {r.adresse || '—'}<br />
          <strong>Communes :</strong> {r.communes.join(', ') || '—'}<br />
          <strong>Quartiers :</strong> {r.quartiers || '—'}<br />
          <strong>Statut juridique :</strong> {r.statutJuridique || '—'} · <strong>Source :</strong> {r.source || '—'}{r.note && <><br /><b>⚠ {r.note}</b></>}</p>
        <h2 className="subhead">Situation réglementaire et autorisation REGEDEK</h2>
        <div className={`decision-banner ${isAuthorizationExpired(r.authorizationStatus, r.authorizationExpiryDate) ? 'decision-expire' : `decision-${r.authorizationStatus?.toLowerCase()}`}`}><strong>{r.authorizationStatus === 'AUTORISE' && r.authorizationExpiryDate >= todayKinshasa() ? 'CETTE ENTREPRISE EST OFFICIELLEMENT AUTORISÉE PAR LA REGEDEK' : isAuthorizationExpired(r.authorizationStatus, r.authorizationExpiryDate) ? "L'AUTORISATION DE CETTE ENTREPRISE EST EXPIRÉE" : r.authorizationStatus === 'NON_CONFORME' ? 'CETTE ENTREPRISE EST DÉCLARÉE NON CONFORME' : AUTH_LABELS[r.authorizationStatus]}</strong></div>
        <p><strong>Référence :</strong> {r.authorizationReference || '—'} · <strong>Délivrée le :</strong> {fmt(r.authorizationIssueDate)} · <strong>Expire le :</strong> {fmt(r.authorizationExpiryDate)}<br />
          <strong>Agent responsable :</strong> {r.authorizationAgentId || 'Non renseigné'} · <strong>Dernière mise à jour :</strong> {r.authorizationUpdatedAt ? new Date(r.authorizationUpdatedAt).toLocaleString('fr-FR') : '—'}<br />
          <strong>Signataire :</strong> {r.authoritySignerName || '—'} · {r.authoritySignerTitle || '—'}<br />
          <strong>Transmise à la DG :</strong> {r.authorizationSubmittedToDgAt ? new Date(r.authorizationSubmittedToDgAt).toLocaleString('fr-FR') : '—'}<br />
          <strong>Observations :</strong> {r.authorizationObservations || '—'}{r.nonComplianceReason && <><br /><strong>Motif de non-conformité :</strong> {r.nonComplianceReason}</>}
        </p>
        {r.authorizationStatus === 'AUTORISE' && <button className="btn certificate-button" disabled={authTag(r.authorizationStatus, r.authorizationExpiryDate).label !== 'Autorisé' || !r.authorizationReference || !r.authorizationIssueDate || !r.authoritySignerName || !r.authoritySignerTitle} onClick={() => openCertificate(r)}>Attestation d'autorisation · imprimer / PDF</button>}
        <AuthorizationProgress pme={r} history={authorizationEvents} />
        <AuthorizationWorkflow
          pme={r}
          documents={pmeDocs}
          reports={pmeInspections}
          appointments={pmeAppointments}
          canManageAuthorization={canManageAuthorization}
          canTransitionInspection={canManageAuthorization || (role === 'inspecteur' && canCreateInspection)}
          canFinalizeAuthorization={role === 'admin' && canManageStaff}
          onTransition={transitionAuthorization}
        />
        {canManageAuthorization && (canManageStaff || !['AUTORISE', 'EXPIRE'].includes(r.authorizationStatus)) && <AuthorizationEditor key={r.id} pme={r} onSave={patch => saveAuthorization(r.id, patch)} />}
        <h2 className="subhead">Suivi administratif du dossier</h2>
        <p>{docStats.asked} documents demandés · {docStats.received} reçus · {docStats.approved} validés · {docStats.pending} en attente de vérification · {docStats.missing} manquants ou rejetés<br />
          <strong>Observations :</strong> {r.dossierObservations || '—'} · <strong>Mis à jour :</strong> {r.dossierUpdatedAt ? new Date(r.dossierUpdatedAt).toLocaleString('fr-FR') : '—'} · <strong>Agent :</strong> {r.dossierUpdatedBy || '—'}</p>
        {canManageDossier && <DossierEditor pme={r} onSave={patch => saveDossier(r.id, patch)} />}
        <DocumentManager documents={pmeDocs} canManage={canManageDocuments} canUpload={hasPermission('document.upload')} canReview={canReviewDocuments} canDelete={canDeleteDocuments} onSave={saveDocument} onReview={reviewDocument} onOpen={openDocument} onPreview={getDocumentUrl} onDelete={deleteDocument} onUpdate={updateDocumentObservations} />
        {canReadInspections && <>
        <PhysicalInspectionDocumentManager
          pmeId={r.id}
          appointments={pmeAppointments}
          requireAppointment={role === 'agent'}
          documents={physicalInspectionDocuments.filter(document => String(document.pmeId) === String(r.id))}
          history={inspectionDocumentHistory}
          canManage={canManagePhysicalInspectionDocuments}
          onSave={savePhysicalInspectionDocument}
        />
        <h2 className="subhead">Historique des rendez-vous d’inspection</h2>
        {pmeAppointments.length ? <ul className="history-list">{[...pmeAppointments].sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt)).map(appointment => <li key={appointment.id}>
          <strong>{INSPECTION_APPOINTMENT_LABELS[appointment.status] || appointment.status}</strong>
          {' · '}{new Date(appointment.scheduledAt).toLocaleString('fr-FR')}
          {' · lieu : '}{appointment.location}
          {' · inspecteur : '}{appointment.inspectorName}
          {appointment.instructions && ` · ${appointment.instructions}`}
        </li>)}</ul> : <p>Aucun rendez-vous d’inspection enregistré pour cette PME.</p>}
        {appointmentEvents.filter(event => event.action === 'MODIFICATION').length > 0 && <ul className="history-list">{appointmentEvents.filter(event => event.action === 'MODIFICATION').map(event => <li key={event.id}>
          <strong>Rendez-vous modifié</strong>
          {' · '}{new Date(event.created_at).toLocaleString('fr-FR')}
          {' · utilisateur '}{event.actor_id || '—'}
          {event.after_data?.status && ` · ${INSPECTION_APPOINTMENT_LABELS[event.after_data.status] || event.after_data.status}`}
        </li>)}</ul>}
        <h2 className="subhead">Historique du dossier et des documents</h2>
        {dossierEvents.length ? <ul className="history-list">{dossierEvents.map(h => <li key={h.id}><strong>{h.event_type}</strong> · {h.old_status || '—'} → {h.new_status || '—'} · {new Date(h.created_at).toLocaleString('fr-FR')} · utilisateur {h.actor_id || 'système'}{h.observations ? ` · ${h.observations}` : ''}</li>)}</ul> : <p>Aucun événement documentaire enregistré.</p>}
        <h2 className="subhead">Historique des décisions d'autorisation</h2>
        {authorizationEvents.length ? <ul className="history-list">{authorizationEvents.map(h => <li key={h.id}><strong>{AUTH_LABELS[h.old_status] || '—'} → {AUTH_LABELS[h.new_status] || h.new_status}</strong> · {h.action || 'Transition'} · {new Date(h.created_at).toLocaleString('fr-FR')} · utilisateur {h.actor_id || 'système'} · {h.reason || '—'} · référence {h.authorization_reference || '—'}{h.inspection_report_id ? ` · rapport d’inspection ${h.inspection_report_id}` : ''}</li>)}</ul> : <p>Aucune décision enregistrée.</p>}
        <h2 className="subhead">Rapports d'inspection</h2>
        {canCreateInspection && (role === 'inspecteur' || r.authorizationStatus === 'EN_ATTENTE_INSPECTION') && <InspectionForm
          key={r.id}
          initialInspectorName={getInspectionAgentName({ email: session.user.email, display_name: session.user.user_metadata?.full_name || session.user.user_metadata?.name })}
          onSave={report => saveInspection(r.id, report)}
        />}
        {pmeInspections.length ? <ul className="history-list">{pmeInspections.map(report => <li key={report.id}>
          <strong>{({ CONFORME: 'Conforme', CONFORME_AVEC_OBSERVATIONS: 'Conforme avec observations', NON_CONFORME: 'Non conforme', REINSPECTION_REQUISE: 'Inspection à reprogrammer' })[report.result]}</strong>
          {' · '}{fmt(report.date)} · visite {report.visitedAt ? new Date(report.visitedAt).toLocaleString('fr-FR') : 'heure non renseignée'} · inspecteur {report.inspectorName || report.inspectorId || '—'} · {report.observations}
          <br />Position de visite : {report.visitLatitude != null && report.visitLongitude != null ? `${report.visitLatitude.toFixed(6)}, ${report.visitLongitude.toFixed(6)}` : report.visitLocationStatus === 'denied' ? 'autorisation refusée' : 'non disponible'}
          {report.nonConformities && <><br />Non-conformités : {report.nonConformities}</>}
          {report.recommendations && <><br />Recommandations : {report.recommendations}</>}
          {report.followUp && <><br />Suites à donner : {report.followUp}</>}
          <InspectionAttachmentManager
            pmeId={report.pmeId}
            reportId={report.id}
            attachments={inspectionAttachments.filter(file => file.reportId === report.id && file.isActive)}
            history={inspectionAttachmentHistory.filter(event => event.attachment_id && inspectionAttachments.some(file => file.id === event.attachment_id && file.reportId === report.id))}
            canManage={canManageInspectionAttachments}
            canRemove={canRemoveInspectionAttachments}
            onUpload={uploadInspectionAttachments}
            onOpen={openInspectionAttachment}
            onDownload={downloadInspectionAttachment}
            onPreview={previewInspectionAttachment}
            onRemove={removeInspectionAttachment}
          />
        </li>)}</ul> : <p>Aucun rapport d'inspection enregistré.</p>}
        </>}
        <p><strong>Autorisation historique :</strong> {r.numAut || '—'} · {fmt(r.dateAut)} → {fmt(r.expAut)} <Tag s={r.sAut} /><br />
          <strong>Agrément ministère :</strong> {fmt(r.dateAgr)} → {fmt(r.expAgr)} <Tag s={r.sAgr} /><br />
          <strong>Transaction :</strong> {r.transaction} · <strong>Historique :</strong> {r.nbAutorisations || 1} enregistrement(s)<br />
          <strong>Activité :</strong> <Tag s={r.sAct} /> {r.sAct.jours !== null && `(dernier achat il y a ${r.sAct.jours} j)`}
        </p>
        <section className="purchase-detail">
          <h2 className="subhead">Historique des achats ({r.mine.length})</h2>
          {r.mine.length ? <ul>{r.mine.map(a => <li key={a.id}>{fmt(a.date)} : {a.designation || 'Achat'} — {Number(a.qte).toLocaleString('fr')} {a.unite || 'sacs'} · {formatMoney(getPurchaseAmounts(a).cdf, 'CDF')} · {formatMoney(getPurchaseAmounts(a).usd, 'USD')}</li>)}</ul> : <p>Aucun achat.</p>}
        </section>
        <div className="row">
          {canArchivePme && <button className="btn red" onClick={() => setPmeArchived(r, true)}>Archiver la PME</button>}
          {canDeletePme && <button className="btn red" onClick={() => deletePme(r)}>Supprimer la PME</button>}
          {canCreatePurchase && <button className="btn sec" onClick={() => { setDetail(null); setAchatFor({ pmeId: r.id, date: new Date().toISOString().slice(0, 10), qte: '' }) }}>+ Achat</button>}
          {canEdit && <button className="btn" onClick={() => { setDetail(null); setEdit(pmes.find(p => p.id === r.id)) }}>Modifier</button>}
        </div>
      </div></div>) })()}
    {certificate && <Certificate certificate={certificate} onClose={() => setCertificate(null)} />}
  </>)
}

function Brand({ compact = false }) {
  return <div className={`brand-lockup${compact ? ' brand-lockup-compact' : ''}`}>
    <span className="brand-mark"><img src="/favicon.png" alt="Logo REGEDEK" /></span>
    <span className="brand-copy"><strong>REGEDEK PME</strong><span>Gestion des PME autorisées</span></span>
  </div>
}

function Gate({ title, children }) {
  return <main className="gate"><section className="box"><h2>{title}</h2><p>{children}</p></section></main>
}

function PublicVerification({ result }) {
  return <main className="verification-page"><section className="verification-card">
    <Brand />
    <span className="eyebrow">VÉRIFICATION PUBLIQUE</span>
    <h1>Authenticité de l'autorisation REGEDEK</h1>
    {result === undefined ? <p>Vérification en cours…</p> : result?.error ? <p role="alert">Vérification indisponible : {result.error}</p> : !result ? <p className="decision-banner decision-non_conforme">Aucune autorisation correspondant à ce code n'a été trouvée.</p> : <>
      <p className={`decision-banner ${result.is_valid ? 'decision-autorise' : 'decision-expire'}`}><strong>{result.is_valid ? 'AUTORISATION VALIDE' : result.authorization_status === 'AUTORISE' || result.authorization_status === 'EXPIRE' ? 'AUTORISATION EXPIRÉE' : AUTH_LABELS[result.authorization_status] || 'AUTORISATION NON VALIDE'}</strong></p>
      <dl><dt>Entreprise</dt><dd>{result.company_name}</dd><dt>Référence</dt><dd>{result.authorization_reference || '—'}</dd><dt>Activité</dt><dd>{result.activity || '—'}</dd><dt>Délivrée le</dt><dd>{fmt(result.issue_date)}</dd><dt>Expire le</dt><dd>{fmt(result.expiry_date)}</dd></dl>
      <p className="metric-note">Cette page confirme uniquement le statut et les références publiques de l'autorisation. Elle ne donne accès à aucun document ni coordonnée privée.</p>
    </>}
  </section></main>
}

function Certificate({ certificate, onClose }) {
  const p = certificate.pme
  return <div className="certificate-overlay"><article className="certificate-page">
    <div className="certificate-heading"><img src="/favicon.png" alt="Logo REGEDEK" /><div><span>RÉGIE DE GESTION DES DÉCHETS DE KINSHASA</span><strong>ATTESTATION D'AUTORISATION</strong><small>Autorisation officielle REGEDEK</small></div></div>
    <p>La REGEDEK atteste que l'entreprise ci-dessous a reçu une autorisation officielle dans les conditions et pour la période indiquées.</p>
    <dl><dt>Entreprise</dt><dd>{p.nom}</dd><dt>Identifiant PME</dt><dd>{p.numero}</dd><dt>Référence de l'autorisation</dt><dd>{p.authorizationReference}</dd><dt>Activité concernée</dt><dd>{p.type || '—'}</dd><dt>Date de délivrance</dt><dd>{fmt(p.authorizationIssueDate)}</dd><dt>Date d'expiration</dt><dd>{fmt(p.authorizationExpiryDate)}</dd></dl>
    <div className="certificate-footer"><div><span>Autorité signataire enregistrée</span><strong>{p.authoritySignerName}</strong><small>{p.authoritySignerTitle}</small><small>Référence de vérification : {p.verificationToken}</small></div><div><img src={certificate.qrUrl} alt="QR code de vérification de l'autorisation" /><small>Scanner pour vérifier la validité</small></div></div>
    <div className="certificate-actions"><button className="btn" onClick={() => window.print()}>Imprimer / enregistrer en PDF</button><button className="btn sec" onClick={onClose}>Fermer</button></div>
  </article></div>
}

function AuthScreen({ bootstrapAvailable, busy, notice, onSignIn, onCreateFirstAdmin, onResetPassword }) {
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const setup = mode === 'setup'
  const reset = mode === 'reset'
  const submit = async (event) => {
    event.preventDefault()
    setConfirmation('')
    if (setup && password.length < 8) { setConfirmation('Le mot de passe doit contenir au moins 8 caractères.'); return }
    if (reset) return onResetPassword({ email })
    if (setup) return onCreateFirstAdmin({ password })
    return onSignIn({ email, password })
  }
  return <main className="auth-page">
    <section className="auth-card">
      <Brand />
      <div className="auth-heading">
        <span className="eyebrow">ESPACE DU PERSONNEL</span>
        <h1>{setup ? 'Créer le premier compte admin' : reset ? 'Réinitialiser le mot de passe' : 'Connexion sécurisée'}</h1>
        <p>{setup ? 'Cette initialisation est disponible une seule fois et réservée à l’adresse autorisée.' : 'Connecte-toi avec le compte du personnel REGEDEK.'}</p>
      </div>
      {notice && <p className="auth-notice" role="status">{notice}</p>}
      {confirmation && <p className="auth-notice" role="alert">{confirmation}</p>}
      <form className="auth-form" onSubmit={submit}>
        {setup ? <div className="full"><label>Adresse autorisée</label><input type="email" value={FIRST_ADMIN_EMAIL} readOnly /></div> : <div className="full"><label htmlFor="auth-email">Adresse e-mail</label><input id="auth-email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required /></div>}
        {!reset && <div className="full"><label htmlFor="auth-password">Mot de passe</label><input id="auth-password" type="password" autoComplete={setup ? 'new-password' : 'current-password'} minLength={setup ? 8 : undefined} value={password} onChange={e => setPassword(e.target.value)} required /></div>}
        <button className="btn auth-submit" type="submit" disabled={busy || (bootstrapAvailable === null && setup)}>{busy ? 'Patiente…' : setup ? 'Créer le compte administrateur' : reset ? 'Envoyer le lien' : 'Se connecter'}</button>
      </form>
      <div className="auth-links">
        {mode === 'login' && <button className="text-button" type="button" onClick={() => setMode('reset')}>Mot de passe oublié ?</button>}
        {mode !== 'login' && <button className="text-button" type="button" onClick={() => setMode('login')}>Retour à la connexion</button>}
        {bootstrapAvailable && mode === 'login' && <button className="text-button" type="button" onClick={() => setMode('setup')}>Initialiser le premier compte admin</button>}
      </div>
      <p className="auth-footnote">L’accès au registre est réservé aux comptes autorisés.</p>
    </section>
  </main>
}

function AccessDenied({ notice, onSignOut }) {
  return <main className="gate"><section className="box access-denied">
    <Brand />
    <h2>Accès non autorisé</h2>
    <p>Ce compte n’a pas de profil dans le personnel REGEDEK. Contacte un administrateur pour obtenir l’accès.</p>
    {notice && <p className="auth-notice" role="alert">{notice}</p>}
    <button className="btn" onClick={onSignOut}>Se déconnecter</button>
  </section></main>
}

function InspectorWorkspace({
  tab, setTab, session, permissions, permissionsVerified, networkAvailable, stats, appointments, reports, pmes, history, authorizationHistory,
  inspectionNotifications, pendingInspectionDetails, attachments,
  attachmentHistory, agents, canCreateInspection, canManageAssignedAppointments, canAssignInspectionAppointments, canEditAssignedAppointments,
  canCancelInspectionSchedules, canValidateInspectionSchedules, canRejectInspectionSchedules,
  canRescheduleInspectionSchedules, canScheduleInspections, canExportInspections,
  onExportInspections, canManageAttachments, canRemoveAttachments,
  notice, onSignOut, onSaveReport, onTransitionAuthorization, onMarkInspectionNotificationRead,
  onTransitionAppointment, onSaveAppointment, onUpload, onOpen, onDownload, onPreview, onRemove,
}) {
  const [pmeSearch, setPmeSearch] = useState('')
  const [selectedPmeId, setSelectedPmeId] = useState(null)
  const [schedulePmeId, setSchedulePmeId] = useState('')
  const pendingQueueRef = useRef(null)
  const unreadNotificationCount = inspectionNotifications.filter(item => !item.readAt).length
  const nav = [
    ['dash', 'Tableau de bord'],
    ['pmes', 'PME'],
    ['inspections', 'Planifications et rendez-vous'],
    ['notifications', 'Notifications'],
    ['cfg', 'Réglages'],
  ]
  const cards = [
    ['PME enregistrées', stats?.total_pmes],
    ['PME autorisées', stats?.authorized_pmes],
    ['En attente d’inspection', stats?.pending_inspection_pmes],
    ['Déjà inspectées', stats?.inspected_pmes],
    ['Non conformes', stats?.non_compliant_pmes],
  ]
  const normalizedSearch = pmeSearch.trim().toLocaleLowerCase('fr')
  const filteredPmes = pmes.filter(pme => [pme.nom, pme.type, pme.contact, pme.tel, pme.email, pme.communes, String(pme.id)]
    .some(value => String(value || '').toLocaleLowerCase('fr').includes(normalizedSearch)))
  const selectedPme = pmes.find(pme => String(pme.id) === String(selectedPmeId))
  const coordinationCounts = getInspectorCoordinationCounts(pmes, appointments)
  const signatureCandidates = getInspectorSignatureCandidates(pmes, appointments, reports, session.user.id)
  const pendingDetailsByPme = new Map(pendingInspectionDetails.map(item => [String(item.pmeId), item]))
  const pendingPmeById = new Map(pmes
    .filter(pme => pme.authorizationStatus === 'EN_ATTENTE_INSPECTION')
    .map(pme => [String(pme.id), pme]))
  for (const details of pendingInspectionDetails) {
    const pmeId = String(details.pmeId)
    const pme = pendingPmeById.get(pmeId)
    pendingPmeById.set(pmeId, {
      ...pme,
      id: pme?.id ?? details.pmeId,
      nom: pme?.nom || details.pmeName,
      authorizationStatus: 'EN_ATTENTE_INSPECTION',
      adresse: pme?.adresse || details.address,
      communes: pme?.communes || details.communes,
      contact: pme?.contact || details.contactName,
      fonction: pme?.fonction || details.contactRole,
      tel: pme?.tel || details.phone,
      dossierObservations: pme?.dossierObservations || details.dossierObservations,
      authorizationObservations: pme?.authorizationObservations || details.authorizationObservations,
    })
  }
  const pendingPmes = [...pendingPmeById.values()]
  const openPme = async pmeId => {
    setSelectedPmeId(pmeId)
    setTab('pmes')
  }
  const openNotification = async notification => {
    if (!notification.readAt) await onMarkInspectionNotificationRead(notification)
    await openPme(notification.pmeId)
  }
  const openScheduler = pmeId => {
    setSchedulePmeId(String(pmeId))
    setTab('inspections')
  }
  const openPendingQueue = () => {
    pendingQueueRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    pendingQueueRef.current?.focus({ preventScroll: true })
  }
  return <div className="inspector-workspace">
    <header className="app-header">
      <Brand compact />
      {canExportInspections && <button className="btn sec" onClick={onExportInspections}>Télécharger le rapport Excel</button>}
      <button className="btn sec sign-out" onClick={onSignOut}>Se déconnecter</button>
    </header>
    <div className="app-navigation">
      <nav aria-label="Navigation principale">
        {nav.map(([key, label]) => <button key={key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)}>
          {label}{key === 'notifications' && unreadNotificationCount > 0 && <span className="activity-count">{unreadNotificationCount}</span>}
        </button>)}
      </nav>
    </div>
    <main>
      {notice && <p role="status" className="notice">{notice}</p>}
      {tab === 'dash' && <section className="inspector-coordination-dashboard">
        <div className="box">
          <p className="eyebrow">COORDINATION ADMINISTRATIVE ET TERRAIN</p>
          <h1>GESTION DES INSPECTIONS</h1>
          <p>Les PME validées par l’administration sont transmises ici automatiquement. Consulte les dossiers, organise les visites et suis chaque rendez-vous.</p>
          <div className="inspector-coordination-metrics">
            {[
              ['PME en attente d’inspection', coordinationCounts.pending],
              ['Rendez-vous à venir', coordinationCounts.upcoming],
              ['Rendez-vous confirmés', coordinationCounts.confirmed],
              ['Inspections effectuées', coordinationCounts.completed],
              ['Rendez-vous reportés', coordinationCounts.postponed],
              ['Rendez-vous annulés', coordinationCounts.cancelled],
            ].map(([label, value]) => label === 'PME en attente d’inspection'
              ? <button
                className="inspector-coordination-metric is-actionable"
                key={label}
                type="button"
                aria-label={`Afficher les ${pendingPmes.length} PME en attente d’inspection`}
                aria-controls="inspector-pending-queue"
                onClick={openPendingQueue}
              >
                <span>{label}</span>
                <strong>{pendingPmes.length.toLocaleString('fr-FR')}</strong>
                <small>Afficher la liste complète <span aria-hidden="true">↓</span></small>
              </button>
              : <article className="inspector-coordination-metric" key={label}>
                <span>{label}</span>
                <strong>{value.toLocaleString('fr-FR')}</strong>
              </article>)}
          </div>
        </div>
        <section className="box inspector-signature-queue">
          <header className="inspector-queue-heading">
            <div><h2>Inspections terminées à transmettre à la signature</h2>
              <p>{signatureCandidates.length.toLocaleString('fr-FR')} PME avec une inspection conforme pouvant être transmises.</p>
            </div>
          </header>
          {signatureCandidates.length ? <div className="inspector-signature-list">
            {signatureCandidates.map(({ pme, appointment, report }) => <article className="inspector-signature-item" key={pme.id}>
              <div>
                <span className="eyebrow">{pendingDetailsByPme.get(String(pme.id))?.dossierReference || `PME-${pme.id}`}</span>
                <h3>{pme.nom}</h3>
                <p>{pme.adresse || appointment.location || 'Adresse non renseignée'}{pme.communes ? ` · ${pme.communes}` : ''}</p>
                <small>Inspection du {new Date(report.visitedAt).toLocaleString('fr-FR')} · {report.result === 'CONFORME' ? 'Conforme' : 'Conforme avec observations'}</small>
              </div>
              <InspectionPromotionAction
                pme={pme}
                appointment={appointment}
                report={report}
                canTransition={canCreateInspection}
                onTransition={onTransitionAuthorization}
              />
            </article>)}
          </div> : <p className="inspection-empty">Aucune inspection conforme en attente de transmission à la signature.</p>}
        </section>
        <section
          className="box inspector-pending-queue"
          id="inspector-pending-queue"
          ref={pendingQueueRef}
          tabIndex="-1"
          aria-labelledby="inspector-pending-queue-title"
        >
          <header className="inspector-queue-heading">
            <div><h2 id="inspector-pending-queue-title">PME transmises pour inspection</h2><p>{pendingPmes.length.toLocaleString('fr-FR')} PME actuellement en attente</p></div>
            <button type="button" className="btn sec" onClick={() => setTab('inspections')}>Voir les rendez-vous</button>
          </header>
          {pendingPmes.length ? <div className="inspector-queue-list">
            {pendingPmes.map(pme => {
              const details = pendingDetailsByPme.get(String(pme.id))
              const pmeAppointments = appointments.filter(item => String(item.pmeId) === String(pme.id))
              const appointment = [...pmeAppointments]
                .filter(item => ['PLANIFIEE', 'VALIDEE', 'REPORTEE'].includes(item.status))
                .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || ''))
                  || Number(right.id) - Number(left.id))[0]
                || getLatestInspectionAppointment(pmeAppointments, pme.id)
              const documents = details?.requiredDocuments || []
              return <article className="inspector-queue-item" key={pme.id}>
                <header><div><h3>{pme.nom}</h3><span>{details?.dossierReference || `PME-${pme.id}`}</span></div>
                  <Tag s={{ label: appointment ? INSPECTION_APPOINTMENT_LABELS[appointment.status] || appointment.status : 'À planifier', cls: appointment ? ({ PLANIFIEE: 'bleu', VALIDEE: 'bleu-fonce', EFFECTUEE: 'vert', REPORTEE: 'orange', ANNULEE: 'gris' }[appointment.status] || 'gris') : 'orange' }} />
                </header>
                <dl>
                  <div><dt>Localisation</dt><dd>{details?.address || pme.adresse || '—'}{details?.communes || pme.communes ? ` · ${details?.communes || pme.communes}` : ''}</dd></div>
                  <div><dt>Responsable / contact</dt><dd>{details?.contactName || pme.contact || '—'}{details?.contactRole || pme.fonction ? ` · ${details?.contactRole || pme.fonction}` : ''}{details?.phone || pme.tel ? ` · ${details?.phone || pme.tel}` : ''}</dd></div>
                  <div><dt>Étude validée le</dt><dd>{details?.transmittedAt ? new Date(details.transmittedAt).toLocaleString('fr-FR') : 'Date non disponible'}</dd></div>
                  <div><dt>Validée par</dt><dd>{details?.validatedByName || details?.validatedBy || 'Non renseigné'}</dd></div>
                  <div><dt>Documents obligatoires</dt><dd>{documents.length
                    ? documents.map(document => `${document.name} (${document.status === 'VALIDE' ? 'validé' : document.status || 'à vérifier'})`).join(' · ')
                    : 'Aucun document obligatoire référencé'}</dd></div>
                  <div><dt>Rendez-vous</dt><dd>{appointment
                    ? `${new Date(appointment.scheduledAt).toLocaleString('fr-FR')} · ${appointment.location || 'lieu non renseigné'} · ${appointment.inspectorName || 'inspecteur non renseigné'}`
                    : 'Aucun rendez-vous planifié'}</dd></div>
                  <div className="inspector-queue-observations"><dt>Observations administratives</dt><dd>{details?.validationReason || details?.dossierObservations || details?.authorizationObservations || pme.dossierObservations || pme.authorizationObservations || '—'}</dd></div>
                </dl>
                <div className="row">
                  <button type="button" className="btn sec" onClick={() => void openPme(pme.id)}>Consulter la fiche</button>
                  {!appointment || ['ANNULEE', 'EFFECTUEE'].includes(appointment.status)
                    ? <button type="button" className="btn" onClick={() => openScheduler(pme.id)}>Planifier une inspection</button>
                    : <button type="button" className="btn sec" onClick={() => { setSelectedPmeId(pme.id); setTab('inspections') }}>Ouvrir le rendez-vous</button>}
                </div>
              </article>
            })}
          </div> : <p className="inspection-empty">Aucune PME n’est actuellement en attente d’inspection.</p>}
        </section>
        <section className="box inspector-notification-preview">
          <header className="inspector-queue-heading"><div><h2>Notifications d’inspection</h2><p>{unreadNotificationCount} non lue(s)</p></div>
            <button type="button" className="btn sec" onClick={() => setTab('notifications')}>Historique des notifications</button>
          </header>
          {inspectionNotifications.length ? inspectionNotifications.slice(0, 5).map(notification => <button
            type="button"
            className={`inspector-notification-row${notification.readAt ? '' : ' is-unread'}`}
            key={notification.id}
            onClick={() => void openNotification(notification)}
          >
            <span><strong>{notification.pmeName}</strong> · {notification.dossierReference}</span>
            <small>{new Date(notification.createdAt).toLocaleString('fr-FR')} · {notification.readAt ? 'Lue' : 'Non lue'}</small>
          </button>) : <p className="inspection-empty">Aucune notification reçue.</p>}
        </section>
      </section>}
      {tab === 'pmes' && <section className="box inspector-pme-registry">
        <h1>Registre des PME</h1>
        <p>Consultation en lecture seule des PME accessibles à votre compte.</p>
        <div className="inspector-pme-layout">
          <div>
            <label htmlFor="inspector-pme-search">Rechercher une PME</label>
            <input id="inspector-pme-search" className="inspector-pme-search" value={pmeSearch} onChange={event => setPmeSearch(event.target.value)} placeholder="Nom, numéro, contact, commune…" />
            <p>{filteredPmes.length.toLocaleString('fr-FR')} PME</p>
            <div className="inspector-pme-list">
              {filteredPmes.map(pme => <button
                key={pme.id}
                type="button"
                className={`inspector-pme-row${String(selectedPmeId) === String(pme.id) ? ' is-selected' : ''}`}
                aria-pressed={String(selectedPmeId) === String(pme.id)}
                onClick={() => setSelectedPmeId(pme.id)}
              >
                <strong>{pme.nom}</strong>
                <span>PME n° {pme.id} · {pme.type || 'Type non renseigné'}</span>
                <span>{pme.communes || pme.adresse || 'Localisation non renseignée'}</span>
              </button>)}
              {!filteredPmes.length && <p>Aucune PME ne correspond à la recherche.</p>}
            </div>
          </div>
          <section className="inspector-pme-detail" aria-live="polite">
            {selectedPme ? <>
              <h2>{selectedPme.nom}</h2>
              <dl className="inspector-pme-fields">
                <div><dt>Numéro PME</dt><dd>{selectedPme.id}</dd></div>
                <div><dt>Catégorie</dt><dd>{selectedPme.type || '—'}</dd></div>
                <div><dt>Statut du dossier</dt><dd>{DOSSIER_LABELS[selectedPme.dossierStatus] || selectedPme.dossierStatus || '—'}</dd></div>
                <div><dt>Statut d’autorisation</dt><dd>{AUTH_LABELS[selectedPme.authorizationStatus] || selectedPme.authorizationStatus || '—'}</dd></div>
                <div><dt>Référence d’autorisation</dt><dd>{selectedPme.authorizationReference || selectedPme.numAut || '—'}</dd></div>
                <div><dt>Délivrée le</dt><dd>{fmt(selectedPme.authorizationIssueDate || selectedPme.dateAut)}</dd></div>
                <div><dt>Expire le</dt><dd>{fmt(selectedPme.authorizationExpiryDate || selectedPme.expAut)}</dd></div>
                <div><dt>Contact</dt><dd>{selectedPme.contact || '—'}{selectedPme.fonction ? ` · ${selectedPme.fonction}` : ''}</dd></div>
                <div><dt>Téléphone</dt><dd>{selectedPme.tel || '—'}</dd></div>
                <div><dt>E-mail</dt><dd>{selectedPme.email || '—'}</dd></div>
                <div><dt>Adresse</dt><dd>{selectedPme.adresse || '—'}</dd></div>
                <div><dt>Communes</dt><dd>{selectedPme.communes || '—'}</dd></div>
                <div><dt>Quartiers</dt><dd>{selectedPme.quartiers || '—'}</dd></div>
                <div><dt>Statut juridique</dt><dd>{selectedPme.statutJuridique || '—'}</dd></div>
              </dl>
              {pendingDetailsByPme.get(String(selectedPme.id)) && <section className="inspector-pending-details">
                <h3>Transmission administrative</h3>
                <p><strong>Référence :</strong> {pendingDetailsByPme.get(String(selectedPme.id)).dossierReference}
                  {' · '}<strong>Transmise le :</strong> {pendingDetailsByPme.get(String(selectedPme.id)).transmittedAt
                    ? new Date(pendingDetailsByPme.get(String(selectedPme.id)).transmittedAt).toLocaleString('fr-FR')
                    : '—'}
                  {' · '}<strong>Validée par :</strong> {pendingDetailsByPme.get(String(selectedPme.id)).validatedByName || pendingDetailsByPme.get(String(selectedPme.id)).validatedBy || '—'}
                </p>
                <p><strong>Motif / observations :</strong> {pendingDetailsByPme.get(String(selectedPme.id)).validationReason || pendingDetailsByPme.get(String(selectedPme.id)).dossierObservations || pendingDetailsByPme.get(String(selectedPme.id)).authorizationObservations || '—'}</p>
                <ul>{pendingDetailsByPme.get(String(selectedPme.id)).requiredDocuments.map((document, index) => <li key={`${document.name}-${index}`}>{document.name} · {document.status === 'VALIDE' ? 'Validé' : document.status || 'À vérifier'}</li>)}</ul>
              </section>}
              <AuthorizationProgress
                pme={selectedPme}
                history={authorizationHistory.filter(event => String(event.pme_id) === String(selectedPme.id))}
              />
            </> : <p>Sélectionnez une PME pour consulter sa fiche.</p>}
          </section>
        </div>
      </section>}
      {tab === 'inspections' && <InspectionPlanning
        appointments={appointments}
        pmes={pmes}
        agents={agents}
        reports={reports}
        history={history}
        attachments={attachments}
        attachmentHistory={attachmentHistory}
        dossierReferences={Object.fromEntries(pendingInspectionDetails.map(item => [String(item.pmeId), item.dossierReference]))}
        canSchedule={canScheduleInspections}
        canUpdate={false}
        canCreateInspection={canCreateInspection}
        canManageAssignedAppointments={canManageAssignedAppointments}
        canEditAssignedAppointments={canEditAssignedAppointments}
        canCancelInspectionSchedules={canCancelInspectionSchedules}
        canValidateInspectionSchedules={canValidateInspectionSchedules}
        canRejectInspectionSchedules={canRejectInspectionSchedules}
        canRescheduleInspectionSchedules={canRescheduleInspectionSchedules}
        currentUserId={session.user.id}
        currentUserName={getInspectionAgentName({ email: session.user.email, display_name: session.user.user_metadata?.full_name || session.user.user_metadata?.name })}
        canManageAttachments={canManageAttachments}
        canRemoveAttachments={canRemoveAttachments}
        onSave={onSaveAppointment}
        onSaveReport={onSaveReport}
        onTransitionAuthorization={onTransitionAuthorization}
        onTransitionAppointment={onTransitionAppointment}
        initialPmeId={schedulePmeId}
        onUpload={onUpload}
        onOpen={onOpen}
        onDownload={onDownload}
        onPreview={onPreview}
        onRemove={onRemove}
        onOpenPme={openPme}
      />}
      {tab === 'notifications' && <section className="box inspector-notifications-page">
        <p className="eyebrow">ALERTES DE TRANSMISSION</p>
        <h1>Notifications d’inspection</h1>
        <p>Les notifications sont conservées dans Supabase et ciblées sur le compte inspecteur connecté.</p>
        {inspectionNotifications.length ? <div className="inspector-notification-list">
          {inspectionNotifications.map(notification => <article className={`inspector-notification-card${notification.readAt ? '' : ' is-unread'}`} key={notification.id}>
            <header><div><span className="eyebrow">{notification.readAt ? 'NOTIFICATION LUE' : 'NOUVELLE PME À INSPECTER'}</span><h2>{notification.pmeName}</h2></div>
              <small>{new Date(notification.createdAt).toLocaleString('fr-FR')}</small></header>
            <p>La PME vient de terminer son étude administrative.</p>
            <dl>
              <div><dt>Statut précédent</dt><dd>{AUTH_LABELS[notification.oldStatus] || notification.oldStatus}</dd></div>
              <div><dt>Nouveau statut</dt><dd>{AUTH_LABELS[notification.newStatus] || notification.newStatus}</dd></div>
              <div><dt>Référence du dossier</dt><dd>{notification.dossierReference}</dd></div>
              <div><dt>Transmission validée par</dt><dd>{notification.validatedByName || notification.validatedBy || '—'}</dd></div>
              {notification.transitionReason && <div><dt>Motif</dt><dd>{notification.transitionReason}</dd></div>}
            </dl>
            <button type="button" className="btn" onClick={() => void openNotification(notification)}>Ouvrir la fiche PME</button>
          </article>)}
        </div> : <p className="inspection-empty">Aucune notification reçue pour le moment.</p>}
      </section>}
      {tab === 'cfg' && <section className="inspector-account-settings">
        <header className="inspector-settings-heading">
          <div><p className="eyebrow">ESPACE PERSONNEL</p><h1>Réglages du compte</h1>
            <p>Consultez votre identité, votre rôle et les accès associés à ce compte inspecteur.</p>
          </div>
        </header>
        <div className="inspector-settings-grid">
          <section className="box inspector-account-card">
            <div className="inspector-account-identity">
              <span className="inspector-account-avatar" aria-hidden="true">
                {(session.user.user_metadata?.full_name || session.user.user_metadata?.name || session.user.email || 'I')
                  .split(/\s+/).slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase('fr')}
              </span>
              <div><h2>{session.user.user_metadata?.full_name || session.user.user_metadata?.name || 'Inspecteur'}</h2>
                <p>{session.user.email || 'Adresse e-mail non renseignée'}</p>
              </div>
            </div>
            <dl className="inspector-account-details">
              <div><dt>Rôle</dt><dd><Tag s={{
                label: canAssignInspectionAppointments ? 'Superviseur des inspecteurs' : 'Agent inspecteur',
                cls: 'bleu-fonce',
              }} /></dd></div>
              <div><dt>État de session</dt><dd><span className={`inspector-connection-state${networkAvailable ? ' is-online' : ''}`}><i />{networkAvailable ? 'Connecté' : 'Hors connexion'}</span></dd></div>
              <div><dt>Vérification des accès</dt><dd>{permissionsVerified ? 'Autorisations confirmées' : 'Vérification en cours'}</dd></div>
            </dl>
          </section>
          <section className="box inspector-permissions-card">
            <h2>Accès de ce compte</h2>
            <p>Les actions disponibles restent limitées aux autorisations Supabase et aux inspections accessibles à votre profil.</p>
            <ul>
              {permissions.map(permission => <li key={permission}>{INSPECTOR_PERMISSION_LABELS[permission] || permission}</li>)}
            </ul>
          </section>
        </div>
        <section className="box inspector-account-security">
          <div><h2>Sécurité et session</h2><p>La connexion et les données de compte sont gérées par le service sécurisé REGEDEK PME.</p></div>
          <button className="btn sec" type="button" onClick={onSignOut}>Se déconnecter</button>
        </section>
      </section>}
    </main>
  </div>
}

function PasswordRecovery({ busy, notice, onSave }) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const submit = (event) => {
    event.preventDefault()
    if (password.length < 8) { setConfirmation('Le mot de passe doit contenir au moins 8 caractères.'); return }
    setConfirmation('')
    onSave({ password })
  }
  return <main className="auth-page"><section className="auth-card">
    <Brand />
    <div className="auth-heading"><span className="eyebrow">SÉCURITÉ DU COMPTE</span><h1>Nouveau mot de passe</h1><p>Choisis un mot de passe d’au moins 8 caractères.</p></div>
    {notice && <p className="auth-notice" role="alert">{notice}</p>}
    {confirmation && <p className="auth-notice" role="alert">{confirmation}</p>}
    <form className="auth-form" onSubmit={submit}>
      <div className="full"><label htmlFor="new-password">Nouveau mot de passe</label><input id="new-password" type="password" autoComplete="new-password" minLength={8} value={password} onChange={e => setPassword(e.target.value)} required /></div>
      <button className="btn auth-submit" type="submit" disabled={busy}>{busy ? 'Patiente…' : 'Enregistrer le mot de passe'}</button>
    </form>
  </section></main>
}

function Table({ rows, appointments = [], onOpen, onEdit, onArchive, onDelete, canEdit, canArchive, canDelete }) {
  const appointmentsByPme = new Map()
  for (const appointment of appointments) {
    if (!['PLANIFIEE', 'REPORTEE'].includes(appointment.status)) continue
    const pmeId = String(appointment.pmeId)
    const pmeAppointments = appointmentsByPme.get(pmeId) || []
    pmeAppointments.push(appointment)
    appointmentsByPme.set(pmeId, pmeAppointments)
  }
  return <div className="tw"><table className="pme-table"><thead><tr>
    <th>N° PME</th><th>Entreprise</th><th>Catégorie</th><th>Statut du dossier</th><th>Autorisation REGEDEK</th><th>Décision réglementaire</th><th>Échéance REGEDEK historique</th><th>Statut ministériel</th><th>Expiration ministérielle</th><th>Téléphone</th><th>Actions</th>
  </tr></thead><tbody>
    {rows.map(r => <tr key={r.id} className={`cl${isAuthorizationExpired(r.authorizationStatus, r.authorizationExpiryDate) ? ' pme-expired-row' : ''}`} onClick={() => onOpen(r)}>
      <td data-label="N° PME"><b>{r.numero}</b></td>
      <td data-label="Entreprise"><b>{r.nom}</b>{r.archivedAt && <small className="pme-archive-badge">Archivée le {fmt(r.archivedAt)}</small>}
        {(appointmentsByPme.get(String(r.id)) || []).map(appointment => (
          <div className="pme-planned-inspection" key={appointment.id}>
            <strong>{appointment.status === 'REPORTEE' ? 'Inspection reportée' : 'Inspection planifiée'}</strong>
            <span>{new Date(appointment.scheduledAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</span>
            <span>{appointment.location || 'Lieu non renseigné'} · {appointment.inspectorName || 'Inspecteur non renseigné'}</span>
          </div>
        ))}
      </td>
      <td data-label="Catégorie">{r.type || '—'}</td>
      <td data-label="Statut du dossier"><Tag s={dossierTag(r.dossierStatus)} /></td>
      <td data-label="N° autorisation REGEDEK">{r.authorizationReference || r.numAut || '—'}</td>
      <td data-label="Décision réglementaire"><Tag s={authTag(r.authorizationStatus, r.authorizationExpiryDate)} /></td>
      <td data-label="Échéance REGEDEK historique">{fmt(r.expAut)}</td>
      <td data-label="Statut ministériel"><Tag s={r.sAgr} /></td>
      <td data-label="Expiration ministérielle">{fmt(r.expAgr)}</td>
      <td data-label="Téléphone">{r.tel || '—'}</td>
      <td data-label="Actions">
        <div className="row">
          <button className="btn sec" onClick={(e) => { e.stopPropagation(); onOpen(r) }}>Voir</button>
          {canEdit && <button className="btn" onClick={(e) => { e.stopPropagation(); onEdit(r) }}>Modifier</button>}
          {canArchive && <button className="btn red" onClick={(e) => { e.stopPropagation(); onArchive(r) }}>Archiver</button>}
          {canDelete && <button className="btn red" onClick={(e) => { e.stopPropagation(); onDelete(r) }}>Supprimer</button>}
        </div>
      </td>
    </tr>)}
    {!rows.length && <tr><td colSpan="11">Aucun résultat.</td></tr>}
  </tbody></table></div>
}

function ArchivedPmeTable({ rows, onRestore, onDelete, canDelete }) {
  return <section>
    <h2>PME archivées</h2>
    <p>Les PME archivées sont retirées du registre actif, mais leurs achats, documents et historiques sont conservés.</p>
    <div className="tw"><table className="pme-table"><thead><tr>
      <th>Entreprise</th><th>Catégorie</th><th>Référence autorisation</th><th>Date d’archivage</th><th>Action</th>
    </tr></thead><tbody>
      {rows.map(pme => <tr key={pme.id}>
        <td data-label="Entreprise"><b>{pme.nom}</b></td>
        <td data-label="Catégorie">{pme.type || '—'}</td>
        <td data-label="Référence autorisation">{pme.authorizationReference || pme.numAut || '—'}</td>
        <td data-label="Date d’archivage">{pme.archivedAt ? new Date(pme.archivedAt).toLocaleString('fr-FR') : '—'}</td>
        <td data-label="Action"><div className="row"><button className="btn sec" onClick={() => onRestore(pme)}>Restaurer</button>{canDelete && <button className="btn red" onClick={() => onDelete(pme)}>Supprimer</button>}</div></td>
      </tr>)}
      {!rows.length && <tr><td colSpan="5">Aucune PME archivée.</td></tr>}
    </tbody></table></div>
  </section>
}

function AuthorizationProgress({ pme, history = [] }) {
  const steps = [
    { status: 'EN_ETUDE_ADMINISTRATIVE', label: 'Étude administrative' },
    { status: 'EN_ATTENTE_INSPECTION', label: 'Inspection' },
    { status: 'EN_ATTENTE_SIGNATURE', label: 'Signature / DG' },
    { status: 'AUTORISE', label: 'Autorisation' },
  ]
  const specialStatus = ['NON_CONFORME', 'EXPIRE'].includes(pme.authorizationStatus)
  const currentIndex = steps.findIndex(step => step.status === pme.authorizationStatus)
  const eventsByStatus = new Map()
  for (const event of [...history].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))) {
    if (event.new_status) eventsByStatus.set(event.new_status, event)
  }
  const reached = index => eventsByStatus.has(steps[index].status)
    || pme.authorizationStatus === 'AUTORISE'
    || pme.authorizationStatus === 'EXPIRE'
    || (!specialStatus && index < currentIndex)

  return <section className="authorization-progress" aria-label="Parcours réglementaire de la PME">
    <div className="authorization-progress-heading">
      <h3>Parcours réglementaire</h3>
      <Tag s={authTag(pme.authorizationStatus, pme.authorizationExpiryDate)} />
    </div>
    <ol className="authorization-progress-steps">
      {steps.map((step, index) => {
        const event = eventsByStatus.get(step.status)
        const active = !specialStatus && currentIndex === index
        return <li key={step.status} className={`${active ? 'is-current' : ''}${reached(index) ? ' is-complete' : ''}`}>
          <span className="authorization-progress-marker">{reached(index) ? '✓' : index + 1}</span>
          <div><strong>{step.label}</strong>
            <small>{event
              ? `${new Date(event.created_at).toLocaleString('fr-FR')} · ${event.actor_id || 'Système'}`
              : active ? 'Étape actuelle' : 'À venir'}</small>
          </div>
        </li>
      })}
    </ol>
    {pme.authorizationStatus === 'EN_ATTENTE_SIGNATURE' && <p className="metric-note">
      Transmise à la DG : {pme.authorizationSubmittedToDgAt
        ? new Date(pme.authorizationSubmittedToDgAt).toLocaleString('fr-FR')
        : eventsByStatus.get('EN_ATTENTE_SIGNATURE')?.submitted_to_dg_at
          ? new Date(eventsByStatus.get('EN_ATTENTE_SIGNATURE').submitted_to_dg_at).toLocaleString('fr-FR')
          : eventsByStatus.get('EN_ATTENTE_SIGNATURE')?.created_at
            ? new Date(eventsByStatus.get('EN_ATTENTE_SIGNATURE').created_at).toLocaleString('fr-FR')
            : '—'}
    </p>}
    {specialStatus && <p className="authorization-special-state">
      Situation particulière : {AUTH_LABELS[pme.authorizationStatus]}. Le parcours peut être repris après correction ou renouvellement, avec justification.
    </p>}
  </section>
}

function AuthorizationWorkflow({
  pme, documents, reports, appointments, canManageAuthorization, canTransitionInspection,
  canFinalizeAuthorization, onTransition,
}) {
  const [reason, setReason] = useState('')
  const [reference, setReference] = useState(pme.authorizationReference || '')
  const [issueDate, setIssueDate] = useState(pme.authorizationIssueDate || '')
  const [expiryDate, setExpiryDate] = useState(pme.authorizationExpiryDate || '')
  const [signerName, setSignerName] = useState(pme.authoritySignerName || '')
  const [signerTitle, setSignerTitle] = useState(pme.authoritySignerTitle || '')
  const [busy, setBusy] = useState(false)
  const administrativeIssues = getAdministrativeDossierIssues(pme.dossierStatus, documents)
  const administrativeReady = administrativeIssues.length === 0
  const completedAppointmentIds = new Set(appointments
    .filter(item => item.status === 'EFFECTUEE')
    .map(item => String(item.id)))
  const latestReport = [...reports]
    .filter(report => String(report.pmeId) === String(pme.id)
      && completedAppointmentIds.has(String(report.appointmentId)))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || Number(b.id) - Number(a.id))[0]
  const appointment = appointments.find(item => String(item.id) === String(latestReport?.appointmentId))
  const validInspection = appointment?.status === 'EFFECTUEE'
    && ['CONFORME', 'CONFORME_AVEC_OBSERVATIONS'].includes(latestReport?.result)
    && Boolean(latestReport?.date && latestReport?.visitedAt && latestReport?.inspectorName?.trim() && latestReport?.observations?.trim())
  const nonComplianceReady = appointment?.status === 'EFFECTUEE'
    && latestReport?.result === 'NON_CONFORME'
    && Boolean(latestReport?.date && latestReport?.visitedAt
      && latestReport?.inspectorName?.trim()
      && latestReport?.observations?.trim()
      && latestReport?.nonConformities?.trim())

  const submitTransition = async (targetStatus, details = {}) => {
    if (!reason.trim()) {
      alert('Le motif de cette transition est obligatoire.')
      return
    }
    if (targetStatus === 'AUTORISE' && (
      !reference.trim() || !issueDate || !expiryDate || expiryDate < issueDate
      || !signerName.trim() || !signerTitle.trim()
    )) {
      alert('Renseigne la référence, des dates cohérentes et l’identité/fonction du signataire.')
      return
    }
    const confirmation = targetStatus === 'AUTORISE'
      ? 'Confirmer l’autorisation officielle de cette PME ?'
      : `Confirmer le passage au statut « ${AUTH_LABELS[targetStatus]} » ?`
    if (!window.confirm(confirmation)) return

    setBusy(true)
    try {
      const saved = await onTransition(pme.id, targetStatus, reason.trim(), {
        ...details,
        reference: targetStatus === 'AUTORISE' ? reference.trim() : undefined,
        issueDate: targetStatus === 'AUTORISE' ? issueDate : undefined,
        expiryDate: targetStatus === 'AUTORISE' ? expiryDate : undefined,
        signerName: targetStatus === 'AUTORISE' ? signerName.trim() : undefined,
        signerTitle: targetStatus === 'AUTORISE' ? signerTitle.trim() : undefined,
      })
      if (saved) setReason('')
    } finally {
      setBusy(false)
    }
  }

  const available = canManageAuthorization || canTransitionInspection || canFinalizeAuthorization
  if (!available) return null

  return <section className="authorization-workflow">
    <h3>Actions du circuit réglementaire</h3>
    <label>Motif de la transition *
      <textarea rows="2" value={reason} onChange={event => setReason(event.target.value)} />
    </label>
    {pme.authorizationStatus === 'EN_ETUDE_ADMINISTRATIVE' && canManageAuthorization && <>
      {administrativeIssues.length > 0 && <div className="metric-note" role="status">
        <p>La validation est bloquée pour les raisons suivantes :</p>
        <ul>{administrativeIssues.map(issue => <li key={issue}>{issue}</li>)}</ul>
      </div>}
      <button className="btn" type="button" disabled={busy || !administrativeReady || !reason.trim()} onClick={() => submitTransition('EN_ATTENTE_INSPECTION')}>
        Valider l'étude administrative et passer à l'inspection
      </button>
    </>}
    {pme.authorizationStatus === 'EN_ATTENTE_INSPECTION' && canTransitionInspection && <>
      {validInspection
        ? <button className="btn" type="button" disabled={busy || !reason.trim()} onClick={() => submitTransition('EN_ATTENTE_SIGNATURE')}>
          Inspection effectuée – Valider et passer à la signature
        </button>
        : <p className="metric-note">La signature attend un rendez-vous effectué et un compte rendu complet concluant.</p>}
      {nonComplianceReady && <button className="btn red" type="button" disabled={busy || !reason.trim()} onClick={() => submitTransition('NON_CONFORME', { nonComplianceReason: latestReport.nonConformities.trim() })}>
        Enregistrer les non-conformités de l'inspection
      </button>}
    </>}
    {pme.authorizationStatus === 'EN_ATTENTE_SIGNATURE' && canFinalizeAuthorization && <>
      <div className="grid">
        <div><label>Référence officielle *</label><input value={reference} onChange={event => setReference(event.target.value)} /></div>
        <div><label>Date d'autorisation *</label><input type="date" value={issueDate} onChange={event => setIssueDate(event.target.value)} /></div>
        <div><label>Date d'expiration *</label><input type="date" value={expiryDate} onChange={event => setExpiryDate(event.target.value)} /></div>
        <div><label>Nom du signataire DG *</label><input value={signerName} onChange={event => setSignerName(event.target.value)} /></div>
        <div><label>Fonction du signataire *</label><input value={signerTitle} onChange={event => setSignerTitle(event.target.value)} /></div>
      </div>
      <button className="btn" type="button" disabled={busy || !reason.trim()} onClick={() => submitTransition('AUTORISE')}>
        Valider la signature et autoriser la PME
      </button>
    </>}
    {['NON_CONFORME', 'EXPIRE'].includes(pme.authorizationStatus) && canManageAuthorization && <button
      className="btn sec"
      type="button"
      disabled={busy || !reason.trim()}
      onClick={() => submitTransition('EN_ETUDE_ADMINISTRATIVE')}
    >Reprendre le circuit après corrections / renouvellement</button>}
  </section>
}

function InspectionPromotionAction({ pme, appointment, report, canTransition, onTransition }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  if (!canTransition || pme?.authorizationStatus !== 'EN_ATTENTE_INSPECTION' || !report) return null

  let targetStatus = ''
  let label = ''
  let nonComplianceReason = ''
  if (appointment?.status === 'EFFECTUEE'
      && ['CONFORME', 'CONFORME_AVEC_OBSERVATIONS'].includes(report.result)
      && report.date && report.visitedAt && report.inspectorName?.trim() && report.observations?.trim()) {
    targetStatus = 'EN_ATTENTE_SIGNATURE'
    label = 'Inspection effectuée – Valider et passer à la signature'
  } else if (appointment?.status === 'EFFECTUEE' && report.result === 'NON_CONFORME'
      && report.date && report.visitedAt
      && report.inspectorName?.trim() && report.observations?.trim() && report.nonConformities?.trim()) {
    targetStatus = 'NON_CONFORME'
    nonComplianceReason = report.nonConformities.trim()
    label = "Enregistrer les non-conformités de l'inspection"
  }
  if (!targetStatus) return null

  const submit = async () => {
    if (!reason.trim() || !window.confirm(`Confirmer : ${label.toLocaleLowerCase('fr')} ?`)) return
    setBusy(true)
    try {
      if (await onTransition(pme.id, targetStatus, reason.trim(), { nonComplianceReason })) setReason('')
    } finally {
      setBusy(false)
    }
  }
  return <div className="inspection-authorization-transition">
    <label>Motif de la transition réglementaire *
      <textarea rows="2" value={reason} onChange={event => setReason(event.target.value)} />
    </label>
    <button className={targetStatus === 'NON_CONFORME' ? 'btn red' : 'btn'} type="button" disabled={busy || !reason.trim()} onClick={submit}>
      {busy ? 'Validation…' : label}
    </button>
  </div>
}

function DossierEditor({ pme, onSave }) {
  const [status, setStatus] = useState(pme.dossierStatus || 'DOSSIER_NON_SOUMIS')
  const [observations, setObservations] = useState(pme.dossierObservations || '')
  const [busy, setBusy] = useState(false)
  const submit = async e => { e.preventDefault(); setBusy(true); await onSave({ status, observations }); setBusy(false) }
  return <form className="admin-editor" onSubmit={submit}>
    <h3>Modifier le statut du dossier</h3>
    <p className="metric-note">Quand le dossier est déclaré complet et que toutes les pièces obligatoires ont été validées, le statut passe automatiquement en attente d’inspection.</p>
    <div className="grid">
      <div className="full"><label>Statut documentaire</label><select value={status} onChange={e => setStatus(e.target.value)}>{DOSSIER_STATUSES.map(s => <option key={s} value={s}>{DOSSIER_LABELS[s]}</option>)}</select></div>
      <div className="full"><label>Observations administratives</label><textarea rows="3" value={observations} onChange={e => setObservations(e.target.value)} /></div>
    </div>
    <button className="btn" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer le dossier'}</button>
  </form>
}

function AuthorizationEditor({ pme, onSave }) {
  const [reference, setReference] = useState(pme.authorizationReference || '')
  const [issueDate, setIssueDate] = useState(pme.authorizationIssueDate || '')
  const [expiryDate, setExpiryDate] = useState(pme.authorizationExpiryDate || '')
  const [observations, setObservations] = useState(pme.authorizationObservations || '')
  const [nonComplianceReason, setNonComplianceReason] = useState(pme.nonComplianceReason || '')
  const [signerName, setSignerName] = useState(pme.authoritySignerName || '')
  const [signerTitle, setSignerTitle] = useState(pme.authoritySignerTitle || '')
  const [busy, setBusy] = useState(false)
  const submit = async e => {
    e.preventDefault()
    if (pme.authorizationStatus === 'NON_CONFORME' && !nonComplianceReason.trim()) return alert('Le motif de non-conformité est obligatoire.')
    setBusy(true)
    await onSave({ reference, issueDate, expiryDate, observations, nonComplianceReason, signerName, signerTitle })
    setBusy(false)
  }
  return <form className="admin-editor authorization-editor" onSubmit={submit}>
    <h3>Informations de l’autorisation · utilisateurs habilités</h3>
    <div className="grid">
      <div className="full"><label>Statut réglementaire actuel</label><p><Tag s={authTag(pme.authorizationStatus, pme.authorizationExpiryDate)} /></p></div>
      {(pme.authorizationStatus === 'AUTORISE' || reference || issueDate || expiryDate) && <>
        <div><label>Référence de l'autorisation</label><input value={reference} onChange={e => setReference(e.target.value)} /></div>
        <div><label>Date de délivrance</label><input type="date" value={issueDate} onChange={e => setIssueDate(e.target.value)} /></div>
        <div><label>Date d'expiration</label><input type="date" value={expiryDate} onChange={e => setExpiryDate(e.target.value)} /></div>
        <div><label>Nom de l'autorité signataire</label><input value={signerName} onChange={e => setSignerName(e.target.value)} /></div>
        <div><label>Fonction du signataire</label><input value={signerTitle} onChange={e => setSignerTitle(e.target.value)} /></div>
      </>}
      {pme.authorizationStatus === 'NON_CONFORME' && <div className="full"><label>Motif de non-conformité</label><textarea rows="2" value={nonComplianceReason} onChange={e => setNonComplianceReason(e.target.value)} required /></div>}
      <div className="full"><label>Observations</label><textarea rows="2" value={observations} onChange={e => setObservations(e.target.value)} /></div>
    </div>
    <button className="btn sec" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer les informations'}</button>
  </form>
}

function InspectionForm({ onSave, onBusyChange = () => {}, appointmentId = null, initialInspectorName = '' }) {
  const [result, setResult] = useState('CONFORME')
  const [observations, setObservations] = useState('')
  const [inspectorName, setInspectorName] = useState(() => INSPECTION_AGENT_NAMES.includes(initialInspectorName) ? initialInspectorName : '')
  const [visitedAt, setVisitedAt] = useState(() => localDateTimeInput())
  const [gps, setGps] = useState(null)
  const [gpsStatus, setGpsStatus] = useState('unavailable')
  const [nonConformities, setNonConformities] = useState('')
  const [recommendations, setRecommendations] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submitLock = useRef(false)
  const captureGps = () => {
    if (!navigator.geolocation) { setGps(null); setGpsStatus('unavailable'); return }
    navigator.geolocation.getCurrentPosition(position => {
      setGps({ latitude: position.coords.latitude, longitude: position.coords.longitude })
      setGpsStatus('captured')
    }, error => {
      setGps(null); setGpsStatus(error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable')
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 })
  }
  const submit = async e => {
    e.preventDefault()
    if (submitLock.current) return
    if (!observations.trim() || !inspectorName.trim()) {
      setError('Le compte rendu et les agents participants sont obligatoires.')
      return
    }
    submitLock.current = true
    setBusy(true)
    onBusyChange(true)
    setError('')
    try {
      const ok = await onSave({ appointmentId, result, observations: observations.trim(), date: visitedAt.slice(0, 10), visitedAt: visitedAt ? new Date(visitedAt).toISOString() : null, visitLatitude: gps?.latitude ?? null, visitLongitude: gps?.longitude ?? null, visitLocationStatus: gpsStatus, nonConformities, recommendations, followUp, inspectorName: inspectorName.trim() })
      if (ok) { setObservations(''); setInspectorName(''); setNonConformities(''); setRecommendations(''); setFollowUp('') }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'L’enregistrement du compte rendu a échoué.')
    } finally {
      submitLock.current = false
      setBusy(false)
      onBusyChange(false)
    }
  }
  return <form className="admin-editor inspection-editor" onSubmit={submit}>
    <h3>Compte rendu de l’inspection</h3>
    <div className="grid">
      <div><label>Résultat</label><select value={result} onChange={e => setResult(e.target.value)}><option value="CONFORME">Conforme</option><option value="CONFORME_AVEC_OBSERVATIONS">Conforme avec observations</option><option value="NON_CONFORME">Non conforme</option><option value="REINSPECTION_REQUISE">Inspection à reprogrammer</option></select></div>
      <div><label>Date et heure de la visite</label><input type="datetime-local" value={visitedAt} onChange={e => setVisitedAt(e.target.value)} required /></div>
      <div className="full inspection-gps-control"><label>Coordonnées GPS</label><span>{gps ? `${gps.latitude.toFixed(6)}, ${gps.longitude.toFixed(6)}` : gpsStatus === 'denied' ? 'Autorisation refusée' : 'Position indisponible'}</span><button type="button" className="btn sec" onClick={captureGps}>Utiliser ma position réelle</button></div>
      <div className="full"><label>Agent inspecteur ayant participé à l’inspection</label><select value={inspectorName} onChange={e => setInspectorName(e.target.value)} required>
        <option value="">Sélectionner un inspecteur</option>
        {INSPECTION_AGENT_NAMES.map(name => <option key={name} value={name}>{name}</option>)}
      </select></div>
      <div className="full"><label>Compte rendu de l’inspection</label><textarea rows="3" value={observations} onChange={e => setObservations(e.target.value)} required /></div>
      <div className="full"><label>Non-conformités constatées</label><textarea rows="2" value={nonConformities} onChange={e => setNonConformities(e.target.value)} /></div>
      <div className="full"><label>Recommandations</label><textarea rows="2" value={recommendations} onChange={e => setRecommendations(e.target.value)} /></div>
      <div className="full"><label>Suites à donner</label><textarea rows="2" value={followUp} onChange={e => setFollowUp(e.target.value)} /></div>
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
    <button className="btn" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer le compte rendu'}</button>
  </form>
}

function InspectionPlanning({ appointments, pmes, agents = [], reports = [], history, attachments, attachmentHistory, dossierReferences = {}, canSchedule, canUpdate, canCreateInspection = false, canManageAssignedAppointments = false, canAssignInspectionAppointments = false, canEditAssignedAppointments = false, canCancelInspectionSchedules = false, canValidateInspectionSchedules = false, canRejectInspectionSchedules = false, canRescheduleInspectionSchedules = false, canManageAttachments, canRemoveAttachments, currentUserId = '', currentUserName = '', initialPmeId = '', onSave, onSaveReport, onTransitionAuthorization, onTransitionAppointment, onUpload, onOpen, onDownload, onPreview, onRemove, onOpenPme }) {
  const emptyForm = () => ({
    pmeId: initialPmeId,
    scheduledAt: '',
    location: '',
    inspectorId: currentUserId,
    inspectorName: currentUserName,
    instructions: '',
    modificationReason: '',
    status: 'PLANIFIEE',
  })
  const [form, setForm] = useState(() => emptyForm())
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const [plannerOpen, setPlannerOpen] = useState(Boolean(initialPmeId))
  const [activeStatus, setActiveStatus] = useState('TOUS')
  const [transitionTarget, setTransitionTarget] = useState(null)
  const [reportTarget, setReportTarget] = useState(null)
  const [selectedAppointmentId, setSelectedAppointmentId] = useState(null)
  const [reportBusy, setReportBusy] = useState(false)
  const [pmeFilter, setPmeFilter] = useState('')
  const [pmeSelectionSearch, setPmeSelectionSearch] = useState('')
  const [communeFilter, setCommuneFilter] = useState('')
  const [appointmentPeriod, setAppointmentPeriod] = useState('ALL')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [inspectorFilter, setInspectorFilter] = useState('')
  const [planningView, setPlanningView] = useState('LISTE')
  const [calendarScale, setCalendarScale] = useState('MOIS')
  const [calendarMonth, setCalendarMonth] = useState(() => new Date())
  const submitLock = useRef(false)
  const pmeNames = new Map(pmes.map(pme => [String(pme.id), pme.nom]))
  const pmeById = new Map(pmes.map(pme => [String(pme.id), pme]))
  const schedulablePmes = canManageAssignedAppointments
    ? pmes.filter(pme => pme.authorizationStatus === 'EN_ATTENTE_INSPECTION')
    : pmes
  const normalizedPmeSelectionSearch = pmeSelectionSearch.trim().toLocaleLowerCase('fr')
  const visibleSchedulablePmes = schedulablePmes.filter(pme => [
    pme.nom,
    String(pme.id),
    pme.authorizationReference,
    pme.numAut,
    pme.adresse,
    pme.communes,
    dossierReferences[String(pme.id)],
  ].some(value => String(value || '').toLocaleLowerCase('fr').includes(normalizedPmeSelectionSearch)))
  const selectedSchedulablePme = schedulablePmes.find(pme => String(pme.id) === String(form.pmeId))
  const pmeSelectionOptions = selectedSchedulablePme
    && !visibleSchedulablePmes.some(pme => String(pme.id) === String(selectedSchedulablePme.id))
    ? [selectedSchedulablePme, ...visibleSchedulablePmes]
    : visibleSchedulablePmes
  const assignableAgents = agents.filter(agent => agent.role === 'inspecteur'
    && INSPECTION_AGENT_NAMES.includes(getInspectionAgentName(agent)))
  const appointmentById = new Map(appointments.map(item => [String(item.id), item]))
  const orderedReports = [...reports].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || Number(a.id) - Number(b.id))
  const reportByAppointment = new Map(orderedReports
    .filter(report => report.appointmentId)
    .map(report => [String(report.appointmentId), report]))
  const latestCompletedReportByPme = new Map(orderedReports
    .filter(report => appointmentById.get(String(report.appointmentId))?.status === 'EFFECTUEE')
    .map(report => [String(report.pmeId), report]))
  const startEdit = appointment => setForm({
    id: appointment.id,
    pmeId: String(appointment.pmeId),
    scheduledAt: localDateTimeInput(appointment.scheduledAt),
    location: appointment.location,
    inspectorId: appointment.inspectorId,
    inspectorName: appointment.inspectorName,
    instructions: appointment.instructions,
    status: appointment.status,
  })
  const submit = async event => {
    event.preventDefault()
    if (submitLock.current) return
    submitLock.current = true
    setFormError('')
    setBusy(true)
    try {
      if (form.id && canEditAssignedAppointments && !form.modificationReason.trim()) {
        setFormError('Le motif de modification est obligatoire.')
        return
      }
      if (!form.id && !schedulablePmes.some(pme => String(pme.id) === String(form.pmeId))) {
        setFormError('Sélectionnez une PME disponible dans la liste.')
        return
      }
      if (!form.id && canAssignInspectionAppointments
        && !assignableAgents.some(agent => agent.user_id === form.inspectorId)) {
        setFormError('Sélectionnez un inspecteur autorisé dans la liste.')
        return
      }
      if (await onSave(form)) {
        setForm(emptyForm())
        setPmeSelectionSearch('')
        setFormError('')
        if (!form.id) {
          setPlannerOpen(false)
          setActiveStatus('PLANIFIEE')
        }
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'La planification a échoué. Réessaie.')
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!initialPmeId) return
    setForm(current => ({ ...current, pmeId: String(initialPmeId) }))
    setPlannerOpen(true)
    setPlanningView('LISTE')
  }, [initialPmeId])
  useEffect(() => {
    if (!selectedAppointmentId || planningView !== 'LISTE') return
    document.getElementById(`inspection-appointment-${selectedAppointmentId}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [selectedAppointmentId, planningView])
  const localDateKey = getInspectorAppointmentDateKey
  const filteredAppointments = filterInspectorAppointments(appointments, {
    pmes,
    dossierReferences: Object.fromEntries(pmes.map(pme => [
      String(pme.id),
      dossierReferences[String(pme.id)] || pme.authorizationReference || pme.numAut || `PME-${pme.id}`,
    ])),
    search: pmeFilter,
    commune: communeFilter,
    dateFrom,
    dateTo,
    period: appointmentPeriod,
    status: 'TOUS',
    inspectorId: inspectorFilter,
  })
  const visibleAppointments = filteredAppointments
    .filter(appointment => activeStatus === 'TOUS' || appointment.status === activeStatus)
  const todayKey = localDateKey(new Date().toISOString())
  const upcomingAppointments = visibleAppointments
    .filter(appointment => localDateKey(appointment.scheduledAt) >= todayKey)
    .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt))
  const historicalAppointments = visibleAppointments
    .filter(appointment => localDateKey(appointment.scheduledAt) < todayKey)
    .sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt))
  const orderedAppointments = [...upcomingAppointments, ...historicalAppointments]
  const communeOptions = [...new Set(pmes.flatMap(pme => String(pme.communes || '').split(/[,;·]/).map(value => value.trim()).filter(Boolean)))]
    .sort((a, b) => a.localeCompare(b, 'fr'))
  const inspectorOptions = INSPECTION_AGENT_NAMES.map(name => [name, name])
  const monthStart = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1)
  const weekStart = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), calendarMonth.getDate() - ((calendarMonth.getDay() + 6) % 7))
  const calendarStart = calendarScale === 'MOIS'
    ? new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1 - ((monthStart.getDay() + 6) % 7))
    : calendarScale === 'SEMAINE' ? weekStart : calendarMonth
  const calendarLength = calendarScale === 'MOIS' ? 42 : calendarScale === 'SEMAINE' ? 7 : 1
  const calendarDays = Array.from({ length: calendarLength }, (_, index) => new Date(calendarStart.getFullYear(), calendarStart.getMonth(), calendarStart.getDate() + index))
  const calendarLabel = calendarScale === 'MOIS'
    ? calendarMonth.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
    : calendarScale === 'SEMAINE'
      ? `${weekStart.toLocaleDateString('fr-FR')} – ${new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6).toLocaleDateString('fr-FR')}`
      : calendarMonth.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const moveCalendar = amount => setCalendarMonth(current => calendarScale === 'MOIS'
    ? new Date(current.getFullYear(), current.getMonth() + amount, 1)
    : new Date(current.getFullYear(), current.getMonth(), current.getDate() + amount * (calendarScale === 'SEMAINE' ? 7 : 1)))
  const statusClass = { PLANIFIEE: 'bleu', VALIDEE: 'bleu-fonce', EFFECTUEE: 'vert', REPORTEE: 'orange', ANNULEE: 'gris', REJETEE: 'rouge' }
  const categories = [
    { status: 'TOUS', label: 'Tous les rendez-vous' },
    { status: 'PLANIFIEE', label: 'Inspections planifiées' },
    { status: 'VALIDEE', label: 'Inspections validées' },
    { status: 'EFFECTUEE', label: 'Inspections effectuées' },
    { status: 'REPORTEE', label: 'Inspections repoussées' },
    { status: 'ANNULEE', label: 'Inspections annulées' },
    { status: 'REJETEE', label: 'Inspections rejetées' },
  ]
  return <section className="inspection-planning">
    <header className="inspection-heading">
      <div><h2>{canManageAssignedAppointments ? 'Tous mes rendez-vous d’inspection' : 'Suivi des inspections'}</h2>
        <p>{canManageAssignedAppointments ? 'Planifications accessibles, rendez-vous, validations et historique.' : canSchedule ? 'Planifie les visites et consulte leurs rapports et leur historique.' : 'Consulte tes affectations, documente la visite et suis son statut.'}</p>
      </div>
      {canSchedule && <button className="btn" type="button" onClick={() => { setPlannerOpen(value => !value); setForm(emptyForm()) }}>
        {plannerOpen ? 'Fermer le formulaire' : '+ Ajouter une inspection'}
      </button>}
    </header>
    <>
      <div className="inspection-schedule-filters">
        <label>Recherche<input value={pmeFilter} onChange={event => setPmeFilter(event.target.value)} placeholder="PME, référence, adresse, observations…" /></label>
        <label>Commune<select value={communeFilter} onChange={event => setCommuneFilter(event.target.value)}>
          <option value="">Toutes les communes</option>
          {communeOptions.map(commune => <option key={commune} value={commune}>{commune}</option>)}
        </select></label>
        <label>Du<input type="date" value={dateFrom} onChange={event => { setDateFrom(event.target.value); setAppointmentPeriod('ALL') }} /></label>
        <label>Au<input type="date" value={dateTo} onChange={event => { setDateTo(event.target.value); setAppointmentPeriod('ALL') }} /></label>
        <label>Inspecteur<select value={inspectorFilter} onChange={event => setInspectorFilter(event.target.value)}>
          <option value="">Tous les agents</option>
          {inspectorOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
      </div>
      <div className="inspection-quick-filters" aria-label="Période des rendez-vous">
        {[
          ['TODAY', 'Aujourd’hui'],
          ['WEEK', 'Cette semaine'],
          ['MONTH', 'Ce mois'],
          ['UPCOMING', 'À venir'],
          ['ALL', 'Historique complet'],
        ].map(([period, label]) => <button
          key={period}
          type="button"
          className={`btn ${appointmentPeriod === period ? '' : 'sec'}`}
          aria-pressed={appointmentPeriod === period}
          onClick={() => { setAppointmentPeriod(period); setDateFrom(''); setDateTo('') }}
        >{label}</button>)}
        <button
          type="button"
          className="btn sec"
          onClick={() => {
            setPmeFilter('')
            setCommuneFilter('')
            setDateFrom('')
            setDateTo('')
            setInspectorFilter('')
            setAppointmentPeriod('ALL')
            setActiveStatus('TOUS')
          }}
        >Effacer les filtres</button>
      </div>
      <div className="inspection-view-switch" aria-label="Affichage des rendez-vous">
        <button type="button" className={planningView === 'LISTE' ? 'is-active' : ''} aria-pressed={planningView === 'LISTE'} onClick={() => setPlanningView('LISTE')}>Liste</button>
        <button type="button" className={planningView === 'CALENDRIER' ? 'is-active' : ''} aria-pressed={planningView === 'CALENDRIER'} onClick={() => setPlanningView('CALENDRIER')}>Calendrier</button>
      </div>
    </>
    {(canSchedule && plannerOpen || canUpdate && form.id || canEditAssignedAppointments && form.id) && <form className="admin-editor inspection-editor" onSubmit={submit}>
      <h3>{form.id ? 'Modifier le rendez-vous' : 'Nouvelle inspection planifiée'}</h3>
      {formError && <p className="notice" role="alert">{formError}</p>}
      <div className="grid">
        <div className="inspection-pme-picker">
          <label htmlFor="inspection-pme-search">Rechercher une PME à inspecter</label>
          <input
            id="inspection-pme-search"
            type="search"
            value={pmeSelectionSearch}
            disabled={Boolean(form.id)}
            onChange={event => setPmeSelectionSearch(event.target.value)}
            placeholder="Nom, référence, commune…"
          />
          <label htmlFor="inspection-pme-select">PME à inspecter</label>
          <select id="inspection-pme-select" value={form.pmeId} disabled={Boolean(form.id)} onChange={event => setForm(current => ({ ...current, pmeId: event.target.value }))} required>
            <option value="">Sélectionner une PME ({visibleSchedulablePmes.length})</option>
            {pmeSelectionOptions.map(pme => {
              const reference = dossierReferences[String(pme.id)] || pme.authorizationReference || pme.numAut || `PME-${pme.id}`
              const location = [pme.communes, pme.adresse].filter(Boolean).join(' · ')
              return <option key={pme.id} value={pme.id}>
                {[pme.nom, reference, location].filter(Boolean).join(' · ')}
              </option>
            })}
          </select>
        </div>
        <div><label>Date et heure</label><input type="datetime-local" value={form.scheduledAt} onChange={event => setForm(current => ({ ...current, scheduledAt: event.target.value }))} required /></div>
        <div><label>Lieu de l’inspection</label><input value={form.location} onChange={event => setForm(current => ({ ...current, location: event.target.value }))} required /></div>
        {canManageAssignedAppointments && !canAssignInspectionAppointments
          ? <div><label>Inspecteur désigné</label><p>{currentUserName || 'Compte inspecteur connecté'}</p></div>
          : <div><label>Inspecteur affecté</label><select value={form.inspectorId || ''} onChange={event => {
            const inspector = assignableAgents.find(agent => agent.user_id === event.target.value)
            setForm(current => ({ ...current, inspectorId: event.target.value, inspectorName: getInspectionAgentName(inspector) || current.inspectorName }))
          }} required>
            <option value="">Sélectionner un inspecteur</option>
            {assignableAgents.map(agent => <option key={agent.user_id} value={agent.user_id}>
              {getInspectionAgentName(agent)}
            </option>)}
          </select></div>}
        <div className="full"><label>Observations ou instructions</label><textarea rows="3" value={form.instructions} onChange={event => setForm(current => ({ ...current, instructions: event.target.value }))} /></div>
        {form.id && canEditAssignedAppointments && <div className="full"><label>Motif de la modification *</label><textarea rows="2" value={form.modificationReason} onChange={event => setForm(current => ({ ...current, modificationReason: event.target.value }))} required /></div>}
      </div>
      <div className="row">
        {form.id && <button className="btn sec" type="button" onClick={() => setForm(emptyForm())}>Annuler la modification</button>}
        <button className="btn" disabled={busy || (!form.id && !canSchedule) || (form.id && !canUpdate && !canEditAssignedAppointments) || (form.id && canEditAssignedAppointments && !form.modificationReason.trim())}>{busy ? 'Enregistrement…' : form.id ? 'Enregistrer la modification' : 'Planifier l’inspection'}</button>
      </div>
    </form>}
    <div className="inspection-status-tabs" role="tablist" aria-label="Catégories d’inspection">
      {categories.map(category => <button
        key={category.status}
        type="button"
        role="tab"
        aria-selected={activeStatus === category.status}
        className={activeStatus === category.status ? 'is-active' : ''}
        onClick={() => setActiveStatus(category.status)}
      >{category.label}<span>{category.status === 'TOUS' ? filteredAppointments.length : filteredAppointments.filter(item => item.status === category.status).length}</span></button>)}
    </div>
    {planningView === 'CALENDRIER' && <section className="inspection-calendar" aria-label="Calendrier des rendez-vous">
      <header>
        <button className="btn sec" type="button" aria-label="Période précédente" onClick={() => moveCalendar(-1)}>‹</button>
        <h3>{calendarLabel}</h3>
        <button className="btn sec" type="button" aria-label="Période suivante" onClick={() => moveCalendar(1)}>›</button>
      </header>
      <div className="inspection-calendar-scales" role="group" aria-label="Échelle du calendrier">
        {[['JOUR', 'Jour'], ['SEMAINE', 'Semaine'], ['MOIS', 'Mois']].map(([scale, label]) => <button key={scale} className={`btn ${calendarScale === scale ? '' : 'sec'}`} type="button" aria-pressed={calendarScale === scale} onClick={() => setCalendarScale(scale)}>{label}</button>)}
      </div>
      <div className={`inspection-calendar-grid${calendarScale === 'JOUR' ? ' is-day' : ''}`}>
        {calendarScale !== 'JOUR' && ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map(day => <strong className="inspection-calendar-weekday" key={day}>{day}</strong>)}
        {calendarDays.map(day => {
          const dateKey = localDateKey(day)
          const dayAppointments = visibleAppointments.filter(appointment => localDateKey(appointment.scheduledAt) === dateKey)
          return <div key={dateKey} className={`inspection-calendar-day${calendarScale === 'MOIS' && day.getMonth() !== calendarMonth.getMonth() ? ' is-outside-month' : ''}`}>
            <span>{calendarScale === 'JOUR' ? day.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : day.getDate()}</span>
            {dayAppointments.map(appointment => (
              <button
                key={appointment.id}
                type="button"
                className={`inspection-calendar-event tag ${statusClass[appointment.status] || 'gris'}`}
                onClick={() => {
                  setActiveStatus(appointment.status)
                  setSelectedAppointmentId(appointment.id)
                  setPlanningView('LISTE')
                }}
                title={`${pmeNames.get(String(appointment.pmeId)) || `PME n° ${appointment.pmeId}`} · ${INSPECTION_APPOINTMENT_LABELS[appointment.status] || appointment.status} · ${appointment.inspectorName || 'Inspecteur non renseigné'}`}
              >{new Date(appointment.scheduledAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} · {pmeNames.get(String(appointment.pmeId)) || `PME ${appointment.pmeId}`} · {INSPECTION_APPOINTMENT_LABELS[appointment.status] || appointment.status}</button>
            ))}
          </div>
        })}
      </div>
    </section>}
    {planningView === 'LISTE' && <section className="inspection-all-appointments">
      <header className="inspection-list-heading">
        <div><h3>Tous mes rendez-vous d’inspection</h3>
          <p>{visibleAppointments.length.toLocaleString('fr-FR')} rendez-vous affiché{visibleAppointments.length > 1 ? 's' : ''} sur {filteredAppointments.length.toLocaleString('fr-FR')} correspondance{filteredAppointments.length > 1 ? 's' : ''}.</p>
        </div>
      </header>
      {visibleAppointments.length ? <div className="inspection-card-list">
      {orderedAppointments.map(appointment => {
        const pme = pmeById.get(String(appointment.pmeId))
        const report = reportByAppointment.get(String(appointment.id))
        const latestReportForPme = latestCompletedReportByPme.get(String(appointment.pmeId))
        const resultLabels = { CONFORME: 'Conforme', CONFORME_AVEC_OBSERVATIONS: 'Conforme avec observations', NON_CONFORME: 'Non conforme', REINSPECTION_REQUISE: 'Inspection à reprogrammer' }
        return <article
          className={`inspection-card${String(selectedAppointmentId) === String(appointment.id) ? ' is-selected' : ''}`}
          id={`inspection-appointment-${appointment.id}`}
          key={appointment.id}
        >
          <div className="inspection-card-heading">
            <div><span className="inspection-eyebrow">PME n° {pme?.numero || appointment.pmeId}</span>
              <h3>{pme?.nom || `PME n° ${appointment.pmeId}`}</h3>
              <span className={`inspection-timeframe-label${localDateKey(appointment.scheduledAt) >= todayKey ? ' is-upcoming' : ' is-history'}`}>
                {localDateKey(appointment.scheduledAt) >= todayKey ? 'Rendez-vous à venir' : 'Historique'}
              </span>
              {canManageAssignedAppointments && <span className={`inspection-owner-label${String(appointment.inspectorId) === String(currentUserId) ? ' is-mine' : ''}`}>
                {String(appointment.inspectorId) === String(currentUserId) ? 'Ma planification' : 'Autre inspecteur'}
              </span>}
            </div>
            <Tag s={{ label: INSPECTION_APPOINTMENT_LABELS[appointment.status] || appointment.status, cls: statusClass[appointment.status] || 'gris' }} />
          </div>
          <dl className="inspection-details">
            <div><dt>Référence du dossier</dt><dd>{dossierReferences[String(appointment.pmeId)] || pme?.authorizationReference || pme?.numAut || `PME-${appointment.pmeId}`}</dd></div>
            <div><dt>Adresse du site</dt><dd>{appointment.location || pme?.adresse || 'Non renseignée'}</dd></div>
            <div><dt>Commune</dt><dd>{pme?.communes || 'Non renseignée'}</dd></div>
            <div><dt>Date prévue</dt><dd>{new Date(appointment.scheduledAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</dd></div>
            <div><dt>Inspecteur affecté</dt><dd>{appointment.inspectorName || 'Non renseigné'}</dd></div>
            {appointment.instructions && <div className="inspection-detail-wide"><dt>Instructions</dt><dd>{appointment.instructions}</dd></div>}
            {appointment.statusReason && <div className="inspection-detail-wide"><dt>{appointment.status === 'ANNULEE' ? 'Motif d’annulation' : appointment.status === 'REJETEE' ? 'Motif du rejet' : 'Motif du report'}</dt><dd>{appointment.statusReason}</dd></div>}
            {appointment.statusObservations && <div className="inspection-detail-wide"><dt>Observations complémentaires</dt><dd>{appointment.statusObservations}</dd></div>}
          </dl>
          {report && <section className="inspection-report-summary">
            <div><strong>Résultat</strong><span>{resultLabels[report.result] || report.result}</span></div>
            <div><strong>Date effective</strong><span>{fmt(report.date)} · {report.inspectorName}</span></div>
            <p>{report.observations}</p>
            <InspectionAttachmentManager
              pmeId={appointment.pmeId}
              reportId={report.id}
              attachments={attachments.filter(file => file.reportId === report.id && file.isActive)}
              history={attachmentHistory.filter(event => event.attachment_id && attachments.some(file => file.id === event.attachment_id && file.reportId === report.id))}
              canManage={canManageAttachments && (!canManageAssignedAppointments || report.inspectorId === currentUserId)}
              canRemove={canRemoveAttachments && (!canManageAssignedAppointments || report.inspectorId === currentUserId)}
              onUpload={onUpload}
              onOpen={onOpen}
              onDownload={onDownload}
              onPreview={onPreview}
              onRemove={onRemove}
            />
            <InspectionPromotionAction
              pme={pme}
              appointment={appointment}
              report={report}
              canTransition={canCreateInspection
                && (canManageAssignedAppointments || canUpdate)
                && latestReportForPme?.id === report.id}
              onTransition={onTransitionAuthorization}
            />
          </section>}
          {appointment.status === 'VALIDEE' && <>
            <div className="inspection-detail-wide"><dt>Motif de validation</dt><dd>{appointment.validationReason || appointment.statusReason || '—'}</dd></div>
            <div className="inspection-detail-wide"><dt>Validation enregistrée</dt><dd>{appointment.validatedAt ? new Date(appointment.validatedAt).toLocaleString('fr-FR') : '—'} · par {appointment.validatedBy || '—'}</dd></div>
          </>}
          {canManageAssignedAppointments && <section className="inspection-payment-note">
            <strong>Informations de paiement</strong>
            <p>Aucun paiement n’est relié à ce rendez-vous dans le schéma actuel. Les données de commandes et paiements restent protégées par les permissions financières.</p>
          </section>}
          {onOpenPme && <button className="btn sec" type="button" onClick={() => void onOpenPme(appointment.pmeId)}>Consulter le dossier PME</button>}
          {!report && canCreateInspection && (!canManageAssignedAppointments || appointment.inspectorId === currentUserId) && ['PLANIFIEE', 'VALIDEE', 'REPORTEE'].includes(appointment.status) && (
            pme?.authorizationStatus !== 'EN_ATTENTE_INSPECTION'
              ? <p className="inspection-inline-note">Le statut administratif actuel ne permet pas encore d’enregistrer un rapport.</p>
              : <button className="btn" type="button" onClick={() => setReportTarget(appointment)}>Effectuer</button>
          )}
          {!report && ['PLANIFIEE', 'VALIDEE', 'REPORTEE'].includes(appointment.status)
            && (!canManageAssignedAppointments || String(appointment.inspectorId) === String(currentUserId))
            && (canUpdate || canValidateInspectionSchedules || canRejectInspectionSchedules || canRescheduleInspectionSchedules || canCancelInspectionSchedules)
            && <div className="inspection-manager-actions">
            {(canUpdate || canValidateInspectionSchedules) && appointment.status !== 'VALIDEE' && <button className="btn" type="button" onClick={() => setTransitionTarget({ appointment, status: 'VALIDEE' })}>Confirmer le rendez-vous</button>}
            {canRejectInspectionSchedules && !canUpdate && <button className="btn red" type="button" onClick={() => setTransitionTarget({ appointment, status: 'REJETEE' })}>Rejeter</button>}
            {(canUpdate || canCancelInspectionSchedules) && <button className="btn red" type="button" onClick={() => setTransitionTarget({ appointment, status: 'ANNULEE' })}>Annuler le rendez-vous</button>}
            {(canUpdate || canRescheduleInspectionSchedules) && <button className="btn sec" type="button" onClick={() => setTransitionTarget({ appointment, status: 'REPORTEE' })}>Reporter</button>}
          </div>}
          {(canUpdate || canEditAssignedAppointments && String(appointment.inspectorId) === String(currentUserId))
            && ['PLANIFIEE', 'VALIDEE', 'REPORTEE'].includes(appointment.status) && <div className="inspection-manager-actions">
            <button className="btn sec" type="button" onClick={() => startEdit(appointment)}>Modifier le rendez-vous</button>
          </div>}
          <InspectionAttachmentManager
            pmeId={appointment.pmeId}
            appointmentId={appointment.id}
            attachments={attachments.filter(file => file.appointmentId === appointment.id && file.isActive)}
            history={attachmentHistory.filter(event => event.attachment_id && attachments.some(file => file.id === event.attachment_id && file.appointmentId === appointment.id))}
            canManage={canManageAttachments && (!canManageAssignedAppointments || appointment.inspectorId === currentUserId)}
            canRemove={canRemoveAttachments && (!canManageAssignedAppointments || appointment.inspectorId === currentUserId)}
            onUpload={onUpload}
            onOpen={onOpen}
            onDownload={onDownload}
            onPreview={onPreview}
            onRemove={onRemove}
          />
        </article>
      })}
    </div> : <p className="inspection-empty">Aucun rendez-vous ne correspond à ces filtres. Choisis « Historique complet » pour retrouver les rendez-vous passés.</p>}
    </section>}
    <h3 className="inspection-history-heading">Historique des opérations</h3>
    {history.length ? <ul className="history-list">{history.map(event => <li key={event.id}>
      <strong>{{ PLANIFICATION: 'Inspection planifiée', MODIFICATION: 'Inspection modifiée', VALIDATION: 'Inspection validée', REALISATION: 'Inspection effectuée', REPORT: 'Inspection reportée', ANNULATION: 'Inspection annulée', REJET: 'Inspection rejetée' }[event.action] || 'Inspection mise à jour'}</strong>
      {' · '}{pmeNames.get(String(event.pme_id)) || `PME n° ${event.pme_id}`}
      {' · '}{new Date(event.created_at).toLocaleString('fr-FR')}
      {' · utilisateur '}{event.actor_id || '—'}
      {event.after_data?.status && ` · ${event.before_data?.status ? `${INSPECTION_APPOINTMENT_LABELS[event.before_data.status] || event.before_data.status} → ` : ''}${INSPECTION_APPOINTMENT_LABELS[event.after_data.status] || event.after_data.status}`}
      {(event.after_data?.validation_reason || event.after_data?.status_reason) && ` · Motif : ${event.after_data.validation_reason || event.after_data.status_reason}`}
      {event.after_data?.status_observations && ` · Observations : ${event.after_data.status_observations}`}
      {event.before_data?.scheduled_at && event.after_data?.scheduled_at && event.before_data.scheduled_at !== event.after_data.scheduled_at
        ? ` · Ancienne date : ${new Date(event.before_data.scheduled_at).toLocaleString('fr-FR')} · Nouvelle date : ${new Date(event.after_data.scheduled_at).toLocaleString('fr-FR')}` : ''}
    </li>)}</ul> : <p>Aucune modification enregistrée.</p>}
    {transitionTarget && <InspectionTransitionDialog
      appointment={transitionTarget.appointment}
      status={transitionTarget.status}
      onClose={() => setTransitionTarget(null)}
      onSubmit={async (...args) => {
        const saved = await onTransitionAppointment(...args)
        if (saved) setActiveStatus(args[1])
        return saved
      }}
    />}
    {reportTarget && <div className="inspection-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !reportBusy) setReportTarget(null) }}>
      <section className="inspection-dialog inspection-report-dialog" role="dialog" aria-modal="true" aria-labelledby="inspection-report-dialog-title">
        <header className="inspection-dialog-heading">
          <div><h3 id="inspection-report-dialog-title">Effectuer l’inspection</h3><p>{pmeNames.get(String(reportTarget.pmeId)) || `PME n° ${reportTarget.pmeId}`} · {new Date(reportTarget.scheduledAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</p></div>
          <button className="btn sec" type="button" disabled={reportBusy} onClick={() => setReportTarget(null)}>Fermer</button>
        </header>
        <p>Le rendez-vous ne sera marqué « Effectuée » qu’après l’enregistrement du compte rendu.</p>
        <InspectionForm
          appointmentId={reportTarget.id}
          initialInspectorName={getInspectionAgentName({ display_name: reportTarget.inspectorName })}
          onBusyChange={setReportBusy}
          onSave={async reportData => {
            const saved = await onSaveReport(reportTarget.pmeId, reportData)
            if (saved) {
              setReportTarget(null)
              setActiveStatus(saved.appointmentStatus || 'TOUS')
            }
            return saved
          }}
        />
      </section>
    </div>}
  </section>
}

function InspectionTransitionDialog({ appointment, status, onClose, onSubmit }) {
  const [scheduledAt, setScheduledAt] = useState('')
  const [reason, setReason] = useState('')
  const [observations, setObservations] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submitLock = useRef(false)
  const actionLabels = { VALIDEE: 'Valider ce rendez-vous', REJETEE: 'Rejeter ce rendez-vous', REPORTEE: 'Reporter ce rendez-vous', ANNULEE: 'Annuler ce rendez-vous' }
  const reasonLabels = { VALIDEE: 'Motif de validation', REJETEE: 'Motif du rejet', REPORTEE: 'Motif du report', ANNULEE: 'Motif d’annulation' }
  const examples = {
    VALIDEE: 'Documents vérifiés, inspection confirmée, conditions réunies…',
    REJETEE: 'Informations incorrectes, entreprise indisponible, erreur de programmation…',
    REPORTEE: 'Responsable indisponible, documents attendus, agents indisponibles…',
    ANNULEE: 'Entreprise fermée, accès impossible, erreur de programmation…',
  }
  const submit = async event => {
    event.preventDefault()
    if (submitLock.current) return
    if (!reason.trim()) {
      setError('Le motif est obligatoire.')
      return
    }
    submitLock.current = true
    setBusy(true)
    setError('')
    try {
      const saved = await onSubmit(appointment.id, status, scheduledAt, reason, observations)
      if (saved) onClose()
    } catch (reasonError) {
      setError(reasonError instanceof Error ? reasonError.message : 'La transition a échoué. Réessaie.')
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }
  return <div className="inspection-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section className="inspection-dialog" role="dialog" aria-modal="true" aria-labelledby="inspection-dialog-title">
      <header className="inspection-dialog-heading">
        <h3 id="inspection-dialog-title">{actionLabels[status]}</h3>
        <button className="btn sec" type="button" disabled={busy} onClick={onClose}>Fermer</button>
      </header>
      <p>PME n° {appointment.pmeId} · {new Date(appointment.scheduledAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</p>
      <form className="inspection-status-form" onSubmit={submit}>
        {status === 'REPORTEE' && <label>Nouvelle date et heure *
          <input type="datetime-local" value={scheduledAt} onChange={event => setScheduledAt(event.target.value)} required />
        </label>}
        <label>{reasonLabels[status]} *
          <textarea value={reason} onChange={event => setReason(event.target.value)} rows="3" required placeholder={examples[status]} />
        </label>
        <label>Observations complémentaires
          <textarea value={observations} onChange={event => setObservations(event.target.value)} rows="3" />
        </label>
        {error && <p className="notice" role="alert">{error}</p>}
        <div className="row">
          <button className="btn sec" type="button" disabled={busy} onClick={onClose}>Retour</button>
          <button className={status === 'ANNULEE' ? 'btn red' : 'btn'} disabled={busy || !reason.trim()}>
            {busy ? 'Enregistrement…' : status === 'VALIDEE' ? 'Confirmer la validation' : status === 'REJETEE' ? 'Confirmer le rejet' : status === 'REPORTEE' ? 'Confirmer le report' : 'Confirmer l’annulation'}
          </button>
        </div>
      </form>
    </section>
  </div>
}

function InspectionAttachmentManager({ pmeId, appointmentId = null, reportId = null, attachments, history, canManage, canRemove = canManage, onUpload, onOpen, onDownload, onPreview, onRemove }) {
  const [busy, setBusy] = useState(false)
  const [previewUrl, setPreviewUrl] = useState('')
  const [message, setMessage] = useState('')
  const uploadSelectedFiles = async (event, captureSource) => {
    const input = event.currentTarget
    const selected = Array.from(input.files || [])
    input.value = ''
    if (!selected.length) return
    if (selected.length > 8) { setMessage('Huit fichiers au maximum peuvent être joints à un rapport.'); return }
    setBusy(true)
    setMessage('')
    try {
      let position = null
      let locationStatus = 'unavailable'
      if (captureSource === 'camera') {
        if (navigator.geolocation) {
          try {
            position = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }))
            locationStatus = 'captured'
          } catch (error) {
            locationStatus = error?.code === 1 ? 'denied' : 'unavailable'
          }
        }
      }
      const capturedAt = captureSource === 'camera' ? new Date().toISOString() : null
      const files = selected.map(file => Object.assign(file, {
        captureSource,
        capturedAt,
        latitude: position?.coords?.latitude ?? null,
        longitude: position?.coords?.longitude ?? null,
        locationStatus: captureSource === 'camera' ? locationStatus : 'unavailable',
      }))
      const saved = await onUpload({ pmeId, appointmentId, reportId, files })
      if (!saved) setMessage('Certains fichiers n’ont pas pu être ajoutés. Consulte le message d’erreur.')
      else if (captureSource === 'camera' && locationStatus !== 'captured') setMessage(locationStatus === 'denied' ? 'Photo prise en direct; accès GPS refusé.' : 'Photo prise en direct; GPS indisponible.')
      else setMessage(captureSource === 'camera' ? 'Photo prise en direct et jointe au rapport.' : 'Photos importées depuis la galerie et jointes au rapport.')
    } finally {
      setBusy(false)
    }
  }
  const upload = async event => {
    event.preventDefault()
    const form = event.currentTarget
    const files = Array.from(form.elements.namedItem('inspection-attachments').files || [])
    if (!files.length) return
    setBusy(true)
    setMessage('')
    try {
      const saved = await onUpload({ pmeId, appointmentId, reportId, files })
      if (!saved) setMessage('Certains fichiers n’ont pas pu être ajoutés. Consulte le message d’erreur.')
      form.reset()
    } finally {
      setBusy(false)
    }
  }
  const showPreview = async attachment => {
    if (previewUrl) {
      setPreviewUrl('')
      return
    }
    const url = await onPreview(attachment)
    if (url) setPreviewUrl(url)
  }
  const replace = async (event, attachment) => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!files.length) return
    setBusy(true)
    try {
      if (await onUpload({ pmeId, appointmentId, reportId, files })) await onRemove(attachment)
    } finally {
      setBusy(false)
    }
  }
  return <div className="inspection-attachments">
    {canManage && <form className="row" onSubmit={upload}>
      <label className="upload-small">Ouvrir l’appareil photo
        <input type="file" accept="image/*" capture="environment" disabled={busy} onChange={event => void uploadSelectedFiles(event, 'camera')} />
      </label>
      <label className="upload-small">Importer depuis la galerie
        <input type="file" multiple accept="image/jpeg,image/png" disabled={busy} onChange={event => void uploadSelectedFiles(event, 'gallery')} />
      </label>
      <label className="upload-small">Ajouter un document
        <input name="inspection-attachments" type="file" multiple accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" disabled={busy} />
      </label>
      <button className="btn sec" disabled={busy}>{busy ? 'Envoi…' : 'Joindre le document'}</button>
    </form>}
    {message && <small role="status">{message}</small>}
    {attachments.length ? <ul className="inspection-attachment-list">{attachments.map(attachment => <li key={attachment.id}>
      <span>{attachment.fileName} · {(attachment.fileSize / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} Ko · ajouté le {new Date(attachment.uploadedAt).toLocaleString('fr-FR')} par {attachment.uploadedBy}{attachment.mimeType.startsWith('image/') ? ` · ${attachment.captureSource === 'camera' ? 'photo prise en direct' : 'photo importée depuis la galerie'}` : ''}{attachment.capturedAt ? ` · capture ${new Date(attachment.capturedAt).toLocaleString('fr-FR')}` : ''}{attachment.captureSource === 'camera' ? ` · GPS ${attachment.latitude != null && attachment.longitude != null ? `${attachment.latitude.toFixed(6)}, ${attachment.longitude.toFixed(6)}` : attachment.locationStatus === 'denied' ? 'refusé' : 'indisponible'}` : ''}</span>
      <div className="row">
        {attachment.mimeType.startsWith('image/') && <button className="btn sec" type="button" onClick={() => showPreview(attachment)}>{previewUrl ? 'Masquer l’aperçu' : 'Aperçu'}</button>}
        <button className="btn sec" type="button" onClick={() => onOpen(attachment)}>Consulter</button>
        <button className="btn sec" type="button" onClick={() => onDownload(attachment)}>Télécharger</button>
        {canRemove && <label className="upload-small">Remplacer
          <input type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" disabled={busy} onChange={event => replace(event, attachment)} />
        </label>}
        {canRemove && <button className="btn red" type="button" onClick={() => confirm(`Retirer « ${attachment.fileName} » de l’inspection ? L’historique sera conservé.`) && onRemove(attachment)}>Retirer</button>}
      </div>
      {previewUrl && attachment.mimeType.startsWith('image/') && <img className="document-preview" src={previewUrl} alt={`Aperçu de ${attachment.fileName}`} />}
    </li>)}</ul> : <small>Aucune pièce jointe active.</small>}
    {history.length > 0 && <details>
      <summary>Historique des pièces jointes ({history.length})</summary>
      <ul className="history-list">{history.map(event => <li key={event.id}>
        {event.action === 'AJOUT' ? 'Ajout' : 'Retrait'} · {event.file_name}
        {' · '}{new Date(event.created_at).toLocaleString('fr-FR')}
        {' · utilisateur '}{event.actor_id || '—'}
      </li>)}</ul>
    </details>}
  </div>
}

function PhysicalInspectionDocumentManager({ pmeId, appointments, documents, history, canManage, requireAppointment, onSave }) {
  const newForm = () => ({ name: '', appointmentId: '', expected: true, status: 'ATTENDU', observations: '', checkedAt: todayKinshasa() })
  const [form, setForm] = useState(newForm)
  const [busy, setBusy] = useState(false)
  const startEdit = document => setForm({
    id: document.id,
    name: document.name,
    appointmentId: document.appointmentId || '',
    expected: document.expected,
    status: document.status,
    observations: document.observations,
    checkedAt: document.checkedAt ? document.checkedAt.slice(0, 10) : todayKinshasa(),
  })
  const submit = async event => {
    event.preventDefault()
    setBusy(true)
    try {
      if (await onSave({ ...form, pmeId })) setForm(newForm())
    } finally {
      setBusy(false)
    }
  }
  const pmeHistory = history.filter(event => String(event.pme_id) === String(pmeId))
  const statusClass = { ATTENDU: 'bleu', PRESENTE: 'vert', MANQUANT: 'rouge', NON_CONFORME: 'orange' }
  return <section className="documents-section physical-inspection-documents">
    <h2 className="subhead">Documents physiques présentés pour inspection</h2>
    <p>Enregistre les pièces attendues et leur vérification pendant la visite. Toute modification est historisée avec l’utilisateur connecté.</p>
    {canManage && <form className="document-upload" onSubmit={submit}>
      <label>Document physique<input list={`physical-document-suggestions-${pmeId}`} value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} required />
        <datalist id={`physical-document-suggestions-${pmeId}`}>{PHYSICAL_DOCUMENT_SUGGESTIONS.map(name => <option key={name} value={name} />)}</datalist>
      </label>
      <label>Rendez-vous lié{requireAppointment && ' *'}<select value={form.appointmentId} required={requireAppointment} disabled={Boolean(form.id)} onChange={event => setForm(current => ({ ...current, appointmentId: event.target.value }))}>
        <option value="">Aucun lien</option>
        {appointments.map(appointment => <option key={appointment.id} value={appointment.id}>
          {new Date(appointment.scheduledAt).toLocaleString('fr-FR')} · {appointment.inspectorName}
        </option>)}
      </select></label>
      <label className="check"><input type="checkbox" checked={form.expected} onChange={event => setForm(current => ({ ...current, expected: event.target.checked }))} /> Document attendu</label>
      <label>État du document<select value={form.status} onChange={event => setForm(current => ({ ...current, status: event.target.value }))}>{PHYSICAL_DOCUMENT_STATUSES.map(status => <option key={status} value={status}>{PHYSICAL_DOCUMENT_LABELS[status]}</option>)}</select></label>
      <label>Date de vérification<input type="date" value={form.checkedAt} disabled={form.status === 'ATTENDU'} onChange={event => setForm(current => ({ ...current, checkedAt: event.target.value }))} /></label>
      <label>Observations de l’agent inspecteur<input value={form.observations} onChange={event => setForm(current => ({ ...current, observations: event.target.value }))} /></label>
      <div className="row">
        {form.id && <button className="btn sec" type="button" onClick={() => setForm(newForm())}>Annuler</button>}
        <button className="btn" disabled={busy}>{busy ? 'Enregistrement…' : form.id ? 'Mettre à jour le document' : 'Ajouter le document physique'}</button>
      </div>
    </form>}
    {documents.length ? <div className="document-list">{documents.map(document => <article className="document-item" key={document.id}>
      <div><strong>{document.name}</strong><span>{document.expected ? 'Attendu' : 'Non requis'} · <Tag s={{ label: PHYSICAL_DOCUMENT_LABELS[document.status] || document.status, cls: statusClass[document.status] || 'gris' }} /></span>
        {document.checkedAt && <small>Vérifié le {fmt(document.checkedAt)} · utilisateur {document.checkedBy || '—'}</small>}
        {document.observations && <small>Observation : {document.observations}</small>}
      </div>
      {canManage && <button className="btn sec" onClick={() => startEdit(document)}>Modifier</button>}
    </article>)}</div> : <p>Aucun document physique n’a été enregistré pour cette PME.</p>}
    <h3>Historique des vérifications</h3>
    {pmeHistory.length ? <ul className="history-list">{pmeHistory.map(event => <li key={event.id}>
      <strong>{event.action === 'AJOUT' ? 'Document ajouté' : 'Document mis à jour'}</strong>
      {' · '}{event.after_data?.document_name || 'Document physique'}
      {event.after_data?.status && ` · ${PHYSICAL_DOCUMENT_LABELS[event.after_data.status] || event.after_data.status}`}
      {' · '}{new Date(event.created_at).toLocaleString('fr-FR')}
      {' · utilisateur '}{event.actor_id || '—'}
    </li>)}</ul> : <p>Aucune vérification enregistrée.</p>}
  </section>
}

function DocumentManager({ documents, canManage, canUpload, canReview, canDelete, onSave, onReview, onOpen, onPreview, onDelete, onUpdate }) {
  const [name, setName] = useState('')
  const [required, setRequired] = useState(true)
  const [files, setFiles] = useState([])
  const [previewUrls, setPreviewUrls] = useState({})
  const [uploadMessage, setUploadMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async e => {
    e.preventDefault()
    const form = e.currentTarget
    const selectedFiles = files
    setBusy(true)
    setUploadMessage('')
    setFiles([])
    form.reset()
    let savedCount = 0
    try {
      if (!selectedFiles.length) {
        const saved = await onSave({ name, required }, null)
        if (saved) setName('')
        return
      }
      for (const file of selectedFiles) {
        const saved = await onSave({ name, required }, file)
        if (!saved) {
          setUploadMessage(savedCount
            ? `${savedCount} fichier(s) ont été enregistrés avant l’erreur. Le fichier en échec et les suivants restent à transmettre.`
            : 'Aucun fichier n’a été enregistré. Corrige l’erreur affichée puis réessaie.')
          return
        }
        savedCount += 1
      }
      setName('')
      setUploadMessage(`${savedCount} fichier(s) enregistré(s).`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setUploadMessage(savedCount
        ? `${savedCount} fichier(s) enregistrés avant l’erreur : ${message}. Les fichiers restants n’ont pas été traités.`
        : `Échec de l’enregistrement : ${message}.`)
    } finally {
      setBusy(false)
    }
  }
  const preview = async doc => {
    if (previewUrls[doc.id]) {
      setPreviewUrls(current => ({ ...current, [doc.id]: '' }))
      return
    }
    const url = await onPreview(doc)
    if (url) setPreviewUrls(current => ({ ...current, [doc.id]: url }))
  }
  const review = async (doc, status) => {
    const reason = status === 'REJETE' ? prompt('Motif obligatoire du rejet :') : ''
    if (status === 'REJETE' && !reason?.trim()) return
    await onReview(doc, status, reason?.trim() || '')
  }
  return <section className="documents-section">
    <h2 className="subhead">Documents demandés et transmis ({documents.length})</h2>
    {canUpload && <form className="document-upload" onSubmit={add}>
      <label>Nom du document demandé<input value={name} onChange={e => setName(e.target.value)} required /></label>
      <label className="check"><input type="checkbox" checked={required} onChange={e => setRequired(e.target.checked)} /> Document obligatoire</label>
      <label>Fichiers transmis (facultatif · PDF, Word ou image · 10 Mo maximum par fichier)<input type="file" multiple accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp" onChange={e => setFiles(Array.from(e.target.files || []))} /></label>
      <button className="btn" disabled={busy || !name.trim()}>{busy ? 'Enregistrement…' : files.length ? `Ajouter ${files.length} fichier(s)` : 'Ajouter le document demandé'}</button>
      {uploadMessage && <p role="status">{uploadMessage}</p>}
    </form>}
    {documents.length ? <div className="document-list">{documents.map(doc => <article className="document-item" key={doc.id}>
      <div><strong>{doc.name}</strong><span>{doc.required ? 'Obligatoire' : 'Facultatif'} · {doc.filename || 'Fichier non reçu'} · <Tag s={{ label: ({ MANQUANT: 'Manquant', EN_ATTENTE_DE_VERIFICATION: 'À vérifier', VALIDE: 'Validé', REJETE: 'Rejeté' })[doc.status] || doc.status, cls: ({ MANQUANT: 'rouge', EN_ATTENTE_DE_VERIFICATION: 'À vérifier', VALIDE: 'vert', REJETE: 'rouge' })[doc.status] || 'gris' }} /></span>
        {doc.observations && <small>Observation : {doc.observations}</small>}{doc.rejectionReason && <small>Motif du rejet : {doc.rejectionReason}</small>}
        {doc.status === 'VALIDE' && !doc.reviewedBy && <small>La trace de validation doit être confirmée par un agent habilité.</small>}
        {previewUrls[doc.id] && <img className="document-preview" src={previewUrls[doc.id]} alt={`Aperçu de ${doc.filename || doc.name}`} />}
      </div>
      <div className="document-actions">
        {canUpload && (!doc.path || canDelete) && <label className="upload-small">{doc.path ? 'Remplacer la pièce' : 'Transmettre le document'}<input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp" onChange={async e => {
          const file = e.target.files?.[0]
          if (file && (!doc.path || confirm(`Remplacer le fichier « ${doc.filename} » ?`))) await onSave(doc, file)
          e.target.value = ''
        }} /></label>}
        {doc.path && (doc.mime?.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/i.test(doc.filename || '')) && <button className="btn sec" onClick={() => preview(doc)}>{previewUrls[doc.id] ? 'Masquer l’aperçu' : 'Aperçu image'}</button>}
        {doc.path && <button className="btn sec" onClick={() => onOpen(doc)}>Consulter / télécharger</button>}
        {canReview && doc.path && (doc.status !== 'VALIDE' || !doc.reviewedBy) && <button className="btn" onClick={() => review(doc, 'VALIDE')}>Valider</button>}
        {canReview && doc.path && doc.status !== 'REJETE' && <button className="btn red" onClick={() => review(doc, 'REJETE')}>Rejeter</button>}
        {canManage && <button className="btn sec" onClick={() => { const observations = prompt('Observations du gestionnaire :', doc.observations || ''); if (observations !== null) onUpdate(doc, observations) }}>Observation</button>}
        {canDelete && <button className="btn sec" onClick={() => confirm('Supprimer ce document ?') && onDelete(doc)}>Supprimer</button>}
      </div>
    </article>)}</div> : <p>Aucun document demandé ou transmis.</p>}
  </section>
}

function StaffManager({
  users, readerAssignments, readerAssignmentAudit, pmes, busy, onRoleChange, onPermissionChange,
  onReaderAssignmentChange, onInvite,
}) {
  const [email, setEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('agent')
  const roleLabels = { admin: 'Super Admin', supervisor: 'Superviseur', agent: 'Opérateur', inspecteur: 'Agent inspecteur', reader: 'Lecture seule', custom: 'Personnalisé', disabled: 'Désactivé' }
  const permissionLabels = [
    ['pme.create', 'Créer une PME'], ['pme.update', 'Modifier une PME'],
    ['pme.dossier.manage', 'Gérer le dossier'], ['pme.authorization.manage', 'Gérer autorisations/agréments'],
    ['purchase.create', 'Créer un achat'], ['purchase.update', 'Modifier un achat'], ['purchase.delete', 'Supprimer un achat'],
    ['document.upload', 'Importer des documents'], ['document.update', 'Modifier les documents'],
    ['document.review', 'Valider/rejeter les documents'], ['document.delete', 'Supprimer les documents'],
    ['inspection.create', 'Enregistrer un rapport d’inspection'], ['inspection.schedule', 'Planifier une inspection'],
    ['inspection.update', 'Modifier ou reporter une inspection'], ['inspection.documents.manage', 'Gérer les documents physiques d’inspection'],
    ['settings.update', 'Modifier les paramètres'],
    ['reports.read', 'Télécharger les rapports'], ['activity.read', 'Consulter les activités'],
  ]
  const invite = async event => {
    event.preventDefault()
    await onInvite({ email, role: inviteRole })
    setEmail('')
  }
  return <section className="staff-manager">
    <h2>Gestion des comptes et des rôles</h2>
    <p>Les permissions sont vérifiées par Supabase et par les règles RLS. Le compte principal `gradismith66@gmail.com` ne peut pas être rétrogradé.</p>
    <form className="bar" onSubmit={invite}>
      <input type="email" placeholder="Adresse e-mail à inviter" value={email} onChange={event => setEmail(event.target.value)} required />
      <select value={inviteRole} onChange={event => setInviteRole(event.target.value)}>
        <option value="agent">Opérateur</option>
        <option value="inspecteur">Agent inspecteur</option>
        <option value="custom">Personnalisé (lecture seule par défaut)</option>
        <option value="reader">Lecture seule</option>
      </select>
      <button className="btn" disabled={busy}>{busy ? 'Envoi…' : 'Inviter un utilisateur'}</button>
    </form>
    <div className="tw"><table><thead><tr><th>Compte</th><th>Vérifié</th><th>Rôle</th><th>Permissions personnalisées</th></tr></thead><tbody>
      {users.map(user => <tr key={user.user_id}>
        <td data-label="Compte">{user.email}</td>
        <td data-label="Vérifié">{user.email_confirmed ? 'Oui' : 'En attente'}</td>
        <td data-label="Rôle"><select value={user.role || 'disabled'} disabled={busy || user.email?.toLowerCase() === 'gradismith66@gmail.com'} onChange={event => onRoleChange(user.email, event.target.value)}>
          {Object.entries(roleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></td>
        <td data-label="Permissions personnalisées">
          {user.role === 'reader' ? <ReaderAssignmentEditor
            user={user}
            pmes={pmes}
            assignedIds={readerAssignments.filter(item => item.reader_user_id === user.user_id).map(item => item.pme_id)}
            busy={busy}
            onChange={onReaderAssignmentChange}
          /> : ['custom', 'supervisor'].includes(user.role) ? <>
            {user.role === 'supervisor' && <p>Lecture globale intégrée; les droits d’écriture ne sont accordés que séparément.</p>}
            <div className="permission-list">{permissionLabels.map(([permission, label]) => <label className="check" key={permission}>
              <input type="checkbox" checked={user.permissions?.includes(permission) || false} disabled={busy} onChange={event => onPermissionChange(user.email, permission, event.target.checked)} />
              {label}
            </label>)}</div>
          </> : user.role === 'admin' ? 'Tous les droits' : user.role === 'agent' ? 'Droits opérateur' : user.role === 'inspecteur' ? 'Accès limité aux inspections attribuées' : 'Lecture seule'}
        </td>
      </tr>)}
      {!users.length && <tr><td colSpan="4">{busy ? 'Chargement des comptes…' : 'Aucun utilisateur Auth trouvé.'}</td></tr>}
    </tbody></table></div>
    <details className="reader-assignment-audit">
      <summary>Journal des affectations Lecteur–PME ({readerAssignmentAudit.length})</summary>
      {readerAssignmentAudit.length ? <ul className="history-list">{readerAssignmentAudit.map(event => <li key={event.id}>
        <strong>{event.action === 'ASSIGNED' ? 'PME attribuée' : event.action === 'REVOKED' ? 'Affectation retirée' : 'Affectations purgées au changement de rôle'}</strong>
        {' · Lecteur '}{users.find(user => user.user_id === event.reader_user_id)?.email || event.reader_user_id}
        {' · PME '}{event.pme_id}
        {event.previous_role && ` · rôle précédent : ${event.previous_role}`}
        {event.new_role && ` · nouveau rôle : ${event.new_role}`}
        {' · acteur '}{event.actor_id || 'système'}
        {' · '}{new Date(event.changed_at).toLocaleString('fr-FR')}
      </li>)}</ul> : <p>Aucune attribution ou révocation n’a été journalisée.</p>}
    </details>
  </section>
}

function ReaderAssignmentEditor({ user, pmes, assignedIds, busy, onChange }) {
  const [selectedPmeId, setSelectedPmeId] = useState('')
  const assigned = new Set(assignedIds.map(String))
  const assignablePmes = pmes.filter(pme => !pme.archivedAt && !assigned.has(String(pme.id)))
  const assignedPmes = pmes.filter(pme => assigned.has(String(pme.id)))

  return <details className="reader-assignment-editor">
    <summary>PME attribuées ({assignedIds.length})</summary>
    <div className="bar">
      <select aria-label={`Choisir une PME à attribuer à ${user.email}`} value={selectedPmeId} onChange={event => setSelectedPmeId(event.target.value)}>
        <option value="">Choisir une PME…</option>
        {assignablePmes.map(pme => <option key={pme.id} value={pme.id}>{pme.nom || `PME ${pme.id}`}</option>)}
      </select>
      <button type="button" className="btn" disabled={busy || !selectedPmeId} onClick={() => {
        onChange(user.user_id, selectedPmeId, true)
        setSelectedPmeId('')
      }}>Attribuer</button>
    </div>
    {assignedPmes.length ? <ul>{assignedPmes.map(pme => <li key={pme.id}>
      {pme.nom || `PME ${pme.id}`}
      <button type="button" className="btn sec" disabled={busy} onClick={() => onChange(user.user_id, pme.id, false)}>Retirer</button>
    </li>)}</ul> : <p>Aucune PME attribuée.</p>}
  </details>
}

function ActivityEntries({ rows, pmes, achats }) {
  if (!rows.length) return <p>Aucune activité récente enregistrée.</p>
  return <div className="activity-list">{rows.map(activity => <article className="activity-entry" key={activity.id}>
    <div><strong>{getActivitySummary(activity, pmes, achats)}</strong></div>
    <time dateTime={activity.created_at}>{new Date(activity.created_at).toLocaleString('fr-FR')}</time>
  </article>)}</div>
}

function ActivityLog({ rows, busy, filters, onChange, pmes, achats }) {
  const setFilter = key => event => onChange(current => ({ ...current, [key]: event.target.value }))
  const clearFilters = () => onChange({ actor: '', operation: '', from: '', to: '' })
  return <section className="activity-log">
    <h2>Journal des activités</h2>
    <p>Les opérations sont journalisées par Supabase et ne peuvent pas être modifiées depuis l’application.</p>
    <div className="bar filters">
      <input aria-label="Filtrer par adresse e-mail" placeholder="Utilisateur (adresse e-mail)" value={filters.actor} onChange={setFilter('actor')} />
      <select aria-label="Filtrer par opération" value={filters.operation} onChange={setFilter('operation')}>
        <option value="">Toutes les opérations</option>
        {Object.entries(ACTIVITY_LABELS).map(([operation, label]) => <option key={operation} value={operation}>{label}</option>)}
      </select>
      <label>Du <input type="date" value={filters.from} onChange={setFilter('from')} /></label>
      <label>Au <input type="date" value={filters.to} onChange={setFilter('to')} /></label>
      <button className="btn sec" onClick={clearFilters}>Effacer les filtres</button>
    </div>
    {busy ? <p>Chargement du journal…</p> : rows.length ? <div className="tw activity-table-wrap">
      <table className="activity-table"><thead><tr>
        <th>Administrateur</th><th>Activité réalisée</th><th>PME ou élément concerné</th><th>Date et heure</th>
      </tr></thead><tbody>
        {rows.map(activity => {
          const context = getActivityContext(activity, pmes, achats)
          const changeText = getActivityChanges(activity)
          return <tr key={activity.id}>
            <td>{activity.actor_name || 'Administrateur'}</td>
            <td>{getActivityActionLabel(activity)}{changeText ? <small className="activity-change-label">{changeText}</small> : null}</td>
            <td>{context.subject}</td>
            <td><time dateTime={activity.created_at}>{new Date(activity.created_at).toLocaleString('fr-FR')}</time></td>
          </tr>
        })}
      </tbody></table>
    </div> : <p>Aucune activité ne correspond aux filtres.</p>}
    {!busy && rows.length === 500 && <p className="metric-note">Les 500 opérations les plus récentes correspondant aux filtres sont affichées. Affine la période pour consulter les anciennes entrées.</p>}
  </section>
}

const xmlEscape = value => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[<>&'"]/g, character => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;',
})[character])

const excelColumn = index => {
  let name = ''
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    name = String.fromCharCode(65 + (value - 1) % 26) + name
  }
  return name
}

export const createXlsxBlob = sheets => {
  const encoder = new TextEncoder()
  const crcTable = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    crcTable[index] = value >>> 0
  }
  const crc32 = bytes => {
    let crc = 0xffffffff
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
    return (crc ^ 0xffffffff) >>> 0
  }
  const join = parts => {
    const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
    let offset = 0
    for (const part of parts) { result.set(part, offset); offset += part.length }
    return result
  }
  const statusStyles = new Map([
    ['En cours de traitement', 2],
    ['En étude administrative', 3],
    ["En attente d'inspection", 4],
    ['En attente d’inspection', 4],
    ['En attente de signature', 5],
    ['Autorisé', 6],
    ['Non conforme', 7],
    ['Expiré', 8],
  ])
  const conditionalStatusRules = [
    { text: 'En cours de traitement', dxfId: 0 },
    { text: 'En étude administrative', dxfId: 1 },
    { text: "En attente d'inspection", dxfId: 2 },
    { text: 'En attente de signature', dxfId: 3 },
    { text: 'Autorisé', dxfId: 4 },
    { text: 'Non conforme', dxfId: 5 },
    { text: 'Expiré', dxfId: 6 },
  ]
  const worksheetXml = sheet => {
    const rows = [sheet.headers, ...sheet.rows]
    const rowXml = rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((value, columnIndex) => {
      const cell = `${excelColumn(columnIndex)}${rowIndex + 1}`
      if (rowIndex === 0) return `<c r="${cell}" s="1" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`
      const style = sheet.statusColumnIndexes?.includes(columnIndex) ? statusStyles.get(String(value)) : null
      const styleAttribute = style ? ` s="${style}"` : ''
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${cell}"${styleAttribute}><v>${value}</v></c>`
      return `<c r="${cell}"${styleAttribute} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`
    }).join('')}</row>`).join('')
    const lastRow = rows.length
    const lastColumn = excelColumn(Math.max(0, sheet.headers.length - 1))
    const columnCount = rows.reduce((max, row) => Math.max(max, row.length), sheet.headers.length)
    const widths = Array.from({ length: columnCount }, (_, index) => {
      if (sheet.widths?.[index]) return sheet.widths[index]
      const longest = rows.slice(0, 101).reduce((max, row) => Math.max(max, String(row[index] ?? '').length), 10)
      return Math.min(50, Math.max(12, longest + 2))
    })
    const columnsXml = widths.length
      ? `<cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>`
      : ''
    const autoFilterXml = sheet.autoFilter === false ? '' : `<autoFilter ref="A1:${lastColumn}${lastRow}"/>`
    const conditionalFormattingXml = (sheet.statusColumnIndexes || []).map(columnIndex => {
      if (lastRow < 2) return ''
      const column = excelColumn(columnIndex)
      const rules = conditionalStatusRules.map((rule, index) => `<cfRule type="containsText" dxfId="${rule.dxfId}" priority="${index + 1}" operator="containsText" text="${xmlEscape(rule.text)}"><formula>NOT(ISERROR(SEARCH("${xmlEscape(rule.text)}",${column}2)))</formula></cfRule>`).join('')
      return `<conditionalFormatting sqref="${column}2:${column}${lastRow}">${rules}</conditionalFormatting>`
    }).join('')
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${columnsXml}<sheetData>${rowXml}</sheetData>${autoFilterXml}${conditionalFormattingXml}</worksheet>`
  }
  const files = [
    { name: '[Content_Types].xml', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet, index) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="10"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF183C63"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9EAF7"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFCE4D6"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE4DFEC"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9EAD3"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF4CCCC"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9D9D9"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="6" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="7" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="8" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="9" borderId="0" xfId="0" applyFill="1"/></cellXfs><dxfs count="7"><dxf><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill></dxf><dxf><fill><patternFill patternType="solid"><fgColor rgb="FFD9EAF7"/></patternFill></fill></dxf><dxf><fill><patternFill patternType="solid"><fgColor rgb="FFFCE4D6"/></patternFill></fill></dxf><dxf><fill><patternFill patternType="solid"><fgColor rgb="FFE4DFEC"/></patternFill></fill></dxf><dxf><fill><patternFill patternType="solid"><fgColor rgb="FFD9EAD3"/></patternFill></fill></dxf><dxf><fill><patternFill patternType="solid"><fgColor rgb="FFF4CCCC"/></patternFill></fill></dxf><dxf><fill><patternFill patternType="solid"><fgColor rgb="FFD9D9D9"/></patternFill></fill></dxf></dxfs></styleSheet>' },
    ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, text: worksheetXml(sheet) })),
  ]
  const localParts = []
  const centralParts = []
  let localOffset = 0
  for (const file of files) {
    const filename = encoder.encode(file.name)
    const content = encoder.encode(file.text)
    const checksum = crc32(content)
    const localHeader = new Uint8Array(30 + filename.length)
    const localView = new DataView(localHeader.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true); localView.setUint16(6, 0, true); localView.setUint16(8, 0, true)
    localView.setUint16(10, 0, true); localView.setUint16(12, 33, true)
    localView.setUint32(14, checksum, true); localView.setUint32(18, content.length, true); localView.setUint32(22, content.length, true)
    localView.setUint16(26, filename.length, true); localView.setUint16(28, 0, true)
    localHeader.set(filename, 30)
    localParts.push(localHeader, content)

    const centralHeader = new Uint8Array(46 + filename.length)
    const centralView = new DataView(centralHeader.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true); centralView.setUint16(6, 20, true); centralView.setUint16(8, 0, true)
    centralView.setUint16(10, 0, true); centralView.setUint16(12, 0, true); centralView.setUint16(14, 33, true)
    centralView.setUint32(16, checksum, true); centralView.setUint32(20, content.length, true); centralView.setUint32(24, content.length, true)
    centralView.setUint16(28, filename.length, true); centralView.setUint16(30, 0, true); centralView.setUint16(32, 0, true)
    centralView.setUint16(34, 0, true); centralView.setUint16(36, 0, true); centralView.setUint32(38, 0, true)
    centralView.setUint32(42, localOffset, true); centralHeader.set(filename, 46)
    centralParts.push(centralHeader)
    localOffset += localHeader.length + content.length
  }
  const centralDirectory = join(centralParts)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true); endView.setUint16(4, 0, true); endView.setUint16(6, 0, true)
  endView.setUint16(8, files.length, true); endView.setUint16(10, files.length, true)
  endView.setUint32(12, centralDirectory.length, true); endView.setUint32(16, localOffset, true); endView.setUint16(20, 0, true)
  return new Blob([join(localParts), centralDirectory, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

const REPORT_LABELS = {
  pmes: 'Rapport des PME',
  purchases: 'Rapport des achats',
  authorizations: 'Rapport des autorisations',
  global: 'Rapport global des opérations',
}

function ReportCenter({ pmes, achats, documents }) {
  const [filters, setFilters] = useState({ type: 'global', from: '', to: '', company: '', admin: '', status: '' })
  const [activities, setActivities] = useState([])
  const [periodActivities, setPeriodActivities] = useState([])
  const [busy, setBusy] = useState(false)
  const [exportNotice, setExportNotice] = useState('')
  const setFilter = key => event => setFilters(current => ({ ...current, [key]: event.target.value }))
  const pmeById = useMemo(() => new Map(pmes.map(pme => [String(pme.id), pme])), [pmes])
  useEffect(() => {
    let active = true
    let from = null
    let to = null
    if (filters.from) from = new Date(`${filters.from}T00:00:00.000Z`).toISOString()
    if (filters.to) {
      const end = new Date(`${filters.to}T00:00:00.000Z`)
      end.setUTCDate(end.getUTCDate() + 1)
      to = end.toISOString()
    }
    setBusy(true)
    setActivities([])
    setPeriodActivities([])
    setExportNotice('')
    const latestRequest = supabase.rpc('report_activity', { p_from: null, p_to: null })
    const periodRequest = filters.from || filters.to
      ? supabase.rpc('report_activity', { p_from: from, p_to: to })
      : latestRequest
    Promise.all([latestRequest, periodRequest]).then(([latest, period]) => {
      if (!active) return
      if (latest.error) setExportNotice(`Chargement des administrateurs impossible : ${latest.error.message}`)
      else setActivities(latest.data || [])
      if (period.error) setExportNotice(`Chargement des activités de la période impossible : ${period.error.message}`)
      else setPeriodActivities(period.data || [])
      setBusy(false)
    }).catch(error => {
      if (!active) return
      setExportNotice(`Chargement des activités impossible : ${error instanceof Error ? error.message : String(error)}`)
      setBusy(false)
    })
    return () => { active = false }
  }, [filters.from, filters.to])
  const lookupActivities = useMemo(() => {
    const byId = new Map([...activities, ...periodActivities].map(activity => [activity.id, activity]))
    return [...byId.values()].sort((left, right) => new Date(right.created_at) - new Date(left.created_at))
  }, [activities, periodActivities])
  const actorFor = (operation, entityType, entityId) => lookupActivities.find(activity =>
    activity.operation === operation && activity.entity_type === entityType && activity.entity_id === String(entityId))
  const recentActorForPme = pmeId => lookupActivities.find(activity =>
    activity.operation === 'authorization.updated' && activity.pme_id === pmeId)
  const match = ({ pme, date, actor, statusCodes = [] }) => {
    const day = date ? String(date).slice(0, 10) : ''
    if (filters.from && (!day || day < filters.from)) return false
    if (filters.to && (!day || day > filters.to)) return false
    if (filters.company && String(pme?.id) !== filters.company) return false
    if (filters.admin && actor?.actor_email?.toLowerCase() !== filters.admin.toLowerCase()) return false
    if (filters.status && !statusCodes.includes(filters.status)) return false
    return true
  }
  const pmeRows = pmes.filter(pme => {
    const created = actorFor('pme.created', 'pme', pme.id)
    const date = pme.createdAt || created?.created_at
    return match({
      pme, date, actor: created,
      statusCodes: [pme.dossierStatus, pme.authorizationStatus],
    })
  }).map(pme => {
    const created = actorFor('pme.created', 'pme', pme.id)
    return [pme.id, pme.nom, pme.type || '', pme.createdAt ? new Date(pme.createdAt).toLocaleDateString('fr-FR') : created?.created_at ? new Date(created.created_at).toLocaleDateString('fr-FR') : '', DOSSIER_LABELS[pme.dossierStatus] || pme.dossierStatus, AUTH_LABELS[pme.authorizationStatus] || pme.authorizationStatus, created?.actor_email || 'Non renseigné']
  })
  const purchaseRows = achats.filter(achat => {
    const pme = pmeById.get(String(achat.pmeId))
    const created = actorFor('purchase.created', 'purchase', achat.id)
    return match({ pme, date: achat.date, actor: created, statusCodes: [pme?.dossierStatus, pme?.authorizationStatus] })
  }).map(achat => {
    const pme = pmeById.get(String(achat.pmeId))
    const created = actorFor('purchase.created', 'purchase', achat.id)
    const amounts = getPurchaseAmounts(achat)
    return [achat.id, achat.date, pme?.nom || 'PME inconnue', achat.designation || '', Number(achat.qte), achat.unite || 'sacs', achat.prixUnitaire == null ? '' : Number(achat.prixUnitaire), achat.devise || '', achat.montantTotal == null ? '' : Number(achat.montantTotal), amounts.cdf, amounts.usd, achat.exchangeRateCdfPerUsd ?? '', PURCHASE_STATUS_LABELS[achat.status] || achat.status, created?.actor_email || 'Non renseigné']
  })
  const authorizationRows = pmes.filter(pme => {
    const actor = recentActorForPme(pme.id)
    return match({
      pme, date: pme.authorizationIssueDate || actor?.created_at, actor,
      statusCodes: [pme.authorizationStatus],
    })
  }).map(pme => {
    const actor = recentActorForPme(pme.id)
    const fileNames = documents.filter(document => document.pmeId === pme.id && document.path).map(document => document.filename || document.name).join(', ')
    return [pme.id, pme.nom, pme.authorizationReference || pme.numAut || 'Autorisation REGEDEK', pme.authorizationIssueDate || '', pme.authorizationExpiryDate || '', AUTH_LABELS[pme.authorizationStatus] || pme.authorizationStatus, fileNames, actor?.actor_email || 'Non renseigné']
  })
  const activityRows = periodActivities.filter(activity => {
    const pme = pmeById.get(String(activity.pme_id || (activity.entity_type === 'pme' ? activity.entity_id : '')))
    return match({
      pme, date: activity.created_at, actor: activity,
      statusCodes: [pme?.dossierStatus, pme?.authorizationStatus, activity.operation],
    })
  }).map(activity => {
    const context = getActivityContext(activity, pmes, achats)
    const changeText = getActivityChanges(activity)
    const action = `${getActivityActionLabel(activity)}${changeText ? ` — ${changeText}` : ''}`
    return [new Date(activity.created_at).toLocaleString('fr-FR'), activity.actor_name, action, context.subject]
  })
  const sheetsByType = {
    pmes: [{ name: 'PME', headers: ['ID PME', 'Entreprise', 'Catégorie', 'Date d’enregistrement', 'Statut du dossier', 'Statut d’autorisation', 'Administrateur'], rows: pmeRows }],
    purchases: [{ name: 'Achats', headers: ['ID achat', 'Date', 'Entreprise', 'Produit / service', 'Quantité', 'Unité', 'Prix unitaire', 'Devise', 'Montant total', 'Montant équivalent CDF', 'Montant équivalent USD', 'Taux CDF/USD appliqué', 'Statut', 'Administrateur'], rows: purchaseRows }],
    authorizations: [{ name: 'Autorisations', headers: ['ID PME', 'Entreprise', 'Nature / référence', 'Date d’obtention', 'Date d’expiration', 'Statut', 'Documents associés', 'Administrateur'], rows: authorizationRows }],
    global: [
      { name: 'PME', headers: ['ID PME', 'Entreprise', 'Catégorie', 'Date d’enregistrement', 'Statut du dossier', 'Statut d’autorisation', 'Administrateur'], rows: pmeRows },
      { name: 'Achats', headers: ['ID achat', 'Date', 'Entreprise', 'Produit / service', 'Quantité', 'Unité', 'Prix unitaire', 'Devise', 'Montant total', 'Montant équivalent CDF', 'Montant équivalent USD', 'Taux CDF/USD appliqué', 'Statut', 'Administrateur'], rows: purchaseRows },
      { name: 'Autorisations', headers: ['ID PME', 'Entreprise', 'Nature / référence', 'Date d’obtention', 'Date d’expiration', 'Statut', 'Documents associés', 'Administrateur'], rows: authorizationRows },
      { name: 'Activités', headers: ['Date et heure', 'Administrateur', 'Activité réalisée', 'PME ou élément concerné'], rows: activityRows },
    ],
  }
  const sheets = sheetsByType[filters.type]
  const generatedAt = new Date().toLocaleString('fr-FR')
  const filenameDate = new Date().toISOString().slice(0, 10)
  const downloadXlsx = () => {
    try {
      const blob = createXlsxBlob(sheets)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url; link.download = `rapport_regedek_${filters.type}_${filenameDate}.xlsx`; link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setExportNotice('Le classeur Excel a été généré.')
    } catch (error) {
      setExportNotice(`Génération Excel impossible : ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const downloadPdf = () => {
    const printWindow = window.open('', '_blank')
    if (!printWindow) {
      setExportNotice('Le rapport PDF n’a pas pu s’ouvrir. Autorise les fenêtres contextuelles pour ce site puis réessaie.')
      return
    }
    const sections = sheets.map(sheet => `<section><h2>${xmlEscape(sheet.name)}</h2><table><thead><tr>${sheet.headers.map(header => `<th>${xmlEscape(header)}</th>`).join('')}</tr></thead><tbody>${sheet.rows.map(row => `<tr>${row.map(value => `<td>${xmlEscape(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>${sheet.rows.length ? '' : '<p>Aucune donnée pour cette catégorie.</p>'}</section>`).join('')
    printWindow.document.open()
    printWindow.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${xmlEscape(REPORT_LABELS[filters.type])}</title><style>@page{size:A4 landscape;margin:16mm 12mm 18mm;@bottom-right{content:"Page " counter(page) " / " counter(pages);font:10px Arial;color:#596a7d}}body{font-family:Arial,sans-serif;color:#1d2b3a}h1{color:#102a46;margin-bottom:4px}h2{color:#183c63;border-bottom:1px solid #dce5ee;padding-bottom:6px;margin-top:24px}.meta{color:#596a7d;font-size:12px;margin-bottom:20px}table{width:100%;border-collapse:collapse;font-size:9px}thead{display:table-header-group}tr{break-inside:avoid}th,td{border:1px solid #dce5ee;padding:6px;text-align:left;overflow-wrap:anywhere}th{background:#183c63;color:white}tbody tr:nth-child(even){background:#f2f6fb}footer{position:fixed;bottom:-10mm;left:0;color:#596a7d;font-size:9px}@media print{section{break-after:page}section:last-child{break-after:auto}}</style></head><body><h1>${xmlEscape(REPORT_LABELS[filters.type])}</h1><p class="meta">REGEDEK PME · Généré le ${xmlEscape(generatedAt)} · Données protégées</p>${sections}<footer>REGEDEK PME · Document interne</footer><script>window.onload=()=>window.print()</script></body></html>`)
    printWindow.document.close()
    setExportNotice('La fenêtre d’impression est ouverte. Choisis « Enregistrer au format PDF » pour télécharger le rapport.')
  }
  const allStatuses = [...DOSSIER_STATUSES.map(status => [status, DOSSIER_LABELS[status]]), ...AUTH_STATUSES.map(status => [status, AUTH_LABELS[status]])]
  const admins = [...new Map(lookupActivities.filter(activity => activity.actor_email).map(activity => [
    activity.actor_email.toLowerCase(),
    { email: activity.actor_email, name: activity.actor_name || activity.actor_email },
  ])).values()].sort((left, right) => left.name.localeCompare(right.name, 'fr', { sensitivity: 'base' }))
  return <section className="report-center">
    <h2>Rapports et téléchargements</h2>
    <p>Les montants des achats historiques restent vides tant qu’ils n’ont pas été saisis manuellement. Aucun montant n’est estimé à partir des quantités.</p>
    <div className="bar filters">
      <select aria-label="Catégorie de rapport" value={filters.type} onChange={setFilter('type')}>{Object.entries(REPORT_LABELS).map(([type, label]) => <option key={type} value={type}>{label}</option>)}</select>
      <label>Du <input type="date" value={filters.from} onChange={setFilter('from')} /></label>
      <label>Au <input type="date" value={filters.to} onChange={setFilter('to')} /></label>
      <select aria-label="Filtrer par entreprise" value={filters.company} onChange={setFilter('company')}><option value="">Toutes les entreprises</option>{pmes.map(pme => <option key={pme.id} value={pme.id}>{pme.nom}</option>)}</select>
      <select aria-label="Filtrer par administrateur" value={filters.admin} onChange={setFilter('admin')}><option value="">Tous les administrateurs</option>{admins.map(admin => <option key={admin.email} value={admin.email}>{admin.name}</option>)}</select>
      <select aria-label="Filtrer par statut" value={filters.status} onChange={setFilter('status')}><option value="">Tous les statuts</option>{allStatuses.map(([status, label]) => <option key={status} value={status}>{label}</option>)}</select>
    </div>
    {busy ? <p>Chargement des activités et des administrateurs…</p> : <>
      <div className="report-summary">{sheets.map(sheet => <div key={sheet.name}><strong>{sheet.rows.length.toLocaleString('fr-FR')}</strong><span>{sheet.name}</span></div>)}</div>
      <div className="row"><button className="btn" onClick={downloadPdf}>Télécharger PDF</button><button className="btn sec" onClick={downloadXlsx}>Télécharger Excel (.xlsx)</button></div>
      {exportNotice && <p role="status" className="notice">{exportNotice}</p>}
      {(activities.length >= 10000 || periodActivities.length >= 10000) && <p className="metric-note">Le journal est limité aux 10 000 opérations les plus récentes, ou aux 10 000 opérations de la période sélectionnée. Affine les dates si nécessaire.</p>}
    </>}
  </section>
}

function PmeFormField({ name, label, type = 'text', full = false, value, onChange }) {
  const id = `pme-form-${name}`
  return <div className={full ? 'full' : ''}>
    <label htmlFor={id}>{label}</label>
    <input id={id} type={type} value={value ?? ''} onChange={onChange} />
  </div>
}

function PmeForm({ p, onSave, onClose }) {
  const [f, setF] = useState(p)
  const [busy, setBusy] = useState(false)
  const submitLock = useRef(false)
  const set = key => event => setF(current => ({ ...current, [key]: event.target.value }))
  const submit = async event => {
    event.preventDefault()
    if (busy || submitLock.current || !f.nom.trim()) return
    submitLock.current = true
    setBusy(true)
    try { await onSave(f) } finally { submitLock.current = false; setBusy(false) }
  }
  return <div className="modal"><form className="box" onSubmit={submit}>
    <h2>{f.id ? 'Modifier la PME' : 'Nouvelle PME'}</h2>
    <div className="grid">
      <PmeFormField name="nom" label="Nom de la PME *" value={f.nom} onChange={set('nom')} />
      <div><label>Type</label><select value={f.type} onChange={set('type')}><option>MENAGE</option><option>HORECA</option></select></div>
      <PmeFormField name="contact" label="Personne à contacter" value={f.contact} onChange={set('contact')} />
      <PmeFormField name="tel" label="Téléphone" value={f.tel} onChange={set('tel')} />
      <PmeFormField name="email" label="E-mail" type="email" value={f.email} onChange={set('email')} />
      <PmeFormField name="adresse" label="Adresse physique" value={f.adresse} onChange={set('adresse')} />
      <PmeFormField name="communes" label="Communes desservies" value={f.communes} onChange={set('communes')} />
      <PmeFormField name="quartiers" label="Quartiers" value={f.quartiers} onChange={set('quartiers')} />
      <PmeFormField name="statutJuridique" label="Statut juridique" value={f.statutJuridique} onChange={set('statutJuridique')} />
      <PmeFormField name="note" label="Remarque" value={f.note} onChange={set('note')} />
      <PmeFormField name="numAut" label="N° autorisation REGEDEK" full value={f.numAut} onChange={set('numAut')} />
      <PmeFormField name="dateAut" label="Date autorisation REGEDEK" type="date" value={f.dateAut} onChange={set('dateAut')} />
      <PmeFormField name="expAut" label="Expiration autorisation" type="date" value={f.expAut} onChange={set('expAut')} />
      <PmeFormField name="dateAgr" label="Date agrément ministère" type="date" value={f.dateAgr} onChange={set('dateAgr')} />
      <PmeFormField name="expAgr" label="Expiration agrément" type="date" value={f.expAgr} onChange={set('expAgr')} />
    </div>
    <div className="row"><button type="button" className="btn sec" disabled={busy} onClick={onClose}>Annuler</button>
      <button className="btn" disabled={busy || !f.nom.trim()}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></div>
  </form></div>
}

function AchatForm({ a, pmes, bagPriceCdf, cdfPerUsd, pricingAvailable, onSave, onClose }) {
  const isOriginalBag = Boolean(a.id && isTrashBagPurchase(a))
  const startsWithBags = !a.id || isOriginalBag
  const initialBagPrice = startsWithBags ? isOriginalBag ? a.prixUnitaire : bagPriceCdf : null
  const [f, setF] = useState({
    ...a, productType: startsWithBags ? 'bags' : 'other',
    designation: startsWithBags ? 'Sacs-poubelle' : a.designation || '',
    unite: startsWithBags ? 'sacs' : a.unite || 'unité',
    prixUnitaire: startsWithBags
      ? initialBagPrice == null ? '' : String(initialBagPrice)
      : a.prixUnitaire == null ? '' : String(a.prixUnitaire),
    devise: a.devise || 'CDF',
  })
  const set = key => event => setF(current => ({ ...current, [key]: event.target.value }))
  const isBagPurchase = f.productType === 'bags'
  const previewRate = a.id && (isOriginalBag === isBagPurchase)
    ? Number(a.exchangeRateCdfPerUsd)
    : pricingAvailable ? Number(cdfPerUsd) : Number.NaN
  const unitPrice = Number(f.prixUnitaire)
  const hasUnitPrice = f.prixUnitaire !== '' && Number.isFinite(unitPrice)
  const validQuantity = Number.isInteger(Number(f.qte)) && Number(f.qte) > 0
  const amount = validQuantity && hasUnitPrice ? Number(f.qte) * unitPrice : null
  const rateIsValid = Number.isFinite(previewRate) && previewRate > 0
  const amountCdf = amount == null ? null : f.devise === 'CDF' ? amount : rateIsValid ? amount * previewRate : null
  const amountUsd = amount == null ? null : f.devise === 'USD' ? amount : rateIsValid ? amount / previewRate : null
  const [submitting, setSubmitting] = useState(false)
  const submit = async event => {
    event.preventDefault()
    if (submitting) return
    if (isBagPurchase && !pricingAvailable) {
      alert('Applique d’abord la migration de tarification des achats sur le projet Supabase GTWM.')
      return
    }
    const hasPriceData = Boolean(f.designation.trim() || f.prixUnitaire !== '')
    if (!f.pmeId || !f.date || !Number.isInteger(Number(f.qte)) || Number(f.qte) <= 0 || (!isBagPurchase && !f.unite.trim())) {
      alert('PME, date, unité et quantité entière positive obligatoires.')
      return
    }
    if (!isBagPurchase && ((!f.id || hasPriceData) && (!f.designation.trim() || f.prixUnitaire === '' || !Number.isFinite(Number(f.prixUnitaire)) || Number(f.prixUnitaire) < 0 || !f.devise))) {
      alert('Pour enregistrer un nouvel achat ou compléter ses montants, renseigne la désignation, le prix unitaire et la devise.')
      return
    }
    setSubmitting(true)
    try { await onSave({
      ...f,
      designation: isBagPurchase ? 'Sacs-poubelle' : f.designation,
      unite: isBagPurchase ? 'sacs' : f.unite,
      prixUnitaire: isBagPurchase ? bagPriceCdf : f.prixUnitaire,
      devise: isBagPurchase ? 'CDF' : f.devise,
    }) } finally { setSubmitting(false) }
  }
  return <div className="modal"><form className="box" onSubmit={submit}>
    <h2>{f.id ? 'Modifier l’achat' : 'Enregistrer un achat'}</h2>
    <div className="grid">
      <div className="full"><label>PME</label><select value={f.pmeId} onChange={e => setF({ ...f, pmeId: +e.target.value })}>{[...pmes].sort((a, b) => a.id - b.id).map((p, index) => <option key={p.id} value={p.id}>{index + 1} — {p.nom}</option>)}</select></div>
      <div><label>Date d’achat</label><input type="date" value={f.date} onChange={set('date')} required /></div>
      <div><label>Type d’achat</label><select value={f.productType} onChange={event => {
        const productType = event.target.value
        setF(current => productType === 'bags'
          ? { ...current, productType, designation: 'Sacs-poubelle', unite: 'sacs', prixUnitaire: String(bagPriceCdf), devise: 'CDF' }
          : { ...current, productType, designation: '', unite: 'unité', prixUnitaire: '', devise: 'CDF' })
      }} disabled={isOriginalBag}><option value="bags">Sacs-poubelle</option><option value="other">Autre produit ou service</option></select></div>
      {!isBagPurchase && <div><label>Désignation du produit ou service</label><input value={f.designation} onChange={set('designation')} placeholder="Ex. Transport" required={!f.id} /></div>}
      <div><label>Quantité</label><input type="number" min="1" step="1" value={f.qte} onChange={set('qte')} required /></div>
      {isBagPurchase
        ? <p className="full metric-note">{f.id ? `Prix enregistré : ${formatMoney(hasUnitPrice ? unitPrice : null, f.devise || 'CDF')}.` : `Prix fixe : ${formatMoney(bagPriceCdf, 'CDF')} par sac.`} Total : {formatMoney(Number.isFinite(amount) ? amount : null, f.devise || 'CDF')} · Équivalent : {formatMoney(Number.isFinite(amountCdf) ? amountCdf : null, 'CDF')} / {formatMoney(Number.isFinite(amountUsd) ? amountUsd : null, 'USD')}{rateIsValid ? ` (taux ${previewRate.toLocaleString('fr-FR')} CDF/USD).` : ' (taux historique non enregistré; conversion indisponible).'}</p>
        : <>
          <div><label>Unité</label><input value={f.unite} onChange={set('unite')} required /></div>
          <div><label>Prix unitaire</label><input type="number" min="0" step="0.01" value={f.prixUnitaire} onChange={set('prixUnitaire')} required={!f.id} /></div>
          <div><label>Devise</label><select value={f.devise} onChange={set('devise')} required={!f.id || f.prixUnitaire !== ''}><option value="CDF">CDF</option><option value="USD">USD</option></select></div>
          {f.prixUnitaire !== '' && Number.isFinite(unitPrice) && Number.isFinite(amountUsd) && <p className="full metric-note">Montant total : {formatMoney(amount, f.devise)} · Équivalent : {formatMoney(amountCdf, 'CDF')} / {formatMoney(amountUsd, 'USD')} au taux de {Number(cdfPerUsd).toLocaleString('fr-FR')} CDF/USD.</p>}
          {!pricingAvailable && <p className="full metric-note">Les équivalents de devise des nouveaux achats seront enregistrés après application de la migration de tarification Supabase.</p>}
          {f.id && f.prixUnitaire === '' && <p className="full metric-note">Aucun montant n’est enregistré pour cet achat historique. Tu peux le renseigner maintenant; aucune valeur ne sera estimée.</p>}
        </>}
      {isBagPurchase && !pricingAvailable && <p className="full notice">La migration de tarification doit être appliquée dans Supabase GTWM avant d’enregistrer un achat de sacs.</p>}
    </div>
    <div className="row"><button type="button" className="btn sec" onClick={onClose} disabled={submitting}>Annuler</button>
      <button className="btn" disabled={submitting || isBagPurchase && !pricingAvailable}>{submitting ? 'Enregistrement…' : 'Enregistrer'}</button></div>
  </form></div>
}

function MoratoriumForm({ pmes, today, busy, onSave, onClose }) {
  const [form, setForm] = useState({
    pmeId: pmes[0]?.id || '',
    startsOn: today,
    expiresOn: today,
    reason: '',
    observations: '',
    file: null,
  })
  const [error, setError] = useState('')
  const set = key => event => setForm(current => ({ ...current, [key]: event.target.value }))
  const durationDays = form.startsOn && form.expiresOn
    ? Math.floor((Date.parse(`${form.expiresOn}T00:00:00Z`) - Date.parse(`${form.startsOn}T00:00:00Z`)) / 86400000) + 1
    : 0
  const submit = () => {
    if (!form.pmeId || !form.startsOn || !form.expiresOn || durationDays < 1 || !form.reason.trim()) {
      setError('Choisis la PME, des dates cohérentes et renseigne le motif du moratoire.')
      return
    }
    if (form.file && (form.file.size > 10 * 1024 * 1024 || !['application/pdf', 'image/jpeg', 'image/png'].includes(form.file.type))) {
      setError('Le justificatif doit être un PDF, une image JPG ou PNG de 10 Mo maximum.')
      return
    }
    setError('')
    onSave(form)
  }
  return <div className="modal" onClick={() => { if (!busy) onClose() }}><section className="box moratorium-form" onClick={event => event.stopPropagation()}>
    <h2>Attribuer un moratoire</h2>
    <p>Cette attribution sera conservée dans l’historique et ne pourra pas être modifiée ou supprimée depuis l’application.</p>
    {error && <p role="alert" className="notice">{error}</p>}
    <div className="grid">
      <div className="full"><label htmlFor="moratorium-pme">PME concernée</label><select id="moratorium-pme" value={form.pmeId} onChange={set('pmeId')} required>
        {pmes.map(pme => <option key={pme.id} value={pme.id}>{pme.nom}</option>)}
      </select></div>
      <div><label htmlFor="moratorium-start">Date de début</label><input id="moratorium-start" type="date" value={form.startsOn} onChange={set('startsOn')} required /></div>
      <div><label htmlFor="moratorium-expiry">Date de fin</label><input id="moratorium-expiry" type="date" min={form.startsOn} value={form.expiresOn} onChange={set('expiresOn')} required /></div>
      <p className="full moratorium-duration">Durée calculée : <strong>{durationDays > 0 ? `${durationDays} jour${durationDays > 1 ? 's' : ''}` : 'dates à vérifier'}</strong></p>
      <div className="full"><label htmlFor="moratorium-reason">Motif de l’attribution</label><textarea id="moratorium-reason" value={form.reason} onChange={set('reason')} required /></div>
      <div className="full"><label htmlFor="moratorium-observations">Observations complémentaires</label><textarea id="moratorium-observations" value={form.observations} onChange={set('observations')} /></div>
      <div className="full"><label htmlFor="moratorium-file">Pièce justificative (facultative, PDF/JPG/PNG — 10 Mo max.)</label><input id="moratorium-file" type="file" accept="application/pdf,image/jpeg,image/png" onChange={event => setForm(current => ({ ...current, file: event.target.files?.[0] || null }))} /></div>
      <p className="full metric-note">L’administrateur qui accorde le moratoire est enregistré automatiquement à partir de la session authentifiée.</p>
    </div>
    <div className="row"><button className="btn sec" disabled={busy} onClick={onClose}>Annuler</button><button className="btn" disabled={busy || !pmes.length} onClick={submit}>{busy ? 'Enregistrement…' : 'Enregistrer le moratoire'}</button></div>
  </section></div>
}

function MoratoriumHistory({ pme, rows, today, onOpenAttachment, onClose }) {
  return <div className="modal" onClick={onClose}><section className="box moratorium-history" onClick={event => event.stopPropagation()}>
    <div className="row"><h2>Historique des moratoires — {pme.nom}</h2><button className="btn sec" onClick={onClose}>Fermer</button></div>
    {rows.length ? rows.map(moratorium => {
      const status = getMoratoriumStatus(moratorium, today)
      return <article className="moratorium-history-item" key={moratorium.id}>
        <div className="row"><strong>{fmt(moratorium.startsOn)} — {fmt(moratorium.expiresOn)} · {moratorium.durationDays} jour(s)</strong><Tag s={{ label: MORATORIUM_STATUS_LABELS[status.code], cls: MORATORIUM_STATUS_COLORS[status.code] }} /></div>
        <p><strong>Motif :</strong> {moratorium.reason}</p>
        <p><strong>Observations :</strong> {moratorium.observations || '—'}</p>
        <p><strong>Accordé par :</strong> {moratorium.grantedByName}{moratorium.grantedByEmail ? ` · ${moratorium.grantedByEmail}` : ''} · <strong>Enregistré le :</strong> {new Date(moratorium.createdAt).toLocaleString('fr-FR')}</p>
        {moratorium.attachmentPath && <button className="btn sec" onClick={() => onOpenAttachment(moratorium)}>Ouvrir {moratorium.attachmentName || 'le justificatif'}</button>}
      </article>
    }) : <p>Aucun moratoire enregistré pour cette PME.</p>}
  </section></div>
}
