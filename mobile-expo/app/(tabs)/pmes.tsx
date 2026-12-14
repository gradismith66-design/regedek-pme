import { useCallback, useState } from 'react'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'

import { useAuth } from '@/src/auth/AuthProvider'
import { Badge, BodyText, Card, ErrorState, Header, LoadingState, Page } from '@/src/components/Ui'
import { authorizationLabels, fetchPmes, fetchScheduledAppointments, type Appointment, type Pme } from '@/src/lib/data'
import { cachePmes, readCachedPmes } from '@/src/lib/inspectionQueue'
import { colors } from '@/src/theme'

export default function PmesScreen() {
  const router = useRouter()
  const { filter: requestedFilter } = useLocalSearchParams<{ filter?: string }>()
  const { accessVerified, permissions, online, session, role } = useAuth()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState(() => {
    if (role !== 'inspecteur' || !requestedFilter) return ''
    const filters: Record<string, string> = {
      all: '',
      authorized: 'authorization:AUTORISE',
      pending: 'authorization:EN_ATTENTE_INSPECTION',
      inspected: 'dashboard:INSPECTED',
      non_compliant: 'dashboard:NON_COMPLIANT',
    }
    return filters[requestedFilter] ?? ''
  })
  const [archivedOnly, setArchivedOnly] = useState(false)
  const [rows, setRows] = useState<Pme[]>([])
  const [scheduledAppointments, setScheduledAppointments] = useState<Appointment[]>([])
  const [count, setCount] = useState(0)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const canRead = permissions.includes('pme.read')
  const pageSize = 30

  const load = useCallback(async () => {
    if (!accessVerified || !canRead || !session) {
      setRows([]); setScheduledAppointments([]); setCount(0); setLoading(false); setError('')
      return
    }
    if (!online) {
      setScheduledAppointments([])
      if (role === 'inspecteur') {
        const cached = await readCachedPmes(session.user.id)
        const term = search.trim().toLocaleLowerCase('fr')
        const filtered = cached.filter(pme => (!term || [pme.nom, pme.authorization_reference, String(pme.id)].some(value => value?.toLocaleLowerCase('fr').includes(term)))
          && (!statusFilter || (statusFilter.startsWith('authorization:')
            ? pme.authorization_status === statusFilter.split(':')[1]
            : statusFilter.startsWith('dossier:')
              ? pme.dossier_status === statusFilter.split(':')[1]
              : statusFilter === 'dashboard:INSPECTED'
                ? true
                : statusFilter === 'dashboard:NON_COMPLIANT'
                  ? pme.authorization_status === 'NON_CONFORME'
                  : true))
          && (!archivedOnly || Boolean(pme.archived_at)))
        setRows(filtered.slice(page * pageSize, (page + 1) * pageSize)); setCount(filtered.length); setError('Données mises en cache sur ce téléphone; la liste complète nécessite une première synchronisation en ligne.')
      } else { setRows([]); setCount(0); setError('Connecte-toi au réseau pour revalider l’accès aux PME.') }
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const result = await fetchPmes(search, page * pageSize, pageSize, role === 'inspecteur', statusFilter, archivedOnly)
      setRows(result.rows)
      setCount(result.count)
      if (permissions.includes('inspection.read')) {
        try {
          setScheduledAppointments(await fetchScheduledAppointments(result.rows.map(pme => pme.id)))
        } catch {
          setScheduledAppointments([])
          setError('Liste des PME chargée, mais les inspections planifiées ne sont pas accessibles.')
        }
      } else {
        setScheduledAppointments([])
      }
      if (role === 'inspecteur') await cachePmes(session.user.id, result.rows)
    } catch (reason) {
      setRows([])
      setScheduledAppointments([])
      setCount(0)
      setError(reason instanceof Error ? reason.message : 'Chargement des PME impossible.')
    } finally {
      setLoading(false)
    }
  }, [online, accessVerified, canRead, search, page, role, session, pageSize, statusFilter, archivedOnly, permissions])

  useFocusEffect(useCallback(() => {
    void load()
    return () => undefined
  }, [load]))

  // Inspector role has read-only access to the complete PME register.

  return (
    <Page>
      <Header title="PME" subtitle="Résultats limités au périmètre autorisé côté serveur." />
      <TextInput
        accessibilityLabel="Rechercher une PME"
        placeholder="Rechercher par nom…"
        placeholderTextColor="#839087"
        value={search}
        onChangeText={value => {
          setPage(0)
          setSearch(value)
        }}
        style={styles.search}
        returnKeyType="search"
      />
      {role === 'inspecteur' ? <View style={styles.filters}>
        {[['', 'Tous'], ['dossier:EN_COURS_DE_VERIFICATION', 'En cours de traitement'], ['authorization:EN_ETUDE_ADMINISTRATIVE', 'Étude administrative'], ['authorization:EN_ATTENTE_INSPECTION', 'Attente inspection'], ['authorization:EN_ATTENTE_SIGNATURE', 'Attente signature'], ['authorization:AUTORISE', 'Autorisé'], ['dashboard:INSPECTED', 'Déjà inspectées'], ['authorization:NON_CONFORME', 'Non conforme'], ['authorization:EXPIRE', 'Expiré']].map(([value, label]) => <Pressable key={value || 'all'} onPress={() => { setStatusFilter(value); setArchivedOnly(false); setPage(0) }} style={[styles.filterChip, statusFilter === value && !archivedOnly && styles.filterChipSelected]}><Text style={styles.filterText}>{label}</Text></Pressable>)}
        <Pressable onPress={() => { setArchivedOnly(value => !value); setStatusFilter(''); setPage(0) }} style={[styles.filterChip, archivedOnly && styles.filterChipSelected]}><Text style={styles.filterText}>{archivedOnly ? 'PME archivées ✓' : 'PME archivées'}</Text></Pressable>
      </View> : null}
      {role === 'inspecteur' && online && session ? <Pressable accessibilityRole="button" onPress={() => void (async () => {
        setLoading(true); setError('')
        try {
          const all = await fetchPmes('', 0, 1000, true)
          await cachePmes(session.user.id, all.rows)
          setError(`${all.count} PME chargées sur ce téléphone pour consultation hors connexion.`)
        } catch (reason) { setError(reason instanceof Error ? reason.message : 'Mise en cache impossible.') }
        finally { setLoading(false) }
      })()} style={styles.offlineCacheButton}><Text style={styles.pageButtonText}>Charger le registre pour le mode hors connexion</Text></Pressable> : null}
      {loading && !rows.length ? <LoadingState label="Chargement des PME…" /> : null}
      {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
      {!loading && !error && !rows.length ? <BodyText muted>Aucune PME accessible ne correspond à la recherche.</BodyText> : null}
      {rows.map(pme => (
        <PmeCard
          key={pme.id}
          pme={pme}
          appointments={scheduledAppointments.filter(appointment => appointment.pme_id === pme.id)}
          onPress={() => router.push(`/pmes/${pme.id}`)}
        />
      ))}
      {count > pageSize ? (
        <View style={styles.pagination}>
          <Pressable
            accessibilityRole="button"
            disabled={page === 0 || loading}
            onPress={() => setPage(current => Math.max(0, current - 1))}
            style={styles.pageButton}
          >
            <Text style={styles.pageButtonText}>Précédent</Text>
          </Pressable>
          <Text style={styles.pageCount}>{page * pageSize + 1}–{Math.min((page + 1) * pageSize, count)} / {count}</Text>
          <Pressable
            accessibilityRole="button"
            disabled={(page + 1) * pageSize >= count || loading}
            onPress={() => setPage(current => current + 1)}
            style={styles.pageButton}
          >
            <Text style={styles.pageButtonText}>Suivant</Text>
          </Pressable>
        </View>
      ) : null}
    </Page>
  )
}

function PmeCard({ pme, appointments, onPress }: { pme: Pme; appointments: Appointment[]; onPress: () => void }) {
  const status = pme.authorization_status || ''
  const tone = status === 'AUTORISE' ? 'green' : status === 'NON_CONFORME' || status === 'EXPIRE' ? 'red' : 'orange'
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => pressed && styles.pressed}>
      <Card>
        <View style={styles.cardHeading}>
          <Text style={styles.pmeName}>{pme.nom}</Text>
          <Text style={styles.chevron}>›</Text>
        </View>
        <Text style={styles.pmeType}>{pme.type || 'Type non renseigné'}{pme.communes ? ` · ${pme.communes}` : ''}</Text>
        <Badge tone={tone}>{authorizationLabels[status] || 'Statut non renseigné'}</Badge>
        {pme.dossier_status ? <Text style={styles.pmeType}>Dossier : {pme.dossier_status.replaceAll('_', ' ').toLocaleLowerCase('fr')}</Text> : null}
        {appointments.map(appointment => (
          <View key={appointment.id} style={styles.appointmentSummary}>
            <Text style={styles.appointmentTitle}>{appointment.status === 'REPORTEE' ? 'Inspection reportée' : 'Inspection planifiée'}</Text>
            <Text style={styles.pmeType}>{new Date(appointment.scheduled_at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })} · {appointment.location || 'Lieu non renseigné'}</Text>
            <Text style={styles.pmeType}>Inspecteur : {appointment.inspector_name || 'Non renseigné'}</Text>
          </View>
        ))}
      </Card>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  search: { minHeight: 48, paddingHorizontal: 14, borderWidth: 1, borderColor: colors.line, borderRadius: 10, color: colors.ink, backgroundColor: colors.white, fontSize: 16 },
  cardHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  pmeName: { flex: 1, color: colors.green, fontSize: 15, fontWeight: '800', lineHeight: 20 },
  chevron: { color: colors.greenMid, fontSize: 25, lineHeight: 25 },
  pmeType: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  appointmentSummary: { gap: 2, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.line },
  appointmentTitle: { color: colors.blue, fontSize: 12, fontWeight: '800' },
  pressed: { opacity: 0.7 },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 8 },
  pageButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 10 },
  pageButtonText: { color: colors.green, fontSize: 13, fontWeight: '800' },
  pageCount: { color: colors.muted, fontSize: 12 },
  offlineCacheButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 9, backgroundColor: '#eaf4ed' },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  filterChip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 9, borderRadius: 18, backgroundColor: colors.line },
  filterChipSelected: { backgroundColor: '#cfe5d7' },
  filterText: { color: colors.ink, fontSize: 11, fontWeight: '700' },
})
