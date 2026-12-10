import { AUTH_LABELS, DOSSIER_LABELS } from './status.js'

export const ADMINISTRATIVE_REPORT_TITLE = 'REGEDEK PME — RAPPORT DE SUIVI ADMINISTRATIF DES PME'

export const ADMINISTRATIVE_AUTHORIZATION_STATUSES = [
  { code: 'EXPIRE', label: AUTH_LABELS.EXPIRE },
  { code: 'EN_ETUDE_ADMINISTRATIVE', label: AUTH_LABELS.EN_ETUDE_ADMINISTRATIVE },
  { code: 'EN_ATTENTE_INSPECTION', label: AUTH_LABELS.EN_ATTENTE_INSPECTION },
  { code: 'EN_ATTENTE_SIGNATURE', label: AUTH_LABELS.EN_ATTENTE_SIGNATURE },
  { code: 'AUTORISE', label: AUTH_LABELS.AUTORISE },
  { code: 'NON_CONFORME', label: AUTH_LABELS.NON_CONFORME },
]

const administrativeStatusLabels = new Map(
  ADMINISTRATIVE_AUTHORIZATION_STATUSES.map(({ code, label }) => [code, label]),
)

const dateOnly = value => String(value ?? '').slice(0, 10)

const formatDate = value => {
  const date = dateOnly(value)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split('-').reverse().join('/') : ''
}

const formatDateTime = value => {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Kinshasa' })
}

export const getAdministrativeAuthorizationStatus = (pme, today) => {
  if (pme.authorizationStatus === 'AUTORISE' && pme.authorizationExpiryDate && pme.authorizationExpiryDate < today) {
    return 'EXPIRE'
  }
  if (pme.authorizationStatus === 'EXPIRE') return 'EXPIRE'
  return administrativeStatusLabels.has(pme.authorizationStatus)
    ? pme.authorizationStatus
    : ''
}

export const matchesAdministrativeAuthorizationStatus = (pme, status, today) => !status
  || getAdministrativeAuthorizationStatus(pme, today) === status

const getLatestBy = (items, dateField) => [...items].sort((a, b) => {
  const difference = String(b[dateField] || '').localeCompare(String(a[dateField] || ''))
  return difference || Number(b.id || 0) - Number(a.id || 0)
})[0]

const getLatestPmeInspection = (pmeId, appointments, reports) => {
  const pmeAppointments = appointments.filter(item => String(item.pmeId) === String(pmeId))
  const appointment = getLatestBy(pmeAppointments, 'scheduledAt')
  const pmeReports = reports.filter(item => String(item.pmeId) === String(pmeId))
  const reportsForAppointment = appointment
    ? pmeReports.filter(item => String(item.appointmentId) === String(appointment.id))
    : []
  const report = appointment
    ? getLatestBy(reportsForAppointment, 'date') || getLatestBy(pmeReports, 'date')
    : getLatestBy(pmeReports, 'date')
  return { appointment, report }
}

const appointmentLabels = {
  PLANIFIEE: 'Planifiée',
  VALIDEE: 'Validée',
  EFFECTUEE: 'Effectuée',
  REPORTEE: 'Reportée',
  ANNULEE: 'Annulée',
  REJETEE: 'Rejetée',
}
const inspectionResultLabels = {
  CONFORME: 'Conforme',
  CONFORME_AVEC_OBSERVATIONS: 'Conforme avec observations',
  NON_CONFORME: 'Non conforme',
  REINSPECTION_REQUISE: 'Inspection à reprogrammer',
}

const combineObservations = pme => [
  pme.dossierObservations && `Dossier : ${pme.dossierObservations}`,
  pme.authorizationObservations && `Autorisation : ${pme.authorizationObservations}`,
  pme.nonComplianceReason && `Non-conformité : ${pme.nonComplianceReason}`,
].filter(Boolean).join(' | ')

const latestUpdate = (pme, appointment, report) => [
  pme.updatedAt,
  pme.dossierUpdatedAt,
  pme.authorizationUpdatedAt,
  appointment?.updatedAt,
  report?.createdAt,
].filter(Boolean).sort().slice(-1)[0]

