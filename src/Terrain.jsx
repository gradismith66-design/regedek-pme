import { useEffect, useMemo, useState } from 'react'
import {
  Activity, AlertTriangle, ArrowRight, Bell, Building2, CalendarClock, Camera,
  CheckCircle2, ChevronLeft, ChevronRight, ClipboardCheck, Clock3, FileText,
  Home, LocateFixed, LogOut, MapPin, Pencil, RefreshCw, Search, ShieldCheck, Trash2,
  UserRound, Wifi, WifiOff, X,
} from 'lucide-react'
import { supabase } from './supabase.js'
import { AUTH_LABELS, DOSSIER_LABELS } from './status.js'
import { isInspectionOnlyRole } from './inspectionAgents.js'
import {
  createOperation, deleteOperation, getOfflineSummary,
  listOperationFiles, listOperations,
  recoverInterruptedOperations,
} from './offlineStore.js'
import './terrain.css'

const PAGE_SIZE = 20
const AUTH_TONES = {
  EXPIRE: 'red', EN_ETUDE_ADMINISTRATIVE: 'blue', EN_ATTENTE_INSPECTION: 'orange',
  EN_ATTENTE_SIGNATURE: 'orange', AUTORISE: 'green', NON_CONFORME: 'red',
}
const DOSSIER_TONES = {
  DOSSIER_NON_SOUMIS: 'muted', DOSSIER_RECU: 'blue', DOSSIER_INCOMPLET: 'orange',
  DOCUMENTS_MANQUANTS: 'red', EN_COURS_DE_VERIFICATION: 'blue', DOSSIER_COMPLET: 'green',
  VALIDE_ADMINISTRATIVEMENT: 'green', REJETE_ADMINISTRATIVEMENT: 'red',
}
const VISIT_RESULTS = {
  CONFORME: 'Conforme', CONFORME_AVEC_OBSERVATIONS: 'Conforme avec observations',
  NON_CONFORME: 'Non conforme', REINSPECTION_REQUISE: 'Inspection à reprogrammer',
}
const formatDate = value => value
  ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'Africa/Kinshasa' }).format(new Date(`${String(value).slice(0, 10)}T12:00:00Z`))
  : 'Non renseignée'
const formatDateTime = value => value
  ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Kinshasa' }).format(new Date(value))
  : 'Date non renseignée'
const localInputDateTime = () => {
  const date = new Date()
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 16)
}
const getUserName = user => user?.user_metadata?.full_name
  || user?.user_metadata?.name
  || user?.email?.split('@')[0]
  || 'Agent'

function StatusTag({ label, tone = 'muted' }) {
  return <span className={`terrain-status terrain-status-${tone}`}>{label}</span>
}

function Metric({ icon: Icon, label, value, tone = 'green', onClick }) {
  const content = <>
    <span className={`terrain-metric-icon terrain-metric-${tone}`}><Icon size={19} aria-hidden="true" /></span>
    <span className="terrain-metric-copy"><span>{label}</span><strong>{value ?? '—'}</strong></span>
    {onClick && <ArrowRight className="terrain-metric-arrow" size={17} aria-hidden="true" />}
  </>
  return onClick
    ? <button className="terrain-metric terrain-metric-action" onClick={onClick}>{content}</button>
    : <div className="terrain-metric">{content}</div>
}

