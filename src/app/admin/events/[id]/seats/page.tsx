'use client'

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useParams } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import {
  Loader2, Save, Check, X, Lock, Crown, RotateCcw, Trash2, RefreshCw, CalendarDays,
  ImagePlus, Pencil, Plus, Trash2 as TrashIcon, Upload, Zap, Users, LockOpen, Ticket, MinusCircle,
  AlertTriangle, GripVertical, ChevronUp, ChevronDown, History, Undo2,
} from 'lucide-react'
import { StageRenderer, ObjectsOverlay } from '@/lib/stage-renderer'
import { parseLayoutData, type ParsedLayout } from '@/lib/seat-layout'
import { CanvasSeatLayout } from '@/components/canvas-seat-layout'

const CATEGORY_CONFIG: Record<string, { icon: typeof Crown; label: string; defaultColor: string }> = {
  VIP: { icon: Crown, label: 'VIP', defaultColor: '#C8A951' },
  Regular: { icon: Lock, label: 'Regular', defaultColor: '#8B8680' },
  Student: { icon: Crown, label: 'Student', defaultColor: '#7BA7A5' },
}

const SEAT_W = 28
const SEAT_GAP = 3
const LABEL_W = 24 // w-6 = 24px row label area

interface SeatData {
  id: string
  seatCode: string
  status: string
  row: string
  col: number
  priceCategoryId: string | null
  priceCategory: { id: string; name: string; price: number; colorCode: string } | null
  eventShowDateId?: string | null
  zoneName?: string | null
}

interface PriceCategoryData {
  id: string
  name: string
  price: number
  colorCode: string
  applicableDayIds?: string[] | null
  packageType?: string | null
  salesLocked?: boolean
  salesLockReason?: string | null
}

interface ShowDateData {
  id: string
  date: string
  openGate: string | null
  label: string | null
}

interface EventInfo {
  id: string
  title: string
  seatMapId: string | null
  seatType?: string
  seatMapSeatType?: string | null
  showDates?: ShowDateData[]
  layoutImage?: string | null
  gaZoneConfig?: string | null
  eventMode?: string | null
}

interface GaZoneDef {
  name: string
  capacity: number
  price: number
  color: string
  priceCategoryName: string
  notes?: string
}

