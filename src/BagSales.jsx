import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase.js'
import { canRecordBagPayment, canRecordBagPickup, getBagOrderBalances } from './bagSales.logic.js'
import './bagSales.css'

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Kinshasa' })
const money = value => `${Number(value || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} CDF`
const dateLabel = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('fr-FR') : '—'

export default function BagSales({ session, canRead, canCreate, canUpdate }) {
  const [people, setPeople] = useState([])
  const [orders, setOrders] = useState([])
  const [payments, setPayments] = useState([])
  const [pickups, setPickups] = useState([])
  const [audit, setAudit] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const submitLock = useRef(false)
  const [query, setQuery] = useState('')
  const [personFilter, setPersonFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [orderForm, setOrderForm] = useState(null)
  const [paymentForm, setPaymentForm] = useState(null)
  const [pickupForm, setPickupForm] = useState(null)
  const [selectedOrderId, setSelectedOrderId] = useState('')

  const refresh = useCallback(async () => {
    if (!canRead || !supabase) return
    setLoading(true); setError('')
    try {
      const [peopleResult, ordersResult, paymentsResult, pickupsResult, auditResult] = await Promise.all([
        supabase.from('bag_people').select('*').order('full_name'),
        supabase.from('bag_orders').select('*').order('purchased_on', { ascending: false }),
        supabase.from('bag_payments').select('*').order('paid_on', { ascending: false }),
        supabase.from('bag_pickups').select('*').order('picked_up_on', { ascending: false }),
        supabase.from('bag_operation_audit').select('*').order('changed_at', { ascending: false }).limit(500),
      ])
      const failed = [peopleResult, ordersResult, paymentsResult, pickupsResult, auditResult].find(result => result.error)
      if (failed) throw failed.error
      setPeople(peopleResult.data || []); setOrders(ordersResult.data || [])
      setPayments(paymentsResult.data || []); setPickups(pickupsResult.data || []); setAudit(auditResult.data || [])
      return true
    } catch (loadError) { setError(`Chargement impossible : ${loadError.message}`); return false }
    finally { setLoading(false) }
  }, [canRead])

  useEffect(() => { void refresh() }, [refresh])

  const peopleById = useMemo(() => new Map(people.map(person => [person.id, person])), [people])
  const paymentTotals = useMemo(() => payments.reduce((map, payment) => map.set(payment.order_id, (map.get(payment.order_id) || 0) + Number(payment.amount)), new Map()), [payments])
  const pickupTotals = useMemo(() => pickups.reduce((map, pickup) => map.set(pickup.order_id, (map.get(pickup.order_id) || 0) + Number(pickup.quantity)), new Map()), [pickups])
  const rows = useMemo(() => orders.map(order => {
    const paid = paymentTotals.get(order.id) || 0
    const collected = pickupTotals.get(order.id) || 0
    const balances = getBagOrderBalances({ quantity: order.quantity, totalAmount: order.total_amount, unitPrice: order.unit_price, paidAmount: paid, pickedQuantity: collected })
    return { ...order, person: peopleById.get(order.person_id), paid, collected, ...balances }
  }), [orders, paymentTotals, pickupTotals, peopleById])
  const visibleRows = rows.filter(order => {
    const matchesPerson = !personFilter || order.person_id === personFilter
    const text = `${order.reference} ${order.person?.full_name || ''} ${order.person?.identity_reference || ''} ${order.person?.phone || ''}`.toLocaleLowerCase('fr')
    const matchesQuery = !query || text.includes(query.trim().toLocaleLowerCase('fr'))
    const matchesDates = (!fromDate || order.purchased_on >= fromDate) && (!toDate || order.purchased_on <= toDate)
    return matchesPerson && matchesQuery && matchesDates
  })
  const personRows = personFilter ? rows.filter(order => order.person_id === personFilter) : []
  const summary = useMemo(() => {
    const scoped = visibleRows
    const orderIds = new Set(scoped.map(order => order.id))
    const personIds = new Set(scoped.map(order => order.person_id))
    return {
      people: personIds.size,
      quantity: scoped.reduce((sum, order) => sum + Number(order.quantity), 0),
      paidQuantity: scoped.reduce((sum, order) => sum + (order.paidQuantity || 0), 0),
      amountPaid: scoped.reduce((sum, order) => sum + order.paid, 0),
      amountDue: scoped.reduce((sum, order) => sum + order.remainingAmount, 0),
      quantityPicked: scoped.reduce((sum, order) => sum + order.collected, 0),
      quantityDue: scoped.reduce((sum, order) => sum + order.remainingQuantity, 0),
      waiting: scoped.filter(order => order.remainingQuantity > 0).length,
      orderIds,
    }
  }, [visibleRows])
  const selectedOrder = rows.find(order => order.id === selectedOrderId)
  const history = audit.filter(entry => entry.record_id === selectedOrderId || entry.table_name === 'bag_people' && selectedOrder?.person_id === entry.record_id)

  const runSave = async action => {
    if (submitLock.current) return false
    submitLock.current = true; setSaving(true); setError(''); setNotice('')
    try {
      await action()
      const refreshed = await refresh()
      setNotice(refreshed ? 'Enregistrement confirmé par Supabase.' : 'Enregistrement confirmé par Supabase, mais le rechargement des données a échoué. Réessayez d’actualiser.')
      return true
    } catch (saveError) { setError(`Enregistrement échoué : ${saveError.message}`); return false }
    finally { submitLock.current = false; setSaving(false) }
  }

  const saveOrder = async event => {
    event.preventDefault()
    const form = orderForm
    if (!form) return
    const quantity = Number(form.quantity)
    const unitPrice = form.unit_price === '' ? null : Number(form.unit_price)
    const total = Number(form.total_amount || (unitPrice == null ? 0 : quantity * unitPrice))
    const paid = Number(form.paid_amount || 0)
    if (!form.full_name.trim() || !form.reference.trim() || !Number.isInteger(quantity) || quantity < 1 || total < 0 || paid < 0 || paid > total || !form.purchased_on || paid > 0 && !form.paid_on) {
      setError('Vérifiez le nom, la référence, la quantité, les montants et les dates.'); return
    }
    const saved = await runSave(async () => {
      if (form.id) {
        const { error: updateError } = await supabase.rpc('update_bag_order', {
          p_order_id: form.id, p_person_id: form.person_id, p_reference: form.reference.trim(),
          p_person_name: form.full_name.trim(), p_identity_reference: form.identity_reference || '', p_phone: form.phone || '',
          p_quantity: quantity, p_unit_price: unitPrice, p_total_amount: total,
          p_purchased_on: form.purchased_on, p_expected_pickup_on: form.expected_pickup_on || null,
          p_observations: form.observations || '',
        })
        if (updateError) throw updateError
      } else {
        const { error: createError } = await supabase.rpc('create_bag_order', {
          p_reference: form.reference.trim(), p_person_name: form.full_name.trim(), p_identity_reference: form.identity_reference || '',
          p_phone: form.phone || '', p_quantity: quantity, p_unit_price: unitPrice, p_total_amount: total,
          p_paid_amount: paid, p_purchased_on: form.purchased_on, p_paid_on: form.paid_on || null,
          p_expected_pickup_on: form.expected_pickup_on || null, p_observations: form.observations || '',
        })
        if (createError) throw createError
      }
    })
    if (saved) setOrderForm(null)
  }

  const savePayment = async event => {
    event.preventDefault()
    const amount = Number(paymentForm?.amount)
    const order = rows.find(row => row.id === paymentForm?.order_id)
    if (!paymentForm?.paid_on || !order || !canRecordBagPayment(order.total_amount, order.paid - Number(paymentForm.old_amount || 0), amount)) {
      setError('Montant ou date de paiement invalide; le paiement ne peut dépasser le reste à payer.'); return
    }
    const saved = await runSave(async () => {
      const payload = { amount, paid_on: paymentForm.paid_on, reference: paymentForm.reference || '', observations: paymentForm.observations || '' }
      const result = paymentForm.id
        ? await supabase.from('bag_payments').update(payload).eq('id', paymentForm.id)
        : await supabase.from('bag_payments').insert({ ...payload, order_id: paymentForm.order_id, created_by: session.user.id })
      if (result.error) throw result.error
    })
    if (saved) setPaymentForm(null)
  }

  const savePickup = async event => {
    event.preventDefault()
    const quantity = Number(pickupForm?.quantity)
    const order = rows.find(row => row.id === pickupForm?.order_id)
    if (!pickupForm?.picked_up_on || !order || !canRecordBagPickup(order.quantity, order.collected - Number(pickupForm.old_quantity || 0), quantity)) {
      setError('La quantité ou la date est invalide ou dépasse le solde disponible.'); return
    }
    const saved = await runSave(async () => {
      const payload = { quantity, picked_up_on: pickupForm.picked_up_on, observations: pickupForm.observations || '' }
      const result = pickupForm.id
        ? await supabase.from('bag_pickups').update(payload).eq('id', pickupForm.id)
        : await supabase.rpc('record_bag_pickup', { p_order_id: pickupForm.order_id, p_quantity: quantity, p_picked_up_on: pickupForm.picked_up_on, p_observations: pickupForm.observations || '' })
      if (result.error) throw result.error
    })
    if (saved) setPickupForm(null)
  }

  if (!canRead) return <section className="bag-sales"><h1>Achats et récupération des sacs</h1><p role="alert">Votre compte n’a pas la permission de consulter ce module.</p></section>

  return <section className="bag-sales">
    <header className="bag-heading"><div><p className="eyebrow">SUIVI DES OPÉRATIONS</p><h1>Achats et récupération des sacs</h1><p>Les paiements et les retraits sont enregistrés séparément. Les historiques ne sont jamais écrasés.</p></div>
      {canCreate && <button className="btn" onClick={() => { setError(''); setNotice(''); setOrderForm({ reference: `SAC-${Date.now().toString().slice(-8)}`, full_name: '', identity_reference: '', phone: '', quantity: '', unit_price: '', total_amount: '', paid_amount: '0', purchased_on: today(), paid_on: '', expected_pickup_on: '', observations: '' }) }}>+ Enregistrer un achat</button>}
    </header>
    {error && <p className="notice" role="alert">{error}</p>}{notice && <p className="bag-success" role="status">{notice}</p>}
    {loading && <p role="status">Actualisation des achats et historiques…</p>}
    <div className="bag-metrics">{[
      ['Personnes', summary.people], ['Sacs achetés', summary.quantity], ['Sacs payés (équiv.)', summary.paidQuantity],
      ['Montant encaissé', money(summary.amountPaid)], ['Reste à payer', money(summary.amountDue)],
      ['Sacs récupérés', summary.quantityPicked], ['Sacs à récupérer', summary.quantityDue], ['Achats en attente', summary.waiting],
    ].map(([label, value]) => <article key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
    <div className="bag-filters"><input aria-label="Rechercher un achat ou une personne" placeholder="Référence, nom, identité ou téléphone" value={query} onChange={event => setQuery(event.target.value)} />
      <select aria-label="Filtrer par personne" value={personFilter} onChange={event => setPersonFilter(event.target.value)}><option value="">Toutes les personnes</option>{people.map(person => <option key={person.id} value={person.id}>{person.full_name}</option>)}</select>
      <label>Du <input type="date" value={fromDate} onChange={event => setFromDate(event.target.value)} /></label><label>Au <input type="date" value={toDate} onChange={event => setToDate(event.target.value)} /></label>
    </div>
    {personFilter && <section className="bag-profile"><h2>Fiche personne — {peopleById.get(personFilter)?.full_name}</h2><p>{personRows.length} achat(s) · {personRows.reduce((sum, order) => sum + order.quantity, 0)} sacs achetés · {personRows.reduce((sum, order) => sum + order.paid, 0).toLocaleString('fr-FR')} CDF payés · {personRows.reduce((sum, order) => sum + order.remainingAmount, 0).toLocaleString('fr-FR')} CDF à payer · {personRows.reduce((sum, order) => sum + order.collected, 0)} récupérés · {personRows.reduce((sum, order) => sum + order.remainingQuantity, 0)} à récupérer.</p>
      <h3>Historique des paiements</h3><ul>{payments.filter(payment => personRows.some(order => order.id === payment.order_id)).map(payment => <li key={payment.id}>{dateLabel(payment.paid_on)} · {money(payment.amount)} · {payment.reference || 'Sans référence'} {canUpdate && <button className="btn sec" onClick={() => { setPaymentForm({ ...payment, old_amount: payment.amount }); setError('') }}>Corriger</button>}</li>)}</ul>
      <h3>Historique des récupérations</h3><ul>{pickups.filter(pickup => personRows.some(order => order.id === pickup.order_id)).map(pickup => <li key={pickup.id}>{dateLabel(pickup.picked_up_on)} · {pickup.quantity} sac(s) {pickup.observations} {canUpdate && <button className="btn sec" onClick={() => { setPickupForm({ ...pickup, old_quantity: pickup.quantity }); setError('') }}>Corriger</button>}</li>)}</ul>
    </section>}
    <div className="bag-table-wrap"><table className="bag-table"><thead><tr><th>Référence</th><th>Personne</th><th>Date d’achat</th><th>Achetés</th><th>Équiv. payés</th><th>Montant payé</th><th>Date de paiement</th><th>Reste dû</th><th>Récupérés</th><th>Restants</th><th>Date prévue</th><th>Paiement</th><th>Récupération</th><th>Opérations</th></tr></thead><tbody>
      {visibleRows.map(order => <tr key={order.id}><td>{order.reference}</td><td><button className="bag-person-link" onClick={() => setPersonFilter(order.person_id)}>{order.person?.full_name || 'Personne'}</button><small>{order.person?.identity_reference || order.person?.phone}</small></td>
        <td>{dateLabel(order.purchased_on)}</td><td>{order.quantity}</td><td>{order.paidQuantity ?? '—'}</td><td>{money(order.paid)}</td><td>{dateLabel(payments.find(payment => payment.order_id === order.id)?.paid_on)}</td><td>{money(order.remainingAmount)}</td><td>{order.collected}</td><td>{order.remainingQuantity}</td><td>{dateLabel(order.expected_pickup_on)}</td><td><span className="bag-status">{order.paymentStatus}</span></td><td><span className="bag-status">{order.pickupStatus}</span></td><td><div className="bag-actions">
          {canCreate && order.remainingAmount > 0 && <button className="btn sec" onClick={() => { setPaymentForm({ order_id: order.id, amount: '', paid_on: today(), reference: '', observations: '' }); setError('') }}>Paiement</button>}
          {canCreate && order.remainingQuantity > 0 && <button className="btn sec" onClick={() => { setPickupForm({ order_id: order.id, quantity: '', picked_up_on: today(), observations: '' }); setError('') }}>Récupération</button>}
          {canUpdate && <button className="btn sec" onClick={() => { const person = order.person || {}; setOrderForm({ ...order, full_name: person.full_name || '', identity_reference: person.identity_reference || '', phone: person.phone || '' }); setError('') }}>Modifier</button>}
          <button className="btn sec" onClick={() => setSelectedOrderId(selectedOrderId === order.id ? '' : order.id)}>Historique</button>
        </div></td></tr>)}
      {!visibleRows.length && <tr><td colSpan="14">{loading ? 'Chargement…' : 'Aucun achat ne correspond aux filtres.'}</td></tr>}
    </tbody></table></div>
    {selectedOrder && <section className="bag-profile"><div className="bag-heading"><h2>Historique — {selectedOrder.reference}</h2><button className="btn sec" onClick={() => setSelectedOrderId('')}>Fermer</button></div>
      <h3>Paiements</h3><ul>{payments.filter(payment => payment.order_id === selectedOrder.id).map(payment => <li key={payment.id}>{dateLabel(payment.paid_on)} · {money(payment.amount)} · {payment.reference || '—'} · {payment.observations || '—'} {canUpdate && <button className="btn sec" onClick={() => setPaymentForm({ ...payment, old_amount: payment.amount })}>Corriger</button>}</li>)}</ul>
      <h3>Récupérations</h3><ul>{pickups.filter(pickup => pickup.order_id === selectedOrder.id).map(pickup => <li key={pickup.id}>{dateLabel(pickup.picked_up_on)} · {pickup.quantity} sac(s) · {pickup.observations || '—'} {canUpdate && <button className="btn sec" onClick={() => setPickupForm({ ...pickup, old_quantity: pickup.quantity })}>Corriger</button>}</li>)}</ul>
      <h3>Corrections consignées</h3><ul>{history.map(entry => <li key={entry.id}>{new Date(entry.changed_at).toLocaleString('fr-FR')} · {entry.table_name} · {entry.actor_id} <details><summary>Voir avant / après</summary><pre>{JSON.stringify({ avant: entry.old_values, après: entry.new_values }, null, 2)}</pre></details></li>)}</ul>
    </section>}
    {orderForm && <div className="modal"><form className="box bag-dialog" onSubmit={saveOrder}><h2>{orderForm.id ? 'Corriger un achat' : 'Enregistrer un achat de sacs'}</h2><div className="bag-form-grid">
      <label>Nom et identité<input required value={orderForm.full_name} onChange={event => setOrderForm({ ...orderForm, full_name: event.target.value })} /></label><label>Référence<input required value={orderForm.reference} onChange={event => setOrderForm({ ...orderForm, reference: event.target.value })} /></label>
      <label>Identifiant de la personne<input value={orderForm.identity_reference || ''} onChange={event => setOrderForm({ ...orderForm, identity_reference: event.target.value })} /></label><label>Téléphone<input value={orderForm.phone || ''} onChange={event => setOrderForm({ ...orderForm, phone: event.target.value })} /></label>
      <label>Sacs achetés<input required min="1" step="1" type="number" value={orderForm.quantity} onChange={event => { const quantity = event.target.value; setOrderForm({ ...orderForm, quantity, total_amount: orderForm.unit_price ? String(Number(quantity) * Number(orderForm.unit_price)) : orderForm.total_amount }) }} /></label>
      <label>Prix unitaire (CDF)<input min="0" step="0.01" type="number" value={orderForm.unit_price ?? ''} onChange={event => { const unit_price = event.target.value; setOrderForm({ ...orderForm, unit_price, total_amount: unit_price ? String(Number(orderForm.quantity) * Number(unit_price)) : orderForm.total_amount }) }} /></label>
      <label>Montant total (CDF)<input required min="0" step="0.01" type="number" value={orderForm.total_amount} onChange={event => setOrderForm({ ...orderForm, total_amount: event.target.value })} /></label>
      {!orderForm.id && <label>Montant payé maintenant<input min="0" step="0.01" type="number" value={orderForm.paid_amount} onChange={event => setOrderForm({ ...orderForm, paid_amount: event.target.value })} /></label>}
      <label>Date d’achat<input required type="date" value={orderForm.purchased_on} onChange={event => setOrderForm({ ...orderForm, purchased_on: event.target.value })} /></label>
      {!orderForm.id && Number(orderForm.paid_amount) > 0 && <label>Date de paiement<input required type="date" value={orderForm.paid_on} onChange={event => setOrderForm({ ...orderForm, paid_on: event.target.value })} /></label>}
      <label>Date prévue de récupération<input type="date" value={orderForm.expected_pickup_on || ''} onChange={event => setOrderForm({ ...orderForm, expected_pickup_on: event.target.value })} /></label>
      <label className="bag-wide">Observation<textarea rows="4" value={orderForm.observations || ''} onChange={event => setOrderForm({ ...orderForm, observations: event.target.value })} /></label>
    </div><div className="bag-dialog-actions"><button type="button" className="btn sec" disabled={saving} onClick={() => setOrderForm(null)}>Annuler</button><button className="btn" disabled={saving}>{saving ? 'Enregistrement…' : 'Enregistrer l’achat'}</button></div></form></div>}
    {paymentForm && <div className="modal"><form className="box bag-dialog" onSubmit={savePayment}><h2>{paymentForm.id ? 'Corriger un paiement' : 'Enregistrer un paiement'}</h2><p>Reste à payer : {money(rows.find(order => order.id === paymentForm.order_id)?.remainingAmount)}</p><div className="bag-form-grid"><label>Montant payé (CDF)<input required min="0.01" step="0.01" type="number" value={paymentForm.amount} onChange={event => setPaymentForm({ ...paymentForm, amount: event.target.value })} /></label><label>Date de paiement<input required type="date" value={paymentForm.paid_on} onChange={event => setPaymentForm({ ...paymentForm, paid_on: event.target.value })} /></label><label>Référence<input value={paymentForm.reference || ''} onChange={event => setPaymentForm({ ...paymentForm, reference: event.target.value })} /></label><label className="bag-wide">Observation<textarea rows="3" value={paymentForm.observations || ''} onChange={event => setPaymentForm({ ...paymentForm, observations: event.target.value })} /></label></div><div className="bag-dialog-actions"><button type="button" className="btn sec" disabled={saving} onClick={() => setPaymentForm(null)}>Annuler</button><button className="btn" disabled={saving}>{saving ? 'Enregistrement…' : 'Enregistrer le paiement'}</button></div></form></div>}
    {pickupForm && <div className="modal"><form className="box bag-dialog" onSubmit={savePickup}><h2>{pickupForm.id ? 'Corriger une récupération' : 'Enregistrer une récupération'}</h2><p>Quantité achetée : {rows.find(order => order.id === pickupForm.order_id)?.quantity} · Déjà récupérée : {rows.find(order => order.id === pickupForm.order_id)?.collected} · Solde : {rows.find(order => order.id === pickupForm.order_id)?.remainingQuantity}</p><div className="bag-form-grid"><label>Quantité remise<input required min="1" step="1" type="number" value={pickupForm.quantity} onChange={event => setPickupForm({ ...pickupForm, quantity: event.target.value })} /></label><label>Date réelle de récupération<input required type="date" value={pickupForm.picked_up_on} onChange={event => setPickupForm({ ...pickupForm, picked_up_on: event.target.value })} /></label><label className="bag-wide">Observation<textarea rows="3" value={pickupForm.observations || ''} onChange={event => setPickupForm({ ...pickupForm, observations: event.target.value })} /></label></div><div className="bag-dialog-actions"><button type="button" className="btn sec" disabled={saving} onClick={() => setPickupForm(null)}>Annuler</button><button className="btn" disabled={saving}>{saving ? 'Enregistrement…' : 'Enregistrer la récupération'}</button></div></form></div>}
  </section>
}
