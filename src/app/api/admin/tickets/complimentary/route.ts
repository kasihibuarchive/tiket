import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { sendETicketEmail } from '@/lib/email'
import { buildEmailTicketPayload } from '@/lib/festival-seats'
import QRCode from 'qrcode'

function generateCompTransactionId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let id = ''
  for (let i = 0; i < 6; i++) {
    id += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return `COMP-${id}`
}

async function generateUniqueCompTransactionId(): Promise<string> {
  let isUnique = false
  let result: string

  while (!isUnique) {
    result = generateCompTransactionId()
    const existing = await db.transaction.findUnique({
      where: { transactionId: result },
    })
    if (!existing) {
      isUnique = true
    }
  }

  return result!
}

// GET: Fetch recent complimentary tickets.
// Optional ?eventId= — filter per event (dipakai scanner "List OTS" supaya
// usher cuma liat pemesan OTS event yang sedang digelar, bukan semua event).
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const eventId = searchParams.get('eventId') || undefined

    const where = {
      transactionId: { startsWith: 'COMP-' },
      paymentStatus: 'PAID' as const,
      totalAmount: 0,
      ...(eventId ? { eventId } : {}),
    }

    const tickets = await db.transaction.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        transactionId: true,
        eventId: true,
        customerName: true,
        customerEmail: true,
        customerWa: true,
        seatCodes: true,
        showDateId: true,
        createdAt: true,
        checkInTime: true,
        qrCodeUrl: true,
      },
    })

    // Get event titles
    const eventIds = [...new Set(tickets.map((t) => t.eventId))]
    const events = eventIds.length > 0 ? await db.event.findMany({
      where: { id: { in: eventIds } },
      select: { id: true, title: true },
    }) : []
    const eventMap: Record<string, string> = {}
    for (const e of events) eventMap[e.id] = e.title

    const total = await db.transaction.count({ where })

    const result = tickets.map((t) => ({
      ...t,
      eventTitle: eventMap[t.eventId] || 'Unknown',
      emailSent: !!t.qrCodeUrl, // If QR was generated, email was attempted
      checkedIn: !!t.checkInTime,
    }))

    return NextResponse.json({ tickets: result, total })
  } catch (error) {
    console.error('Error fetching complimentary tickets:', error)
    return NextResponse.json(
      { error: 'Failed to fetch complimentary tickets' },
      { status: 500 }
    )
  }
}

// DELETE: Batalkan tiket OTS/komplimen (dipakai kalau pemesan batal/U-turn).
// Kembalikan kursi INVITATION → AVAILABLE dan hapus transaksinya.
// Tolak pembatalan kalau penonton sudah check-in (harus lewat admin biasa).
export async function DELETE(request: NextRequest) {
  try {
    const body = await request.json()
    const { transactionId } = body
    if (!transactionId || !String(transactionId).startsWith('COMP-')) {
      return NextResponse.json(
        { error: 'transactionId tiket OTS (format COMP-XXXXXX) wajib diisi' },
        { status: 400 }
      )
    }

    const tx = await db.transaction.findUnique({
      where: { transactionId },
      select: {
        id: true,
        transactionId: true,
        eventId: true,
        customerName: true,
        seatCodes: true,
        showDateId: true,
        checkInTime: true,
        paymentStatus: true,
        totalAmount: true,
      },
    })
    if (!tx) {
      return NextResponse.json({ error: 'Transaksi tidak ditemukan' }, { status: 404 })
    }
    if (tx.paymentStatus !== 'PAID' || tx.totalAmount !== 0) {
      return NextResponse.json(
        { error: 'Hanya tiket OTS/komplimen (Rp 0) yang bisa dibatalkan dari sini' },
        { status: 400 }
      )
    }
    if (tx.checkInTime) {
      return NextResponse.json(
        { error: 'Penonton sudah check-in — tidak bisa dibatalkan. Hubungi admin kalau perlu.' },
        { status: 400 }
      )
    }

    let seatCodes: string[] = []
    try { seatCodes = JSON.parse(tx.seatCodes) } catch { seatCodes = [] }

    // Bebaskan kursi INVITATION milik transaksi ini (match via seatCode + event;
    // kursi GA on-the-fly ikut ter-bebaskan karena seatCode-nya sama).
    if (seatCodes.length > 0) {
      await db.seat.updateMany({
        where: {
          eventId: tx.eventId,
          seatCode: { in: seatCodes },
          status: 'INVITATION',
        },
        data: { status: 'AVAILABLE', lockedUntil: null, lockedBy: null },
      })
    }

    // Hapus transaksi (TicketScan ikut terhapus via onDelete: Cascade)
    await db.transaction.delete({ where: { id: tx.id } })

    // Log aktivitas untuk audit
    try {
      const { getAdminFromRequest, logActivity } = await import('@/lib/activity-log')
      const adminName = (await getAdminFromRequest(request)).adminName
      await logActivity(request, 'COMPLIMENTARY_CANCEL', `Tiket OTS ${tx.transactionId} (${tx.customerName}) dibatalkan — kursi dibebaskan: ${seatCodes.join(', ') || '-'} [oleh ${adminName}]`)
    } catch { /* non-critical */ }

    return NextResponse.json({
      success: true,
      message: `Tiket OTS ${tx.transactionId} (${tx.customerName}) dibatalkan. Kursi dibebaskan: ${seatCodes.join(', ') || '-'}`,
    })
  } catch (error) {
    console.error('Error cancelling complimentary ticket:', error)
    return NextResponse.json(
      { error: 'Gagal membatalkan tiket OTS' },
      { status: 500 }
    )
  }
}

