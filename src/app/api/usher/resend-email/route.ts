import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { sendETicketEmail } from '@/lib/email'
import { buildEmailTicketPayload } from '@/lib/festival-seats'
import QRCode from 'qrcode'
import { logActivity } from '@/lib/activity-log'

// POST /api/usher/resend-email
// Resend e-ticket email for a given transactionId
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { transactionId } = body

    if (!transactionId) {
      return NextResponse.json(
        { error: 'transactionId is required' },
        { status: 400 }
      )
    }

    // Find the transaction
    const transaction = await db.transaction.findUnique({
      where: { transactionId },
    })

    if (!transaction) {
      return NextResponse.json(
        { error: 'Transaksi tidak ditemukan' },
        { status: 404 }
      )
    }

    if (transaction.paymentStatus !== 'PAID') {
      return NextResponse.json(
        { error: 'Hanya transaksi yang sudah dibayar yang bisa dikirim ulang' },
        { status: 400 }
      )
    }

    // Parse seat codes
    let seatCodes: string[]
    try {
      seatCodes = JSON.parse(transaction.seatCodes)
    } catch {
      seatCodes = transaction.seatCodes.split(',').map((s: string) => s.trim()).filter(Boolean)
    }

    // Get event info
    const event = await db.event.findUnique({
      where: { id: transaction.eventId },
    })

    if (!event) {
      return NextResponse.json(
        { error: 'Event tidak ditemukan' },
        { status: 404 }
      )
    }

    // Get or generate QR code
    let qrDataUrl = transaction.qrCodeUrl || ''
    if (!qrDataUrl || qrDataUrl === transactionId) {
      const qrText = 'NAMA: ' + transaction.customerName + ' | KURSI: ' + JSON.stringify(seatCodes) + ' | KODE TRX: ' + transaction.transactionId
      qrDataUrl = await QRCode.toDataURL(qrText, { width: 1024 })

      // Save QR code to transaction
      await db.transaction.update({
        where: { transactionId },
        data: { qrCodeUrl: qrDataUrl },
      })
    }

    // Get email template
    const emailTemplate = await db.emailTemplate.findFirst({ where: { isActive: true } })

    // Send email (synchronous — wait for result)
    try {
      const emailPayload = await buildEmailTicketPayload(
        {
          transactionId: transaction.transactionId,
          customerName: transaction.customerName,
          customerEmail: transaction.customerEmail,
          seatCodes: transaction.seatCodes,
          totalAmount: transaction.totalAmount,
          eventId: transaction.eventId,
          showDateId: transaction.showDateId,
        },
        {
          title: event.title,
          location: event.location,
          showDate: event.showDate,
          openGate: event.openGate,
        },
        qrDataUrl,
        emailTemplate
          ? {
              greeting: emailTemplate.greeting,
              rules: emailTemplate.rules,
              notes: emailTemplate.notes,
              footer: emailTemplate.footer,
            }
          : null
      )
      await sendETicketEmail(emailPayload)

      // Track successful delivery (safe even if email columns don't exist yet)
      await db.transaction.update({
        where: { transactionId },
        data: { emailStatus: 'SENT', emailError: null, lastEmailSentAt: new Date() },
      }).catch(() => {})

      await logActivity(request, 'RESEND_EMAIL', `Kirim ulang e-tiket ${transactionId} ke ${transaction.customerEmail}`)

      return NextResponse.json({
        success: true,
        message: `E-tiket berhasil dikirim ulang ke ${transaction.customerEmail}`,
      })
    } catch (emailError: any) {
      const errMsg = emailError?.message || String(emailError)
      console.error('[RESEND-EMAIL] Failed to send email:', errMsg)

      // Track failed delivery
      const isBounce = errMsg.includes('OverQuota') || errMsg.includes('out of storage') || errMsg.includes('452') || errMsg.includes('550')
      await db.transaction.update({
        where: { transactionId },
        data: {
          emailStatus: isBounce ? 'BOUNCED' : 'FAILED',
          emailError: errMsg.substring(0, 500),
          lastEmailSentAt: new Date(),
        },
      }).catch(() => {})

      // If email columns don't exist yet, the update above will silently fail (caught by .catch)
      // The email still wasn't sent, so we still return the error below

      // Give user-friendly error message for common bounce reasons
      let userMessage = `Gagal mengirim email: ${errMsg}`
      if (isBounce) {
        userMessage = 'Inbox email penerima penuh (over quota). Minta penerima untuk mengosongkan inbox Gmail-nya, lalu coba kirim ulang.'
      } else if (errMsg.includes('ENOTFOUND') || errMsg.includes('Invalid recipient')) {
        userMessage = 'Alamat email tidak valid. Pastikan email penerima benar.'
      }

      return NextResponse.json(
        { error: userMessage },
        { status: 500 }
      )
    }
  } catch (error: any) {
    console.error('[RESEND-EMAIL] Error:', error)
    return NextResponse.json(
      { error: 'Gagal mengirim ulang e-tiket' },
      { status: 500 }
    )
  }
}
