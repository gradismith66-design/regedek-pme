import { describe, expect, it } from 'vitest'
import { createXlsxBlob } from './App.jsx'
import { createAdministrativeReportSheets } from './administrativeReport.js'

const readStoredZipEntries = async blob => {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const view = new DataView(bytes.buffer)
  const decoder = new TextDecoder()
  const entries = new Map()
  let offset = 0
  while (view.getUint32(offset, true) === 0x04034b50) {
    const size = view.getUint32(offset + 18, true)
    const nameLength = view.getUint16(offset + 26, true)
    const extraLength = view.getUint16(offset + 28, true)
    const nameStart = offset + 30
    const contentStart = nameStart + nameLength + extraLength
    const name = decoder.decode(bytes.slice(nameStart, nameStart + nameLength))
    entries.set(name, decoder.decode(bytes.slice(contentStart, contentStart + size)))
    offset = contentStart + size
  }
  return entries
}

describe('administrative Excel workbook', () => {
  it('creates a readable four-sheet XLSX with filters, frozen headers, and colored statuses', async () => {
    const sheets = createAdministrativeReportSheets({
      pmes: [{
        id: 8,
        nom: 'PME test',
        communes: 'Gombe',
        createdAt: '2026-01-15T10:00:00Z',
        dossierStatus: 'DOSSIER_COMPLET',
        authorizationStatus: 'AUTORISE',
        authorizationExpiryDate: '2026-01-01',
        authorizationReference: 'AUT-008',
      }],
      today: '2026-12-03',
      generatedAt: new Date('2026-12-03T10:00:00Z'),
    })
    const entries = await readStoredZipEntries(createXlsxBlob(sheets))
    const workbook = entries.get('xl/workbook.xml')
    const listSheet = entries.get('xl/worksheets/sheet2.xml')
    const styles = entries.get('xl/styles.xml')

    expect(workbook.match(/<sheet /g)).toHaveLength(4)
    expect(workbook).toContain('Tableau de bord')
    expect(workbook).toContain('Liste générale PME')
    expect(listSheet).toContain('autoFilter')
    expect(listSheet).toContain('state="frozen"')
    expect(listSheet).toContain('conditionalFormatting')
    expect(listSheet).toContain('STATUT DE L’AUTORISATION ADMINISTRATIVE')
    expect(listSheet).toContain('Expiré')
    expect(styles).toContain('FFD9D9D9')
    expect(listSheet).not.toMatch(/achat|paiement|montant|solde/i)
  })
})
