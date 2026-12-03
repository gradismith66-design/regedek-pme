const DATABASE_NAME = 'regedek-field-offline'
const DATABASE_VERSION = 3
const IMAGE_MAX_BYTES = 5 * 1024 * 1024
const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024
const SYNC_STALE_AFTER_MS = 5 * 60 * 1000
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const ALLOWED_FILE_TYPES = new Set([...ALLOWED_IMAGE_TYPES, 'application/pdf'])

let databasePromise

function openDatabase() {
  if (!globalThis.indexedDB) {
    return Promise.reject(new Error('Le stockage local IndexedDB n’est pas disponible dans ce navigateur.'))
  }
  if (databasePromise) return databasePromise

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
    request.onupgradeneeded = event => {
      const database = request.result
      if (!database.objectStoreNames.contains('access')) database.createObjectStore('access', { keyPath: 'userId' })
      if (!database.objectStoreNames.contains('dossiers')) {
        const store = database.createObjectStore('dossiers', { keyPath: 'key' })
        store.createIndex('userId', 'userId')
      }
      if (!database.objectStoreNames.contains('operations')) {
        const store = database.createObjectStore('operations', { keyPath: 'id' })
        store.createIndex('userId', 'userId')
      }
      if (!database.objectStoreNames.contains('files')) {
        const store = database.createObjectStore('files', { keyPath: 'id' })
        store.createIndex('userId', 'userId')
        store.createIndex('operationId', 'operationId')
        store.createIndex('pmeKey', 'pmeKey')
      }
      if (!database.objectStoreNames.contains('meta')) database.createObjectStore('meta', { keyPath: 'userId' })
      if (event.oldVersion < 2) request.transaction.objectStore('access').clear()
      if (event.oldVersion < 3) {
        request.transaction.objectStore('dossiers').clear()
        const files = request.transaction.objectStore('files')
        const cursorRequest = files.openCursor()
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result
          if (!cursor) return
          if (cursor.value.kind === 'document') cursor.delete()
          cursor.continue()
        }
      }
    }
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => {
        database.close()
        databasePromise = undefined
      }
      resolve(database)
    }
    request.onerror = () => {
      databasePromise = undefined
      reject(request.error || new Error('Impossible d’ouvrir le stockage local IndexedDB.'))
    }
    request.onblocked = () => {
      databasePromise = undefined
      reject(new Error('Le stockage local est bloqué par un autre onglet REGEDEK. Fermez les autres onglets puis réessayez.'))
    }
  })

  return databasePromise
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error || new Error('La transaction IndexedDB a été annulée.'))
    transaction.onerror = () => reject(transaction.error || new Error('La transaction IndexedDB a échoué.'))
  })
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('La requête IndexedDB a échoué.'))
  })
}

async function transact(storeNames, mode, action) {
  const database = await openDatabase()
  const transaction = database.transaction(storeNames, mode)
  const done = transactionDone(transaction)
  try {
    const result = await action(transaction)
    await done
    return result
  } catch (error) {
    try { transaction.abort() } catch {}
    await done.catch(() => {})
    throw error
  }
}

const userIndex = (transaction, storeName, userId) =>
  requestResult(transaction.objectStore(storeName).index('userId').getAll(userId))

const pmeKey = (userId, pmeId) => `${userId}:${pmeId}`

