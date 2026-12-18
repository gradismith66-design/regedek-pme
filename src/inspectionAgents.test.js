import { describe, expect, it } from 'vitest'

import { getInspectionAgentName, INSPECTION_AGENT_NAMES, isInspectionOnlyRole } from './inspectionAgents.js'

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
        .toBe('IYELI MAMBE JUNIOR')
      expect(getInspectionAgentName({ email: 'iyeli@example.com' })).toBe('iyeli@example.com')
      expect(getInspectionAgentName({})).toBe('')
    })

    it('uses the requested names for the three assignable inspectors', () => {
      expect(INSPECTION_AGENT_NAMES).toEqual([
        'IYELI MAMBE JUNIOR',
        'EFEKA LOKOFO CHRISTIAN',
        'BEMBO NDONGO DIEUDONNE',
      ])
      expect(getInspectionAgentName({ email: 'iyelimambe@gmail.com', display_name: 'IYELI MAMBE JUNOIR' }))
        .toBe('IYELI MAMBE JUNIOR')
      expect(getInspectionAgentName({ email: 'christianlokofo@gmail.com' }))
        .toBe('EFEKA LOKOFO CHRISTIAN')
      expect(getInspectionAgentName({ email: 'bembodieudonne01@gmail.com' }))
        .toBe('BEMBO NDONGO DIEUDONNE')
      expect(getInspectionAgentName({ display_name: 'BEMBO NDONGO DIEUDONNER' }))
        .toBe('BEMBO NDONGO DIEUDONNE')
    })
  })
})
