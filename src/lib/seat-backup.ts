import { db, withDbRetry } from '@/lib/db'

/**
 * Seat Backup — snapshot status kursi sebelum operasi massal (FTRN#5 safety net).
 *
 * WHY: "Generate Seats" / "Hapus Semua Kursi" / bulk status save menimpa data
 * kursi tanpa jalan balik. Tragedi FTRN#5 (kursi SOLD hilang semua) terjadi
 * karena tidak ada snapshot. Sekarang setiap operasi massal otomatis membuat
 * backup yang bisa di-restore kapan saja dari halaman Seats admin.
 *
 * HOW:
 *  - Snapshot = salinan PENUH kolom scalar tiap Seat (id ASLI dipertahankan).
 *  - Restore = upsert by id → Seat.id tidak berubah, jadi Transaction.seatCodes
 *    dan referensi kursi lain tetap valid setelah restore.
 *  - Tabel dibuat on-demand via CREATE TABLE IF NOT EXISTS (runtime migration,
 *    idempotent — pola yang sama dengan endpoint /api/admin/migrate lama).
 *  - Pruning: maksimum 4 backup per reason, 20 total per event.
 */

const SEAT_SNAPSHOT_SELECT = {
  id: true,
  seatCode: true,
  status: true,
  row: true,
  col: true,
  zoneName: true,
  priceCategoryId: true,
  eventShowDateId: true,
  lockedUntil: true,
  lockedBy: true,
} as const

export type SeatSnapshotRow = {
  id: string
  seatCode: string
  status: string
  row: string
  col: number
  zoneName: string | null
  priceCategoryId: string | null
  eventShowDateId: string | null
  lockedUntil: string | Date | null
  lockedBy: string | null
}

export type SeatBackupReason =
  | 'GENERATE_SEATS'
  | 'SAVE_SEATS'
  | 'DELETE_SEATS'
  | 'FIX_SEATS'
  | 'RESTORE_SEATS'
  | 'MANUAL'

// Human-readable labels (dipakai UI admin)
export const SEAT_BACKUP_REASON_LABELS: Record<string, string> = {
  GENERATE_SEATS: 'Otomatis — sebelum Generate Seats',
  SAVE_SEATS: 'Otomatis — sebelum Simpan Kursi',
  DELETE_SEATS: 'Otomatis — sebelum Hapus Semua Kursi',
  FIX_SEATS: 'Otomatis — sebelum Fix Kursi',
  RESTORE_SEATS: 'Otomatis — sebelum Restore Status',
  MANUAL: 'Manual',
}

// ─── Runtime table migration (idempotent, once per server instance) ────────
let ensureTablePromise: Promise<void> | null = null

