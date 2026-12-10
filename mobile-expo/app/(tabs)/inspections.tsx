import { useCallback, useEffect, useState } from 'react'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'

import { useAuth } from '@/src/auth/AuthProvider'
import { isInspectionOnlyRole } from '@/src/auth/inspectionAccess'
import { ActionButton, Badge, BodyText, Card, ErrorState, Header, LoadingState, Page, SectionTitle } from '@/src/components/Ui'
import { createInspectionReport, fetchAppointmentsAndReports, openPrivateFile, updateAssignedInspectionAppointment, uploadInspectionAttachment, type Appointment, type AssignedPme, type InspectionAttachment, type InspectionReport, type UploadedAttachment } from '@/src/lib/data'
import { colors } from '@/src/theme'
import { readInspectionQueue, type QueuedInspection } from '@/src/lib/inspectionQueue'

const queueStatusLabels = {
  local_draft: 'Brouillon local',
  pending: 'En attente',
  syncing: 'Synchronisation en cours',
  synced: 'Synchronisé',
  failed: 'Échec de synchronisation',
}

export default function InspectionsScreen() {
  const router = useRouter()
  const { appointmentId: requestedAppointmentId } = useLocalSearchParams<{ appointmentId?: string }>()
  const { online, accessVerified, permissions, session, role } = useAuth()
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [reports, setReports] = useState<InspectionReport[]>([])
  const [pmes, setPmes] = useState<AssignedPme[]>([])
  const [attachments, setAttachments] = useState<InspectionAttachment[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [activeReportAppointment, setActiveReportAppointment] = useState<number | null>(null)
  const [activeStatus, setActiveStatus] = useState('PLANIFIEE')
  const [feedback, setFeedback] = useState('')
  const [localReports, setLocalReports] = useState<QueuedInspection[]>([])
  const canRead = permissions.includes('inspection.read')
  const inspectionOnlyAgent = isInspectionOnlyRole(role)
  const focusedAppointmentId = Number(requestedAppointmentId)
  const focusedAppointment = appointments.find(item => item.id === focusedAppointmentId)
  const selectedStatus = focusedAppointment
    ? reports.some(report => report.appointment_id === focusedAppointment.id) ? 'EFFECTUEE' : focusedAppointment.status
    : activeStatus

  const load = useCallback(async () => {
    if (inspectionOnlyAgent && session) setLocalReports(await readInspectionQueue(session.user.id))
    if (!online || !accessVerified || !canRead) {
      setAppointments([])
      setReports([])
      setPmes([])
      setAttachments([])
      setLoading(false)
      setError(!online ? 'Une connexion est requise pour vérifier les inspections autorisées.' : '')
      return
    }
    setLoading(true)
    setError('')
    try {
      const result = await fetchAppointmentsAndReports(inspectionOnlyAgent)
      setAppointments(result.appointments)
      setReports(result.reports)
      setPmes(result.pmes)
      setAttachments(result.attachments)
    } catch (reason) {
      setAppointments([])
      setReports([])
      setError(reason instanceof Error ? reason.message : 'Chargement des inspections impossible.')
    } finally {
      setLoading(false)
    }
  }, [online, accessVerified, canRead, inspectionOnlyAgent, session])

  useFocusEffect(useCallback(() => {
    void load()
    return () => undefined
  }, [load]))

  useEffect(() => {
    if (!inspectionOnlyAgent) return
    const timer = setInterval(() => { void load() }, 60_000)
    return () => clearInterval(timer)
  }, [inspectionOnlyAgent, load])

  return (
    <Page>
      <Header title={inspectionOnlyAgent ? 'Inspection' : 'Inspections'} subtitle="Rendez-vous et rapports visibles selon le serveur." />
      {!canRead && accessVerified ? (
        <ErrorState message="La permission inspection.read n’est pas accordée à cette session." />
      ) : null}
      {loading && !appointments.length && !reports.length ? <LoadingState label="Chargement des inspections…" /> : null}
      {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
      {feedback ? <BodyText>{feedback}</BodyText> : null}
      {inspectionOnlyAgent && localReports.length ? <>
        <SectionTitle>Rapports locaux et synchronisation</SectionTitle>
        {localReports.map(item => <Card key={item.operationId}>
          <Text style={styles.title}>{item.pme.nom} · {new Date(item.report.visitedAt).toLocaleString('fr-FR')}</Text>
          <Badge tone={item.status === 'failed' ? 'orange' : item.status === 'syncing' ? 'blue' : 'orange'}>{queueStatusLabels[item.status]}</Badge>
          <Text style={styles.body}>{item.photos.length} photo(s) · {item.photos.filter(photo => photo.uploaded).length} téléversée(s)</Text>
          {item.error ? <Text style={styles.body}>{item.error}</Text> : null}
          {item.status === 'local_draft' ? <ActionButton label="Reprendre le brouillon" secondary onPress={() => router.push(`/pmes/${item.pmeId}?draft=${item.operationId}`)} /> : null}
        </Card>)}
      </> : null}
      <View style={styles.statusTabs}>
        {appointmentStatuses.map(status => (
          <Pressable key={status} accessibilityRole="tab" accessibilityState={{ selected: selectedStatus === status }} onPress={() => {
            setActiveStatus(status)
            if (requestedAppointmentId) router.replace('/(tabs)/inspections')
          }} style={[styles.statusTab, selectedStatus === status && styles.statusTabSelected]}>
            <Text style={[styles.statusTabText, selectedStatus === status && styles.statusTabTextSelected]}>{appointmentStatusLabels[status]} · {appointments.filter(item => item.status === status).length}</Text>
          </Pressable>
        ))}
      </View>
        {!appointments.some(item => item.status === selectedStatus) && !loading && !error ? <BodyText muted>Aucune inspection dans cette catégorie.</BodyText> : null}
        {appointments.filter(item => item.status === selectedStatus).map(item => {
        const pme = pmes.find(row => row.id === item.pme_id)
        const report = reports.find(row => row.appointment_id === item.id)
        return (
        <Card key={`appointment-${item.id}`}>
          <Text style={styles.title}>{pme?.nom || `PME ${item.pme_id}`}</Text>
          <Text style={styles.meta}>PME n° {item.pme_id} · {appointmentStatusLabels[item.status] || item.status.replaceAll('_', ' ')}</Text>
          <Text style={styles.meta}>{new Date(item.scheduled_at).toLocaleString('fr-FR')}</Text>
          <Text style={styles.meta}>{item.location}{pme?.adresse ? ` · ${pme.adresse}` : ''}{pme?.communes ? ` · ${pme.communes}` : ''}</Text>
          <Text style={styles.meta}>Inspecteur : {item.inspector_name || 'Non renseigné'}</Text>
          {item.instructions ? <Text style={styles.body}>{item.instructions}</Text> : null}
          {item.status_reason ? <Text style={styles.body}>Motif : {item.status_reason}</Text> : null}
          {item.status_observations ? <Text style={styles.body}>Observations : {item.status_observations}</Text> : null}
          <Badge tone={item.status === 'EFFECTUEE' ? 'green' : item.status === 'ANNULEE' ? 'orange' : 'blue'}>{appointmentStatusLabels[item.status] || item.status.replaceAll('_', ' ')}</Badge>
          {report ? (
            <View style={styles.reportSummary}>
              <Text style={styles.body}>Réalisation : {report.inspection_date} · {report.inspector_name}</Text>
              <Badge tone={report.result.startsWith('CONFORME') ? 'green' : 'orange'}>{resultLabels[report.result] || report.result}</Badge>
              <Text style={styles.body}>Visite : {report.visited_at ? new Date(report.visited_at).toLocaleString('fr-FR') : report.inspection_date} · Position : {report.visit_latitude != null && report.visit_longitude != null ? `${report.visit_latitude.toFixed(6)}, ${report.visit_longitude.toFixed(6)}` : report.visit_location_status === 'denied' ? 'GPS refusé' : 'indisponible'}</Text>
              <Text style={styles.body}>{report.observations}</Text>
              {report.non_conformities ? <Text style={styles.body}>Non-conformités : {report.non_conformities}</Text> : null}
              {report.recommendations ? <Text style={styles.body}>Recommandations : {report.recommendations}</Text> : null}
              {report.follow_up ? <Text style={styles.body}>Suites : {report.follow_up}</Text> : null}
            </View>
          ) : null}
          {attachments.filter(file => file.appointment_id === item.id || (report && file.report_id === report.id)).map(file => (
            <Pressable
              key={`attachment-${file.id}`}
              accessibilityRole="button"
              onPress={() => void openPrivateFile('pme-inspection-files', file.storage_path).catch(reason => setError(reason instanceof Error ? reason.message : 'Ouverture de la pièce jointe impossible.'))}
              style={styles.attachmentLink}
            >
              <Text style={styles.attachmentText}>{file.file_name} · {(file.file_size / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} Ko</Text>
            </Pressable>
          ))}
          {inspectionOnlyAgent && ['PLANIFIEE', 'REPORTEE'].includes(item.status) && !report ? (
            activeReportAppointment === item.id || focusedAppointmentId === item.id ? (
              <InspectorReportEntry
                appointment={item}
                userId={session?.user.id || ''}
                inspectorName={session?.user.user_metadata?.full_name || session?.user.email || ''}
                onCancel={() => {
                  setActiveReportAppointment(null)
                  if (requestedAppointmentId) router.replace('/(tabs)/inspections')
                }}
                onSaved={async message => {
                  setFeedback(message)
                  setActiveReportAppointment(null)
                  setActiveStatus('EFFECTUEE')
                  await load()
                }}
              />
            ) : <ActionButton label="Renseigner le résultat" onPress={() => setActiveReportAppointment(item.id)} secondary />
          ) : null}
          {inspectionOnlyAgent && ['PLANIFIEE', 'REPORTEE'].includes(item.status) ? (
            <AssignedAppointmentActionsMobile
              appointment={item}
              onSaved={async message => {
                setFeedback(message)
                await load()
              }}
            />
          ) : null}
        </Card>
      )})}
      <SectionTitle>Rapports récents</SectionTitle>
      {!reports.length && !loading && !error ? <BodyText muted>Aucun rapport visible.</BodyText> : null}
      {reports.map(report => {
        const card = (
          <Card>
            <Text style={styles.title}>PME {report.pme_id}</Text>
            <Text style={styles.meta}>{report.inspection_date} · {report.inspector_name}</Text>
            <Badge tone="green">Synchronisé</Badge>
            <Badge tone={report.result.startsWith('CONFORME') ? 'green' : 'orange'}>{resultLabels[report.result] || report.result.replaceAll('_', ' ')}</Badge>
            <Text style={styles.body}>Visite : {report.visited_at ? new Date(report.visited_at).toLocaleString('fr-FR') : report.inspection_date} · Position : {report.visit_latitude != null && report.visit_longitude != null ? `${report.visit_latitude.toFixed(6)}, ${report.visit_longitude.toFixed(6)}` : report.visit_location_status === 'denied' ? 'GPS refusé' : 'indisponible'}</Text>
            <Text style={styles.body}>{report.observations}</Text>
            {report.non_conformities ? <Text style={styles.body}>Non-conformités : {report.non_conformities}</Text> : null}
            {report.recommendations ? <Text style={styles.body}>Recommandations : {report.recommendations}</Text> : null}
            {report.follow_up ? <Text style={styles.body}>Suites : {report.follow_up}</Text> : null}
          </Card>
        )
        return inspectionOnlyAgent
          ? <View key={`report-${report.id}`}>{card}</View>
          : <Pressable key={`report-${report.id}`} accessibilityRole="button" onPress={() => router.push(`/pmes/${report.pme_id}`)}>{card}</Pressable>
      })}
    </Page>
  )
}

const appointmentStatuses = ['PLANIFIEE', 'EFFECTUEE', 'REPORTEE', 'ANNULEE']
const appointmentStatusLabels: Record<string, string> = {
  PLANIFIEE: 'Inspections planifiées',
  EFFECTUEE: 'Inspections effectuées',
  REPORTEE: 'Inspections repoussées',
  ANNULEE: 'Inspections annulées',
}

const resultLabels: Record<string, string> = {
  CONFORME: 'Conforme',
  CONFORME_AVEC_OBSERVATIONS: 'Conforme avec observations',
  NON_CONFORME: 'Non conforme',
  REINSPECTION_REQUISE: 'Inspection à reprogrammer',
}

function AssignedAppointmentActionsMobile({
  appointment, onSaved,
}: {
  appointment: Appointment
  onSaved: (message: string) => Promise<void>
}) {
  const [mode, setMode] = useState<'REPORTEE' | 'ANNULEE' | null>(null)
  const [scheduledAt, setScheduledAt] = useState('')
  const [reason, setReason] = useState('')
  const [observations, setObservations] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (!mode) return
    if (!reason.trim()) {
      setError('Le motif est obligatoire.')
      return
    }
    if (mode === 'ANNULEE') {
      Alert.alert('Confirmer l’annulation', 'Cette inspection sera conservée avec le statut Annulée.', [
        { text: 'Retour', style: 'cancel' },
        { text: 'Annuler l’inspection', style: 'destructive', onPress: () => void save('ANNULEE') },
      ])
      return
    }
    await save('REPORTEE')
  }

  const save = async (status: 'REPORTEE' | 'ANNULEE') => {
    setBusy(true)
    setError('')
    try {
      const dateValue = scheduledAt.trim().replace(' ', 'T')
      await updateAssignedInspectionAppointment(
        appointment.id,
        status,
        status === 'REPORTEE' ? dateValue : null,
        reason,
        observations,
      )
      setMode(null)
      setScheduledAt('')
      setReason('')
      setObservations('')
      await onSaved(status === 'REPORTEE' ? 'Inspection reportée et historique mis à jour.' : 'Inspection annulée et historique mis à jour.')
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : 'Mise à jour impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={styles.statusActions}>
      {!mode ? (
        <View style={styles.actions}>
          <ActionButton label="Reporter" onPress={() => setMode('REPORTEE')} secondary />
          <ActionButton label="Annuler l’inspection" onPress={() => setMode('ANNULEE')} secondary />
        </View>
      ) : (
        <View style={styles.reportForm}>
          <Text style={styles.title}>{mode === 'REPORTEE' ? 'Reporter l’inspection' : 'Annuler l’inspection'}</Text>
          {mode === 'REPORTEE' ? (
            <TextInput
              style={styles.input}
              value={scheduledAt}
              onChangeText={setScheduledAt}
              placeholder="Nouvelle date et heure (AAAA-MM-JJ HH:MM)"
              accessibilityLabel="Nouvelle date et heure"
            />
          ) : null}
          <TextInput
            style={[styles.input, styles.multiline]}
            value={reason}
            onChangeText={setReason}
            placeholder="Motif obligatoire"
            accessibilityLabel="Motif obligatoire"
            multiline
          />
          {mode === 'REPORTEE' ? (
            <TextInput
              style={[styles.input, styles.multiline]}
              value={observations}
              onChangeText={setObservations}
              placeholder="Observations complémentaires (facultatif)"
              accessibilityLabel="Observations complémentaires"
              multiline
            />
          ) : null}
          {error ? <ErrorState message={error} /> : null}
          <View style={styles.actions}>
            <ActionButton label="Retour" onPress={() => setMode(null)} secondary />
            <ActionButton label={mode === 'REPORTEE' ? 'Confirmer le report' : 'Confirmer l’annulation'} onPress={() => void submit()} loading={busy} />
          </View>
        </View>
      )}
    </View>
  )
}

function InspectorReportEntry({
  appointment, userId, inspectorName, onCancel, onSaved,
}: {
  appointment: Appointment
  userId: string
  inspectorName: string
  onCancel: () => void
  onSaved: (message: string) => Promise<void>
}) {
  const [result, setResult] = useState('CONFORME')
  const [observations, setObservations] = useState('')
  const [inspectionDate, setInspectionDate] = useState(new Date().toISOString().slice(0, 10))
  const [files, setFiles] = useState<UploadedAttachment[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (!userId || !observations.trim()) {
      setError('Les observations et une session active sont obligatoires.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const report = await createInspectionReport(appointment.pme_id, appointment.id, userId, {
        result,
        observations,
        inspectionDate,
        inspectorName,
      })
      let uploadFailure = ''
      for (const asset of files) {
        try {
          await uploadInspectionAttachment(appointment.pme_id, report.id, userId, asset)
        } catch (reason) {
          uploadFailure = reason instanceof Error ? reason.message : 'Pièce jointe refusée.'
          break
        }
      }
      await onSaved(uploadFailure
        ? `Le compte rendu est enregistré. Une pièce jointe n’a pas pu être téléversée : ${uploadFailure}`
        : 'Compte rendu d’inspection enregistré.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Enregistrement du compte rendu impossible.')
    } finally {
      setBusy(false)
    }
  }

  const addPhoto = async () => {
    setError('')
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync()
      if (!permission.granted) {
        setError('Autorise l’appareil photo dans les réglages de l’appareil pour prendre une photo.')
        return
      }
      const picked = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
      if (!picked.canceled && picked.assets[0]) setFiles(current => [...current, picked.assets[0]])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ouverture de l’appareil photo impossible.')
    }
  }

  const addDocument = async () => {
    setError('')
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png'],
        copyToCacheDirectory: true,
      })
      if (!picked.canceled && picked.assets[0]) setFiles(current => [...current, picked.assets[0]])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Sélection du document impossible.')
    }
  }

  return (
    <View style={styles.reportForm}>
      <Text style={styles.title}>Compte rendu · PME {appointment.pme_id}</Text>
      <View style={styles.resultChoices}>
        {Object.entries(resultLabels).map(([value, label]) => (
          <Pressable key={value} onPress={() => setResult(value)} style={[styles.resultChoice, result === value && styles.resultChoiceSelected]}>
            <Text style={result === value ? styles.resultChoiceTextSelected : styles.resultChoiceText}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput style={styles.input} value={inspectionDate} onChangeText={setInspectionDate} placeholder="Date (AAAA-MM-JJ)" />
      <TextInput style={[styles.input, styles.multiline]} value={observations} onChangeText={setObservations} placeholder="Observations et constats de terrain" multiline />
      <Text style={styles.meta}>Inspecteur : {inspectorName || 'Non renseigné'}</Text>
      <View style={styles.actions}>
        <ActionButton label="Prendre une photo" onPress={() => void addPhoto()} secondary />
        <ActionButton label="Ajouter un justificatif" onPress={() => void addDocument()} secondary />
      </View>
      {files.length ? <Text style={styles.meta}>{files.length} pièce(s) prête(s) à joindre</Text> : null}
      {error ? <ErrorState message={error} /> : null}
      <View style={styles.actions}>
        <ActionButton label="Annuler" onPress={onCancel} secondary />
        <ActionButton label="Enregistrer" onPress={() => void submit()} loading={busy} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  title: { color: colors.green, fontSize: 15, fontWeight: '800' },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  body: { color: colors.ink, fontSize: 13, lineHeight: 19 },
  reportForm: { gap: 10, paddingTop: 12 },
  statusTabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 8 },
  statusTab: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9, backgroundColor: '#fff' },
  statusTabSelected: { borderColor: colors.green, backgroundColor: '#eaf4ed' },
  statusTabText: { color: colors.ink, fontSize: 12, fontWeight: '700' },
  statusTabTextSelected: { color: colors.green },
  statusActions: { gap: 8, paddingTop: 5 },
  reportSummary: { gap: 8, padding: 11, borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: '#f7faf7' },
  attachmentLink: { paddingVertical: 8 },
  attachmentText: { color: colors.green, fontSize: 13, fontWeight: '700' },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 11, color: colors.ink },
  multiline: { minHeight: 90, textAlignVertical: 'top' },
  resultChoices: { gap: 6 },
  resultChoice: { borderWidth: 1, borderColor: colors.line, borderRadius: 9, padding: 8 },
  resultChoiceSelected: { borderColor: colors.green, backgroundColor: '#eaf4ed' },
  resultChoiceText: { color: colors.ink, fontSize: 13 },
  resultChoiceTextSelected: { color: colors.green, fontWeight: '800', fontSize: 13 },
  actions: { gap: 8 },
})
