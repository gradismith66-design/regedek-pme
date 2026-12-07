import { Redirect, Tabs } from 'expo-router'
import { useEffect } from 'react'
import { Text } from 'react-native'

import { useAuth } from '@/src/auth/AuthProvider'
import { isInspectionOnlyRole } from '@/src/auth/inspectionAccess'
import { colors } from '@/src/theme'
import { syncPendingInspections } from '@/src/lib/syncInspections'

export default function TabLayout() {
  const { session, role, accessVerified, online, permissions } = useAuth()
  useEffect(() => {
    if (role === 'inspecteur' && session && online && accessVerified && permissions.includes('inspection.create')) {
      void syncPendingInspections(session.user.id)
    }
  }, [session, role, online, accessVerified, permissions])
  if (!session || !accessVerified) return <Redirect href="/login" />
  const inspectionOnlyRole = isInspectionOnlyRole(role)

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.green,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { height: 64, paddingTop: 7, paddingBottom: 7, borderTopColor: colors.line },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: inspectionOnlyRole ? 'Tableau de bord' : 'Accueil', tabBarLabel: inspectionOnlyRole ? 'Tableau de bord' : 'Accueil', tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 19 }}>⌂</Text> }} />
      <Tabs.Screen name="pmes" options={inspectionOnlyRole
        ? { title: 'PME', tabBarLabel: 'PME', tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 17 }}>PME</Text> }
        : { title: 'PME', tabBarLabel: 'PME', tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 17 }}>▦</Text> }} />
      <Tabs.Screen name="inspections" options={{ title: 'Inspection', tabBarLabel: inspectionOnlyRole ? 'Inspection' : 'Terrain', tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 17 }}>✓</Text> }} />
      <Tabs.Screen name="profile" options={{ title: inspectionOnlyRole ? 'Réglages' : 'Profil', tabBarLabel: inspectionOnlyRole ? 'Réglages' : 'Profil', tabBarIcon: ({ color }) => <Text style={{ color, fontSize: 17 }}>●</Text> }} />
    </Tabs>
  )
}