// ─── GA Zone Management Panel (always shown for GA events) ──
function GaZoneManagementPanel({
  eventId,
  eventInfo,
  gaZonesDef,
  setGaZonesDef,
  layoutImage,
  layoutImagePreview,
  setLayoutImage,
  setLayoutImagePreview,
  isUploading,
  setIsUploading,
  isSavingZones,
  setIsSavingZones,
  isGeneratingFromZones,
  setIsGeneratingFromZones,
  newZone,
  setNewZone,
  priceCategories,
  setPriceCategories,
  fileInputRef,
  existingZoneSummary,
  existingSeatsCount,
  showDates,
  onRefresh,
}: {
  eventId: string
  eventInfo: EventInfo | null
  gaZonesDef: GaZoneDef[]
  setGaZonesDef: React.Dispatch<React.SetStateAction<GaZoneDef[]>>
  layoutImage: string | null
  layoutImagePreview: string | null
  setLayoutImage: React.Dispatch<React.SetStateAction<string | null>>
  setLayoutImagePreview: React.Dispatch<React.SetStateAction<string | null>>
  isUploading: boolean
  setIsUploading: React.Dispatch<React.SetStateAction<boolean>>
  isSavingZones: boolean
  setIsSavingZones: React.Dispatch<React.SetStateAction<boolean>>
  isGeneratingFromZones: boolean
  setIsGeneratingFromZones: React.Dispatch<React.SetStateAction<boolean>>
  newZone: GaZoneDef
  setNewZone: React.Dispatch<React.SetStateAction<GaZoneDef>>
  priceCategories: PriceCategoryData[]
  setPriceCategories: React.Dispatch<React.SetStateAction<PriceCategoryData[]>>
  fileInputRef: React.RefObject<HTMLInputElement | null>
  existingZoneSummary?: Record<string, { total: number; available: number; sold: number; locked: number; invitation: number; unavailable: number }>
  existingSeatsCount?: number
  showDates?: ShowDateData[]
  onRefresh?: () => void
}) {
  const hasExistingSeats = (existingSeatsCount ?? 0) > 0

  // ─── Reservation state ──────────────────────────────────────────────
  const [reserveQty, setReserveQty] = useState<Record<string, number>>({})
  const [isReserving, setIsReserving] = useState<Record<string, boolean>>({})
  const [isReleasing, setIsReleasing] = useState<Record<string, boolean>>({})
  const [isZoneLocking, setIsZoneLocking] = useState<Record<string, boolean>>({})

  // ─── Seat Backup state (FTRN#5 safety net) ────────────────────────────
  const [seatBackups, setSeatBackups] = useState<
    { id: string; reason: string; label?: string | null; seatCount: number; createdAt: string }[]
  >([])
  const [backupsLoaded, setBackupsLoaded] = useState(false)
  const [showBackupPanel, setShowBackupPanel] = useState(false)
  const [isCreatingBackup, setIsCreatingBackup] = useState(false)
  const [restoringBackupId, setRestoringBackupId] = useState<string | null>(null)
  const [isDeletingBackupId, setIsDeletingBackupId] = useState<string | null>(null)

  // Load backup list when the panel mounts
  useEffect(() => {
    fetchBackups()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId])

  // ─── Drag-to-reorder zones state ───────────────────────────────────
  const [draggedZoneIdx, setDraggedZoneIdx] = useState<number | null>(null)
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)

  function handleZoneDragStart(idx: number) {
    setDraggedZoneIdx(idx)
  }
  function handleZoneDragOver(e: React.DragEvent, idx: number) {
    // Allow drop
    e.preventDefault()
    if (dragOverIdx !== idx) setDragOverIdx(idx)
  }
  function handleZoneDrop(targetIdx: number) {
    if (draggedZoneIdx === null || draggedZoneIdx === targetIdx) {
      setDraggedZoneIdx(null)
      setDragOverIdx(null)
      return
    }
    const next = [...gaZonesDef]
    const [moved] = next.splice(draggedZoneIdx, 1)
    next.splice(targetIdx, 0, moved)
    setGaZonesDef(next)
    setDraggedZoneIdx(null)
    setDragOverIdx(null)
  }
  function handleZoneDragEnd() {
    setDraggedZoneIdx(null)
    setDragOverIdx(null)
  }
  // Manual nudge up/down (keyboard-accessible alternative to drag)
  function moveZone(idx: number, dir: -1 | 1) {
    const target = idx + dir
    if (target < 0 || target >= gaZonesDef.length) return
    const next = [...gaZonesDef]
    const [moved] = next.splice(idx, 1)
    next.splice(target, 0, moved)
    setGaZonesDef(next)
  }

  async function handleZoneLock(zoneName: string) {
    if (!confirm(`Kunci zona "${zoneName}"?\nSemua kursi tersedia akan ditutup dari penjualan.`)) return
    setIsZoneLocking(prev => ({ ...prev, [zoneName]: true }))
    try {
      const res = await fetch(`/api/admin/events/${eventId}/zone-lock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zoneName }),
      })
      const data = await res.json()
      if (res.ok) {
        alert(data.message)
        onRefresh?.()
      } else {
        alert(data.error || 'Gagal mengunci zona')
      }
    } catch {
      alert('Gagal mengunci zona')
    } finally {
      setIsZoneLocking(prev => ({ ...prev, [zoneName]: false }))
    }
  }

  async function handleZoneUnlock(zoneName: string) {
    if (!confirm(`Buka kunci zona "${zoneName}"?\nSemua kursi yang ditutup akan tersedia kembali.`)) return
    setIsZoneLocking(prev => ({ ...prev, [zoneName]: true }))
    try {
      const res = await fetch(`/api/admin/events/${eventId}/zone-lock?zoneName=${encodeURIComponent(zoneName)}`, {
        method: 'DELETE',
      })
      const data = await res.json()
      if (res.ok) {
        alert(data.message)
        onRefresh?.()
      } else {
        alert(data.error || 'Gagal membuka zona')
      }
    } catch {
      alert('Gagal membuka zona')
    } finally {
      setIsZoneLocking(prev => ({ ...prev, [zoneName]: false }))
    }
  }
  async function handleReserve(zoneName: string) {
    const qty = reserveQty[zoneName] || 0
    if (qty < 1) {
      alert('Masukkan jumlah slot yang ingin direservasi')
      return
    }
    setIsReserving(prev => ({ ...prev, [zoneName]: true }))
    try {
      const res = await fetch(`/api/admin/events/${eventId}/reserve-invitation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zoneName, quantity: qty }),
      })
      const data = await res.json()
      if (res.ok) {
        alert(data.message)
        setReserveQty(prev => ({ ...prev, [zoneName]: 0 }))
        onRefresh?.()
      } else {
        alert(data.error || 'Gagal reservasi slot undangan')
      }
    } catch {
      alert('Gagal reservasi slot undangan')
    } finally {
      setIsReserving(prev => ({ ...prev, [zoneName]: false }))
    }
  }

  async function handleRelease(zoneName: string) {
    const qty = reserveQty[zoneName] || 0
    if (qty < 1) {
      alert('Masukkan jumlah slot yang ingin dilepas')
      return
    }
    setIsReleasing(prev => ({ ...prev, [zoneName]: true }))
    try {
      const res = await fetch(`/api/admin/events/${eventId}/reserve-invitation?zoneName=${encodeURIComponent(zoneName)}&quantity=${qty}`, {
        method: 'DELETE',
      })
      const data = await res.json()
      if (res.ok) {
        alert(data.message)
        setReserveQty(prev => ({ ...prev, [zoneName]: 0 }))
        onRefresh?.()
      } else {
        alert(data.error || 'Gagal melepas slot undangan')
      }
    } catch {
      alert('Gagal melepas slot undangan')
    } finally {
      setIsReleasing(prev => ({ ...prev, [zoneName]: false }))
    }
  }

  // ─── Helper: find matching PriceCategory for a zone ────────────────
  function findMatchingPC(zone: GaZoneDef): PriceCategoryData | undefined {
    return priceCategories.find(pc =>
      pc.name.toLowerCase() === zone.name.toLowerCase() ||
      pc.name.toLowerCase() === (zone.priceCategoryName || '').toLowerCase()
    )
  }

  // ─── Toggle Kunci Penjualan (sales lock) for a zone's PriceCategory ──
  // Calls the dedicated lock API immediately (no Save needed).
  const [lockLoadingPcId, setLockLoadingPcId] = useState<string | null>(null)
  async function handleToggleSalesLock(zone: GaZoneDef) {
    const pc = findMatchingPC(zone)
    if (!pc) {
      alert('Zona ini belum terhubung ke kategori harga mana pun.\nKlik "Sync dari Kategori" dulu untuk menghubungkan.')
      return
    }
    if (lockLoadingPcId) return // prevent double-click

    const willLock = !pc.salesLocked
    let reason: string | undefined
    if (willLock) {
      const promptResult = window.prompt(
        `Alasan mengunci penjualan "${pc.name}" (opsional, akan ditampilkan ke pembeli):`,
        ''
      )
      if (promptResult === null) return // user clicked Cancel
      reason = promptResult.trim() || undefined
    }

    setLockLoadingPcId(pc.id)
    try {
      const url = `/api/admin/events/${eventId}/price-categories/${pc.id}/lock`
      const res = willLock
        ? await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason }),
          })
        : await fetch(url, { method: 'DELETE' })

      const data = await res.json()
      if (!res.ok) {
        alert(data.error || 'Gagal mengubah status kunci penjualan.')
        return
      }

      // Update local state
      setPriceCategories(prev => prev.map(p =>
        p.id === pc.id
          ? { ...p, salesLocked: willLock, salesLockReason: willLock ? (reason || null) : null }
          : p
      ))
    } catch (err) {
      console.error('Error toggling sales lock:', err)
      alert('Gagal terhubung ke server. Coba lagi.')
    } finally {
      setLockLoadingPcId(null)
    }
  }

  // ─── Restore SOLD/INVITATION seat statuses from transaction history ──
  // Use case: admin klik "Generate Seats" → semua kursi ke-reset ke AVAILABLE.
  // Endpoint ini baca Transaction.seatCodes (JSON) untuk semua transaksi PAID,
  // lalu re-mark kursi yang match jadi SOLD (transaksi reguler) atau
  // INVITATION (transaksi COMP-xxxx = complimentary).
  //
  // Yang bisa di-restore: SOLD, INVITATION (dari transaksi).
  // Yang GA bisa di-restore: Reservasi Undangan manual (tanpa transaksi).
  //
  // Opsi createMissing: kalau ada seatCode di transaksi yang ga ada di tabel
  // Seat (biasanya karena nama zona berubah pas regenerate), auto-create
  // kursi dengan seatCode lama + status SOLD/INVITATION biar data pembeli
  // tetap ke-link di usher seat map.
  const [isRestoringSeats, setIsRestoringSeats] = useState(false)
  async function handleRestoreSeats() {
    if (!confirm(
      'Restore Status Kursi?\n\n' +
      'Fungsi: baca semua transaksi PAID untuk event ini, lalu mark kursi yang match jadi SOLD / INVITATION.\n\n' +
      'Gunakan kalau habis "Generate Seats" lalu status kursi ke-reset semua jadi AVAILABLE.\n\n' +
      'Catatan:\n' +
      '• Hanya update kursi yang saat ini AVAILABLE (ga akan overwrite kursi LOCKED_TEMPORARY/UNAVAILABLE)\n' +
      '• Reservasi Undangan manual (tanpa transaksi) TIDAK bisa di-restore — harus input ulang manual\n' +
      '• Akan jalan dry-run dulu buat preview sebelum eksekusi'
    )) return

    setIsRestoringSeats(true)
    try {
      // ── Step 1: dry-run preview (without createMissing) ────────
      const dryRes = await fetch(`/api/admin/events/${eventId}/restore-seats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun: true }),
      })
      const dryData = await dryRes.json()
      if (!dryRes.ok) {
        alert(dryData.error || 'Gagal cek restore')
        return
      }

      const s = dryData.summary
      const orphanPreview = (dryData.orphanSamples || []).slice(0, 5).join('\n  ')

      // ── Step 2: if there are orphans, ask admin whether to auto-create ──
      let useCreateMissing = false
      if (s.orphanCodes > 0) {
        const orphanMsg =
          `⚠️ DITEMUKAN ${s.orphanCodes} ORPHAN\n\n` +
          `Ada ${s.orphanCodes} seatCode di transaksi yang TIDAK ada di tabel Seat.\n` +
          `Biasanya karena nama zona berubah pas regenerate.\n\n` +
          `Sample orphan:\n  ${orphanPreview}\n\n` +
          `Pilihan:\n` +
          `  • OK → AUTO-CREATE kursi dengan seatCode lama + status SOLD/INVITATION\n` +
          `        (RECOMMENDED — data pembeli tetap ke-link di usher map)\n` +
          `  • Cancel → skip orphan (hanya restore kursi yang match)\n\n` +
          `Lanjut dengan auto-create?`
        useCreateMissing = confirm(orphanMsg)
      }

      // ── Step 3: confirm sebelum eksekusi ──────────────────────
      const confirmMsg =
        `🔍 FINAL CONFIRMATION\n\n` +
        `Total transaksi PAID: ${s.totalTransactions}\n` +
        `Total seatCodes di transaksi: ${s.totalCodesInTransactions}\n` +
        `Kursi di DB: ${s.seatsInDb}\n\n` +
        `Akan dieksekusi:\n` +
        `  • ${s.willMarkSold} kursi → SOLD (mark existing)\n` +
        `  • ${s.willMarkInvitation} kursi → INVITATION (mark existing)\n` +
        (useCreateMissing
          ? `  • ${s.orphanCodes} kursi → AUTO-CREATE dengan seatCode lama\n`
          : `  • ${s.orphanCodes} orphan → SKIP\n`) +
        `  • ${s.alreadyCorrect} kursi sudah benar (skip)\n\n` +
        `Lanjut eksekusi?`
      if (!confirm(confirmMsg)) return

      // ── Step 4: real run ───────────────────────────────────────
      const res = await fetch(`/api/admin/events/${eventId}/restore-seats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun: false, createMissing: useCreateMissing }),
      })
      const data = await res.json()
      if (res.ok) {
        const r = data.summary
        alert(
          `${data.message}\n\n` +
          `Detail:\n` +
          `• SOLD mark: ${r.soldUpdated} kursi\n` +
          `• INVITATION mark: ${r.invitationUpdated} kursi\n` +
          (useCreateMissing
            ? `• SOLD create: ${r.soldCreated} kursi (seatCode lama)\n` +
              `• INVITATION create: ${r.invitationCreated} kursi (seatCode lama)\n`
            : '') +
          `• Sudah benar (skip): ${r.alreadyCorrect}\n` +
          `• Orphan tersisa: ${r.orphanCodes}`
        )
        onRefresh?.()
      } else {
        alert(data.error || 'Gagal restore kursi')
      }
    } catch (err) {
      console.error('Error restoring seats:', err)
      alert('Gagal terhubung ke server. Coba lagi.')
    } finally {
      setIsRestoringSeats(false)
    }
  }

  // ─── Seat Backup handlers (FTRN#5 safety net) ──────────────────────────
  const backupReasonLabels: Record<string, string> = {
    GENERATE_SEATS: 'Otomatis — sebelum Generate Seats',
    SAVE_SEATS: 'Otomatis — sebelum Simpan Kursi',
    DELETE_SEATS: 'Otomatis — sebelum Hapus Semua Kursi',
    FIX_SEATS: 'Otomatis — sebelum Fix Kursi',
    RESTORE_SEATS: 'Otomatis — sebelum Restore Status',
    MANUAL: 'Manual',
  }

  async function fetchBackups() {
    try {
      const res = await fetch(`/api/admin/events/${eventId}/seat-backups`)
      if (!res.ok) return
      const data = await res.json()
      setSeatBackups(data.backups || [])
      setBackupsLoaded(true)
    } catch { /* panel tetap menampilkan state terakhir */ }
  }

  async function handleCreateBackup() {
    const label = prompt('Label backup (opsional) — mis. "Sebelum re-layout zona festival"')
    if (label === null) return
    setIsCreatingBackup(true)
    try {
      const res = await fetch(`/api/admin/events/${eventId}/seat-backups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: label || undefined }),
      })
      const data = await res.json().catch(() => ({}))
      alert(data.message || (res.ok ? 'Backup dibuat' : data.error || 'Gagal membuat backup'))
      await fetchBackups()
    } catch {
      alert('Gagal membuat backup')
    } finally {
      setIsCreatingBackup(false)
    }
  }

  async function handleRestoreBackup(b: { id: string; createdAt: string; seatCount: number }) {
    const ok = confirm(
      'Restore Status Kursi dari Backup?\n\n' +
        `Backup: ${new Date(b.createdAt).toLocaleString('id-ID')}\n` +
        `Jumlah kursi di backup: ${b.seatCount}\n\n` +
        'Semua kursi di backup dikembalikan ke status/kode/posisi/kategori saat itu.\n' +
        'Kursi yang ada sekarang tapi tidak ada di backup TIDAK dihapus.\n' +
        '(Kondisi kursi saat ini di-snapshot otomatis dulu, jadi hasil restore juga bisa di-undo.)\n\n' +
        'Lanjutkan?'
    )
    if (!ok) return
    setRestoringBackupId(b.id)
    try {
      const res = await fetch(`/api/admin/events/${eventId}/seat-backups/${b.id}/restore`, {
        method: 'POST',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        alert(data.error || 'Gagal restore backup')
        return
      }
      alert(data.message || 'Restore selesai')
      // Seats just changed server-side — full reload keeps every panel in sync
      // (same pattern as zone ops above, which all use onRefresh?.())
      onRefresh?.()
      await fetchBackups()
    } catch {
      alert('Gagal restore backup')
    } finally {
      setRestoringBackupId(null)
    }
  }

  async function handleDeleteBackup(b: { id: string; createdAt: string; seatCount: number }) {
    if (!confirm(`Hapus backup ${new Date(b.createdAt).toLocaleString('id-ID')} (${b.seatCount} kursi)?`)) return
    setIsDeletingBackupId(b.id)
    try {
      const res = await fetch(`/api/admin/events/${eventId}/seat-backups/${b.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        alert(data.error || 'Gagal menghapus backup')
        return
      }
      await fetchBackups()
    } catch {
      alert('Gagal menghapus backup')
    } finally {
      setIsDeletingBackupId(null)
    }
  }

  // ─── Edit harga paket (PriceCategory) inline ────────────────────────
  // Saves via PUT /api/admin/events/:id with the FULL priceCategories array
  // (PUT matches by name; sending all categories prevents the "delete removed
  // categories" step from dropping packages that aren't in the payload).
  const [savingPriceForZone, setSavingPriceForZone] = useState<Record<string, boolean>>({})
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({})
  async function handleUpdatePrice(zone: GaZoneDef, raw: string) {
    const pc = findMatchingPC(zone)
    if (!pc) {
      alert('Zona ini belum terhubung ke kategori harga mana pun.\nKlik "Sync dari Kategori" dulu untuk menghubungkan.')
      return
    }
    const cleaned = raw.replace(/[^0-9]/g, '')
    const newPrice = Number(cleaned)
    if (!cleaned || Number.isNaN(newPrice) || newPrice < 0 || newPrice === pc.price) {
      // Clear draft (revert to current price display)
      setPriceDrafts(prev => { const n = { ...prev }; delete n[zone.name]; return n })
      return
    }

    setSavingPriceForZone(prev => ({ ...prev, [zone.name]: true }))
    const prevPrice = pc.price
    // Optimistic update
    setPriceCategories(prev => prev.map(p => (p.id === pc.id ? { ...p, price: newPrice } : p)))
    try {
      const payload = priceCategories.map(p =>
        p.id === pc.id
          ? {
              name: p.name,
              price: newPrice,
              colorCode: p.colorCode,
              ...(p.packageType !== undefined ? { packageType: p.packageType } : {}),
              ...(p.applicableDayIds !== undefined
                ? { applicableDayIds: p.applicableDayIds ? JSON.stringify(p.applicableDayIds) : null }
                : {}),
            }
          : {
              name: p.name,
              price: p.price,
              colorCode: p.colorCode,
              ...(p.packageType !== undefined ? { packageType: p.packageType } : {}),
              ...(p.applicableDayIds !== undefined
                ? { applicableDayIds: p.applicableDayIds ? JSON.stringify(p.applicableDayIds) : null }
                : {}),
            }
      )
      const res = await fetch(`/api/admin/events/${eventId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priceCategories: payload }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        alert(data.error || 'Gagal menyimpan harga')
        setPriceCategories(prev => prev.map(p => (p.id === pc.id ? { ...p, price: prevPrice } : p)))
      }
    } catch {
      alert('Gagal menyimpan harga')
      setPriceCategories(prev => prev.map(p => (p.id === pc.id ? { ...p, price: prevPrice } : p)))
    } finally {
      setSavingPriceForZone(prev => ({ ...prev, [zone.name]: false }))
      setPriceDrafts(prev => { const n = { ...prev }; delete n[zone.name]; return n })
    }
  }

  // ─── Toggle applicable day for a zone's PriceCategory ──────────────
  // dayId === null  → set to FULL pass (applicableDayIds = null, valid all days)
  // dayId === string → toggle that day in/out of applicableDayIds
  const [savingDayForZone, setSavingDayForZone] = useState<Record<string, boolean>>({})
  async function handleToggleDay(zone: GaZoneDef, dayId: string | null) {
    const pc = findMatchingPC(zone)
    if (!pc) {
      alert('Zona ini belum terhubung ke kategori harga mana pun.\nKlik "Sync dari Kategori" dulu untuk menghubungkan.')
      return
    }

    const current = pc.applicableDayIds || null
    let next: string[] | null
    if (dayId === null) {
      // "Semua Hari (FULL)" button
      next = null
    } else {
      const arr = current || []
      next = arr.includes(dayId)
        ? arr.filter(id => id !== dayId)
        : [...arr, dayId]
      // Don't allow zero days — fall back to FULL
      if (next.length === 0) next = null
    }

    // Skip if no change
    if (
      (next === null && current === null) ||
      (next && current && next.length === current.length && next.every(id => current.includes(id)))
    ) return

    // Derive packageType from applicableDayIds
    let packageType: string | null = null
    if (next === null) packageType = 'FULL'
    else if (next.length === 1) packageType = 'SINGLE'
    else if (next.length >= 2) packageType = 'MULTI'

    // Optimistic update
    const prevValue = pc.applicableDayIds
    setPriceCategories(prev => prev.map(p =>
      p.id === pc.id ? { ...p, applicableDayIds: next, packageType } : p
    ))
    setSavingDayForZone(prev => ({ ...prev, [zone.name]: true }))
    try {
      const res = await fetch(`/api/admin/events/${eventId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          priceCategories: [{
            name: pc.name,
            price: pc.price,
            colorCode: pc.colorCode,
            packageType,
            applicableDayIds: next === null ? null : JSON.stringify(next),
          }],
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        alert(data.error || 'Gagal menyimpan hari berlaku')
        // Revert
        setPriceCategories(prev => prev.map(p =>
          p.id === pc.id ? { ...p, applicableDayIds: prevValue } : p
        ))
      }
      // Success: optimistic update already applied, no refetch needed
    } catch {
      alert('Gagal menyimpan hari berlaku')
      setPriceCategories(prev => prev.map(p =>
        p.id === pc.id ? { ...p, applicableDayIds: prevValue } : p
      ))
    } finally {
      setSavingDayForZone(prev => ({ ...prev, [zone.name]: false }))
    }
  }

  // ─── Image upload handler ───────────────────────────────────────────
  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    // Check file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      alert('Ukuran file maksimal 5MB')
      return
    }

    const reader = new FileReader()
    reader.onload = async (ev) => {
      const base64 = ev.target?.result as string
      setLayoutImagePreview(base64)

      setIsUploading(true)
      try {
        const res = await fetch(`/api/admin/events/${eventId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ layoutImage: base64 }),
        })
        if (res.ok) {
          setLayoutImage(base64)
        } else {
          alert('Gagal mengupload gambar')
          setLayoutImagePreview(layoutImage)
        }
      } catch {
        alert('Gagal mengupload gambar')
        setLayoutImagePreview(layoutImage)
      } finally {
        setIsUploading(false)
      }
    }
    reader.readAsDataURL(file)
  }

  async function handleRemoveImage() {
    setIsUploading(true)
    try {
      const res = await fetch(`/api/admin/events/${eventId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ layoutImage: null }),
      })
      if (res.ok) {
        setLayoutImage(null)
        setLayoutImagePreview(null)
      } else {
        alert('Gagal menghapus gambar')
      }
    } catch {
      alert('Gagal menghapus gambar')
    } finally {
      setIsUploading(false)
    }
  }

  // ─── Zone management handlers ───────────────────────────────────────
  function handleAddZone() {
    if (!newZone.name.trim()) {
      alert('Nama zona wajib diisi')
      return
    }
    if (newZone.capacity <= 0) {
      alert('Kapasitas harus lebih dari 0')
      return
    }
    if (gaZonesDef.some(z => z.name.toLowerCase() === newZone.name.trim().toLowerCase())) {
      alert('Nama zona sudah digunakan')
      return
    }
    setGaZonesDef([...gaZonesDef, { ...newZone, name: newZone.name.trim() }])
    setNewZone({ name: '', capacity: 100, price: 0, color: '#22c55e', priceCategoryName: '', notes: '' })
  }

  function handleRemoveZone(index: number) {
    setGaZonesDef(gaZonesDef.filter((_, i) => i !== index))
  }

  // ─── Sync zones from price categories ───────────────────────────────
  // Rebuilds gaZonesDef from current priceCategories. Preserves notes &
  // capacity for zones that already exist (matched by name).
  function handleSyncFromCategories() {
    if (priceCategories.length === 0) {
      alert('Belum ada kategori harga di event ini. Tambahkan kategori di halaman Events terlebih dahulu.')
      return
    }
    const confirmMsg = `Sync zona dari ${priceCategories.length} kategori harga?\n\n` +
      `• Zona yang sudah ada: harga & warna diperbarui, KAPASITAS DIPERTAHANKAN sesuai adjust lo\n` +
      `• Zona baru: dibuat dengan kapasitas default 100 (bisa di-adjust setelah sync)\n` +
      `• Zona yang gak match kategori mana pun: tetap dipertahankan\n\n` +
      `Kategori:\n${priceCategories.map(pc => `• ${pc.name} — Rp ${pc.price.toLocaleString('id-ID')}`).join('\n')}`
    if (!confirm(confirmMsg)) return

    const next: GaZoneDef[] = []
    const usedZoneNames = new Set<string>()

    // 1. For each price category, ensure a matching zone exists
    for (const pc of priceCategories) {
      const existing = gaZonesDef.find(z =>
        z.name.toLowerCase() === pc.name.toLowerCase() ||
        (z.priceCategoryName || '').toLowerCase() === pc.name.toLowerCase()
      )
      next.push({
        name: pc.name,
        capacity: existing?.capacity ?? 100,
        price: pc.price,
        color: pc.colorCode,
        priceCategoryName: pc.name,
        notes: existing?.notes || '',
      })
      usedZoneNames.add(pc.name.toLowerCase())
    }

    // 2. Keep zones that don't match any price category (admin-added custom zones)
    for (const z of gaZonesDef) {
      const matched = priceCategories.some(pc =>
        pc.name.toLowerCase() === z.name.toLowerCase() ||
        pc.name.toLowerCase() === (z.priceCategoryName || '').toLowerCase()
      )
      if (!matched) next.push(z)
    }

    setGaZonesDef(next)
    alert(`✓ Synced ${priceCategories.length} zona dari kategori harga. Klik "Simpan Zona" untuk menyimpan.`)
  }

  async function handleSaveZones() {
    setIsSavingZones(true)
    try {
      const res = await fetch(`/api/admin/events/${eventId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gaZoneConfig: JSON.stringify(gaZonesDef) }),
      })
      if (res.ok) {
        alert('Zona berhasil disimpan!')
      } else {
        alert('Gagal menyimpan zona')
      }
    } catch {
      alert('Gagal menyimpan zona')
    } finally {
      setIsSavingZones(false)
    }
  }

  async function handleGenerateSeats() {
    if (gaZonesDef.length === 0) {
      alert('Tambahkan minimal 1 zona terlebih dahulu')
      return
    }
    const totalCapacity = gaZonesDef.reduce((sum, z) => sum + z.capacity, 0)

    let confirmMsg = `Generate ${totalCapacity} kursi dari ${gaZonesDef.length} zona?\n\nZona:\n${gaZonesDef.map(z => `• ${z.name}: ${z.capacity} kursi`).join('\n')}`

    // Warn if seats already exist
    if (hasExistingSeats) {
      confirmMsg = `⚠️ PERHATIAN!\nEvent ini sudah punya ${existingSeatsCount} kursi.\n\nKursi lama akan DIHAPUS dan diganti dengan yang baru.\n\n${confirmMsg}\n\nYAKIN ingin melanjutkan?`
    }

    const confirmed = confirm(confirmMsg)
    if (!confirmed) return

    // Save zones first, then generate
    setIsSavingZones(true)
    try {
      const saveRes = await fetch(`/api/admin/events/${eventId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gaZoneConfig: JSON.stringify(gaZonesDef) }),
      })
      if (!saveRes.ok) {
        alert('Gagal menyimpan zona')
        return
      }
    } catch {
      alert('Gagal menyimpan zona')
      return
    } finally {
      setIsSavingZones(false)
    }

    setIsGeneratingFromZones(true)
    try {
      const res = await fetch(`/api/admin/events/${eventId}/generate-seats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ useGaZoneConfig: true }),
      })
      if (res.ok) {
        const data = await res.json()
        alert(data.message)
        // Reload to show generated seats
        window.location.reload()
      } else {
        const data = await res.json()
        alert(data.error || 'Gagal generate kursi')
      }
    } catch {
      alert('Gagal generate kursi')
    } finally {
      setIsGeneratingFromZones(false)
    }
  }

  const totalCapacity = gaZonesDef.reduce((sum, z) => sum + z.capacity, 0)

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="font-serif text-2xl font-bold text-charcoal">GA Zone Setup</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {eventInfo?.title && <span className="font-medium">{eventInfo.title}</span>}
          {' — Konfigurasi zona General Admission'}
        </p>
      </div>

      {/* 1. Layout Image Upload */}
      <Card className="border-gold/20">
        <CardContent className="p-6">
          <div className="flex items-center gap-2 mb-4">
            <ImagePlus className="w-4 h-4 text-gold" />
            <h2 className="font-serif text-lg font-semibold text-charcoal">Layout Image</h2>
            <span className="text-xs text-muted-foreground">(Opsional)</span>
          </div>

          {(layoutImagePreview || layoutImage) ? (
            <div className="space-y-3">
              <div className="relative rounded-lg overflow-hidden border border-border/50 bg-gray-50">
                <img
                  src={layoutImagePreview || layoutImage || ''}
                  alt="Layout"
                  className="max-h-64 w-full object-contain"
                />
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploading}
                >
                  <Upload className="w-3.5 h-3.5 mr-1.5" />
                  Ganti Gambar
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleRemoveImage}
                  disabled={isUploading}
                  className="text-red-500 border-red-200 hover:bg-red-50"
                >
                  <TrashIcon className="w-3.5 h-3.5 mr-1.5" />
                  Hapus Gambar
                </Button>
                {isUploading && <Loader2 className="w-4 h-4 text-muted-foreground animate-spin" />}
              </div>
            </div>
          ) : (
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-border/60 rounded-lg p-8 text-center cursor-pointer hover:border-gold/40 hover:bg-gold/5 transition-all"
            >
              <Upload className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
              <p className="text-sm text-muted-foreground">
                Klik untuk upload gambar layout venue
              </p>
              <p className="text-xs text-muted-foreground/50 mt-1">
                PNG, JPG, SVG — Maks. 5MB
              </p>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleImageUpload}
          />
        </CardContent>
      </Card>

      {/* 1.5. Kunci Penjualan Paket — Preview all price categories with lock toggles.
            Independent of seat generation. Admins can lock/unlock any package here
            without needing to regenerate seats. This is the "preview" panel. */}
      {priceCategories.length > 0 && (
        <Card className="border-amber-300/40">
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-600" />
                <h2 className="font-serif text-lg font-semibold text-charcoal">Kunci Penjualan Paket</h2>
                <Badge variant="secondary" className="text-xs bg-amber-50 text-amber-700">
                  {priceCategories.filter(pc => pc.salesLocked).length}/{priceCategories.length} dikunci
                </Badge>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground mb-3">
              Soft-lock blokir pembelian tiket di checkout tanpa menghapus kursi yang sudah kegenerate. Aman toggle kapan saja — tidak perlu regenerate.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {priceCategories.map(pc => {
                const isLocked = !!pc.salesLocked
                const isLoading = lockLoadingPcId === pc.id
                return (
                  <div
                    key={pc.id}
                    className={cn(
                      "rounded-lg border p-2.5 flex items-center gap-2",
                      isLocked
                        ? "border-red-300 bg-red-50/40"
                        : "border-border/50 bg-white"
                    )}
                  >
                    <div
                      className="w-3 h-3 rounded-sm shrink-0"
                      style={{ backgroundColor: pc.colorCode || '#ccc' }}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-charcoal truncate" title={pc.name}>
                        {pc.name}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        Rp {pc.price.toLocaleString('id-ID')}
                        {isLocked && (
                          <span className="ml-1 text-red-600">· {pc.salesLockReason || 'Dikunci'}</span>
                        )}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isLoading}
                      onClick={() => {
                        // Find matching zone or use a synthetic zone with priceCategoryName
                        const matchingZone = gaZonesDef.find(z =>
                          z.name.toLowerCase() === pc.name.toLowerCase() ||
                          (z.priceCategoryName || '').toLowerCase() === pc.name.toLowerCase()
                        )
                        const zone = matchingZone || { name: pc.name, priceCategoryName: pc.name } as GaZoneDef
                        handleToggleSalesLock(zone)
                      }}
                      className={cn(
                        "h-7 text-[10px] px-2 shrink-0",
                        isLocked
                          ? "bg-red-50 border-red-300 text-red-700 hover:bg-red-100"
                          : "bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100"
                      )}
                    >
                      {isLoading ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : isLocked ? (
                        <Lock className="w-3 h-3 mr-0.5" />
                      ) : (
                        <LockOpen className="w-3 h-3 mr-0.5" />
                      )}
                      {isLocked ? 'Buka' : 'Kunci'}
                    </Button>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 2. Manual Zone Definition */}
      <Card className="border-gold/20">
        <CardContent className="p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-gold" />
              <h2 className="font-serif text-lg font-semibold text-charcoal">Definisi Zona</h2>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={handleSyncFromCategories}
                disabled={isSavingZones || priceCategories.length === 0}
                className="border-emerald-400 text-emerald-700 hover:bg-emerald-50 text-xs"
                title="Auto-generate zona dari kategori harga yang ada di event"
              >
                <RefreshCw className="w-3 h-3 mr-1.5" />
                Sync dari Kategori
              </Button>
              <Button
                size="sm"
                onClick={handleSaveZones}
                disabled={isSavingZones || gaZonesDef.length === 0}
                className="bg-gold hover:bg-gold/90 text-charcoal font-semibold text-xs"
              >
                {isSavingZones ? (
                  <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
                ) : (
                  <Save className="w-3 h-3 mr-1.5" />
                )}
                Simpan Zona
              </Button>
            </div>
          </div>

          {/* Auto-synced indicator */}
          {gaZonesDef.length > 0 && priceCategories.length > 0 && (
            <div className="mb-3 text-[11px] text-muted-foreground bg-emerald-50/50 border border-emerald-200/50 rounded px-3 py-1.5 flex items-center gap-1.5">
              <Ticket className="w-3 h-3 text-emerald-600" />
              <span>
                <span className="font-medium text-emerald-700">{priceCategories.length} kategori harga</span> terdeteksi.
                Klik <span className="font-medium">Sync dari Kategori</span> untuk memperbarui zona mengikuti perubahan kategori harga di halaman Events.
              </span>
            </div>
          )}

          {/* Existing zones — drag-to-reorder. Order here = order shown in guest view. */}
          {gaZonesDef.length > 0 && (
            <div className="space-y-2 mb-4 max-h-96 overflow-y-auto pr-2 -mr-2 thin-scrollbar">
              {gaZonesDef.map((zone, idx) => (
                <div
                  key={idx}
                  draggable
                  onDragStart={() => handleZoneDragStart(idx)}
                  onDragOver={(e) => handleZoneDragOver(e, idx)}
                  onDrop={() => handleZoneDrop(idx)}
                  onDragEnd={handleZoneDragEnd}
                  className={cn(
                    "p-3 rounded-lg border bg-white transition-all",
                    draggedZoneIdx === idx
                      ? "border-gold opacity-50 shadow-lg"
                      : "border-border/50",
                    dragOverIdx === idx && draggedZoneIdx !== idx
                      && "border-t-gold border-t-2 -mt-1 pt-3"
                  )}
                >
                  <div className="flex items-center gap-3">
                    {/* Drag handle */}
                    <div
                      className="cursor-grab active:cursor-grabbing text-muted-foreground/60 hover:text-charcoal shrink-0 flex flex-col items-center"
                      title="Drag untuk reorder urutan zona (mempengaruhi tampilan guest)"
                    >
                      <GripVertical className="w-4 h-4" />
                    </div>
                    <div
                      className="w-4 h-4 rounded-sm shrink-0"
                      style={{ backgroundColor: zone.color }}
                    />
                    <div className="flex-1 min-w-0">
                      <span className="font-medium text-sm text-charcoal">{zone.name}</span>
                      {zone.priceCategoryName && (
                        <Badge variant="secondary" className="text-[10px] ml-2">
                          {zone.priceCategoryName}
                        </Badge>
                      )}
                      <span className="text-[9px] text-muted-foreground/60 ml-2">
                        posisi {idx + 1}
                      </span>
                    </div>

                    {/* Reorder arrows — keyboard-accessible alternative */}
                    <div className="flex flex-col gap-0.5" title="Naik/Turun urutan zona">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => moveZone(idx, -1)}
                        disabled={idx === 0}
                        className="h-5 w-7 p-0 text-muted-foreground hover:text-charcoal"
                      >
                        <ChevronUp className="w-3 h-3" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => moveZone(idx, 1)}
                        disabled={idx === gaZonesDef.length - 1}
                        className="h-5 w-7 p-0 text-muted-foreground hover:text-charcoal"
                      >
                        <ChevronDown className="w-3 h-3" />
                      </Button>
                    </div>

                    {/* Inline capacity editor — adjustable after sync */}
                    <div className="flex items-center gap-1.5" title="Adjust kapasitas zona ini">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          const updated = [...gaZonesDef]
                          const newCap = Math.max(1, (zone.capacity || 1) - 10)
                          updated[idx] = { ...updated[idx], capacity: newCap }
                          setGaZonesDef(updated)
                        }}
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-charcoal"
                        title="Kurangi 10"
                      >
                        <MinusCircle className="w-3.5 h-3.5" />
                      </Button>
                      <input
                        type="number"
                        min={1}
                        value={zone.capacity}
                        onChange={(e) => {
                          const updated = [...gaZonesDef]
                          const val = Math.max(1, parseInt(e.target.value) || 1)
                          updated[idx] = { ...updated[idx], capacity: val }
                          setGaZonesDef(updated)
                        }}
                        className="w-16 h-7 px-2 text-xs text-center rounded border border-border/50 bg-white focus:outline-none focus:ring-1 focus:ring-gold/30 focus:border-gold/50"
                      />
                      <span className="text-xs text-muted-foreground mr-1">kursi</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          const updated = [...gaZonesDef]
                          const newCap = (zone.capacity || 0) + 10
                          updated[idx] = { ...updated[idx], capacity: newCap }
                          setGaZonesDef(updated)
                        }}
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-charcoal"
                        title="Tambah 10"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </Button>
                    </div>

                    {/* Harga — editable inline, auto-save ke PriceCategory */}
                    {(() => {
                      const isSavingPrice = !!savingPriceForZone[zone.name]
                      const draft = priceDrafts[zone.name]
                      const linkedPc = findMatchingPC(zone)
                      const displayPrice = linkedPc ? linkedPc.price : zone.price
                      return (
                        <div className="flex items-center gap-1 min-w-[120px] justify-end">
                          {isSavingPrice && <Loader2 className="w-3 h-3 animate-spin text-gold shrink-0" />}
                          <span className="text-xs text-muted-foreground">Rp</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={draft !== undefined ? draft : displayPrice.toLocaleString('id-ID')}
                            onChange={(e) => setPriceDrafts(prev => ({ ...prev, [zone.name]: e.target.value }))}
                            onBlur={(e) => handleUpdatePrice(zone, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                            }}
                            className="w-24 h-7 px-2 text-xs font-medium text-charcoal text-right rounded border border-border/50 bg-white focus:outline-none focus:ring-1 focus:ring-gold/30 focus:border-gold/50"
                            title="Klik untuk edit harga — auto-save saat Enter/klik di luar"
                            placeholder="0"
                          />
                        </div>
                      )
                    })()}
                    {/* Kunci Penjualan toggle — ALWAYS visible.
                        If no matching PriceCategory is found, button is shown in
                        'unlinked' state and prompts admin to Sync dari Kategori first. */}
                    {(() => {
                      const pc = findMatchingPC(zone)
                      const isLocked = !!(pc && pc.salesLocked)
                      const isLoading = pc ? lockLoadingPcId === pc.id : false
                      if (!pc) {
                        return (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              alert('Zona ini belum terhubung ke kategori harga mana pun.\n\nKlik tombol "Sync dari Kategori" di atas dulu untuk menghubungkan, lalu tombol Kunci Penjualan akan aktif.')
                            }}
                            className="h-7 px-2 text-[11px] shrink-0 text-muted-foreground/50 hover:bg-gray-50 border border-dashed border-border/40"
                            title="Zona belum terhubung ke kategori harga. Klik Sync dari Kategori dulu."
                          >
                            <LockOpen className="w-3.5 h-3.5" />
                            <span className="ml-1">Belum Link</span>
                          </Button>
                        )
                      }
                      return (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleToggleSalesLock(zone)}
                          disabled={isLoading}
                          className={cn(
                            "h-7 px-2 text-[11px] shrink-0",
                            isLocked
                              ? "text-red-600 hover:bg-red-50 border border-red-300 bg-red-50/50"
                              : "text-muted-foreground hover:bg-amber-50 hover:text-amber-700 border border-border/40"
                          )}
                          title={isLocked ? `Tiket dikunci${pc.salesLockReason ? `: ${pc.salesLockReason}` : ''}` : 'Kunci penjualan paket ini'}
                        >
                          {isLoading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : isLocked ? (
                            <Lock className="w-3.5 h-3.5" />
                          ) : (
                            <LockOpen className="w-3.5 h-3.5" />
                          )}
                          <span className="ml-1">{isLocked ? 'Dikunci' : 'Kunci'}</span>
                        </Button>
                      )
                    })()}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemoveZone(idx)}
                      className="text-red-400 hover:text-red-600 h-7 w-7 p-0"
                    >
                      <TrashIcon className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                  {/* Notes inline edit */}
                  <div className="mt-2 ml-7">
                    <input
                      type="text"
                      value={zone.notes || ''}
                      onChange={(e) => {
                        const updated = [...gaZonesDef]
                        updated[idx] = { ...updated[idx], notes: e.target.value }
                        setGaZonesDef(updated)
                      }}
                      placeholder="Catatan zona (muncul di halaman pembelian)..."
                      className="w-full h-7 px-2 text-xs rounded border border-border/50 bg-gray-50/50 focus:outline-none focus:ring-1 focus:ring-gold/30 focus:border-gold/50"
                    />
                  </div>

                  {/* Applicable Days picker — only for multi-day events with matching PriceCategory */}
                  {showDates && showDates.length > 1 && (() => {
                    const pc = findMatchingPC(zone)
                    if (!pc) return null
                    const selected = pc.applicableDayIds || null
                    const isFull = selected === null
                    const isSaving = savingDayForZone[zone.name]
                    return (
                      <div className="mt-2 ml-7 flex items-start gap-1.5 flex-wrap">
                        <span className="text-[10px] text-muted-foreground mt-1 shrink-0">
                          Hari berlaku:
                        </span>
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => handleToggleDay(zone, null)}
                          className={cn(
                            "text-[10px] px-2 py-0.5 rounded-full border transition-all flex items-center gap-1",
                            isFull
                              ? "bg-emerald-500 border-emerald-500 text-white font-medium"
                              : "bg-white border-border/50 text-muted-foreground hover:border-emerald-300 hover:text-emerald-700"
                          )}
                          title="Tiket kategori ini berlaku untuk semua hari pertunjukan"
                        >
                          {isFull && <Check className="w-2.5 h-2.5" />}
                          Semua Hari (FULL)
                        </button>
                        {showDates.map(sd => {
                          const isSelected = selected?.includes(sd.id) || false
                          const dayLabel = sd.label || `Hari ${showDates.indexOf(sd) + 1}`
                          const dateLabel = sd.date
                            ? new Date(sd.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
                            : ''
                          return (
                            <button
                              key={sd.id}
                              type="button"
                              disabled={isSaving}
                              onClick={() => handleToggleDay(zone, sd.id)}
                              className={cn(
                                "text-[10px] px-2 py-0.5 rounded-full border transition-all flex items-center gap-1",
                                isSelected
                                  ? "bg-gold border-gold text-white font-medium"
                                  : "bg-white border-border/50 text-muted-foreground hover:border-gold/40 hover:text-gold"
                              )}
                              title={`Tanggal: ${sd.date ? new Date(sd.date).toLocaleString('id-ID') : '(no date)'}`}
                            >
                              {isSelected && <Check className="w-2.5 h-2.5" />}
                              {dayLabel}{dateLabel && ` · ${dateLabel}`}
                            </button>
                          )
                        })}
                        {isSaving && <Loader2 className="w-3 h-3 text-muted-foreground animate-spin ml-1 mt-1" />}
                        <span className="text-[9px] text-muted-foreground/60 w-full mt-0.5">
                          {isFull
                            ? `Berlaku semua ${showDates.length} hari — auto-save saat toggle`
                            : (selected?.length === 1
                              ? `SINGLE-DAY — berlaku 1 hari saja — auto-save saat toggle`
                              : `MULTI-DAY — berlaku ${selected?.length} hari — auto-save saat toggle`
                            )}
                        </span>
                      </div>
                    )
                  })()}
                </div>
              ))}
              <div className="text-xs text-muted-foreground pt-1 flex items-center gap-2 flex-wrap">
                <span>
                  Total Kapasitas: <span className="font-semibold text-charcoal">{totalCapacity.toLocaleString('id-ID')}</span> kursi
                </span>
                <span className="text-[10px] text-emerald-600">✓ Bisa di-adjust kapan saja sebelum klik "Simpan Zona"</span>
                <span className="text-[10px] text-blue-600 w-full">
                  ↕ Drag zona (grip handle kiri) atau pakai panah ↑↓ untuk atur urutan tampil di halaman guest
                </span>
              </div>
            </div>
          )}

          {/* Add new zone form */}
          <div className="border border-dashed border-border/60 rounded-lg p-4">
            <p className="text-xs font-medium text-muted-foreground mb-3">Tambah Zona Baru</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Nama Zona</label>
                <input
                  type="text"
                  value={newZone.name}
                  onChange={(e) => setNewZone({ ...newZone, name: e.target.value })}
                  placeholder="cth: VIP, Festival A"
                  className="w-full h-8 px-3 text-sm rounded-md border border-border bg-white focus:outline-none focus:ring-2 focus:ring-gold/30 focus:border-gold"
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Kapasitas</label>
                <input
                  type="number"
                  value={newZone.capacity}
                  onChange={(e) => setNewZone({ ...newZone, capacity: parseInt(e.target.value) || 0 })}
                  placeholder="100"
                  className="w-full h-8 px-3 text-sm rounded-md border border-border bg-white focus:outline-none focus:ring-2 focus:ring-gold/30 focus:border-gold"
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Harga (Rp)</label>
                <input
                  type="number"
                  value={newZone.price}
                  onChange={(e) => setNewZone({ ...newZone, price: parseInt(e.target.value) || 0 })}
                  placeholder="85000"
                  className="w-full h-8 px-3 text-sm rounded-md border border-border bg-white focus:outline-none focus:ring-2 focus:ring-gold/30 focus:border-gold"
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Warna</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={newZone.color}
                    onChange={(e) => setNewZone({ ...newZone, color: e.target.value })}
                    className="w-8 h-8 rounded cursor-pointer border border-border"
                  />
                  <span className="text-xs text-muted-foreground">{newZone.color}</span>
                </div>
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Kategori Harga</label>
                <Select
                  value={newZone.priceCategoryName}
                  onValueChange={(val) => setNewZone({ ...newZone, priceCategoryName: val })}
                >
                  <SelectTrigger className="h-8 text-sm">
                    <SelectValue placeholder="Pilih kategori" />
                  </SelectTrigger>
                  <SelectContent>
                    {priceCategories.map((pc) => (
                      <SelectItem key={pc.id} value={pc.name}>
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: pc.colorCode }} />
                          {pc.name}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2 lg:col-span-1">
                <label className="text-xs text-muted-foreground mb-1 block">Catatan Zona</label>
                <input
                  type="text"
                  value={newZone.notes || ''}
                  onChange={(e) => setNewZone({ ...newZone, notes: e.target.value })}
                  placeholder="cth: Area tanpa atap, wajib pakai sepatu"
                  className="w-full h-8 px-3 text-sm rounded-md border border-border bg-white focus:outline-none focus:ring-2 focus:ring-gold/30 focus:border-gold"
                />
              </div>
              <div className="flex items-end">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleAddZone}
                  className="w-full"
                >
                  <Plus className="w-3.5 h-3.5 mr-1.5" />
                  Tambah Zona
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 3. Existing Seats Summary (shown when seats already generated) */}
      {hasExistingSeats && existingZoneSummary && (
        <Card className="border-gold/20">
          <CardContent className="p-6">
            <div className="flex items-center gap-2 mb-4 flex-wrap">
              <Users className="w-4 h-4 text-gold" />
              <h2 className="font-serif text-lg font-semibold text-charcoal">Status Kursi Saat Ini</h2>
              <Badge variant="secondary" className="text-xs bg-emerald-50 text-emerald-700">
                {existingSeatsCount?.toLocaleString('id-ID')} kursi
              </Badge>
              <div className="ml-auto flex items-center gap-2">
                {/* Restore Status Kursi — recover SOLD/INVITATION from transaction history.
                    Use case: admin klik "Generate Seats" lalu kursi ke-reset semua ke AVAILABLE.
                    Endpoint baca Transaction.seatCodes (JSON) untuk transaksi PAID, lalu
                    re-mark kursi yang match jadi SOLD / INVITATION. */}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isRestoringSeats}
                  onClick={handleRestoreSeats}
                  className="border-blue-400 text-blue-700 hover:bg-blue-50 text-xs"
                  title="Pulihkan status SOLD/INVITATION dari riwayat transaksi — gunakan kalau habis Generate Seats lalu status kursi ke-reset"
                >
                  {isRestoringSeats ? (
                    <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3 mr-1.5" />
                  )}
                  Restore Status Kursi
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {Object.entries(existingZoneSummary).map(([zoneName, stats]) => {
                const isZoneLocked = (stats.unavailable || 0) > 0 && stats.available === 0
                return (
                  <div key={zoneName} className={cn(
                    "rounded-lg border p-3",
                    isZoneLocked ? "border-gray-400 bg-gray-50/50" : "border-border/50 bg-white"
                  )}>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-charcoal">{zoneName}</p>
                      {isZoneLocked && (
                        <Badge variant="secondary" className="text-[9px] bg-gray-200 text-gray-600 px-1.5 py-0">
                          <Lock className="w-2.5 h-2.5 mr-0.5" />TERKUNCI
                        </Badge>
                      )}
                    </div>
                  <div className="grid grid-cols-5 gap-2 mt-2">
                    <div>
                      <p className="text-lg font-bold text-emerald-600">{stats.available}</p>
                      <p className="text-[10px] text-muted-foreground">Tersedia</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold text-red-500">{stats.sold}</p>
                      <p className="text-[10px] text-muted-foreground">Terjual</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold text-purple-600">{stats.invitation}</p>
                      <p className="text-[10px] text-muted-foreground">Undangan</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold text-gray-500">{stats.unavailable || 0}</p>
                      <p className="text-[10px] text-muted-foreground">Ditutup</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold text-gray-400">{stats.locked || 0}</p>
                      <p className="text-[10px] text-muted-foreground">Terkunci</p>
                    </div>
                  </div>
                  {/* Progress bar */}
                  <div className="mt-2 h-1.5 bg-gray-100 rounded-full overflow-hidden flex">
                    <div
                      className="h-full bg-emerald-500 rounded-l-full transition-all"
                      style={{ width: `${stats.total > 0 ? (stats.available / stats.total) * 100 : 0}%` }}
                    />
                    <div
                      className="h-full bg-red-400 transition-all"
                      style={{ width: `${stats.total > 0 ? (stats.sold / stats.total) * 100 : 0}%` }}
                    />
                    <div
                      className="h-full bg-purple-400 transition-all"
                      style={{ width: `${stats.total > 0 ? (stats.invitation / stats.total) * 100 : 0}%` }}
                    />
                    <div
                      className="h-full bg-amber-400 transition-all"
                      style={{ width: `${stats.total > 0 ? (stats.locked / stats.total) * 100 : 0}%` }}
                    />
                    <div
                      className="h-full bg-gray-400 rounded-r-full transition-all"
                      style={{ width: `${stats.total > 0 ? ((stats.unavailable || 0) / stats.total) * 100 : 0}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    {stats.total > 0 ? Math.round((stats.available / stats.total) * 100) : 0}% tersisa
                  </p>

                  {/* Sales Lock (PriceCategory.salesLocked) — soft lock at checkout level.
                      Doesn't touch seats, no regeneration needed. This is the primary
                      lock mechanism for Festival Mode packages. */}
                  {(() => {
                    const pc = priceCategories.find(p =>
                      p.name.toLowerCase() === zoneName.toLowerCase() ||
                      p.name.toLowerCase() === (gaZonesDef.find(z => z.name === zoneName)?.priceCategoryName || '').toLowerCase()
                    )
                    if (!pc) return null
                    const isSalesLocked = !!pc.salesLocked
                    const isSalesLockLoading = lockLoadingPcId === pc.id
                    return (
                      <div className="mt-3 pt-3 border-t border-border/30">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex-1 min-w-0">
                            <span className="text-[10px] font-medium text-muted-foreground flex items-center gap-1">
                              <Lock className="w-3 h-3" />
                              Kunci Penjualan Paket
                            </span>
                            <p className="text-[9px] text-muted-foreground/70 mt-0.5 leading-snug">
                              {isSalesLocked
                                ? `Dikunci di level checkout${pc.salesLockReason ? `: ${pc.salesLockReason}` : ''}`
                                : 'Soft-lock: blokir pembelian tanpa hapus kursi'}
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isSalesLockLoading}
                            onClick={() => handleToggleSalesLock({ name: zoneName, priceCategoryName: pc.name } as GaZoneDef)}
                            className={cn(
                              "h-7 text-[10px] px-2 shrink-0",
                              isSalesLocked
                                ? "bg-red-50 border-red-300 text-red-700 hover:bg-red-100"
                                : "bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100"
                            )}
                          >
                            {isSalesLockLoading ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : isSalesLocked ? (
                              <Lock className="w-3 h-3 mr-0.5" />
                            ) : (
                              <LockOpen className="w-3 h-3 mr-0.5" />
                            )}
                            {isSalesLocked ? 'Buka' : 'Kunci'}
                          </Button>
                        </div>
                      </div>
                    )
                  })()}

                  {/* Hard Lock (Seat.status = UNAVAILABLE) — bulk-close all available seats.
                      Destructive: requires regeneration to restore. Hidden when sales-lock
                      is active since sales-lock already blocks purchases. */}
                  {(() => {
                    const pc = priceCategories.find(p =>
                      p.name.toLowerCase() === zoneName.toLowerCase() ||
                      p.name.toLowerCase() === (gaZonesDef.find(z => z.name === zoneName)?.priceCategoryName || '').toLowerCase()
                    )
                    if (pc?.salesLocked) return null // sales-lock active, hide hard lock
                    return (
                      <div className="mt-2 pt-2 border-t border-border/20">
                        <div className="flex items-center gap-2 flex-wrap">
                          {isZoneLocked ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleZoneUnlock(zoneName)}
                              disabled={isZoneLocking[zoneName]}
                              className="h-7 text-[10px] px-2 bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100 hover:text-emerald-800"
                            >
                              {isZoneLocking[zoneName] ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <LockOpen className="w-3 h-3 mr-0.5" />
                              )}
                              Buka Zona (Hard)
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleZoneLock(zoneName)}
                              disabled={isZoneLocking[zoneName] || stats.available === 0}
                              className="h-7 text-[10px] px-2 bg-gray-50 border-gray-300 text-gray-600 hover:bg-gray-100 hover:text-gray-700"
                            >
                              {isZoneLocking[zoneName] ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Lock className="w-3 h-3 mr-0.5" />
                              )}
                              Tutup Zona (Hard)
                            </Button>
                          )}
                        </div>
                        <p className="text-[9px] text-muted-foreground/60 mt-1">
                          Hard lock: set kursi jadi UNAVAILABLE. Perlu regenerate untuk restore.
                        </p>
                      </div>
                    )
                  })()}

                  {/* Reservasi Undangan (hidden when zone is locked) */}
                  {!isZoneLocked && (
                  <div className="mt-3 pt-3 border-t border-border/30">
                    <div className="flex items-center gap-1 mb-2">
                      <Ticket className="w-3 h-3 text-purple-500" />
                      <span className="text-[10px] font-medium text-muted-foreground">Reservasi Undangan</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={stats.available}
                        value={reserveQty[zoneName] || ''}
                        onChange={(e) => setReserveQty(prev => ({ ...prev, [zoneName]: Math.max(0, parseInt(e.target.value) || 0) }))}
                        placeholder="0"
                        className="w-16 h-7 px-2 text-xs rounded border border-border bg-white text-center focus:outline-none focus:ring-1 focus:ring-purple-400"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleReserve(zoneName)}
                        disabled={isReserving[zoneName] || !reserveQty[zoneName] || reserveQty[zoneName] < 1}
                        className="h-7 text-[10px] px-2 bg-purple-50 border-purple-200 text-purple-700 hover:bg-purple-100 hover:text-purple-800"
                      >
                        {isReserving[zoneName] ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          '+ Reservasi'
                        )}
                      </Button>
                      {stats.invitation > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleRelease(zoneName)}
                          disabled={isReleasing[zoneName] || !reserveQty[zoneName] || reserveQty[zoneName] < 1}
                          className="h-7 text-[10px] px-2 bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100 hover:text-amber-800"
                        >
                          {isReleasing[zoneName] ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <MinusCircle className="w-3 h-3 mr-0.5" />
                          )}
                          Lepas
                        </Button>
                      )}
                    </div>
                    <p className="text-[9px] text-muted-foreground/70 mt-1">
                      Tersedia: {stats.available} slot &middot; Undangan: {stats.invitation} slot
                    </p>
                  </div>
                  )}
                </div>
              )})}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 4. Generate / Regenerate Seats */}
      <Card className={cn("border-gold/20", hasExistingSeats ? "bg-amber-50/50 border-amber-200" : "bg-gold/5")}>
        <CardContent className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <Zap className="w-4 h-4 text-gold" />
                <h2 className="font-serif text-lg font-semibold text-charcoal">
                  {hasExistingSeats ? 'Regenerate Kursi' : 'Generate Kursi'}
                </h2>
              </div>
              <p className="text-sm text-muted-foreground">
                {gaZonesDef.length > 0 ? (
                  <>
                    <span className="font-medium text-charcoal">{totalCapacity.toLocaleString('id-ID')}</span> kursi dari{' '}
                    <span className="font-medium text-charcoal">{gaZonesDef.length}</span> zona akan di-generate.
                    {hasExistingSeats && (
                      <span className="text-amber-600 font-medium"> (kursi lama akan dihapus)</span>
                    )}
                  </>
                ) : (
                  'Tambahkan minimal 1 zona untuk generate kursi.'
                )}
              </p>
            </div>
            <Button
              size="lg"
              onClick={handleGenerateSeats}
              disabled={isGeneratingFromZones || gaZonesDef.length === 0}
              className={cn(
                "font-semibold",
                hasExistingSeats
                  ? "bg-amber-500 hover:bg-amber-600 text-white"
                  : "bg-gold hover:bg-gold/90 text-charcoal"
              )}
            >
              {isGeneratingFromZones ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Generating...
                </>
              ) : hasExistingSeats ? (
                <>
                  <RotateCcw className="w-4 h-4 mr-2" />
                  Regenerate
                </>
              ) : (
                <>
                  <Zap className="w-4 h-4 mr-2" />
                  Generate Kursi
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 4.5 Backup & Restore Kursi (FTRN#5 safety net) — snapshot otomatis
          sebelum operasi massal; restore mengembalikan status/kode/posisi
          persis seperti saat backup dibuat, referensi transaksi tetap valid. */}
      <Card className="border-border/50">
        <CardContent className="p-6">
          <button
            type="button"
            onClick={() => {
              setShowBackupPanel(v => !v)
              if (!backupsLoaded) fetchBackups()
            }}
            className="flex items-center gap-2 w-full text-left"
          >
            <History className="w-4 h-4 text-gold" />
            <h2 className="font-serif text-lg font-semibold text-charcoal">Backup &amp; Restore Kursi</h2>
            <Badge variant="secondary" className="text-xs">{seatBackups.length} snapshot</Badge>
            <span className="ml-auto text-xs text-muted-foreground">{showBackupPanel ? '▲' : '▼'}</span>
          </button>
          <p className="text-xs text-muted-foreground mt-2">
            Snapshot otomatis dibuat sebelum operasi berbahaya (Generate, Simpan, Hapus Semua, Fix, Restore Status).
            Kalau kursi kehapus atau ke-reset, restore dari sini — status balik persis seperti sebelum operasi.
          </p>
          {showBackupPanel && (
            <div className="mt-4 space-y-2">
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={handleCreateBackup} disabled={isCreatingBackup}>
                  {isCreatingBackup ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Plus className="w-3.5 h-3.5 mr-1.5" />}
                  Backup Sekarang
                </Button>
                <Button size="sm" variant="ghost" onClick={fetchBackups} className="text-xs">
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh
                </Button>
              </div>
              {!backupsLoaded && (
                <p className="text-xs text-muted-foreground italic">Memuat backup…</p>
              )}
              {backupsLoaded && seatBackups.length === 0 && (
                <p className="text-xs text-muted-foreground italic">
                  Belum ada backup. Snapshot otomatis muncul di sini setelah operasi massal pertama.
                </p>
              )}
              {seatBackups.map((b) => (
                <div key={b.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/50 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-charcoal truncate">
                      {backupReasonLabels[b.reason] || b.reason}
                      {b.label ? <span className="font-normal text-muted-foreground"> — {b.label}</span> : null}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {new Date(b.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                      {' · '}
                      {b.seatCount.toLocaleString('id-ID')} kursi
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleRestoreBackup(b)}
                    disabled={restoringBackupId !== null}
                    className="border-blue-400 text-blue-700 hover:bg-blue-50 text-xs"
                    title="Kembalikan semua kursi ke kondisi saat backup ini dibuat"
                  >
                    {restoringBackupId === b.id ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5 mr-1.5" />}
                    Restore
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleDeleteBackup(b)}
                    disabled={restoringBackupId !== null || isDeletingBackupId !== null}
                    className="text-red-600 hover:text-red-700 text-xs"
                    title="Hapus backup ini"
                  >
                    {isDeletingBackupId === b.id ? <Loader2 className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ─── Consolidate Seats (for events generated under old per-day model) ── */}
      {/* Shows when event has seats with eventShowDateId set (legacy duplication) */}
      {hasExistingSeats && (
        <Card className="border-amber-300 bg-amber-50/50">
          <CardContent className="p-6">
            <div className="flex items-center justify-between gap-4">
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <h2 className="font-serif text-lg font-semibold text-charcoal">Konsolidasi Kursi (Single Pool)</h2>
                </div>
                <p className="text-sm text-muted-foreground">
                  Model baru: <strong>1 tiket = 1 seat</strong>. Multi-day cuma metadata di price category
                  (<code className="text-[10px] bg-amber-100 px-1 rounded">applicableDayIds</code>),
                  bukan duplikat kursi per hari. Klik tombol ini untuk:
                </p>
                <ul className="text-xs text-muted-foreground mt-2 ml-4 list-disc space-y-0.5">
                  <li>Hapus kursi duplikat (same seatCode di multiple days) — keep yang AVAILABLE</li>
                  <li>Clear <code className="text-[10px] bg-amber-100 px-1 rounded">eventShowDateId</code> di semua kursi yang tersisa</li>
                  <li>Hasil: 1 pool of seats per zone, availability = count seat di zone itu</li>
                </ul>
                <p className="text-[11px] text-amber-700 mt-2">
                  ⚠️ Backup DB dulu sebelum run. Kursi SOLD tetap dipertahankan (prioritas: AVAILABLE &gt; LOCKED &gt; SOLD).
                </p>
              </div>
              <Button
                size="lg"
                variant="outline"
                onClick={async () => {
                  // Dry run first to show user what will happen
                  try {
                    const dryRes = await fetch(`/api/admin/events/${eventId}/fix-seats`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ dryRun: true }),
                    })
                    const dryData = await dryRes.json()
                    if (!dryRes.ok) {
                      alert(dryData.error || 'Gagal cek kursi')
                      return
                    }
                    if (!dryData.needsFix) {
                      alert(dryData.message || 'Sudah aman, tidak perlu konsolidasi.')
                      return
                    }
                    const confirmMsg = `${dryData.message}\n\nLanjutkan konsolidasi?\n\n⚠️ Backup DB dulu kalau ragu.`
                    if (!confirm(confirmMsg)) return

                    const res = await fetch(`/api/admin/events/${eventId}/fix-seats`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ dryRun: false }),
                    })
                    const data = await res.json()
                    if (res.ok) {
                      alert(data.message)
                      window.location.reload()
                    } else {
                      alert(data.error || 'Gagal konsolidasi kursi')
                    }
                  } catch {
                    alert('Gagal terhubung ke server')
                  }
                }}
                className="border-amber-500 text-amber-700 hover:bg-amber-100 font-semibold shrink-0"
              >
                <AlertTriangle className="w-4 h-4 mr-2" />
                Konsolidasi Kursi
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Back link */}
      <div className="text-center pt-4">
        <a href="/admin/events" className="text-gold underline text-sm inline-block">
          ← Kembali ke Events
        </a>
      </div>
    </div>
  )
}

export default function SeatEditorPage() {
  const params = useParams()
  const eventId = params.id as string

  const [allSeats, setAllSeats] = useState<SeatData[]>([])
  const [priceCategories, setPriceCategories] = useState<PriceCategoryData[]>([])
  const [eventInfo, setEventInfo] = useState<EventInfo | null>(null)
  const [layoutData, setLayoutData] = useState<any>(null)
  const [selectedSeatCodes, setSelectedSeatCodes] = useState<Set<string>>(new Set())
  const [isLoading, setIsLoading] = useState(true)
  const [showDates, setShowDates] = useState<ShowDateData[]>([])
  const [selectedShowDateIdx, setSelectedShowDateIdx] = useState(-1) // -1 = all days
  const [isSaving, setIsSaving] = useState(false)
  const [isDeletingSeats, setIsDeletingSeats] = useState(false)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)

  // ─── GA Zone Config state ──────────────────────────────────────────
  const [gaZonesDef, setGaZonesDef] = useState<GaZoneDef[]>([])
  const [layoutImage, setLayoutImage] = useState<string | null>(null)
  const [layoutImagePreview, setLayoutImagePreview] = useState<string | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [isSavingZones, setIsSavingZones] = useState(false)
  const [isGeneratingFromZones, setIsGeneratingFromZones] = useState(false)
  const [newZone, setNewZone] = useState<GaZoneDef>({ name: '', capacity: 100, price: 0, color: '#22c55e', priceCategoryName: '', notes: '' })
  const fileInputRef = useRef<HTMLInputElement>(null)

  const isDraggingRef = useRef(false)
  const dragModeRef = useRef<'select' | 'deselect'>('select')

  // Active show date
  const activeShowDate = selectedShowDateIdx >= 0 && showDates[selectedShowDateIdx]
    ? showDates[selectedShowDateIdx]
    : null

  // Group seats by showDateId for "Semua Hari" divider view
  const seatsByDate = useMemo(() => {
    if (activeShowDate) return null // Single day mode — no grouping needed
    if (showDates.length <= 1) return null // Only 1 day — no divider needed
    const groups = new Map<string | null, SeatData[]>()
    for (const s of allSeats) {
      const key = s.eventShowDateId || null
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(s)
    }
    return groups
  }, [allSeats, activeShowDate, showDates.length])

  // Filter seats based on selected day.
  // - REGULAR events: match explicit eventShowDateId on the seat.
  // - FESTIVAL events: seats have NO eventShowDateId — filter by whether the
  //   seat's priceCategory.applicableDayIds includes the selected day's id
  //   (or applicableDayIds is null = FULL pass, valid all days).
  // Note: read the category id from BOTH priceCategoryId and priceCategory.id —
  // older cached responses may only carry the priceCategory object.
  const seats = useMemo(() => {
    if (!activeShowDate) return allSeats
    const isFestival = eventInfo?.eventMode === 'FESTIVAL'
    if (!isFestival) {
      return allSeats.filter(s => s.eventShowDateId === activeShowDate.id)
    }
    const pcMap = new Map(priceCategories.map(pc => [pc.id, pc]))
    return allSeats.filter(s => {
      const seatPcId = s.priceCategoryId || s.priceCategory?.id || null
      if (!seatPcId) return false
      const pc = pcMap.get(seatPcId)
      if (!pc) return false
      if (!pc.applicableDayIds) return true // FULL pass
      return pc.applicableDayIds.includes(activeShowDate.id)
    })
  }, [allSeats, activeShowDate, eventInfo?.eventMode, priceCategories])

  useEffect(() => {
    async function fetchData() {
      try {
        const [seatsRes, eventRes] = await Promise.all([
          fetch(`/api/events/${eventId}/seats?admin=1`),
          fetch(`/api/admin/events/${eventId}`),
        ])

        if (seatsRes.ok) {
          const data = await seatsRes.json()
          setAllSeats(data.seats || [])
          setPriceCategories(data.priceCategories || [])
        }

        if (eventRes.ok) {
          const data = await eventRes.json()
          const ev = data.event || null
          // Always populate showDates (used by Zone Setting day picker too, not just seat grid)
          if (ev?.showDates) {
            setShowDates(ev.showDates)
            if (ev.showDates.length > 1) {
              setSelectedShowDateIdx(0)
            }
          }
          // Load GA zone config and layout image
          if (ev?.gaZoneConfig) {
            try {
              setGaZonesDef(JSON.parse(ev.gaZoneConfig))
            } catch { /* ignore */ }
          }
          if (ev?.layoutImage) {
            setLayoutImage(ev.layoutImage)
            setLayoutImagePreview(ev.layoutImage)
          }
          // Fetch layoutData from the seat map
          let seatMapSeatType: string | null = null
          if (ev?.seatMapId) {
            try {
              const mapRes = await fetch(`/api/admin/seat-maps/${ev.seatMapId}`)
              if (mapRes.ok) {
                const mapData = await mapRes.json()
                if (mapData.seatMap?.layoutData) {
                  setLayoutData(mapData.seatMap.layoutData)
                }
                if (mapData.seatMap?.seatType) {
                  seatMapSeatType = mapData.seatMap.seatType
                }
              }
            } catch { /* ignore */ }
          }
          // Set eventInfo with all data including seatMapSeatType
          setEventInfo(ev ? { ...ev, seatMapSeatType } : null)
        }
      } catch (err) {
        console.error('Failed to fetch seats:', err)
      } finally {
        setIsLoading(false)
      }
    }

    if (eventId) fetchData()
  }, [eventId])

  // Re-fetch seats when active show date changes
  useEffect(() => {
    if (!eventId) return
    const url = activeShowDate
      ? `/api/events/${eventId}/seats?showDateId=${activeShowDate.id}`
      : `/api/events/${eventId}/seats`
    let cancelled = false
    fetch(url)
      .then(res => res.ok ? res.json() : { seats: [], priceCategories: [] })
      .then(data => {
        if (cancelled) return
        setAllSeats(data.seats || [])
        if (data.priceCategories) setPriceCategories(data.priceCategories)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [activeShowDate?.id, eventId])

  // ─── Parse layoutData for flat grid rendering (1:1 with seat map editor) ──
  const parsedLayout = useMemo(() => parseLayoutData(layoutData) as ParsedLayout | null, [layoutData])

  // Component-level canvas mode flag (shared across renderFlatGridInner and JSX)
  const isCanvasMode = !!(parsedLayout?.canvasSeats && parsedLayout.canvasSeats.length > 0)

  // ─── Stage & Objects coordinate mapping (canvas → admin grid) ──
  const stageLayout = useMemo(() => {
    if (!parsedLayout) return null
    const { gridSize, displayRows, stagePosition, canvasSeatBounds: csb } = parsedLayout
    const cols = gridSize.cols
    const CELL_TOTAL = SEAT_W + SEAT_GAP
    const guestGridW = cols * CELL_TOTAL
    const guestGridH = displayRows.length * CELL_TOTAL
    const hasBounds = !!csb && cols > 0 && displayRows.length > 0
    const hasCustomStagePos = stagePosition && typeof stagePosition.x === 'number'
    const stageType = parsedLayout.stageType || 'PROSCENIUM'
    const isInsetStage = stageType === 'BLACK_BOX' || stageType === 'ARENA'
    const stageSize: 'md' | 'lg' = isInsetStage ? 'md' : 'lg'

    // Helper: transform canvas (cx, cy, cw, ch) → guest (gx, gy, gw, gh)
    function toGuest(cx: number, cy: number, cw: number, ch: number) {
      if (!csb) return { x: cx, y: cy, w: cw, h: ch }
      return {
        x: LABEL_W + ((cx - csb.originX) / csb.spanX) * guestGridW,
        y: ((cy - csb.originY) / csb.spanY) * guestGridH,
        w: (cw / csb.spanX) * guestGridW,
        h: (ch / csb.spanY) * guestGridH,
      }
    }

    // Calculate paddingTop for elements above the seat grid
    let stageGuest = hasCustomStagePos && hasBounds
      ? toGuest(stagePosition.x, stagePosition.y, stagePosition.width, stagePosition.height)
      : null
    const allGuestYs: number[] = []
    if (stageGuest) allGuestYs.push(stageGuest.y)
    if (parsedLayout.objects) {
      for (const obj of parsedLayout.objects) {
        if (typeof obj.x === 'number' && typeof obj.y === 'number' && hasBounds) {
          const g = toGuest(obj.x, obj.y, obj.pixelW || 60, obj.pixelH || 30)
          allGuestYs.push(g.y)
        }
      }
    }
    const minGuestY = allGuestYs.length > 0 ? Math.min(...allGuestYs) : 0
    const paddingTop = minGuestY < 0 ? Math.ceil(-minGuestY) + 4 : 0

    // Re-calculate stage guest position with paddingTop offset
    if (stageGuest && paddingTop > 0) {
      stageGuest = { ...stageGuest, y: stageGuest.y + paddingTop }
    }

    return {
      stageType,
      isInsetStage,
      stageSize,
      hasCustomStagePos: !!hasCustomStagePos && hasBounds,
      stageGuest,
      paddingTop,
      canvasSeatBounds: csb,
      cols,
      displayRowsCount: displayRows.length,
    }
  }, [parsedLayout])

  // Build seat lookup by seatCode
  const seatLookup = useMemo(() => {
    const map = new Map<string, SeatData>()
    for (const seat of seats) {
      map.set(seat.seatCode, seat)
    }
    return map
  }, [seats])

  // ─── Build dynamic row layout (fallback for GA / no layoutData) ──────
  const rowLayout = useMemo(() => {
    if (seats.length === 0) return []
    if (parsedLayout) return [] // Use parsedLayout instead

    const rowMap = new Map<string, SeatData[]>()
    for (const seat of seats) {
      if (!rowMap.has(seat.row)) rowMap.set(seat.row, [])
      rowMap.get(seat.row)!.push(seat)
    }

    const rowEntries = [...rowMap.entries()].sort((a, b) => {
      if (a[0].length === 1 && b[0].length === 1) return a[0].localeCompare(b[0])
      return (a[1][0]?.col || 0) - (b[1][0]?.col || 0)
    })

    return rowEntries.map(([rowName, rowSeats]) => {
      const sorted = [...rowSeats].sort((a, b) => a.col - b.col)
      return { rowName, seats: sorted, totalSeats: sorted.length }
    })
  }, [seats, parsedLayout])

  // ─── Check if GA (General Admission) type ───────────────────────────
  const gaZones = parsedLayout?.isGA ? (parsedLayout.gaZones || []) : []
  const isGA = useMemo(() => {
    if (parsedLayout?.isGA && gaZones.length > 0) return true
    if (parsedLayout) return false
    if (seats.length === 0) return false
    const uniqueRows = new Set(seats.map(s => s.row))
    return uniqueRows.size <= 5 && seats.length / uniqueRows.size > 10
  }, [seats, parsedLayout, gaZones.length])

  // Clear selection when switching days
  useEffect(() => {
    setSelectedSeatCodes(new Set())
    setHasUnsavedChanges(false)
  }, [selectedShowDateIdx])

  // ─── Mouse handlers ─────────────────────────────────────────────────
  const handleMouseDown = useCallback((seat: SeatData) => {
    if (selectedSeatCodes.has(seat.seatCode)) {
      dragModeRef.current = 'deselect'
      setSelectedSeatCodes((prev) => {
        const next = new Set(prev)
        next.delete(seat.seatCode)
        return next
      })
    } else {
      dragModeRef.current = 'select'
      setSelectedSeatCodes((prev) => new Set(prev).add(seat.seatCode))
    }
    isDraggingRef.current = true
  }, [selectedSeatCodes])

  const handleMouseEnter = useCallback((seat: SeatData) => {
    if (!isDraggingRef.current) return

    if (dragModeRef.current === 'select') {
      setSelectedSeatCodes((prev) => new Set(prev).add(seat.seatCode))
    } else {
      setSelectedSeatCodes((prev) => {
        const next = new Set(prev)
        next.delete(seat.seatCode)
        return next
      })
    }
  }, [])

  const handleMouseUp = useCallback(() => {
    isDraggingRef.current = false
  }, [])

  useEffect(() => {
    window.addEventListener('mouseup', handleMouseUp)
    return () => window.removeEventListener('mouseup', handleMouseUp)
  }, [handleMouseUp])

  const clearSelection = () => setSelectedSeatCodes(new Set())

  const selectAll = () => {
    setSelectedSeatCodes(new Set(seats.map((s) => s.seatCode)))
  }

  // ─── Seat operations (local state only — use Simpan button to persist) ─
  function assignPriceCategory(priceCategoryId: string) {
    if (selectedSeatCodes.size === 0) return
    setAllSeats((prev) =>
      prev.map((s) =>
        selectedSeatCodes.has(s.seatCode)
          ? { ...s, priceCategoryId, priceCategory: priceCategories.find((pc) => pc.id === priceCategoryId) || null }
          : s
      )
    )
    setHasUnsavedChanges(true)
    clearSelection()
  }

  function setSeatStatus(status: string) {
    if (selectedSeatCodes.size === 0) return
    setAllSeats((prev) =>
      prev.map((s) =>
        selectedSeatCodes.has(s.seatCode) ? { ...s, status } : s
      )
    )
    setHasUnsavedChanges(true)
    clearSelection()
  }

  // ─── Save all changes to server ───────────────────────────────────
  async function saveAllChanges() {
    setIsSaving(true)
    try {
      const res = await fetch(`/api/admin/events/${eventId}/seats`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          showDateId: activeShowDate?.id || undefined,
          seats: seats.map((s) => ({
            seatCode: s.seatCode,
            status: s.status,
            priceCategoryId: s.priceCategoryId,
          })),
        }),
      })
      if (res.ok) {
        setHasUnsavedChanges(false)
      } else {
        alert('Gagal menyimpan. Coba lagi.')
      }
    } catch (err) {
      console.error('Save error:', err)
      alert('Gagal menyimpan. Coba lagi.')
    } finally {
      setIsSaving(false)
    }
  }

  // ─── Delete & Regenerate ────────────────────────────────────────────
  async function handleDeleteAndRegenerate() {
    const confirmed = confirm(
      `Hapus semua ${seats.length} kursi?\n\nEvent akan kembali ke keadaan belum generate kursi. Kamu bisa generate ulang dari halaman Events.`
    )
    if (!confirmed) return

    setIsDeletingSeats(true)
    try {
      const res = await fetch(`/api/admin/events/${eventId}/seats`, { method: 'DELETE' })
      if (res.ok) {
        setAllSeats([])
        setSelectedSeatCodes(new Set())
      } else {
        const data = await res.json()
        alert(data.error || 'Gagal menghapus kursi')
      }
    } catch (err) {
      console.error('Delete error:', err)
    } finally {
      setIsDeletingSeats(false)
    }
  }

  // ─── Seat styling ───────────────────────────────────────────────────
  const getSeatStyle = (seat: SeatData) => {
    const isSelected = selectedSeatCodes.has(seat.seatCode)

    switch (seat.status) {
      case 'SOLD':
        return 'bg-seat-sold text-white'
      case 'LOCKED_TEMPORARY':
        return 'bg-seat-locked text-white'
      case 'INVITATION':
        return 'bg-seat-invitation text-white'
      case 'UNAVAILABLE':
        return 'bg-gray-300 opacity-40'
      default:
        if (isSelected) return 'bg-gold text-charcoal ring-2 ring-gold ring-offset-1'
        return 'bg-white border-2'
    }
  }

  const getSeatBorderColor = (seat: SeatData) => {
    if (seat.status !== 'AVAILABLE' || selectedSeatCodes.has(seat.seatCode)) return 'transparent'
    return seat.priceCategory?.colorCode || '#C8A951'
  }

  // ─── Build row layout from seat data (fallback when no parsedLayout) ──
  function buildRowLayout(seatList: SeatData[]) {
    if (seatList.length === 0) return []
    const rowMap = new Map<string, SeatData[]>()
    for (const seat of seatList) {
      if (!rowMap.has(seat.row)) rowMap.set(seat.row, [])
      rowMap.get(seat.row)!.push(seat)
    }
    const rowEntries = [...rowMap.entries()].sort((a, b) => {
      if (a[0].length === 1 && b[0].length === 1) return a[0].localeCompare(b[0])
      return (a[1][0]?.col || 0) - (b[1][0]?.col || 0)
    })
    return rowEntries.map(([rowName, rowSeats]) => {
      const sorted = [...rowSeats].sort((a, b) => a.col - b.col)
      return { rowName, seats: sorted, totalSeats: sorted.length }
    })
  }

  // ─── Render flat grid from layoutData (reusable for multi-day divider) ─
  function renderFlatGridInner(lookup: Map<string, SeatData>) {
    if (!parsedLayout) return null
    const { gridSize, rowLabels: lLabels, rowSeatMap, embeddedRows, displayRows, sections, canvasSeats, fullCanvasBounds } = parsedLayout
    const { cols } = gridSize
    const aisleColumns = parsedLayout.aisleColumns || []

    // Check if we should use canvas-based rendering
    const useCanvasMode = !!canvasSeats && canvasSeats.length > 0

    // ─── Canvas Mode: preserve empty space like guest view ─────────────
    if (useCanvasMode) {
      return (
        <CanvasSeatLayout
          parsedLayout={parsedLayout}
          seatLookup={lookup as Map<string, any>}
          renderSeat={(seatData, canvasSeat, scaledX, scaledY, size, key) => {
            const isSelected = selectedSeatCodes.has(seatData.seatCode)
            const num = canvasSeat.seatNum
            return (
              <button
                key={key}
                onMouseDown={(e) => { if (e.button === 0) handleMouseDown(seatData) }}
                onMouseEnter={() => handleMouseEnter(seatData)}
                className={cn(
                  'absolute rounded-md flex items-center justify-center text-[9px] sm:text-[10px] font-medium transition-all duration-100 select-none cursor-pointer',
                  seatData.status === 'SOLD' && 'bg-seat-sold text-white',
                  seatData.status === 'LOCKED_TEMPORARY' && 'bg-seat-locked text-white',
                  seatData.status === 'INVITATION' && 'bg-seat-invitation text-white',
                  seatData.status === 'UNAVAILABLE' && 'bg-gray-300 opacity-40',
                  isSelected && 'bg-gold text-charcoal ring-2 ring-gold ring-offset-1',
                  !isSelected && seatData.status === 'AVAILABLE' && 'bg-white border-2',
                )}
                style={{
                  left: scaledX,
                  top: scaledY,
                  width: size,
                  height: size,
                  ...(seatData.status === 'AVAILABLE' && !isSelected
                    ? { borderColor: getSeatBorderColor(seatData) }
                    : {}),
                }}
                title={`${canvasSeat.seatCode} | ${seatData.priceCategory?.name || '-'} | ${seatData.status}`}
              >
                {seatData.status === 'SOLD' && <Check className="w-3 h-3" />}
                {seatData.status === 'LOCKED_TEMPORARY' && <Lock className="w-3 h-3" />}
                {seatData.status === 'UNAVAILABLE' && <X className="w-3 h-3" />}
                {seatData.status === 'INVITATION' && <Crown className="w-3 h-3" />}
                {(seatData.status === 'AVAILABLE' || isSelected) && num}
              </button>
            )
          }}
          renderEmpty={(x, y, size, key) => (
            <div
              key={key}
              className="absolute"
              style={{ left: x, top: y, width: size, height: size }}
            />
          )}
        />
      )
    }

    // Build reverse map: target row → source rows
    const embeddedInto: Record<number, number[]> = {}
    for (const [srcStr, tgt] of Object.entries(embeddedRows)) {
      const src = parseInt(srcStr)
      if (!embeddedInto[tgt]) embeddedInto[tgt] = []
      embeddedInto[tgt].push(src)
    }

    // Build grid lookup: displayRow → col → { seatCode, seatNum }
    const gridLookup = new Map<number, Map<number, { seatCode: string; seatNum: number }>>()
    for (const ri of displayRows) {
      const colMap = new Map<number, { seatCode: string; seatNum: number }>()
      const rowSeats = rowSeatMap.get(ri) || []
      for (const s of rowSeats) {
        const label = lLabels[ri] || String.fromCharCode(65 + ri)
        colMap.set(s.c, { seatCode: `${label}-${s.seatNum}`, seatNum: s.seatNum })
      }
      const srcRows = embeddedInto[ri] || []
      for (const srcRi of srcRows) {
        const srcSeats = rowSeatMap.get(srcRi) || []
        const srcLabel = lLabels[srcRi] || String.fromCharCode(65 + srcRi)
        for (const s of srcSeats) {
          colMap.set(s.c, { seatCode: `${srcLabel}-${s.seatNum}`, seatNum: s.seatNum })
        }
      }
      gridLookup.set(ri, colMap)
    }

    const CELL_TOTAL = SEAT_W + SEAT_GAP
    const gridW = cols * CELL_TOTAL - SEAT_GAP + 60
    const middleRowIndex = stageLayout?.isInsetStage && !stageLayout?.hasCustomStagePos
      ? Math.floor(displayRows.length / 2) : -1

    const getRowColor = (rowIdx: number) => {
      const section = sections.find(s => rowIdx >= s.fromRow && rowIdx <= s.toRow)
      if (section) return CATEGORY_CONFIG[section.name]?.defaultColor || section.colorCode
      return '#8B8680'
    }

    return (
      <>
        {displayRows.map((ri, idx) => {
          const label = lLabels[ri] || String.fromCharCode(65 + ri)
          const colMap = gridLookup.get(ri) || new Map()
          const rowColor = getRowColor(ri)

          return (
            <React.Fragment key={ri}>
              {/* Inset stage (BLACK_BOX / ARENA) in middle of rows — only if no custom position */}
              {stageLayout?.isInsetStage && !stageLayout?.hasCustomStagePos && idx === middleRowIndex && (
                <div className="flex justify-center my-2">
                  <StageRenderer
                    stageType={stageLayout.stageType}
                    size={stageLayout.stageSize}
                    thrustWidth={parsedLayout.thrustWidth}
                    thrustDepth={parsedLayout.thrustDepth}
                  />
                </div>
              )}
              <div
                className="flex items-center mb-[3px]"
                style={{ height: SEAT_W }}
              >
                <div className="w-6 text-center text-xs font-semibold font-serif shrink-0" style={{ color: rowColor }}>
                  {label}
                </div>
                <div className="flex items-center" style={{ gap: SEAT_GAP, height: SEAT_W }}>
                  {Array.from({ length: cols }, (_, ci) => {
                    const c = ci
                    if (aisleColumns.includes(c)) {
                      return (
                        <div key={c} className="shrink-0 bg-border/30 rounded-full mx-0.5" style={{ width: 2, height: SEAT_W * 0.6 }} />
                      )
                    }
                    const seatInfo = colMap.get(c)
                    if (seatInfo) {
                      const seatData = lookup.get(seatInfo.seatCode)
                      return renderSeatButton(seatData, seatInfo.seatCode, seatInfo.seatNum)
                    }
                    return <div key={c} style={{ width: SEAT_W, height: SEAT_W }} className="shrink-0" />
                  })}
                </div>
                <div className="w-6 text-center text-xs font-semibold font-serif shrink-0" style={{ color: rowColor }}>
                  {label}
                </div>
              </div>
            </React.Fragment>
          )
        })}
      </>
    )
  }

  // ─── Render seat button ─────────────────────────────────────────────
  const renderSeatButton = (seat: SeatData | undefined, seatCode?: string, displayNum?: number) => {
    if (!seat) {
      // Empty placeholder — position in layoutData but no seat generated
      return (
        <div
          key={seatCode || 'empty'}
          style={{ width: SEAT_W, height: SEAT_W }}
          className="shrink-0 rounded-md bg-gray-100/50 border border-dashed border-gray-200/60 flex items-center justify-center text-[8px] text-gray-300"
        >
          {displayNum}
        </div>
      )
    }
    const num = displayNum ?? seat.col
    const seatCodeFinal = seatCode || seat.seatCode
    return (
      <button
        key={seat.id}
        onMouseDown={(e) => { if (e.button === 0) handleMouseDown(seat) }}
        onMouseEnter={() => handleMouseEnter(seat)}
        className={cn(
          'shrink-0 rounded-md flex items-center justify-center text-[9px] sm:text-[10px] font-medium transition-all duration-100 select-none cursor-pointer',
          getSeatStyle(seat)
        )}
        style={{
          width: SEAT_W,
          height: SEAT_W,
          ...(seat.status === 'AVAILABLE' && !selectedSeatCodes.has(seat.seatCode)
            ? { borderColor: getSeatBorderColor(seat) }
            : {}),
        }}
        title={`${seat.seatCode} | ${seat.priceCategory?.name || '-'} | ${seat.status}`}
      >
        {seat.status === 'SOLD' && <Check className="w-3 h-3" />}
        {seat.status === 'LOCKED_TEMPORARY' && <Lock className="w-3 h-3" />}
        {seat.status === 'UNAVAILABLE' && <X className="w-3 h-3" />}
        {seat.status === 'INVITATION' && <Crown className="w-3 h-3" />}
        {(seat.status === 'AVAILABLE' || selectedSeatCodes.has(seat.seatCode)) && num}
      </button>
    )
  }

  // ─── Loading & Empty states ─────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 text-gold animate-spin" />
      </div>
    )
  }

  // ─── Determine if this event is GA type ──
  // GA if: event has seatType GENERAL_ADMISSION, OR has manual zone config,
  // OR the linked seat map is GA type (event.seatType may be null)
  const effectiveSeatType = eventInfo?.seatType || eventInfo?.seatMapSeatType
  const isEventGA = effectiveSeatType === 'GENERAL_ADMISSION' || !!eventInfo?.gaZoneConfig

  // ─── For GA events: ALWAYS show the GA Zone Management Panel ────────
  // regardless of whether seats already exist or not.
  if (isEventGA) {
    // Build zone summary from existing seats (grouped by zoneName)
    const zoneSummary = new Map<string, { total: number; available: number; sold: number; locked: number; invitation: number; unavailable: number }>()
    for (const s of allSeats) {
      const zone = s.zoneName || 'Tanpa Zona'
      if (!zoneSummary.has(zone)) zoneSummary.set(zone, { total: 0, available: 0, sold: 0, locked: 0, invitation: 0, unavailable: 0 })
      const z = zoneSummary.get(zone)!
      z.total++
      if (s.status === 'AVAILABLE') z.available++
      else if (s.status === 'SOLD') z.sold++
      else if (s.status === 'LOCKED_TEMPORARY') z.locked++
      else if (s.status === 'INVITATION') z.invitation++
      else if (s.status === 'UNAVAILABLE') z.unavailable++
    }

    return <GaZoneManagementPanel
      eventId={eventId}
      eventInfo={eventInfo}
      gaZonesDef={gaZonesDef}
      setGaZonesDef={setGaZonesDef}
      layoutImage={layoutImage}
      layoutImagePreview={layoutImagePreview}
      setLayoutImage={setLayoutImage}
      setLayoutImagePreview={setLayoutImagePreview}
      isUploading={isUploading}
      setIsUploading={setIsUploading}
      isSavingZones={isSavingZones}
      setIsSavingZones={setIsSavingZones}
      isGeneratingFromZones={isGeneratingFromZones}
      setIsGeneratingFromZones={setIsGeneratingFromZones}
      newZone={newZone}
      setNewZone={setNewZone}
      priceCategories={priceCategories}
      setPriceCategories={setPriceCategories}
      fileInputRef={fileInputRef}
      existingZoneSummary={Object.fromEntries(zoneSummary)}
      existingSeatsCount={allSeats.length}
      showDates={showDates}
      onRefresh={() => window.location.reload()}
    />
  }

  // ─── Non-GA events: show "no seats" message if empty ───────────────
  if (allSeats.length === 0) {
    return (
      <div className="text-center py-20">
        <p className="text-muted-foreground">Belum ada kursi untuk event ini.</p>
        <p className="text-xs text-muted-foreground/50 mt-1">Generate kursi dari halaman Events terlebih dahulu.</p>
        <a href="/admin/events" className="text-gold underline text-sm mt-4 inline-block">
          ← Kembali ke Events
        </a>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header - Sticky */}
      <div className="flex items-center justify-between sticky top-0 z-10 bg-[#F8F6F3] py-2 -mt-2">
        <div>
          <h1 className="font-serif text-2xl font-bold text-charcoal">Seat Map Editor</h1>
          {isEventGA && eventInfo?.layoutImage && (
            <div className="mt-3 rounded-lg overflow-hidden border border-border/50 inline-block">
              <img src={eventInfo.layoutImage} alt="Layout" className="max-h-40 object-contain" />
            </div>
          )}
          <p className="text-sm text-muted-foreground mt-1">
            {eventInfo?.title && <span className="font-medium">{eventInfo.title}</span>}
            {' — '}
            {seats.length} kursi
            {allSeats.length !== seats.length && <span className="text-muted-foreground/60"> (dari {allSeats.length} total)</span>}
            {selectedSeatCodes.size > 0
              ? ` — ${selectedSeatCodes.size} dipilih`
              : ' — Klik dan drag untuk memilih'}
          </p>
          {/* Multi-day tabs */}
          {showDates.length > 1 && (
            <div className="flex flex-wrap gap-2 mt-3">
              <button
                onClick={() => setSelectedShowDateIdx(-1)}
                className={cn(
                  'px-3 py-1.5 rounded-full text-xs font-medium transition-all',
                  selectedShowDateIdx === -1
                    ? 'bg-gold text-charcoal'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
                )}
              >
                Semua Hari
              </button>
              {showDates.map((sd, idx) => (
                <button
                  key={sd.id || idx}
                  onClick={() => setSelectedShowDateIdx(idx)}
                  className={cn(
                    'px-3 py-1.5 rounded-full text-xs font-medium transition-all',
                    idx === selectedShowDateIdx
                      ? 'bg-gold text-charcoal'
                      : 'bg-muted text-muted-foreground hover:bg-muted/80'
                  )}
                >
                  {sd.label || `Hari ${idx + 1}`}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {hasUnsavedChanges && (
            <span className="text-xs text-amber-600 font-medium hidden sm:inline">● Ada perubahan belum disimpan</span>
          )}
          <Button
            size="sm"
            onClick={saveAllChanges}
            disabled={isSaving || !hasUnsavedChanges}
            className={cn(
              "text-sm",
              hasUnsavedChanges
                ? "bg-gold hover:bg-gold/90 text-charcoal font-semibold"
                : "bg-muted text-muted-foreground"
            )}
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5 mr-1.5" />
            )}
            Simpan
          </Button>
          <Button variant="outline" size="sm" onClick={selectAll}>
            <Check className="w-3 h-3 mr-1" />
            Pilih Semua
          </Button>
          <Button variant="outline" size="sm" onClick={clearSelection} disabled={selectedSeatCodes.size === 0}>
            <RotateCcw className="w-3 h-3 mr-1" />
            Reset
          </Button>
        </div>
      </div>

      {/* Toolbar */}
      {selectedSeatCodes.size > 0 && (
        <Card className="border-gold/20 animate-fade-in">
          <CardContent className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-medium text-charcoal">
                Assign ke:
              </span>
              <Select onValueChange={assignPriceCategory}>
                <SelectTrigger className="w-40 h-8 text-sm">
                  <SelectValue placeholder="Kategori Harga" />
                </SelectTrigger>
                <SelectContent>
                  {priceCategories.map((pc) => (
                    <SelectItem key={pc.id} value={pc.id}>
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: pc.colorCode }} />
                        {pc.name} (Rp {pc.price.toLocaleString('id-ID')})
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Separator orientation="vertical" className="h-6" />

              <Button
                variant="outline"
                size="sm"
                onClick={() => setSeatStatus('INVITATION')}
                className="text-xs"
              >
                <Crown className="w-3 h-3 mr-1" />
                Undangan
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSeatStatus('UNAVAILABLE')}
                className="text-xs"
              >
                <X className="w-3 h-3 mr-1" />
                Tidak Tersedia
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSeatStatus('AVAILABLE')}
                className="text-xs"
              >
                Tersedia
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Seat Grid — Dynamic Layout from actual data */}
      <div className="bg-white rounded-xl p-6 border border-border/50">
        <div className="max-w-4xl mx-auto">
          {/* Stage — only for grid mode (canvas mode renders its own stage inside CanvasSeatLayout) */}
          {!isCanvasMode && stageLayout && !stageLayout.hasCustomStagePos && !stageLayout.isInsetStage && (
            <StageRenderer
              stageType={stageLayout.stageType}
              size={stageLayout.stageSize}
              thrustWidth={parsedLayout?.thrustWidth}
              thrustDepth={parsedLayout?.thrustDepth}
            />
          )}

          {/* ─── Multi-Day Divider View (Semua Hari) ───*/}
          {seatsByDate && showDates.length > 1 && !activeShowDate ? (
            <div className="space-y-8 mt-4">
              {showDates.map((sd, dayIdx) => {
                const daySeats = allSeats.filter(s => s.eventShowDateId === sd.id || (!s.eventShowDateId && dayIdx === 0))
                const dayLookup = new Map<string, SeatData>()
                for (const s of daySeats) dayLookup.set(s.seatCode, s)
                const dayAvailable = daySeats.filter(s => s.status === 'AVAILABLE').length
                const daySold = daySeats.filter(s => s.status === 'SOLD').length

                return (
                  <div key={sd.id || dayIdx}>
                    {/* Day divider header */}
                    <div className="flex items-center gap-3 mb-4">
                      <div className="h-px flex-1 bg-gradient-to-r from-transparent via-border to-transparent" />
                      <div className="flex items-center gap-2 px-4 py-1.5 rounded-full bg-charcoal text-gold">
                        <CalendarDays className="w-3.5 h-3.5" />
                        <span className="text-xs font-semibold">{sd.label || `Hari ${dayIdx + 1}`}</span>
                        <Separator orientation="vertical" className="h-3 bg-gold/30" />
                        <span className="text-[10px] text-gold/70">{daySeats.length} kursi</span>
                        <span className="text-[10px] text-gold/50">•</span>
                        <span className="text-[10px] text-emerald-400">{dayAvailable} tersedia</span>
                        <span className="text-[10px] text-gold/50">•</span>
                        <span className="text-[10px] text-red-400">{daySold} terjual</span>
                      </div>
                      <div className="h-px flex-1 bg-gradient-to-r from-transparent via-border to-transparent" />
                    </div>

                    {/* Day grid */}
                    <div className="overflow-x-auto pb-2">
                      <div className="min-w-[320px]">
                        {parsedLayout ? (
                          <div className={cn(
                            isCanvasMode
                              ? 'overflow-x-auto flex justify-center'
                              : 'relative mx-auto w-fit flex flex-col items-center',
                          )} style={!isCanvasMode ? { minWidth: (() => {
                            const CELL_TOTAL = SEAT_W + SEAT_GAP
                            const ec = parsedLayout.gridSize.cols
                            return ec * CELL_TOTAL - SEAT_GAP + 60
                          })() } : undefined}>
                            {!isCanvasMode && stageLayout && stageLayout.hasCustomStagePos && stageLayout.stageGuest && (
                              <div
                                className="absolute pointer-events-none"
                                style={{
                                  left: stageLayout.stageGuest.x,
                                  top: stageLayout.stageGuest.y,
                                  width: stageLayout.stageGuest.w,
                                  height: stageLayout.stageGuest.h,
                                  zIndex: 10,
                                }}
                              >
                                <StageRenderer
                                  stageType={stageLayout.stageType}
                                  size={stageLayout.stageSize}
                                  thrustWidth={parsedLayout?.thrustWidth}
                                  thrustDepth={parsedLayout?.thrustDepth}
                                  fillParent
                                />
                              </div>
                            )}
                            {renderFlatGridInner(dayLookup)}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            {(() => {
                              const dayRowLayout = buildRowLayout(daySeats)
                              return dayRowLayout.map((row) => (
                                <div key={row.rowName} className="flex items-center gap-1 mb-1">
                                  <div className="w-6 text-center text-xs font-semibold font-serif text-muted-foreground shrink-0">
                                    {row.rowName}
                                  </div>
                                  <div className="flex gap-1">
                                    {row.seats.map((seat: SeatData, i: number) => renderSeatButton(seat, undefined, i + 1))}
                                  </div>
                                </div>
                              ))
                            })()}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
          <>
          {/* ─── Single Day / Normal Grid ─── */}

          {/* Grid */}
          <div className="overflow-x-auto pb-4">
            <div
              className="min-w-[320px]"
              id="admin-grid-wrapper"
              style={!isCanvasMode && !isGA && stageLayout && stageLayout.hasCustomStagePos ? { paddingTop: stageLayout.paddingTop } : undefined}
            >
              {isGA ? (
                /* ─── GA Layout: zones with capacity cards + seat grid ─── */
                <div className="space-y-6">
                  {/* Stage */}
                  <div className="flex justify-center">
                    <StageRenderer
                      stageType={parsedLayout?.stageType || 'PROSCENIUM'}
                      size="lg"
                      thrustWidth={parsedLayout?.thrustWidth}
                      thrustDepth={parsedLayout?.thrustDepth}
                    />
                  </div>

                  {/* GA Zone Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {gaZones.map((zone) => {
                      const zoneSeats = seats.filter((s) => s.row === zone.name)
                      const available = zoneSeats.filter((s) => s.status === 'AVAILABLE').length
                      const sold = zoneSeats.filter((s) => s.status === 'SOLD').length
                      const locked = zoneSeats.filter((s) => s.status === 'LOCKED_TEMPORARY').length
                      const unavailable = zoneSeats.filter((s) => s.status === 'UNAVAILABLE').length
                      const invitation = zoneSeats.filter((s) => s.status === 'INVITATION').length
                      const isSelected = zoneSeats.some((s) => selectedSeatCodes.has(s.seatCode))
                      const isZoneLocked = unavailable > 0 && available === 0

                      return (
                        <div
                          key={zone.id}
                          className={cn(
                            'p-4 rounded-xl border-2 transition-all',
                            isZoneLocked
                              ? 'border-gray-400 bg-gray-50/50'
                              : isSelected
                                ? 'border-gold bg-gold/5 shadow-sm'
                                : 'border-border/50 hover:border-gold/30'
                          )}
                        >
                          <div className="flex items-center gap-3">
                            <div
                              className="w-4 h-4 rounded-sm shrink-0"
                              style={{ backgroundColor: zone.color }}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <h3 className="font-semibold text-sm text-charcoal truncate">
                                  {zone.name}
                                </h3>
                                {isZoneLocked && (
                                  <Badge variant="secondary" className="text-[9px] bg-gray-200 text-gray-600 px-1.5 py-0">
                                    <Lock className="w-2.5 h-2.5 mr-0.5" />TERKUNCI
                                  </Badge>
                                )}
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                Kapasitas: {zone.capacity} orang
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-4 mt-2 text-xs flex-wrap">
                            <span className="text-green-600">{available} tersedia</span>
                            <span className="text-red-500">{sold} terjual</span>
                            <span className="text-purple-600">{invitation} undangan</span>
                            {unavailable > 0 && <span className="text-gray-500">{unavailable} ditutup</span>}
                            {locked > 0 && <span className="text-amber-600">{locked} proses</span>}
                          </div>
                          {/* Zone actions */}
                          <div className="mt-3 flex items-center gap-2 flex-wrap">
                            {/* Reservi Undangan */}
                            {!isZoneLocked && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const qtyStr = prompt(`Reservi slot undangan di zona "${zone.name}"\nTersedia: ${available} kursi\n\nJumlah slot:`)
                                  if (!qtyStr) return
                                  const qty = parseInt(qtyStr)
                                  if (!qty || qty < 1) return
                                  try {
                                    const res = await fetch(`/api/admin/events/${eventId}/reserve-invitation`, {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ zoneName: zone.name, quantity: qty }),
                                    })
                                    const data = await res.json()
                                    if (res.ok) {
                                      alert(data.message)
                                      window.location.reload()
                                    } else {
                                      alert(data.error || 'Gagal reservi')
                                    }
                                  } catch { alert('Gagal reservi') }
                                }}
                                className="text-[10px] px-2 py-1 rounded-md bg-purple-50 text-purple-700 border border-purple-200 hover:bg-purple-100 transition-colors"
                              >
                                <Crown className="w-3 h-3 inline mr-0.5" />
                                Reservi Undangan
                              </button>
                            )}
                            {invitation > 0 && !isZoneLocked && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const qtyStr = prompt(`Lepas slot undangan di zona "${zone.name}"\nSaat ini: ${invitation} slot undangan\n\nJumlah yang dilepas:`)
                                  if (!qtyStr) return
                                  const qty = parseInt(qtyStr)
                                  if (!qty || qty < 1) return
                                  try {
                                    const res = await fetch(`/api/admin/events/${eventId}/reserve-invitation?zoneName=${encodeURIComponent(zone.name)}&quantity=${qty}`, {
                                      method: 'DELETE',
                                    })
                                    const data = await res.json()
                                    if (res.ok) {
                                      alert(data.message)
                                      window.location.reload()
                                    } else {
                                      alert(data.error || 'Gagal melepas')
                                    }
                                  } catch { alert('Gagal melepas') }
                                }}
                                className="text-[10px] px-2 py-1 rounded-md bg-gray-50 text-gray-600 border border-gray-200 hover:bg-gray-100 transition-colors"
                              >
                                Lepas Slot
                              </button>
                            )}
                            {/* Lock / Unlock Zone */}
                            {isZoneLocked ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!confirm(`Buka kunci zona "${zone.name}"?\n${unavailable} kursi akan tersedia kembali untuk pembelian.`)) return
                                  try {
                                    const res = await fetch(`/api/admin/events/${eventId}/zone-lock?zoneName=${encodeURIComponent(zone.name)}`, {
                                      method: 'DELETE',
                                    })
                                    const data = await res.json()
                                    if (res.ok) {
                                      alert(data.message)
                                      window.location.reload()
                                    } else {
                                      alert(data.error || 'Gagal membuka zona')
                                    }
                                  } catch { alert('Gagal membuka zona') }
                                }}
                                className="text-[10px] px-2 py-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition-colors"
                              >
                                <LockOpen className="w-3 h-3 inline mr-0.5" />
                                Buka Penjualan
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!confirm(`Kunci zona "${zone.name}"?\n${available} kursi akan ditutup dari penjualan. Zona tidak bisa dibeli sampai dibuka kembali.`)) return
                                  try {
                                    const res = await fetch(`/api/admin/events/${eventId}/zone-lock`, {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ zoneName: zone.name }),
                                    })
                                    const data = await res.json()
                                    if (res.ok) {
                                      alert(data.message)
                                      window.location.reload()
                                    } else {
                                      alert(data.error || 'Gagal mengunci zona')
                                    }
                                  } catch { alert('Gagal mengunci zona') }
                                }}
                                className="text-[10px] px-2 py-1 rounded-md bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 transition-colors"
                              >
                                <Lock className="w-3 h-3 inline mr-0.5" />
                                Kunci Penjualan
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* GA Seat Grid — grouped by zone (row) */}
                  <div className="space-y-4">
                    {(() => {
                      const zoneGroups = new Map<string, SeatData[]>()
                      for (const s of seats) {
                        const key = s.row || 'Unknown'
                        if (!zoneGroups.has(key)) zoneGroups.set(key, [])
                        zoneGroups.get(key)!.push(s)
                      }

                      return [...zoneGroups.entries()].map(([zoneName, zoneSeats]) => {
                        const sorted = [...zoneSeats].sort((a, b) => a.col - b.col)
                        const zoneInfo = gaZones.find(z => z.name === zoneName)
                        return (
                          <div key={zoneName}>
                            <div className="flex items-center gap-2 mb-2">
                              {zoneInfo && (
                                <div
                                  className="w-3 h-3 rounded-sm"
                                  style={{ backgroundColor: zoneInfo.color }}
                                />
                              )}
                              <span className="text-xs font-semibold font-serif text-muted-foreground">
                                {zoneName}
                              </span>
                              <span className="text-xs text-muted-foreground/60">
                                ({sorted.length} kursi)
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1 ml-5">
                              {sorted.map((seat) => renderSeatButton(seat, undefined, undefined))}
                            </div>
                          </div>
                        )
                      })
                    })()}
                  </div>
                </div>
              ) : parsedLayout ? (
                /* Centered wrapper — canvas mode has its own stage/objects inside */
                <div className={cn(
                  isCanvasMode
                    ? 'overflow-x-auto flex justify-center'
                    : 'relative mx-auto w-fit flex flex-col items-center',
                )} style={!isCanvasMode ? { minWidth: (() => {
                  const CELL_TOTAL = SEAT_W + SEAT_GAP
                  const ec = parsedLayout.gridSize.cols
                  return ec * CELL_TOTAL - SEAT_GAP + 60
                })() } : undefined}>
                  {/* Grid mode: Custom stage position overlay */}
                  {!isCanvasMode && stageLayout && stageLayout.hasCustomStagePos && stageLayout.stageGuest && (
                    <div
                      className="absolute pointer-events-none"
                      style={{
                        left: stageLayout.stageGuest.x,
                        top: stageLayout.stageGuest.y,
                        width: stageLayout.stageGuest.w,
                        height: stageLayout.stageGuest.h,
                        zIndex: 10,
                      }}
                    >
                      <StageRenderer
                        stageType={stageLayout.stageType}
                        size={stageLayout.stageSize}
                        thrustWidth={parsedLayout?.thrustWidth}
                        thrustDepth={parsedLayout?.thrustDepth}
                        fillParent
                      />
                    </div>
                  )}
                  {renderFlatGridInner(seatLookup)}
                  {/* Grid mode: Objects overlay */}
                  {!isCanvasMode && parsedLayout?.objects && parsedLayout.objects.length > 0 && stageLayout && (
                    <ObjectsOverlay
                      objects={parsedLayout.objects}
                      cellSize={SEAT_W + SEAT_GAP}
                      offsetX={LABEL_W}
                      canvasSeatBounds={stageLayout.canvasSeatBounds}
                      gridCols={stageLayout.cols}
                      gridRows={stageLayout.displayRowsCount}
                      paddingTop={stageLayout.paddingTop}
                    />
                  )}
                </div>
              ) : isGA ? (
                /* ─── GA Layout: zones as rows ─────────────────────────── */
                <div className="space-y-4">
                  {rowLayout.map((row) => (
                    <div key={row.rowName}>
                      <div className="flex items-center gap-2 mb-2">
                        <div className="w-6 text-center text-xs font-semibold font-serif text-muted-foreground">
                          {row.rowName}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          ({row.totalSeats} kursi)
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1 ml-8">
                        {(row as any).seats.map((seat: SeatData) => renderSeatButton(seat, undefined, undefined))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                /* ─── Fallback: simple row list ────────────────────────── */
                <>
                  {rowLayout.map((row) => (
                    <div key={row.rowName} className="flex items-center gap-1 mb-1">
                      <div className="w-6 text-center text-xs font-semibold font-serif text-muted-foreground shrink-0">
                        {row.rowName}
                      </div>
                      <div className="flex gap-1">
                        {(row as any).seats.map((seat: SeatData, i: number) => renderSeatButton(seat, undefined, i + 1))}
                      </div>
                    </div>
                  ))}
                </>
              )}

            </div>
          </div>
          </>
          )}
        </div>
      </div>

      {/* Danger Zone */}
      <Card className="border-danger/20">
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-danger">Hapus Semua Kursi</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Hapus semua kursi event ini untuk regenerate ulang dari seat map.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleDeleteAndRegenerate}
              disabled={isDeletingSeats}
              className="text-danger border-danger/30 hover:bg-danger/10"
            >
              {isDeletingSeats ? (
                <Loader2 className="w-3 h-3 mr-1 animate-spin" />
              ) : (
                <Trash2 className="w-3 h-3 mr-1" />
              )}
              Hapus Kursi
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
