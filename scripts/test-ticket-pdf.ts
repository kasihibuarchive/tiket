// Render-test e-ticket PDF Swiss layout — output ke /tmp/render/
import { generateTicketPdf } from '../src/lib/generate-ticket-pdf'
import QRCode from 'qrcode'
import { writeFileSync, mkdirSync } from 'fs'

async function makeQr(text: string): Promise<string> {
  return QRCode.toDataURL(text, { width: 1024 })
}

async function main() {
  mkdirSync('/tmp/render', { recursive: true })

  // 1. Regular ticket — kondisi umum
  const regularPdf = await generateTicketPdf({
    customerName: 'Raka Pratama Wijaya',
    customerEmail: 'raka@example.com',
    eventName: 'Pelajaran',
    showDate: 'Sabtu, 6 Maret 2026',
    openGate: '18.30',
    location: 'Studio Teater, Jakarta Selatan',
    seatCodes: ['A-12', 'A-13'],
    transactionId: 'TRX-251234',
    totalAmount: 110000,
    qrCodeDataUrl: await makeQr('NAMA: Raka Pratama Wijaya | KURSI: ["A-12","A-13"] | KODE TRX: TRX-251234'),
  })
  writeFileSync('/tmp/render/ticket-regular.pdf', regularPdf)

  // 2. Festival pass — banyak hari + kode kursi bersuffix @dayId
  const day = (d: number, h = 19) => new Date(2026, 2, d, h, 0).toISOString()
  const festivalPdf = await generateTicketPdf({
    customerName: 'Salsabila Putri Andini Maharani',
    customerEmail: 'salsa@example.com',
    eventName: 'Festival Teater An 2026 — Panggung Triple',
    showDate: '5–7 Maret 2026',
    openGate: null,
    location: 'Gedung Kesenian Jakarta',
    seatCodes: ['FEST-K-3@day1', 'FEST-K-3@day2', 'FEST-K-3@day3'],
    transactionId: 'TRX-251888',
    totalAmount: 450000,
    qrCodeDataUrl: await makeQr('NAMA: Salsabila | KURSI: FEST-K-3 | KODE TRX: TRX-251888 | PAKET: FULL'),
    festivalDays: [
      { date: day(5), label: 'Day 1', openGate: day(5, 18) },
      { date: day(6), label: 'Day 2', openGate: day(6, 18) },
      { date: day(7), label: 'Day 3', openGate: new Date(2026, 2, 7, 17, 30).toISOString() },
    ],
  })
  writeFileSync('/tmp/render/ticket-festival.pdf', festivalPdf)

  console.log('OK — written /tmp/render/ticket-regular.pdf + ticket-festival.pdf')
}

main().catch((e) => { console.error(e); process.exit(1) })
