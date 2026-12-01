import { NextRequest, NextResponse } from 'next/server'
import { db, withDbRetry } from '@/lib/db'
import { logActivity } from '@/lib/activity-log'
import { ensureShowDatesForEvent } from '@/lib/migrate-show-dates'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params

    // Fetch event first — needed for existence check + auto-migration
    const event = await withDbRetry(() => db.event.findUnique({ where: { id } }))

    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    // Auto-migrate: ensure event has at least one EventShowDate record.
    // This fixes events created before the multi-day feature that only have
    // the legacy `event.showDate` field but no EventShowDate records.
    try {
      await ensureShowDatesForEvent(id)
    } catch (migrateErr) {
      console.error('[admin/events/get] Auto-migration error:', migrateErr)
    }

    // Now fetch the rest in parallel — showDates will include the auto-created record
    const [priceCategories, seats, transactions, showDates] = await withDbRetry(() =>
      Promise.all([
        db.priceCategory.findMany({
          where: { eventId: id },
          // Include festival fields for package categories
        }),
        db.seat.findMany({ where: { eventId: id } }),
        db.transaction.findMany({
          where: { eventId: id },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        db.eventShowDate.findMany({
          where: { eventId: id },
          orderBy: { date: 'asc' },
        }),
      ])
    )

    // Attach priceCategory to each seat
    const seatsWithCat = seats.map((seat) => {
      const cat = priceCategories.find((pc) => pc.id === seat.priceCategoryId) || null
      return { ...seat, priceCategory: cat }
    })

    return NextResponse.json({
      event: {
        ...event,
        priceCategories: priceCategories.map(pc => ({
          ...pc,
          // Parse applicableDayIds from JSON string to array for frontend
          applicableDayIds: pc.applicableDayIds
            ? (() => { try { return JSON.parse(pc.applicableDayIds) } catch { return null } })()
            : null,
        })),
        seats: seatsWithCat,
        transactions,
        showDates,
      },
    })
  } catch (error) {
    console.error('Error fetching admin event:', error)
    return NextResponse.json(
      { error: 'Failed to fetch event' },
      { status: 500 }
    )
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const body = await request.json()
    const {
      title,
      category,
      showDate,
      openGate,
      location,
      mapUrl,
      posterUrl,
      synopsis,
      isPublished,
      isCompleted,
      adminFee,
      adminFeeQris,
      adminFeeNonQris,
      priceCategories,
      showDates,
      teaserVideoUrl,
      layoutImage,
      gaZoneConfig,
      seatType,
      castData,
      reviewsData,
      hideSeatAvailability,
      hideSoldCount,
      // Festival Mode fields
      eventMode,
      scanCooldownMinutes,
      cooldownEnabled,
    } = body

    const event = await db.event.findUnique({ where: { id } })
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    // Festival Mode: force GA seating
    const isFestival = eventMode === 'FESTIVAL'
    const effectiveSeatType = isFestival
      ? 'GENERAL_ADMISSION'
      : (seatType !== undefined ? seatType : event.seatType)

    // Determine effective showDate (earliest from showDates, or provided showDate)
    let effectiveShowDate = showDate ? new Date(showDate) : event.showDate
    let effectiveOpenGate = openGate ? new Date(openGate) : event.openGate

    if (showDates && Array.isArray(showDates) && showDates.length > 0) {
      const sorted = [...showDates].sort(
        (a: { date: string }, b: { date: string }) => new Date(a.date).getTime() - new Date(b.date).getTime()
      )
      effectiveShowDate = new Date(sorted[0].date)
      if (sorted[0].openGate) {
        effectiveOpenGate = new Date(sorted[0].openGate)
      }
    }

    await db.event.update({
      where: { id },
      data: {
        title: title ?? event.title,
        category: category ?? event.category,
        showDate: effectiveShowDate,
        openGate: effectiveOpenGate,
        location: location ?? event.location,
        mapUrl: mapUrl !== undefined ? (mapUrl ? mapUrl.trim() : null) : event.mapUrl,
        posterUrl: posterUrl !== undefined ? posterUrl : event.posterUrl,
        teaserVideoUrl: teaserVideoUrl !== undefined ? teaserVideoUrl : event.teaserVideoUrl,
        synopsis: synopsis ?? event.synopsis,
        isPublished: isPublished !== undefined ? isPublished : event.isPublished,
        isCompleted: isCompleted !== undefined ? isCompleted : event.isCompleted,
        adminFee: adminFee !== undefined ? adminFee : event.adminFee,
        adminFeeQris: adminFeeQris !== undefined ? adminFeeQris : event.adminFeeQris,
        adminFeeNonQris: adminFeeNonQris !== undefined ? adminFeeNonQris : event.adminFeeNonQris,
        layoutImage: layoutImage !== undefined ? layoutImage : event.layoutImage,
        gaZoneConfig: gaZoneConfig !== undefined ? gaZoneConfig : event.gaZoneConfig,
        seatType: effectiveSeatType,
        castData: castData !== undefined ? castData : event.castData,
        reviewsData: reviewsData !== undefined ? reviewsData : event.reviewsData,
        hideSeatAvailability: hideSeatAvailability !== undefined ? hideSeatAvailability : event.hideSeatAvailability,
        hideSoldCount: hideSoldCount !== undefined ? hideSoldCount : event.hideSoldCount,
        // Festival Mode settings (only update if provided)
        ...(eventMode !== undefined ? {
          eventMode: isFestival ? 'FESTIVAL' : 'REGULAR',
          multiDayPassEnabled: isFestival,
        } : {}),
        ...(scanCooldownMinutes !== undefined ? { scanCooldownMinutes } : {}),
        ...(cooldownEnabled !== undefined ? { cooldownEnabled } : {}),
      },
    })

    // Update price categories if provided — UPSERT strategy (safe when seats exist)
    // We match by name to preserve existing IDs that seats reference.
    if (priceCategories && Array.isArray(priceCategories)) {
      const existingCats = await db.priceCategory.findMany({ where: { eventId: id } })
      const existingByName = new Map(existingCats.map((c) => [c.name.toLowerCase(), c]))
      const incomingNames = new Set(
        priceCategories.map((pc: { name: string }) => pc.name?.toLowerCase()).filter(Boolean)
      )

      // 1. Update existing categories — match by id when the payload includes
      // it (rename-safe: preserves the ID that seats/transactions reference),
      // otherwise fall back to the legacy name match.
      const matchedExistingIds = new Set<string>()
      for (const pc of priceCategories as Array<{
        id?: string;
        name: string;
        price: number;
        colorCode: string;
        packageType?: string | null;
        applicableDayIds?: string | null;
      }>) {
        const existingById = pc.id ? existingCats.find((c) => c.id === pc.id) : undefined
        const existing = existingById ?? existingByName.get(pc.name.toLowerCase())
        // Build update data conditionally — only include festival fields if provided
        const updateData: any = { price: pc.price, colorCode: pc.colorCode }
        if (pc.packageType !== undefined) updateData.packageType = pc.packageType || null
        if (pc.applicableDayIds !== undefined) updateData.applicableDayIds = pc.applicableDayIds || null

        if (existing) {
          matchedExistingIds.add(existing.id)
          await db.priceCategory.update({
            where: { id: existing.id },
            data: { ...updateData, name: pc.name },
          })
        } else {
          await db.priceCategory.create({
            data: {
              eventId: id,
              name: pc.name,
              price: pc.price,
              colorCode: pc.colorCode,
              packageType: pc.packageType || null,
              applicableDayIds: pc.applicableDayIds || null,
            },
          })
        }
      }

      // 2. Delete removed categories — skip ones matched/updated in step 1
      // (a renamed category keeps its id but its OLD name is no longer in
      // incomingNames), and only if no seats reference them.
      const toDeleteCats = existingCats.filter(
        (c) => !matchedExistingIds.has(c.id) && !incomingNames.has(c.name.toLowerCase())
      )
      for (const cat of toDeleteCats) {
        const refCount = await db.seat.count({ where: { priceCategoryId: cat.id } })
        if (refCount > 0) {
          // Cannot delete — seats still reference this category.
          // Keep it as-is (it will become orphaned but harmless).
          // Admin can manage it from the seat editor.
          continue
        }
        await db.priceCategory.delete({ where: { id: cat.id } })
      }
    }

    // Update show dates — ONLY when explicitly provided in the request body.
    // Many callers (save zones, save layout image, save visibility flags, etc.)
    // send a partial body without `showDates`. We must NOT treat that as
    // "delete all show dates" — otherwise multi-day events silently collapse
    // to single-day every time the admin saves anything else.
    //
    // UPSERT strategy when `showDates` IS provided:
    //   - Match by id → update existing
    //   - No id → create new
    //   - Existing records not in incoming list → delete (with sold-seat guard)
    if (showDates !== undefined && Array.isArray(showDates)) {
      const existingShowDates = await db.eventShowDate.findMany({ where: { eventId: id } })
      const existingIds = new Set(existingShowDates.map((sd) => sd.id))
      const incomingIds = new Set(
        (showDates as Array<{ id?: string; date: string; openGate?: string; label?: string }>)
          .filter((sd) => sd.id)
          .map((sd) => sd.id!)
      )

      // Delete only removed show dates (ones that exist in DB but not in incoming)
      const toDelete = existingShowDates.filter((sd) => !incomingIds.has(sd.id))
      for (const sd of toDelete) {
        // Check if this show date has sold seats — prevent deletion if so
        const soldCount = await db.seat.count({
          where: { eventShowDateId: sd.id, status: 'SOLD' },
        })
        if (soldCount > 0) {
          return NextResponse.json({
            error: `Tidak bisa menghapus tanggal "${sd.label || new Date(sd.date).toLocaleDateString('id-ID')}". Masih ada ${soldCount} kursi terjual.`,
          }, { status: 409 })
        }
      }
      if (toDelete.length > 0) {
        await db.eventShowDate.deleteMany({
          where: { id: { in: toDelete.map((sd) => sd.id) } },
        })
      }

      // Update existing + create new
      if (showDates.length > 0) {
        for (const sd of showDates as Array<{ id?: string; date: string; openGate?: string; label?: string }>) {
          if (sd.id && existingIds.has(sd.id)) {
            // Update existing
            await db.eventShowDate.update({
              where: { id: sd.id },
              data: {
                date: new Date(sd.date),
                openGate: sd.openGate ? new Date(sd.openGate) : null,
                label: sd.label || null,
              },
            })
          } else {
            // Create new
            await db.eventShowDate.create({
              data: {
                eventId: id,
                date: new Date(sd.date),
                openGate: sd.openGate ? new Date(sd.openGate) : null,
                label: sd.label || null,
              },
            })
          }
        }
      }
    }
    // ELSE: showDates not in body → leave existing show dates untouched.

    // Re-fetch separately — NO include
    const updatedEvent = await db.event.findUnique({ where: { id } })
    const updatedPriceCats = await db.priceCategory.findMany({ where: { eventId: id } })
    const updatedShowDates = await db.eventShowDate.findMany({
      where: { eventId: id },
      orderBy: { date: 'asc' },
    })

    // Log specific changes
    const logDetails: string[] = []
    if (title && title !== event.title) logDetails.push(`judul: "${event.title}" → "${title}"`)
    if (isPublished !== undefined && isPublished !== event.isPublished) {
      logDetails.push(isPublished ? 'dipublish' : 'di-unpublish')
    }
    if (isCompleted !== undefined && isCompleted !== event.isCompleted) {
      logDetails.push(isCompleted ? 'ditandai selesai' : 'dibuka kembali')
    }
    if (location && location !== event.location) logDetails.push(`lokasi diubah`)
    if (synopsis && synopsis !== event.synopsis) logDetails.push(`sinopsis diubah`)
    await logActivity(request, 'UPDATE_EVENT', `Event "${event.title}": ${logDetails.length > 0 ? logDetails.join(', ') : 'diperbarui'}`)

    return NextResponse.json({
      event: { ...updatedEvent, priceCategories: updatedPriceCats, showDates: updatedShowDates },
    })
  } catch (error) {
    console.error('Error updating event:', error)
    return NextResponse.json(
      { error: 'Failed to update event' },
      { status: 500 }
    )
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params

    const event = await db.event.findUnique({ where: { id } })
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    await logActivity(request, 'DELETE_EVENT', `Menghapus event "${event.title}" beserta semua data terkait`)
    await db.transaction.deleteMany({ where: { eventId: id } })
    await db.seat.deleteMany({ where: { eventId: id } })
    await db.priceCategory.deleteMany({ where: { eventId: id } })
    await db.eventShowDate.deleteMany({ where: { eventId: id } })
    await db.event.delete({ where: { id } })

    return NextResponse.json({ message: 'Event deleted successfully' })
  } catch (error) {
    console.error('Error deleting event:', error)
    return NextResponse.json(
      { error: 'Failed to delete event' },
      { status: 500 }
    )
  }
}
