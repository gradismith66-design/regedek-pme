import { describe, expect, it, vi } from 'vitest'
import { fetchPmeIdsByAuthorizationStatus } from './authorizationQuery.js'

const createSupabase = pages => {
  const calls = []
  let pageIndex = 0
  const query = {
    select: vi.fn(() => query),
    is: vi.fn(() => query),
    order: vi.fn(() => query),
    eq: vi.fn(() => query),
    or: vi.fn(() => query),
    range: vi.fn(async (from, to) => {
      calls.push({ from, to })
      return pages[pageIndex++]
    }),
  }
  return {
    client: { from: vi.fn(() => query) },
    query,
    calls,
  }
}

describe('requêtes des catégories réglementaires PME', () => {
  it('filtre les expirées en base, avec les autorisations échues et la pagination complète', async () => {
    const rows = Array.from({ length: 501 }, (_, index) => ({ id: index + 1 }))
    const supabase = createSupabase([
      { data: rows.slice(0, 500), count: 501 },
      { data: rows.slice(500), count: 501 },
    ])

    const result = await fetchPmeIdsByAuthorizationStatus(supabase.client, 'EXPIRE', '2026-12-14')

    expect(supabase.query.or).toHaveBeenCalledWith(
      'authorization_status.eq.EXPIRE,and(authorization_status.eq.AUTORISE,authorization_expiry_date.lt.2026-12-14)',
    )
    expect(supabase.calls).toEqual([{ from: 0, to: 499 }, { from: 500, to: 999 }])
    expect(result).toEqual({ ids: rows.map(row => row.id), count: 501 })
  })

  it.each([
    ['EN_ETUDE_ADMINISTRATIVE'],
    ['EN_ATTENTE_INSPECTION'],
    ['EN_ATTENTE_SIGNATURE'],
    ['NON_CONFORME'],
  ])('filtre le statut exact %s en base', async status => {
    const supabase = createSupabase([{ data: [{ id: 8 }], count: 1 }])

    await fetchPmeIdsByAuthorizationStatus(supabase.client, status, '2026-12-14')

    expect(supabase.query.eq).toHaveBeenCalledWith('authorization_status', status)
  })

  it('exclut les autorisations expirées de la catégorie autorisées', async () => {
    const supabase = createSupabase([{ data: [{ id: 3 }], count: 1 }])

    await fetchPmeIdsByAuthorizationStatus(supabase.client, 'AUTORISE', '2026-12-14')

    expect(supabase.query.eq).toHaveBeenCalledWith('authorization_status', 'AUTORISE')
    expect(supabase.query.or).toHaveBeenCalledWith(
      'authorization_expiry_date.is.null,authorization_expiry_date.gte.2026-12-14',
    )
  })

  it('ne retombe pas silencieusement sur toutes les PME si la requête filtrée échoue', async () => {
    const supabase = createSupabase([{ data: null, count: null, error: new Error('RLS refuse la requête') }])

    await expect(fetchPmeIdsByAuthorizationStatus(supabase.client, 'EN_ATTENTE_INSPECTION', '2026-12-14'))
      .rejects.toThrow('RLS refuse la requête')
  })
})
