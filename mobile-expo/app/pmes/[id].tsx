import { useCallback, useEffect, useState } from 'react'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'
import * as Location from 'expo-location'
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'

import { useAuth } from '@/src/auth/AuthProvider'
import { ActionButton, Badge, BodyText, Card, ErrorState, FormField, Header, LoadingState, Page, SectionTitle } from '@/src/components/Ui'
import {
  authorizationLabels,
  createAppointment,
  dossierLabels,
  fetchPmeDetail,
  openPrivateFile,
  uploadInspectionAttachment,
  type UploadedAttachment,
} from '@/src/lib/data'
import { colors } from '@/src/theme'
import { enqueueInspection, readCachedPmes, readInspectionQueue, replaceQueuedInspectionPhotos, updateQueuedInspection } from '@/src/lib/inspectionQueue'
import { syncPendingInspections } from '@/src/lib/syncInspections'

type Detail = Awaited<ReturnType<typeof fetchPmeDetail>>

export default function PmeDetailScreen() {
  const router = useRouter()
  const { id: routeId, draft: draftParam } = useLocalSearchParams<{ id: string; draft?: string }>()
  const pmeId = Number(routeId)
  const { online, accessVerified, permissions, session, role, refreshAccess } = useAuth()
  const [detail, setDetail] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const [scheduleDate, setScheduleDate] = useState('')
  const [scheduleTime, setScheduleTime] = useState('09:00')
  const [scheduleLocation, setScheduleLocation] = useState('')
  const [scheduleInstructions, setScheduleInstructions] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const canRead = permissions.includes('pme.read')
  const canReadDocuments = permissions.includes('document.read')
  const canReadInspections = permissions.includes('inspection.read')
  const canUpload = permissions.includes('inspection.attachments.manage') || permissions.includes('inspection.schedule')
  const canSchedule = permissions.includes('inspection.schedule') && (role === 'agent' || role === 'admin')
  const canCreateFieldReport = role === 'inspecteur' && permissions.includes('inspection.create')

  const load = useCallback(async () => {
    if (!Number.isSafeInteger(pmeId) || pmeId < 1) {
      setDetail(null)
      setError('Identifiant PME invalide.')
      return
    }
    if (!accessVerified || !canRead) {
      setDetail(null)
      setError('')
      return
    }
    if (!online) {
      if (role === 'inspecteur' && session) {
        const pme = (await readCachedPmes(session.user.id)).find(item => item.id === pmeId)
        if (pme) setDetail({ pme, documents: [], dossierHistory: [], appointments: [], reports: [], physicalDocuments: [], attachments: [] })
        setError(pme ? 'Fiche administrative en cache; les documents et historiques détaillés ne sont disponibles qu’après synchronisation.' : 'Cette PME n’a pas encore été chargée sur ce téléphone.')
      }
      return
    }
    setLoading(true)
    setError('')
    try {
      const pmeDetail = await fetchPmeDetail(pmeId, permissions)
      setDetail(pmeDetail)
      if (role === 'inspecteur' && session) {
        const { cachePmes } = await import('@/src/lib/inspectionQueue')
        await cachePmes(session.user.id, [pmeDetail.pme])
      }
    } catch (reason) {
      setDetail(null)
      setError(reason instanceof Error ? reason.message : 'Chargement de la fiche PME impossible.')
    } finally {
      setLoading(false)
    }
  }, [pmeId, online, accessVerified, canRead, permissions, role, session])

  useFocusEffect(useCallback(() => {
    void load()
    return () => undefined
  }, [load]))

  // Inspector access to administrative data remains read-only; mutation controls use separate permissions.

  const attachFile = async (asset: UploadedAttachment) => {
    if (!online || !session) {
      setError('Une session active et une connexion sont nécessaires pour envoyer une pièce.')
      return
    }
    const reportId = detail?.reports[0]?.id
    if (!reportId) {
      setError('Aucun rapport d’inspection accessible pour recevoir une pièce jointe.')
      return
    }
    setUploading(true)
    setError('')
    try {
      const currentPermissions = await refreshAccess()
      if (!currentPermissions.includes('inspection.attachments.manage') && !currentPermissions.includes('inspection.schedule')) {
        throw new Error('Le serveur n’accorde pas la permission d’ajouter une pièce d’inspection à cette session.')
      }
      await uploadInspectionAttachment(pmeId, reportId, session.user.id, asset)
      await load()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Envoi de la pièce jointe impossible.')
    } finally {
      setUploading(false)
    }
  }

  const chooseDocument = async () => {
    setError('')
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png'],
        copyToCacheDirectory: true,
        multiple: false,
      })
      if (!result.canceled && result.assets[0]) await attachFile(result.assets[0])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Sélection du document impossible.')
    }
  }

  const takePhoto = async () => {
    setError('')
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync()
      if (!permission.granted) {
        setError('Autorise l’appareil photo dans Android pour prendre une photo.')
        return
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.8,
      })
      if (!result.canceled && result.assets[0]) await attachFile(result.assets[0])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ouverture de l’appareil photo impossible.')
    }
  }

  const viewFile = async (bucket: string, path: string, permission: string) => {
    if (!online || !accessVerified) {
      setError('Une connexion active est requise pour confirmer l’accès au document.')
      return
    }
    try {
      const currentPermissions = await refreshAccess()
      if (!currentPermissions.includes(permission)) {
        throw new Error(`Le serveur n’accorde pas ${permission} à cette session.`)
      }
      await openPrivateFile(bucket, path)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ouverture sécurisée du document impossible.')
    }
  }

  const scheduleAppointment = async () => {
    if (!online || !session) {
      setError('Une session connectée au backend REGEDEK est nécessaire pour planifier.')
      return
    }
    setScheduling(true)
    setError('')
    setNotice('')
    try {
      const currentPermissions = await refreshAccess()
      if (!currentPermissions.includes('inspection.schedule')) {
        throw new Error('Le serveur n’accorde pas inspection.schedule à cette session.')
      }
      const localDateTime = `${scheduleDate.trim()}T${scheduleTime.trim()}`
      await createAppointment(pmeId, localDateTime, scheduleLocation, scheduleInstructions, session.user.id)
      setNotice('Rendez-vous planifié. Le serveur a enregistré et contrôlé l’opération.')
      setScheduleLocation('')
      setScheduleInstructions('')
      await load()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Planification du rendez-vous impossible.')
    } finally {
      setScheduling(false)
    }
  }

  if (loading && !detail) {
    return <Page><LoadingState label="Chargement sécurisé de la fiche PME…" /></Page>
  }

  return (
    <Page>
      <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.back}>
        <Text style={styles.backText}>‹  Retour</Text>
      </Pressable>
      {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
      {notice ? <Card><BodyText>{notice}</BodyText></Card> : null}
      {!detail && !error ? <LoadingState label="Chargement de la fiche PME…" /> : null}
      {detail ? (
        <>
          <Header title={detail.pme.nom} subtitle={`${detail.pme.type || 'Type non renseigné'} · ${detail.pme.communes || 'Localisation non renseignée'}`} />
          <Card>
            <SectionTitle>Autorisation</SectionTitle>
            <Badge tone={detail.pme.authorization_status === 'AUTORISE' ? 'green' : 'orange'}>
              {authorizationLabels[detail.pme.authorization_status || ''] || 'Statut non renseigné'}
            </Badge>
            <InfoRow label="Référence" value={detail.pme.authorization_reference} />
            <InfoRow label="Expiration" value={detail.pme.authorization_expiry_date} />
            <InfoRow label="Observations" value={detail.pme.authorization_observations} />
          </Card>
          <Card>
            <SectionTitle>Dossier administratif</SectionTitle>
            <Badge tone="blue">{dossierLabels[detail.pme.dossier_status || ''] || 'Statut non renseigné'}</Badge>
            <InfoRow label="Adresse" value={detail.pme.adresse} />
            <InfoRow label="Contact" value={detail.pme.contact} />
            <InfoRow label="Téléphone" value={detail.pme.tel} />
            <InfoRow label="E-mail" value={detail.pme.email} />
            <InfoRow label="Observations" value={detail.pme.dossier_observations} />
          </Card>

          <SectionTitle>Documents administratifs</SectionTitle>
          {!canReadDocuments ? <BodyText muted>La permission document.read n’est pas accordée.</BodyText> : null}
          {detail.documents.map(document => (
            <Card key={`document-${document.id}`}>
              <Text style={styles.itemTitle}>{document.document_name}</Text>
              <Text style={styles.meta}>{document.original_filename || 'Nom de fichier non renseigné'} · {document.status.replaceAll('_', ' ')}</Text>
              {document.observations ? <BodyText>{document.observations}</BodyText> : null}
              {document.storage_path && canReadDocuments ? (
                <ActionButton
                  label="Ouvrir le document privé"
                  secondary
                  onPress={() => void viewFile('pme-documents', document.storage_path, 'document.read')}
                />
              ) : null}
            </Card>
          ))}
          {!detail.documents.length && canReadDocuments ? <BodyText muted>Aucun document administratif visible.</BodyText> : null}

          <SectionTitle>Rendez-vous et inspections</SectionTitle>
          {canCreateFieldReport && !detail.appointments.some(item => ['PLANIFIEE', 'REPORTEE'].includes(item.status)) ? <InspectorReportForm
            pmeId={pmeId}
            pme={detail.pme}
            userId={session?.user.id || ''}
            online={online}
            draftId={draftParam}
            inspectorName={session?.user.user_metadata?.full_name || session?.user.email || ''}
            onSaved={async () => { setNotice('Rapport enregistré.'); await load() }}
          /> : null}
          {!canReadInspections ? <BodyText muted>La permission inspection.read n’est pas accordée.</BodyText> : null}
          {detail.appointments.map(item => (
            <Card key={`appointment-${item.id}`}>
              <Text style={styles.itemTitle}>{new Date(item.scheduled_at).toLocaleString('fr-FR')}</Text>
              <Text style={styles.meta}>{item.location} · {item.status.replaceAll('_', ' ')}</Text>
              <Text style={styles.meta}>Agent : {item.inspector_name || 'Non renseigné'}</Text>
              {item.instructions ? <BodyText>{item.instructions}</BodyText> : null}
              {canCreateFieldReport && ['PLANIFIEE', 'REPORTEE'].includes(item.status) && !detail.reports.some(report => report.appointment_id === item.id) ? (
                <ActionButton
                  label="Ouvrir l’inspection planifiée"
                  secondary
                  onPress={() => router.push({ pathname: '/(tabs)/inspections', params: { appointmentId: String(item.id) } })}
                />
              ) : null}
            </Card>
          ))}
          {detail.reports.map(report => (
            <Card key={`report-${report.id}`}>
              <Text style={styles.itemTitle}>Rapport — {report.inspection_date}</Text>
              <Badge tone="green">Synchronisé</Badge>
              <Badge tone={report.result === 'CONFORME' ? 'green' : 'orange'}>{report.result.replaceAll('_', ' ')}</Badge>
              <Text style={styles.meta}>Visite validée : {report.visited_at ? new Date(report.visited_at).toLocaleString('fr-FR') : 'heure non renseignée'}</Text>
              <Text style={styles.meta}>Position : {report.visit_latitude != null && report.visit_longitude != null ? `${report.visit_latitude.toFixed(6)}, ${report.visit_longitude.toFixed(6)}` : report.visit_location_status === 'denied' ? 'GPS refusé' : 'non disponible'}</Text>
              <Text style={styles.meta}>Agent : {report.inspector_name}</Text>
              <BodyText>{report.observations}</BodyText>
              {report.non_conformities ? <BodyText>Non-conformités : {report.non_conformities}</BodyText> : null}
              {report.recommendations ? <BodyText>Recommandations : {report.recommendations}</BodyText> : null}
              {report.follow_up ? <BodyText>Suites à donner : {report.follow_up}</BodyText> : null}
            </Card>
          ))}
          {!detail.appointments.length && !detail.reports.length && canReadInspections ? <BodyText muted>Aucun rendez-vous ou rapport accessible.</BodyText> : null}

          {canSchedule ? (
            <Card>
              <SectionTitle>Planifier un rendez-vous</SectionTitle>
              <BodyText muted>Ce parcours affecte l’inspection au compte agent connecté. Le contrôle final appartient aux règles serveur.</BodyText>
              <FormField
                label="Date (AAAA-MM-JJ)"
                value={scheduleDate}
                onChangeText={setScheduleDate}
                placeholder="2026-12-15"
                keyboardType="numbers-and-punctuation"
                maxLength={10}
              />
              <FormField
                label="Heure (HH:MM)"
                value={scheduleTime}
                onChangeText={setScheduleTime}
                placeholder="09:00"
                keyboardType="numbers-and-punctuation"
                maxLength={5}
              />
              <FormField
                label="Lieu"
                value={scheduleLocation}
                onChangeText={setScheduleLocation}
                placeholder="Lieu du rendez-vous"
              />
              <FormField
                label="Instructions (facultatif)"
                value={scheduleInstructions}
                onChangeText={setScheduleInstructions}
                placeholder="Consignes pour l’inspection"
                multiline
                numberOfLines={3}
              />
              <ActionButton label="Confirmer la planification" onPress={() => void scheduleAppointment()} loading={scheduling} />
            </Card>
          ) : null}

          {detail.physicalDocuments.length ? (
            <>
              <SectionTitle>Pièces physiques contrôlées</SectionTitle>
              {detail.physicalDocuments.map(document => (
                <Card key={`physical-${document.id}`}>
                  <Text style={styles.itemTitle}>{document.document_name}</Text>
                  <Text style={styles.meta}>{document.status.replaceAll('_', ' ')}{document.is_expected ? ' · attendu' : ''}</Text>
                  {document.observations ? <BodyText>{document.observations}</BodyText> : null}
                </Card>
              ))}
            </>
          ) : null}

          {detail.attachments.length ? (
            <>
              <SectionTitle>Pièces jointes d’inspection</SectionTitle>
              {detail.attachments.map(attachment => (
                <Card key={`attachment-${attachment.id}`}>
                  <Text style={styles.itemTitle}>{attachment.file_name}</Text>
                  <Text style={styles.meta}>{attachment.mime_type} · {Math.ceil(attachment.file_size / 1024)} Ko</Text>
                  <Text style={styles.meta}>{attachment.capture_source === 'camera' ? 'Preuve prise en direct' : 'Pièce importée / complémentaire'} · capture : {attachment.captured_at ? new Date(attachment.captured_at).toLocaleString('fr-FR') : 'heure non renseignée'}</Text>
                  {attachment.capture_source === 'camera' ? <Text style={styles.meta}>GPS photo : {attachment.latitude != null && attachment.longitude != null ? `${attachment.latitude.toFixed(6)}, ${attachment.longitude.toFixed(6)}` : attachment.location_status === 'denied' ? 'autorisation refusée' : 'indisponible'}</Text> : null}
                  <ActionButton
                    label="Ouvrir la pièce privée"
                    secondary
                    onPress={() => void viewFile('pme-inspection-files', attachment.storage_path, 'inspection.read')}
                  />
                </Card>
              ))}
            </>
          ) : null}

          {canUpload && canReadInspections && detail.reports.length ? (
            <Card>
              <SectionTitle>Ajouter une pièce au rapport récent</SectionTitle>
              <BodyText muted>Formats : PDF, JPEG ou PNG · 10 Mo maximum. Le serveur revalide l’autorisation avant l’envoi.</BodyText>
              <ActionButton label="Choisir un fichier" onPress={() => void chooseDocument()} loading={uploading} />
              <ActionButton label="Prendre une photo" onPress={() => void takePhoto()} secondary loading={uploading} />
            </Card>
          ) : null}

          <SectionTitle>Historique du dossier</SectionTitle>
          {detail.dossierHistory.map(entry => (
            <Card key={`history-${entry.id}`}>
              <Text style={styles.itemTitle}>{entry.event_type.replaceAll('_', ' ')}</Text>
              <Text style={styles.meta}>{new Date(entry.created_at).toLocaleString('fr-FR')}</Text>
              {entry.new_status ? <Text style={styles.meta}>Nouveau statut : {entry.new_status.replaceAll('_', ' ')}</Text> : null}
              {entry.observations ? <BodyText>{entry.observations}</BodyText> : null}
            </Card>
          ))}
          {!detail.dossierHistory.length ? <BodyText muted>Aucun événement d’historique visible.</BodyText> : null}
        </>
      ) : null}
    </Page>
  )
}

