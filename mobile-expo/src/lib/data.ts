import * as Crypto from 'expo-crypto'
import { File as LocalFile } from 'expo-file-system'
import * as WebBrowser from 'expo-web-browser'
import type { ImagePickerAsset } from 'expo-image-picker'
import type { DocumentPickerAsset } from 'expo-document-picker'

import { supabase } from './supabase'

export type Pme = {
  id: number
  nom: string
  type: string | null
  authorization_status: string | null
  dossier_status: string | null
  authorization_reference: string | null
  authorization_expiry_date: string | null
  adresse: string | null
  communes: string | null
  contact: string | null
  tel: string | null
  email: string | null
  dossier_observations: string | null
  authorization_observations: string | null
}

export type Appointment = {
  id: number
  pme_id: number
  scheduled_at: string
  location: string
  inspector_id: string
  inspector_name?: string
  instructions: string
  status: string
  status_reason: string
  status_observations: string
}

export type AssignedPme = Pick<Pme, 'id' | 'nom' | 'adresse' | 'communes'>

export type InspectionReport = {
  id: number
  pme_id: number
  appointment_id: number | null
  result: string
  observations: string
  inspection_date: string
  inspector_id: string | null
  inspector_name: string
  created_at: string
}

export type InspectionAttachment = {
  id: number
  pme_id: number
  appointment_id: number | null
  report_id: number | null
  storage_path: string
  file_name: string
  mime_type: string
  file_size: number
  uploaded_at: string
}

export type InspectorDashboardStats = {
  total_pmes: number
  authorized_pmes: number
  pending_inspection_pmes: number
  inspected_pmes: number
  non_compliant_pmes: number
}

export type UploadedAttachment = ImagePickerAsset | DocumentPickerAsset

export const authorizationLabels: Record<string, string> = {
  EXPIRE: 'Expiré',
  EN_ETUDE_ADMINISTRATIVE: 'En étude administrative',
  EN_ATTENTE_INSPECTION: 'En attente inspection',
  EN_ATTENTE_SIGNATURE: 'En attente signature',
  AUTORISE: 'Autorisé',
  NON_CONFORME: 'Non conforme',
}

export const dossierLabels: Record<string, string> = {
  DOSSIER_NON_SOUMIS: 'Dossier non soumis',
  DOSSIER_RECU: 'Dossier reçu',
  DOSSIER_INCOMPLET: 'Dossier incomplet',
  DOCUMENTS_MANQUANTS: 'Documents manquants',
  EN_COURS_DE_VERIFICATION: 'En cours de vérification',
  DOSSIER_COMPLET: 'Dossier complet',
  VALIDE_ADMINISTRATIVEMENT: 'Validé administrativement',
  REJETE_ADMINISTRATIVEMENT: 'Rejeté administrativement',
}

function assertBackend() {
  if (!supabase) throw new Error('Le backend REGEDEK n’est pas configuré dans cette version.')
  return supabase
}

export async function fetchPmes(search: string, from = 0, pageSize = 30) {
  const client = assertBackend()
  let query = client.from('pmes')
    .select('id,nom,type,authorization_status,dossier_status,authorization_reference,authorization_expiry_date,adresse,communes,contact,tel,email,dossier_observations,authorization_observations', { count: 'exact' })
    .is('archived_at', null)
    .order('nom', { ascending: true })
    .range(from, from + pageSize - 1)
  if (search.trim()) query = query.ilike('nom', `%${search.trim()}%`)
  const { data, error, count } = await query
  if (error) throw error
  return { rows: (data ?? []) as Pme[], count: count ?? 0 }
}

export async function fetchDashboard(canReadInspections = true) {
  const client = assertBackend()
  const [pmeResult, appointmentResult, reportResult] = await Promise.all([
    client.from('pmes').select('id', { count: 'exact', head: true }).is('archived_at', null),
    canReadInspections
      ? client.from('pme_inspection_appointments').select('id', { count: 'exact', head: true }).in('status', ['PLANIFIEE', 'REPORTEE'])
      : Promise.resolve({ data: null, count: 0, error: null }),
    canReadInspections
      ? client.from('pme_inspection_reports')
        .select('id,pme_id,appointment_id,result,observations,inspection_date,inspector_id,inspector_name,created_at')
        .order('created_at', { ascending: false })
        .limit(5)
      : Promise.resolve({ data: [], error: null }),
  ])
  const error = pmeResult.error || appointmentResult.error || reportResult.error
  if (error) throw error
  return {
    pmeCount: pmeResult.count ?? 0,
    inspectionsPending: appointmentResult.count ?? 0,
    recentReports: (reportResult.data ?? []) as InspectionReport[],
  }
}