function makeId() {
  if (!globalThis.crypto?.getRandomValues) throw new Error('La création sécurisée d’identifiants UUID n’est pas disponible.')
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export async function saveDossier({ userId, pme }) {
  if (!userId || !pme?.id) throw new Error('Le compte agent ou la fiche PME à télécharger est invalide.')
  const allowedFields = [
    'id', 'nom', 'type', 'tel', 'adresse', 'communes', 'quartiers', 'contact', 'fonction',
    'dossier_status', 'dossier_observations', 'authorization_status', 'authorization_reference',
    'authorization_expiry_date', 'authorization_observations', 'num_aut', 'exp_aut',
  ]
  const record = {
    key: pmeKey(userId, pme.id),
    userId,
    pmeId: pme.id,
    savedAt: new Date().toISOString(),
    data: Object.fromEntries(allowedFields.filter(field => pme[field] !== undefined).map(field => [field, pme[field]])),
  }
  await transact(['dossiers', 'meta'], 'readwrite', transaction => {
    transaction.objectStore('dossiers').put(record)
    transaction.objectStore('meta').put({ userId, lastSavedAt: record.savedAt })
  })
  return record
}

export async function getDossier(userId, pmeId) {
  if (!userId || !pmeId) return null
  return transact(['dossiers'], 'readonly', transaction =>
    requestResult(transaction.objectStore('dossiers').get(pmeKey(userId, pmeId))),
  )
}

export async function listDossiers(userId) {
  if (!userId) return []
  const records = await transact(['dossiers'], 'readonly', transaction => userIndex(transaction, 'dossiers', userId))
  return records.sort((left, right) => right.savedAt.localeCompare(left.savedAt))
}

export async function deleteDossier(userId, pmeId) {
  if (!userId || !pmeId) throw new Error('Le compte agent ou la fiche PME à supprimer est invalide.')
  await transact(['dossiers', 'files'], 'readwrite', async transaction => {
    transaction.objectStore('dossiers').delete(pmeKey(userId, pmeId))
    const files = await requestResult(transaction.objectStore('files').index('pmeKey').getAll(pmeKey(userId, pmeId)))
    for (const file of files) {
      if (file.userId === userId && file.kind === 'document') transaction.objectStore('files').delete(file.id)
    }
  })
}

export async function saveDocument({ userId, pmeId, document, blob }) {
  if (!userId || !pmeId || !document?.id || !(blob instanceof Blob)) {
    throw new Error('Le document sélectionné est invalide.')
  }
  const type = blob.type || document.mimeType
  if (!ALLOWED_FILE_TYPES.has(type)) throw new Error('Format non autorisé. Formats acceptés : JPEG, PNG, WebP ou PDF.')
  if (blob.size > ATTACHMENT_MAX_BYTES) throw new Error('Le document dépasse la limite de 10 Mo.')
  const record = {
    id: `${userId}:${pmeId}:${document.id}`,
    userId,
    pmeId,
    pmeKey: pmeKey(userId, pmeId),
    kind: 'document',
    name: document.name || 'Document terrain',
    mimeType: type,
    size: blob.size,
    blob,
    savedAt: new Date().toISOString(),
  }
  await transact(['files'], 'readwrite', transaction => transaction.objectStore('files').put(record))
  return record
}

export async function listDocuments(userId, pmeId) {
  if (!userId || !pmeId) return []
  const records = await transact(['files'], 'readonly', transaction =>
    requestResult(transaction.objectStore('files').index('pmeKey').getAll(pmeKey(userId, pmeId))),
  )
  return records.filter(record => record.userId === userId && record.kind === 'document')
}

export async function createOperation({ userId, pmeId, type, data, files = [], existingId }) {
  if (!userId || !pmeId || !['visit_observation', 'visit_report_draft'].includes(type)) {
    throw new Error('Les informations de l’observation terrain sont invalides.')
  }
  if (!data?.observations?.trim()) throw new Error('Ajoutez les observations avant d’enregistrer le brouillon.')
  if (files.length > 8) throw new Error('Huit fichiers au maximum peuvent être joints à une observation.')
  const checkedFiles = []
  let totalSize = 0
  for (const file of files) {
    if (!ALLOWED_FILE_TYPES.has(file.type)) throw new Error(`Format non autorisé pour ${file.name}. Formats acceptés : JPEG, PNG, WebP ou PDF.`)
    if (file.size > ATTACHMENT_MAX_BYTES) throw new Error(`${file.name} dépasse la limite de 10 Mo.`)
    const blob = await prepareAttachment(file)
    totalSize += blob.size
    if (totalSize > 25 * 1024 * 1024) throw new Error('Les pièces jointes d’une opération ne peuvent pas dépasser 25 Mo au total.')
    checkedFiles.push({ file, blob })
  }

  const now = new Date().toISOString()
  const id = existingId || makeId()
  const operation = {
    id,
    userId,
    createdBy: userId,
    pmeId,
    type,
    createdAt: now,
    updatedAt: now,
    data: {
      observations: data.observations.trim(),
      visitedAt: data.visitedAt || now,
      inspectionDate: data.inspectionDate || null,
      appointmentId: data.appointmentId || null,
      result: data.result || 'OBSERVATION',
      gps: data.gps || null,
      inspectorName: data.inspectorName || '',
      pmeName: data.pmeName || '',
    },
    status: 'pending',
    attemptCount: 0,
    lastError: null,
  }

  await transact(['operations', 'files'], 'readwrite', async transaction => {
    const operations = transaction.objectStore('operations')
    if (existingId) {
      const existing = await requestResult(operations.get(existingId))
      if (!existing || existing.userId !== userId || existing.status !== 'pending') {
        throw new Error('Ce brouillon n’est plus disponible pour modification.')
      }
      operation.createdAt = existing.createdAt
    }
    operations.put(operation)
    const fileStore = transaction.objectStore('files')
    if (existingId) {
      const oldFiles = await requestResult(fileStore.index('operationId').getAll(existingId))
      for (const file of oldFiles) {
        if (file.userId === userId && file.kind === 'photo') fileStore.delete(file.id)
      }
    }
    for (const { file, blob } of checkedFiles) {
      fileStore.put({
        id: makeId(),
        userId,
        pmeId,
        pmeKey: pmeKey(userId, pmeId),
        operationId: id,
        kind: 'photo',
        name: file.name,
        mimeType: blob.type || file.type,
        size: blob.size,
        blob,
        savedAt: now,
        uploadStatus: 'pending',
      })
    }
  })
  return operation
}

async function prepareAttachment(file) {
  if (!file.type.startsWith('image/')) {
    if (file.size > ATTACHMENT_MAX_BYTES) throw new Error(`${file.name} dépasse la limite de 10 Mo.`)
    return file
  }
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) throw new Error(`Format image non autorisé pour ${file.name}. Utilisez JPEG, PNG ou WebP.`)
  if (file.size <= 500 * 1024) return file
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    if (file.size <= IMAGE_MAX_BYTES) return file
    throw new Error(`La photo ${file.name} dépasse 5 Mo et ne peut pas être compressée dans ce navigateur.`)
  }
  const bitmap = await createImageBitmap(file)
  try {
    if (file.size <= IMAGE_MAX_BYTES && Math.max(bitmap.width, bitmap.height) <= 1600) return file
    const ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * ratio), Math.round(bitmap.height * ratio))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Impossible de préparer la compression de la photo.')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const compressed = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 })
    if (compressed.size > IMAGE_MAX_BYTES) throw new Error(`La photo ${file.name} dépasse encore 5 Mo après compression.`)
    return compressed
  } finally {
    bitmap.close()
  }
}

