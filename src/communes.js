export const COMMUNES_KINSHASA = [
  'Bandalungwa',
  'Barumbu',
  'Bumbu',
  'Gombe',
  'Kalamu',
  'Kasa-Vubu',
  'Kimbanseke',
  'Kinshasa',
  'Kintambo',
  'Kisenso',
  'Lemba',
  'Limete',
  'Lingwala',
  'Makala',
  'Maluku',
  'Masina',
  'Matete',
  'Mont-Ngafula',
  'Ndjili',
  'Ngaba',
  'Ngaliema',
  'Ngiri-Ngiri',
  'Nsele',
  'Selembao',
]

const normalizeKey = value => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]/g, '')

const communeNamesByKey = new Map(
  COMMUNES_KINSHASA.map(commune => [normalizeKey(commune), commune]),
)

for (const [commune, aliases] of [
  ['Kisenso', ['Kinsenso']],
  ['Ndjili', ["N'Djili", 'N’Djili', 'N Djili']],
  ['Nsele', ["N'Sele", 'N’Sele', 'N Sele']],
]) {
  for (const alias of aliases) communeNamesByKey.set(normalizeKey(alias), commune)
}

export const normalizeCommune = value => {
  const name = String(value ?? '')
    .trim()
    .replace(/^(?:commune(?:\s+de)?|c)\s*[/.:,-]?\s*/i, '')
  return communeNamesByKey.get(normalizeKey(name)) || name
}

export const parseCommunes = value => String(value ?? '')
  .split(/[;,]/)
  .map(normalizeCommune)
  .filter(Boolean)