export async function fetchInspectorDashboardStats(): Promise<InspectorDashboardStats> {
  const client = assertBackend()
  const { data, error } = await client.rpc('inspector_dashboard_stats')
  if (error) throw error
  const row = Array.isArray(data) ? data[0] : data
  if (!row) throw new Error('Le serveur n’a retourné aucune statistique d’inspection.')
  return {
    total_pmes: Number(row.total_pmes),
    authorized_pmes: Number(row.authorized_pmes),
    pending_inspection_pmes: Number(row.pending_inspection_pmes),
    inspected_pmes: Number(row.inspected_pmes),
    non_compliant_pmes: Number(row.non_compliant_pmes),
  }
}

export async function fetchAppointmentsAndReports(inspectorOnly = false) {
  const client = assertBackend()
  if (inspectorOnly) {
    const { error } = await client.rpc('activate_due_assigned_inspections')
    if (error) throw error
  }
  const [appointmentResult, reportResult, assignedPmeResult, attachmentResult] = await Promise.all([
    client.from('pme_inspection_appointments')
      .select('id,pme_id,scheduled_at,location,inspector_id,inspector_name,instructions,status,status_reason,status_observations')
      .order('scheduled_at', { ascending: true })
      .limit(100),
    client.from('pme_inspection_reports')
      .select('id,pme_id,appointment_id,result,observations,inspection_date,inspector_id,inspector_name,created_at')
      .order('created_at', { ascending: false })
      .limit(50),
    inspectorOnly
      ? client.rpc('inspector_assigned_pmes')
      : Promise.resolve({ data: [], error: null }),
    client.from('pme_inspection_attachments')
      .select('id,pme_id,appointment_id,report_id,storage_path,file_name,mime_type,file_size,uploaded_at')
      .eq('is_active', true)
      .order('uploaded_at', { ascending: false })
      .limit(100),
  ])
  const error = appointmentResult.error || reportResult.error || assignedPmeResult.error || attachmentResult.error
  if (error) throw error
  return {
    appointments: (appointmentResult.data ?? []) as Appointment[],
    reports: (reportResult.data ?? []) as InspectionReport[],
    pmes: (assignedPmeResult.data ?? []) as AssignedPme[],
    attachments: (attachmentResult.data ?? []) as InspectionAttachment[],
  }
}

export async function updateAssignedInspectionAppointment(
  appointmentId: number,
  status: 'REPORTEE' | 'ANNULEE',
  scheduledAt: string | null,
  reason: string,
  observations = '',
) {
  const client = assertBackend()
  if (!reason.trim()) throw new Error('Le motif est obligatoire.')
  if (status === 'REPORTEE' && (!scheduledAt || new Date(scheduledAt).getTime() <= Date.now())) {
    throw new Error('La nouvelle date doit être dans le futur.')
  }
  const { data, error } = await client.rpc('update_assigned_inspection_appointment', {
    p_appointment_id: appointmentId,
    p_status: status,
    p_scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
    p_reason: reason.trim(),
    p_observations: observations.trim(),
  })
  if (error) throw error
  const appointment = Array.isArray(data) ? data[0] : data
  if (!appointment) throw new Error('Le serveur n’a retourné aucun rendez-vous après la mise à jour.')
  return appointment as Appointment
}

