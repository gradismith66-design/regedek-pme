import { useCallback, useState } from 'react'
import { Redirect, useFocusEffect, useRouter } from 'expo-router'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'

import { useAuth } from '@/src/auth/AuthProvider'
import { isInspectionOnlyRole } from '@/src/auth/inspectionAccess'
import { Badge, BodyText, Card, ErrorState, Header, LoadingState, Page } from '@/src/components/Ui'
import { authorizationLabels, fetchPmes, type Pme } from '@/src/lib/data'
import { colors } from '@/src/theme'

export default function PmesScreen() {
  const router = useRouter()
  const { accessVerified, permissions, online, role } = useAuth()
  const inspectionOnlyAgent = isInspectionOnlyRole(role)
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<Pme[]>([])
  const [count, setCount] = useState(0)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const canRead = permissions.includes('pme.read')
  const pageSize = 30

  const load = useCallback(async () => {
    if (inspectionOnlyAgent || !online || !accessVerified || !canRead) {
      setRows([])
      setCount(0)
      setLoading(false)
      setError(!online ? 'Connecte-toi au réseau pour revalider l’accès aux PME.' : '')
      return
    }
    setLoading(true)
    setError('')
    try {
      const result = await fetchPmes(search, page * pageSize, pageSize)
      setRows(result.rows)
      setCount(result.count)
    } catch (reason) {
      setRows([])
      setCount(0)
      setError(reason instanceof Error ? reason.message : 'Chargement des PME impossible.')
    } finally {
      setLoading(false)
    }
  }, [inspectionOnlyAgent, online, accessVerified, canRead, search, page])

  useFocusEffect(useCallback(() => {
    void load()
    return () => undefined
  }, [load]))

  if (inspectionOnlyAgent) return <Redirect href="/(tabs)/inspections" />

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
      {loading && !rows.length ? <LoadingState label="Chargement des PME…" /> : null}
      {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
      {!loading && !error && !rows.length ? <BodyText muted>Aucune PME accessible ne correspond à la recherche.</BodyText> : null}
      {rows.map(pme => (
        <PmeCard key={pme.id} pme={pme} onPress={() => router.push(`/pmes/${pme.id}`)} />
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

function PmeCard({ pme, onPress }: { pme: Pme; onPress: () => void }) {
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
  pressed: { opacity: 0.7 },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 8 },
  pageButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 10 },
  pageButtonText: { color: colors.green, fontSize: 13, fontWeight: '800' },
  pageCount: { color: colors.muted, fontSize: 12 },
})
