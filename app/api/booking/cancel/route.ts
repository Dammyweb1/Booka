import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { getCancellationDeadline, verifyBookingCancellationToken } from '@/lib/booking-cancellation'
import {
  sendOwnerBookingAlerts,
  type BookingAlertBusiness,
  type BookingAlertDetails,
} from '@/lib/booking-alerts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isBookingPaid(appointment: {
  status: string
  payment_status?: string | null
  deposit_paid_kobo?: number | null
  balance_payment_status?: string | null
  balance_paid_kobo?: number | null
}) {
  return (
    appointment.status === 'Paid' ||
    appointment.payment_status === 'paid' ||
    Number(appointment.deposit_paid_kobo ?? 0) > 0 ||
    appointment.balance_payment_status === 'paid' ||
    Number(appointment.balance_paid_kobo ?? 0) > 0
  )
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid request.' }, { status: 400 })
  }

  if (!isRecord(body)) {
    return Response.json({ error: 'Invalid request.' }, { status: 400 })
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey) {
    return Response.json({ error: 'Booking cancellation is not configured.' }, { status: 503 })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const isSlugAction = body.action === 'lookup' || body.action === 'cancel'
  let appointment: {
    id: string
    business_id: string
    client_name: string
    client_email: string
    client_phone: string
    service_name: string
    appointment_date: string
    appointment_time: string
    status: string
    payment_status: string | null
    deposit_paid_kobo: number | null
    balance_payment_status: string | null
    balance_paid_kobo: number | null
  } | null = null
  let business: {
    business_id: string
    business_name: string
    owner_name: string
    email: string
    email_alerts: boolean
    cancellation_window: string
  } | null = null

  if (isSlugAction) {
    const slug = typeof body.slug === 'string' ? body.slug.trim() : ''
    const bookingId = typeof body.bookingId === 'string' ? body.bookingId.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''

    if (!slug || !bookingId || !email) {
      return Response.json(
        { error: 'Enter your booking reference ID and email address.' },
        { status: 400 }
      )
    }

    const { data: businessRow, error: businessError } = await supabase
      .from('businesses')
      .select('business_id, business_name, owner_name, email, email_alerts, cancellation_window')
      .eq('slug', slug)
      .maybeSingle()

    if (businessError) {
      console.error('Could not load business for cancellation:', businessError.message)
      return Response.json({ error: 'Could not load this business.' }, { status: 500 })
    }
    if (!businessRow) {
      return Response.json({ error: 'This business could not be found.' }, { status: 404 })
    }
    business = businessRow

    const { data: appointmentRow, error: appointmentError } = await supabase
      .from('appointments')
      .select(
        'id, business_id, client_name, client_email, client_phone, service_name, appointment_date, appointment_time, status, payment_status, deposit_paid_kobo, balance_payment_status, balance_paid_kobo'
      )
      .eq('id', bookingId)
      .eq('business_id', businessRow.business_id)
      .maybeSingle()

    if (appointmentError) {
      console.error('Could not load appointment for cancellation:', appointmentError.message)
      return Response.json({ error: 'Could not load this booking.' }, { status: 500 })
    }
    if (!appointmentRow || appointmentRow.client_email.trim().toLowerCase() !== email) {
      return Response.json(
        { error: 'No booking found with that reference ID and email for this studio.' },
        { status: 404 }
      )
    }
    appointment = appointmentRow

    let deadlinePassed = false
    try {
      const deadline = getCancellationDeadline(
        appointment.appointment_date,
        appointment.appointment_time,
        business.cancellation_window
      )
      deadlinePassed = deadline <= Date.now()
    } catch {
      deadlinePassed = true
    }

    const isPaid = isBookingPaid(appointment)

    if (body.action === 'lookup') {
      const alreadyCancelled = appointment.status === 'Cancelled'
      const statusCancellable = ['Half Paid', 'Fully Paid', 'Paid', 'Confirmed', 'Pending'].includes(appointment.status)
      const canCancel = !alreadyCancelled && statusCancellable && !deadlinePassed
      const reason = alreadyCancelled
        ? 'This booking has already been cancelled.'
        : !statusCancellable
          ? 'This booking can no longer be cancelled online.'
          : deadlinePassed
            ? 'The cancellation deadline has passed. Contact the business directly.'
            : undefined

      return Response.json({
        found: true,
        booking: {
          id: appointment.id,
          serviceName: appointment.service_name,
          appointmentDate: appointment.appointment_date,
          appointmentTime: appointment.appointment_time,
          status: appointment.status,
          isPaid,
          alreadyCancelled,
          canCancel,
          reason,
        },
      })
    }

    if (appointment.status === 'Cancelled') {
      return Response.json({ cancelled: true, alreadyCancelled: true, isPaid })
    }
    if (!['Half Paid', 'Fully Paid', 'Paid', 'Confirmed', 'Pending'].includes(appointment.status)) {
      return Response.json({ error: 'This booking can no longer be cancelled online.' }, { status: 409 })
    }
    if (deadlinePassed) {
      return Response.json(
        { error: 'The cancellation deadline has passed. Contact the business directly.' },
        { status: 410 }
      )
    }
  } else {
    if (typeof body.token !== 'string' || body.token.length > 2048) {
      return Response.json({ error: 'Invalid cancellation link.' }, { status: 400 })
    }

    const token = verifyBookingCancellationToken(body.token, serviceRoleKey)
    if (!token) {
      return Response.json({ error: 'This cancellation link is invalid.' }, { status: 400 })
    }
    if (token.expiresAt <= Math.floor(Date.now() / 1000)) {
      return Response.json(
        { error: 'The cancellation deadline has passed. Contact the business directly.' },
        { status: 410 }
      )
    }

    const { data: appointmentRow, error: appointmentError } = await supabase
      .from('appointments')
      .select(
        'id, business_id, client_name, client_email, client_phone, service_name, appointment_date, appointment_time, status, payment_status, deposit_paid_kobo, balance_payment_status, balance_paid_kobo'
      )
      .eq('id', token.appointmentId)
      .eq('business_id', token.businessId)
      .maybeSingle()

    if (appointmentError) {
      console.error('Could not load appointment for cancellation:', appointmentError.message)
      return Response.json({ error: 'Could not load this booking.' }, { status: 500 })
    }
    if (!appointmentRow) {
      return Response.json({ error: 'This booking could not be found.' }, { status: 404 })
    }
    appointment = appointmentRow

    const isPaid = isBookingPaid(appointment)
    if (appointment.status === 'Cancelled') {
      return Response.json({ cancelled: true, alreadyCancelled: true, isPaid })
    }
    if (!['Half Paid', 'Fully Paid', 'Paid', 'Confirmed', 'Pending'].includes(appointment.status)) {
      return Response.json({ error: 'This booking can no longer be cancelled online.' }, { status: 409 })
    }

    const { data: businessRow, error: businessError } = await supabase
      .from('businesses')
      .select('business_id, business_name, owner_name, email, email_alerts, cancellation_window')
      .eq('business_id', appointment.business_id)
      .maybeSingle()
    if (businessError) {
      console.error('Could not load business details for cancellation:', businessError.message)
      return Response.json({ error: 'Could not load this business.' }, { status: 500 })
    }
    if (!businessRow) {
      return Response.json({ error: 'This business could not be found.' }, { status: 404 })
    }
    business = businessRow
  }

  const isPaid = isBookingPaid(appointment)

  const { data: cancelledAppointment, error: cancellationError } = await supabase
    .from('appointments')
    .update({ status: 'Cancelled' })
    .eq('id', appointment.id)
    .eq('business_id', appointment.business_id)
    .in('status', ['Half Paid', 'Fully Paid', 'Paid', 'Confirmed', 'Pending'])
    .select('id')
    .maybeSingle()
  if (cancellationError) {
    console.error('Could not cancel appointment:', cancellationError.message)
    return Response.json({ error: 'Could not cancel this booking.' }, { status: 500 })
  }
  if (!cancelledAppointment) {
    return Response.json(
      { error: 'This booking has already changed and can no longer be cancelled online.' },
      { status: 409 }
    )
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
  const cancellationText = `Your booking with ${business.business_name} has been cancelled.\n\nBooking reference: ${booking.id}\nService: ${booking.serviceName}\nDate and time: ${booking.appointmentDate} at ${booking.appointmentTime}\n\nNo refund is issued automatically. Contact Booka support to request a refund for this paid booking.`
  const cancellationHtml = `<p>Your booking with <strong>${business.business_name}</strong> has been cancelled.</p><ul><li>Booking reference: ${booking.id}</li><li>Service: ${booking.serviceName}</li><li>Date and time: ${booking.appointmentDate} at ${booking.appointmentTime}</li></ul><p>No refund is issued automatically. Contact Booka support to request a refund for this paid booking.</p>`
  const { error: outboxError } = await supabase.from('email_outbox').upsert({
    dedupe_key: `booking-cancellation:${booking.id}:customer`,
    email_type: 'booking_cancellation',
    recipient_email: booking.clientEmail,
    subject: `Booking cancelled - ${business.business_name}`,
    text_body: cancellationText,
    html_body: cancellationHtml,
    status: 'pending',
  }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
  if (outboxError) {
    customerEmailFailed = true
    console.error('Could not queue booking cancellation confirmation:', outboxError.message)
  }

  return Response.json({
    cancelled: true,
    alreadyCancelled: false,
    isPaid,
    ownerNotificationFailed: ownerDeliveryFailures.length > 0 || Boolean(notificationError),
    customerEmailFailed,
  })
}
