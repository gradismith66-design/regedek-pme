import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearUserOfflineData,
  claimOperationForSync,
  createOperation,
  deleteDossier,
  finishOperationSync,
  getDossier,
  getOfflineSummary,
  listDossiers,
  listDocuments,
  listOperationFiles,
  listOperations,
  markOperationSyncFailed,
  purgePrivateOfflineData,
  quarantineUserOfflineOperations,
  releaseQuarantinedOfflineOperations,
  saveDocument,
  saveDossier,
} from './offlineStore.js'

const userIds = new Set()

afterEach(async () => {
  await Promise.all([...userIds].map(userId => clearUserOfflineData(userId)))
  userIds.clear()
  vi.unstubAllGlobals()
})

describe('offline store', () => {
  it('stores report drafts and attachments locally without network while offline', async () => {
    const userId = 'agent-test-offline-report'
    userIds.add(userId)
    const fetchMock = vi.fn()
    vi.stubGlobal('navigator', { onLine: false })
    vi.stubGlobal('fetch', fetchMock)

    const operation = await createOperation({
      userId,
      pmeId: 'pme-offline-report',
      type: 'visit_report_draft',
      data: {
        observations: 'Rapport enregistré hors connexion',
        result: 'CONFORME',
        inspectorName: 'Agent fictif',
        inspectionDate: '2026-11-27',
      },
      files: [new File(['photo fictive'], 'inspection.png', { type: 'image/png' })],
    })

    expect(navigator.onLine).toBe(false)
    expect(operation).toMatchObject({
      status: 'pending',
      data: { result: 'CONFORME', inspectorName: 'Agent fictif' },
    })
    expect((await listOperationFiles(userId, operation.id))).toHaveLength(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('persists user-scoped records while isolating accounts and limiting cached fields', async () => {
    const firstUser = 'agent-test-a'
    const secondUser = 'agent-test-b'
    userIds.add(firstUser)
    userIds.add(secondUser)
    const pme = {
      id: 'pme-test-1',
      nom: 'PME de test',
      type: 'Transport',
      tel: '+243000000000',
      adresse: 'Adresse de test',
      communes: 'Commune de test',
      authorization_status: 'EN_ATTENTE_INSPECTION',
      dossier_status: 'DOSSIER_COMPLET',
      email: 'must-not-be-cached@example.test',
    }

    await saveDossier({ userId: firstUser, pme })
    await saveDossier({ userId: secondUser, pme: { ...pme, id: 'pme-test-2', nom: 'Autre PME' } })
    await saveDocument({
      userId: firstUser,
      pmeId: pme.id,
      document: { id: 'doc-test-1', name: 'document-test.pdf' },
      blob: new Blob(['private test document'], { type: 'application/pdf' }),
    })

    const photo = new File(['private test image'], 'photo-test.png', { type: 'image/png' })
    const operation = await createOperation({
      userId: firstUser,
      pmeId: pme.id,
      type: 'visit_observation',
      data: {
        observations: 'Observation de test',
        visitedAt: '2026-11-27T10:00:00.000Z',
        inspectionDate: '2026-11-27',
        pmeName: pme.nom,
      },
      files: [photo],
    })

    expect(operation.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
    expect(operation.createdBy).toBe(firstUser)
    expect(operation.status).toBe('pending')
    expect(operation.attemptCount).toBe(0)
    expect(operation.data.inspectionDate).toBe('2026-11-27')
    expect((await listDossiers(firstUser))).toHaveLength(1)
    expect((await listDossiers(firstUser))[0].data.email).toBeUndefined()
    expect((await listDossiers(secondUser))).toHaveLength(1)

    const restartedStore = await import('./offlineStore.js?simulated-restart=1')
    expect((await restartedStore.getDossier(firstUser, pme.id)).data.nom).toBe(pme.nom)
    expect((await restartedStore.listOperations(firstUser))[0].id).toBe(operation.id)
    expect((await restartedStore.listOperationFiles(firstUser, operation.id))[0].blob.type).toBe('image/png')
    expect((await restartedStore.listDocuments(firstUser, pme.id))[0].blob.type).toBe('application/pdf')

    expect(await getOfflineSummary(firstUser)).toMatchObject({ dossiers: 1, operations: 1, photos: 1 })
    await deleteDossier(firstUser, pme.id)
    expect(await getDossier(firstUser, pme.id)).toBeUndefined()
    expect(await listOperations(firstUser)).toHaveLength(1)
    expect(await listOperationFiles(firstUser, operation.id)).toHaveLength(1)

    await clearUserOfflineData(firstUser)
    expect(await listDossiers(firstUser)).toEqual([])
    expect(await listOperations(firstUser)).toEqual([])
    expect((await listDossiers(secondUser))[0].data.nom).toBe('Autre PME')
  })

  it('compresses large supported photos before storing them locally', async () => {
    const userId = 'agent-test-compression'
    userIds.add(userId)
    const originalCreateImageBitmap = globalThis.createImageBitmap
    const originalOffscreenCanvas = globalThis.OffscreenCanvas
    let canvasDimensions
    globalThis.createImageBitmap = vi.fn(async () => ({ width: 4000, height: 3000, close: vi.fn() }))
    globalThis.OffscreenCanvas = class {
      constructor(width, height) { canvasDimensions = { width, height } }
      getContext() { return { drawImage: vi.fn() } }
      async convertToBlob() { return new Blob(['compressed-image'], { type: 'image/jpeg' }) }
    }

    try {
      const photo = new File([new Uint8Array(600 * 1024)], 'large-photo.jpg', { type: 'image/jpeg' })
      const operation = await createOperation({
        userId,
        pmeId: 'pme-compression',
        type: 'visit_observation',
        data: { observations: 'Test compression photo' },
        files: [photo],
      })

      const [storedPhoto] = await listOperationFiles(userId, operation.id)
      expect(canvasDimensions).toEqual({ width: 1600, height: 1200 })
      expect(storedPhoto.mimeType).toBe('image/jpeg')
      expect(storedPhoto.size).toBeLessThan(photo.size)
    } finally {
      if (originalCreateImageBitmap === undefined) delete globalThis.createImageBitmap
      else globalThis.createImageBitmap = originalCreateImageBitmap
      if (originalOffscreenCanvas === undefined) delete globalThis.OffscreenCanvas
      else globalThis.OffscreenCanvas = originalOffscreenCanvas
    }
  })

  it('purges private snapshots but preserves and quarantines unsynced operations and photos', async () => {
    const userId = 'agent-test-quarantine'
    userIds.add(userId)
    await saveDossier({ userId, pme: { id: 'pme-quarantine', nom: 'PME privée' } })
    await saveDocument({
      userId,
      pmeId: 'pme-quarantine',
      document: { id: 'private-document', name: 'private.pdf' },
      blob: new Blob(['private'], { type: 'application/pdf' }),
    })
    const operation = await createOperation({
      userId,
      pmeId: 'pme-quarantine',
      type: 'visit_report_draft',
      data: { observations: 'À conserver', result: 'CONFORME' },
      files: [new File(['photo'], 'photo.png', { type: 'image/png' })],
    })

    await purgePrivateOfflineData(userId)
    expect(await listDossiers(userId)).toEqual([])
    expect(await listDocuments(userId, 'pme-quarantine')).toEqual([])
    expect(await listOperations(userId)).toMatchObject([{ id: operation.id, status: 'pending' }])
    expect(await listOperationFiles(userId, operation.id)).toHaveLength(1)

    await quarantineUserOfflineOperations(userId)
    expect(await listOperations(userId)).toMatchObject([{ id: operation.id, status: 'quarantined' }])
    expect(await claimOperationForSync(userId, operation.id)).toBeNull()
    await releaseQuarantinedOfflineOperations(userId)
    expect(await listOperations(userId)).toMatchObject([{ id: operation.id, status: 'pending' }])
    expect(await listOperationFiles(userId, operation.id)).toHaveLength(1)
  })

  it('rejects invalid operations, disallowed files, and invalid cached documents', async () => {
    const userId = 'agent-test-validation'
    userIds.add(userId)
    await expect(createOperation({
      userId,
      pmeId: 'pme-test',
      type: 'unknown',
      data: { observations: 'test' },
    })).rejects.toThrow('informations')
    await expect(createOperation({
      userId,
      pmeId: 'pme-test',
      type: 'visit_observation',
      data: { observations: '   ' },
    })).rejects.toThrow('observations')
    await expect(createOperation({
      userId,
      pmeId: 'pme-test',
      type: 'visit_observation',
      data: { observations: 'test' },
      files: [new File(['bad'], 'bad.txt', { type: 'text/plain' })],
    })).rejects.toThrow('Format non autorisé')
    await expect(saveDocument({
      userId,
      pmeId: 'pme-test',
      document: { id: 'doc-test' },
      blob: new Blob(['not a document'], { type: 'text/plain' }),
    })).rejects.toThrow('Format non autorisé')
  })

  it('reports IndexedDB unavailability explicitly instead of pretending storage succeeded', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
    try {
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined })
      await expect(createOperation({
        userId: 'agent-test-no-indexeddb',
        pmeId: 'pme-test',
        type: 'visit_observation',
        data: { observations: 'Test sans IndexedDB' },
      })).rejects.toThrow('IndexedDB n’est pas disponible')
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor)
      else delete globalThis.indexedDB
    }
  })

  it('surfaces browser storage quota errors to the caller', async () => {
    const userId = 'agent-test-quota'
    userIds.add(userId)
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
      throw new DOMException('Storage quota exceeded.', 'QuotaExceededError')
    })

    await expect(createOperation({
      userId,
      pmeId: 'pme-quota-test',
      type: 'visit_observation',
      data: { observations: 'Test quota IndexedDB' },
    }))
      .rejects.toMatchObject({ name: 'QuotaExceededError' })
    put.mockRestore()
  })

  it('claims each operation once and only marks it synced after server confirmation', async () => {
    const userId = 'agent-test-sync-state'
    userIds.add(userId)
    const operation = await createOperation({
      userId,
      pmeId: 'pme-sync-test',
      type: 'visit_report_draft',
      data: { observations: 'Compte rendu de test', result: 'CONFORME' },
    })

    const claimed = await claimOperationForSync(userId, operation.id)
    expect(claimed).toMatchObject({ status: 'syncing', attemptCount: 1 })
    expect(await claimOperationForSync(userId, operation.id)).toBeNull()
    await markOperationSyncFailed(userId, operation.id, 'failed', 'La synchronisation a été interrompue.')
    expect((await listOperations(userId))[0].status).toBe('failed')

    const retry = await claimOperationForSync(userId, operation.id)
    expect(retry.attemptCount).toBe(2)
    await finishOperationSync(userId, operation.id, 123)
    expect((await listOperations(userId))[0]).toMatchObject({ status: 'synced', remoteReportId: 123 })
    expect((await getOfflineSummary(userId)).lastSuccessfulSyncAt).toBeTruthy()
  })
})
