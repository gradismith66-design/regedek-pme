import { Directory, File, Paths } from 'expo-file-system'
import * as Crypto from 'expo-crypto'

import type { Pme, UploadedAttachment } from './data'

export type QueueStatus = 'local_draft' | 'pending' | 'syncing' | 'synced' | 'failed'
export type QueuedPhoto = UploadedAttachment & { localId: string }
export type QueuedInspection = {
  operationId: string
  userId: string
  pme: Pme
  pmeId: number
  report: { result: string; observations: string; inspectionDate: string; inspectorName: string; visitedAt: string; recommendations: string; followUp: string; nonConformities: string; visitLatitude: number | null; visitLongitude: number | null; visitLocationStatus: 'captured' | 'denied' | 'unavailable' }
  photos: { localId: string; uri: string; name: string; mimeType: string; fileSize: number; captureSource: 'camera' | 'gallery'; capturedAt?: string; latitude?: number | null; longitude?: number | null; locationStatus?: 'captured' | 'denied' | 'unavailable'; uploaded: boolean }[]
  status: QueueStatus
  remoteReportId?: number
  error?: string
  updatedAt: string
}

const queueDirectory = () => new Directory(Paths.document, 'inspector-sync')
const cacheDirectory = () => new Directory(Paths.document, 'pme-cache')
const jsonFile = (directory: Directory, name: string) => new File(directory, `${name}.json`)

function ensureDirectory(directory: Directory) {
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true })
}

async function readJson<T>(file: File, fallback: T): Promise<T> {
  if (!file.exists) return fallback
  try { return JSON.parse(await file.text()) as T } catch { return fallback }
}

export async function cachePmes(userId: string, pmes: Pme[]) {
  const directory = cacheDirectory()
  ensureDirectory(directory)
  const file = jsonFile(directory, userId)
  const current = await readJson<Record<string, Pme>>(file, {})
  for (const pme of pmes) current[String(pme.id)] = pme
  file.write(JSON.stringify(current))
}

export async function readCachedPmes(userId: string) {
  const rows = Object.values(await readJson<Record<string, Pme>>(jsonFile(cacheDirectory(), userId), {}))
  return rows.sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
}

export async function readInspectionQueue(userId: string) {
  return readJson<QueuedInspection[]>(jsonFile(queueDirectory(), userId), [])
}

async function writeQueue(userId: string, entries: QueuedInspection[]) {
  ensureDirectory(queueDirectory())
  jsonFile(queueDirectory(), userId).write(JSON.stringify(entries))
}

export async function enqueueInspection(input: Omit<QueuedInspection, 'operationId' | 'status' | 'photos' | 'updatedAt'>, photos: UploadedAttachment[], status: QueueStatus = 'pending') {
  const directory = queueDirectory()
  ensureDirectory(directory)
  const entries = await readInspectionQueue(input.userId)
  const operationId = Crypto.randomUUID()
  const localPhotos: QueuedInspection['photos'] = []
  for (const photo of photos) {
    const localId = Crypto.randomUUID()
    const source = new File(photo.uri)
    const name = ('name' in photo ? photo.name : photo.fileName) || `photo-${localId}.jpg`
    const destination = new File(directory, `${operationId}-${localId}-${name.replace(/[^a-zA-Z0-9._-]/g, '_')}`)
    source.copy(destination)
    localPhotos.push({ localId, uri: destination.uri, name, mimeType: photo.mimeType || 'image/jpeg', fileSize: (photo as unknown as { fileSize?: number; size?: number }).fileSize ?? (photo as unknown as { size?: number }).size ?? 0, captureSource: photo.captureSource || 'gallery', capturedAt: photo.capturedAt, latitude: photo.latitude, longitude: photo.longitude, locationStatus: photo.locationStatus || 'unavailable', uploaded: false })
  }
  const item: QueuedInspection = { ...input, operationId, photos: localPhotos, status, updatedAt: new Date().toISOString() }
  entries.unshift(item)
  await writeQueue(input.userId, entries)
  return item
}

export async function updateQueuedInspection(userId: string, operationId: string, update: Partial<QueuedInspection>) {
  const entries = await readInspectionQueue(userId)
  const updated = entries.map(entry => entry.operationId === operationId ? { ...entry, ...update, updatedAt: new Date().toISOString() } : entry)
  await writeQueue(userId, updated)
  return updated.find(entry => entry.operationId === operationId)
}

export async function replaceQueuedInspectionPhotos(userId: string, operationId: string, selectedPhotos: UploadedAttachment[]) {
  const directory = queueDirectory()
  ensureDirectory(directory)
  const entries = await readInspectionQueue(userId)
  const entry = entries.find(item => item.operationId === operationId)
  if (!entry) return
  const previous = new Map(entry.photos.map(photo => [photo.localId, photo]))
  const next: QueuedInspection['photos'] = []
  for (const photo of selectedPhotos) {
    const id = (photo as UploadedAttachment & { localId?: string }).localId
    const saved = id ? previous.get(id) : undefined
    if (saved && id) { next.push(saved); previous.delete(id); continue }
    const localId = Crypto.randomUUID()
    const source = new File(photo.uri)
    const name = ('name' in photo ? photo.name : photo.fileName) || `photo-${localId}.jpg`
    const destination = new File(directory, `${operationId}-${localId}-${name.replace(/[^a-zA-Z0-9._-]/g, '_')}`)
    source.copy(destination)
    next.push({ localId, uri: destination.uri, name, mimeType: photo.mimeType || 'image/jpeg', fileSize: (photo as unknown as { fileSize?: number; size?: number }).fileSize ?? (photo as unknown as { size?: number }).size ?? 0, captureSource: photo.captureSource || 'gallery', capturedAt: photo.capturedAt, latitude: photo.latitude, longitude: photo.longitude, locationStatus: photo.locationStatus || 'unavailable', uploaded: false })
  }
  for (const removed of previous.values()) {
    const file = new File(removed.uri)
    if (file.exists) file.delete()
  }
  await writeQueue(userId, entries.map(item => item.operationId === operationId ? { ...item, photos: next, updatedAt: new Date().toISOString() } : item))
}

export async function confirmQueueItemSynced(userId: string, operationId: string) {
  const entries = await readInspectionQueue(userId)
  const completed = entries.find(entry => entry.operationId === operationId)
  if (!completed) return
  const remaining = entries.filter(entry => entry.operationId !== operationId)
  await writeQueue(userId, remaining)
  for (const photo of completed.photos) {
    const file = new File(photo.uri)
    if (file.exists) file.delete()
  }
}