export default function TerrainApp({
  session,
  inspectorName,
  permissions,
  permissionsVerified,
  role,
  canReadInspections,
  canCreateInspection,
  canManageInspectionAttachments,
  canDraftInspection,
  canDraftInspectionAttachments,
  onSyncOfflineOperations,
  notice,
  onClearNotice,
  onSignOut,
  onSaveInspection,
  onUploadInspectionAttachments,
  onOpenDocument,
}) {
  const user = session.user
  const userName = getUserName(user)
  const inspectionOnlyAgent = isInspectionOnlyRole(role)
  const hasPermission = permission => permissions.includes(permission)
  const [pane, setPane] = useState(inspectionOnlyAgent ? 'field' : 'home')
  const [online, setOnline] = useState(navigator.onLine)
  const [dashboard, setDashboard] = useState({ pmes: null, incomplete: null, pending: null, inspections: null })
  const [dashboardBusy, setDashboardBusy] = useState(false)
  const [dashboardError, setDashboardError] = useState('')
  const [recentActivities, setRecentActivities] = useState([])
  const [activityError, setActivityError] = useState('')
  const [search, setSearch] = useState('')
  const [commune, setCommune] = useState('')
  const [sector, setSector] = useState('')
  const [page, setPage] = useState(0)
  const [pmeRows, setPmeRows] = useState([])
  const [pmeCount, setPmeCount] = useState(0)
  const [pmeBusy, setPmeBusy] = useState(false)
  const [pmeError, setPmeError] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [selectedPme, setSelectedPme] = useState(null)
  const [selectedDocuments, setSelectedDocuments] = useState([])
  const [selectedHistory, setSelectedHistory] = useState([])
  const [detailBusy, setDetailBusy] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [appointments, setAppointments] = useState([])
  const [visitHistory, setVisitHistory] = useState([])
  const [visitsBusy, setVisitsBusy] = useState(false)
  const [visitsError, setVisitsError] = useState('')
  const [reportTarget, setReportTarget] = useState(null)
  const [offlineOperations, setOfflineOperations] = useState([])
  const [offlineSummary, setOfflineSummary] = useState({ dossiers: 0, operations: 0, photos: 0, errors: 0, quarantined: 0, orphanedUploads: 0, lastSuccessfulSyncAt: null })
  const [offlineError, setOfflineError] = useState('')
  const [syncFeedback, setSyncFeedback] = useState('')
  const [offlineBusy, setOfflineBusy] = useState(false)
  const [showOfflineErrors, setShowOfflineErrors] = useState(false)
  const [draftToEdit, setDraftToEdit] = useState(null)
  const hasCurrentAuthorization = online && permissionsVerified
  const canReadPmes = hasCurrentAuthorization && hasPermission('pme.read')
  const canReadDocuments = hasCurrentAuthorization && hasPermission('document.read')
  const canReadActivities = hasCurrentAuthorization && hasPermission('activity.read')

  const refreshOfflineData = async () => {
    try {
      const [operations, summary] = await Promise.all([
        listOperations(user.id),
        getOfflineSummary(user.id),
      ])
      setOfflineOperations(operations)
      setOfflineSummary(summary)
      setOfflineError('')
    } catch (error) {
      setOfflineError(`Stockage terrain local indisponible : ${error.message}`)
    }
  }

  useEffect(() => {
    const updateOnline = () => {
      const nextOnline = navigator.onLine
      setOnline(nextOnline)
      if (!nextOnline) {
        if (reportTarget) setSyncFeedback('Connexion perdue : le formulaire terrain est fermé; son brouillon sera conservé localement si les observations ont été saisies.')
        setPmeRows([])
        setPmeCount(0)
        setPmeBusy(false)
        setPmeError('')
        setSelectedId(null)
        setSelectedPme(null)
        setSelectedDocuments([])
        setSelectedHistory([])
        setDetailBusy(false)
        setAppointments([])
        setVisitHistory([])
        setVisitsBusy(false)
        setRecentActivities([])
        setDashboard({ pmes: null, incomplete: null, pending: null, inspections: null })
        setDashboardBusy(false)
      }
    }
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
    }
  }, [])

  useEffect(() => {
    let active = true
    recoverInterruptedOperations(user.id).then(() => {
      if (active) refreshOfflineData()
    }).catch(error => {
      if (active) setOfflineError(`Récupération des opérations locales impossible : ${error.message}`)
    })
    return () => { active = false }
  }, [user.id])

  useEffect(() => {
    if (!canReadPmes) return
    let active = true
    setDashboardBusy(true)
    setDashboardError('')
    const requests = [
      supabase.from('pmes').select('id', { count: 'exact', head: true }).is('archived_at', null),
      supabase.from('pmes').select('id', { count: 'exact', head: true }).is('archived_at', null)
        .in('dossier_status', ['DOSSIER_INCOMPLET', 'DOCUMENTS_MANQUANTS']),
      supabase.from('pmes').select('id', { count: 'exact', head: true }).is('archived_at', null)
        .in('authorization_status', ['EN_ETUDE_ADMINISTRATIVE', 'EN_ATTENTE_INSPECTION', 'EN_ATTENTE_SIGNATURE']),
    ]
    if (canReadInspections) {
      requests.push(supabase.from('pme_inspection_appointments').select('id', { count: 'exact', head: true })
        .in('status', ['PLANIFIEE', 'REPORTEE']))
    }
    Promise.all(requests).then(results => {
      if (!active) return
      const failed = results.find(result => result.error)
      if (failed) {
        setDashboardError(failed.error.message)
        setDashboard({ pmes: null, incomplete: null, pending: null, inspections: null })
        return
      }
      setDashboard({
        pmes: results[0].count ?? 0,
        incomplete: results[1].count ?? 0,
        pending: results[2].count ?? 0,
        inspections: canReadInspections ? results[3].count ?? 0 : null,
      })
    }).catch(error => {
      if (active) {
        setDashboard({ pmes: null, incomplete: null, pending: null, inspections: null })
        setDashboardError(error.message)
      }
    }).finally(() => {
      if (active) setDashboardBusy(false)
    })
    return () => { active = false }
  }, [canReadPmes, canReadInspections, user.id])

  useEffect(() => {
    if (!canReadActivities || !['home', 'notifications'].includes(pane)) return
    let active = true
    setActivityError('')
    supabase.from('staff_activity_log').select('id,operation,entity_type,created_at,actor_name')
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(pane === 'home' ? 5 : 30)
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          setRecentActivities([])
          setActivityError(error.message)
        }
        else setRecentActivities(data || [])
      })
    return () => { active = false }
  }, [canReadActivities, pane])

  useEffect(() => {
    if (pane !== 'pmes' || !canReadPmes) return
    let active = true
    setPmeBusy(true)
    setPmeError('')
    let query = supabase.from('pmes')
      .select('id,nom,type,communes,quartiers,tel,adresse,dossier_status,authorization_status,authorization_expiry_date,archived_at', { count: 'exact' })
      .is('archived_at', null)
      .order('nom', { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1)
    if (search.trim()) {
      const term = search.trim().replace(/[(),]/g, ' ')
      const exactId = /^\d+$/.test(term) ? `,id.eq.${term}` : ''
      query = query.or(`nom.ilike.%${term}%,num_aut.ilike.%${term}%,authorization_reference.ilike.%${term}%${exactId}`)
    }
    if (commune.trim()) query = query.ilike('communes', `%${commune.trim()}%`)
    if (sector.trim()) query = query.ilike('type', `%${sector.trim()}%`)
    query.then(({ data, error, count }) => {
      if (!active) return
      if (error) {
        setPmeRows([])
        setPmeCount(0)
        setPmeError(error.message)
      }
      else {
        setPmeRows(data || [])
        setPmeCount(count ?? 0)
      }
    }).catch(error => {
      if (active) {
        setPmeRows([])
        setPmeCount(0)
        setPmeError(error.message)
      }
    }).finally(() => {
      if (active) setPmeBusy(false)
    })
    return () => { active = false }
  }, [pane, canReadPmes, page, search, commune, sector])

  useEffect(() => {
    if (!selectedId) return
    let active = true
    setDetailBusy(true)
    setDetailError('')
    if (!online) {
      setSelectedPme(null)
      setSelectedDocuments([])
      setSelectedHistory([])
      setDetailError('La connexion est nécessaire pour revalider l’accès à cette fiche et à ses documents.')
      setDetailBusy(false)
      return () => { active = false }
    }
    const pmeRequest = supabase.from('pmes').select(
      'id,nom,type,num_aut,date_aut,exp_aut,date_agr,exp_agr,contact,fonction,tel,email,adresse,communes,quartiers,statut_juridique,nb_autorisations,dossier_status,dossier_observations,dossier_updated_at,authorization_status,authorization_reference,authorization_issue_date,authorization_expiry_date,authorization_observations,authorization_change_reason,authority_signer_name,authority_signer_title',
    ).eq('id', selectedId).maybeSingle()
    const documentsRequest = canReadDocuments
      ? supabase.from('pme_documents').select('id,pme_id,document_name,status,storage_path,original_filename,observations,created_at')
        .eq('pme_id', selectedId).order('created_at', { ascending: false }).limit(50)
      : Promise.resolve({ data: [], error: null })
    const historyRequest = supabase.from('pme_dossier_history')
      .select('id,event_type,old_status,new_status,observations,created_at,actor_id')
      .eq('pme_id', selectedId).order('created_at', { ascending: false }).limit(20)
    Promise.all([pmeRequest, documentsRequest, historyRequest]).then(([pmeResult, documentResult, historyResult]) => {
      if (!active) return
      const failed = [pmeResult, documentResult, historyResult].find(result => result.error)
      if (failed) {
        setSelectedPme(null)
        setSelectedDocuments([])
        setSelectedHistory([])
        setDetailError(failed.error.message)
        return
      }
      setSelectedPme(pmeResult.data)
      setSelectedDocuments(documentResult.data || [])
      setSelectedHistory(historyResult.data || [])
    }).catch(error => {
      if (active) {
        setSelectedPme(null)
        setSelectedDocuments([])
        setSelectedHistory([])
        setDetailError(error.message)
      }
    }).finally(() => {
      if (active) setDetailBusy(false)
    })
    return () => { active = false }
  }, [selectedId, canReadDocuments, online, user.id])

  useEffect(() => {
    if (pane !== 'field' || !canReadInspections) return
    let active = true
    setVisitsBusy(true)
    setVisitsError('')
    Promise.all([
      supabase.from('pme_inspection_appointments')
        .select('id,pme_id,scheduled_at,location,inspector_id,inspector_name,instructions,status')
        .order('scheduled_at', { ascending: true }).limit(100),
      supabase.from('pme_inspection_reports')
        .select('id,pme_id,appointment_id,result,observations,inspection_date,created_at,inspector_name')
        .order('created_at', { ascending: false }).limit(20),
    ]).then(async ([appointmentResult, historyResult]) => {
      if (!active) return
      if (appointmentResult.error || historyResult.error) {
        setAppointments([])
        setVisitHistory([])
        setVisitsError((appointmentResult.error || historyResult.error).message)
        return
      }
      const rows = appointmentResult.data || []
      const ids = [...new Set(rows.map(row => row.pme_id))]
      let names = new Map()
      if (ids.length) {
        const { data, error } = await supabase.from('pmes').select('id,nom,authorization_status').in('id', ids)
        if (error) throw error
        names = new Map((data || []).map(pme => [pme.id, pme]))
      }
      const visibleAppointments = rows.map(row => ({ ...row, pme: names.get(row.pme_id) }))
      if (!active) return
      setAppointments(visibleAppointments)
      setVisitHistory(historyResult.data || [])
    }).catch(error => {
      if (active) {
        setAppointments([])
        setVisitHistory([])
        setVisitsError(error.message)
      }
    }).finally(() => {
      if (active) setVisitsBusy(false)
    })
    return () => { active = false }
  }, [pane, canReadInspections, user.id])

  const pageCount = Math.max(1, Math.ceil(pmeCount / PAGE_SIZE))
  const greeting = useMemo(() => {
    const hour = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Africa/Kinshasa' }).format(new Date()))
    return hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir'
  }, [])

  const openPme = id => {
    setSelectedPme(null)
    setSelectedDocuments([])
    setSelectedHistory([])
    setSelectedId(id)
  }

  const saveOfflineDraft = async ({ target, data, files, operationId }) => {
    const operation = await createOperation({
      userId: user.id,
      pmeId: target.pmeId,
      type: target.observationOnly ? 'visit_observation' : 'visit_report_draft',
      data,
      files,
      existingId: operationId,
    })
    await refreshOfflineData()
    setDraftToEdit(null)
    setReportTarget(null)
    setSyncFeedback('Brouillon enregistré uniquement sur cet appareil. Rien n’a été envoyé au serveur.')
    return operation
  }

  const editOfflineDraft = async operation => {
    try {
      const attachments = await listOperationFiles(user.id, operation.id)
      const files = attachments.map(attachment =>
        new File([attachment.blob], attachment.name, { type: attachment.mimeType }),
      )
      setDraftToEdit({ ...operation, files })
      setReportTarget({
        pmeId: operation.pmeId,
        appointmentId: operation.data.appointmentId || null,
        name: operation.data.pmeName || `PME ${operation.pmeId}`,
        observationOnly: operation.type === 'visit_observation',
      })
    } catch (error) {
      setOfflineError(`Ouverture du brouillon impossible : ${error.message}`)
    }
  }

  const requestSync = async () => {
    if (!online || !permissionsVerified || offlineBusy) {
      setSyncFeedback('Une connexion et une revalidation des permissions Supabase sont nécessaires pour synchroniser.')
      return
    }
    setOfflineBusy(true)
    setSyncFeedback('')
    try {
      const results = await onSyncOfflineOperations(user.id)
      await refreshOfflineData()
      const synced = results.filter(result => result.status === 'synced').length
      const conflicts = results.filter(result => result.status === 'conflict').length
      const failed = results.filter(result => result.status === 'failed').length
      const denied = results.filter(result => result.authorizationDenied).length
      const potentialOrphans = results.filter(result => result.potentialOrphan).length
      setSyncFeedback(results.length
        ? `${synced} opération(s) synchronisée(s), ${conflicts} à résoudre et ${failed} en échec.${denied ? ` ${denied} refusée(s) : l’accès ou les permissions ont changé; aucune donnée concernée n’a été transmise.` : ''}${potentialOrphans ? ` ${potentialOrphans} fichier(s) Storage peuvent être orphelins après un refus. Aucune suppression automatique n’a été faite; une vérification serveur est nécessaire.` : ''}`
        : 'Aucune opération éligible à la synchronisation. Les observations libres restent locales.')
    } catch (error) {
      setSyncFeedback(`Synchronisation impossible : ${error.message}`)
    } finally {
      setOfflineBusy(false)
    }
  }

  const navItems = inspectionOnlyAgent
    ? [
      { id: 'home', label: 'Tableau de bord', icon: Home },
      { id: 'pmes', label: 'Liste des PME', icon: Building2 },
      { id: 'field', label: 'Inspections et rapports', icon: ClipboardCheck },
      { id: 'profile', label: 'Paramètres', icon: UserRound },
    ]
    : [
      { id: 'home', label: 'Accueil', icon: Home },
      { id: 'pmes', label: 'PME', icon: Building2 },
      { id: 'field', label: 'Terrain', icon: ClipboardCheck },
      { id: 'notifications', label: 'Alertes', icon: Bell },
      { id: 'sync', label: 'Hors ligne', icon: RefreshCw },
      { id: 'profile', label: 'Profil', icon: UserRound },
    ]

  return <div className="terrain-root">
    <header className="terrain-header">
      <a className="terrain-brand" href="/" aria-label="Retour à REGEDEK PME">
        <img src="/favicon.png" alt="" />
        <span><strong>REGEDEK</strong><small>ESPACE TERRAIN</small></span>
      </a>
      <div className={`terrain-network ${online ? 'is-online' : 'is-offline'}`} role="status">
        {online ? <Wifi size={16} aria-hidden="true" /> : <WifiOff size={16} aria-hidden="true" />}
        <span>{online ? 'En ligne' : 'Hors connexion'}</span>
      </div>
      {!inspectionOnlyAgent && <a className="terrain-admin-link" href="/">Interface administrative</a>}
    </header>

    {!online && <div className="terrain-offline-banner" role="status">
      <WifiOff size={17} aria-hidden="true" />
      <span>Hors connexion : les permissions ne peuvent pas être revalidées. Les PME, inspections et documents privés sont masqués; seuls les brouillons locaux restent disponibles.</span>
    </div>}
    {online && !permissionsVerified && <div className="terrain-offline-banner" role="status">
      <ShieldCheck size={17} aria-hidden="true" />
      <span>Accès en attente de vérification auprès de Supabase. Aucune permission locale mise en cache n’est utilisée.</span>
    </div>}
    {offlineError && <p className="terrain-error terrain-offline-error" role="alert">{offlineError}</p>}
    {syncFeedback && <div className="terrain-notice" role="status"><span>{syncFeedback}</span><button type="button" aria-label="Fermer la notification" onClick={() => setSyncFeedback('')}><X size={18} /></button></div>}
    {notice && <div className="terrain-notice" role="status">
      <span>{notice}</span>
      <button type="button" aria-label="Fermer la notification" onClick={onClearNotice}><X size={18} /></button>
    </div>}

    <main className="terrain-main">
      {pane === 'home' && <section className="terrain-pane" aria-labelledby="terrain-home-title">
        <div className="terrain-welcome">
          <div>
            <p className="terrain-eyebrow">ESPACE AGENT</p>
            <h1 id="terrain-home-title">{greeting}, {userName}</h1>
            <p>Votre activité terrain, au même endroit.</p>
          </div>
          <div className="terrain-sync-state">
            <span className="terrain-sync-dot" />
            <div><strong>{online ? 'Synchronisation disponible' : 'Synchronisation suspendue'}</strong><small>{online ? 'Les actions autorisées sont transmises directement.' : 'Reconnectez-vous pour consulter et enregistrer.'}</small></div>
          </div>
        </div>

        {!canReadPmes ? (online ? <PermissionNotice /> : <p className="terrain-muted-copy">Reconnectez-vous pour vérifier votre accès aux PME.</p>) : <>
          <div className="terrain-section-heading"><div><p className="terrain-eyebrow">VOTRE REGISTRE</p><h2>Vue d’ensemble</h2></div><button className="terrain-text-action" onClick={() => setPane('pmes')}>Voir les PME <ArrowRight size={16} /></button></div>
          {dashboardError && <p className="terrain-error" role="alert">Chargement des indicateurs impossible : {dashboardError}</p>}
          <div className="terrain-metrics">
            <Metric icon={Building2} label="PME accessibles" value={dashboardBusy ? '…' : dashboard.pmes} onClick={() => setPane('pmes')} />
            <Metric icon={AlertTriangle} label="Dossiers incomplets" value={dashboardBusy ? '…' : dashboard.incomplete} tone="orange" onClick={() => { setPane('pmes'); setSearch(''); setPage(0) }} />
            <Metric icon={Clock3} label="Décisions en attente" value={dashboardBusy ? '…' : dashboard.pending} tone="blue" onClick={() => { setPane('pmes'); setSearch(''); setPage(0) }} />
            {canReadInspections && <Metric icon={CalendarClock} label="Inspections planifiées" value={dashboardBusy ? '…' : dashboard.inspections} tone="charcoal" onClick={() => setPane('field')} />}
          </div>
        </>}

        <div className="terrain-section-heading terrain-activity-heading"><div><p className="terrain-eyebrow">ACTIVITÉ</p><h2>Dernières activités</h2></div>{canReadActivities && <button className="terrain-text-action" onClick={() => setPane('notifications')}>Tout voir <ArrowRight size={16} /></button>}</div>
        {canReadActivities ? <ActivityList rows={recentActivities.slice(0, 5)} error={activityError} /> : <div className="terrain-empty terrain-empty-compact"><ShieldCheck size={20} /><span>Le journal d’activité n’est pas inclus dans les permissions de ce compte.</span></div>}
      </section>}

      {pane === 'pmes' && <section className="terrain-pane" aria-labelledby="terrain-pmes-title">
        <div className="terrain-page-title"><p className="terrain-eyebrow">REGISTRE AUTORISÉ</p><h1 id="terrain-pmes-title">PME</h1><p>Recherche et consultation selon vos permissions REGEDEK.</p></div>
        {!canReadPmes ? (online ? <PermissionNotice /> : <p className="terrain-muted-copy">La connexion est nécessaire pour vérifier les PME qui vous sont attribuées.</p>) : <>
          <div className="terrain-filters">
            <label className="terrain-search-field"><Search size={19} aria-hidden="true" /><span className="sr-only">Rechercher par nom</span><input value={search} onChange={event => { setSearch(event.target.value); setPage(0) }} placeholder="Nom de l’entreprise" /></label>
            <label><span>Commune</span><input value={commune} onChange={event => { setCommune(event.target.value); setPage(0) }} placeholder="Toutes les communes" /></label>
            <label><span>Secteur</span><input value={sector} onChange={event => { setSector(event.target.value); setPage(0) }} placeholder="Tous les secteurs" /></label>
            <p className="terrain-result-count">{pmeBusy ? 'Recherche…' : `${pmeCount.toLocaleString('fr-FR')} PME accessibles`}</p>
          </div>
          {pmeError && <p className="terrain-error" role="alert">Impossible de charger les PME : {pmeError}</p>}
          {pmeBusy ? <LoadingLine label="Chargement des PME…" /> : pmeRows.length ? <div className="terrain-pme-list">
          {pmeRows.map(pme => <PmeRow key={pme.id} pme={pme} onOpen={() => openPme(pme.id)} onReport={role === 'agent' ? undefined : () => setReportTarget({ pmeId: pme.id, name: pme.nom, authorization_status: pme.authorization_status })} canDraftInspection={canDraftInspection && role !== 'agent'} />)}
          </div> : <div className="terrain-empty"><Search size={24} /><strong>Aucune PME trouvée</strong><span>Essayez un autre nom ou ajustez les filtres.</span></div>}
          <div className="terrain-pagination">
            <button type="button" className="terrain-icon-button" aria-label="Page précédente" disabled={page === 0 || pmeBusy} onClick={() => setPage(current => Math.max(0, current - 1))}><ChevronLeft size={20} /></button>
            <span>Page {page + 1} sur {pageCount}</span>
            <button type="button" className="terrain-icon-button" aria-label="Page suivante" disabled={page + 1 >= pageCount || pmeBusy} onClick={() => setPage(current => current + 1)}><ChevronRight size={20} /></button>
          </div>
        </>}
      </section>}

      {pane === 'sync' && <section className="terrain-pane" aria-labelledby="terrain-sync-title">
        <div className="terrain-page-title"><p className="terrain-eyebrow">STOCKAGE LOCAL</p><h1 id="terrain-sync-title">Centre hors connexion</h1><p>Les opérations en attente restent sur cet appareil jusqu’à une synchronisation revalidée par le serveur.</p></div>
        <div className={`terrain-sync-card ${online ? 'is-online' : 'is-offline'}`} role="status">
          {online ? <Wifi size={20} /> : <WifiOff size={20} />}
          <div><strong>{online ? 'Connecté' : 'Hors connexion'}</strong><span>{online ? 'Les opérations sont revalidées auprès de Supabase avant transmission.' : 'Les données privées ne sont pas consultables sans vérification serveur.'}</span></div>
        </div>
        <div className="terrain-metrics terrain-offline-metrics">
          <Metric icon={Building2} label="Anciennes copies PME (non consultables)" value={offlineSummary.dossiers} />
          <Metric icon={ClipboardCheck} label="Opérations en attente" value={offlineSummary.operations} />
          <Metric icon={Camera} label="Fichiers à transmettre" value={offlineSummary.photos} />
          <Metric icon={AlertTriangle} label="Erreurs ou conflits" value={offlineSummary.errors} tone="orange" />
        </div>
        <div className="terrain-sync-actions">
          <button type="button" className="terrain-button" disabled={!online || !permissionsVerified || offlineBusy || !offlineOperations.some(operation => ['pending', 'failed'].includes(operation.status))} onClick={requestSync}><RefreshCw size={17} />{offlineBusy ? 'Synchronisation…' : 'Synchroniser maintenant'}</button>
          <button type="button" className="terrain-button terrain-button-outline" onClick={() => { setShowOfflineErrors(false); document.getElementById('terrain-offline-operations')?.scrollIntoView({ behavior: 'smooth' }) }}>Voir les opérations en attente</button>
          <button type="button" className="terrain-button terrain-button-outline" onClick={() => { setShowOfflineErrors(true); document.getElementById('terrain-offline-operations')?.scrollIntoView({ behavior: 'smooth' }) }}>Consulter les erreurs</button>
        </div>
        <div className="terrain-detail-section">
          <h2>Dernière synchronisation réussie</h2>
          <p>{offlineSummary.lastSuccessfulSyncAt ? formatDateTime(offlineSummary.lastSuccessfulSyncAt) : 'Aucune synchronisation serveur n’a encore abouti.'}</p>
        </div>
        <p className="terrain-offline-hint">Les fiches PME et documents privés sont purgés lorsque l’accès serveur n’est plus vérifiable. Les opérations et photographies non synchronisées sont conservées en quarantaine à la déconnexion. IndexedDB n’est pas chiffrée; utilisez un appareil protégé et ne partagez pas ce navigateur.</p>
        {offlineSummary.quarantined > 0 && <p className="terrain-offline-hint">{offlineSummary.quarantined} opération(s) en quarantaine : reconnectez-vous au même compte pour revalider les permissions avant toute synchronisation.</p>}
        {offlineSummary.orphanedUploads > 0 && <p className="terrain-error" role="alert">{offlineSummary.orphanedUploads} téléversement(s) sans confirmation locale de métadonnées. Ne les supprimez pas manuellement avant vérification des pièces jointes serveur.</p>}
        <div className="terrain-section-heading" id="terrain-offline-operations"><div><p className="terrain-eyebrow">FILE LOCALE</p><h2>{showOfflineErrors ? 'Erreurs et conflits' : 'Opérations en attente'}</h2></div></div>
        {!online && offlineSummary.operations > 0
          ? <div className="terrain-empty terrain-empty-compact"><ShieldCheck size={20} /><span>{offlineSummary.operations} opération(s) et leurs pièces jointes restent masquées jusqu’à une nouvelle vérification serveur.</span></div>
          : offlineOperations.filter(operation => showOfflineErrors ? ['failed', 'conflict'].includes(operation.status) : operation.status !== 'synced').length
          ? <div className="terrain-operation-list">{offlineOperations.filter(operation => showOfflineErrors ? ['failed', 'conflict'].includes(operation.status) : operation.status !== 'synced').map(operation => <article className="terrain-operation" key={operation.id}>
            <div><strong>{operation.data.pmeName || `PME ${operation.pmeId}`}</strong><span>{operation.data.observations}</span><small>{formatDateTime(operation.updatedAt)} · {operation.remoteReportId ? `Compte rendu déjà enregistré; reprise des pièces requise : ${operation.lastError || 'synchronisation partielle'}` : operation.status === 'conflict' ? `Intervention requise : ${operation.lastError || 'conflit à résoudre'}` : operation.status === 'failed' ? `Échec : ${operation.lastError || 'erreur inconnue'}` : operation.status === 'syncing' ? 'Synchronisation en cours…' : 'En attente — non transmis'}</small></div>
            <div className="terrain-operation-actions">
              {operation.status === 'pending' && <button type="button" className="terrain-icon-button" aria-label="Modifier le brouillon" onClick={() => editOfflineDraft(operation)}><Pencil size={17} /></button>}
              {!operation.remoteReportId && operation.status !== 'syncing' && <button type="button" className="terrain-icon-button terrain-delete-button" aria-label="Supprimer le brouillon" onClick={async () => { try { await deleteOperation(user.id, operation.id); await refreshOfflineData() } catch (error) { setOfflineError(`Suppression de l’opération impossible : ${error.message}`) } }}><Trash2 size={17} /></button>}
            </div>
          </article>)}</div>
          : <div className="terrain-empty terrain-empty-compact"><ClipboardCheck size={20} /><span>{showOfflineErrors ? 'Aucune erreur ni conflit à résoudre.' : 'Aucune opération en attente.'}</span></div>}
        <p className="terrain-offline-hint">La transmission des comptes rendus requiert la migration serveur dédiée et une revalidation Supabase. Les observations libres restent locales; elles ne modifient jamais un statut administratif.</p>
      </section>}

      {pane === 'field' && <section className="terrain-pane" aria-labelledby="terrain-field-title">
        <div className="terrain-page-title"><p className="terrain-eyebrow">SUIVI DES VISITES</p><h1 id="terrain-field-title">Interventions autorisées</h1><p>Les inspections affichées sont limitées par les permissions du compte et les politiques Supabase.</p></div>
        {inspectionOnlyAgent && <button type="button" className="terrain-button terrain-button-danger" onClick={onSignOut}><LogOut size={18} />Se déconnecter</button>}
        {!canReadInspections && !canCreateInspection ? (online
          ? <PermissionNotice inspection />
          : <p className="terrain-muted-copy">Reconnectez-vous pour vérifier vos permissions et le périmètre des inspections.</p>) : <>
          {canReadInspections && <>
            {visitsError && <p className="terrain-error" role="alert">Chargement des interventions impossible : {visitsError}</p>}
            {visitsBusy ? <LoadingLine label="Chargement des interventions…" /> : appointments.length ? <div className="terrain-appointment-list">
              {appointments.map(appointment => <article className="terrain-appointment" key={appointment.id}>
                <div className="terrain-appointment-date"><CalendarClock size={19} /><span>{formatDateTime(appointment.scheduled_at)}</span></div>
                <h3>{appointment.pme?.nom || `PME ${appointment.pme_id}`}</h3>
                <p><MapPin size={16} />{appointment.location}</p>
                {appointment.instructions && <p className="terrain-appointment-instructions">{appointment.instructions}</p>}
                <div className="terrain-appointment-footer"><StatusTag label={appointment.status === 'PLANIFIEE' ? 'Planifiée' : appointment.status === 'REPORTEE' ? 'Reportée' : appointment.status} tone={appointment.status === 'PLANIFIEE' ? 'blue' : 'orange'} />
                  {canCreateInspection && <button type="button" className="terrain-button terrain-button-small" onClick={() => setReportTarget({ pmeId: appointment.pme_id, name: appointment.pme?.nom || `PME ${appointment.pme_id}`, authorization_status: appointment.pme.authorization_status, appointment })}>Rédiger le compte rendu <ArrowRight size={16} /></button>}
                </div>
              </article>)}
            </div> : <div className="terrain-empty"><CalendarClock size={24} /><strong>Aucune intervention qui vous est attribuée</strong><span>Les rendez-vous apparaîtront ici lorsqu’ils seront associés à votre compte.</span></div>}
          </>}
          {canCreateInspection && <div className="terrain-field-tip"><ClipboardCheck size={20} /><span>Un compte rendu peut être créé uniquement pour une PME en attente d’inspection. La validation finale est effectuée par Supabase.</span></div>}
          {canReadInspections && <>
            <div className="terrain-section-heading terrain-history-heading"><div><p className="terrain-eyebrow">ARCHIVE</p><h2>Historique des inspections accessibles</h2></div></div>
            {visitHistory.length ? <div className="terrain-history-list">{visitHistory.map(report => <article className="terrain-history-row" key={report.id}>
              <span className="terrain-history-icon"><CheckCircle2 size={18} /></span><div><strong>{report.pme_id ? `PME ${report.pme_id}` : 'Visite'}</strong><span>{VISIT_RESULTS[report.result] || report.result}</span><small>{formatDate(report.inspection_date)} · {formatDateTime(report.created_at)}</small></div>
            </article>)}</div> : <p className="terrain-empty terrain-empty-compact">Aucun compte rendu récent n’est associé à ce compte.</p>}
          </>}
        </>}
      </section>}

      {pane === 'notifications' && <section className="terrain-pane" aria-labelledby="terrain-notifications-title">
        <div className="terrain-page-title"><p className="terrain-eyebrow">JOURNAL AUTORISÉ</p><h1 id="terrain-notifications-title">Notifications</h1><p>Les activités ne sont affichées que si votre permission le permet.</p></div>
        {canReadActivities ? <ActivityList rows={recentActivities} error={activityError} /> : <PermissionNotice />}
      </section>}

      {pane === 'profile' && <section className="terrain-pane" aria-labelledby="terrain-profile-title">
        <div className="terrain-page-title"><p className="terrain-eyebrow">COMPTE PERSONNEL</p><h1 id="terrain-profile-title">Profil</h1></div>
        <div className="terrain-profile-card"><div className="terrain-avatar"><UserRound size={25} /></div><div><strong>{userName}</strong><span>{user.email}</span></div></div>
        <div className="terrain-profile-section"><h2>Accès</h2><p>Les opérations disponibles dépendent des permissions de votre compte et des politiques serveur.</p><div className="terrain-permission-list">{permissions.map(permission => <span key={permission}><ShieldCheck size={15} />{permission}</span>)}</div></div>
        <div className="terrain-profile-section"><h2>Connexion et synchronisation</h2><p>{online ? 'Les validations officielles utilisent le serveur. Les brouillons enregistrés explicitement restent dans la file locale.' : 'Les copies privées PME et documents ont été purgées. Les opérations et photographies non synchronisées restent locales, en quarantaine et non chiffrées.'}</p></div>
        <button type="button" className="terrain-button terrain-button-danger" onClick={onSignOut}><LogOut size={18} />Se déconnecter</button>
      </section>}
    </main>

    <nav className="terrain-bottom-nav" aria-label="Navigation terrain">
      {navItems.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={pane === id ? 'is-active' : ''} aria-current={pane === id ? 'page' : undefined} onClick={() => { setPane(id); setSelectedId(null); setReportTarget(null) }}>
        <Icon size={21} strokeWidth={pane === id ? 2.4 : 1.8} aria-hidden="true" /><span>{label}</span>
      </button>)}
    </nav>

    {selectedId && <PmeDetail
      pme={selectedPme}
      documents={selectedDocuments}
      history={selectedHistory}
      busy={detailBusy}
      error={detailError}
      canReadDocuments={canReadDocuments}
      canDraftInspection={canDraftInspection && role !== 'agent'}
      onClose={() => setSelectedId(null)}
      onOpenDocument={onOpenDocument}
      onObserve={() => setReportTarget({ pmeId: selectedPme.id, name: selectedPme.nom, observationOnly: true })}
      onReport={role === 'agent' ? undefined : () => selectedPme && setReportTarget({ pmeId: selectedPme.id, name: selectedPme.nom, authorization_status: selectedPme.authorization_status })}
    />}

    {reportTarget && <VisitReportForm
      target={reportTarget}
      inspectorName={inspectorName}
      online={online}
      canDraftInspection={canDraftInspection}
      canManageAttachments={canManageInspectionAttachments}
      canDraftAttachments={canDraftInspectionAttachments}
      officialAllowed={!reportTarget.observationOnly && canCreateInspection}
      draftOperation={draftToEdit}
      onClose={() => { setReportTarget(null); setDraftToEdit(null) }}
      onSaveInspection={onSaveInspection}
      onUploadAttachments={onUploadInspectionAttachments}
      onSaveDraft={saveOfflineDraft}
      onOfflineDraftFailure={message => setSyncFeedback(message)}
    />}
  </div>
}