const MAIN_HEADERS = [
  'Numéro de référence du dossier',
  'Nom de la PME / Raison sociale',
  'Nom du responsable',
  'Téléphone',
  'Adresse e-mail',
  'Commune',
  'Quartier',
  'Adresse physique',
  'Secteur d’activité',
  'Date d’enregistrement',
  'Agent responsable du dossier (ID)',
  'Statut administratif du dossier',
  'Statut de l’étude administrative',
  'Statut de l’inspection',
  'Date de planification de l’inspection',
  'Date de réalisation de l’inspection',
  'Résultat de l’inspection',
  'Statut de signature',
  'STATUT DE L’AUTORISATION ADMINISTRATIVE',
  'Numéro de l’autorisation',
  'Date de délivrance de l’autorisation',
  'Date d’expiration de l’autorisation',
  'Dernière date de mise à jour',
  'Observations administratives',
]

const AUTHORIZATION_HEADERS = [
  'Numéro de référence du dossier',
  'Nom de la PME / Raison sociale',
  'Commune',
  'Statut de l’autorisation administrative',
  'Statut du dossier',
  'Référence de l’autorisation',
  'Date de délivrance',
  'Date d’expiration',
  'Dernière mise à jour',
  'Observations administratives',
]

const INSPECTION_HEADERS = [
  'Nom de la PME / Raison sociale',
  'Commune',
  'Agents participants',
  'Statut de l’inspection',
  'Date prévue',
  'Date de validation',
  'Validée par (ID)',
  'Date effective',
  'Résultat',
  'Observations',
]

const inspectionRows = (pmes, appointments, reports) => {
  const pmeById = new Map(pmes.map(pme => [String(pme.id), pme]))
  const reportByAppointment = new Map()
  for (const report of [...reports].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))) {
    if (report.appointmentId) reportByAppointment.set(String(report.appointmentId), report)
  }
  const rows = appointments.map(appointment => {
    const report = reportByAppointment.get(String(appointment.id))
    const pme = pmeById.get(String(appointment.pmeId))
    return [
      pme?.nom || '',
      pme?.communes || '',
      appointment.inspectorName || '',
      appointmentLabels[appointment.status] || appointment.status || '',
      formatDateTime(appointment.scheduledAt),
      formatDateTime(appointment.validatedAt),
      appointment.validatedBy || '',
      formatDate(report?.date),
      inspectionResultLabels[report?.result] || report?.result || '',
      [appointment.validationReason, appointment.statusReason, appointment.statusObservations, report?.observations].filter(Boolean).join(' | '),
    ]
  })
  const visibleAppointmentIds = new Set(appointments.map(item => String(item.id)))
  const linkedReportIds = new Set(reports
    .filter(report => report.appointmentId && visibleAppointmentIds.has(String(report.appointmentId)))
    .map(report => String(report.id)))
  const unlinkedReports = reports.filter(report => !linkedReportIds.has(String(report.id)))
  for (const report of unlinkedReports) {
    const pme = pmeById.get(String(report.pmeId))
    rows.push([
      pme?.nom || '',
      pme?.communes || '',
      report.inspectorName || '',
      'Compte rendu d’inspection',
      '',
      formatDate(report.date),
      inspectionResultLabels[report.result] || report.result || '',
      report.observations || '',
    ])
  }
  return rows
}

const normalizeFilters = filters => ({
  commune: filters.commune || '',
  dossierStatus: filters.dossierStatus || '',
  authorizationStatus: filters.authorizationStatus || '',
  registeredFrom: filters.registeredFrom || '',
  registeredTo: filters.registeredTo || '',
})

export const filterAdministrativePmes = (pmes, filters = {}) => {
  const selected = normalizeFilters(filters)
  return pmes.filter(pme => {
    const created = dateOnly(pme.createdAt)
    const communeMatches = !selected.commune || String(pme.communes || '')
      .split(/[;,]/).map(value => value.trim()).includes(selected.commune)
    return communeMatches
      && (!selected.dossierStatus || pme.dossierStatus === selected.dossierStatus)
      && matchesAdministrativeAuthorizationStatus(pme, selected.authorizationStatus, filters.today || '')
      && (!selected.registeredFrom || created >= selected.registeredFrom)
      && (!selected.registeredTo || created <= selected.registeredTo)
  })
}

