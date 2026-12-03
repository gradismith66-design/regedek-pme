import { Redirect } from 'expo-router'

import { LoadingState, Page } from '@/src/components/Ui'
import { useAuth } from '@/src/auth/AuthProvider'

export default function IndexRoute() {
  const { initialized, session, accessVerified } = useAuth()
  if (!initialized) return <Page><LoadingState label="Préparation de REGEDEK PME…" /></Page>
  if (session && accessVerified) return <Redirect href="/(tabs)" />
  return <Redirect href="/login" />
}
