import { describe, expect, it } from 'vitest'

import { getInspectionAgentName, isInspectionOnlyRole } from './inspectionAgents.js'

describe('isInspectionOnlyRole', () => {
  it('uses the server-assigned role rather than client-controlled email addresses', () => {
    expect(isInspectionOnlyRole('inspecteur')).toBe(true)
    expect(isInspectionOnlyRole('agent')).toBe(false)
    expect(isInspectionOnlyRole('admin')).toBe(false)
    expect(isInspectionOnlyRole(null)).toBe(false)
  })

  describe('getInspectionAgentName', () => {
    it('prefers the directory name and falls back to the email', () => {
      expect(getInspectionAgentName({ display_name: 'IYELI MAMBE JUNOIR', email: 'iyeli@example.com' }))
        .toBe('IYELI MAMBE JUNOIR')
      expect(getInspectionAgentName({ email: 'iyeli@example.com' })).toBe('iyeli@example.com')
      expect(getInspectionAgentName({})).toBe('')
    })
  })
})
