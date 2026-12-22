import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import {
  type BookingAlertDetails,
} from '@/lib/booking-alerts'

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
  if (!isRecord(body) || typeof body.appointmentId !== 'string' || !body.appointmentId.trim()) {
    return Response.json({ error: 'Invalid booking.' }, { status: 400 })
  }

  const accessToken = request.headers.get('authorization')?.startsWith('Bearer ')
    ? request.headers.get('authorization')!.slice(7)
    : null
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!accessToken || !supabaseUrl || !publishableKey || !serviceRoleKey) {
    return Response.json({ error: 'Booking cancellation is not configured.' }, { status: 503 })
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  })
  const { data: authData, error: authError } = await userClient.auth.getUser()
  if (authError || !authData.user) {
    return Response.json({ error: 'Your session has expired. Sign in again.' }, { status: 401 })
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: business, error: businessError } = await serviceClient
    .from('businesses')
    .select('business_id, business_name')
    .eq('owner_id', authData.user.id)
    .maybeSingle()
  if (businessError) {
    return Response.json({ error: 'Could not verify the business account.' }, { status: 500 })
  }
  if (!business) {
    return Response.json({ error: 'No business profile is linked to this account.' }, { status: 403 })
  }

  const { data: appointment, error: appointmentError } = await serviceClient
    .from('appointments')
    .select('id, business_id, client_name, client_email, client_phone, service_name, appointment_date, appointment_time, status')
    .eq('id', body.appointmentId.trim())
    .eq('business_id', business.business_id)
    .maybeSingle()
  if (appointmentError) {
    return Response.json({ error: 'Could not load this booking.' }, { status: 500 })
  }
  if (!appointment) {
    return Response.json({ error: 'This booking could not be found.' }, { status: 404 })
  }
  if (appointment.status === 'Cancelled') {
    return Response.json({ cancelled: true, alreadyCancelled: true })
  }

  const { data: cancelled, error: cancellationError } = await serviceClient
    .from('appointments')
    .update({ status: 'Cancelled' })
    .eq('id', appointment.id)
    .eq('business_id', business.business_id)
    .neq('status', 'Cancelled')
    .select('id')
    .maybeSingle()
  if (cancellationError) {
    return Response.json({ error: 'Could not cancel this booking.' }, { status: 500 })
  }
  if (!cancelled) {
    return Response.json({ cancelled: true, alreadyCancelled: true })
  }

  const { error: notificationError } = await serviceClient
    .from('notifications')
    .insert({
      id: `notif-${randomUUID()}`,
      business_id: business.business_id,
      title: 'Booking cancelled',
      message: `${appointment.client_name}'s ${appointment.service_name} booking for ${appointment.appointment_date} at ${appointment.appointment_time} was cancelled by the business.`,
      type: 'booking',
      read: false,
    })
  if (notificationError) {
    console.error('Could not create owner cancellation notification:', notificationError.message)
  }

  const booking: BookingAlertDetails = {
    id: appointment.id,
    clientName: appointment.client_name,
    clientEmail: appointment.client_email,
    clientPhone: appointment.client_phone,
    serviceName: appointment.service_name,
    appointmentDate: appointment.appointment_date,
    appointmentTime: appointment.appointment_time,
  }
  const text = `Your booking with ${business.business_name} has been cancelled.\n\nBooking reference: ${booking.id}\nService: ${booking.serviceName}\nDate and time: ${booking.appointmentDate} at ${booking.appointmentTime}\n\nNo refund is issued automatically. Contact Booka support to request a refund for this paid booking.`
  const html = `<p>Your booking with <strong>${business.business_name}</strong> has been cancelled.</p><ul><li>Booking reference: ${booking.id}</li><li>Service: ${booking.serviceName}</li><li>Date and time: ${booking.appointmentDate} at ${booking.appointmentTime}</li></ul><p>No refund is issued automatically. Contact Booka support to request a refund for this paid booking.</p>`
  const { error: outboxError } = await serviceClient.from('email_outbox').upsert({
    dedupe_key: `booking-cancellation:${booking.id}:owner`,
    email_type: 'booking_cancellation',
    recipient_email: booking.clientEmail,
    subject: `Booking cancelled - ${business.business_name}`,
    text_body: text,
    html_body: html,
    status: 'pending',
  }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
  if (outboxError) console.error('Could not queue owner-cancellation email:', outboxError.message)

  return Response.json({
    cancelled: true,
    alreadyCancelled: false,
  })
}
