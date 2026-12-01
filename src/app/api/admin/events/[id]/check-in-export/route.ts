import { NextRequest, NextResponse } from 'next/server'
import { db, withDbRetry } from '@/lib/db'
import { parseSeatCodes } from '@/lib/festival-seats'
import * as XLSX from 'xlsx'

/**
 * GET /api/admin/events/[id]/check-in-export
 *
 * Export DAFTAR HADIR per event (.xlsx, pola sama dengan export pembeli usher):
 *  - Sheet "Daftar Hadir": 1 baris per transaksi berbayar (termasuk tiket
 *    undangan COMP-) dengan status hadir + waktu check-in
 *  - Sheet "Ringkasan": total, sudah/belum hadir, persentase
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
          showDates: { select: { id: true, label: true, date: true }, orderBy: { date: 'asc' } },
        },
      })
    )
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    const paidTxs = await withDbRetry(() =>
      db.transaction.findMany({
        where: { eventId: id, paymentStatus: 'PAID' },
        select: {
          transactionId: true,
          customerName: true,
          customerEmail: true,
          customerWa: true,
          seatCodes: true,
          showDateId: true,
          totalAmount: true,
          paidAt: true,
          checkInTime: true,
        },
        orderBy: [{ checkInTime: 'desc' }, { paidAt: 'desc' }],
        take: 2000,
      })
    )

    const showDateLabel = new Map(
      event.showDates.map((sd, i) => [
        sd.id,
        sd.label || `Hari ${i + 1}`,
      ])
    )

    const fmtDateTime = (d: Date | null) =>
      d
        ? new Date(d).toLocaleString('id-ID', {
            day: '2-digit', month: 'short', year: 'numeric',
            hour: '2-digit', minute: '2-digit',
          })
        : ''

    const rows = paidTxs.map((tx) => ({
      'Transaction ID': tx.transactionId,
      'Nama Penonton': tx.customerName,
      'Email': tx.customerEmail,
      'WhatsApp': tx.customerWa,
      'Kursi': parseSeatCodes(tx.seatCodes).map((c) => c.split('@')[0]).join(', '),
      'Hari Tayang': tx.showDateId ? showDateLabel.get(tx.showDateId) || '-' : 'Pass Multi-Hari',
      'Total Bayar': tx.totalAmount,
      'Waktu Bayar': fmtDateTime(tx.paidAt),
      'Status Hadir': tx.checkInTime ? 'SUDAH CHECK-IN' : 'BELUM',
      'Waktu Check-In': fmtDateTime(tx.checkInTime),
    }))

    const checkedInCount = paidTxs.filter((tx) => tx.checkInTime).length
    const summaryRows = [
      { Keterangan: 'Event', Nilai: event.title },
      { Keterangan: 'Total Penonton Berbayar', Nilai: paidTxs.length },
      { Keterangan: 'Sudah Check-In', Nilai: checkedInCount },
      { Keterangan: 'Belum Check-In', Nilai: paidTxs.length - checkedInCount },
      {
        Keterangan: 'Persentase Kehadiran',
        Nilai: paidTxs.length > 0 ? `${Math.round((checkedInCount / paidTxs.length) * 100)}%` : '0%',
      },
      { Keterangan: 'Diekspor', Nilai: fmtDateTime(new Date()) },
    ]

    const wb = XLSX.utils.book_new()
    const ws1 = XLSX.utils.json_to_sheet(rows)
    ws1['!cols'] = [
      { wch: 16 }, { wch: 28 }, { wch: 28 }, { wch: 15 }, { wch: 20 },
      { wch: 16 }, { wch: 12 }, { wch: 18 }, { wch: 16 }, { wch: 18 },
    ]
    XLSX.utils.book_append_sheet(wb, ws1, 'Daftar Hadir')
    const ws2 = XLSX.utils.json_to_sheet(summaryRows)
    ws2['!cols'] = [{ wch: 30 }, { wch: 40 }]
    XLSX.utils.book_append_sheet(wb, ws2, 'Ringkasan')

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })
    const safeTitle = event.title.replace(/[^a-zA-Z0-9\s-]/g, '').replace(/\s+/g, '_').substring(0, 50)
    const filename = `Daftar_Hadir_${safeTitle}_${new Date().toISOString().split('T')[0]}.xlsx`

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"`,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    })
  } catch (error) {
    console.error('[check-in-export] Error:', error)
    return NextResponse.json(
      { error: 'Gagal export daftar hadir', detail: String(error) },
      { status: 500 }
    )
  }
}
