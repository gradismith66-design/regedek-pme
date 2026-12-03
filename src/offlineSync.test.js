import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearUserOfflineData,
  createOperation,
  listOperationFiles,
  listOperations,
  quarantineUserOfflineOperations,
} from './offlineStore.js'
import { syncPendingOfflineOperations } from './offlineSync.js'

const userIds = new Set()
const TEST_USER = 'agent-sync-test'

function createSupabaseMock({
  user = { id: TEST_USER },
  permissions = ['inspection.create'],
  reportRpc = vi.fn(async (_name, args) => ({ data: { id: 42, client_operation_id: args.p_operation_id }, error: null })),
  attachmentRpc = vi.fn(async () => ({ data: { id: 77 }, error: null })),
  upload = vi.fn(async () => ({ data: { path: 'test' }, error: null })),
  permissionError = null,
  authError = null,
} = {}) {
  const rpc = vi.fn(async (name, args) => {
    if (name === 'my_permissions') return { data: permissions, error: permissionError }
    if (name === 'sync_offline_inspection_report') return reportRpc(name, args)
    if (name === 'register_offline_inspection_attachment') return attachmentRpc(name, args)
    throw new Error(`Unexpected RPC in mock: ${name}`)
  })

  return {
    auth: { getUser: vi.fn(async () => ({ data: { user }, error: authError })) },
    rpc,
    storage: {
      from: vi.fn(() => ({ upload })),
    },
    mocks: { reportRpc, attachmentRpc, upload },
  }
}

async function createDraft(userId = TEST_USER, options = {}) {
  userIds.add(userId)
  return createOperation({
    userId,
    pmeId: 'pme-sync-test',
    type: 'visit_report_draft',
    data: {
      observations: 'Compte rendu de test',
      result: 'CONFORME',
      inspectorName: 'Agent de test',
      inspectionDate: '2026-11-27',
      appointmentId: 55,
    },
    ...options,
  })
}

afterEach(async () => {
  await Promise.all([...userIds].map(userId => clearUserOfflineData(userId)))
  userIds.clear()
  vi.unstubAllGlobals()
})

