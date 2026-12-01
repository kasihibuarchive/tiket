import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getTripayTransactionDetail } from '@/lib/tripay'
import { buildEmailTicketPayload } from '@/lib/festival-seats'
import QRCode from 'qrcode'

/**
 * GET /api/transactions/[transactionId]/status
 *
 * Polls Tripay API directly for payment status (bypasses webhook).
 * Needed in development where localhost webhooks are unreachable.
 * On PAID: updates DB → marks seats SOLD → generates QR → sends email.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ transactionId: string }> }
) {
  try {
    const { transactionId } = await params

    const transaction = await db.transaction.findUnique({
      where: { transactionId },
      include: { event: true },
    })

    if (!transaction) {
      return NextResponse.json({ error: 'Transaction not found' }, { status: 404 })
    }

    // Already paid — return immediately
    if (transaction.paymentStatus === 'PAID') {
      return NextResponse.json({
        transactionId: transaction.transactionId,
        paymentStatus: transaction.paymentStatus,
        paidAt: transaction.paidAt,
        qrCodeUrl: transaction.qrCodeUrl,
      })
    }

    // Query Tripay API for the real status
    if (!transaction.midtransId) {
      // No Tripay reference yet — return DB status
      return NextResponse.json({
        transactionId: transaction.transactionId,
        paymentStatus: transaction.paymentStatus,
      })
    }

    const tripayRes = await getTripayTransactionDetail(transaction.midtransId)

    if (!tripayRes.ok) {
      console.error(`[status-check] Tripay API error: ${tripayRes.status}`)
      return NextResponse.json({
        transactionId: transaction.transactionId,
        paymentStatus: transaction.paymentStatus,
      })
    }

    const tripayData = await tripayRes.json()

    if (!tripayData.success || !tripayData.data) {
      console.error('[status-check] Tripay API returned non-success:', tripayData.message)
      return NextResponse.json({
        transactionId: transaction.transactionId,
        paymentStatus: transaction.paymentStatus,
      })
    }

    const tripayStatus: string = tripayData.data.status
    console.log(`[status-check] ${transactionId}: Tripay="${tripayStatus}" DB="${transaction.paymentStatus}"`)

    // ── PAYMENT SUCCESS ──
    // Note: paymentStatus !== 'PAID' is guaranteed by the early-return at line 31,
    // so we only need to check Tripay's status here.
    if (tripayStatus === 'PAID') {
      const seatCodes: string[] = JSON.parse(transaction.seatCodes)

      await db.transaction.update({
        where: { transactionId },
        data: {
          paymentStatus: 'PAID',
          paidAt: tripayData.data.paid_at ? new Date(tripayData.data.paid_at * 1000) : new Date(),
        },
      })

      await db.$transaction(
        seatCodes.map((code) =>
          db.seat.updateMany({
            where: { eventId: transaction.eventId, seatCode: code },
            data: { status: 'SOLD', lockedUntil: null, lockedBy: null },
          })
        )
      )

      const qrText = `NAMA: ${transaction.customerName} | KURSI: ${transaction.seatCodes} | KODE TRX: ${transaction.transactionId}`
      const qrDataUrl = await QRCode.toDataURL(qrText, { width: 1024 })

      await db.transaction.update({
        where: { transactionId },
        data: { qrCodeUrl: qrDataUrl },
      })

      // Fire-and-forget email
      try {
        const { sendETicketEmail } = await import('@/lib/email')
        const emailTemplate = await db.emailTemplate.findFirst({ where: { isActive: true } })

        buildEmailTicketPayload(
          {
            transactionId: transaction.transactionId,
            customerName: transaction.customerName,
            customerEmail: transaction.customerEmail,
            seatCodes: transaction.seatCodes,
            totalAmount: transaction.totalAmount,
            eventId: transaction.eventId,
            showDateId: transaction.showDateId,
          },
          {
            title: transaction.event.title,
            location: transaction.event.location,
            showDate: transaction.event.showDate,
            openGate: transaction.event.openGate,
          },
          qrDataUrl,
          emailTemplate
            ? { greeting: emailTemplate.greeting, rules: emailTemplate.rules, notes: emailTemplate.notes, footer: emailTemplate.footer }
            : null
        ).then((emailPayload) => sendETicketEmail(emailPayload))
          .catch((e) => console.error('Email send failed:', e))
      } catch (e) {
        console.error('Email setup failed:', e)
      }

      const updated = await db.transaction.findUnique({
        where: { transactionId },
        select: { transactionId: true, paymentStatus: true, paidAt: true, qrCodeUrl: true },
      })
      return NextResponse.json(updated)
    }

    // ── EXPIRE / FAILURE ──
    if (['EXPIRED', 'FAILED'].includes(tripayStatus) && transaction.paymentStatus === 'PENDING') {
      const seatCodes: string[] = JSON.parse(transaction.seatCodes)
      const newStatus = tripayStatus === 'EXPIRED' ? 'EXPIRED' : 'FAILED'

      await db.transaction.update({
        where: { transactionId },
        data: {
          paymentStatus: newStatus as 'EXPIRED' | 'FAILED',
          expiredAt: new Date(),
        },
      })

      await db.$transaction(
        seatCodes.map((code) =>
          db.seat.updateMany({
            where: { eventId: transaction.eventId, seatCode: code },
            data: { status: 'AVAILABLE', lockedUntil: null, lockedBy: null },
          })
        )
      )
    }

    const current = await db.transaction.findUnique({
      where: { transactionId },
      select: { transactionId: true, paymentStatus: true, paidAt: true, qrCodeUrl: true },
    })
    return NextResponse.json(current)
  } catch (error) {
    console.error('Error checking transaction status:', error)
    return NextResponse.json({ error: 'Failed to check status' }, { status: 500 })
  }
}
