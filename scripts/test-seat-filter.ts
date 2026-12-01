// Tes ekivalensi src/lib/seat-filter.ts vs semantik lama
import {
  filterSeatsForShowDay,
  getApplicablePriceCategories,
  parseApplicableDayIds,
} from '../src/lib/seat-filter'

let pass = 0, fail = 0
function eq(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { pass++; console.log(`✓ ${name}`) }
  else { fail++; console.log(`✗ ${name}\n   got:  ${g}\n   want: ${w}`) }
}

// ── parseApplicableDayIds ──
eq('parse string JSON', parseApplicableDayIds('["a","b"]'), ['a', 'b'])
eq('parse null → null', parseApplicableDayIds(null), null)
eq('parse string kosong → null', parseApplicableDayIds(''), null)
eq('parse [] tetap [] (bukan FULL)', parseApplicableDayIds('[]'), [])
eq('parse array langsung', parseApplicableDayIds(['x']), ['x'])
eq('parse JSON rusak → null', parseApplicableDayIds('{oops'), null)

// ── getApplicablePriceCategories (festival) ──
const pcs = [
  { id: 'full', name: 'FULL Pass', applicableDayIds: null },          // FULL pass
  { id: 'd1', name: 'Day 1', applicableDayIds: '["day1"]' },
  { id: 'd2', name: 'Day 2', applicableDayIds: ['day2'] },            // bentuk array
  { id: 'empty', name: 'Anomali', applicableDayIds: '[]' },           // [] → exclude
]
eq('FULL + day1 masuk day1', getApplicablePriceCategories(pcs, 'day1').map(p => p.id), ['full', 'd1'])
eq('FULL + day2 masuk day2', getApplicablePriceCategories(pcs, 'day2').map(p => p.id), ['full', 'd2'])
eq('[] tidak pernah masuk', getApplicablePriceCategories(pcs, 'day1').map(p => p.id).includes('empty'), false)
eq('tanpa day → semua kategori', getApplicablePriceCategories(pcs, null).length, 4)

// ── filterSeatsForShowDay ──
const seats = [
  { seatCode: 'A-1', eventShowDateId: 'sd1', priceCategoryId: 'd1' },
  { seatCode: 'A-2', eventShowDateId: 'sd1', priceCategoryId: 'full' },
  { seatCode: 'B-1', eventShowDateId: 'sd2', priceCategoryId: 'd2' },
  { seatCode: 'F-1', eventShowDateId: null, priceCategoryId: 'd1' },   // festival seat
  { seatCode: 'F-2', eventShowDateId: null, priceCategoryId: 'full' }, // festival FULL pass
  { seatCode: 'F-3', eventShowDateId: null, priceCategoryId: null, priceCategory: { id: 'd2' } }, // via nested
  { seatCode: 'X-9', eventShowDateId: null, priceCategoryId: null },   // tanpa kategori
]

// REGULAR: cocokkan eventShowDateId
const regular = filterSeatsForShowDay(seats, pcs, 'sd1', 'REGULAR')
eq('REGULAR day sd1', regular.map(s => s.seatCode), ['A-1', 'A-2'])
eq('REGULAR tanpa day → semua', filterSeatsForShowDay(seats, pcs, null, 'REGULAR').length, 7)

// FESTIVAL: via kategori SAJA (semantik lama — eventShowDateId diabaikan;
// kursi legacy dengan eventShowDateId tetap lolos kalau kategorinya berlaku)
const fest1 = filterSeatsForShowDay(seats, pcs, 'day1', 'FESTIVAL')
eq('FESTIVAL day1 (pc-based, termasuk legacy)', fest1.map(s => s.seatCode), ['A-1', 'A-2', 'F-1', 'F-2'])
const fest2 = filterSeatsForShowDay(seats, pcs, 'day2', 'FESTIVAL')
eq('FESTIVAL day2 (nested pc id)', fest2.map(s => s.seatCode), ['A-2', 'B-1', 'F-2', 'F-3'])
eq('FESTIVAL tanpa day → semua', filterSeatsForShowDay(seats, pcs, null, 'FESTIVAL').length, 7)

// festival dengan kategori anomali [] saja → kosong untuk hari apa pun
const anomaliPcs = [{ id: 'empty', applicableDayIds: '[]' }]
const anomaliSeats = [{ seatCode: 'Z-1', priceCategoryId: 'empty' }]
eq('[] semantik lama: exclude → kosong', filterSeatsForShowDay(anomaliSeats, anomaliPcs, 'day1', 'FESTIVAL'), [])

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
