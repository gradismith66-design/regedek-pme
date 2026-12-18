import { getInspectionAgentName } from './inspectionAgents.js'

const PENDING_AUTHORIZATION = 'EN_ATTENTE_INSPECTION'
const SCHEDULED_APPOINTMENT_STATUSES = new Set(['PLANIFIEE', 'VALIDEE', 'REPORTEE'])

export function getInspectorAppointmentDateKey(value) {
  if (!value) return ''
  const date = String(value)
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date
  if (!Number.isFinite(new Date(date).getTime())) return ''
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Africa/Kinshasa', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(date))
  const part = type => parts.find(item => item.type === type)?.value || ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function getInspectorAppointmentDateRange(period, now = new Date()) {
  const today = getInspectorAppointmentDateKey(now.toISOString())
  const [year, month, day] = today.split('-').map(Number)
  if (period === 'TODAY') return { from: today, to: today }
  if (period === 'WEEK') {
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
    const mondayOffset = (weekday + 6) % 7
    const monday = new Date(Date.UTC(year, month - 1, day - mondayOffset))
    const sunday = new Date(Date.UTC(year, month - 1, day - mondayOffset + 6))
    return { from: monday.toISOString().slice(0, 10), to: sunday.toISOString().slice(0, 10) }
  }
  if (period === 'MONTH') {
    return {
      from: `${year}-${String(month).padStart(2, '0')}-01`,
      to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
    }
  }
  if (period === 'UPCOMING') return { from: today, to: '' }
  return { from: '', to: '' }
}

export function filterInspectorAppointments(appointments, {
  pmes = [],
  dossierReferences = {},
  search = '',
  commune = '',
  dateFrom = '',
  dateTo = '',
  period = 'ALL',
  status = 'TOUS',
  inspectorId = '',
  now = new Date(),
} = {}) {
  const dateRange = period === 'ALL' ? { from: '', to: '' } : getInspectorAppointmentDateRange(period, now)
  const from = dateFrom || dateRange.from
  const to = dateTo || dateRange.to
  const pmeById = new Map(pmes.map(pme => [String(pme.id), pme]))
  const normalizedSearch = search.trim().toLocaleLowerCase('fr')
  const normalizedCommune = commune.trim().toLocaleLowerCase('fr')
  const uniqueAppointments = new Map(appointments.map(appointment => [String(appointment.id), appointment]))

  return [...uniqueAppointments.values()]
    .filter(appointment => {
      const pme = pmeById.get(String(appointment.pmeId))
      const appointmentDate = getInspectorAppointmentDateKey(appointment.scheduledAt)
      const searchableText = [
        pme?.nom, appointment.pmeId, dossierReferences[String(appointment.pmeId)],
        appointment.location, pme?.adresse, pme?.communes, appointment.inspectorName,
        appointment.status, appointment.instructions, appointment.statusReason,
        appointment.statusObservations,
      ].join(' ').toLocaleLowerCase('fr')
      return (!normalizedSearch || searchableText.includes(normalizedSearch))
        && (!normalizedCommune || String(pme?.communes || '').toLocaleLowerCase('fr').includes(normalizedCommune))
        && (period !== 'UPCOMING' || SCHEDULED_APPOINTMENT_STATUSES.has(appointment.status))
        && (!from || appointmentDate >= from)
        && (!to || appointmentDate <= to)
        && (status === 'TOUS' || appointment.status === status)
        && (!inspectorId
          || String(appointment.inspectorId || '') === inspectorId
          || getInspectionAgentName({ display_name: appointment.inspectorName }) === inspectorId)
    })
}

export function getInspectorSignatureCandidates(pmes, appointments, reports, inspectorId) {
  const pmeById = new Map(pmes
    .filter(pme => pme.authorizationStatus === PENDING_AUTHORIZATION)
    .map(pme => [String(pme.id), pme]))
  const completedAppointments = new Map(appointments
    .filter(appointment => appointment.status === 'EFFECTUEE')
    .map(appointment => [String(appointment.id), appointment]))
  const latestCompletedReportByPme = new Map()

  for (const report of [...reports].sort((left, right) =>
    String(right.createdAt || '').localeCompare(String(left.createdAt || ''))
      || Number(right.id) - Number(left.id))) {
    const appointment = completedAppointments.get(String(report.appointmentId))
    if (!appointment || String(appointment.pmeId) !== String(report.pmeId)
      || latestCompletedReportByPme.has(String(report.pmeId))) continue
    latestCompletedReportByPme.set(String(report.pmeId), { appointment, report })
  }

  return [...latestCompletedReportByPme.entries()]
    .flatMap(([pmeId, candidate]) => {
      const pme = pmeById.get(pmeId)
      const { appointment, report } = candidate
      if (!pme || String(appointment.inspectorId) !== String(inspectorId)
        || String(report.inspectorId) !== String(inspectorId)
        || !['CONFORME', 'CONFORME_AVEC_OBSERVATIONS'].includes(report.result)
      || !report.date || !report.visitedAt || !report.inspectorName?.trim() || !report.observations?.trim()
      ) return []
      return [{ pme, appointment, report }]
    })
}

export function getInspectorCoordinationCounts(pmes, appointments, now = new Date()) {
  const uniquePmes = new Map(pmes.map(pme => [String(pme.id), pme]))
  const uniqueAppointments = new Map(appointments.map(appointment => [String(appointment.id), appointment]))
  const allAppointments = [...uniqueAppointments.values()]
  const pendingPmes = [...uniquePmes.values()].filter(pme => pme.authorizationStatus === PENDING_AUTHORIZATION)
  const scheduledPmeIds = new Set(
    allAppointments
      .filter(appointment => SCHEDULED_APPOINTMENT_STATUSES.has(appointment.status))
      .map(appointment => String(appointment.pmeId)),
  )
  const today = getInspectorAppointmentDateKey(now.toISOString())

  return {
    pending: pendingPmes.length,
    toSchedule: pendingPmes.filter(pme => !scheduledPmeIds.has(String(pme.id))).length,
    scheduled: allAppointments.filter(appointment => appointment.status === 'PLANIFIEE').length,
    upcoming: allAppointments.filter(appointment => SCHEDULED_APPOINTMENT_STATUSES.has(appointment.status)
      && getInspectorAppointmentDateKey(appointment.scheduledAt) >= today).length,
    confirmed: allAppointments.filter(appointment => appointment.status === 'VALIDEE').length,
    toPerform: allAppointments.filter(appointment => SCHEDULED_APPOINTMENT_STATUSES.has(appointment.status)).length,
    completed: allAppointments.filter(appointment => appointment.status === 'EFFECTUEE').length,
    postponed: allAppointments.filter(appointment => appointment.status === 'REPORTEE').length,
    cancelled: allAppointments.filter(appointment => appointment.status === 'ANNULEE').length,
  }
}

export function getLatestInspectionAppointment(appointments, pmeId) {
  return appointments
    .filter(appointment => String(appointment.pmeId) === String(pmeId))
    .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || ''))
      || Number(right.id) - Number(left.id))[0] || null
}
