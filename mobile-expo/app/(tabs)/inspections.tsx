import { useCallback, useState } from 'react'
import { useFocusEffect, useRouter } from 'expo-router'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'

import { useAuth } from '@/src/auth/AuthProvider'
import { isInspectionOnlyRole } from '@/src/auth/inspectionAccess'
import { ActionButton, Badge, BodyText, Card, ErrorState, Header, LoadingState, Page, SectionTitle } from '@/src/components/Ui'
import { createInspectionReport, fetchAppointmentsAndReports, uploadInspectionAttachment, type Appointment, type InspectionReport, type UploadedAttachment } from '@/src/lib/data'
import { colors } from '@/src/theme'

export default function InspectionsScreen() {
  const router = useRouter()
  const { online, accessVerified, permissions, session, role } = useAuth()
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [reports, setReports] = useState<InspectionReport[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [activeReportAppointment, setActiveReportAppointment] = useState<number | null>(null)
  const [feedback, setFeedback] = useState('')
  const canRead = permissions.includes('inspection.read')
  const inspectionOnlyAgent = isInspectionOnlyRole(role)

  const load = useCallback(async () => {
    if (!online || !accessVerified || !canRead) {
      setAppointments([])
      setReports([])
      setLoading(false)
      setError(!online ? 'Une connexion est requise pour vérifier les inspections autorisées.' : '')
      return
    }
    setLoading(true)
    setError('')
    try {
      const result = await fetchAppointmentsAndReports()
      setAppointments(result.appointments)
      setReports(result.reports)
    } catch (reason) {
      setAppointments([])
      setReports([])
      setError(reason instanceof Error ? reason.message : 'Chargement des inspections impossible.')
    } finally {
      setLoading(false)
    }
  }, [online, accessVerified, canRead])

  useFocusEffect(useCallback(() => {
    void load()
    return () => undefined
  }, [load]))

  return (
    <Page>
      <Header title={inspectionOnlyAgent ? 'Inspection' : 'Inspections'} subtitle="Rendez-vous et rapports visibles selon le serveur." />
      {!canRead && accessVerified ? (
        <ErrorState message="La permission inspection.read n’est pas accordée à cette session." />
      ) : null}
      {loading && !appointments.length && !reports.length ? <LoadingState label="Chargement des inspections…" /> : null}
      {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
      {feedback ? <BodyText>{feedback}</BodyText> : null}
      <SectionTitle>Rendez-vous</SectionTitle>
      {!appointments.length && !loading && !error ? <BodyText muted>Aucun rendez-vous visible.</BodyText> : null}
      {appointments.map(item => (
        <Card key={`appointment-${item.id}`}>
          <Text style={styles.title}>PME {item.pme_id} · {item.status.replaceAll('_', ' ')}</Text>
          <Text style={styles.meta}>{new Date(item.scheduled_at).toLocaleString('fr-FR')}</Text>
          <Text style={styles.meta}>{item.location}</Text>
          <Text style={styles.meta}>Inspecteur : {item.inspector_name || 'Non renseigné'}</Text>
          {item.instructions ? <Text style={styles.body}>{item.instructions}</Text> : null}
          <Badge tone="blue">{item.status === 'PLANIFIEE' ? 'Planifiée' : item.status.replaceAll('_', ' ')}</Badge>
          {inspectionOnlyAgent && !reports.some(report => report.appointment_id === item.id) ? (
            activeReportAppointment === item.id ? (
              <InspectorReportEntry
                appointment={item}
                userId={session?.user.id || ''}
                inspectorName={session?.user.user_metadata?.full_name || session?.user.email || ''}
                onCancel={() => setActiveReportAppointment(null)}
                onSaved={async message => {
                  setFeedback(message)
                  setActiveReportAppointment(null)
                  await load()
                }}
              />
            ) : <ActionButton label="Renseigner le résultat" onPress={() => setActiveReportAppointment(item.id)} secondary />
          ) : null}
        </Card>
      ))}
      <SectionTitle>Rapports récents</SectionTitle>
      {!reports.length && !loading && !error ? <BodyText muted>Aucun rapport visible.</BodyText> : null}
      {reports.map(report => {
        const card = (
          <Card>
            <Text style={styles.title}>PME {report.pme_id}</Text>
            <Text style={styles.meta}>{report.inspection_date} · {report.inspector_name}</Text>
            <Badge tone={report.result.startsWith('CONFORME') ? 'green' : 'orange'}>{resultLabels[report.result] || report.result.replaceAll('_', ' ')}</Badge>
            <Text style={styles.body}>{report.observations}</Text>
          </Card>
        )
        return inspectionOnlyAgent
          ? <View key={`report-${report.id}`}>{card}</View>
          : <Pressable key={`report-${report.id}`} accessibilityRole="button" onPress={() => router.push(`/pmes/${report.pme_id}`)}>{card}</Pressable>
      })}
    </Page>
  )
}

const resultLabels: Record<string, string> = {
  CONFORME: 'Conforme',
  CONFORME_AVEC_OBSERVATIONS: 'Conforme avec observations',
  NON_CONFORME: 'Non conforme',
  REINSPECTION_REQUISE: 'Inspection à reprogrammer',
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
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 11, color: colors.ink },
  multiline: { minHeight: 90, textAlignVertical: 'top' },
  resultChoices: { gap: 6 },
  resultChoice: { borderWidth: 1, borderColor: colors.line, borderRadius: 9, padding: 8 },
  resultChoiceSelected: { borderColor: colors.green, backgroundColor: '#eaf4ed' },
  resultChoiceText: { color: colors.ink, fontSize: 13 },
  resultChoiceTextSelected: { color: colors.green, fontWeight: '800', fontSize: 13 },
  actions: { gap: 8 },
})
