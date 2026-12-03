import {
  claimOperationForSync,
  finishOperationSync,
  listOperationFiles,
  listOperations,
  markOperationFileRegistered,
  markOperationFileUploadStarted,
  markOperationFileUploaded,
  markOperationSyncFailed,
  saveOperationReportId,
} from './offlineStore.js'

const INSPECTION_RESULTS = new Set(['CONFORME', 'CONFORME_AVEC_OBSERVATIONS', 'NON_CONFORME', 'REINSPECTION_REQUISE'])
const SERVER_FILE_TYPES = new Set(['image/jpeg', 'image/png', 'application/pdf'])
const MAX_FILE_SIZE = 10 * 1024 * 1024
const EXPIRED_SESSION_CODES = new Set([
  'bad_jwt',
  'refresh_token_not_found',
  'session_not_found',
  'user_not_found',
])

const errorMessage = error => error?.message || 'Erreur inconnue pendant la synchronisation.'

function isConflict(error) {
  return ['40001', '42501', '22023', 'OFFLINE_OBSERVATION_UNSUPPORTED'].includes(error?.code)
}

function isAuthorizationDenied(error) {
  if (error?.code === '42501') return true
  return error?.code === '40001' && /assign|affect|permission|authoriz|scope|attribu|périmètre/i.test(error.message || '')
}

async function getCurrentPermissions(supabase, expectedUserId) {
  const { data: userResult, error: userError } = await supabase.auth.getUser()
  if (userError) {
    if (userError.status === 401 || userError.name === 'AuthSessionMissingError' || EXPIRED_SESSION_CODES.has(userError.code)) {
      throw Object.assign(new Error('La session a expiré ou doit être renouvelée.'), { code: '42501' })
    }
    throw userError
  }
  if (!userResult?.user || userResult.user.id !== expectedUserId) {
    throw Object.assign(new Error('La session a expiré ou appartient à un autre compte.'), { code: '42501' })
  }

  const { data: permissions, error: permissionError } = await supabase.rpc('my_permissions')
  if (permissionError) throw permissionError
  if (!Array.isArray(permissions) || !permissions.includes('inspection.create')) {
    throw Object.assign(new Error('La permission de créer un compte rendu n’est plus accordée.'), { code: '42501' })
  }
  return permissions
}

async function registerAttachment(supabase, { operation, reportId, userId, attachment }) {
  const mimeType = attachment.mimeType || attachment.blob?.type
  if (!SERVER_FILE_TYPES.has(mimeType)) {
    throw Object.assign(new Error(`${attachment.name} n’est pas dans un format accepté par le stockage d’inspection.`), { code: '22023' })
  }
  if (!attachment.blob || attachment.size < 1 || attachment.size > MAX_FILE_SIZE) {
    throw Object.assign(new Error(`${attachment.name} est vide ou dépasse la limite de 10 Mo.`), { code: '22023' })
  }

  const storagePath = `offline/${userId}/${operation.id}/${attachment.id}`
  const params = {
    p_operation_id: operation.id,
    p_report_id: reportId,
    p_pme_id: operation.pmeId,
    p_storage_path: storagePath,
    p_file_name: attachment.name,
    p_mime_type: mimeType,
    p_file_size: attachment.size,
  }

  let objectMayExist = ['uploading', 'uploaded_unregistered'].includes(attachment.uploadStatus)
  let { error } = await supabase.rpc('register_offline_inspection_attachment', params)
  if (error?.code === 'P0002') {
    if (attachment.uploadStatus !== 'uploaded_unregistered') {
      await markOperationFileUploadStarted(userId, operation.id, attachment.id, storagePath)
      objectMayExist = true
      const uploadResult = await supabase.storage
        .from('pme-inspection-files')
        .upload(storagePath, attachment.blob, { contentType: mimeType, upsert: false })
      const alreadyExists = Number(uploadResult.error?.statusCode) === 409
        || uploadResult.error?.name === 'Duplicate'
      if (uploadResult.error && !alreadyExists) throw uploadResult.error
      await markOperationFileUploaded(userId, operation.id, attachment.id, storagePath)
    }
    ;({ error } = await supabase.rpc('register_offline_inspection_attachment', params))
  }
  if (error) {
    if (objectMayExist) throw Object.assign(new Error(errorMessage(error)), {
      code: error.code,
      potentialOrphan: true,
      storagePath,
    })
    throw error
  }
  await markOperationFileRegistered(userId, operation.id, attachment.id)
}

export async function syncPendingOfflineOperations({ supabase, userId }) {
  if (!supabase || !userId) throw new Error('La session ou le client Supabase est indisponible.')
  if (globalThis.navigator?.onLine === false) {
    throw Object.assign(new Error('La synchronisation nécessite une connexion Internet.'), { code: 'OFFLINE' })
  }

  const operations = await listOperations(userId)
  const results = []
  for (const candidate of operations.filter(operation => ['pending', 'failed'].includes(operation.status))) {
    const operation = await claimOperationForSync(userId, candidate.id)
    if (!operation) continue

    try {
      if (operation.type !== 'visit_report_draft') {
        throw Object.assign(
          new Error('Cette observation libre ne correspond pas à un compte rendu officiel existant et reste locale.'),
          { code: 'OFFLINE_OBSERVATION_UNSUPPORTED' },
        )
      }
      if (!INSPECTION_RESULTS.has(operation.data?.result) || !operation.data?.observations?.trim()) {
        throw Object.assign(new Error('Le brouillon doit contenir un résultat officiel et des observations.'), { code: '22023' })
      }

      const permissions = await getCurrentPermissions(supabase, userId)
      const attachments = await listOperationFiles(userId, operation.id)
      if (attachments.length
        && !permissions.includes('inspection.attachments.manage')
        && !permissions.includes('inspection.schedule')) {
        throw Object.assign(new Error('La permission d’ajouter des pièces d’inspection n’est plus accordée.'), { code: '42501' })
      }

      const { data, error } = await supabase.rpc('sync_offline_inspection_report', {
        p_operation_id: operation.id,
        p_pme_id: operation.pmeId,
        p_result: operation.data.result,
        p_observations: operation.data.observations.trim(),
        p_inspection_date: operation.data.inspectionDate || null,
        p_inspector_name: operation.data.inspectorName?.trim() || '',
        p_appointment_id: operation.data.appointmentId || null,
      })
      if (error) throw error
      const report = Array.isArray(data) ? data[0] : data
      if (!report?.id) throw new Error('Le serveur n’a pas confirmé l’enregistrement du compte rendu.')
      await saveOperationReportId(userId, operation.id, report.id)

      for (const attachment of attachments) {
        await getCurrentPermissions(supabase, userId)
        await registerAttachment(supabase, { operation, reportId: report.id, userId, attachment })
      }

      await finishOperationSync(userId, operation.id, report.id)
      results.push({ operationId: operation.id, status: 'synced' })
    } catch (error) {
      const status = isConflict(error) ? 'conflict' : 'failed'
      await markOperationSyncFailed(userId, operation.id, status, errorMessage(error))
      results.push({
        operationId: operation.id,
        status,
        message: errorMessage(error),
        authorizationDenied: isAuthorizationDenied(error),
        potentialOrphan: Boolean(error?.potentialOrphan),
      })
    }
  }
  return results
}
