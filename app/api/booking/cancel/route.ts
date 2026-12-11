import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { verifyBookingCancellationToken } from '@/lib/booking-cancellation'
import {
  sendCustomerCancellationEmail,
  sendOwnerBookingAlerts,
  type BookingAlertBusiness,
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
    return Response.json({ error: 'Invalid request.' }, { status: 400 })
  }

  if (!isRecord(body) || typeof body.token !== 'string' || body.token.length > 2048) {
    return Response.json({ error: 'Invalid cancellation link.' }, { status: 400 })
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey) {
    return Response.json({ error: 'Booking cancellation is not configured.' }, { status: 503 })
  }

  const token = verifyBookingCancellationToken(body.token, serviceRoleKey)
  if (!token) {
    return Response.json({ error: 'This cancellation link is invalid.' }, { status: 400 })
  }
  if (token.expiresAt <= Math.floor(Date.now() / 1000)) {
    return Response.json({ error: 'The cancellation deadline has passed. Contact the business directly.' }, { status: 410 })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: appointment, error: appointmentError } = await supabase
    .from('appointments')
    .select('id, business_id, client_name, client_email, client_phone, service_name, appointment_date, appointment_time, status')
    .eq('id', token.appointmentId)
    .eq('business_id', token.businessId)
    .maybeSingle()

  if (appointmentError) {
    console.error('Could not load appointment for cancellation:', appointmentError.message)
    return Response.json({ error: 'Could not load this booking.' }, { status: 500 })
  }
  if (!appointment) {
    return Response.json({ error: 'This booking could not be found.' }, { status: 404 })
  }
  if (appointment.status === 'Cancelled') {
    return Response.json({ cancelled: true, alreadyCancelled: true })
  }
  if (!['Paid', 'Confirmed', 'Pending'].includes(appointment.status)) {
    return Response.json({ error: 'This booking can no longer be cancelled online.' }, { status: 409 })
  }

  const { data: business, error: businessError } = await supabase
    .from('businesses')
    .select('business_name, owner_name, email, email_alerts')
    .eq('business_id', appointment.business_id)
    .maybeSingle()
  if (businessError) {
    console.error('Could not load business details for cancellation:', businessError.message)
    return Response.json({ error: 'Could not load this business.' }, { status: 500 })
  }
  if (!business) {
    return Response.json({ error: 'This business could not be found.' }, { status: 404 })
  }

  const { data: cancelledAppointment, error: cancellationError } = await supabase
    .from('appointments')
    .update({ status: 'Cancelled' })
    .eq('id', appointment.id)
    .eq('business_id', appointment.business_id)
    .in('status', ['Paid', 'Confirmed', 'Pending'])
    .select('id')
    .maybeSingle()
  if (cancellationError) {
    console.error('Could not cancel appointment:', cancellationError.message)
    return Response.json({ error: 'Could not cancel this booking.' }, { status: 500 })
  }
  if (!cancelledAppointment) {
    return Response.json({ error: 'This booking has already changed and can no longer be cancelled online.' }, { status: 409 })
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
  const alertBusiness: BookingAlertBusiness = {
    businessName: business.business_name,
    ownerName: business.owner_name,
    email: business.email,
    emailAlerts: business.email_alerts,
  }

  const { error: notificationError } = await supabase.from('notifications').insert({
    id: `notif-${randomUUID()}`,
    business_id: appointment.business_id,
    title: 'Booking cancelled by client',
    message: `${appointment.client_name} cancelled ${appointment.service_name} for ${appointment.appointment_date} at ${appointment.appointment_time}.`,
    type: 'booking',
    read: false,
  })
  if (notificationError) {
    console.error('Could not create in-app cancellation notification:', notificationError.message)
  }

  const ownerDeliveryFailures = await sendOwnerBookingAlerts('cancelled', booking, alertBusiness)
  let customerEmailFailed = false
  try {
    await sendCustomerCancellationEmail(booking, business.business_name)
  } catch (emailError) {
    customerEmailFailed = true
    console.error('Could not send booking cancellation confirmation:', emailError)
  }

  return Response.json({
    cancelled: true,
    alreadyCancelled: false,
    ownerNotificationFailed: ownerDeliveryFailures.length > 0 || Boolean(notificationError),
    customerEmailFailed,
  })
}
