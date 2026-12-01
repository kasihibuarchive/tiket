import { NextRequest, NextResponse } from 'next/server'
import { db, withDbRetry } from '@/lib/db'
import { logActivity } from '@/lib/activity-log'
import { createSeatBackup, ensureSeatBackupTable } from '@/lib/seat-backup'

// ─── GET: list backups for this event (newest first, without snapshot payload) ───
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    await ensureSeatBackupTable()

    const [backups, currentSeatCount] = await withDbRetry(() =>
      Promise.all([
        db.seatBackup.findMany({
          where: { eventId: id },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            reason: true,
            label: true,
            seatCount: true,
            createdAt: true,
          },
          take: 30,
        }),
        db.seat.count({ where: { eventId: id } }),
      ])
    )

    return NextResponse.json({ backups, currentSeatCount })
  } catch (error) {
    console.error('[seat-backups/list] Error:', error)
    return NextResponse.json(
      { error: 'Gagal memuat backup', detail: String(error) },
      { status: 500 }
    )
  }
}

// ─── POST: create a manual backup ────────────────────────────────────────────
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const body = await request.json().catch(() => ({}))
    const label = typeof body?.label === 'string' ? body.label.slice(0, 200) : undefined

    const event = await db.event.findUnique({ where: { id }, select: { id: true, title: true } })
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    const result = await createSeatBackup(id, 'MANUAL', label)

    if (result.skipped) {
      return NextResponse.json({
        message: 'Event belum punya kursi — tidak ada yang perlu di-backup.',
        skipped: true,
      })
    }

    await logActivity(request, 'SEAT_BACKUP', `Backup manual ${result.seatCount} kursi — Event: "${event.title}"`)

    return NextResponse.json({
      message: `Backup dibuat: ${result.seatCount} kursi tersimpan.`,
      backupId: result.id,
      seatCount: result.seatCount,
    })
  } catch (error) {
    console.error('[seat-backups/create] Error:', error)
    return NextResponse.json(
      { error: 'Gagal membuat backup', detail: String(error) },
      { status: 500 }
    )
  }
}
