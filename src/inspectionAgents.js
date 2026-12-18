const CANONICAL_INSPECTION_AGENTS = new Map([
  ['iyelimambe@gmail.com', 'IYELI MAMBE JUNIOR'],
  ['christianlokofo@gmail.com', 'EFEKA LOKOFO CHRISTIAN'],
  ['bembodieudonne01@gmail.com', 'BEMBO NDONGO DIEUDONNE'],
])
const CANONICAL_NAMES_BY_ALIAS = new Map([
  ['IYELI MAMBE JUNOIR', 'IYELI MAMBE JUNIOR'],
  ['BEMBO NDONGO DIEUDONNER', 'BEMBO NDONGO DIEUDONNE'],
])

export const INSPECTION_AGENT_NAMES = [...CANONICAL_INSPECTION_AGENTS.values()]

export function isInspectionOnlyRole(role) {
  return role === 'inspecteur'
}

export function getInspectionAgentName(agent) {
  const canonicalName = CANONICAL_INSPECTION_AGENTS.get(String(agent?.email || '').trim().toLowerCase())
  if (canonicalName) return canonicalName
  const displayName = String(agent?.display_name || agent?.email || '').trim()
  return CANONICAL_NAMES_BY_ALIAS.get(displayName.toLocaleUpperCase('fr')) || displayName
}
