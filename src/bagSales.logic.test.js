import { describe, expect, it } from 'vitest'
import { canRecordBagPayment, canRecordBagPickup, getBagOrderBalances } from './bagSales.logic.js'

describe('suivi des achats et récupérations de sacs', () => {
  it('distingue paiement intégral et quantité récupérée', () => {
    expect(getBagOrderBalances({ quantity: 100, unitPrice: 700, totalAmount: 70000, paidAmount: 70000, pickedQuantity: 0 })).toMatchObject({
      paidQuantity: 100, remainingAmount: 0, remainingQuantity: 100, paymentStatus: 'Payé', pickupStatus: 'À récupérer',
    })
  })

  it('calcule le solde du paiement partiel sans prétendre à des sacs entièrement payés', () => {
    expect(getBagOrderBalances({ quantity: 100, unitPrice: 700, totalAmount: 70000, paidAmount: 21000, pickedQuantity: 40 })).toMatchObject({
      paidQuantity: 30, remainingAmount: 49000, remainingQuantity: 60, paymentStatus: 'Partiellement payé', pickupStatus: 'Partiellement récupéré',
    })
  })

  it('autorise les récupérations fractionnées et bloque tout dépassement', () => {
    expect(canRecordBagPickup(100, 0, 40)).toBe(true)
    expect(canRecordBagPickup(100, 40, 30)).toBe(true)
    expect(canRecordBagPickup(100, 70, 30)).toBe(true)
    expect(canRecordBagPickup(100, 70, 31)).toBe(false)
    expect(getBagOrderBalances({ quantity: 100, unitPrice: 700, totalAmount: 70000, paidAmount: 0, pickedQuantity: 100 }).pickupStatus).toBe('Entièrement récupéré')
  })

  it('bloque les paiements supérieurs au solde et masque l’équivalent sans prix', () => {
    expect(canRecordBagPayment(70000, 21000, 49000)).toBe(true)
    expect(canRecordBagPayment(70000, 21000, 49001)).toBe(false)
    expect(getBagOrderBalances({ quantity: 10, totalAmount: 0, unitPrice: null, paidAmount: 0, pickedQuantity: 0 }).paidQuantity).toBeNull()
  })
})