export const createAdministrativeReportSheets = ({
  pmes,
  appointments = [],
  reports = [],
  today,
  generatedAt = new Date(),
  canReadInspections = true,
  responsibleAgentNames = new Map(),
}) => {
  const pmeRows = [...pmes].sort((a, b) => Number(a.id) - Number(b.id))
  const pmeIds = new Set(pmeRows.map(pme => String(pme.id)))
  const visibleAppointments = canReadInspections
    ? appointments.filter(item => pmeIds.has(String(item.pmeId)))
    : []
  const visibleReports = canReadInspections
    ? reports.filter(item => pmeIds.has(String(item.pmeId)))
    : []
  const statusCounts = new Map(ADMINISTRATIVE_AUTHORIZATION_STATUSES.map(({ code }) => [code, 0]))
  const authorizationRows = []
  const mainRows = pmeRows.map(pme => {
    const authorizationStatus = getAdministrativeAuthorizationStatus(pme, today)
    if (statusCounts.has(authorizationStatus)) {
      statusCounts.set(authorizationStatus, statusCounts.get(authorizationStatus) + 1)
    }
    const { appointment, report } = canReadInspections
      ? getLatestPmeInspection(pme.id, visibleAppointments, visibleReports)
      : { appointment: null, report: null }
    const statusLabel = administrativeStatusLabels.get(authorizationStatus) || ''
    const studyStatus = pme.authorizationStatus === 'EN_ETUDE_ADMINISTRATIVE'
      ? AUTH_LABELS.EN_ETUDE_ADMINISTRATIVE
      : ''
    const inspectionStatus = appointment
      ? appointmentLabels[appointment.status] || appointment.status
      : pme.authorizationStatus === 'EN_ATTENTE_INSPECTION'
        ? AUTH_LABELS.EN_ATTENTE_INSPECTION
        : ''
    const signatureStatus = pme.authorizationStatus === 'EN_ATTENTE_SIGNATURE'
      ? AUTH_LABELS.EN_ATTENTE_SIGNATURE
      : ''
    const agentId = pme.authorizationAgentId || ''
    const agentName = responsibleAgentNames.get(String(agentId)) || ''
    const updated = latestUpdate(pme, appointment, report)
    authorizationRows.push({
      status: authorizationStatus,
      row: [
        pme.id,
        pme.nom || '',
        pme.communes || '',
        statusLabel,
        DOSSIER_LABELS[pme.dossierStatus] || pme.dossierStatus || '',
        pme.authorizationReference || '',
        formatDate(pme.authorizationIssueDate),
        formatDate(pme.authorizationExpiryDate),
        formatDateTime(updated),
        combineObservations(pme),
      ],
    })
    return [
      pme.id,
      pme.nom || '',
      pme.contact || '',
      pme.tel || '',
      pme.email || '',
      pme.communes || '',
      pme.quartiers || '',
      pme.adresse || '',
      pme.type || '',
      formatDate(pme.createdAt),
      agentName || agentId,
      DOSSIER_LABELS[pme.dossierStatus] || pme.dossierStatus || '',
      studyStatus,
      inspectionStatus,
      formatDateTime(appointment?.scheduledAt),
      formatDate(report?.date),
      inspectionResultLabels[report?.result] || report?.result || '',
      signatureStatus,
      statusLabel,
      pme.authorizationReference || '',
      formatDate(pme.authorizationIssueDate),
      formatDate(pme.authorizationExpiryDate),
      formatDateTime(updated),
      combineObservations(pme),
    ]
  })
  const generated = generatedAt instanceof Date ? generatedAt : new Date(generatedAt)
  const generatedLabel = Number.isNaN(generated.getTime())
    ? ''
    : generated.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Kinshasa' })
  const dashboardRows = [
    ['Date de génération', generatedLabel],
    ['Nombre total de PME enregistrées', pmeRows.length],
    ...ADMINISTRATIVE_AUTHORIZATION_STATUSES.map(({ code, label }) => [
      code === 'EXPIRE' ? 'Nombre d’autorisations expirées' : `Nombre de PME ${label.toLowerCase()}`,
      statusCounts.get(code) || 0,
    ]),
    ['Nombre d’inspections planifiées', canReadInspections ? visibleAppointments.filter(item => item.status === 'PLANIFIEE').length : 'Non accessible'],
    ['Nombre d’inspections validées', canReadInspections ? visibleAppointments.filter(item => item.status === 'VALIDEE').length : 'Non accessible'],
    ['Nombre d’inspections effectuées', canReadInspections ? visibleAppointments.filter(item => item.status === 'EFFECTUEE').length : 'Non accessible'],
    ['Nombre d’inspections repoussées', canReadInspections ? visibleAppointments.filter(item => item.status === 'REPORTEE').length : 'Non accessible'],
    ['Nombre d’inspections annulées', canReadInspections ? visibleAppointments.filter(item => item.status === 'ANNULEE').length : 'Non accessible'],
    ['Nombre d’inspections rejetées', canReadInspections ? visibleAppointments.filter(item => item.status === 'REJETEE').length : 'Non accessible'],
  ]
  authorizationRows.sort((a, b) => ADMINISTRATIVE_AUTHORIZATION_STATUSES
    .findIndex(status => status.code === a.status) - ADMINISTRATIVE_AUTHORIZATION_STATUSES
    .findIndex(status => status.code === b.status))

  const sheets = [
    {
      name: 'Tableau de bord',
      headers: [ADMINISTRATIVE_REPORT_TITLE],
      rows: dashboardRows,
      autoFilter: false,
      widths: [42, 30],
    },
    {
      name: 'Liste générale PME',
      headers: MAIN_HEADERS,
      rows: mainRows,
      statusColumnIndexes: [18],
      widths: [22, 32, 28, 18, 30, 20, 24, 38, 22, 18, 30, 28, 26, 24, 22, 20, 30, 26, 36, 28, 22, 22, 22, 60],
    },
    {
      name: 'Suivi autorisations',
      headers: AUTHORIZATION_HEADERS,
      rows: authorizationRows.map(item => item.row),
      statusColumnIndexes: [3],
      widths: [22, 32, 20, 36, 28, 28, 20, 20, 22, 60],
    },
    {
      name: 'Suivi inspections',
      headers: INSPECTION_HEADERS,
      rows: canReadInspections ? inspectionRows(pmeRows, visibleAppointments, visibleReports) : [],
      statusColumnIndexes: [3],
      widths: [32, 20, 30, 32, 24, 24, 38, 20, 30, 60],
    },
  ]
  return sheets
}

