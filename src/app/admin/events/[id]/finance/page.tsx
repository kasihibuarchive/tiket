'use client'

import { useState, useEffect, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  ArrowLeft, Download, Printer, Ticket, Wallet, Receipt,
  ShoppingBag, MapPin, Calendar, CheckCircle2, Clock,
  TrendingUp, CircleDollarSign, Users, CreditCard, ScanLine,
} from 'lucide-react'

const fmt = (n: number) => 'Rp ' + Math.round(n).toLocaleString('id-ID')
const fmtDate = (d: string) => new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
const fmtShortDate = (d: string) => new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })

const PAYMENT_LABELS: Record<string, string> = {
  QRIS: 'QRIS', BCAVA: 'BCA VA', BNIVA: 'BNI VA', BRIVA: 'BRI VA',
  MANDIRIVA: 'Mandiri VA', PERMATAVA: 'Permata VA', OVO: 'OVO',
  DANA: 'DANA', SHOPEEPAY: 'ShopeePay', ALFAMART: 'Alfamart',
  INDOMARET: 'Indomaret', UNKNOWN: 'Lainnya',
}

interface FinanceData {
  event: {
    id: string; title: string; category: string; showDate: string;
    location: string; posterUrl: string | null; isPublished: boolean;
    isCompleted: boolean; adminFeeQris: number; adminFeeNonQris: number;
    eventMode?: string;
    showDates: Array<{ id: string; date: string; label: string | null; openGate?: string | null }>;
    priceCategories: Array<{ id: string; name: string; price: number; colorCode: string; packageType?: string | null; applicableDayIds?: string | null }>;
  }
  summary: {
    grossRevenue: number; adminFeeRevenue: number; merchRevenue: number;
    ticketRevenue: number; netRevenue: number; discountGiven: number;
    totalTickets: number; checkedIn: number; totalPaidTransactions: number;
    pendingCount: number; expiredCount: number; failedCount: number; cancelledCount: number;
    checkInRate: number; soldRate: number; adminFeePct: number;
    // Festival-specific
    festivalTicketCount?: number;
    festivalTransactionCount?: number;
    festivalGrossRevenue?: number;
    festivalNetRevenue?: number;
    festivalAdminFee?: number;
    festivalScannedDays?: number;
    festivalTotalScans?: number;
  }
  seatSummary: { total: number; available: number; sold: number; invitation: number; locked: number; unavailable: number }
  categoryBreakdown: Array<{ name: string; price: number; color: string; count: number; grossRevenue: number }>
  showDateBreakdown: Array<{ label: string; date: string; grossRevenue: number; adminFee: number; netRevenue: number; ticketCount: number; transactions: number }>
  festivalPackageBreakdown?: Array<{
    packageType: string; packageName: string; daysCount: number;
    ticketCount: number; transactions: number;
    grossRevenue: number; adminFee: number; netRevenue: number;
  }>
  paymentMethodBreakdown: Array<{ method: string; count: number; grossRevenue: number; adminFee: number; netRevenue: number }>
  revenueTimeline: Array<{ date: string; gross: number; net: number; tickets: number }>
  transactions: Array<{
    transactionId: string; customerName: string; seatCount: number;
    rawSeatCount?: number; isFestival?: boolean;
    seatCodes: string[]; totalAmount: number; adminFeeApplied: number;
    netAmount: number; merchTotal: number; paymentMethod: string | null;
    paidAt: string | null; checkedIn: boolean; promoCode: string | null;
    showDateId: string | null;
  }>
}

type ViewMode = 'gross' | 'net'

