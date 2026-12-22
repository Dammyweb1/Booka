import { createClient } from '@supabase/supabase-js'
import {
  createBookingCancellationToken,
  getCancellationDeadline,
} from '@/lib/booking-cancellation'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 })
  }
  if (
    !isRecord(body) ||
    typeof body.reference !== 'string' ||
    !/^booka_[0-9a-f-]{36}$/i.test(body.reference)
  ) {
    return Response.json({ error: 'Invalid payment reference.' }, { status: 400 })
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey) {
    return Response.json({ error: 'Payment verification is not configured.' }, { status: 503 })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: appointment, error } = await supabase
    .from('appointments')
    .select('id, business_id, status, client_name, client_phone, client_email, service_name, selected_addons, appointment_date, appointment_time, amount, deposit_paid_kobo, payment_status, payment_method, confirmation_email_sent_at')
    .eq('payment_reference', body.reference)
    .maybeSingle()
  if (error) {
    console.error('Could not load booking for Paystack payment verification:', error.message)
    return Response.json({ error: 'Could not load the booking for this payment.' }, { status: 500 })
  }
  if (!appointment || appointment.payment_status !== 'paid') {
    return Response.json({ pending: true }, { status: 202 })
  }

  let cancellationUrl: string | null = null
  let cancellationDeadline: string | null = null
  let businessName = ''
  const { data: business, error: businessError } = await supabase
    .from('businesses')
    .select('business_id, business_name, cancellation_window')
    .eq('business_id', appointment.business_id)
    .maybeSingle()
  if (businessError) {
    console.error('Could not load business cancellation settings:', businessError.message)
  } else if (business) {
    businessName = business.business_name
    try {
      const deadline = getCancellationDeadline(
        appointment.appointment_date,
        appointment.appointment_time,
        business.cancellation_window
      )
      if (deadline > Date.now()) {
        const token = createBookingCancellationToken({
          appointmentId: appointment.id,
          businessId: business.business_id,
          expiresAt: Math.floor(deadline / 1000),
        }, serviceRoleKey)
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin
        cancellationUrl = new URL(
          `/booking/cancel?token=${encodeURIComponent(token)}`,
          siteUrl
        ).toString()
        cancellationDeadline = new Date(deadline).toISOString()
      }
    } catch (cancellationError) {
      console.error('Could not create booking cancellation link:', cancellationError)
    }
  }

  if (!appointment.confirmation_email_sent_at && businessName && appointment.client_email) {
    const cancelText = cancellationUrl
      ? `To cancel, visit: ${cancellationUrl}\nYour cancellation link is valid until the cancellation deadline. No refund is issued automatically. Contact Booka support to request a refund for this paid booking.`
      : `The online cancellation window has closed. Contact ${businessName} directly if you need to change your booking.`
    const text = `Your booking with ${businessName} is confirmed.\n\nService: ${appointment.service_name}\nDate and time: ${appointment.appointment_date} at ${appointment.appointment_time}\nBooking reference: ${appointment.id}\n\n${cancelText}`
    const html = `<p>Your booking with <strong>${businessName}</strong> is confirmed.</p><ul><li>Service: ${appointment.service_name}</li><li>Date and time: ${appointment.appointment_date} at ${appointment.appointment_time}</li><li>Booking reference: ${appointment.id}</li></ul><p>${cancelText.replace(/\n/g, '<br>')}</p>`
    const { error: outboxError } = await supabase.from('email_outbox').upsert({
      dedupe_key: `booking-confirmation:${appointment.id}`,
      email_type: 'booking_confirmation',
      recipient_email: appointment.client_email,
      subject: `Booking confirmed - ${businessName}`,
      text_body: text,
      html_body: html,
      status: 'pending',
    }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
    if (outboxError) console.error('Could not queue fallback booking confirmation email:', outboxError.message)
  }

  return Response.json({
    booking: {
      id: appointment.id,
      status: appointment.status,
      client_name: appointment.client_name,
      client_phone: appointment.client_phone,
      client_email: appointment.client_email,
      service_name: appointment.service_name,
      selected_addons: appointment.selected_addons,
      appointment_date: appointment.appointment_date,
      appointment_time: appointment.appointment_time,
      amount: appointment.amount,
      deposit_paid_kobo: appointment.deposit_paid_kobo,
      payment_status: appointment.payment_status,
      payment_method: appointment.payment_method,
    },
    cancellationUrl,
    cancellationDeadline,
  })
}
