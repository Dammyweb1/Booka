import { createClient } from '@supabase/supabase-js'
import {
  createBookingCancellationToken,
  getCancellationDeadline,
} from '@/lib/booking-cancellation'
import { createCustomerBookingEmail } from '@/lib/booking-alerts'
import { enqueueAndSendEmail } from '@/lib/email-outbox'

export const maxDuration = 30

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

  if (
    !appointment.confirmation_email_sent_at &&
    !['Cancelled', 'Rejected'].includes(appointment.status) &&
    businessName &&
    appointment.client_email
  ) {
    const confirmationEmail = createCustomerBookingEmail({
      id: appointment.id,
      clientName: appointment.client_name,
      clientEmail: appointment.client_email,
      clientPhone: appointment.client_phone,
      serviceName: appointment.service_name,
      appointmentDate: appointment.appointment_date,
      appointmentTime: appointment.appointment_time,
    }, businessName, cancellationUrl)
    if (confirmationEmail) {
      const delivery = await enqueueAndSendEmail(supabase, {
        dedupeKey: `booking-confirmation:${appointment.id}`,
        type: 'booking_confirmation',
        email: confirmationEmail,
        appointmentId: appointment.id,
      })
      if (!delivery.sent) {
        console.error('Fallback booking confirmation email is queued for retry:', delivery.error ?? 'Another delivery is in progress.')
      }
    }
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