export const createInspectionReportSheets = ({
  pmes,
  appointments,
  reports,
  generatedAt = new Date(),
}) => {
  const generated = generatedAt instanceof Date ? generatedAt : new Date(generatedAt)
  const generatedLabel = Number.isNaN(generated.getTime())
    ? ''
    : generated.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Kinshasa' })
  return [
    {
      name: 'Tableau de bord',
      headers: [ADMINISTRATIVE_REPORT_TITLE],
      rows: [
        ['Date de génération', generatedLabel],
        ['PME assignées visibles', pmes.length],
        ['Inspections planifiées', appointments.filter(item => item.status === 'PLANIFIEE').length],
        ['Inspections validées', appointments.filter(item => item.status === 'VALIDEE').length],
        ['Inspections effectuées', appointments.filter(item => item.status === 'EFFECTUEE').length],
        ['Inspections repoussées', appointments.filter(item => item.status === 'REPORTEE').length],
        ['Inspections annulées', appointments.filter(item => item.status === 'ANNULEE').length],
        ['Inspections rejetées', appointments.filter(item => item.status === 'REJETEE').length],
      ],
      autoFilter: false,
      widths: [42, 30],
    },
    {
      name: 'Suivi inspections',
      headers: INSPECTION_HEADERS,
      rows: inspectionRows(pmes, appointments, reports),
      statusColumnIndexes: [3],
      widths: [32, 20, 30, 32, 24, 24, 38, 20, 30, 60],
    },
  ]
}
