import { useState } from 'react'
import { Redirect, useRouter } from 'expo-router'
import { KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native'

import { ActionButton, Card, FormField, Page } from '@/src/components/Ui'
import { useAuth } from '@/src/auth/AuthProvider'
import { colors } from '@/src/theme'

export default function LoginScreen() {
  const router = useRouter()
  const {
    session,
    accessVerified,
    accessError,
    configurationError,
    backendAvailable,
    online,
    signIn,
    signOut,
    refreshAccess,
  } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  if (session && accessVerified) return <Redirect href="/(tabs)" />

  const submit = async () => {
    setBusy(true)
    setNotice('')
    try {
      await signIn(email, password)
      router.replace('/(tabs)')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Connexion impossible.')
    } finally {
      setBusy(false)
    }
  }

  const retryVerification = async () => {
    setBusy(true)
    setNotice('')
    try {
      await refreshAccess()
      router.replace('/(tabs)')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Vérification serveur impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.top}>
          <Text style={styles.brand}>REGEDEK PME</Text>
          <Text style={styles.heading}>Application mobile</Text>
          <Text style={styles.subtitle}>Connecte-toi avec un compte du personnel autorisé.</Text>
        </View>

        {session ? (
          <Card>
            <Text style={styles.section}>Session à vérifier</Text>
            <Text style={styles.copy}>
              {session.user.email || 'Compte connecté'} — les permissions doivent être validées par le serveur avant tout accès aux données.
            </Text>
            {accessError ? <Text style={styles.error}>{accessError}</Text> : null}
            {notice ? <Text style={styles.error}>{notice}</Text> : null}
            <ActionButton label="Vérifier l’accès serveur" onPress={retryVerification} loading={busy} disabled={!online} />
            <ActionButton label="Déconnexion" onPress={() => void signOut()} secondary />
          </Card>
        ) : (
          <Card>
            <FormField
              label="Adresse e-mail"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              textContentType="emailAddress"
              returnKeyType="next"
            />
            <FormField
              label="Mot de passe"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="password"
              textContentType="password"
              onSubmitEditing={() => void submit()}
            />
            {!online ? <Text style={styles.error}>La connexion Internet est requise pour s’authentifier.</Text> : null}
            {configurationError ? <Text style={styles.error}>{configurationError}</Text> : null}
            {!backendAvailable && !configurationError ? (
              <Text style={styles.error}>Le backend de production n’est pas configuré dans cette version. Contacte l’administrateur REGEDEK.</Text>
            ) : null}
            {notice ? <Text accessibilityRole="alert" style={styles.error}>{notice}</Text> : null}
            <ActionButton label="Se connecter" onPress={() => void submit()} loading={busy} disabled={!online || !backendAvailable} />
            <Text style={styles.copy}>Aucun compte n’est créé dans l’application. Utilise un compte REGEDEK provisionné par un administrateur.</Text>
          </Card>
        )}
      </KeyboardAvoidingView>
    </Page>
  )
}

const styles = StyleSheet.create({
  top: { gap: 7, paddingTop: 16, paddingBottom: 8 },
  brand: { color: colors.greenMid, fontSize: 13, fontWeight: '900', letterSpacing: 1.5 },
  heading: { color: colors.green, fontSize: 29, fontWeight: '900' },
  subtitle: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  section: { color: colors.green, fontSize: 17, fontWeight: '800' },
  copy: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  error: { color: colors.red, fontSize: 13, lineHeight: 19 },
})
