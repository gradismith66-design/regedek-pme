const PAGE_SIZE = 500

const applyAuthorizationStatusFilter = (query, status, today) => {
  if (status === 'EXPIRE') {
    return query.or(
      `authorization_status.eq.EXPIRE,and(authorization_status.eq.AUTORISE,authorization_expiry_date.lt.${today})`,
    )
  }
  if (status === 'AUTORISE') {
    return query.eq('authorization_status', status)
      .or(`authorization_expiry_date.is.null,authorization_expiry_date.gte.${today}`)
  }
  return query.eq('authorization_status', status)
}

export async function fetchPmeIdsByAuthorizationStatus(supabase, status, today) {
  const ids = []
  let offset = 0
  let total = 0

  do {
    let query = supabase.from('pmes')
      .select('id', { count: 'exact' })
      .is('archived_at', null)
      .order('id', { ascending: true })
    query = applyAuthorizationStatusFilter(query, status, today)
    const { data, error, count } = await query.range(offset, offset + PAGE_SIZE - 1)
    if (error) throw error

    ids.push(...(data || []).map(row => row.id))
    total = count ?? ids.length
    if (!data?.length) break
    offset += data.length
  } while (offset < total)

  return { ids, count: total }
}
