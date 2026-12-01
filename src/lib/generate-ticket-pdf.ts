import { jsPDF } from 'jspdf'
import type { EmailTicketPayload, FestivalDayInfo } from '@/lib/festival-seats'

/**
 * E-Tiket PDF — layout Swiss (International Typographic Style).
 *
 * Prinsip desain: grid tegas, tipografi flush-left, hierarki kontras besar,
 * satu warna aksen (gold), whitespace lega, garis rule tipis sebagai pemisah.
 * QR sengaja dibuat BESAR (80mm) supaya bisa discan langsung dari layar HP
 * tanpa zoom — keluhan utama pengguna sebelumnya (QR 38mm terlalu kecil).
 */

// Color palette
const CHARCOAL = '#1a1a2e'
const GOLD = '#C8A951'
const GRAY = '#8a8a8a'
const LIGHT_RULE = '#d9d5cd'

// Layout constants (A4 portrait: 210 × 297 mm)
const MARGIN = 16
const QR_SIZE = 80 // mm — besar supaya scan dari HP tanpa zoom

// ── Helpers ────────────────────────────────────────────────────────

function formatTimeForPdf(iso: string | Date): string {
  return `${new Date(iso).toLocaleTimeString('id-ID', {
    hour: '2-digit', minute: '2-digit',
  })} WIB`
}

function formatDayShortForPdf(iso: string | Date): string {
  // "Sab, 5 Jul"
  return new Date(iso).toLocaleDateString('id-ID', {
    weekday: 'short', day: 'numeric', month: 'short',
  })
}

// Uppercase label dengan letter-spacing ala Swiss.
// jsPDF mengabaikan charSpace saat menghitung align right/center — jadi
// posisi dihitung manual (width teks + total letter-space) lalu digambar left.
const CHAR_SPACE = 1.1

function spacedWidth(doc: jsPDF, text: string): number {
  return doc.getTextWidth(text) + Math.max(0, text.length - 1) * CHAR_SPACE
}

function label(doc: jsPDF, text: string, x: number, y: number, opts: { align?: 'left' | 'right' | 'center' } = {}) {
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(6.5)
  doc.setTextColor(GRAY)
  const t = text.toUpperCase()
  const w = spacedWidth(doc, t)
  let drawX = x
  if (opts.align === 'right') drawX = x - w
  if (opts.align === 'center') drawX = x - w / 2
  doc.setCharSpace(CHAR_SPACE)
  doc.text(t, drawX, y)
  doc.setCharSpace(0)
}

// Shrink font until text fits maxWidth (untuk seat codes / nama panjang)
function fitFont(doc: jsPDF, text: string, maxWidth: number, startSize: number, minSize = 8): number {
  let size = startSize
  doc.setFontSize(size)
  while (size > minSize && doc.getTextWidth(text) > maxWidth) {
    size -= 1
    doc.setFontSize(size)
  }
  return size
}

// ── Main generator ─────────────────────────────────────────────────

