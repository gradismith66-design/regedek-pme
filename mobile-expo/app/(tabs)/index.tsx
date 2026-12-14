import { useCallback, useState } from 'react'
import { useFocusEffect, useRouter } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { useAuth } from '@/src/auth/AuthProvider'
import { isInspectionOnlyRole } from '@/src/auth/inspectionAccess'
import { ActionButton, Badge, BodyText, Card, ErrorState, Header, LoadingState, Page, SectionTitle } from '@/src/components/Ui'
import { fetchDashboard, fetchInspectorDashboardStats, type InspectionReport, type InspectorDashboardStats } from '@/src/lib/data'
import { colors } from '@/src/theme'

type DashboardData = Awaited<ReturnType<typeof fetchDashboard>>

export default function HomeScreen() {
  const router = useRouter()
  const { permissions, accessVerified, online, session, role } = useAuth()
  const inspectionOnlyAgent = isInspectionOnlyRole(role)
  const [data, setData] = useState<DashboardData | null>(null)
  const [inspectorStats, setInspectorStats] = useState<InspectorDashboardStats | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const canRead = permissions.includes('pme.read')
  const canReadInspections = permissions.includes('inspection.read')

  const load = useCallback(async () => {
    if (!online || !accessVerified || (!inspectionOnlyAgent && !canRead)) {
      setData(null)
      setInspectorStats(null)
      setLoading(false)
      setError(!online ? 'Connexion requise. Aucune donnée privée n’est conservée hors connexion.' : '')
      return
    }
    setLoading(true)
    setError('')
    try {
      if (inspectionOnlyAgent) {
        setData(null)
        setInspectorStats(await fetchInspectorDashboardStats())
      } else {
        setInspectorStats(null)
        setData(await fetchDashboard(canReadInspections))
      }
    } catch (reason) {
      setData(null)
      setInspectorStats(null)
      setError(reason instanceof Error ? reason.message : 'Chargement du tableau de bord impossible.')
    } finally {
      setLoading(false)
    }
  }, [inspectionOnlyAgent, online, accessVerified, canRead, canReadInspections])

  useFocusEffect(useCallback(() => {
    void load()
    return () => undefined
  }, [load]))

  return (
    <Page>
      <Header
        title={inspectionOnlyAgent ? 'Tableau de bord des inspections' : 'Tableau de bord'}
        subtitle={`Session de ${session?.user.email || 'personnel autorisé'}`}
      />
      {!online ? (
        <ErrorState message="Hors connexion : les données privées et les documents ne sont pas affichés ni conservés localement." onRetry={() => void load()} />
      ) : !accessVerified ? (
        <ErrorState message="Les permissions doivent être revalidées par Supabase avant de lire les données." onRetry={() => void load()} />
      ) : !inspectionOnlyAgent && !canRead ? (
        <ErrorState message="Le serveur n’a pas accordé pme.read à cette session." />
      ) : loading && !data && !inspectorStats ? (
        <LoadingState label="Lecture du tableau de bord sécurisé…" />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : inspectionOnlyAgent && inspectorStats ? (
        <>
          <View style={styles.metrics}>
            {[
              ['PME enregistrées', inspectorStats.total_pmes, 'all'],
              ['PME autorisées', inspectorStats.authorized_pmes, 'authorized'],
              ['En attente d’inspection', inspectorStats.pending_inspection_pmes, 'pending'],
              ['Déjà inspectées', inspectorStats.inspected_pmes, 'inspected'],
              ['Non conformes', inspectorStats.non_compliant_pmes, 'non_compliant'],
            ].map(([label, value, filter]) => (
              <Pressable
                key={String(label)}
                accessibilityRole="button"
                accessibilityLabel={`Afficher ${String(label).toLocaleLowerCase('fr')}`}
                onPress={() => router.push({ pathname: '/(tabs)/pmes', params: { filter: String(filter) } })}
                style={({ pressed }) => [styles.metricPressable, pressed && styles.metricPressed]}
              >
                <Card style={styles.metric}>
                  <Text style={styles.metricValue}>{Number(value).toLocaleString('fr-FR')}</Text>
                  <Text style={styles.metricLabel}>{String(label)}</Text>
                </Card>
              </Pressable>
            ))}
          </View>
          <BodyText muted>Statistiques globales en lecture seule. Les inspections et informations détaillées restent limitées aux affectations du compte.</BodyText>
          <ActionButton label="Consulter la liste des PME" onPress={() => router.push('/(tabs)/pmes')} secondary />
          <ActionButton label="Consulter mes inspections" onPress={() => router.push('/(tabs)/inspections')} />
        </>
      ) : data ? (
        <>
          <View style={styles.metrics}>
            <Card style={styles.metric}>
              <Text style={styles.metricValue}>{data.pmeCount}</Text>
              <Text style={styles.metricLabel}>PME accessibles</Text>
            </Card>
            {canReadInspections ? (
              <Card style={styles.metric}>
                <Text style={styles.metricValue}>{data.inspectionsPending}</Text>
                <Text style={styles.metricLabel}>Rendez-vous à venir</Text>
              </Card>
            ) : null}
          </View>

          <Card>
            <SectionTitle>Accès et sécurité</SectionTitle>
            <BodyText>
              Le profil et les permissions proviennent du serveur. Les données sont chargées selon les politiques RLS de Supabase.
            </BodyText>
            <Badge tone={online && accessVerified ? 'green' : 'orange'}>
              {online && accessVerified ? 'Accès serveur vérifié' : 'Accès non vérifié'}
            </Badge>
          </Card>

          <View style={styles.sectionHeader}>
            <SectionTitle>Rapports récents</SectionTitle>
            {canReadInspections ? (
              <Pressable onPress={() => router.push('/(tabs)/inspections')}>
                <Text style={styles.link}>Tout voir</Text>
              </Pressable>
            ) : null}
          </View>
          {data.recentReports.length ? data.recentReports.map(report => (
            <ReportCard key={report.id} report={report} onPress={() => router.push(`/pmes/${report.pme_id}`)} />
          )) : <BodyText muted>Aucun rapport visible.</BodyText>}
          <ActionButton label="Parcourir les PME" onPress={() => router.push('/(tabs)/pmes')} secondary />
        </>
      ) : null}
    </Page>
  )
}

function ReportCard({ report, onPress }: { report: InspectionReport; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress}>
      <Card>
        <View style={styles.reportHeading}>
          <Text style={styles.reportTitle}>Rapport PME {report.pme_id}</Text>
          <Badge tone={report.result === 'CONFORME' ? 'green' : 'orange'}>{report.result.replaceAll('_', ' ')}</Badge>
        </View>
        <Text style={styles.reportMeta}>{report.inspection_date} · {report.inspector_name}</Text>
        <Text style={styles.reportBody} numberOfLines={3}>{report.observations}</Text>
      </Card>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metricPressable: { width: '48%' },
  metricPressed: { opacity: 0.75 },
  metric: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 104 },
  metricValue: { color: colors.green, fontSize: 28, fontWeight: '900' },
  metricLabel: { color: colors.muted, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  link: { color: colors.greenMid, fontSize: 13, fontWeight: '800' },
  reportHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  reportTitle: { flex: 1, color: colors.ink, fontSize: 14, fontWeight: '800' },
  reportMeta: { color: colors.muted, fontSize: 12 },
  reportBody: { color: colors.ink, fontSize: 13, lineHeight: 19 },
})
