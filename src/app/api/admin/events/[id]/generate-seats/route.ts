import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { logActivity } from '@/lib/activity-log'
import { createSeatBackup } from '@/lib/seat-backup'

// ─── Helper: determine category from sections ─────────────────────────────

function getCategoryForRow(rowIdx: number, sections: any[]): string | null {
  if (!sections || !Array.isArray(sections)) return null
  for (const section of sections) {
    const from = section.fromRow ?? section.from ?? 0
    const to = section.toRow ?? section.to ?? 999
    if (rowIdx >= from && rowIdx <= to) return section.name
  }
  return null
}

// ─── Helper: parse layoutData and generate seat records ────────────────────

function generateSeatsFromLayout(
  layoutData: any,
  eventId: string,
  priceCategoryMap: Record<string, string>
): { seatCode: string; status: string; row: string; col: number; priceCategoryId: string | null; zoneName: string | null }[] {
  const seats: any[] = []

  if (!layoutData) return seats

  const data = typeof layoutData === 'string' ? JSON.parse(layoutData) : layoutData

  if (data.type === 'NUMBERED') {
    // ─── NUMBERED: parse from seat map builder format ───────────────
    const rawSeats = data.seats || []
    const sections = data.sections || []
    const aisleColumns = data.aisleColumns || []

    // Sort seats by row index then col index for proper numbering
    const sorted = [...rawSeats].sort((a: any, b: any) => {
      const rDiff = (a.r ?? a.row ?? 0) - (b.r ?? b.row ?? 0)
      if (rDiff !== 0) return rDiff
      return (a.c ?? a.col ?? 0) - (b.c ?? b.col ?? 0)
    })

    // Deduplicate by (row, col) — if two seats share the same r,c,
    // keep only the first occurrence to prevent duplicate seatCodes.
    const deduped: any[] = []
    const seenRC = new Set<string>()
    for (const seat of sorted) {
      const r = seat.r ?? seat.row ?? 0
      const c = seat.c ?? seat.col ?? 0
      const key = `${r},${c}`
      if (seenRC.has(key)) continue
      seenRC.add(key)
      deduped.push(seat)
    }

    // Group by row and compute column numbers (skip aisles)
    const rowGroups: Record<number, any[]> = {}
    for (const seat of deduped) {
      const rowIdx = seat.r ?? seat.row ?? 0
      if (!rowGroups[rowIdx]) rowGroups[rowIdx] = []
      rowGroups[rowIdx].push(seat)
    }

    for (const [rowIdx, rowSeats] of Object.entries(rowGroups) as [string, any[]][]) {
      const ri = parseInt(rowIdx)
      const rowLabel = data.rowLabels?.[ri] || String.fromCharCode(65 + ri)
      const category = getCategoryForRow(ri, sections)
      const priceCatId = category && priceCategoryMap[category] ? priceCategoryMap[category] : null

      // Seats are already sorted by column (c) within the row.
      // Just assign sequential seat numbers 1, 2, 3, ... per row.
      let colNum = 1
      for (const seat of rowSeats) {
        seats.push({
          seatCode: `${rowLabel}-${colNum}`,
          status: 'AVAILABLE',
          row: rowLabel,
          col: colNum,
          priceCategoryId: priceCatId,
          zoneName: null,
        })
        colNum++
      }
    }
  } else if (data.type === 'GENERAL_ADMISSION' && data.zones && Array.isArray(data.zones)) {
    // ─── GA zones ───────────────────────────────────────────────────
    for (const zone of data.zones) {
      const capacity = zone.capacity || (zone.rows || 1) * (zone.cols || 1)
      const zoneName = zone.name || 'GA'
      const category = zone.category || null
      const priceCatId = category && priceCategoryMap[category] ? priceCategoryMap[category] : null

      // Skip stage/panggung zones (capacity 0)
      if (capacity <= 0) continue

      for (let i = 1; i <= capacity; i++) {
        seats.push({
          seatCode: `${zoneName}-${i}`,
          status: 'AVAILABLE',
          row: zoneName,
          col: i,
          priceCategoryId: priceCatId,
          zoneName,
        })
      }
    }
  } else if (data.type === 'PIANO_ROLL' && Array.isArray(data.zones)) {
    // ─── PIANO_ROLL zones ──────────────────────────────────────────
    // For each zone, generate a seat at every grid position.
    // Row labels are assigned based on absolute grid row position.
    // Seat codes: {RowLabel}{ColumnNumber} (e.g., A1, A2, B1)
    const cellSize = data.cellSize || 32
    const zones = data.zones

    // Collect all used grid rows across all zones, sorted
    const usedGridRows = new Set<number>()
    for (const zone of zones) {
      const zr = zone.row ?? 0
      const zRows = zone.rows ?? 1
      for (let r = zr; r < zr + zRows; r++) {
        usedGridRows.add(r)
      }
    }
    const sortedGridRows = [...usedGridRows].sort((a, b) => a - b)
    const gridRowToLabel = new Map<number, string>()
    for (let i = 0; i < sortedGridRows.length; i++) {
      // Generate row label: A, B, C...
      let label = ''
      let n = i
      while (n >= 0) {
        label = String.fromCharCode(65 + (n % 26)) + label
        n = Math.floor(n / 26) - 1
      }
      gridRowToLabel.set(sortedGridRows[i], label)
    }

    // Collect all seats per (mappedRow, col) with dedup
    const seatMap = new Map<string, { rowLabel: string; col: number; zoneName: string }>()

    for (const zone of zones) {
      const zr = zone.row ?? 0
      const zc = zone.col ?? 0
      const zRows = zone.rows ?? 1
      const zCols = zone.cols ?? 1
      const zoneName = zone.name || 'Zone'
      const category = zoneName // zone name maps to price category
      const priceCatId = category && priceCategoryMap[category] ? priceCategoryMap[category] : null

      for (let r = zr; r < zr + zRows; r++) {
        const rowLabel = gridRowToLabel.get(r) || '?'
        for (let c = zc; c < zc + zCols; c++) {
          const key = `${r},${c}`
          if (!seatMap.has(key)) {
            seatMap.set(key, { rowLabel, col: c, zoneName })
          }
        }
      }
    }

    // Build seat records
    for (const [key, info] of seatMap) {
      const [rStr, cStr] = key.split(',')
      const gridRow = parseInt(rStr)
      const gridCol = parseInt(cStr)
      const category = info.zoneName
      const priceCatId = category && priceCategoryMap[category] ? priceCategoryMap[category] : null

      seats.push({
        seatCode: `${info.rowLabel}${gridCol + 1}`,
        status: 'AVAILABLE',
        row: info.rowLabel,
        col: gridCol + 1,
        priceCategoryId: priceCatId,
        zoneName: info.zoneName,
      })
    }
  } else if (Array.isArray(data) && data.length > 0) {
    // ─── Legacy format ──────────────────────────────────────────────
    for (const seat of data) {
      seats.push({
        seatCode: `${seat.row}-${seat.col}`,
        status: 'AVAILABLE',
        row: seat.row,
        col: seat.col,
        priceCategoryId: seat.category && priceCategoryMap[seat.category] ? priceCategoryMap[seat.category] : null,
        zoneName: seat.zoneName || null,
      })
    }
  }

  return seats
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const body = await request.json()
    const { seatMapId, useGaZoneConfig } = body

    const event = await db.event.findUnique({ where: { id } })
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    // ─── Clean up existing seats if any (safety net) ────────────────────
    // FTRN#5 safety net: snapshot all current seats BEFORE wiping them, so
    // an accidental regenerate can always be rolled back from the Seats page.
    const backup = await createSeatBackup(id, 'GENERATE_SEATS')
    if (!backup.skipped) {
      console.log(`[generate-seats] Auto-backup ${backup.seatCount} seats (${backup.id})`)
    }
    await db.seat.deleteMany({ where: { eventId: id } })

    // Get price categories for this event
    const priceCategories = await db.priceCategory.findMany({ where: { eventId: id } })
    const priceCategoryMap: Record<string, string> = {}
    for (const pc of priceCategories) {
      priceCategoryMap[pc.name] = pc.id
    }

    // Get show dates for this event
    const showDates = await db.eventShowDate.findMany({
      where: { eventId: id },
      orderBy: { date: 'asc' },
    })

    let seatData: { seatCode: string; status: string; row: string; col: number; priceCategoryId: string | null; zoneName: string | null }[] = []
    let seatMapName = 'Manual GA Zones'
    let seatMapType = 'GENERAL_ADMISSION'

    // ─── Alternative path: use gaZoneConfig from event ──────────────────
    if (useGaZoneConfig && event.gaZoneConfig) {
      try {
        const manualZones = JSON.parse(event.gaZoneConfig)
        if (Array.isArray(manualZones)) {
          for (const zone of manualZones) {
            const capacity = zone.capacity || 0
            const zoneName = zone.name || 'GA'
            const priceCatId = zone.priceCategoryName && priceCategoryMap[zone.priceCategoryName] ? priceCategoryMap[zone.priceCategoryName] : null

            if (capacity <= 0) continue

            for (let i = 1; i <= capacity; i++) {
              seatData.push({
                seatCode: `${zoneName}-${i}`,
                status: 'AVAILABLE',
                row: zoneName,
                col: i,
                priceCategoryId: priceCatId,
                zoneName,
              })
            }
          }
        }
      } catch (err) {
        console.error('Error parsing gaZoneConfig:', err)
        return NextResponse.json(
          { error: 'Format gaZoneConfig tidak valid.' },
          { status: 400 }
        )
      }
    } else {
      // ─── Original path: use seatMapId ────────────────────────────────
      if (!seatMapId) {
        return NextResponse.json(
          { error: 'Pilih Seat Map terlebih dahulu.' },
          { status: 400 }
        )
      }

      // Fetch the seat map
      const seatMap = await db.seatMap.findUnique({ where: { id: seatMapId } })
      if (!seatMap) {
        return NextResponse.json({ error: 'Seat Map tidak ditemukan' }, { status: 404 })
      }

      seatMapName = seatMap.name
      seatMapType = seatMap.seatType

      // Generate seats from seat map layout (base seat records)
      seatData = generateSeatsFromLayout(seatMap.layoutData, id, priceCategoryMap)
    }

    if (seatData.length === 0) {
      return NextResponse.json(
        { error: useGaZoneConfig ? 'Belum ada zona yang didefinisikan. Tambahkan zona terlebih dahulu.' : 'Seat Map kosong atau format tidak dikenali. Edit seat map dan tambahkan kursi terlebih dahulu.' },
        { status: 400 }
      )
    }

    // Final dedup: ensure no duplicate seatCodes (safety net)
    const seenCodes = new Set<string>()
    const uniqueSeatData = seatData.filter(s => {
      if (seenCodes.has(s.seatCode)) return false
      seenCodes.add(s.seatCode)
      return true
    })

    // ─── Seat inventory: ONE pool of seats, NOT duplicated per day ────
    // FESTIVAL: seats are event-wide (eventShowDateId = NULL) — which days a
    // ticket grants access to is metadata on PriceCategory.applicableDayIds,
    // and the seats/list/lock APIs filter by applicableDayIds instead.
    //
    // REGULAR: the whole read/lock/checkout chain still filters seats by
    // eventShowDateId. So for a single-show-date regular event we MUST tie
    // seats to that date — otherwise every per-date query returns 0 rows and
    // the seats are invisible AND unpurchasable (this broke "Pelajaran").
    // Multi-show-date regular events keep NULL (use festival mode for
    // multi-day events instead).

    const regularSingleDateId =
      event.eventMode !== 'FESTIVAL' && showDates.length === 1 ? showDates[0].id : null

    const result = await db.seat.createMany({
      skipDuplicates: true,
      data: uniqueSeatData.map((s) => ({
        eventId: id,
        eventShowDateId: regularSingleDateId,
        seatCode: s.seatCode,
        status: s.status as 'AVAILABLE',
        row: s.row,
        col: s.col,
        priceCategoryId: s.priceCategoryId,
        zoneName: s.zoneName,
      })),
    })
    const totalCreated = result.count

    // Link event to seat map (only if using seatMapId path)
    if (!useGaZoneConfig && seatMapId) {
      await db.event.update({
        where: { id },
        data: { seatMapId },
      })
    }

    const multiDayLabel = showDates.length > 1
      ? ` (${showDates.length} hari — multi-day pass, kursi tidak di-duplikat per hari)`
      : ''

    await logActivity(request, 'GENERATE_SEATS', `Generate ${totalCreated} kursi untuk event "${event.title}"${multiDayLabel}`)

    return NextResponse.json({
      message: useGaZoneConfig
        ? `${totalCreated} kursi berhasil di-generate dari Manual GA Zones${multiDayLabel}`
        : `${totalCreated} kursi berhasil di-generate dari Seat Map "${seatMapName}"${multiDayLabel}`,
      totalSeats: totalCreated,
      seatsPerDay: uniqueSeatData.length,
      showDatesCount: showDates.length,
      seatMapName,
      seatMapType,
    })
  } catch (error) {
    console.error('Error generating seats:', error)
    return NextResponse.json({ error: 'Failed to generate seats' }, { status: 500 })
  }
}
