'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import {
  ArrowLeft, Download, CheckCircle2, Clock, ScanLine, ShieldAlert,
  Users, RefreshCw, Search, QrCode, Loader2, Wallet, Repeat, CalendarDays,
} from 'lucide-react'

const fmtDateTime = (d: string | null) =>
  d
    ? new Date(d).toLocaleString('id-ID', {
        day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
      })
    : '-'

const SCAN_TYPE_LABELS: Record<string, { label: string; ok: boolean }> = {
  ENTRY: { label: 'Masuk', ok: true },
  FORCE_VALID: { label: 'Force Valid', ok: true },
  RESET_COOLDOWN: { label: 'Reset Cooldown', ok: true },
  RE_ENTRY: { label: 'Re-Entry', ok: true },
  BLOCKED_COOLDOWN: { label: 'Ditolak: Cooldown', ok: false },
  BLOCKED_WRONG_DAY: { label: 'Ditolak: Salah Hari', ok: false },
  BLOCKED_OVERRIDE: { label: 'Ditolak: Override', ok: false },
  FORCE_INVALID: { label: 'Force Invalid', ok: false },
}

interface CheckInStats {
  event: {
    id: string
    title: string
    eventMode: string
    showDates: Array<{ id: string; label: string | null; date: string }>
  }
  summary: {
    totalPaid: number
    checkedIn: number
    notCheckedIn: number
    checkInRate: number
    totalScans: number
    validScans: number
    reEntries: number
    blocked: number
    festivalPassHolders: number
    festivalPassCheckedIn: number
  }
  scanTypeBreakdown: Array<{ type: string; count: number }>
  perUsher: Array<{ name: string; total: number; valid: number; blocked: number; lastScan: string | null }>
  perShowDate: Array<{ showDateId: string; label: string; date: string; entitled: number; checkedIn: number; uniqueEntered: number }>
  recentScans: Array<{
    id: string; scanTime: string; usherName: string | null; isValid: boolean
    scanType: string; reason: string; showDateLabel: string | null
    transactionId: string; customerName: string; seats: string[]
  }>
  attendees: Array<{
    transactionId: string; customerName: string; customerEmail: string
    customerWa: string; seats: string[]; showDateLabel: string | null
    paidAt: string | null; checkInTime: string | null; checkedIn: boolean
  }>
}

