import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'

// ─── One-time data fix: unlink regular-event seats from NULL show dates ──
// The festival single-pool generator created seats with eventShowDateId = NULL
// for ALL events. FESTIVAL mode handles NULL via PriceCategory.applicableDayIds,
// but REGULAR mode still filters every read/lock/checkout path by
// eventShowDateId — so those seats are invisible AND unpurchasable
// (broke event "Pelajaran": 142 numbered seats, 0 rendered).
//
// Fix: for every non-FESTIVAL event that has exactly ONE show date, tie all
// NULL-date seats to that date (unambiguous). Multi-show-date regular events
// are reported but left untouched (ambiguous which date owns the seat).
//
// GET  = dry-run report (no changes)
// POST = apply the fix
// DELETE THIS FILE AFTER RUNNING (one-time migration).

async function report() {
  const events = await db.event.findMany({
    select: { id: true, title: true, eventMode: true },
  })

  const results: Record<string, unknown>[] = []

  for (const event of events) {
    const showDates = await db.eventShowDate.findMany({
      where: { eventId: event.id },
      orderBy: { date: 'asc' },
      select: { id: true, date: true },
    })
    const nullSeats = await db.seat.count({
      where: { eventId: event.id, eventShowDateId: null },
    })
    const totalSeats = await db.seat.count({ where: { eventId: event.id } })

    const isFestival = event.eventMode === 'FESTIVAL'
    const singleDate = showDates.length === 1 ? showDates[0] : null
    const action =
      isFestival || !singleDate || nullSeats === 0
        ? 'skip'
        : `tie ${nullSeats} seats to show date ${singleDate.id}`

    results.push({
      eventId: event.id,
      title: event.title,
      eventMode: event.eventMode,
      totalSeats,
      nullDateSeats: nullSeats,
      showDateCount: showDates.length,
      showDateId: singleDate?.id || null,
      action,
    })
  }

  return results
}

export async function GET() {
  try {
    const results = await report()
    const fixable = results.filter((r) => r.action !== 'skip')
    return NextResponse.json({
      dryRun: true,
      fixableCount: fixable.length,
      results,
    })
  } catch (error: any) {
    console.error('backfill-seat-dates GET error:', error)
    return NextResponse.json({ error: error.message || 'Failed' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const results = await report()
    const applied: Record<string, unknown>[] = []

    for (const r of results) {
      if (r.action === 'skip' || !r.showDateId) continue
      const updated = await db.seat.updateMany({
        where: { eventId: r.eventId as string, eventShowDateId: null },
        data: { eventShowDateId: r.showDateId as string },
      })
      applied.push({
        eventId: r.eventId,
        title: r.title,
        seatsUpdated: updated.count,
        tiedToShowDateId: r.showDateId,
      })
    }

    return NextResponse.json({
      success: true,
      eventsFixed: applied.length,
      applied,
    })
  } catch (error: any) {
    console.error('backfill-seat-dates POST error:', error)
    return NextResponse.json({ error: error.message || 'Failed' }, { status: 500 })
  }
}