export async function createInspectionReport(
  pmeId: number,
  appointmentId: number,
  userId: string,
  report: { result: string; observations: string; inspectionDate: string; inspectorName: string },
) {
  const client = assertBackend()
  const { data: userResult, error: userError } = await client.auth.getUser()
  if (userError) throw userError
  if (!userResult.user || userResult.user.id !== userId) {
    throw new Error('La session active ne correspond plus au compte courant.')
  }
  const { data: permissions, error: permissionsError } = await client.rpc('my_permissions')
  if (permissionsError) throw permissionsError
  if (!Array.isArray(permissions) || !permissions.includes('inspection.create')) {
    throw new Error('Le serveur n’accorde pas inspection.create à cette session.')
  }
  if (!report.observations.trim() || !report.inspectorName.trim()) {
    throw new Error('Le résultat, les observations et le nom de l’inspecteur sont obligatoires.')
  }
  const { data, error } = await client.from('pme_inspection_reports').insert({
    pme_id: pmeId,
    appointment_id: appointmentId,
    result: report.result,
    observations: report.observations.trim(),
    inspection_date: report.inspectionDate,
    inspector_id: userId,
    inspector_name: report.inspectorName.trim(),
  }).select('id,pme_id,appointment_id,result,observations,inspection_date,inspector_id,inspector_name,created_at').single()
  if (error) throw error
  return data as InspectionReport
}

export async function createAppointment(
  pmeId: number,
  scheduledAt: string,
  location: string,
  instructions: string,
  userId: string,
) {
  const client = assertBackend()
  const { data: userResult, error: userError } = await client.auth.getUser()
  if (userError) throw userError
  if (!userResult.user || userResult.user.id !== userId) {
    throw new Error('La session active ne correspond plus au compte courant.')
  }

  const { data: permissions, error: permissionsError } = await client.rpc('my_permissions')
  if (permissionsError) throw permissionsError
  if (!Array.isArray(permissions) || !permissions.includes('inspection.schedule')) {
    throw new Error('Le serveur n’accorde plus inspection.schedule à cette session.')
  }
  const inspectorName = String(
    userResult.user.user_metadata?.full_name ?? userResult.user.email ?? '',
  ).trim()
  if (!inspectorName) throw new Error('Le compte n’a pas de nom d’inspecteur exploitable.')

  const date = new Date(scheduledAt)
  if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
    throw new Error('Choisis une date future valide pour le rendez-vous.')
  }
  if (!location.trim()) throw new Error('Le lieu du rendez-vous est obligatoire.')

  const { error } = await client.from('pme_inspection_appointments').insert({
    pme_id: pmeId,
    scheduled_at: date.toISOString(),
    location: location.trim(),
    inspector_id: userResult.user.id,
    inspector_name: inspectorName,
    instructions: instructions.trim(),
    status: 'PLANIFIEE',
    created_by: userResult.user.id,
    updated_by: userResult.user.id,
  })
  if (error) throw error
}

export async function fetchPmeDetail(id: number, permissions: string[] = []) {
  if (!permissions.includes('pme.read')) {
    throw new Error('Le serveur n’accorde pas pme.read à cette session.')
  }
  const client = assertBackend()
  const { data: pme, error: pmeError } = await client.from('pmes')
    .select('id,nom,type,authorization_status,dossier_status,authorization_reference,authorization_expiry_date,adresse,communes,contact,tel,email,dossier_observations,authorization_observations')
    .eq('id', id)
    .maybeSingle()
  if (pmeError) throw pmeError
  if (!pme) throw new Error('PME absente ou non autorisée par les règles du serveur.')

  const canReadDocuments = permissions.includes('document.read')
  const canReadInspections = permissions.includes('inspection.read')
  const [documents, dossierHistory, appointments, reports, physicalDocuments, attachments] = await Promise.all([
    canReadDocuments ? client.from('pme_documents')
      .select('id,pme_id,document_name,status,original_filename,mime_type,file_size,storage_path,observations')
      .eq('pme_id', id)
      .order('created_at', { ascending: false }) : Promise.resolve({ data: [], error: null }),
    client.from('pme_dossier_history')
      .select('id,event_type,old_status,new_status,observations,created_at')
      .eq('pme_id', id)
      .order('created_at', { ascending: false })
      .limit(50),
    canReadInspections ? client.from('pme_inspection_appointments')
      .select('id,pme_id,scheduled_at,location,inspector_id,inspector_name,instructions,status')
      .eq('pme_id', id)
      .order('scheduled_at', { ascending: false }) : Promise.resolve({ data: [], error: null }),
    canReadInspections ? client.from('pme_inspection_reports')
      .select('id,pme_id,appointment_id,result,observations,inspection_date,inspector_id,inspector_name,created_at')
      .eq('pme_id', id)
      .order('created_at', { ascending: false }) : Promise.resolve({ data: [], error: null }),
    canReadInspections ? client.from('pme_physical_inspection_documents')
      .select('id,pme_id,appointment_id,document_name,is_expected,status,observations,checked_at')
      .eq('pme_id', id)
      .order('created_at', { ascending: false }) : Promise.resolve({ data: [], error: null }),
    canReadInspections ? client.from('pme_inspection_attachments')
      .select('id,pme_id,appointment_id,report_id,storage_path,file_name,mime_type,file_size,is_active,uploaded_at')
      .eq('pme_id', id)
      .eq('is_active', true)
      .order('uploaded_at', { ascending: false }) : Promise.resolve({ data: [], error: null }),
  ])
  const failed = [documents, dossierHistory, appointments, reports, physicalDocuments, attachments].find(result => result.error)
  if (failed?.error) throw failed.error
  return {
    pme: pme as Pme,
    documents: documents.data ?? [],
    dossierHistory: dossierHistory.data ?? [],
    appointments: (appointments.data ?? []) as Appointment[],
    reports: (reports.data ?? []) as InspectionReport[],
    physicalDocuments: physicalDocuments.data ?? [],
    attachments: attachments.data ?? [],
  }
}

