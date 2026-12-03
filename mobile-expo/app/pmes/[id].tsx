import { useCallback, useState } from 'react'
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { useAuth } from '@/src/auth/AuthProvider'
import { isInspectionOnlyRole } from '@/src/auth/inspectionAccess'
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

type Detail = Awaited<ReturnType<typeof fetchPmeDetail>>

export default function PmeDetailScreen() {
  const router = useRouter()
  const { id: routeId } = useLocalSearchParams<{ id: string }>()
  const pmeId = Number(routeId)
  const { online, accessVerified, permissions, session, role, refreshAccess } = useAuth()
  const inspectionOnlyAgent = isInspectionOnlyRole(role)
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
  const canSchedule = canUpload && (role === 'agent' || role === 'admin')

  const load = useCallback(async () => {
    if (inspectionOnlyAgent) {
      setDetail(null)
      setLoading(false)
      return
    }
    if (!Number.isSafeInteger(pmeId) || pmeId < 1) {
      setDetail(null)
      setError('Identifiant PME invalide.')
      return
    }
    if (!online || !accessVerified || !canRead) {
      setDetail(null)
      setError(!online ? 'Connexion requise pour revalider les accès à cette PME.' : '')
      return
    }
    setLoading(true)
    setError('')
    try {
      setDetail(await fetchPmeDetail(pmeId, permissions))
    } catch (reason) {
      setDetail(null)
      setError(reason instanceof Error ? reason.message : 'Chargement de la fiche PME impossible.')
    } finally {
      setLoading(false)
    }
  }, [pmeId, inspectionOnlyAgent, online, accessVerified, canRead, permissions])

  useFocusEffect(useCallback(() => {
    void load()
    return () => undefined
  }, [load]))

  if (inspectionOnlyAgent) return <Redirect href="/(tabs)/inspections" />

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
          {!canReadInspections ? <BodyText muted>La permission inspection.read n’est pas accordée.</BodyText> : null}
          {detail.appointments.map(item => (
            <Card key={`appointment-${item.id}`}>
              <Text style={styles.itemTitle}>{new Date(item.scheduled_at).toLocaleString('fr-FR')}</Text>
              <Text style={styles.meta}>{item.location} · {item.status.replaceAll('_', ' ')}</Text>
              <Text style={styles.meta}>Agent : {item.inspector_name || 'Non renseigné'}</Text>
              {item.instructions ? <BodyText>{item.instructions}</BodyText> : null}
            </Card>
          ))}
          {detail.reports.map(report => (
            <Card key={`report-${report.id}`}>
              <Text style={styles.itemTitle}>Rapport — {report.inspection_date}</Text>
              <Badge tone={report.result === 'CONFORME' ? 'green' : 'orange'}>{report.result.replaceAll('_', ' ')}</Badge>
              <Text style={styles.meta}>Agent : {report.inspector_name}</Text>
              <BodyText>{report.observations}</BodyText>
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

const styles = StyleSheet.create({
  back: { minHeight: 40, justifyContent: 'center', alignSelf: 'flex-start' },
  backText: { color: colors.green, fontSize: 15, fontWeight: '800' },
  itemTitle: { color: colors.green, fontSize: 14, fontWeight: '800' },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  infoRow: { gap: 2 },
  label: { color: colors.muted, fontSize: 11, fontWeight: '700' },
  value: { color: colors.ink, fontSize: 14, lineHeight: 20 },
})
