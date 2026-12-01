/**
 * Seat filter — SATU sumber logika filter kursi per hari tayang.
 *
 * WHY: logika ini pernah diduplikasi di 3 tempat (API seats, halaman admin
 * seats, halaman usher) dengan sedikit perbedaan — dan beda kecil itu
 * menyebabkan rangkaian regresi "kursi hilang" (3114275 → b10f459 → 4223486).
 * Semua keputusan filter kini lewat helper ini saja.
 *
 * Aturan bisnis:
 *  - REGULAR: kursi punya eventShowDateId eksplisit → cocokkan dengan hari
 *    tayang terpilih. Tanpa hari terpilih → tampilkan semua.
 *  - FESTIVAL: kursi TANPA eventShowDateId (pass dipakai lintas hari);
 *    hari yang berlaku tinggal di PriceCategory.applicableDayIds.
 *    applicableDayIds null = FULL pass = berlaku semua hari.
 */

// applicableDayIds tersimpan sebagai JSON string di DB (Prisma String), tapi
// response API ke frontend sudah berupa array. Terima keduanya.
export function parseApplicableDayIds(v: unknown): string[] | null {
  if (!v) return null
  if (Array.isArray(v)) return v as string[]
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v)
      // array kosong [] = bukan FULL pass (exclude dari semua hari) —
      // semantics lama dipertahankan supaya filter nggak berubah diam-diam
      return Array.isArray(parsed) ? (parsed as string[]) : null
    } catch {
      return null
    }
  }
  return null
}

// Shape minimum yang dipakai helper — Prisma rows & client state sama-sama cocok
export interface MinimalPriceCategory {
  id: string
  name?: string
  applicableDayIds?: unknown // string JSON | string[] | null
}

/**
 * Kategori harga yang berlaku untuk hari tayang tertentu (mode FESTIVAL).
 * `null` applicableDayIds = FULL pass → selalu masuk.
 * `dayId` kosong → null (artinya tanpa filter hari, semua kategori berlaku).
 */
export function getApplicablePriceCategories<T extends MinimalPriceCategory>(
  priceCategories: T[],
  dayId: string | null | undefined
): T[] {
  if (!dayId) return priceCategories
  return priceCategories.filter((pc) => {
    const days = parseApplicableDayIds(pc.applicableDayIds)
    return !days || days.includes(dayId) // null = FULL pass
  })
}

/**
 * Filter kursi untuk satu hari tayang (dipakai di client, kursi sudah di-load).
 * REGULAR: cocokkan eventShowDateId. FESTIVAL: cocokkan via kategori kursi.
 * Tanpa hari terpilih → semua kursi.
 */
export function filterSeatsForShowDay<
  TSeat extends {
    eventShowDateId?: string | null
    priceCategoryId?: string | null
    priceCategory?: { id?: string | null } | null
  }
>(
  seats: TSeat[],
  priceCategories: MinimalPriceCategory[],
  showDateId: string | null | undefined,
  eventMode: string | null | undefined
): TSeat[] {
  if (!showDateId) return seats
  if (eventMode !== 'FESTIVAL') {
    return seats.filter((s) => s.eventShowDateId === showDateId)
  }
  const allowed = new Set(getApplicablePriceCategories(priceCategories, showDateId).map((pc) => pc.id))
  if (allowed.size === 0) return []
  return seats.filter((s) => {
    const pcId = s.priceCategoryId || s.priceCategory?.id || null
    return pcId ? allowed.has(pcId) : false
  })
}
