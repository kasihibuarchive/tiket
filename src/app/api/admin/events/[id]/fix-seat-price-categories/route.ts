import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { logActivity } from '@/lib/activity-log'

/**
 * POST /api/admin/events/[id]/fix-seat-price-categories
 *
 * Re-link festival seats to their PriceCategory by matching Seat.zoneName
 * to PriceCategory.name (case-insensitive).
 *
 * Why: after the seat-restore incident, restored seats were created with
 * priceCategoryId = NULL (the zone name did not match the package name at
 * the time of restore). Without a linked category, festival day filters
 * (which rely on PriceCategory.applicableDayIds) can't include them, and
 * buyer lookups can't resolve the package.
 *
 * Body: { dryRun?: boolean }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const body = await request.json().catch(() => ({}))
    const dryRun = body.dryRun === true

    const event = await db.event.findUnique({
      where: { id },
      select: { id: true, title: true },
    })
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    const priceCategories = await db.priceCategory.findMany({
      where: { eventId: id },
      select: { id: true, name: true },
    })
    const pcIdByName = new Map<string, string>()
    for (const pc of priceCategories) pcIdByName.set(pc.name.toLowerCase().trim(), pc.id)

    const seats = await db.seat.findMany({
      where: { eventId: id, priceCategoryId: null },
      select: { id: true, seatCode: true, zoneName: true, status: true },
    })

    const matched: { seatId: string; pcId: string; zoneName: string }[] = []
    const unmatched: { seatCode: string; zoneName: string | null }[] = []

    for (const s of seats) {
      const zoneKey = (s.zoneName || '').toLowerCase().trim()
      const pcId = zoneKey ? pcIdByName.get(zoneKey) : undefined
      if (pcId) {
        matched.push({ seatId: s.id, pcId, zoneName: s.zoneName || '' })
      } else {
        unmatched.push({ seatCode: s.seatCode, zoneName: s.zoneName })
      }
    }

    const summary = {
      seatsWithoutCategory: seats.length,
      willLink: matched.length,
      unmatched: unmatched.length,
    }

    if (dryRun) {
      return NextResponse.json({
        event: { id: event.id, title: event.title },
        dryRun: true,
        summary,
        unmatchedSamples: unmatched.slice(0, 20),
        message: `🔍 Dry run: akan link ${matched.length} kursi ke PriceCategory (dari ${seats.length} kursi tanpa kategori).`,
      })
    }

    let linked = 0
    // Group by pcId to minimize updateMany calls
    const byPc = new Map<string, string[]>()
    for (const m of matched) {
      if (!byPc.has(m.pcId)) byPc.set(m.pcId, [])
      byPc.get(m.pcId)!.push(m.seatId)
    }
    for (const [pcId, seatIds] of byPc) {
      for (let i = 0; i < seatIds.length; i += 500) {
        const batch = seatIds.slice(i, i + 500)
        const r = await db.seat.updateMany({
          where: { id: { in: batch } },
          data: { priceCategoryId: pcId },
        })
        linked += r.count
      }
    }

    // Log activity
    await logActivity(
      request,
      'FIX_SEAT_PRICE_CATEGORIES',
      `Linked kursi ke PriceCategory by zoneName match — Event: ${event.title}`
    )

    return NextResponse.json({
      success: true,
      event: { id: event.id, title: event.title },
      summary: { ...summary, linked },
      unmatchedSamples: unmatched.slice(0, 20),
      message: `✅ ${linked} kursi berhasil di-link ke paket harga. ${unmatched.length} kursi tidak match (zoneName beda dengan nama paket).`,
    })
  } catch (error) {
    console.error('Error fixing seat price categories:', error)
    return NextResponse.json(
      { error: 'Failed to fix seat price categories' },
      { status: 500 }
    )
  }
}
