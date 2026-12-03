import { describe, expect, it } from 'vitest'
import { COMMUNES_KINSHASA, normalizeCommune, parseCommunes } from './communes.js'

describe('Kinshasa communes', () => {
  it('lists all 24 communes', () => {
    expect(COMMUNES_KINSHASA).toHaveLength(24)
    expect(new Set(COMMUNES_KINSHASA).size).toBe(24)
  })

  it('normalizes spelling and commune prefixes', () => {
    expect(normalizeCommune("C/N'Djili")).toBe('Ndjili')
    expect(normalizeCommune('Commune de Kasa Vubu')).toBe('Kasa-Vubu')
    expect(normalizeCommune('Kinsenso')).toBe('Kisenso')
    expect(normalizeCommune('C/Ngiri-Ngiri')).toBe('Ngiri-Ngiri')
  })

  it('parses and normalizes lists of communes', () => {
    expect(parseCommunes("C/Gombe; N'Sele, C/Mont-Ngafula"))
      .toEqual(['Gombe', 'Nsele', 'Mont-Ngafula'])
  })
})
