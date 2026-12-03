import { describe, expect, it } from 'vitest'

import { isInspectionOnlyRole } from './inspectionAgents.js'

describe('isInspectionOnlyRole', () => {
  it('uses the server-assigned role rather than client-controlled email addresses', () => {
    expect(isInspectionOnlyRole('inspecteur')).toBe(true)
    expect(isInspectionOnlyRole('agent')).toBe(false)
    expect(isInspectionOnlyRole('admin')).toBe(false)
    expect(isInspectionOnlyRole(null)).toBe(false)
  })
})