// POST: Create complimentary ticket (admin or usher)
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { eventId, guestName, guestEmail, guestPhone, showDateId, festivalPackage } = body
    const seatCodes: string[] = Array.isArray(body.seatCodes) ? body.seatCodes.slice() : []

    // Festival packages carry their own quantity + priceCategoryId — backend will
    // pick N AVAILABLE seats from the pool, so client may legitimately send seatCodes: [].
    const hasFestivalPackage =
      !!festivalPackage &&
      typeof festivalPackage.priceCategoryId === 'string' &&
      festivalPackage.priceCategoryId.length > 0 &&
      (Number(festivalPackage.quantity) || 0) > 0

    // Validate required fields (guestEmail is optional for OTS tickets)
    if (
      !eventId ||
      !guestName ||
      (!hasFestivalPackage && seatCodes.length === 0)
    ) {
      return NextResponse.json(
        { error: 'eventId, seatCodes (non-empty array), and guestName are required' },
        { status: 400 }
      )
    }

    // Validate event exists
    const event = await db.event.findUnique({ where: { id: eventId } })
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    // ─── Auth: verify admin/usher from localStorage ─────────────────
    let adminId = 'unknown'
    let adminName = 'Unknown'
    try {
      const authHeader = request.headers.get('x-admin-id')
      const authNameHeader = request.headers.get('x-admin-name')
      if (authHeader) adminId = authHeader
      if (authNameHeader) adminName = authNameHeader
    } catch {}

    // Determine if this is a numbered or GA event
    // Check event.seatType FIRST (direct field), then fall back to seatMap.seatType
    const eventSeatType = event.seatType
    let isNumbered = false
    if (eventSeatType === 'NUMBERED') {
      isNumbered = true
    } else if (eventSeatType === 'GENERAL_ADMISSION' || eventSeatType === 'PIANO_ROLL') {
      isNumbered = false
    } else if (event.seatMapId) {
      const seatMap = await db.seatMap.findUnique({ where: { id: event.seatMapId }, select: { seatType: true } })
      isNumbered = seatMap?.seatType === 'NUMBERED'
    }

    if (isNumbered) {
      // ─── NUMBERED: Seats must already exist in DB ───────────────────
      const existingSeats = await db.seat.findMany({
        where: {
          eventId,
          seatCode: { in: seatCodes },
          ...(showDateId ? { eventShowDateId: showDateId } : {}),
        },
      })

      if (existingSeats.length !== seatCodes.length) {
        const foundCodes = existingSeats.map((s) => s.seatCode)
        const missingCodes = seatCodes.filter((c: string) => !foundCodes.includes(c))
        return NextResponse.json(
          { error: `Kursi tidak ditemukan: ${missingCodes.join(', ')}. Pastikan kursi sudah di-generate dari Seat Map.` },
          { status: 400 }
        )
      }

      const unavailableSeats = existingSeats.filter((s) => s.status !== 'AVAILABLE')
      if (unavailableSeats.length > 0) {
        return NextResponse.json(
          { error: `Kursi sudah terisi/tidak tersedia: ${unavailableSeats.map((s) => s.seatCode).join(', ')}` },
          { status: 400 }
        )
      }

      // Update seats to INVITATION status
      await db.seat.updateMany({
        where: {
          eventId,
          seatCode: { in: seatCodes },
          ...(showDateId ? { eventShowDateId: showDateId } : {}),
        },
        data: { status: 'INVITATION', lockedUntil: null, lockedBy: null },
      })
    } else {
      // ─── GENERAL ADMISSION: Create seats on-the-fly ────────────────
      // (Festival mode also goes here — isNumbered=false because festival forces GA.
      //  But for festival, we want to MARK EXISTING AVAILABLE seats in the package's
      //  zone as INVITATION, NOT create new ones — otherwise we'd inflate the pool
      //  beyond what admin set in gaZoneConfig.)
      if (festivalPackage && festivalPackage.priceCategoryId) {
        // ─── FESTIVAL: take from existing pool ──────────────────────
        const pc = await db.priceCategory.findUnique({
          where: { id: festivalPackage.priceCategoryId },
        })
        if (!pc) {
          return NextResponse.json(
            { error: 'PriceCategory tidak ditemukan untuk paket festival ini.' },
            { status: 400 }
          )
        }
        const qty = Number(festivalPackage.quantity) || 0
        if (qty < 1) {
          return NextResponse.json(
            { error: 'Jumlah tiket minimal 1.' },
            { status: 400 }
          )
        }
        // Find N AVAILABLE seats in this package's zone (zoneName === pc.name)
        const availableSeats = await db.seat.findMany({
          where: {
            eventId,
            zoneName: pc.name,
            status: 'AVAILABLE',
          },
          take: qty,
          orderBy: [{ row: 'asc' }, { col: 'asc' }],
        })
        if (availableSeats.length < qty) {
          return NextResponse.json(
            { error: `Stok paket "${pc.name}" tidak cukup. Tersedia: ${availableSeats.length}, diminta: ${qty}.` },
            { status: 400 }
          )
        }
        // Mark them as INVITATION + link to price category
        await db.seat.updateMany({
          where: { id: { in: availableSeats.map(s => s.id) } },
          data: {
            status: 'INVITATION',
            priceCategoryId: pc.id,
            lockedUntil: null,
            lockedBy: null,
          },
        })
        // Override seatCodes with the actual seat codes we marked
        seatCodes.length = 0
        seatCodes.push(...availableSeats.map(s => s.seatCode))
      } else {
        // ─── Regular GA: create seats on-the-fly ─────────────────────
        for (const code of seatCodes) {
          // Check if seat code already exists
          const exists = await db.seat.findFirst({
            where: { eventId, seatCode: code },
          })
          if (exists) {
            if (exists.status !== 'AVAILABLE') {
              return NextResponse.json(
                { error: `Kursi ${code} sudah terisi.` },
                { status: 400 }
              )
            }
            // Mark existing as INVITATION
            await db.seat.update({
              where: { id: exists.id },
              data: { status: 'INVITATION', lockedUntil: null, lockedBy: null },
            })
          } else {
            // Create new GA seat
            await db.seat.create({
              data: {
                eventId,
                seatCode: code,
                status: 'INVITATION',
                row: code.split('-')[0] || 'GA',
                col: parseInt(code.split('-')[1] || '0') || 0,
                zoneName: code.split('-')[0] || null,
              },
            })
          }
        }
      }
    }

    // Generate unique transaction ID
    const transactionId = await generateUniqueCompTransactionId()

    // Create transaction (customerEmail is optional for OTS walk-in tickets)
    const transaction = await db.transaction.create({
      data: {
        transactionId,
        eventId,
        customerName: guestName,
        customerEmail: guestEmail || '',
        customerWa: guestPhone || '',
        seatCodes: JSON.stringify(seatCodes),
        totalAmount: 0,
        paymentStatus: 'PAID',
        paidAt: new Date(),
        qrCodeUrl: transactionId, // placeholder, will be updated after QR generation
        ...(showDateId ? { showDateId } : {}),
      },
    })

    // Generate QR code
    const qrText = 'NAMA: ' + guestName + ' | KURSI: ' + JSON.stringify(seatCodes) + ' | KODE TRX: ' + transactionId
    const qrDataUrl = await QRCode.toDataURL(qrText, { width: 1024 })

    // Update transaction with QR code URL
    await db.transaction.update({
      where: { transactionId },
      data: { qrCodeUrl: qrDataUrl },
    })

    // Only send e-ticket email if guestEmail is provided (OTS walk-in tickets may not have email)
    if (guestEmail && guestEmail.trim()) {
      // Fetch active email template
      const emailTemplate = await db.emailTemplate.findFirst({ where: { isActive: true } })

      try {
        // Build payload — resolves open gate from showDateId (REGULAR) or per-day (FESTIVAL)
        const emailPayload = await buildEmailTicketPayload(
          {
            transactionId,
            customerName: guestName,
            customerEmail: guestEmail,
            seatCodes: JSON.stringify(seatCodes),
            totalAmount: 0,
            eventId: event.id,
            showDateId: showDateId || null,
          },
          {
            title: event.title,
            location: event.location,
            showDate: event.showDate,
            openGate: event.openGate,
          },
          qrDataUrl,
          emailTemplate ? {
            greeting: emailTemplate.greeting,
            rules: emailTemplate.rules,
            notes: emailTemplate.notes,
            footer: emailTemplate.footer,
          } : null
        )

        await sendETicketEmail(emailPayload)
        console.log('[comp-ticket] ✅ E-ticket email sent to:', guestEmail)
        await db.transaction.update({
          where: { transactionId },
          data: { emailStatus: 'SENT', emailError: null, lastEmailSentAt: new Date() },
        }).catch(() => {})
      } catch (emailError: unknown) {
        const errMsg = emailError instanceof Error ? emailError.message : String(emailError)
        console.error('[comp-ticket] ❌ Failed to send e-ticket email:', errMsg)
        const isBounce = errMsg.includes('OverQuota') || errMsg.includes('out of storage') || errMsg.includes('452') || errMsg.includes('550')
        await db.transaction.update({
          where: { transactionId },
          data: { emailStatus: isBounce ? 'BOUNCED' : 'FAILED', emailError: errMsg.substring(0, 500), lastEmailSentAt: new Date() },
        }).catch(() => {})
      }
    } else {
      // OTS ticket without email — mark email status as skipped
      console.log('[comp-ticket] ℹ️ No email provided — skipping e-ticket email for OTS ticket:', transactionId)
      await db.transaction.update({
        where: { transactionId },
        data: { emailStatus: 'SKIPPED', emailError: null },
      }).catch(() => {})
    }

    // ─── Log activity ──────────────────────────────────────────────
    const clientIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
                     request.headers.get('x-real-ip') || null
    try {
      await db.activityLog.create({
        data: {
          adminId,
          adminName,
          action: 'COMPLIMENTARY_TICKET',
          details: `Tiket komplimen/OTS untuk "${guestName}"${guestEmail ? ` (${guestEmail})` : ''} — Event: ${event.title} — ${seatCodes.length} tiket: ${seatCodes.join(', ')} — TRX: ${transactionId}`,
          ipAddress: clientIp,
        },
      })
    } catch {}

    return NextResponse.json({ success: true, transactionId, transaction })
  } catch (error) {
    console.error('Error creating complimentary ticket:', error)
    return NextResponse.json(
      { error: 'Failed to create complimentary ticket' },
      { status: 500 }
    )
  }
}
