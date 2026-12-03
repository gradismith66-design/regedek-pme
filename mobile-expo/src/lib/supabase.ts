import 'react-native-url-polyfill/auto'

import * as SecureStore from 'expo-secure-store'
import { createClient } from '@supabase/supabase-js'

const productionProjectRef = 'gtwmzhzwhgolexelvola'
const configuredUrl = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() ?? ''
const configuredKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ?? ''
const securityBaselineApproved = process.env.EXPO_PUBLIC_MOBILE_SECURITY_APPROVED === '1'

function isProductionUrl(value: string) {
  try {
    const host = new URL(value).hostname.toLowerCase()
    return host === `${productionProjectRef}.supabase.co`
  } catch {
    return false
  }
}

function validateConfiguration() {
  if (!configuredUrl || !configuredKey) {
    return 'Configuration du backend REGEDEK incomplète. Renseigne son URL et sa clé publishable.'
  }
  if (!isProductionUrl(configuredUrl)) {
    return `Cette application est réservée au projet Supabase ${productionProjectRef}.`
  }
  if (!configuredKey.startsWith('sb_publishable_')
    || /service_role|sb_secret_/i.test(configuredKey)) {
    return 'Une clé sb_publishable_ du projet est requise. Les clés secrètes et service_role sont interdites.'
  }
  if (!securityBaselineApproved) {
    return 'Accès mobile bloqué : les politiques RLS de production doivent être corrigées et validées avant diffusion.'
  }
  try {
    const url = new URL(configuredUrl)
    if (url.protocol !== 'https:') {
      return 'Le backend de production doit utiliser HTTPS.'
    }
  } catch {
    return 'L’URL Supabase configurée est invalide.'
  }
  return null
}
export const supabaseConfigurationError = validateConfiguration()
export const supabaseConfigured = Boolean(configuredUrl && configuredKey && !supabaseConfigurationError)

const secureSessionStorage = {
  getItem: (key: string) => SecureStore.getItemAsync(key),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  }),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key),
}

export const supabase = supabaseConfigured
  ? createClient(configuredUrl, configuredKey, {
    auth: {
      storage: secureSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  })
  : null