export default function EventFinancePage() {
  const params = useParams()
  const router = useRouter()
  const eventId = params.id as string
  const printRef = useRef<HTMLDivElement>(null)

  const [data, setData] = useState<FinanceData | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [viewMode, setViewMode] = useState<ViewMode>('net')

  useEffect(() => {
    async function fetchFinance() {
      try {
        const res = await fetch(`/api/admin/events/${eventId}/finance`)
        if (res.ok) setData(await res.json())
      } catch (err) {
        console.error('Failed to fetch finance:', err)
      } finally {
        setIsLoading(false)
      }
    }
    fetchFinance()
  }, [eventId])

  const handleDownloadPDF = () => {
    const printWindow = window.open('', '_blank')
    if (!printWindow || !data) return

    const s = data.summary
    const isNet = viewMode === 'net'
    const catNetRatio = s.grossRevenue > 0 ? s.netRevenue / s.grossRevenue : 1
    const modeLabel = isNet ? 'Bersih' : 'Kotor'
    const mainRevenue = isNet ? s.netRevenue : s.grossRevenue

    const html = `
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Laporan Keuangan ${modeLabel} - ${data.event.title}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Inter', -apple-system, sans-serif; color: #1a1a2e; font-size: 11px; line-height: 1.5; padding: 24px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 24px; border-bottom: 3px solid #C8A951; padding-bottom: 16px; }
    .header h1 { font-size: 18px; font-weight: 700; color: #1a1a2e; }
    .header .subtitle { font-size: 10px; color: #666; margin-top: 4px; }
    .header .brand { text-align: right; }
    .header .brand-name { font-size: 14px; font-weight: 700; color: #C8A951; }
    .header .brand-sub { font-size: 9px; color: #999; }
    .mode-badge { display: inline-block; padding: 2px 10px; border-radius: 20px; font-size: 9px; font-weight: 700; letter-spacing: 0.5px; margin-bottom: 16px; }
    .mode-badge.bersih { background: #ecfdf5; color: #059669; }
    .mode-badge.kotor { background: #fffbeb; color: #b45309; }
    .section { margin-bottom: 20px; }
    .section-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #1a1a2e; margin-bottom: 8px; padding-bottom: 4px; border-bottom: 1px solid #e5e7eb; }
    .stat-grid { display: grid; grid-template-columns: repeat(${isNet ? '4' : '5'}, 1fr); gap: 12px; margin-bottom: 16px; }
    .stat-box { border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px; }
    .stat-box .label { font-size: 9px; text-transform: uppercase; color: #888; letter-spacing: 0.5px; }
    .stat-box .value { font-size: 16px; font-weight: 700; color: #1a1a2e; margin-top: 2px; }
    .stat-box .sub { font-size: 8px; color: #aaa; margin-top: 2px; }
    .stat-box.highlight .value { color: #C8A951; }
    .stat-box.emerald .value { color: #059669; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 10px; }
    th { background: #f9fafb; text-align: left; padding: 6px 8px; border-bottom: 2px solid #e5e7eb; font-weight: 600; color: #666; font-size: 9px; text-transform: uppercase; }
    td { padding: 5px 8px; border-bottom: 1px solid #f3f4f6; }
    tr:nth-child(even) { background: #fafbfc; }
    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .badge { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 8px; font-weight: 600; background: #f3f4f6; color: #666; }
    .badge-green { background: #ecfdf5; color: #22c55e; }
    .badge-amber { background: #fffbeb; color: #b45309; }
    .footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid #e5e7eb; display: flex; justify-content: space-between; font-size: 8px; color: #aaa; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${data.event.title}</h1>
      <div class="subtitle">${data.event.category} &middot; ${fmtDate(data.event.showDate)} &middot; ${data.event.location}</div>
    </div>
    <div class="brand">
      <div class="brand-name">TEATERAN</div>
      <div class="brand-sub">Laporan Keuangan</div>
      <div class="brand-sub">Dicetak: ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
    </div>
  </div>

  <div class="mode-badge ${isNet ? 'bersih' : 'kotor'}">MODE ${modeLabel.toUpperCase()}</div>

  <div class="stat-grid">
    <div class="stat-box ${isNet ? 'emerald' : 'highlight'}">
      <div class="label">Pendapatan ${modeLabel}</div>
      <div class="value">${fmt(mainRevenue)}</div>
      <div class="sub">${s.totalPaidTransactions} transaksi</div>
    </div>
    <div class="stat-box">
      <div class="label">Tiket Terjual</div>
      <div class="value">${s.totalTickets}</div>
      <div class="sub">${s.soldRate}% terjual</div>
    </div>
    <div class="stat-box">
      <div class="label">Merchandise</div>
      <div class="value">${fmt(s.merchRevenue)}</div>
    </div>
    <div class="stat-box">
      <div class="label">Diskon Promo</div>
      <div class="value" style="color:#3b82f6;">${fmt(s.discountGiven)}</div>
    </div>
    ${!isNet ? `
    <div class="stat-box">
      <div class="label">Biaya Admin</div>
      <div class="value" style="color:#f59e0b;">${fmt(s.adminFeeRevenue)}</div>
      <div class="sub">${s.adminFeePct}% dari kotor</div>
    </div>` : ''}
  </div>

  ${data.categoryBreakdown.length > 0 ? `
  <div class="section">
    <div class="section-title">Rincian Per Kategori</div>
    <table>
      <thead>
        <tr>
          <th>Kategori</th>
          <th class="text-right">Harga</th>
          <th class="text-center">Terjual</th>
          <th class="text-right">Pendapatan ${modeLabel}</th>
        </tr>
      </thead>
      <tbody>
        ${data.categoryBreakdown.map(cat => `
          <tr>
            <td><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${cat.color};margin-right:6px;vertical-align:middle;"></span>${cat.name}</td>
            <td class="text-right">${fmt(cat.price)}</td>
            <td class="text-center">${cat.count}</td>
            <td class="text-right" style="font-weight:600;">${fmt(isNet ? Math.round(cat.grossRevenue * catNetRatio) : cat.grossRevenue)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  </div>` : ''}

  ${data.showDateBreakdown.length > 1 ? `
  <div class="section">
    <div class="section-title">Rincian Per Hari${data.event.eventMode === 'FESTIVAL' ? ' (Tiket Reguler Saja)' : ''}</div>
    <table>
      <thead>
        <tr>
          <th>Hari</th>
          <th>Tanggal</th>
          <th class="text-center">Tiket</th>
          <th class="text-center">Transaksi</th>
          ${!isNet ? '<th class="text-right">Kotor</th><th class="text-right">Admin</th>' : ''}
          <th class="text-right">Pendapatan ${modeLabel}</th>
        </tr>
      </thead>
      <tbody>
        ${data.showDateBreakdown.map(sd => `
          <tr>
            <td>${sd.label}</td>
            <td>${fmtShortDate(sd.date)}</td>
            <td class="text-center">${sd.ticketCount}</td>
            <td class="text-center">${sd.transactions}</td>
            ${!isNet ? `<td class="text-right">${fmt(sd.grossRevenue)}</td><td class="text-right" style="color:#f59e0b;">${fmt(sd.adminFee)}</td>` : ''}
            <td class="text-right" style="font-weight:600;">${fmt(isNet ? sd.netRevenue : sd.grossRevenue)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  </div>` : ''}

  ${data.festivalPackageBreakdown && data.festivalPackageBreakdown.length > 0 ? `
  <div class="section">
    <div class="section-title">Rincian Paket Festival (${data.summary.festivalTicketCount || 0} tiket &middot; ${data.summary.festivalTransactionCount || 0} transaksi)</div>
    <table>
      <thead>
        <tr>
          <th>Paket</th>
          <th>Tipe</th>
          <th class="text-center">Hari</th>
          <th class="text-center">Tiket</th>
          <th class="text-center">Transaksi</th>
          ${!isNet ? '<th class="text-right">Kotor</th><th class="text-right">Admin</th>' : ''}
          <th class="text-right">Pendapatan ${modeLabel}</th>
        </tr>
      </thead>
      <tbody>
        ${data.festivalPackageBreakdown.map(fp => {
          const typeLabel = fp.packageType === 'FULL' ? 'Full Pass' : fp.packageType === 'MULTI' ? 'Multi-Day' : 'Single Day'
          return `
          <tr>
            <td>${fp.packageName}</td>
            <td>${typeLabel}</td>
            <td class="text-center">${fp.daysCount}</td>
            <td class="text-center">${fp.ticketCount}</td>
            <td class="text-center">${fp.transactions}</td>
            ${!isNet ? `<td class="text-right">${fmt(fp.grossRevenue)}</td><td class="text-right" style="color:#f59e0b;">${fmt(fp.adminFee)}</td>` : ''}
            <td class="text-right" style="font-weight:600;">${fmt(isNet ? fp.netRevenue : fp.grossRevenue)}</td>
          </tr>
        `}).join('')}
        <tr style="border-top:2px solid #e5e7eb;font-weight:600;background:#faf5ff;">
          <td colspan="3">Total Festival</td>
          <td class="text-center">${data.summary.festivalTicketCount || 0}</td>
          <td class="text-center">${data.summary.festivalTransactionCount || 0}</td>
          ${!isNet ? `<td class="text-right">${fmt(data.summary.festivalGrossRevenue || 0)}</td><td class="text-right" style="color:#f59e0b;">${fmt(data.summary.festivalAdminFee || 0)}</td>` : ''}
          <td class="text-right" style="color:#047857;">${fmt(data.summary.festivalNetRevenue || 0)}</td>
        </tr>
      </tbody>
    </table>
  </div>` : ''}

  ${data.paymentMethodBreakdown.length > 0 ? `
  <div class="section">
    <div class="section-title">Rincian Per Metode Pembayaran</div>
    <table>
      <thead>
        <tr>
          <th>Metode</th>
          <th class="text-center">Transaksi</th>
          ${!isNet ? '<th class="text-right">Kotor</th><th class="text-right">Admin</th>' : ''}
          <th class="text-right">Pendapatan ${modeLabel}</th>
        </tr>
      </thead>
      <tbody>
        ${data.paymentMethodBreakdown.map(pm => `
          <tr>
            <td>${PAYMENT_LABELS[pm.method] || pm.method}</td>
            <td class="text-center">${pm.count}</td>
            ${!isNet ? `<td class="text-right">${fmt(pm.grossRevenue)}</td><td class="text-right" style="color:#f59e0b;">${fmt(pm.adminFee)}</td>` : ''}
            <td class="text-right" style="font-weight:600;">${fmt(isNet ? pm.netRevenue : pm.grossRevenue)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  </div>` : ''}

  <div class="section">
    <div class="section-title">Daftar Transaksi (${data.transactions.length})</div>
    <table>
      <thead>
        <tr>
          <th>ID</th>
          <th>Pembeli</th>
          <th class="text-center">Tiket</th>
          ${!isNet ? '<th class="text-right">Kotor</th><th class="text-right">Admin</th>' : ''}
          <th class="text-right">${modeLabel}</th>
          <th>Metode</th>
          <th>Promo</th>
          <th class="text-center">Check-In</th>
          <th>Tgl Bayar</th>
        </tr>
      </thead>
      <tbody>
        ${data.transactions.map(tx => `
          <tr>
            <td style="font-family:monospace;font-size:9px;">${tx.transactionId}</td>
            <td>${tx.customerName}</td>
            <td class="text-center">${tx.seatCount}</td>
            ${!isNet ? `<td class="text-right">${fmt(tx.totalAmount)}</td><td class="text-right" style="color:#f59e0b;">${fmt(tx.adminFeeApplied)}</td>` : ''}
            <td class="text-right" style="font-weight:600;">${fmt(isNet ? tx.netAmount : tx.totalAmount)}</td>
            <td><span class="badge">${PAYMENT_LABELS[tx.paymentMethod || ''] || tx.paymentMethod || '-'}</span></td>
            <td>${tx.promoCode ? `<span class="badge badge-amber">${tx.promoCode}</span>` : '-'}</td>
            <td class="text-center">${tx.checkedIn ? '<span class="badge badge-green">&check;</span>' : '&cross;'}</td>
            <td>${tx.paidAt ? fmtShortDate(tx.paidAt) : '-'}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  </div>

  <div class="footer">
    <span>Laporan ini dihasilkan secara otomatis oleh Teateran &middot; Mode ${modeLabel} &middot; ${new Date().toLocaleDateString('id-ID')}</span>
    <span>Halaman 1 dari 1</span>
  </div>
</body>
</html>`

    printWindow.document.write(html)
    printWindow.document.close()
    setTimeout(() => {
      printWindow.print()
    }, 500)
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="h-8 bg-muted rounded w-64 animate-pulse" />
        <div className="grid grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <div key={i} className="h-24 bg-muted rounded-lg animate-pulse" />)}
        </div>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="text-center py-16">
        <p className="text-muted-foreground">Gagal memuat data keuangan</p>
        <Button variant="outline" onClick={() => router.back()} className="mt-4">Kembali</Button>
      </div>
    )
  }

  const s = data.summary
  const isNet = viewMode === 'net'
  const catNetRatio = s.grossRevenue > 0 ? s.netRevenue / s.grossRevenue : 1

  return (
    <div ref={printRef} className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => router.back()} className="text-muted-foreground">
            <ArrowLeft className="w-4 h-4 mr-1" />
            Kembali
          </Button>
          <div>
            <h1 className="font-serif text-xl font-bold text-charcoal flex items-center gap-2">
              {data.event.title}
              {data.event.eventMode === 'FESTIVAL' && (
                <Badge variant="secondary" className="text-[10px] bg-purple-100 text-purple-700">
                  Festival Mode
                </Badge>
              )}
            </h1>
            <p className="text-xs text-muted-foreground flex items-center gap-2 mt-0.5">
              <Calendar className="w-3 h-3" /> {fmtDate(data.event.showDate)}
              <MapPin className="w-3 h-3 ml-1" /> {data.event.location}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {/* ── Link ke Statistik Check-In (halaman operasional terkait) ── */}
          <Button variant="outline" size="sm" asChild className="h-8 text-xs">
            <Link href={`/admin/events/${eventId}/check-in`}>
              <ScanLine className="w-3.5 h-3.5 mr-1.5" /> Statistik Check-In
            </Link>
          </Button>
          {/* ── Kotor / Bersih Toggle ── */}
          <div className="flex items-center bg-muted rounded-full p-1 border border-border/50">
            <button
              onClick={() => setViewMode('gross')}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all ${
                viewMode === 'gross'
                  ? 'bg-charcoal text-gold shadow-sm'
                  : 'text-muted-foreground hover:text-charcoal'
              }`}
            >
              Kotor
            </button>
            <button
              onClick={() => setViewMode('net')}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all ${
                viewMode === 'net'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-muted-foreground hover:text-charcoal'
              }`}
            >
              Bersih
            </button>
          </div>
          <Button onClick={handleDownloadPDF} className="bg-charcoal hover:bg-charcoal/90 text-gold" size="sm">
            <Download className="w-4 h-4 mr-2" />
            Download PDF
          </Button>
        </div>
      </div>

      {/* ── View Mode Indicator ── */}
      {isNet ? (
        <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200/50 rounded-lg px-4 py-2">
          <TrendingUp className="w-4 h-4 text-emerald-600" />
          <p className="text-xs text-emerald-700">
            <span className="font-semibold">Mode Bersih</span> — Hanya menampilkan pendapatan yang masuk rekening. Biaya admin &amp; angka kotor disembunyikan.
          </p>
        </div>
      ) : (
        <div className="flex items-center gap-2 bg-gold/5 border border-gold/20 rounded-lg px-4 py-2">
          <CircleDollarSign className="w-4 h-4 text-gold" />
          <p className="text-xs text-charcoal/70">
            <span className="font-semibold text-charcoal">Mode Kotor</span> — Total uang masuk sebelum dipotong biaya admin. Kolom Bersih &amp; Admin ditampilkan untuk perbandingan.
          </p>
        </div>
      )}

      {/* ── Summary Cards ── */}
      <div className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-${isNet ? '5' : '6'} gap-4`}>
        {isNet ? (
          <>
            {/* ── BERSIH MODE CARDS ── */}
            <Card className="border-emerald-200/50 ring-1 ring-emerald-200/30">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                  <p className="text-[10px] uppercase tracking-wider text-emerald-600">Pendapatan Bersih</p>
                </div>
                <p className="text-lg font-bold text-charcoal">{fmt(s.netRevenue)}</p>
                <p className="text-[10px] text-muted-foreground">{s.totalPaidTransactions} transaksi</p>
              </CardContent>
            </Card>

            <Card className="border-border/50">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <Ticket className="w-4 h-4 text-charcoal" />
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Tiket</p>
                </div>
                <p className="text-lg font-bold text-charcoal">{s.totalTickets}</p>
                <p className="text-[10px] text-muted-foreground">{s.soldRate}% terjual &middot; {s.checkedIn} check-in</p>
              </CardContent>
            </Card>

            <Card className="border-border/50">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <ShoppingBag className="w-4 h-4 text-purple-600" />
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Merch</p>
                </div>
                <p className="text-lg font-bold text-charcoal">{fmt(s.merchRevenue)}</p>
              </CardContent>
            </Card>

            <Card className="border-border/50">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <Wallet className="w-4 h-4 text-blue-500" />
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Diskon</p>
                </div>
                <p className="text-lg font-bold text-blue-500">{fmt(s.discountGiven)}</p>
                <p className="text-[10px] text-blue-400">dari promo code</p>
              </CardContent>
            </Card>

            <Card className="border-border/50">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <Users className="w-4 h-4 text-charcoal" />
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Check-In</p>
                </div>
                <p className="text-lg font-bold text-charcoal">{s.checkInRate}%</p>
                <p className="text-[10px] text-muted-foreground">{s.checkedIn} dari {s.totalPaidTransactions} trx</p>
              </CardContent>
            </Card>
          </>
        ) : (
          <>
            {/* ── KOTOR MODE CARDS ── */}
            <Card className="border-gold/30 ring-1 ring-gold/20">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <CircleDollarSign className="w-4 h-4 text-gold" />
                  <p className="text-[10px] uppercase tracking-wider text-gold">Pendapatan Kotor</p>
                </div>
                <p className="text-lg font-bold text-charcoal">{fmt(s.grossRevenue)}</p>
                <p className="text-[10px] text-muted-foreground">{s.totalPaidTransactions} transaksi</p>
              </CardContent>
            </Card>

            <Card className="border-emerald-200/50 ring-1 ring-emerald-200/30">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                  <p className="text-[10px] uppercase tracking-wider text-emerald-600">Pendapatan Bersih</p>
                </div>
                <p className="text-lg font-bold text-emerald-600">{fmt(s.netRevenue)}</p>
                <p className="text-[10px] text-muted-foreground">Kotor − Admin</p>
              </CardContent>
            </Card>

            <Card className="border-border/50">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <Receipt className="w-4 h-4 text-orange-500" />
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Biaya Admin</p>
                </div>
                <p className="text-lg font-bold text-orange-500">{fmt(s.adminFeeRevenue)}</p>
                <p className="text-[10px] text-orange-400">{s.adminFeePct}% dari kotor</p>
              </CardContent>
            </Card>

            <Card className="border-border/50">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <Ticket className="w-4 h-4 text-charcoal" />
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Tiket</p>
                </div>
                <p className="text-lg font-bold text-charcoal">{s.totalTickets}</p>
                <p className="text-[10px] text-muted-foreground">{s.soldRate}% terjual</p>
              </CardContent>
            </Card>

            <Card className="border-border/50">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <ShoppingBag className="w-4 h-4 text-purple-600" />
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Merch</p>
                </div>
                <p className="text-lg font-bold text-charcoal">{fmt(s.merchRevenue)}</p>
              </CardContent>
            </Card>

            <Card className="border-border/50">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-1">
                  <Wallet className="w-4 h-4 text-blue-500" />
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Diskon</p>
                </div>
                <p className="text-lg font-bold text-blue-500">{fmt(s.discountGiven)}</p>
                <p className="text-[10px] text-blue-400">dari promo code</p>
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {/* ── Transaction Status ── */}
      <div className="flex items-center gap-4 text-xs">
        <span className="text-emerald-600 font-semibold">{s.totalPaidTransactions} Dibayar</span>
        {s.pendingCount > 0 && <span className="text-yellow-600">{s.pendingCount} Pending</span>}
        {s.expiredCount > 0 && <span className="text-gray-500">{s.expiredCount} Expired</span>}
        {s.failedCount > 0 && <span className="text-red-500">{s.failedCount} Gagal</span>}
        {s.cancelledCount > 0 && <span className="text-slate-500">{s.cancelledCount} Dibatalkan</span>}
      </div>

      {/* ── Category Breakdown ── */}
      {data.categoryBreakdown.length > 0 && (
        <Card className="border-border/50">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-charcoal flex items-center gap-2">
              <Ticket className="w-4 h-4 text-gold" />
              Rincian Per Kategori
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border/50">
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Kategori</th>
                    <th className="text-right py-2 px-2 text-muted-foreground font-medium">Harga</th>
                    <th className="text-center py-2 px-2 text-muted-foreground font-medium">Terjual</th>
                    <th className="text-right py-2 px-2 text-muted-foreground font-medium">Pendapatan {isNet ? 'Bersih' : 'Kotor'}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.categoryBreakdown.map((cat, idx) => (
                    <tr key={idx} className="border-b border-border/20">
                      <td className="py-2 px-2">
                        <div className="flex items-center gap-2">
                          <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: cat.color }} />
                          <span className="font-medium text-charcoal">{cat.name}</span>
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right text-charcoal">{fmt(cat.price)}</td>
                      <td className="py-2 px-2 text-center text-charcoal">{cat.count}</td>
                      <td className="py-2 px-2 text-right font-semibold text-charcoal">
                        {fmt(isNet ? Math.round(cat.grossRevenue * catNetRatio) : cat.grossRevenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Multi-Day Breakdown ── */}
      {data.showDateBreakdown.length > 1 && (
        <Card className="border-border/50">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-charcoal flex items-center gap-2">
              <Calendar className="w-4 h-4 text-gold" />
              Rincian Per Hari
              {data.event.eventMode === 'FESTIVAL' && (
                <Badge variant="secondary" className="text-[9px] bg-purple-100 text-purple-700 ml-1">
                  Tiket Reguler Saja
                </Badge>
              )}
            </CardTitle>
            {data.event.eventMode === 'FESTIVAL' && (
              <p className="text-[10px] text-muted-foreground mt-1">
                Hanya transaksi single-day. Pendapatan paket festival (multi-day/full pass) ditampilkan di bagian &quot;Rincian Paket Festival&quot; di bawah.
              </p>
            )}
          </CardHeader>
          <CardContent className="pt-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border/50">
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Hari</th>
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Tanggal</th>
                    <th className="text-center py-2 px-2 text-muted-foreground font-medium">Tiket</th>
                    <th className="text-center py-2 px-2 text-muted-foreground font-medium">Transaksi</th>
                    {!isNet && <th className="text-right py-2 px-2 text-muted-foreground font-medium">Kotor</th>}
                    {!isNet && <th className="text-right py-2 px-2 text-muted-foreground font-medium">Admin</th>}
                    <th className="text-right py-2 px-2 text-muted-foreground font-medium">Pendapatan {isNet ? 'Bersih' : 'Bersih'}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.showDateBreakdown.map((sd, idx) => (
                    <tr key={idx} className="border-b border-border/20">
                      <td className="py-2 px-2 font-medium text-charcoal">{sd.label}</td>
                      <td className="py-2 px-2 text-muted-foreground">{fmtShortDate(sd.date)}</td>
                      <td className="py-2 px-2 text-center text-charcoal">{sd.ticketCount}</td>
                      <td className="py-2 px-2 text-center text-charcoal">{sd.transactions}</td>
                      {!isNet && <td className="py-2 px-2 text-right text-charcoal">{fmt(sd.grossRevenue)}</td>}
                      {!isNet && <td className="py-2 px-2 text-right text-orange-500">{fmt(sd.adminFee)}</td>}
                      <td className="py-2 px-2 text-right font-semibold text-emerald-600">{fmt(sd.netRevenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Festival Package Breakdown ── */}
      {data.festivalPackageBreakdown && data.festivalPackageBreakdown.length > 0 && (
        <Card className="border-purple-200/50 ring-1 ring-purple-200/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-charcoal flex items-center gap-2">
              <Users className="w-4 h-4 text-purple-600" />
              Rincian Paket Festival
              <Badge variant="secondary" className="text-[9px] bg-purple-100 text-purple-700">
                {data.summary.festivalTicketCount || 0} tiket &middot; {data.summary.festivalTransactionCount || 0} transaksi
              </Badge>
            </CardTitle>
            <p className="text-[10px] text-muted-foreground mt-1">
              Pendapatan paket festival tidak diatribusikan ke hari tertentu karena satu paket mencakup beberapa hari. Hitungan tiket = paket (bukan seat entries).
            </p>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border/50">
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Paket</th>
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Tipe</th>
                    <th className="text-center py-2 px-2 text-muted-foreground font-medium">Hari</th>
                    <th className="text-center py-2 px-2 text-muted-foreground font-medium">Tiket</th>
                    <th className="text-center py-2 px-2 text-muted-foreground font-medium">Transaksi</th>
                    {!isNet && <th className="text-right py-2 px-2 text-muted-foreground font-medium">Kotor</th>}
                    {!isNet && <th className="text-right py-2 px-2 text-muted-foreground font-medium">Admin</th>}
                    <th className="text-right py-2 px-2 text-muted-foreground font-medium">Pendapatan {isNet ? 'Bersih' : 'Bersih'}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.festivalPackageBreakdown.map((fp, idx) => {
                    const typeLabel = fp.packageType === 'FULL' ? 'Full Pass' : fp.packageType === 'MULTI' ? 'Multi-Day' : 'Single Day'
                    return (
                      <tr key={idx} className="border-b border-border/20">
                        <td className="py-2 px-2 font-medium text-charcoal">{fp.packageName}</td>
                        <td className="py-2 px-2">
                          <Badge variant="secondary" className="text-[9px] bg-purple-100 text-purple-700">{typeLabel}</Badge>
                        </td>
                        <td className="py-2 px-2 text-center text-charcoal">{fp.daysCount}</td>
                        <td className="py-2 px-2 text-center text-charcoal">{fp.ticketCount}</td>
                        <td className="py-2 px-2 text-center text-charcoal">{fp.transactions}</td>
                        {!isNet && <td className="py-2 px-2 text-right text-charcoal">{fmt(fp.grossRevenue)}</td>}
                        {!isNet && <td className="py-2 px-2 text-right text-orange-500">{fmt(fp.adminFee)}</td>}
                        <td className="py-2 px-2 text-right font-semibold text-emerald-600">{fmt(fp.netRevenue)}</td>
                      </tr>
                    )
                  })}
                  {/* Total row */}
                  <tr className="border-t-2 border-border/50 bg-purple-50/30 font-semibold">
                    <td className="py-2 px-2 text-charcoal" colSpan={3}>Total Festival</td>
                    <td className="py-2 px-2 text-center text-charcoal">{data.summary.festivalTicketCount || 0}</td>
                    <td className="py-2 px-2 text-center text-charcoal">{data.summary.festivalTransactionCount || 0}</td>
                    {!isNet && <td className="py-2 px-2 text-right text-charcoal">{fmt(data.summary.festivalGrossRevenue || 0)}</td>}
                    {!isNet && <td className="py-2 px-2 text-right text-orange-500">{fmt(data.summary.festivalAdminFee || 0)}</td>}
                    <td className="py-2 px-2 text-right text-emerald-700">{fmt(data.summary.festivalNetRevenue || 0)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {/* Festival scan stats */}
            {data.event.eventMode === 'FESTIVAL' && (data.summary.festivalTotalScans || 0) > 0 && (
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-purple-50/50 border border-purple-200/40 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wider text-purple-600">Hari Discan</p>
                  <p className="text-base font-bold text-charcoal">
                    {data.summary.festivalScannedDays || 0}
                    <span className="text-xs font-normal text-muted-foreground"> / {data.event.showDates.length} hari</span>
                  </p>
                </div>
                <div className="rounded-lg bg-purple-50/50 border border-purple-200/40 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wider text-purple-600">Total Scan</p>
                  <p className="text-base font-bold text-charcoal">{data.summary.festivalTotalScans || 0}</p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ── Payment Method Breakdown ── */}
      {data.paymentMethodBreakdown.length > 0 && (
        <Card className="border-border/50">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-charcoal flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-gold" />
              Rincian Per Metode Pembayaran
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border/50">
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Metode</th>
                    <th className="text-center py-2 px-2 text-muted-foreground font-medium">Transaksi</th>
                    {!isNet && <th className="text-right py-2 px-2 text-muted-foreground font-medium">Kotor</th>}
                    {!isNet && <th className="text-right py-2 px-2 text-muted-foreground font-medium">Admin</th>}
                    <th className="text-right py-2 px-2 text-muted-foreground font-medium">Pendapatan {isNet ? 'Bersih' : 'Bersih'}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.paymentMethodBreakdown.map((pm, idx) => (
                    <tr key={idx} className="border-b border-border/20">
                      <td className="py-2 px-2 font-medium text-charcoal">{PAYMENT_LABELS[pm.method] || pm.method}</td>
                      <td className="py-2 px-2 text-center text-charcoal">{pm.count}</td>
                      {!isNet && <td className="py-2 px-2 text-right text-charcoal">{fmt(pm.grossRevenue)}</td>}
                      {!isNet && <td className="py-2 px-2 text-right text-orange-500">{fmt(pm.adminFee)}</td>}
                      <td className="py-2 px-2 text-right font-semibold text-emerald-600">{fmt(pm.netRevenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── All Transactions ── */}
      <Card className="border-border/50">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-semibold text-charcoal flex items-center gap-2">
              <Clock className="w-4 h-4 text-gold" />
              Semua Transaksi
            </CardTitle>
            <Badge variant="secondary" className="text-[10px]">{data.transactions.length} transaksi</Badge>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border/50">
                  <th className="text-left py-2 px-2 text-muted-foreground font-medium">ID</th>
                  <th className="text-left py-2 px-2 text-muted-foreground font-medium">Pembeli</th>
                  <th className="text-center py-2 px-2 text-muted-foreground font-medium">Tiket</th>
                  {!isNet && <th className="text-right py-2 px-2 text-muted-foreground font-medium">Kotor</th>}
                  {!isNet && <th className="text-right py-2 px-2 text-muted-foreground font-medium">Admin</th>}
                  <th className="text-right py-2 px-2 text-muted-foreground font-medium">{isNet ? 'Bersih' : 'Bersih'}</th>
                  <th className="text-left py-2 px-2 text-muted-foreground font-medium">Metode</th>
                  <th className="text-left py-2 px-2 text-muted-foreground font-medium">Promo</th>
                  <th className="text-center py-2 px-2 text-muted-foreground font-medium">Check-In</th>
                  <th className="text-right py-2 px-2 text-muted-foreground font-medium">Tgl Bayar</th>
                </tr>
              </thead>
              <tbody>
                {data.transactions.map((tx) => (
                  <tr key={tx.transactionId} className="border-b border-border/20 hover:bg-muted/20">
                    <td className="py-2 px-2 font-mono text-[10px] text-charcoal">
                      <div className="flex items-center gap-1">
                        {tx.transactionId}
                        {tx.isFestival && (
                          <Badge variant="secondary" className="text-[8px] bg-purple-100 text-purple-700 px-1 py-0 h-3.5" title={`Festival pass — ${tx.rawSeatCount || tx.seatCount} seat entries across all days`}>
                            FEST
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="py-2 px-2 text-charcoal">{tx.customerName}</td>
                    <td className="py-2 px-2 text-center text-charcoal">
                      <span title={tx.isFestival ? `${tx.seatCount} tiket festival (${tx.rawSeatCount || tx.seatCount} seat entries)` : `${tx.seatCount} tiket`}>
                        {tx.seatCount}
                      </span>
                    </td>
                    {!isNet && <td className="py-2 px-2 text-right text-charcoal">{fmt(tx.totalAmount)}</td>}
                    {!isNet && <td className="py-2 px-2 text-right text-orange-500">{fmt(tx.adminFeeApplied)}</td>}
                    <td className={`py-2 px-2 text-right font-semibold ${isNet ? 'text-emerald-600' : 'text-emerald-600'}`}>
                      {fmt(tx.netAmount)}
                    </td>
                    <td className="py-2 px-2">
                      <Badge variant="secondary" className="text-[9px]">
                        {PAYMENT_LABELS[tx.paymentMethod || ''] || tx.paymentMethod || '-'}
                      </Badge>
                    </td>
                    <td className="py-2 px-2">
                      {tx.promoCode ? (
                        <Badge className="bg-amber-50 text-amber-700 border-amber-200 text-[9px]">{tx.promoCode}</Badge>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-center">
                      {tx.checkedIn ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mx-auto" /> : <span className="text-muted-foreground">✗</span>}
                    </td>
                    <td className="py-2 px-2 text-right text-muted-foreground">
                      {tx.paidAt ? fmtShortDate(tx.paidAt) : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