export async function listOperations(userId) {
  if (!userId) return []
  const records = await transact(['operations'], 'readonly', transaction => userIndex(transaction, 'operations', userId))
  return records.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

export async function listOperationFiles(userId, operationId) {
  if (!userId || !operationId) return []
  const records = await transact(['files'], 'readonly', transaction =>
    requestResult(transaction.objectStore('files').index('operationId').getAll(operationId)),
  )
  return records.filter(record => record.userId === userId && record.kind === 'photo')
}

export async function claimOperationForSync(userId, operationId) {
  if (!userId || !operationId) throw new Error('Le compte agent ou l’opération à synchroniser est invalide.')
  return transact(['operations'], 'readwrite', async transaction => {
    const store = transaction.objectStore('operations')
    const operation = await requestResult(store.get(operationId))
    if (!operation || operation.userId !== userId || !['pending', 'failed'].includes(operation.status)) return null
    operation.status = 'syncing'
    operation.attemptCount += 1
    operation.syncStartedAt = new Date().toISOString()
    operation.updatedAt = operation.syncStartedAt
    operation.lastError = null
    store.put(operation)
    return operation
  })
}

export async function saveOperationReportId(userId, operationId, reportId) {
  if (!userId || !operationId || !reportId) throw new Error('La confirmation du compte rendu est invalide.')
  await transact(['operations'], 'readwrite', async transaction => {
    const store = transaction.objectStore('operations')
    const operation = await requestResult(store.get(operationId))
    if (!operation || operation.userId !== userId || operation.status !== 'syncing') {
      throw new Error('Cette opération n’est plus en cours de synchronisation.')
    }
    operation.remoteReportId = reportId
    operation.updatedAt = new Date().toISOString()
    store.put(operation)
  })
}

export async function markOperationFileUploaded(userId, operationId, fileId, storagePath) {
  if (!userId || !operationId || !fileId || !storagePath) throw new Error('La pièce jointe à confirmer est invalide.')
  await transact(['files'], 'readwrite', async transaction => {
    const store = transaction.objectStore('files')
    const file = await requestResult(store.get(fileId))
    if (!file || file.userId !== userId || file.operationId !== operationId || file.kind !== 'photo') {
      throw new Error('La pièce jointe locale n’appartient pas à cette opération.')
    }
    file.uploadStatus = 'uploaded_unregistered'
    file.storagePath = storagePath
    file.uploadedAt = new Date().toISOString()
    store.put(file)
  })
}

export async function markOperationFileUploadStarted(userId, operationId, fileId, storagePath) {
  if (!userId || !operationId || !fileId || !storagePath) throw new Error('Le suivi du téléversement est invalide.')
  await transact(['files'], 'readwrite', async transaction => {
    const store = transaction.objectStore('files')
    const file = await requestResult(store.get(fileId))
    if (!file || file.userId !== userId || file.operationId !== operationId || file.kind !== 'photo') {
      throw new Error('La pièce jointe locale n’appartient pas à cette opération.')
    }
    file.uploadStatus = 'uploading'
    file.storagePath = storagePath
    store.put(file)
  })
}

export async function markOperationFileRegistered(userId, operationId, fileId) {
  if (!userId || !operationId || !fileId) throw new Error('La pièce jointe enregistrée est invalide.')
  await transact(['files'], 'readwrite', async transaction => {
    const store = transaction.objectStore('files')
    const file = await requestResult(store.get(fileId))
    if (!file || file.userId !== userId || file.operationId !== operationId || file.kind !== 'photo') {
      throw new Error('La pièce jointe locale n’appartient pas à cette opération.')
    }
    file.uploadStatus = 'registered'
    file.registeredAt = new Date().toISOString()
    store.put(file)
  })
}

export async function finishOperationSync(userId, operationId, reportId) {
  if (!userId || !operationId || !reportId) throw new Error('La confirmation de synchronisation est invalide.')
  await transact(['operations', 'files', 'meta'], 'readwrite', async transaction => {
    const operations = transaction.objectStore('operations')
    const operation = await requestResult(operations.get(operationId))
    if (!operation || operation.userId !== userId || operation.status !== 'syncing') {
      throw new Error('Cette opération n’est plus en cours de synchronisation.')
    }
    operation.status = 'synced'
    operation.remoteReportId = reportId
    operation.syncedAt = new Date().toISOString()
    operation.updatedAt = operation.syncedAt
    operation.lastError = null
    operations.put(operation)

    const files = await requestResult(transaction.objectStore('files').index('operationId').getAll(operationId))
    for (const file of files) {
      if (file.userId === userId && file.kind === 'photo') transaction.objectStore('files').delete(file.id)
    }

    transaction.objectStore('meta').put({ userId, lastSuccessfulSyncAt: operation.syncedAt })
  })
}

export async function markOperationSyncFailed(userId, operationId, status, message) {
  if (!userId || !operationId || !['failed', 'conflict'].includes(status)) {
    throw new Error('L’état d’échec de la synchronisation est invalide.')
  }
  await transact(['operations'], 'readwrite', async transaction => {
    const store = transaction.objectStore('operations')
    const operation = await requestResult(store.get(operationId))
    if (!operation || operation.userId !== userId || operation.status !== 'syncing') {
      throw new Error('Cette opération n’est plus en cours de synchronisation.')
    }
    operation.status = status
    operation.lastError = message || 'La synchronisation a échoué.'
    operation.updatedAt = new Date().toISOString()
    operation.syncStartedAt = null
    store.put(operation)
  })
}

export async function recoverInterruptedOperations(userId) {
  if (!userId) return 0
  return transact(['operations'], 'readwrite', async transaction => {
    const store = transaction.objectStore('operations')
    const operations = await userIndex(transaction, 'operations', userId)
    let recovered = 0
    for (const operation of operations) {
      if (operation.userId !== userId || operation.status !== 'syncing') continue
      const startedAt = Date.parse(operation.syncStartedAt || '')
      if (Number.isFinite(startedAt) && Date.now() - startedAt < SYNC_STALE_AFTER_MS) continue
      operation.status = 'failed'
      operation.lastError = 'La synchronisation a été interrompue. Réessayez pour reprendre sans créer de doublon.'
      operation.syncStartedAt = null
      operation.updatedAt = new Date().toISOString()
      store.put(operation)
      recovered += 1
    }
    return recovered
  })
}

export async function deleteOperation(userId, operationId) {
  if (!userId || !operationId) throw new Error('Le compte agent ou l’opération à supprimer est invalide.')
  await transact(['operations', 'files'], 'readwrite', async transaction => {
    const operations = transaction.objectStore('operations')
    const operation = await requestResult(operations.get(operationId))
    if (!operation || operation.userId !== userId || operation.status === 'syncing' || operation.status === 'synced' || operation.remoteReportId) {
      throw new Error('Cette opération ne peut pas être supprimée.')
    }
    operations.delete(operationId)
    const files = await requestResult(transaction.objectStore('files').index('operationId').getAll(operationId))
    for (const file of files) {
      if (file.userId === userId) transaction.objectStore('files').delete(file.id)
    }
  })
}

export async function getOfflineSummary(userId) {
  if (!userId) return { dossiers: 0, operations: 0, photos: 0, errors: 0, quarantined: 0, orphanedUploads: 0, lastSuccessfulSyncAt: null }
  return transact(['dossiers', 'operations', 'files', 'meta'], 'readonly', async transaction => {
    const [dossiers, operations, files, meta] = await Promise.all([
      userIndex(transaction, 'dossiers', userId),
      userIndex(transaction, 'operations', userId),
      userIndex(transaction, 'files', userId),
      requestResult(transaction.objectStore('meta').get(userId)),
    ])
    return {
      dossiers: dossiers.length,
      operations: operations.filter(operation => !['synced'].includes(operation.status)).length,
      photos: files.filter(file => file.userId === userId && file.kind === 'photo' && file.uploadStatus !== 'registered').length,
      errors: operations.filter(operation => ['failed', 'conflict'].includes(operation.status)).length,
      quarantined: operations.filter(operation => operation.status === 'quarantined').length,
      orphanedUploads: files.filter(file => file.userId === userId && file.kind === 'photo' && ['uploading', 'uploaded_unregistered'].includes(file.uploadStatus)).length,
      lastSuccessfulSyncAt: meta?.lastSuccessfulSyncAt || null,
    }
  })
}

export async function purgePrivateOfflineData(userId) {
  if (!userId) return
  await transact(['dossiers', 'files'], 'readwrite', async transaction => {
    const dossiers = await userIndex(transaction, 'dossiers', userId)
    for (const dossier of dossiers) {
      if (dossier.userId === userId) transaction.objectStore('dossiers').delete(dossier.key)
    }
    const files = await userIndex(transaction, 'files', userId)
    for (const file of files) {
      if (file.userId === userId && file.kind === 'document') transaction.objectStore('files').delete(file.id)
    }
  })
}

export async function quarantineUserOfflineOperations(userId) {
  if (!userId) return
  await transact(['operations'], 'readwrite', async transaction => {
    const store = transaction.objectStore('operations')
    const operations = await userIndex(transaction, 'operations', userId)
    for (const operation of operations) {
      if (operation.userId !== userId || ['synced', 'syncing', 'quarantined'].includes(operation.status)) continue
      operation.statusBeforeQuarantine = operation.status
      operation.status = 'quarantined'
      operation.quarantinedAt = new Date().toISOString()
      store.put(operation)
    }
  })
}

export async function releaseQuarantinedOfflineOperations(userId) {
  if (!userId) return
  await transact(['operations'], 'readwrite', async transaction => {
    const store = transaction.objectStore('operations')
    const operations = await userIndex(transaction, 'operations', userId)
    for (const operation of operations) {
      if (operation.userId !== userId || operation.status !== 'quarantined') continue
      operation.status = ['pending', 'failed', 'conflict'].includes(operation.statusBeforeQuarantine)
        ? operation.statusBeforeQuarantine
        : 'pending'
      delete operation.statusBeforeQuarantine
      delete operation.quarantinedAt
      store.put(operation)
    }
  })
}

export async function clearUserOfflineData(userId) {
  if (!userId) return
  await transact(['access', 'dossiers', 'operations', 'files', 'meta'], 'readwrite', async transaction => {
    for (const storeName of ['dossiers', 'operations', 'files']) {
      const store = transaction.objectStore(storeName)
      const records = await userIndex(transaction, storeName, userId)
      for (const record of records) {
        if (record.userId === userId) store.delete(record.key || record.id)
      }
    }
    transaction.objectStore('access').delete(userId)
    transaction.objectStore('meta').delete(userId)
  })
}
