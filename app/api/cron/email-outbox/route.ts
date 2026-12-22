import { createClient } from '@supabase/supabase-js'
import { createCustomerBookingEmail } from '@/lib/booking-alerts'
import {
  createBookingCancellationToken,
  getCancellationDeadline,
} from '@/lib/booking-cancellation'
import { deliverQueuedEmail } from '@/lib/email-outbox'

export const maxDuration = 180

function isAuthorized(request: Request, cronSecret: string) {
  const authorization = request.headers.get('authorization')
  return authorization === `Bearer ${cronSecret}`
}

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!cronSecret || !supabaseUrl || !serviceRoleKey) {
    return Response.json({ error: 'Email outbox is not configured.' }, { status: 503 })
  }
  if (!isAuthorized(request, cronSecret)) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const { data: unsentBookings, error: unsentBookingsError } = await supabase
    .from('appointments')
    .select('id,business_id,client_name,client_email,service_name,appointment_date,appointment_time,confirmation_email_sent_at')
    .eq('payment_status', 'paid')
    .in('status', ['Half Paid', 'Fully Paid', 'Paid', 'Confirmed', 'Pending'])
    .is('confirmation_email_sent_at', null)
    .order('created_at', { ascending: false })
    .limit(25)
  if (unsentBookingsError) {
    console.error('Could not load paid bookings with unsent confirmation emails:', unsentBookingsError.message)
    return Response.json({ error: 'Could not load unsent booking confirmations.' }, { status: 500 })
  }

  for (const booking of unsentBookings ?? []) {
    if (!booking.client_email) continue
    const { data: business, error: businessError } = await supabase
      .from('businesses')
      .select('business_name,cancellation_window')
      .eq('business_id', booking.business_id)
      .maybeSingle()
    if (businessError) {
      console.error(`Could not load studio for booking ${booking.id}:`, businessError.message)
      return Response.json({ error: 'Could not load a studio for pending booking emails.' }, { status: 500 })
    }
    if (!business) continue

    let cancellationUrl: string | null = null
    try {
      const deadline = getCancellationDeadline(
        booking.appointment_date,
        booking.appointment_time,
        business.cancellation_window,
      )
      if (deadline > Date.now()) {
        const token = createBookingCancellationToken({
          appointmentId: booking.id,
          businessId: booking.business_id,
          expiresAt: Math.floor(deadline / 1000),
        }, serviceRoleKey)
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || ''
        if (siteUrl) cancellationUrl = `${siteUrl.replace(/\/+$/, '')}/booking/cancel?token=${encodeURIComponent(token)}`
      }
    } catch {
      cancellationUrl = null
    }

    const email = createCustomerBookingEmail({
      id: booking.id,
      clientName: booking.client_name,
      clientEmail: booking.client_email,
      clientPhone: '',
      serviceName: booking.service_name,
      appointmentDate: booking.appointment_date,
      appointmentTime: booking.appointment_time,
    }, business.business_name, cancellationUrl)
    if (!email) continue

    const { error: enqueueError } = await supabase.from('email_outbox').upsert({
      dedupe_key: `booking-confirmation:${booking.id}`,
      email_type: 'booking_confirmation',
      recipient_email: email.to,
      subject: email.subject,
      text_body: email.text,
      html_body: email.html,
      status: 'pending',
    }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
    if (enqueueError) {
      console.error(`Could not queue confirmation email for booking ${booking.id}:`, enqueueError.message)
      return Response.json({ error: 'Could not queue pending booking confirmations.' }, { status: 500 })
    }
  }

  const staleProcessingBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString()
  const { error: recoverError } = await supabase
    .from('email_outbox')
    .update({ status: 'pending' })
    .eq('status', 'processing')
    .lt('attempt_count', 10)
    .lt('last_attempt_at', staleProcessingBefore)
  if (recoverError) {
    console.error('Could not recover stale email deliveries:', recoverError.message)
    return Response.json({ error: 'Could not recover stale email deliveries.' }, { status: 500 })
  }
  const { error: exhaustedProcessingError } = await supabase
    .from('email_outbox')
    .update({
      status: 'failed',
      error_message: 'The delivery process stopped during the final allowed attempt.',
    })
    .eq('status', 'processing')
    .gte('attempt_count', 10)
    .lt('last_attempt_at', staleProcessingBefore)
  if (exhaustedProcessingError) {
    console.error('Could not mark exhausted email deliveries:', exhaustedProcessingError.message)
    return Response.json({ error: 'Could not update exhausted email deliveries.' }, { status: 500 })
  }

  const { data: messages, error } = await supabase
    .from('email_outbox')
    .select('id,dedupe_key,recipient_email,subject,text_body,html_body,attempt_count')
    .in('status', ['pending', 'failed'])
    .lt('attempt_count', 10)
    .order('created_at', { ascending: true })
    .limit(10)
  if (error) return Response.json({ error: 'Could not load email outbox.' }, { status: 500 })

  let sent = 0
  let failed = 0
  let skipped = 0
  for (const message of messages ?? []) {
    const appointmentId = message.dedupe_key.startsWith('booking-confirmation:')
      ? message.dedupe_key.slice('booking-confirmation:'.length)
      : undefined
    const result = await deliverQueuedEmail(supabase, message.dedupe_key, appointmentId)
    if (result.sent) {
      sent += 1
    } else if ('processing' in result && result.processing) {
      skipped += 1
    } else {
      failed += 1
    }
  }

  return Response.json({ sent, failed, skipped })
}
