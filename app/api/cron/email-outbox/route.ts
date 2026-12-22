import { createClient } from '@supabase/supabase-js'
import { sendEmail } from '@/lib/booking-alerts'
import {
  createBookingCancellationToken,
  getCancellationDeadline,
} from '@/lib/booking-cancellation'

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

  const { data: unsentBookings } = await supabase
    .from('appointments')
    .select('id,business_id,client_name,client_email,service_name,appointment_date,appointment_time,confirmation_email_sent_at')
    .eq('payment_status', 'paid')
    .is('confirmation_email_sent_at', null)
    .order('created_at', { ascending: false })
    .limit(25)

  for (const booking of unsentBookings ?? []) {
    if (!booking.client_email) continue
    const { data: business } = await supabase
      .from('businesses')
      .select('business_name,cancellation_window')
      .eq('business_id', booking.business_id)
      .maybeSingle()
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

    const cancelText = cancellationUrl
      ? `To cancel, visit: ${cancellationUrl}\nYour cancellation link is valid until the cancellation deadline. No refund is issued automatically. Contact Booka support to request a refund for this paid booking.`
      : `The online cancellation window has closed. Contact ${business.business_name} directly if you need to change your booking.`
    const text = `Your booking with ${business.business_name} is confirmed.\n\nService: ${booking.service_name}\nDate and time: ${booking.appointment_date} at ${booking.appointment_time}\nBooking reference: ${booking.id}\n\n${cancelText}`
    const html = `<p>Your booking with <strong>${business.business_name}</strong> is confirmed.</p><ul><li>Service: ${booking.service_name}</li><li>Date and time: ${booking.appointment_date} at ${booking.appointment_time}</li><li>Booking reference: ${booking.id}</li></ul><p>${cancelText.replace(/\n/g, '<br>')}</p>`
    await supabase.from('email_outbox').upsert({
      dedupe_key: `booking-confirmation:${booking.id}`,
      email_type: 'booking_confirmation',
      recipient_email: booking.client_email,
      subject: `Booking confirmed - ${business.business_name}`,
      text_body: text,
      html_body: html,
      status: 'pending',
    }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
  }

  const { data: messages, error } = await supabase
    .from('email_outbox')
    .select('id,dedupe_key,recipient_email,subject,text_body,html_body,attempt_count')
    .in('status', ['pending', 'failed'])
    .lt('attempt_count', 10)
    .order('created_at', { ascending: true })
    .limit(25)
  if (error) return Response.json({ error: 'Could not load email outbox.' }, { status: 500 })

  let sent = 0
  let failed = 0
  for (const message of messages ?? []) {
    const nextAttempt = message.attempt_count + 1
    await supabase.from('email_outbox').update({
      status: 'processing',
      attempt_count: nextAttempt,
      last_attempt_at: new Date().toISOString(),
      error_message: null,
    }).eq('id', message.id)

    try {
      await sendEmail(message.recipient_email, message.subject, message.text_body, message.html_body)
      const sentAt = new Date().toISOString()
      await supabase.from('email_outbox').update({
        status: 'sent',
        sent_at: sentAt,
        error_message: null,
      }).eq('id', message.id)
      await supabase.from('appointments')
        .update({ confirmation_email_sent_at: sentAt })
        .eq('id', message.dedupe_key.replace('booking-confirmation:', ''))
      sent += 1
    } catch (emailError) {
      const errorMessage = emailError instanceof Error ? emailError.message : 'Email delivery failed.'
      await supabase.from('email_outbox').update({
        status: nextAttempt >= 10 ? 'failed' : 'pending',
        error_message: errorMessage.slice(0, 1000),
      }).eq('id', message.id)
      failed += 1
    }
  }

  return Response.json({ sent, failed })
}
