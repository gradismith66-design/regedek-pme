export const inspectionQueueLabels = Object.freeze({
  local_draft: 'Brouillon local',
  pending: 'En attente',
  syncing: 'Synchronisation en cours',
  synced: 'Synchronisé',
  failed: 'Échec de synchronisation',
})

export function isInspectionSyncCandidate(status) {
  return status === 'pending' || status === 'failed'
}

export function canRemoveLocalInspection(reportConfirmed, attachmentsConfirmed) {
  return reportConfirmed === true && attachmentsConfirmed === true
}
