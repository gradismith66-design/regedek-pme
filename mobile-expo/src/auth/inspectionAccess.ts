import type { StaffRole } from '@/src/auth/AuthProvider'

export function isInspectionOnlyRole(role: StaffRole | null) {
  return role === 'inspecteur'
}