function PmeRow({ pme, onOpen, onReport, canDraftInspection }) {
  const canReport = canDraftInspection && Boolean(onReport)
  return <article className="terrain-pme-row">
    <button type="button" className="terrain-pme-open" onClick={onOpen}>
      <span className="terrain-pme-mark"><Building2 size={20} /></span>
      <span className="terrain-pme-copy"><strong>{pme.nom}</strong><span>{pme.type || 'Secteur non renseigné'}{pme.communes ? ` · ${pme.communes}` : ''}</span>
        {pme.tel && <small>{pme.tel}</small>}
      </span>
      <ChevronRight className="terrain-pme-chevron" size={20} aria-hidden="true" />
    </button>
    <div className="terrain-pme-tags">
      <StatusTag label={AUTH_LABELS[pme.authorization_status] || 'Statut non renseigné'} tone={AUTH_TONES[pme.authorization_status] || 'muted'} />
      <StatusTag label={DOSSIER_LABELS[pme.dossier_status] || 'Dossier non renseigné'} tone={DOSSIER_TONES[pme.dossier_status] || 'muted'} />
    </div>
    {canReport && <button type="button" className="terrain-report-link" onClick={onReport}><ClipboardCheck size={16} />Nouvelle visite</button>}
  </article>
}

function PmeDetail({
  pme, documents, history, busy, error, canReadDocuments, canDraftInspection,
  onClose, onOpenDocument, onObserve, onReport,
}) {
  if (!pme && !busy) return <div className="terrain-dialog-backdrop" role="presentation" onClick={onClose}><section className="terrain-dialog" role="dialog" aria-modal="true" aria-label="Fiche PME">Dossier PME introuvable.</section></div>
  return <div className="terrain-dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="terrain-dialog" role="dialog" aria-modal="true" aria-labelledby="terrain-detail-title">
      <div className="terrain-dialog-header"><button type="button" className="terrain-icon-button" aria-label="Fermer la fiche" onClick={onClose}><X size={21} /></button><span>FICHE PME</span></div>
      {busy ? <LoadingLine label="Chargement de la fiche…" /> : error ? <p className="terrain-error" role="alert">{error}</p> : pme && <>
        <div className="terrain-detail-title"><p className="terrain-eyebrow">{pme.type || 'Entreprise'}</p><h2 id="terrain-detail-title">{pme.nom}</h2><p>{pme.adresse || 'Adresse non renseignée'}{pme.communes ? ` · ${pme.communes}` : ''}</p>
          <div className="terrain-pme-tags"><StatusTag label={AUTH_LABELS[pme.authorization_status] || 'Statut non renseigné'} tone={AUTH_TONES[pme.authorization_status] || 'muted'} /><StatusTag label={DOSSIER_LABELS[pme.dossier_status] || 'Dossier non renseigné'} tone={DOSSIER_TONES[pme.dossier_status] || 'muted'} /></div>
        </div>
        <section className="terrain-detail-section"><h3>Entreprise</h3><dl className="terrain-detail-grid">
          <dt>Référence PME</dt><dd>{pme.id}</dd><dt>Contact</dt><dd>{pme.contact || 'Non renseigné'}{pme.fonction ? ` · ${pme.fonction}` : ''}</dd>
          <dt>Téléphone</dt><dd>{pme.tel || 'Non renseigné'}</dd><dt>Courriel</dt><dd>{pme.email || 'Non renseigné'}</dd>
          <dt>Communes desservies</dt><dd>{pme.communes || 'Non renseignées'}</dd><dt>Quartiers</dt><dd>{pme.quartiers || 'Non renseignés'}</dd>
        </dl></section>
        <section className="terrain-detail-section"><h3>Suivi administratif</h3><dl className="terrain-detail-grid">
          <dt>Statut du dossier</dt><dd>{DOSSIER_LABELS[pme.dossier_status] || 'Non renseigné'}</dd>
          <dt>Observations dossier</dt><dd>{pme.dossier_observations || 'Aucune observation'}</dd>
          <dt>Statut autorisation</dt><dd>{AUTH_LABELS[pme.authorization_status] || 'Non renseigné'}</dd>
          <dt>Référence</dt><dd>{pme.authorization_reference || pme.num_aut || 'Non renseignée'}</dd>
          <dt>Échéance</dt><dd>{formatDate(pme.authorization_expiry_date || pme.exp_aut)}</dd>
          <dt>Observations</dt><dd>{pme.authorization_observations || 'Aucune observation'}</dd>
        </dl></section>
        <section className="terrain-detail-section"><h3>Documents</h3>
          {!canReadDocuments ? <p className="terrain-muted-copy">La consultation des pièces n’est pas comprise dans vos permissions.</p> : documents.length ? <div className="terrain-document-list">{documents.map(document => <div className="terrain-document-row" key={document.id}>
            <span className="terrain-document-icon"><FileText size={18} /></span><span><strong>{document.document_name}</strong><small>{document.status.replaceAll('_', ' ')}</small></span>
            {document.storage_path && <button type="button" className="terrain-icon-button" aria-label={`Consulter ${document.document_name}`} onClick={() => onOpenDocument({ path: document.storage_path })}><ArrowRight size={18} /></button>}
          </div>)}</div> : <p className="terrain-muted-copy">Aucun document enregistré pour cette PME.</p>}
        </section>
        <section className="terrain-detail-section"><h3>Historique du dossier</h3>
          {history.length ? <div className="terrain-history-list">{history.map(item => <article className="terrain-history-row" key={item.id}>
            <span className="terrain-history-icon"><Activity size={17} /></span><div><strong>{item.event_type.replaceAll('_', ' ')}</strong><span>{item.new_status ? `${item.old_status ? `${item.old_status.replaceAll('_', ' ')} → ` : ''}${item.new_status.replaceAll('_', ' ')}` : item.observations || 'Mise à jour du dossier'}</span><small>{formatDateTime(item.created_at)}</small></div>
          </article>)}</div> : <p className="terrain-muted-copy">Aucun événement d’historique disponible.</p>}
        </section>
        <button type="button" className="terrain-button terrain-button-outline terrain-button-full" onClick={onObserve}><ClipboardCheck size={18} />Ajouter une observation terrain</button>
        {canDraftInspection && onReport && <button type="button" className="terrain-button terrain-button-full" onClick={onReport}><ClipboardCheck size={18} />Créer un compte rendu de visite</button>}
      </>}
    </section>
  </div>
}

