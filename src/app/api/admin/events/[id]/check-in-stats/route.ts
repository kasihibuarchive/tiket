import { NextRequest, NextResponse } from 'next/server'
import { db, withDbRetry } from '@/lib/db'
import { parseSeatCodes } from '@/lib/festival-seats'

/**
 * GET /api/admin/events/[id]/check-in-stats
 *
 * Statistik check-in & scan PER EVENT — dipakai halaman Statistik Check-In
 * (/admin/events/[id]/check-in) dan tombol export daftar hadir.
 *
 * Sumber data:
 *  - Transaction.checkInTime → status hadir per penonton (1 transaksi = 1 QR)
 *  - TicketScan              → audit semua aktivitas scan (valid, re-entry,
 *                              blocked, force) + siapa usher-nya
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params

    const event = await withDbRetry(() =>
      db.event.findUnique({
        where: { id },
        select: {
          id: true,
          title: true,
          eventMode: true,
          showDates: { select: { id: true, label: true, date: true }, orderBy: { date: 'asc' } },
        },
      })
    )
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    // ── Transaksi berbayar = daftar penonton yang berhak masuk ──
    const paidTxs = await withDbRetry(() =>
      db.transaction.findMany({
        where: { eventId: id, paymentStatus: 'PAID' },
        select: {
          id: true,
          transactionId: true,
          customerName: true,
          customerEmail: true,
          customerWa: true,
          seatCodes: true,
          showDateId: true,
          paidAt: true,
          checkInTime: true,
        },
        orderBy: { paidAt: 'desc' },
        take: 1000,
      })
    )

    const checkedIn = paidTxs.filter((tx) => tx.checkInTime)
    const showDateLabel = new Map(
      event.showDates.map((sd, i) => [
        sd.id,
        sd.label || `Hari ${i + 1} — ${new Date(sd.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}`,
      ])
    )

    // ── Semua aktivitas scan (audit trail) ──
    const scans = await withDbRetry(() =>
      db.ticketScan.findMany({
        where: { transaction: { eventId: id } },
        orderBy: { scanTime: 'desc' },
        take: 500,
        select: {
          id: true,
          scanTime: true,
          usherId: true,
          usherName: true,
          isValid: true,
          scanType: true,
          reason: true,
          showDateId: true,
          transactionId: true,
          transaction: { select: { transactionId: true, customerName: true, seatCodes: true } },
        },
      })
    )

    // Breakdown per jenis scan
    const scanTypeMap = new Map<string, number>()
    for (const s of scans) {
      scanTypeMap.set(s.scanType, (scanTypeMap.get(s.scanType) || 0) + 1)
    }
    const totalScans = scans.length
    const validScans = scans.filter((s) => s.isValid && s.scanType !== 'RE_ENTRY').length
    const reEntries = scans.filter((s) => s.scanType === 'RE_ENTRY').length
    const blocked = scans.filter((s) => !s.isValid).length

    // Per usher
    const usherMap = new Map<string, { name: string; total: number; valid: number; blocked: number; lastScan: string | null }>()
    for (const s of scans) {
      const key = s.usherId || 'unknown'
      const u = usherMap.get(key) || {
        name: s.usherName || 'Tidak diketahui',
        total: 0,
        valid: 0,
        blocked: 0,
        lastScan: null as string | null,
      }
      u.total++
      if (s.isValid) u.valid++
      else u.blocked++
      if (!u.lastScan || new Date(s.scanTime) > new Date(u.lastScan)) u.lastScan = s.scanTime.toISOString()
      usherMap.set(key, u)
    }

    // ── Per hari tayang: berhak vs sudah masuk ──
    // REGULAR: transaksi punya showDateId → bandingkan langsung.
    // FESTIVAL: transaksi pass multi-hari (showDateId null) — hitung dari
    // TicketScan.isValid per showDateId (berapa transaksi unik masuk per hari).
    const perShowDate = event.showDates.map((sd) => {
      const dayTxs = paidTxs.filter((tx) => tx.showDateId === sd.id)
      const dayChecked = dayTxs.filter((tx) => tx.checkInTime)
      const uniqueEntered = new Set(
        scans
          .filter((s) => s.showDateId === sd.id && s.isValid)
          .map((s) => s.transactionId)
      ).size
      return {
        showDateId: sd.id,
        label: showDateLabel.get(sd.id) || 'Hari tayang',
        date: sd.date.toISOString(),
        entitled: dayTxs.length,
        checkedIn: dayChecked.length,
        uniqueEntered,
      }
    })

    // Festival pass (transaksi tanpa showDateId)
    const festivalPassTxs = paidTxs.filter((tx) => !tx.showDateId)

    // ── Daftar penonton (dipakai tabel searchable + manual check-in) ──
    const attendees = paidTxs.map((tx) => ({
      transactionId: tx.transactionId,
      customerName: tx.customerName,
      customerEmail: tx.customerEmail,
      customerWa: tx.customerWa,
      seats: parseSeatCodes(tx.seatCodes).map((c) => c.split('@')[0]),
      showDateId: tx.showDateId,
      showDateLabel: tx.showDateId ? showDateLabel.get(tx.showDateId) || null : 'Pass multi-hari',
      paidAt: tx.paidAt?.toISOString() || null,
      checkInTime: tx.checkInTime?.toISOString() || null,
      checkedIn: !!tx.checkInTime,
    }))

    return NextResponse.json({
      event: {
        id: event.id,
        title: event.title,
        eventMode: event.eventMode,
        showDates: event.showDates.map((sd) => ({
          id: sd.id,
          label: showDateLabel.get(sd.id),
          date: sd.date.toISOString(),
        })),
      },
      summary: {
        totalPaid: paidTxs.length,
        checkedIn: checkedIn.length,
        notCheckedIn: paidTxs.length - checkedIn.length,
        checkInRate: paidTxs.length > 0 ? Math.round((checkedIn.length / paidTxs.length) * 100) : 0,
        totalScans,
        validScans,
        reEntries,
        blocked,
        festivalPassHolders: festivalPassTxs.length,
        festivalPassCheckedIn: festivalPassTxs.filter((tx) => tx.checkInTime).length,
      },
      scanTypeBreakdown: [...scanTypeMap.entries()]
        .map(([type, count]) => ({ type, count }))
        .sort((a, b) => b.count - a.count),
      perUsher: [...usherMap.values()].sort((a, b) => b.total - a.total),
      perShowDate,
      recentScans: scans.slice(0, 50).map((s) => ({
        id: s.id,
        scanTime: s.scanTime.toISOString(),
        usherName: s.usherName,
        isValid: s.isValid,
        scanType: s.scanType,
        reason: s.reason,
        showDateLabel: s.showDateId ? showDateLabel.get(s.showDateId) || null : null,
        transactionId: s.transaction.transactionId,
        customerName: s.transaction.customerName,
        seats: parseSeatCodes(s.transaction.seatCodes).map((c) => c.split('@')[0]),
      })),
      attendees,
    })
  } catch (error) {
    console.error('[check-in-stats] Error:', error)
    return NextResponse.json(
      { error: 'Gagal memuat statistik check-in', detail: String(error) },
      { status: 500 }
    )
  }
}
