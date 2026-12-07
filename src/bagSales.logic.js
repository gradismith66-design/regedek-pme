export const getBagOrderBalances = ({ quantity, totalAmount, unitPrice, paidAmount, pickedQuantity }) => {
  const purchased = Math.max(0, Number(quantity) || 0)
  const total = Math.max(0, Number(totalAmount) || 0)
  const paid = Math.max(0, Number(paidAmount) || 0)
  const picked = Math.max(0, Number(pickedQuantity) || 0)
  const price = Number(unitPrice)
  return {
    purchased,
    paid,
    picked,
    remainingAmount: Math.max(0, total - paid),
    remainingQuantity: Math.max(0, purchased - picked),
    paidQuantity: Number.isFinite(price) && price > 0 ? Math.min(purchased, Math.floor(paid / price)) : null,
    paymentStatus: paid >= total && total > 0 ? 'Payé' : paid > 0 ? 'Partiellement payé' : 'Acheté',
    pickupStatus: picked >= purchased ? 'Entièrement récupéré' : picked > 0 ? 'Partiellement récupéré' : 'À récupérer',
  }
}

export const canRecordBagPickup = (purchasedQuantity, pickedQuantity, requestedQuantity) => {
  const purchased = Number(purchasedQuantity)
  const picked = Number(pickedQuantity)
  const requested = Number(requestedQuantity)
  return Number.isInteger(requested) && requested > 0 && requested <= purchased - picked
}

export const canRecordBagPayment = (totalAmount, paidAmount, requestedAmount) => {
  const total = Number(totalAmount)
  const paid = Number(paidAmount)
  const requested = Number(requestedAmount)
  return Number.isFinite(requested) && requested > 0 && requested <= total - paid
}
