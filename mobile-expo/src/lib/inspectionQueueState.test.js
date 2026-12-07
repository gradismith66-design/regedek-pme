import { describe, expect, it } from 'vitest'
import { canRemoveLocalInspection, inspectionQueueLabels, isInspectionSyncCandidate } from './inspectionQueueState.js'

describe('offline inspector sync states', () => {
  it('labels every requested local synchronization state', () => {
    expect(inspectionQueueLabels).toMatchObject({
      local_draft: 'Brouillon local',
      pending: 'En attente',
      syncing: 'Synchronisation en cours',
      synced: 'Synchronisé',
      failed: 'Échec de synchronisation',
    })
  })

  it('retries pending and failed records without resubmitting local drafts', () => {
    expect(isInspectionSyncCandidate('pending')).toBe(true)
    expect(isInspectionSyncCandidate('failed')).toBe(true)
    expect(isInspectionSyncCandidate('local_draft')).toBe(false)
    expect(isInspectionSyncCandidate('syncing')).toBe(false)
    expect(isInspectionSyncCandidate('synced')).toBe(false)
  })

  it('keeps local data until the server confirms the report and every attachment', () => {
    expect(canRemoveLocalInspection(false, true)).toBe(false)
    expect(canRemoveLocalInspection(true, false)).toBe(false)
    expect(canRemoveLocalInspection(true, true)).toBe(true)
  })
})