describe('offline sync client', () => {
  it('resumes a report after a lost response without creating a duplicate', async () => {
    const operation = await createDraft()
    const acceptedReports = new Map()
    let insertCount = 0
    let loseFirstResponse = true
    const client = createSupabaseMock({
      reportRpc: vi.fn(async (_name, args) => {
        let report = acceptedReports.get(args.p_operation_id)
        if (!report) {
          report = { id: 42, client_operation_id: args.p_operation_id }
          acceptedReports.set(args.p_operation_id, report)
          insertCount += 1
        }
        if (loseFirstResponse) {
          loseFirstResponse = false
          return { data: null, error: { code: 'FETCH_ERROR', message: 'Network response lost after server commit.' } }
        }
        return { data: report, error: null }
      }),
    })

    const firstAttempt = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })
    expect(firstAttempt[0]).toMatchObject({ operationId: operation.id, status: 'failed' })
    expect((await listOperations(TEST_USER))[0].status).toBe('failed')

    const resumedAttempt = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })
    expect(resumedAttempt[0]).toMatchObject({ operationId: operation.id, status: 'synced' })
    expect(client.mocks.reportRpc).toHaveBeenCalledTimes(2)
    expect(insertCount).toBe(1)
    expect((await listOperations(TEST_USER))[0]).toMatchObject({ status: 'synced', remoteReportId: 42 })

    expect(await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })).toEqual([])
    expect(client.mocks.reportRpc).toHaveBeenCalledTimes(2)
  })

  it('refuses to sync without an active matching session', async () => {
    const operation = await createDraft()
    const client = createSupabaseMock({ user: null })

    const [result] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })

    expect(result).toMatchObject({ operationId: operation.id, status: 'conflict' })
    expect(result.message).toMatch(/session/i)
    expect(client.rpc).not.toHaveBeenCalledWith('sync_offline_inspection_report', expect.anything())
  })

  it('does not contact Supabase when the browser is offline', async () => {
    await createDraft()
    const client = createSupabaseMock()
    vi.stubGlobal('navigator', { onLine: false })

    await expect(syncPendingOfflineOperations({ supabase: client, userId: TEST_USER }))
      .rejects.toMatchObject({ code: 'OFFLINE' })

    expect(client.auth.getUser).not.toHaveBeenCalled()
    expect(client.rpc).not.toHaveBeenCalled()
    expect(client.mocks.upload).not.toHaveBeenCalled()
  })

  it('does not send a report when Supabase reports an expired session', async () => {
    const operation = await createDraft()
    const client = createSupabaseMock({
      authError: Object.assign(new Error('Auth session missing.'), {
        name: 'AuthSessionMissingError',
        code: 'session_not_found',
        status: 401,
      }),
    })

    const [result] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })

    expect(result).toMatchObject({ operationId: operation.id, status: 'conflict' })
    expect(result.message).toMatch(/session.*expir|expir.*session/i)
    expect(client.rpc).not.toHaveBeenCalledWith('sync_offline_inspection_report', expect.anything())
    expect(client.rpc).not.toHaveBeenCalledWith('my_permissions', expect.anything())
  })

  it('rechecks report permission before calling the server mutation', async () => {
    const operation = await createDraft()
    const client = createSupabaseMock({ permissions: ['pme.read'] })

    const [result] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })

    expect(result).toMatchObject({ operationId: operation.id, status: 'conflict' })
    expect(client.rpc).not.toHaveBeenCalledWith('sync_offline_inspection_report', expect.anything())
  })

  it('refuses synchronization when the active server permissions no longer allow inspection creation', async () => {
    const operation = await createDraft()
    const client = createSupabaseMock({ permissions: [] })

    const [result] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })

    expect(result).toMatchObject({
      operationId: operation.id,
      status: 'conflict',
      authorizationDenied: true,
    })
    expect(result.message).toMatch(/permission/i)
    expect(client.rpc).toHaveBeenCalledWith('my_permissions')
    expect(client.rpc).not.toHaveBeenCalledWith('sync_offline_inspection_report', expect.anything())
  })

  it('surfaces a server-side refusal when the PME assignment was revoked', async () => {
    const operation = await createDraft()
    const client = createSupabaseMock({
      reportRpc: vi.fn(async () => ({
        data: null,
        error: Object.assign(
          new Error('La PME n’existe plus, est archivée, n’est plus attribuée ou n’est plus en attente d’inspection.'),
          { code: '40001' },
        ),
      })),
    })

    const [result] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })

    expect(result).toMatchObject({
      operationId: operation.id,
      status: 'conflict',
      authorizationDenied: true,
    })
    expect(result.message).toMatch(/n’est plus attribuée/i)
    expect(client.mocks.reportRpc).toHaveBeenCalledTimes(1)
  })

  it('does not treat inspection.create as permission to add inspection attachments', async () => {
    const operation = await createDraft(TEST_USER, {
      files: [new File(['test attachment'], 'inspection.png', { type: 'image/png' })],
    })
    const client = createSupabaseMock({ permissions: ['inspection.create'] })

    const [result] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })

    expect(result).toMatchObject({ operationId: operation.id, status: 'conflict' })
    expect(client.rpc).not.toHaveBeenCalledWith('sync_offline_inspection_report', expect.anything())
    expect(client.mocks.upload).not.toHaveBeenCalled()
  })

  it('keeps free-form observations local instead of submitting an official report', async () => {
    const operation = await createOperation({
      userId: TEST_USER,
      pmeId: 'pme-sync-test',
      type: 'visit_observation',
      data: { observations: 'Observation sans compte rendu officiel' },
    })
    userIds.add(TEST_USER)
    const client = createSupabaseMock()

    const [result] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })

    expect(result).toMatchObject({ operationId: operation.id, status: 'conflict' })
    expect(result.message).toMatch(/reste locale/)
    expect(client.auth.getUser).not.toHaveBeenCalled()
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it('uploads and registers attachments only after separate permissions are verified', async () => {
    const operation = await createDraft(TEST_USER, {
      files: [new File(['test attachment'], 'inspection.png', { type: 'image/png' })],
    })

    const client = createSupabaseMock({
      permissions: ['inspection.create', 'inspection.schedule'],
      attachmentRpc: vi.fn()
        .mockResolvedValueOnce({ data: null, error: { code: 'P0002', message: 'Upload the file first.' } })
        .mockResolvedValueOnce({ data: { id: 77 }, error: null }),
    })

    const [result] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })

    expect(result).toMatchObject({ operationId: operation.id, status: 'synced' })
    expect(client.mocks.upload).toHaveBeenCalledTimes(1)
    expect(client.mocks.attachmentRpc).toHaveBeenCalledTimes(2)
    expect(client.mocks.reportRpc.mock.calls[0][1].p_appointment_id).toBe(55)
    expect(client.mocks.attachmentRpc.mock.calls[0][1].p_storage_path).toMatch(
      new RegExp(`^offline/${TEST_USER}/${operation.id}/`),
    )
  })

  it('records an uploaded but unregistered file and retries registration without re-uploading', async () => {
    const operation = await createDraft(TEST_USER, {
      files: [new File(['test attachment'], 'inspection.png', { type: 'image/png' })],
    })
    const client = createSupabaseMock({
      permissions: ['inspection.create', 'inspection.schedule'],
      attachmentRpc: vi.fn()
        .mockResolvedValueOnce({ data: null, error: { code: 'P0002', message: 'Upload the file first.' } })
        .mockResolvedValueOnce({ data: null, error: { code: '500', message: 'Metadata registration temporarily failed.' } })
        .mockResolvedValueOnce({ data: null, error: { code: 'P0002', message: 'Upload the file first.' } })
        .mockResolvedValueOnce({ data: { id: 77 }, error: null }),
    })

    const [firstResult] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })
    expect(firstResult).toMatchObject({ status: 'failed', potentialOrphan: true })
    expect((await listOperationFiles(TEST_USER, operation.id))[0]).toMatchObject({
      uploadStatus: 'uploaded_unregistered',
      storagePath: expect.stringMatching(new RegExp(`^offline/${TEST_USER}/${operation.id}/`)),
    })

    const [retryResult] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })
    expect(retryResult).toMatchObject({ status: 'synced' })
    expect(client.mocks.upload).toHaveBeenCalledTimes(1)
  })

  it('does not send quarantined operations before reauthentication', async () => {
    const operation = await createDraft()
    await quarantineUserOfflineOperations(TEST_USER)
    const client = createSupabaseMock()

    expect(await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })).toEqual([])
    expect((await listOperations(TEST_USER))[0]).toMatchObject({ id: operation.id, status: 'quarantined' })
    expect(client.auth.getUser).not.toHaveBeenCalled()
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it('does not upload a file when the server rejects its inspection scope', async () => {
    const operation = await createDraft(TEST_USER, {
      files: [new File(['test attachment'], 'inspection.png', { type: 'image/png' })],
    })
    const client = createSupabaseMock({
      permissions: ['inspection.create', 'inspection.schedule'],
      attachmentRpc: vi.fn(async () => ({
        data: null,
        error: Object.assign(new Error('Attachment is outside the authorized scope.'), { code: '42501' }),
      })),
    })

    const [result] = await syncPendingOfflineOperations({ supabase: client, userId: TEST_USER })

    expect(result).toMatchObject({ status: 'conflict', authorizationDenied: true })
    expect(result.message).toMatch(/outside the authorized scope/i)
    expect(client.mocks.attachmentRpc).toHaveBeenCalledTimes(1)
    expect(client.mocks.upload).not.toHaveBeenCalled()
  })
})
