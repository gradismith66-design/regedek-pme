import { confirmQueueItemSynced, readInspectionQueue, updateQueuedInspection } from './inspectionQueue'
import { createInspectionReport, uploadInspectionAttachment } from './data'
import { canRemoveLocalInspection, isInspectionSyncCandidate } from './inspectionQueueState'

let activeSync: Promise<void> | null = null

async function runSync(userId: string) {
  const entries = await readInspectionQueue(userId)
  for (const entry of entries.filter(item => isInspectionSyncCandidate(item.status))) {
    try {
      await updateQueuedInspection(userId, entry.operationId, { status: 'syncing', error: undefined })
      let reportId = entry.remoteReportId
      if (!reportId) {
        const report = await createInspectionReport(entry.pmeId, null, userId, { ...entry.report, clientOperationId: entry.operationId })
        reportId = report.id
        await updateQueuedInspection(userId, entry.operationId, { remoteReportId: reportId })
      }
      for (const photo of entry.photos) {
        if (photo.uploaded) continue
        await uploadInspectionAttachment(entry.pmeId, reportId, userId, { ...photo, uri: photo.uri, name: photo.name, mimeType: photo.mimeType, localId: photo.localId })
        const current = (await readInspectionQueue(userId)).find(item => item.operationId === entry.operationId)
        if (current) await updateQueuedInspection(userId, entry.operationId, { photos: current.photos.map(item => item.localId === photo.localId ? { ...item, uploaded: true } : item) })
      }
      if (canRemoveLocalInspection(true, true)) await confirmQueueItemSynced(userId, entry.operationId)
    } catch (error) {
      await updateQueuedInspection(userId, entry.operationId, { status: 'failed', error: error instanceof Error ? error.message : 'Échec de synchronisation.' })
    }
  }
}

export function syncPendingInspections(userId: string) {
  if (activeSync) return activeSync
  activeSync = runSync(userId).finally(() => { activeSync = null })
  return activeSync
}
