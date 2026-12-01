import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { logActivity } from '@/lib/activity-log'
import { ensureSeatBackupTable } from '@/lib/seat-backup'

// ─── DELETE: remove one backup ───────────────────────────────────────────────
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; backupId: string }> }
) {
  try {
    const { id, backupId } = await params
    await ensureSeatBackupTable()

    const backup = await db.seatBackup.findUnique({
      where: { id: backupId },
      select: { id: true, eventId: true, seatCount: true, reason: true },
    })
    if (!backup || backup.eventId !== id) {
      return NextResponse.json({ error: 'Backup tidak ditemukan' }, { status: 404 })
    }

    await db.seatBackup.delete({ where: { id: backupId } })
    await logActivity(request, 'SEAT_BACKUP_DELETE', `Hapus backup ${backup.seatCount} kursi (${backup.reason})`)

    return NextResponse.json({ message: 'Backup dihapus.' })
  } catch (error) {
    console.error('[seat-backups/delete] Error:', error)
    return NextResponse.json(
      { error: 'Gagal menghapus backup', detail: String(error) },
      { status: 500 }
    )
  }
}