export default function CheckInStatsPage() {
  const params = useParams()
  const eventId = params?.id as string

  const [data, setData] = useState<CheckInStats | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [manualTx, setManualTx] = useState<string | null>(null) // transactionId sedang diproses
  const [manualMsg, setManualMsg] = useState<{ txId: string; ok: boolean; msg: string } | null>(null)

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/events/${eventId}/check-in-stats`)
      if (res.ok) setData(await res.json())
    } catch (err) {
      console.error('Failed to fetch check-in stats:', err)
    } finally {
      setIsLoading(false)
    }
  }, [eventId])

  useEffect(() => {
    if (eventId) fetchStats()
  }, [eventId, fetchStats])

  // Search: nama, kode transaksi, atau kursi
  const filteredAttendees = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    if (!q) return data.attendees
    return data.attendees.filter(
      (a) =>
        a.customerName.toLowerCase().includes(q) ||
        a.transactionId.toLowerCase().includes(q) ||
        a.seats.some((s) => s.toLowerCase().includes(q))
    )
  }, [data, search])

  async function handleManualCheckIn(txId: string) {
    if (!confirm(`Check-in manual ${txId}?\n\nGunakan kalau QR rusak/penonton lupa bawa e-tiket.\nAturan jendela waktu (±12 jam) tetap berlaku.`)) return
    setManualTx(txId)
    setManualMsg(null)
    try {
      const res = await fetch('/api/check-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId: txId }),
      })
      const json = await res.json().catch(() => ({}))
      setManualMsg({
        txId,
        ok: json.status === 'VALID' || json.success === true || res.ok,
        msg: json.message || json.error || (res.ok ? 'Check-in berhasil' : 'Check-in gagal'),
      })
      await fetchStats()
    } catch {
      setManualMsg({ txId, ok: false, msg: 'Gagal menghubungi server' })
    } finally {
      setManualTx(null)
    }
  }

  if (isLoading || !data) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-64 bg-muted rounded animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <Card key={i} className="border-border/50 animate-pulse">
              <CardContent className="p-4"><div className="h-16 bg-muted rounded" /></CardContent>
            </Card>
          ))}
        </div>
      </div>
    )
  }

  const s = data.summary
  const isFestival = data.event.eventMode === 'FESTIVAL'

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" asChild className="h-8 w-8">
          <Link href="/admin/events"><ArrowLeft className="w-4 h-4" /></Link>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="font-serif text-2xl font-bold text-charcoal truncate">Statistik Check-In</h1>
          <p className="text-sm text-muted-foreground truncate">{data.event.title}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" asChild className="text-xs">
            <Link href={`/admin/events/${eventId}/finance`}>
              <Wallet className="w-3.5 h-3.5 mr-1.5" /> Keuangan
            </Link>
          </Button>
          <Button variant="outline" size="sm" onClick={fetchStats} className="text-xs">
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh
          </Button>
          <Button size="sm" asChild className="bg-gold hover:bg-gold-dark text-charcoal text-xs">
            <a href={`/api/admin/events/${eventId}/check-in-export`}>
              <Download className="w-3.5 h-3.5 mr-1.5" /> Export Hadir
            </a>
          </Button>
        </div>
      </div>

      {/* Kartu ringkasan */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-emerald-200">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-emerald-600">
              <CheckCircle2 className="w-4 h-4" />
              <p className="text-xs font-medium">Sudah Check-In</p>
            </div>
            <p className="text-3xl font-bold text-charcoal mt-2">{s.checkedIn}</p>
            <p className="text-xs text-muted-foreground">dari {s.totalPaid} penonton ({s.checkInRate}%)</p>
          </CardContent>
        </Card>
        <Card className="border-border/50">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Clock className="w-4 h-4" />
              <p className="text-xs font-medium">Belum Check-In</p>
            </div>
            <p className="text-3xl font-bold text-charcoal mt-2">{s.notCheckedIn}</p>
            <p className="text-xs text-muted-foreground">belum scan di pintu</p>
          </CardContent>
        </Card>
        <Card className="border-border/50">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-blue-600">
              <ScanLine className="w-4 h-4" />
              <p className="text-xs font-medium">Total Scan</p>
            </div>
            <p className="text-3xl font-bold text-charcoal mt-2">{s.totalScans}</p>
            <p className="text-xs text-muted-foreground">{s.validScans} valid · {s.reEntries} re-entry</p>
          </CardContent>
        </Card>
        <Card className="border-red-200">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-red-500">
              <ShieldAlert className="w-4 h-4" />
              <p className="text-xs font-medium">Ditolak / Blokir</p>
            </div>
            <p className="text-3xl font-bold text-charcoal mt-2">{s.blocked}</p>
            <p className="text-xs text-muted-foreground">cooldown, salah hari, override</p>
          </CardContent>
        </Card>
      </div>

      {/* Progress bar kehadiran */}
      <Card className="border-border/50">
        <CardContent className="p-5">
          <div className="flex items-center justify-between mb-2">
            <p className="text-sm font-medium text-charcoal">Tingkat Kehadiran</p>
            <p className="text-sm font-bold text-emerald-600">{s.checkInRate}%</p>
          </div>
          <div className="h-3 bg-gray-100 rounded-full overflow-hidden flex">
            <div
              className="h-full bg-emerald-500 transition-all"
              style={{ width: `${s.checkInRate}%` }}
            />
          </div>
          {isFestival && (
            <p className="text-xs text-muted-foreground mt-3">
              Festival pass: {s.festivalPassCheckedIn}/{s.festivalPassHolders} pemegang pass sudah check-in (1 QR dipakai berulang tiap hari).
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Per hari tayang */}
        {data.perShowDate.length > 0 && (
          <Card className="border-border/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-serif flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-gold" /> Per Hari Tayang
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {data.perShowDate.map((sd) => (
                <div key={sd.showDateId} className="flex items-center justify-between rounded-lg border border-border/50 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-charcoal truncate">{sd.label}</p>
                    <p className="text-[11px] text-muted-foreground">{sd.entitled} tiket untuk hari ini</p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-bold text-emerald-600">{sd.checkedIn}</p>
                    <p className="text-[10px] text-muted-foreground">{sd.uniqueEntered} QR unik masuk</p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Per usher */}
        <Card className="border-border/50">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-serif flex items-center gap-2">
              <Users className="w-4 h-4 text-gold" /> Aktivitas Usher
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.perUsher.length === 0 && (
              <p className="text-xs text-muted-foreground italic">Belum ada aktivitas scan.</p>
            )}
            {data.perUsher.map((u) => (
              <div key={u.name} className="flex items-center justify-between rounded-lg border border-border/50 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-charcoal truncate">{u.name}</p>
                  <p className="text-[11px] text-muted-foreground">terakhir scan {fmtDateTime(u.lastScan)}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant="secondary" className="bg-emerald-50 text-emerald-700 text-[10px]">{u.valid} valid</Badge>
                  {u.blocked > 0 && (
                    <Badge variant="secondary" className="bg-red-50 text-red-600 text-[10px]">{u.blocked} blokir</Badge>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Scan type breakdown + scan terbaru */}
      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-serif flex items-center gap-2">
            <QrCode className="w-4 h-4 text-gold" /> Scan Terbaru (50 terakhir)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {data.scanTypeBreakdown.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pb-2">
              {data.scanTypeBreakdown.map((t) => {
                const meta = SCAN_TYPE_LABELS[t.type] || { label: t.type, ok: !t.type.startsWith('BLOCKED') }
                return (
                  <Badge key={t.type} variant="secondary" className={`text-[10px] ${meta.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
                    {meta.label}: {t.count}
                  </Badge>
                )
              })}
            </div>
          )}
          {data.recentScans.length === 0 && (
            <p className="text-xs text-muted-foreground italic">Belum ada scan tercatat.</p>
          )}
          {data.recentScans.map((sc) => {
            const meta = SCAN_TYPE_LABELS[sc.scanType] || { label: sc.scanType, ok: sc.isValid }
            return (
              <div key={sc.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/50 px-3 py-2">
                <Badge variant="secondary" className={`text-[10px] ${meta.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
                  {meta.label}
                </Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-charcoal truncate">
                    {sc.customerName} <span className="text-muted-foreground font-normal">· {sc.seats.join(', ') || sc.transactionId}</span>
                  </p>
                  <p className="text-[11px] text-muted-foreground truncate">
                    {fmtDateTime(sc.scanTime)} oleh {sc.usherName || '—'}{sc.showDateLabel ? ` · ${sc.showDateLabel}` : ''}{!sc.isValid && sc.reason ? ` · ${sc.reason}` : ''}
                  </p>
                </div>
              </div>
            )
          })}
        </CardContent>
      </Card>

      {/* Daftar penonton + manual check-in */}
      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle className="text-base font-serif flex items-center gap-2">
              <Users className="w-4 h-4 text-gold" /> Daftar Penonton ({data.attendees.length})
            </CardTitle>
            <div className="relative ml-auto w-full sm:w-72">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama / kode / kursi…"
                className="pl-8 h-8 text-sm"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          {manualMsg && (
            <div className={`rounded-lg px-3 py-2 text-xs ${manualMsg.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
              {manualMsg.txId}: {manualMsg.msg}
            </div>
          )}
          {filteredAttendees.length === 0 && (
            <p className="text-xs text-muted-foreground italic">
              {search ? 'Tidak ada penonton yang cocok dengan pencarian.' : 'Belum ada transaksi berbayar.'}
            </p>
          )}
          {filteredAttendees.slice(0, 100).map((a) => (
            <div key={a.transactionId} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/50 px-3 py-2">
              <Badge variant="secondary" className={`text-[10px] shrink-0 ${a.checkedIn ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
                {a.checkedIn ? 'MASUK' : 'BELUM'}
              </Badge>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-charcoal truncate">
                  {a.customerName} <span className="text-muted-foreground font-normal text-xs">· {a.seats.join(', ') || '—'}</span>
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  {a.transactionId}{a.showDateLabel ? ` · ${a.showDateLabel}` : ''} · bayar {fmtDateTime(a.paidAt)}
                  {a.checkedIn ? ` · masuk ${fmtDateTime(a.checkInTime)}` : ''}
                </p>
              </div>
              {!a.checkedIn && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px]"
                  disabled={manualTx !== null}
                  onClick={() => handleManualCheckIn(a.transactionId)}
                  title="Check-in manual tanpa QR — jendela waktu ±12 jam tetap berlaku"
                >
                  {manualTx === a.transactionId ? (
                    <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                  ) : (
                    <Repeat className="w-3 h-3 mr-1" />
                  )}
                  Check-In Manual
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