export function ensureSeatBackupTable(): Promise<void> {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      await db.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "SeatBackup" (
          "id" TEXT NOT NULL,
          "eventId" TEXT NOT NULL,
          "reason" TEXT NOT NULL,
          "label" TEXT,
          "seatCount" INTEGER NOT NULL,
          "snapshot" JSONB NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "SeatBackup_pkey" PRIMARY KEY ("id")
        );
      `)
      await db.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "SeatBackup_eventId_createdAt_idx" ON "SeatBackup"("eventId", "createdAt");`
      )
      await db.$executeRawUnsafe(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SeatBackup_eventId_fkey') THEN
            ALTER TABLE "SeatBackup" ADD CONSTRAINT "SeatBackup_eventId_fkey"
              FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
          END IF;
        END $$;
      `)
    })()
    ensureTablePromise.catch(() => {
      // Allow retry on next call if the first attempt failed (e.g. cold DB)
      ensureTablePromise = null
    })
  }
  return ensureTablePromise
}

// ─── Pruning: keep ≤4 per reason, ≤20 total per event ──────────────────────
const PER_REASON_CAP = 4
const TOTAL_CAP = 20

async function pruneSeatBackups(eventId: string): Promise<void> {
  const backups = await db.seatBackup.findMany({
    where: { eventId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, reason: true },
  })
  const perReason = new Map<string, number>()
  const toDelete: string[] = []
  for (let i = 0; i < backups.length; i++) {
    const b = backups[i]
    const used = perReason.get(b.reason) || 0
    if (used >= PER_REASON_CAP || i >= TOTAL_CAP) {
      toDelete.push(b.id)
      continue
    }
    perReason.set(b.reason, used + 1)
  }
  if (toDelete.length > 0) {
    await db.seatBackup.deleteMany({ where: { id: { in: toDelete } } })
  }
}

// ─── Create snapshot ────────────────────────────────────────────────────────
export async function createSeatBackup(
  eventId: string,
  reason: SeatBackupReason,
  label?: string
): Promise<{ id: string | null; seatCount: number; skipped: boolean }> {
  await ensureSeatBackupTable()

  const seats = await withDbRetry(() =>
    db.seat.findMany({ where: { eventId }, select: SEAT_SNAPSHOT_SELECT })
  )
  if (seats.length === 0) {
    // Nothing to back up — event has no seats yet (first generate)
    return { id: null, seatCount: 0, skipped: true }
  }

  const rec = await db.seatBackup.create({
    data: {
      eventId,
      reason,
      label: label ?? null,
      seatCount: seats.length,
      snapshot: seats,
    },
  })
  await pruneSeatBackups(eventId)
  return { id: rec.id, seatCount: seats.length, skipped: false }
}

// ─── Restore snapshot ───────────────────────────────────────────────────────
// Upsert by id: existing seats get their scalar fields restored; missing seats
// are re-created with the SAME id (Transaction references stay intact).
// Seats that exist NOW but are NOT in the snapshot are LEFT ALONE (counted).
export async function restoreSeatBackup(
  eventId: string,
  backupId: string
): Promise<{
  total: number
  updated: number
  recreated: number
  extraKept: number
}> {
  await ensureSeatBackupTable()

  const backup = await db.seatBackup.findUnique({ where: { id: backupId } })
  if (!backup || backup.eventId !== eventId) {
    throw new Error('Backup tidak ditemukan untuk event ini')
  }

  const rows = (backup.snapshot as unknown as SeatSnapshotRow[]) || []
  if (rows.length === 0) {
    throw new Error('Backup kosong — tidak ada yang bisa di-restore')
  }

  const existing = await withDbRetry(() =>
    db.seat.findMany({ where: { eventId }, select: { id: true } })
  )
  const existingIds = new Set(existing.map((s) => s.id))

  const toCreate = rows.filter((r) => !existingIds.has(r.id))
  const toUpdate = rows.filter((r) => existingIds.has(r.id))

  // Recreate missing seats with explicit original ids
  if (toCreate.length > 0) {
    await withDbRetry(() =>
      db.seat.createMany({
        data: toCreate.map((r) => ({
          id: r.id,
          eventId,
          seatCode: r.seatCode,
          status: r.status as never, // SeatStatus enum value stored in JSON
          row: r.row,
          col: r.col,
          zoneName: r.zoneName,
          priceCategoryId: r.priceCategoryId,
          eventShowDateId: r.eventShowDateId,
          lockedUntil: r.lockedUntil ? new Date(r.lockedUntil) : null,
          lockedBy: r.lockedBy,
        })),
      })
    )
  }

  // Restore existing seats in chunks (parallel per chunk)
  const CHUNK = 25
  for (let i = 0; i < toUpdate.length; i += CHUNK) {
    const chunk = toUpdate.slice(i, i + CHUNK)
    await Promise.all(
      chunk.map((r) =>
        db.seat.update({
          where: { id: r.id },
          data: {
            seatCode: r.seatCode,
            status: r.status as never,
            row: r.row,
            col: r.col,
            zoneName: r.zoneName,
            priceCategoryId: r.priceCategoryId,
            eventShowDateId: r.eventShowDateId,
            lockedUntil: r.lockedUntil ? new Date(r.lockedUntil) : null,
            lockedBy: r.lockedBy,
          },
        })
      )
    )
  }

  return {
    total: rows.length,
    updated: toUpdate.length,
    recreated: toCreate.length,
    extraKept: Math.max(0, existingIds.size - toUpdate.length),
  }
}
