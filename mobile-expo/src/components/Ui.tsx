import type { PropsWithChildren, ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { colors, spacing } from '@/src/theme'

export function Page({ children, scroll = true }: PropsWithChildren<{ scroll?: boolean }>) {
  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.pageContent}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.pageContent, { flex: 1 }]}>{children}</View>
      )}
    </SafeAreaView>
  )
}

export function Header({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={styles.header}>
      <Text style={styles.brand}>REGEDEK PME</Text>
      <Text style={styles.pageTitle}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  )
}

export function Card({
  children,
  style,
}: PropsWithChildren<{ style?: ViewStyle }>) {
  return <View style={[styles.card, style]}>{children}</View>
}

export function SectionTitle({ children }: PropsWithChildren) {
  return <Text style={styles.sectionTitle}>{children}</Text>
}

export function BodyText({ children, muted = false }: PropsWithChildren<{ muted?: boolean }>) {
  return <Text style={[styles.body, muted && styles.muted]}>{children}</Text>
}

export function Label({ children }: PropsWithChildren) {
  return <Text style={styles.label}>{children}</Text>
}

export function Badge({ children, tone = 'green' }: PropsWithChildren<{ tone?: 'green' | 'orange' | 'red' | 'blue' | 'gray' }>) {
  return (
    <View style={[styles.badge, styles[`badge_${tone}`]]}>
      <Text style={[styles.badgeText, styles[`badgeText_${tone}`]]}>{children}</Text>
    </View>
  )
}

export function ActionButton({
  label,
  onPress,
  disabled = false,
  secondary = false,
  loading = false,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
  secondary?: boolean
  loading?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        secondary && styles.buttonSecondary,
        (disabled || loading) && styles.buttonDisabled,
        pressed && !disabled && styles.buttonPressed,
      ]}
    >
      {loading ? <ActivityIndicator color={secondary ? colors.green : colors.white} /> : (
        <Text style={[styles.buttonText, secondary && styles.buttonTextSecondary]}>{label}</Text>
      )}
    </Pressable>
  )
}

export function FormField({
  label,
  error,
  ...props
}: TextInputProps & { label: string; error?: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor="#839087"
        style={styles.input}
        accessibilityLabel={label}
        {...props}
      />
      {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
    </View>
  )
}

export function LoadingState({ label = 'Chargement…' }: { label?: string }) {
  return (
    <View style={styles.state}>
      <ActivityIndicator color={colors.green} />
      <Text style={styles.muted}>{label}</Text>
    </View>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.errorBox}>
      <Text style={styles.errorText}>{message}</Text>
      {onRetry ? <ActionButton label="Réessayer" onPress={onRetry} secondary /> : null}
    </View>
  )
}

export function ListRow({
  title,
  subtitle,
  right,
  onPress,
}: {
  title: string
  subtitle?: string
  right?: ReactNode
  onPress?: () => void
}) {
  const content = (
    <>
      <View style={styles.rowCopy}>
        <Text style={styles.rowTitle}>{title}</Text>
        {subtitle ? <Text style={styles.rowSubtitle}>{subtitle}</Text> : null}
      </View>
      {right}
    </>
  )
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.listRow, pressed && styles.rowPressed]}
    >
      {content}
    </Pressable>
  ) : (
    <View style={styles.listRow}>{content}</View>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  pageContent: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  header: { gap: 5, paddingBottom: 4 },
  brand: { color: colors.greenMid, fontSize: 12, fontWeight: '800', letterSpacing: 1.3 },
  pageTitle: { color: colors.green, fontSize: 25, fontWeight: '800', lineHeight: 31 },
  subtitle: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  card: { padding: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.white, gap: 10 },
  sectionTitle: { color: colors.green, fontSize: 17, fontWeight: '800' },
  body: { color: colors.ink, fontSize: 14, lineHeight: 20 },
  muted: { color: colors.muted },
  label: { color: colors.green, fontSize: 13, fontWeight: '700' },
  badge: { alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 20 },
  badge_green: { backgroundColor: '#e5f2e7' },
  badge_orange: { backgroundColor: '#fff0dc' },
  badge_red: { backgroundColor: '#fde9e6' },
  badge_blue: { backgroundColor: '#e8f1f5' },
  badge_gray: { backgroundColor: '#edf0ed' },
  badgeText: { fontSize: 11, fontWeight: '800' },
  badgeText_green: { color: '#24583d' },
  badgeText_orange: { color: '#915316' },
  badgeText_red: { color: '#943a34' },
  badgeText_blue: { color: '#356c8a' },
  badgeText_gray: { color: '#5e6962' },
  button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, borderRadius: 10, backgroundColor: colors.green },
  buttonSecondary: { borderWidth: 1, borderColor: colors.green, backgroundColor: colors.white },
  buttonDisabled: { opacity: 0.5 },
  buttonPressed: { opacity: 0.78 },
  buttonText: { color: colors.white, fontSize: 15, fontWeight: '800' },
  buttonTextSecondary: { color: colors.green },
  field: { gap: 7 },
  input: { minHeight: 48, paddingHorizontal: 13, borderWidth: 1, borderColor: colors.line, borderRadius: 9, color: colors.ink, backgroundColor: colors.white, fontSize: 16 },
  state: { minHeight: 120, alignItems: 'center', justifyContent: 'center', gap: 12 },
  errorBox: { padding: 13, borderWidth: 1, borderColor: '#e9c3bf', borderRadius: 10, backgroundColor: '#fff3f1', gap: 12 },
  errorText: { color: colors.red, fontSize: 13, lineHeight: 19 },
  listRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowCopy: { flex: 1, gap: 4 },
  rowTitle: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  rowSubtitle: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  rowPressed: { opacity: 0.65 },
})