export async function generateTicketPdf(data: EmailTicketPayload): Promise<Buffer> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const contentW = pageW - MARGIN * 2
  const qrX = pageW - MARGIN - QR_SIZE

  // ── 1. Header: wordmark kiri, jenis dokumen kanan, rule gold ──
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(15)
  doc.setTextColor(CHARCOAL)
  doc.text('TEATERAN', MARGIN, 18)

  label(doc, 'E-Tiket Resmi', pageW - MARGIN, 17, { align: 'right' })

  doc.setDrawColor(GOLD)
  doc.setLineWidth(0.9)
  doc.line(MARGIN, 24, pageW - MARGIN, 24)

  // ── 2. Judul event — besar, bold, flush-left ──
  let y = 36

  label(doc, 'Pertunjukan / Production', MARGIN, y)
  y += 6

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(24)
  doc.setTextColor(CHARCOAL)
  const titleLines = doc.splitTextToSize(data.eventName, contentW) as string[]
  doc.text(titleLines, MARGIN, y + 6)
  y += 6 + titleLines.length * 10

  // Bar aksen gold di bawah judul
  doc.setFillColor(GOLD)
  doc.rect(MARGIN, y + 2, 34, 1.6, 'F')
  y += 12

  // ── 3. Meta grid: TANGGAL | BUKA PINTU | LOKASI ──
  const colW = contentW / 3
  const metaY = y

  doc.setDrawColor(CHARCOAL)
  doc.setLineWidth(0.35)
  doc.line(MARGIN, metaY, pageW - MARGIN, metaY)

  const metaCols: Array<{ labelText: string; value: string; gold?: boolean }> = [
    { labelText: 'Tanggal / Date', value: data.showDate },
    ...(data.openGate && !data.festivalDays
      ? [{ labelText: 'Buka Pintu / Open Gate', value: `${data.openGate} WIB`, gold: true }]
      : [{ labelText: 'Check-In', value: 'Mulai 1 jam sebelum tayang' }]),
    { labelText: 'Lokasi / Venue', value: data.location },
  ]
  metaCols.forEach((col, i) => {
    const x = MARGIN + i * colW
    label(doc, col.labelText, x, metaY + 6)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10.5)
    doc.setTextColor(col.gold ? GOLD : CHARCOAL)
    const lines = doc.splitTextToSize(col.value, colW - 8) as string[]
    doc.text(lines, x, metaY + 12.5)
  })
  y = metaY + 12.5 + Math.max(
    ...(metaCols.map((c) => {
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(10.5)
      return (doc.splitTextToSize(c.value, colW - 8) as string[]).length
    }))
  ) * 5 + 8

  // ── 4. Festival: daftar hari sebagai tabel ber-rule ──
  if (data.festivalDays && data.festivalDays.length > 0) {
    label(doc, 'Hari Pertunjukan / Show Days', MARGIN, y)
    y += 4

    doc.setFontSize(9)
    data.festivalDays.forEach((d: FestivalDayInfo, idx: number) => {
      doc.setDrawColor(LIGHT_RULE)
      doc.setLineWidth(0.2)
      doc.line(MARGIN, y, pageW - MARGIN, y)

      doc.setFont('helvetica', 'bold')
      doc.setTextColor(CHARCOAL)
      const dayLabel = d.label ? `HARI ${idx + 1} · ${d.label}` : `HARI ${idx + 1}`
      doc.text(`${dayLabel}`, MARGIN, y + 5)

      doc.setFont('helvetica', 'normal')
      doc.setTextColor(GRAY)
      doc.text(`${formatDayShortForPdf(d.date)} · ${formatTimeForPdf(d.date)}`, MARGIN + 42, y + 5)

      if (d.openGate) {
        doc.setFont('helvetica', 'normal')
        doc.setTextColor(GOLD)
        doc.text(`Buka Pintu ${formatTimeForPdf(d.openGate)}`, pageW - MARGIN, y + 5, { align: 'right' })
      }
      y += 8
    })
    doc.line(MARGIN, y, pageW - MARGIN, y)
    y += 10
  }

  // ── 5. Nomor kursi — blok tipografi besar ──
  const seatCodes = data.festivalDays
    ? [...new Set(data.seatCodes.map((c) => c.split('@')[0]))]
    : data.seatCodes
  const seatText = seatCodes.join('   ')

  label(doc, data.festivalDays ? 'Festival Pass / Kursi' : 'Nomor Kursi / Seat Numbers', MARGIN, y)
  y += 5

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(26)
  doc.setTextColor(CHARCOAL)

  // Wrap per chunk kalau kepanjangan, shrink kalau satu kata aja kepanjangan
  const seatLinesRaw = doc.splitTextToSize(seatText, contentW) as string[]
  const seatFontSizes = seatLinesRaw.map((line) => fitFont(doc, line, contentW, 26, 9))
  seatLinesRaw.forEach((line, i) => {
    doc.setFontSize(seatFontSizes[i])
    doc.text(line, MARGIN, y + 8)
    y += Math.max(9, seatFontSizes[i] * 0.42)
  })
  y += 8

  // ── 6. Stub scan: rule tebal, info kiri, QR BESAR kanan ──
  // Pastikan stub mulai di posisi yang punya ruang cukup untuk QR 80mm + caption
  const stubTop = Math.max(y + 6, pageH - MARGIN - QR_SIZE - 30)
  doc.setDrawColor(CHARCOAL)
  doc.setLineWidth(1)
  doc.line(MARGIN, stubTop, pageW - MARGIN, stubTop)

  const infoX = MARGIN
  const infoW = qrX - MARGIN - 10
  let ly = stubTop + 9

  label(doc, 'Nama Pesanan / Ticket Holder', infoX, ly)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(fitFont(doc, data.customerName, infoW, 13, 9))
  doc.setTextColor(CHARCOAL)
  const nameLines = doc.splitTextToSize(data.customerName, infoW) as string[]
  doc.text(nameLines, infoX, ly + 6)
  ly += 6 + nameLines.length * 5.5 + 5

  label(doc, 'Total Pembayaran / Total', infoX, ly)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(16)
  doc.setTextColor(GOLD)
  doc.text(`Rp ${data.totalAmount.toLocaleString('id-ID')}`, infoX, ly + 7)
  ly += 17

  label(doc, 'Transaction ID', infoX, ly)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(fitFont(doc, data.transactionId, infoW, 10, 7))
  doc.setTextColor(CHARCOAL)
  doc.text(data.transactionId, infoX, ly + 5.5)
  ly += 12

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(GRAY)
  doc.text('Tunjukkan QR ini di meja registrasi saat hari H.', infoX, ly, { maxWidth: infoW })
  doc.text('Show this QR at the registration desk on show day.', infoX, ly + 4.5, { maxWidth: infoW })

  // QR — bintang utama, 80mm, flush kanan
  const qrY = stubTop + 8
  doc.addImage(data.qrCodeDataUrl, 'PNG', qrX, qrY, QR_SIZE, QR_SIZE)

  // Bingkai tipis di sekeliling QR (quiet zone guard)
  doc.setDrawColor(LIGHT_RULE)
  doc.setLineWidth(0.25)
  doc.rect(qrX - 3, qrY - 3, QR_SIZE + 6, QR_SIZE + 6)

  // Caption di bawah QR — di-center manual dalam lebar QR
  label(doc, 'Scan di Pintu Masuk', qrX + QR_SIZE / 2, qrY + QR_SIZE + 8, { align: 'center' })

  // ── 7. Footer minimal ──
  const footerRule = pageH - 18
  doc.setDrawColor(LIGHT_RULE)
  doc.setLineWidth(0.2)
  doc.line(MARGIN, footerRule, pageW - MARGIN, footerRule)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(6.5)
  doc.setTextColor(GRAY)
  doc.text('E-Tiket digenerate otomatis dan sah sebagai bukti pembayaran.', MARGIN, footerRule + 5)
  doc.text('www.teateran.site', pageW - MARGIN, footerRule + 5, { align: 'right' })

  return Buffer.from(doc.output('arraybuffer'))
}
