import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { logActivity } from '@/lib/activity-log'
import { createSeatBackup, restoreSeatBackup } from '@/lib/seat-backup'

// ─── POST: restore seats from a snapshot ─────────────────────────────────────
// Upsert by original seat id — status/kode/posisi/kategori kembali persis
// seperti saat backup dibuat, dan referensi Transaction tetap valid.
// Seats yang ada SEKARANG tapi tidak ada di snapshot TIDAK dihapus (dilaporkan).
// Sebelum restore, kondisi kursi saat ini di-snapshot dulu (RESTORE_SEATS)
// supaya hasil restore sendiri bisa di-undo dari panel Backup.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; backupId: string }> }
) {
  try {
    const { id, backupId } = await params

    const event = await db.event.findUnique({ where: { id }, select: { id: true, title: true } })
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    // FTRN#5 safety net: snapshot the CURRENT state first — makes this
    // restore itself undoable from the same panel.
    await createSeatBackup(id, 'RESTORE_SEATS', 'Sebelum restore dari backup')

    const result = await restoreSeatBackup(id, backupId)

    await logActivity(
      request,
      'SEAT_BACKUP_RESTORE',
      `Restore ${result.total} kursi dari backup (update ${result.updated}, recreate ${result.recreated}) — Event: "${event.title}"`
    )

    return NextResponse.json({
      message:
        `Restore selesai: ${result.updated} kursi dikembalikan, ` +
        `${result.recreated} dibuat ulang.` +
        (result.extraKept > 0 ? ` ${result.extraKept} kursi yang tidak ada di snapshot dibiarkan tetap ada.` : ''),
      ...result,
    })
  } catch (error) {
    console.error('[seat-backups/restore] Error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: msg.startsWith('Backup') || msg.startsWith('Backup kosong') ? msg : 'Gagal restore backup', detail: msg },
      { status: msg.startsWith('Backup') ? 404 : 500 }
    )
  }
}
