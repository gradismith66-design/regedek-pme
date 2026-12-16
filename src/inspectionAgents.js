export function isInspectionOnlyRole(role) {
  return role === 'inspecteur'
}

export function getInspectionAgentName(agent) {
  return String(agent?.display_name || agent?.email || '').trim()
}
