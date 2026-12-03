import { useState } from 'react'
import { Alert, StyleSheet, Text } from 'react-native'
import { useRouter } from 'expo-router'

import { useAuth } from '@/src/auth/AuthProvider'
import { isInspectionOnlyRole } from '@/src/auth/inspectionAccess'
import { ActionButton, Badge, BodyText, Card, ErrorState, Header, Page, SectionTitle } from '@/src/components/Ui'
import { colors } from '@/src/theme'

const roleLabels: Record<string, string> = {
  admin: 'Administrateur',
  supervisor: 'Superviseur',
  agent: 'Agent',
  inspecteur: 'Agent inspecteur',
  reader: 'Lecteur',
  custom: 'Personnalisé',
}

export default function ProfileScreen() {
  const router = useRouter()
  const { session, role, permissions, accessVerified, online, signOut } = useAuth()
  const inspectionOnlyRole = isInspectionOnlyRole(role)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const confirmSignOut = () => Alert.alert(
    'Déconnexion',
    'La session locale sécurisée sera supprimée de cet appareil.',
    [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Se déconnecter',
        style: 'destructive',
        onPress: () => {
          setBusy(true)
          setError('')
          void signOut().then(() => router.replace('/login')).catch(reason => {
            setError(reason instanceof Error ? reason.message : 'Déconnexion impossible.')
          }).finally(() => setBusy(false))
        },
      },
    ],
  )

  return (
    <Page>
      <Header title={inspectionOnlyRole ? 'Réglages' : 'Profil'} subtitle="Informations du compte connecté." />
      <>
        <Card>
          <SectionTitle>Compte</SectionTitle>
          <Text style={styles.email}>{session?.user.user_metadata?.full_name || session?.user.user_metadata?.name || 'Nom non renseigné'}</Text>
          <Text style={styles.email}>{session?.user.email || 'Compte sans adresse e-mail'}</Text>
          <Badge tone={accessVerified ? 'green' : 'red'}>
            {accessVerified ? 'Vérifié par le serveur' : 'Non vérifié'}
          </Badge>
          <BodyText>Rôle issu du profil serveur : {role ? roleLabels[role] || role : 'non confirmé'}.</BodyText>
          {!online ? <ErrorState message="Hors connexion : aucune donnée métier privée ne reste affichée." /> : null}
        </Card>
        {!inspectionOnlyRole ? <Card>
          <SectionTitle>Permissions actuelles</SectionTitle>
          {permissions.length && accessVerified
            ? permissions.map(permission => <Text style={styles.permission} key={permission}>•  {permission}</Text>)
            : <BodyText muted>Aucune permission validée actuellement.</BodyText>}
        </Card> : null}
        {error ? <ErrorState message={error} /> : null}
        <ActionButton label="Se déconnecter" onPress={confirmSignOut} loading={busy} secondary />
      </>
      <BodyText muted>La session est stockée via Android Keystore/Expo SecureStore. Les données métier ne sont pas persistées hors connexion.</BodyText>
    </Page>
  )
}

const styles = StyleSheet.create({
  email: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  permission: { color: colors.muted, fontSize: 13, lineHeight: 21 },
})
