const PENDING_AUTHORIZATION = 'EN_ATTENTE_INSPECTION'
const SCHEDULED_APPOINTMENT_STATUSES = new Set(['PLANIFIEE', 'VALIDEE', 'REPORTEE'])

export function getInspectorCoordinationCounts(pmes, appointments) {
  const pendingPmes = pmes.filter(pme => pme.authorizationStatus === PENDING_AUTHORIZATION)
  const scheduledPmeIds = new Set(
    appointments
      .filter(appointment => SCHEDULED_APPOINTMENT_STATUSES.has(appointment.status))
      .map(appointment => String(appointment.pmeId)),
  )

  return {
    pending: pendingPmes.length,
    toSchedule: pendingPmes.filter(pme => !scheduledPmeIds.has(String(pme.id))).length,
    scheduled: appointments.filter(appointment => appointment.status === 'PLANIFIEE').length,
    confirmed: appointments.filter(appointment => appointment.status === 'VALIDEE').length,
    toPerform: appointments.filter(appointment => SCHEDULED_APPOINTMENT_STATUSES.has(appointment.status)).length,
    completed: appointments.filter(appointment => appointment.status === 'EFFECTUEE').length,
    postponed: appointments.filter(appointment => appointment.status === 'REPORTEE').length,
    cancelled: appointments.filter(appointment => appointment.status === 'ANNULEE').length,
  }
}

export function getLatestInspectionAppointment(appointments, pmeId) {
  return appointments
    .filter(appointment => String(appointment.pmeId) === String(pmeId))
    .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || ''))
      || Number(right.id) - Number(left.id))[0] || null
}