function InfoRow({ label, value }: { label: string; value: string | null }) {
  if (!value) return null
  return <View style={styles.infoRow}><Text style={styles.label}>{label}</Text><Text selectable style={styles.value}>{value}</Text></View>
}

function InspectorReportForm({ pmeId, pme, userId, online, inspectorName, draftId, onSaved }: {
  pmeId: number
  pme: Detail['pme']
  userId: string
  online: boolean
  draftId?: string
  inspectorName: string
  onSaved: () => Promise<void>
}) {
  const [expanded, setExpanded] = useState(false)
  const [result, setResult] = useState('CONFORME')
  const [observations, setObservations] = useState('')
  const [nonConformities, setNonConformities] = useState('')
  const [recommendations, setRecommendations] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [files, setFiles] = useState<UploadedAttachment[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [visitAt, setVisitAt] = useState<string | null>(null)
  const [visitLocation, setVisitLocation] = useState<{ latitude: number; longitude: number } | null>(null)
  const [locationStatus, setLocationStatus] = useState<'captured' | 'denied' | 'unavailable'>('unavailable')
  const [localDraftId, setLocalDraftId] = useState<string | undefined>(draftId)
  useEffect(() => {
    if (!draftId || !userId) return
    void readInspectionQueue(userId).then(entries => {
      const draft = entries.find(item => item.operationId === draftId && item.pmeId === pmeId)
      if (!draft) return
      setLocalDraftId(draft.operationId); setResult(draft.report.result); setObservations(draft.report.observations)
      setNonConformities(draft.report.nonConformities); setRecommendations(draft.report.recommendations); setFollowUp(draft.report.followUp)
      setVisitAt(draft.report.visitedAt); setVisitLocation(draft.report.visitLatitude != null && draft.report.visitLongitude != null ? { latitude: draft.report.visitLatitude, longitude: draft.report.visitLongitude } : null)
      setLocationStatus(draft.report.visitLocationStatus); setFiles(draft.photos as unknown as UploadedAttachment[]); setExpanded(true)
    }).catch(() => setError('Impossible de charger le brouillon local.'))
  }, [draftId, pmeId, userId])
  const startVisit = async () => {
    setVisitAt(new Date().toISOString())
    setError('')
    try {
      const permission = await Location.requestForegroundPermissionsAsync()
      if (!permission.granted) { setVisitLocation(null); setLocationStatus('denied'); setNotice('Visite horodatée; autorisation GPS refusée, aucune position enregistrée.'); return }
      const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
      setVisitLocation({ latitude: location.coords.latitude, longitude: location.coords.longitude })
      setLocationStatus('captured')
      setNotice('Position GPS réelle obtenue pour cette visite.')
    } catch {
      setVisitLocation(null); setLocationStatus('unavailable'); setNotice('Visite horodatée; GPS indisponible, aucune position enregistrée.')
    }
  }
  const capture = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync()
    if (!permission.granted) { setError('Autorisation caméra refusée.'); return }
    const photo = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
    if (!photo.canceled) {
      const capturedAt = new Date().toISOString()
      let photoLocation = { latitude: null as number | null, longitude: null as number | null, status: 'unavailable' as 'captured' | 'denied' | 'unavailable' }
      try {
        const permission = await Location.requestForegroundPermissionsAsync()
        if (!permission.granted) photoLocation.status = 'denied'
        else {
          const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
          photoLocation = { latitude: position.coords.latitude, longitude: position.coords.longitude, status: 'captured' }
        }
      } catch { photoLocation.status = 'unavailable' }
      setFiles(current => [...current, { ...photo.assets[0], captureSource: 'camera', capturedAt, latitude: photoLocation.latitude, longitude: photoLocation.longitude, locationStatus: photoLocation.status }])
      setNotice(photoLocation.status === 'captured' ? 'Preuve caméra prise avec une position GPS réelle.' : photoLocation.status === 'denied' ? 'Photo caméra enregistrée sans GPS : autorisation refusée.' : 'Photo caméra enregistrée sans GPS : position indisponible.')
    }
  }
  const gallery = async () => {
    const selected = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, quality: 1 })
    if (!selected.canceled) setFiles(current => [...current, ...selected.assets.map(asset => ({ ...asset, captureSource: 'gallery' as const, locationStatus: 'unavailable' as const }))])
  }
  const submit = async () => {
    if (!observations.trim()) { setError('Les observations sont obligatoires.'); return }
    setBusy(true); setError(''); setNotice('')
    try {
      const visitedAt = visitAt || new Date().toISOString()
      const reportData = { result, observations, inspectionDate: visitedAt.slice(0, 10), inspectorName, visitedAt, recommendations, followUp, nonConformities, visitLatitude: visitLocation?.latitude ?? null, visitLongitude: visitLocation?.longitude ?? null, visitLocationStatus: locationStatus }
      if (localDraftId) await replaceQueuedInspectionPhotos(userId, localDraftId, files)
      const queued = localDraftId
        ? await updateQueuedInspection(userId, localDraftId, { report: reportData, status: 'pending', error: undefined })
        : await enqueueInspection({ userId, pme, pmeId, report: reportData }, files)
      if (!queued) throw new Error('Le brouillon local n’existe plus sur ce téléphone.')
      if (!online) {
        setNotice(`Brouillon enregistré localement · ${queued.photos.length} photo(s) en attente de synchronisation.`)
        setExpanded(false)
      } else {
        await syncPendingInspections(userId)
        const pending = (await readInspectionQueue(userId)).find(item => item.operationId === queued.operationId)
        if (pending) throw new Error(pending.error || 'Le serveur n’a pas confirmé toutes les photos; la file locale les conserve pour une nouvelle tentative.')
        setNotice('Rapport et pièces confirmés sur le serveur.')
        setExpanded(false)
        await onSaved()
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Enregistrement du rapport impossible.')
      setNotice('Le rapport ou certaines photos ne sont pas confirmés sur le serveur. Gardez cette fiche ouverte et réessayez.')
    } finally { setBusy(false) }
  }
  const saveDraft = async () => {
    if (!userId) { setError('Aucun compte inspecteur actif.'); return }
    setBusy(true); setError('')
    try {
      const visitedAt = visitAt || new Date().toISOString()
      const reportData = { result, observations, inspectionDate: visitedAt.slice(0, 10), inspectorName, visitedAt, recommendations, followUp, nonConformities, visitLatitude: visitLocation?.latitude ?? null, visitLongitude: visitLocation?.longitude ?? null, visitLocationStatus: locationStatus }
      if (localDraftId) await replaceQueuedInspectionPhotos(userId, localDraftId, files)
      const draft = localDraftId
        ? await updateQueuedInspection(userId, localDraftId, { report: reportData, status: 'local_draft', error: undefined })
        : await enqueueInspection({ userId, pme, pmeId, report: reportData }, files, 'local_draft')
      if (!draft) throw new Error('Impossible de sauvegarder le brouillon sur ce téléphone.')
      setLocalDraftId(draft.operationId); setNotice('Brouillon local enregistré sur ce téléphone.'); setExpanded(false)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Échec de sauvegarde du brouillon local.') }
    finally { setBusy(false) }
  }
  return <Card>
    <SectionTitle>Inspection de cette PME</SectionTitle>
    {!expanded ? <ActionButton label="Créer un rapport d’inspection" onPress={() => setExpanded(true)} /> : <View style={styles.reportForm}>
      <ActionButton label={visitAt ? 'Actualiser la position GPS de la visite' : 'Commencer la visite et relever le GPS'} onPress={() => void startVisit()} secondary />
      <Text style={styles.meta}>Heure de validation de visite : {visitAt ? new Date(visitAt).toLocaleString('fr-FR') : 'non validée'} · GPS : {visitLocation ? `${visitLocation.latitude.toFixed(6)}, ${visitLocation.longitude.toFixed(6)}` : locationStatus === 'denied' ? 'autorisation refusée' : 'indisponible'} · champs administratifs en lecture seule</Text>
      <View style={styles.actions}>{['CONFORME', 'NON_CONFORME', 'REINSPECTION_REQUISE'].map(value => <Pressable key={value} onPress={() => setResult(value)} style={[styles.resultChoice, result === value && styles.resultChoiceSelected]}><Text>{value.replaceAll('_', ' ')}</Text></Pressable>)}</View>
      <TextInput style={[styles.input, styles.multiline]} value={observations} onChangeText={setObservations} placeholder="Observations et constats" multiline />
      <TextInput style={[styles.input, styles.multiline]} value={nonConformities} onChangeText={setNonConformities} placeholder="Non-conformités constatées" multiline />
      <TextInput style={[styles.input, styles.multiline]} value={recommendations} onChangeText={setRecommendations} placeholder="Recommandations" multiline />
      <TextInput style={[styles.input, styles.multiline]} value={followUp} onChangeText={setFollowUp} placeholder="Suites à donner" multiline />
      <View style={styles.actions}><ActionButton label="Ouvrir l’appareil photo" onPress={() => void capture().catch(reason => setError(String(reason)))} secondary /><ActionButton label="Importer depuis la galerie" onPress={() => void gallery().catch(reason => setError(String(reason)))} secondary /></View>
      <Text style={styles.meta}>Une photo caméra est la preuve de présence; une image de galerie reste une pièce complémentaire.</Text>
      {files.map((file, index) => <View key={`${file.uri}-${index}`} style={styles.photoRow}><Image source={{ uri: file.uri }} style={styles.preview} /><Text style={styles.meta}>{file.captureSource === 'camera' ? `Preuve caméra · capture ${file.capturedAt ? new Date(file.capturedAt).toLocaleString('fr-FR') : 'heure inconnue'}` : 'Pièce complémentaire · galerie'}</Text><Pressable onPress={() => setFiles(current => current.filter((_, itemIndex) => itemIndex !== index))}><Text style={styles.remove}>Supprimer</Text></Pressable></View>)}
      {notice ? <BodyText>{notice}</BodyText> : null}{error ? <ErrorState message={error} /> : null}
      <View style={styles.actions}><ActionButton label="Annuler" secondary onPress={() => setExpanded(false)} /><ActionButton label="Enregistrer brouillon local" secondary loading={busy} onPress={() => void saveDraft()} /><ActionButton label="Soumettre le rapport" loading={busy} onPress={() => void submit()} /></View>
    </View>}
  </Card>
}

const styles = StyleSheet.create({
  back: { minHeight: 40, justifyContent: 'center', alignSelf: 'flex-start' },
  backText: { color: colors.green, fontSize: 15, fontWeight: '800' },
  itemTitle: { color: colors.green, fontSize: 14, fontWeight: '800' },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  infoRow: { gap: 2 },
  label: { color: colors.muted, fontSize: 11, fontWeight: '700' },
  value: { color: colors.ink, fontSize: 14, lineHeight: 20 },
  input: { minHeight: 46, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: colors.line, borderRadius: 10, color: colors.ink, backgroundColor: colors.white, fontSize: 15 },
  multiline: { minHeight: 82, textAlignVertical: 'top' },
  reportForm: { gap: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  resultChoice: { padding: 9, borderRadius: 9, backgroundColor: colors.line },
  resultChoiceSelected: { backgroundColor: '#dcebe2', borderColor: colors.green, borderWidth: 1 },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  preview: { width: 56, height: 56, borderRadius: 8 },
  remove: { color: '#a33', fontSize: 12, fontWeight: '700' },
})
