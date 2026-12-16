const STAFF_WITHOUT_INSPECTION_TAB = new Set([
  'papyfataki500@gmail.com',
  'franckbienvenulubaki@gmail.com',
  'adolphesese4@gmail.com',
])

export function shouldHideInspectionTab(email) {
  return STAFF_WITHOUT_INSPECTION_TAB.has(String(email || '').trim().toLowerCase())
}
