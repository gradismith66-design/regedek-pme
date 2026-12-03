import NetInfo from '@react-native-community/netinfo'
import { AppState, type AppStateStatus } from 'react-native'
import type { Session } from '@supabase/supabase-js'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'

import { supabase, supabaseConfigurationError } from '@/src/lib/supabase'

export type StaffRole = 'admin' | 'supervisor' | 'agent' | 'inspecteur' | 'reader' | 'custom' | 'disabled'

type AuthContextValue = {
  session: Session | null
  role: StaffRole | null
  permissions: string[]
  accessVerified: boolean
  initialized: boolean
  online: boolean
  accessError: string
  configurationError: string | null
  backendAvailable: boolean
  signIn: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  refreshAccess: () => Promise<string[]>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'Erreur inconnue.'
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null)
  const [role, setRole] = useState<StaffRole | null>(null)
  const [permissions, setPermissions] = useState<string[]>([])
  const [accessVerified, setAccessVerified] = useState(false)
  const [initialized, setInitialized] = useState(!supabase)
  const [online, setOnline] = useState(true)
  const [accessError, setAccessError] = useState('')
  const sessionRef = useRef<Session | null>(null)

  const verifyAccess = useCallback(async (expectedUserId?: string) => {
    if (!supabase) throw new Error(supabaseConfigurationError || 'Aucun backend de test n’est configuré.')
    setAccessVerified(false)
    setRole(null)
    setPermissions([])
    setAccessError('')

    try {
      const { data: userResult, error: userError } = await supabase.auth.getUser()
      if (userError) throw userError
      if (!userResult.user || (expectedUserId && userResult.user.id !== expectedUserId)) {
        throw new Error('La session est absente ou appartient à un autre compte.')
      }

      const { data: profile, error: profileError } = await supabase
        .from('staff_profiles')
        .select('role')
        .eq('user_id', userResult.user.id)
        .maybeSingle()
      if (profileError) throw profileError
      const activeRoles: StaffRole[] = ['admin', 'supervisor', 'agent', 'inspecteur', 'reader', 'custom']
      if (!profile || !activeRoles.includes(profile.role as StaffRole)) {
        throw new Error('Ce compte n’a pas de profil actif autorisé.')
      }

      const { data: currentPermissions, error: permissionError } = await supabase.rpc('my_permissions')
      if (permissionError) throw permissionError
      if (!Array.isArray(currentPermissions)) {
        throw new Error('Le serveur n’a pas retourné les permissions attendues.')
      }
      if (currentPermissions.length === 0) {
        throw new Error('Le serveur n’a accordé aucune permission active à ce compte.')
      }

      setRole(profile.role as StaffRole)
      setPermissions(currentPermissions)
      setAccessVerified(true)
      return currentPermissions
    } catch (error) {
      const message = messageOf(error)
      setRole(null)
      setPermissions([])
      setAccessVerified(false)
      setAccessError(message)
      throw error
    }
  }, [])

  useEffect(() => {
    let active = true
    const auth = supabase?.auth
    const subscription = auth?.onAuthStateChange((_event, nextSession) => {
      if (!active) return
      sessionRef.current = nextSession
      setSession(nextSession)
      setRole(null)
      setPermissions([])
      setAccessVerified(false)
      setAccessError('')
      if (nextSession) {
        setTimeout(() => {
          if (active) void verifyAccess(nextSession.user.id).catch(() => undefined)
        }, 0)
      }
    }).data.subscription

    if (auth) {
      void auth.getSession().then(async ({ data, error }) => {
        if (!active) return
        if (error) setAccessError(`Impossible de restaurer la session : ${error.message}`)
        const nextSession = data.session
        sessionRef.current = nextSession
        setSession(nextSession)
        if (nextSession) {
          try {
            await verifyAccess(nextSession.user.id)
          } catch {
            // A failed remote check must leave the app closed to protected data.
          }
        }
      }).finally(() => {
        if (active) setInitialized(true)
      })
    }

    const networkSubscription = NetInfo.addEventListener(state => {
      const nextOnline = state.isConnected !== false && state.isInternetReachable !== false
      setOnline(nextOnline)
      if (!nextOnline) {
        setAccessVerified(false)
        setPermissions([])
        setRole(null)
      } else if (sessionRef.current) {
        void verifyAccess(sessionRef.current.user.id).catch(() => undefined)
      }
    })

    const handleAppState = (state: AppStateStatus) => {
      if (!supabase) return
      if (state === 'active') {
        supabase.auth.startAutoRefresh()
        if (sessionRef.current) void verifyAccess(sessionRef.current.user.id).catch(() => undefined)
      } else {
        supabase.auth.stopAutoRefresh()
      }
    }
    const appStateSubscription = AppState.addEventListener('change', handleAppState)

    return () => {
      active = false
      subscription?.unsubscribe()
      networkSubscription()
      appStateSubscription.remove()
    }
  }, [verifyAccess])

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error(supabaseConfigurationError || 'Connexion indisponible : configure un projet Supabase de test.')
    if (!online) throw new Error('La connexion Internet est nécessaire pour ouvrir une session.')
    setAccessError('')
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) throw error
    await verifyAccess()
  }, [online, verifyAccess])

  const signOut = useCallback(async () => {
    if (supabase) {
      const { error } = await supabase.auth.signOut()
      if (error) throw error
    }
    setSession(null)
    sessionRef.current = null
    setRole(null)
    setPermissions([])
    setAccessVerified(false)
    setAccessError('')
  }, [])

  const value = useMemo<AuthContextValue>(() => ({
    session,
    role,
    permissions,
    accessVerified,
    initialized,
    online,
    accessError,
    configurationError: supabaseConfigurationError,
    backendAvailable: Boolean(supabase),
    signIn,
    signOut,
    refreshAccess: () => verifyAccess(session?.user.id),
  }), [
    session, role, permissions, accessVerified, initialized, online,
    accessError, signIn, signOut, verifyAccess,
  ])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth doit être utilisé dans AuthProvider.')
  return value
}
