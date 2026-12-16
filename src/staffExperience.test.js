import { describe, expect, it } from 'vitest'

import { shouldHideInspectionTab } from './staffExperience.js'

describe('shouldHideInspectionTab', () => {
  it.each([
    'papyfataki500@gmail.com',
    'franckbienvenulubaki@gmail.com',
    'adolphesese4@gmail.com',
  ])('hides the PME inspection tab for %s', email => {
    expect(shouldHideInspectionTab(email)).toBe(true)
  })

  it('matches email addresses case-insensitively and leaves other staff unchanged', () => {
    expect(shouldHideInspectionTab('PAPYFATAKI500@GMAIL.COM')).toBe(true)
    expect(shouldHideInspectionTab('another.agent@example.com')).toBe(false)
    expect(shouldHideInspectionTab(null)).toBe(false)
  })
})