export async function openPrivateFile(bucket: string, path: string) {
  const client = assertBackend()
  const { data, error } = await client.storage.from(bucket).createSignedUrl(path, 60)
  if (error) throw error
  if (!data?.signedUrl) throw new Error('Le serveur n’a pas fourni de lien temporaire.')
  await WebBrowser.openBrowserAsync(data.signedUrl)
}

export async function uploadInspectionAttachment(
  pmeId: number,
  reportId: number,
  userId: string,
  asset: UploadedAttachment,
) {
  const client = assertBackend()
  const { data: userResult, error: userError } = await client.auth.getUser()
  if (userError) throw userError
  if (!userResult.user || userResult.user.id !== userId) {
    throw new Error('La session active ne correspond plus au compte courant.')
  }

  const { data: permissions, error: permissionsError } = await client.rpc('my_permissions')
  if (permissionsError) throw permissionsError
  if (!Array.isArray(permissions) || (!permissions.includes('inspection.attachments.manage') && !permissions.includes('inspection.schedule'))) {
    throw new Error('Le serveur n’accorde plus la permission de joindre une pièce d’inspection.')
  }

  const fileName = ('name' in asset ? asset.name : asset.fileName) || `inspection-${Date.now()}`
  const mimeType = asset.mimeType || 'application/octet-stream'
  if (!['image/jpeg', 'image/png', 'application/pdf'].includes(mimeType)) {
    throw new Error('Formats acceptés : JPEG, PNG ou PDF.')
  }

  const file = new LocalFile(asset.uri)
  const bytes = await file.arrayBuffer()
  if (bytes.byteLength < 1 || bytes.byteLength > 10 * 1024 * 1024) {
    throw new Error('Le fichier doit contenir au moins un octet et ne pas dépasser 10 Mo.')
  }
  const safeName = fileName.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
  const path = `${pmeId}/report-${reportId}/${Crypto.randomUUID()}-${safeName}`
  const { error: uploadError } = await client.storage.from('pme-inspection-files').upload(path, bytes, {
    contentType: mimeType,
    upsert: false,
  })
  if (uploadError) throw uploadError

  const { error: metadataError } = await client.from('pme_inspection_attachments').insert({
    pme_id: pmeId,
    report_id: reportId,
    storage_path: path,
    file_name: fileName,
    mime_type: mimeType,
    file_size: bytes.byteLength,
    uploaded_by: userId,
  })
  if (metadataError) {
    throw new Error(`Le stockage a accepté le fichier, mais le serveur a refusé ses métadonnées. Le fichier peut être orphelin et nécessite une vérification : ${metadataError.message}`)
  }
}
