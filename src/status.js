const DAY = 86400000
export const DOSSIER_STATUSES = ['DOSSIER_NON_SOUMIS', 'DOSSIER_RECU', 'DOSSIER_INCOMPLET', 'DOCUMENTS_MANQUANTS', 'EN_COURS_DE_VERIFICATION', 'DOSSIER_COMPLET', 'VALIDE_ADMINISTRATIVEMENT', 'REJETE_ADMINISTRATIVEMENT']
export const AUTH_STATUSES = ['EXPIRE', 'EN_ETUDE_ADMINISTRATIVE', 'EN_ATTENTE_INSPECTION', 'EN_ATTENTE_SIGNATURE', 'AUTORISE', 'NON_CONFORME']
export const DOSSIER_LABELS = { DOSSIER_NON_SOUMIS: 'Dossier non soumis', DOSSIER_RECU: 'Dossier reçu', DOSSIER_INCOMPLET: 'Dossier incomplet', DOCUMENTS_MANQUANTS: 'Documents manquants', EN_COURS_DE_VERIFICATION: 'En cours de vérification', DOSSIER_COMPLET: 'Dossier complet', VALIDE_ADMINISTRATIVEMENT: 'Validé administrativement', REJETE_ADMINISTRATIVEMENT: 'Rejeté administrativement' }
export const AUTH_LABELS = { EXPIRE: 'Expiré', EN_ETUDE_ADMINISTRATIVE: 'En étude administrative', EN_ATTENTE_INSPECTION: "En attente d'inspection", EN_ATTENTE_SIGNATURE: 'En attente de signature', AUTORISE: 'Autorisé', NON_CONFORME: 'Non conforme' }

const dateOnlyUtc = (value) => {
  if (!value) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return Number.NaN
  const [, year, month, day] = match.map(Number)
  const timestamp = Date.UTC(year, month - 1, day)
  const parsed = new Date(timestamp)
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? timestamp
    : Number.NaN
}
const todayUtc = () => {
  const today = new Date()
  return Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
}
export const daysUntil = (iso) => {
  const date = dateOnlyUtc(iso)
  return date === null ? null : (date - todayUtc()) / DAY
}
export const daysSince = (iso) => {
  const date = dateOnlyUtc(iso)
  return date === null ? null : (todayUtc() - date) / DAY
}

// Statut d'une date d'expiration (agrément ou autorisation)
export function statutExp(exp, alerte) {
  const d = daysUntil(exp)
  if (d === null) return { label: 'Non renseigné', cls: 'gris', jours: null }
  if (!Number.isFinite(d)) return { label: 'À vérifier', cls: 'orange', jours: null }
  if (d < 0) return { label: 'Expiré', cls: 'rouge', jours: d }
  if (d <= alerte) return { label: 'À renouveler', cls: 'orange', jours: d }
  return { label: 'Valide', cls: 'vert', jours: d }
}
// Statut d'activité selon le dernier achat de sacs
export function statutActivite(dernier, seuil) {
  const d = daysSince(dernier)
  if (d === null) return { label: 'Aucun achat', cls: 'gris', jours: null }
  if (!Number.isFinite(d)) return { label: 'À vérifier', cls: 'orange', jours: null }
  if (d > seuil) return { label: 'Inactive', cls: 'rouge', jours: d }
  return { label: 'Active', cls: 'vert', jours: d }
}