function VisitReportForm({
  target, inspectorName, online, canManageAttachments, canDraftAttachments, canDraftInspection, officialAllowed, draftOperation,
  onClose, onSaveInspection, onUploadAttachments, onSaveDraft, onOfflineDraftFailure,
}) {
  const canDraftReport = !target.observationOnly && (canDraftInspection || draftOperation?.type === 'visit_report_draft')
  const [result, setResult] = useState(draftOperation?.data?.result || 'CONFORME')
  const [observations, setObservations] = useState(draftOperation?.data?.observations || '')
  const [nonConformities, setNonConformities] = useState(draftOperation?.data?.nonConformities || '')
  const [recommendations, setRecommendations] = useState(draftOperation?.data?.recommendations || '')
  const [followUp, setFollowUp] = useState(draftOperation?.data?.followUp || '')
  const [visitedAt, setVisitedAt] = useState(() => {
    const value = draftOperation?.data?.visitedAt
    if (!value) return localInputDateTime()
    const date = new Date(value)
    if (!Number.isFinite(date.getTime())) return localInputDateTime()
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
    return date.toISOString().slice(0, 16)
  })
  const [gps, setGps] = useState(draftOperation?.data?.gps || null)
  const [includeGps, setIncludeGps] = useState(Boolean(draftOperation?.data?.gps))
  const [gpsStatus, setGpsStatus] = useState(draftOperation?.data?.visitLocationStatus || (draftOperation?.data?.gps ? 'captured' : 'unavailable'))
  const [gpsBusy, setGpsBusy] = useState(false)
  const [files, setFiles] = useState(draftOperation?.files || [])
  const [busy, setBusy] = useState(false)
  const [reportRecorded, setReportRecorded] = useState(false)
  const [formError, setFormError] = useState('')

  const captureGps = () => {
    if (!navigator.geolocation) {
      setGpsStatus('unavailable')
      setFormError('La géolocalisation n’est pas disponible sur cet appareil.')
      return
    }
    setGpsBusy(true)
    setFormError('')
    navigator.geolocation.getCurrentPosition(position => {
      setGps({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: Math.round(position.coords.accuracy) })
      setGpsStatus('captured')
      setIncludeGps(false)
      setGpsBusy(false)
    }, error => {
      setGpsStatus(error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable')
      setFormError(error.code === error.PERMISSION_DENIED ? 'Autorisation de localisation refusée.' : 'Position GPS indisponible. Réessayez lorsque le signal est meilleur.')
      setGpsBusy(false)
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 })
  }

  const appendFiles = async (event, captureSource = 'gallery') => {
    const selected = Array.from(event.target.files || [])
    const input = event.target
    input.value = ''
    if (files.length + selected.length > 8) {
      setFormError('Huit fichiers au maximum peuvent être joints à une observation.')
      return
    }
    const capturedAt = captureSource === 'camera' ? new Date().toISOString() : null
    let position = null
    let photoLocationStatus = 'unavailable'
    if (captureSource === 'camera' && navigator.geolocation) {
      try {
        position = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }))
        photoLocationStatus = 'captured'
      } catch (error) {
        photoLocationStatus = error?.code === 1 ? 'denied' : 'unavailable'
      }
    } else if (captureSource === 'camera' && gps && includeGps) {
      position = { coords: gps }
      photoLocationStatus = 'captured'
    }
    setFiles(current => [...current, ...selected.map(file => Object.assign(file, {
      captureSource, capturedAt,
      locationStatus: captureSource === 'camera' ? photoLocationStatus : 'unavailable',
      latitude: position?.coords?.latitude ?? null,
      longitude: position?.coords?.longitude ?? null,
    }))])
    setFormError('')
  }

  const saveDraft = async () => {
    if (!observations.trim()) {
      setFormError('Ajoutez les observations avant d’enregistrer le brouillon.')
      return
    }
    setBusy(true)
    setFormError('')
    try {
      await onSaveDraft({
        target,
        operationId: draftOperation?.id,
        files,
        data: {
          observations,
          nonConformities,
          recommendations,
          followUp,
          visitedAt: visitedAt ? new Date(visitedAt).toISOString() : new Date().toISOString(),
          inspectionDate: visitedAt ? visitedAt.slice(0, 10) : null,
          result: canDraftReport ? result : 'OBSERVATION',
          gps: gps && includeGps ? gps : null,
          visitLocationStatus: gps && includeGps ? 'captured' : gpsStatus,
          inspectorName,
          pmeName: target.name,
          appointmentId: target.appointment?.id || target.appointmentId || null,
        },
      })
    } catch (error) {
      setFormError(`Enregistrement local impossible : ${error.message}`)
      setBusy(false)
      if (!navigator.onLine) {
        onOfflineDraftFailure(`La connexion a été perdue et le brouillon n’a pas pu être enregistré localement : ${error.message}`)
        onClose()
      }
    }
  }

  useEffect(() => {
    const handleOffline = () => {
      if (navigator.onLine || busy) return
      if (observations.trim()) {
        void saveDraft()
      } else {
        onClose()
      }
    }
    window.addEventListener('offline', handleOffline)
    return () => window.removeEventListener('offline', handleOffline)
  }, [busy, observations, saveDraft, onClose])

  const submit = async event => {
    event.preventDefault()
    if (!online || !officialAllowed || draftOperation) {
      setFormError('La validation officielle est indisponible pour cette action. Enregistrez un brouillon local.')
      return
    }
    if (reportRecorded) {
      setFormError('Le compte rendu est déjà enregistré. Fermez ce formulaire pour éviter un doublon.')
      return
    }
    if (!observations.trim()) {
      setFormError('Ajoutez les observations de la visite avant de continuer.')
      return
    }
    setBusy(true)
    setFormError('')
    const details = [observations.trim()]
    if (visitedAt) details.push(`Date et heure de visite saisies : ${new Date(visitedAt).toLocaleString('fr-FR')}`)
    if (gps && includeGps) details.push(`Coordonnées GPS : ${gps.latitude.toFixed(6)}, ${gps.longitude.toFixed(6)} (précision ±${gps.accuracy} m)`)
    const saved = await onSaveInspection(target.pmeId, {
      appointmentId: target.appointment?.id || target.appointmentId || null,
      result,
      observations: details.join('\n\n'),
      nonConformities,
      recommendations,
      followUp,
      visitedAt: visitedAt ? new Date(visitedAt).toISOString() : null,
      visitLatitude: gps && includeGps ? gps.latitude : null,
      visitLongitude: gps && includeGps ? gps.longitude : null,
      visitLocationStatus: gps && includeGps ? 'captured' : gpsStatus,
      date: visitedAt ? visitedAt.slice(0, 10) : undefined,
      inspectorName,
    })
    if (!saved) {
      setFormError('Le serveur a refusé le compte rendu. Vérifiez vos permissions et le statut d’inspection de la PME.')
      setBusy(false)
      return
    }
    setReportRecorded(true)
    if (files.length && canManageAttachments) {
      const uploaded = await onUploadAttachments({ pmeId: target.pmeId, reportId: saved.id, files })
      if (!uploaded) {
        setFormError('Le compte rendu est enregistré, mais certaines pièces n’ont pas été téléversées. Fermez le formulaire; ne soumettez pas un second compte rendu.')
        setBusy(false)
        return
      }
    }
    onClose()
    setBusy(false)
  }

  return <div className="terrain-dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section className="terrain-dialog terrain-report-dialog" role="dialog" aria-modal="true" aria-labelledby="terrain-report-title">
      <div className="terrain-dialog-header"><button type="button" className="terrain-icon-button" aria-label="Fermer le formulaire" disabled={busy} onClick={onClose}><X size={21} /></button><span>VISITE TERRAIN</span></div>
      <div className="terrain-report-intro"><p className="terrain-eyebrow">{draftOperation ? 'BROUILLON LOCAL' : 'VISITE TERRAIN'}</p><h2 id="terrain-report-title">{target.name}</h2><p>Un brouillon reste local et ne modifie aucun statut administratif. La validation officielle nécessite une connexion et les permissions serveur.</p></div>
      <form className="terrain-report-form" onSubmit={submit}>
        {canDraftReport && !draftOperation && <label><span>Résultat de la visite</span><select value={result} onChange={event => setResult(event.target.value)}>
          {Object.entries(VISIT_RESULTS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select></label>}
        <label><span>Date et heure de la visite</span><input type="datetime-local" value={visitedAt} onChange={event => setVisitedAt(event.target.value)} required /><small>{officialAllowed && online && !draftOperation ? 'L’heure est ajoutée aux observations; le serveur conserve son horodatage d’enregistrement.' : 'Cette date reste dans le brouillon local et ne modifie aucun statut officiel.'}</small></label>
        <label><span>Observations <b aria-hidden="true">*</b></span><textarea rows="5" value={observations} onChange={event => setObservations(event.target.value)} placeholder="Décrivez les constats et les échanges…" required /></label>
        <label><span>Non-conformités constatées</span><textarea rows="3" value={nonConformities} onChange={event => setNonConformities(event.target.value)} /></label>
        <label><span>Recommandations</span><textarea rows="3" value={recommendations} onChange={event => setRecommendations(event.target.value)} /></label>
        <label><span>Suites à donner</span><textarea rows="3" value={followUp} onChange={event => setFollowUp(event.target.value)} /></label>
        <div className="terrain-gps-box">
          <div><MapPin size={18} /><span><strong>Localisation GPS</strong><small>{gps ? `${gps.latitude.toFixed(5)}, ${gps.longitude.toFixed(5)} · ±${gps.accuracy} m` : 'Aucune position collectée'}</small></span></div>
          <button type="button" className="terrain-button terrain-button-outline" disabled={gpsBusy} onClick={captureGps}>{gpsBusy ? 'Localisation…' : <><LocateFixed size={17} />Utiliser ma position</>}</button>
          {gps && <label className="terrain-check-label"><input type="checkbox" checked={includeGps} onChange={event => setIncludeGps(event.target.checked)} />Inclure les coordonnées dans le compte rendu</label>}
        </div>
        {canDraftAttachments ? <div className="terrain-photo-box">
          <strong>Photographies et pièces justificatives</strong><p>{online && officialAllowed && !draftOperation ? 'JPEG, PNG ou PDF, 10 Mo maximum chacun.' : 'Les fichiers sont conservés dans le stockage IndexedDB de ce navigateur, 10 Mo maximum chacun.'}</p>
          <div className="terrain-file-actions"><label className="terrain-button terrain-button-outline"><Camera size={17} />Ouvrir l'appareil photo<input type="file" accept="image/*" capture="environment" onChange={event => void appendFiles(event, 'camera')} /></label><label className="terrain-button terrain-button-outline"><FileText size={17} />Importer depuis la galerie<input type="file" accept="image/jpeg,image/png" multiple onChange={event => void appendFiles(event, 'gallery')} /></label></div>
          {files.length > 0 && <ul className="terrain-selected-files">{files.map((file, index) => <li key={`${file.name}-${index}`}>{file.name} - {file.captureSource === 'camera' ? `photo prise en direct · capture ${file.capturedAt ? new Date(file.capturedAt).toLocaleString('fr-FR') : 'heure non renseignée'} · GPS ${file.latitude != null && file.longitude != null ? `${file.latitude.toFixed(6)}, ${file.longitude.toFixed(6)}` : file.locationStatus === 'denied' ? 'refusé' : 'indisponible'}` : 'photo importée depuis la galerie'}<button type="button" aria-label={`Retirer ${file.name}`} onClick={() => setFiles(current => current.filter((_, fileIndex) => fileIndex !== index))}><X size={16} /></button></li>)}</ul>}
        </div> : <p className="terrain-muted-copy">La gestion des pièces jointes d’inspection n’est pas accordée à ce compte.</p>}
        {formError && <p className="terrain-error" role="alert">{formError}</p>}
        <div className="terrain-report-footer">
          <button type="button" className="terrain-button terrain-button-outline" disabled={busy} onClick={onClose}>{reportRecorded ? 'Fermer' : 'Annuler'}</button>
          <button type="button" className="terrain-button terrain-button-outline" disabled={busy} onClick={saveDraft}>{busy ? 'Enregistrement…' : draftOperation ? 'Mettre à jour le brouillon' : 'Enregistrer un brouillon'}</button>
          {officialAllowed && !draftOperation && <button type="submit" className="terrain-button" disabled={busy || !online || reportRecorded}>{busy ? 'Enregistrement…' : !online ? 'Validation officielle indisponible hors connexion' : reportRecorded ? 'Compte rendu enregistré' : 'Valider le compte rendu'}</button>}
        </div>
      </form>
    </section>
  </div>
}

function ActivityList({ rows, error }) {
  if (error) return <p className="terrain-error" role="alert">Journal indisponible : {error}</p>
  if (!rows.length) return <div className="terrain-empty terrain-empty-compact"><Activity size={20} /><span>Aucune activité récente disponible.</span></div>
  return <div className="terrain-activity-list">{rows.map(row => <article className="terrain-activity-row" key={row.id}>
    <span className="terrain-activity-icon"><Activity size={17} /></span><div><strong>{row.operation.replaceAll('.', ' · ').replaceAll('_', ' ')}</strong><span>{row.actor_name || 'Personnel REGEDEK'}{row.entity_type ? ` · ${row.entity_type}` : ''}</span></div><time dateTime={row.created_at}>{formatDateTime(row.created_at)}</time>
  </article>)}</div>
}

function PermissionNotice({ inspection = false }) {
  return <div className="terrain-permission-notice"><ShieldCheck size={22} /><div><strong>Accès non disponible</strong><p>{inspection ? 'Le module d’inspection est réservé aux comptes actuellement autorisés par REGEDEK.' : 'La consultation du registre PME n’est pas incluse dans les permissions de ce compte.'}</p></div></div>
}

function LoadingLine({ label }) {
  return <div className="terrain-loading" role="status"><span className="terrain-spinner" />{label}</div>
}
