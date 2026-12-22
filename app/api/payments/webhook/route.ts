import { createHash } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import {
  createBookingCancellationToken,
  getCancellationDeadline,
} from '@/lib/booking-cancellation'
import {
  sendCustomerBookingEmail,
  sendOwnerBookingAlerts,
  type BookingAlertBusiness,
  type BookingAlertDetails,
} from '@/lib/booking-alerts'
import { verifyPaystackWebhookSignature } from '@/lib/paystack'

export const runtime = 'nodejs'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

type BookingSelection = { service_id: string; addon_id: string }

function createServiceClient(supabaseUrl: string, serviceRoleKey: string) {
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

type ServiceClient = ReturnType<typeof createServiceClient>

function parseBookingSelections(value: unknown): BookingSelection[] | null {
  if (!Array.isArray(value) || value.length < 1) return null
  const selections: BookingSelection[] = []
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item.service_id !== 'string' ||
      item.service_id.length < 1 ||
      item.service_id.length > 120 ||
      typeof item.addon_id !== 'string' ||
      item.addon_id.length < 1 ||
      item.addon_id.length > 120
    ) return null
    selections.push({ service_id: item.service_id, addon_id: item.addon_id })
  }
  const keys = selections.map((item) => `${item.service_id}\u0000${item.addon_id}`)
  return new Set(keys).size === selections.length ? selections : null
}

async function processBookingPayment(
  supabase: ServiceClient,
  reference: string,
  data: Record<string, unknown>,
  request: Request
) {
  const metadata = isRecord(data.metadata) ? data.metadata : null
  const booking = metadata && isRecord(metadata.booka_booking) ? metadata.booka_booking : null
  const items = parseBookingSelections(booking?.items)
  if (
    !/^booka_[0-9a-f-]{36}$/i.test(reference) ||
    data.status !== 'success' ||
    data.currency !== 'NGN' ||
    !Number.isSafeInteger(data.amount) ||
    !booking ||
    !items ||
    typeof booking.slug !== 'string' ||
    typeof booking.client_name !== 'string' ||
    typeof booking.client_phone !== 'string' ||
    typeof booking.client_email !== 'string' ||
    typeof booking.client_notes !== 'string' ||
    typeof booking.appointment_date !== 'string' ||
    typeof booking.appointment_time !== 'string' ||
    !Number.isSafeInteger(booking.deposit_paid_kobo) ||
    typeof booking.deposit_percent !== 'number' ||
    !Number.isFinite(booking.deposit_percent) ||
    booking.deposit_percent < 1 ||
    booking.deposit_percent > 100 ||
    data.amount !== booking.deposit_paid_kobo
  ) {
    throw new Error('Paystack collection did not match a valid Booka booking.')
  }

  const { data: business, error: businessError } = await supabase
    .from('businesses')
    .select('business_id, slug, business_name, owner_name, email, email_alerts, cancellation_window, paystack_subaccount_code')
    .eq('slug', booking.slug)
    .maybeSingle()
  if (businessError) throw businessError
  if (!business) throw new Error('Paystack booking does not match a Booka studio.')
  if (
    isRecord(data.subaccount) &&
    typeof data.subaccount.subaccount_code === 'string' &&
    data.subaccount.subaccount_code !== business.paystack_subaccount_code
  ) {
    throw new Error('Paystack payment subaccount does not match the booking studio.')
  }

  const paymentMethod = typeof data.channel === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(data.channel)
    ? data.channel.toLowerCase()
    : 'unknown'
  const { data: createdData, error: createError } = await supabase.rpc('create_paid_public_booking', {
    p_slug: booking.slug,
    p_client_name: booking.client_name,
    p_client_phone: booking.client_phone,
    p_client_email: booking.client_email,
    p_client_notes: booking.client_notes,
    p_appointment_date: booking.appointment_date,
    p_appointment_time: booking.appointment_time,
    p_payment_reference: reference,
    p_deposit_paid_kobo: data.amount,
    p_deposit_percent: booking.deposit_percent,
    p_bookable_items: items,
    p_payment_method: paymentMethod,
  })
  if (createError) throw createError
  if (!isRecord(createdData) || typeof createdData.id !== 'string') {
    throw new Error('Booka did not return the booking for a verified Paystack payment.')
  }
  if (createdData.created !== true) return

  const alertBooking: BookingAlertDetails = {
    id: createdData.id,
    clientName: typeof createdData.client_name === 'string' ? createdData.client_name : '',
    clientEmail: typeof createdData.client_email === 'string' ? createdData.client_email : '',
    clientPhone: typeof createdData.client_phone === 'string' ? createdData.client_phone : '',
    serviceName: typeof createdData.service_name === 'string' ? createdData.service_name : '',
    appointmentDate: typeof createdData.appointment_date === 'string' ? createdData.appointment_date : '',
    appointmentTime: typeof createdData.appointment_time === 'string' ? createdData.appointment_time : '',
  }
  const alertBusiness: BookingAlertBusiness = {
    businessName: business.business_name,
    ownerName: business.owner_name,
    email: business.email,
    emailAlerts: business.email_alerts,
  }
  let cancellationUrl: string | null = null
  try {
    const deadline = getCancellationDeadline(
      alertBooking.appointmentDate,
      alertBooking.appointmentTime,
      business.cancellation_window
    )
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (deadline > Date.now() && serviceRoleKey) {
      const token = createBookingCancellationToken({
        appointmentId: createdData.id,
        businessId: business.business_id,
        expiresAt: Math.floor(deadline / 1000),
      }, serviceRoleKey)
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin
      cancellationUrl = new URL(`/booking/cancel?token=${encodeURIComponent(token)}`, siteUrl).toString()
    }
  } catch (error) {
    console.error('Could not create booking cancellation link:', error)
  }
  const alertErrors = await sendOwnerBookingAlerts('new', alertBooking, alertBusiness)
  if (alertErrors.length > 0) console.error('Could not send all booking owner alerts:', alertErrors)
  const cancelText = cancellationUrl
    ? `To cancel, visit: ${cancellationUrl}\nYour cancellation link is valid until the cancellation deadline. No refund is issued automatically. Contact Booka support to request a refund for this paid booking.`
    : `The online cancellation window has closed. Contact ${business.business_name} directly if you need to change your booking.`
  const text = `Your booking with ${business.business_name} is confirmed.\n\nService: ${alertBooking.serviceName}\nDate and time: ${alertBooking.appointmentDate} at ${alertBooking.appointmentTime}\nBooking reference: ${alertBooking.id}\n\n${cancelText}`
  const html = `<p>Your booking with <strong>${business.business_name}</strong> is confirmed.</p><ul><li>Service: ${alertBooking.serviceName}</li><li>Date and time: ${alertBooking.appointmentDate} at ${alertBooking.appointmentTime}</li><li>Booking reference: ${alertBooking.id}</li></ul><p>${cancelText.replace(/\n/g, '<br>')}</p>`
  const { error: outboxError } = await supabase.from('email_outbox').upsert({
    dedupe_key: `booking-confirmation:${createdData.id}`,
    email_type: 'booking_confirmation',
    recipient_email: alertBooking.clientEmail,
    subject: `Booking confirmed - ${business.business_name}`,
    text_body: text,
    html_body: html,
    status: 'pending',
  }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
  if (outboxError) console.error('Could not queue booking confirmation email:', outboxError.message)
}

async function processSubscriptionPayment(
  supabase: ServiceClient,
  reference: string,
  data: Record<string, unknown>
) {
  if (
    !/^booka_subscription_[0-9a-f-]{36}$/i.test(reference) ||
    data.status !== 'success' ||
    data.currency !== 'NGN' ||
    !Number.isSafeInteger(data.amount)
  ) {
    throw new Error('Paystack collection did not match a valid Booka subscription.')
  }

  const { data: settings, error: settingsError } = await supabase
    .from('platform_settings')
    .select('subscription_monthly_fee_kobo')
    .eq('singleton', true)
    .maybeSingle()
  if (settingsError) throw settingsError
  if (!settings || data.amount !== Number(settings.subscription_monthly_fee_kobo)) {
    throw new Error('Paystack subscription amount does not match the current plan.')
  }

  const periodEnd = new Date()
  periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1)
  const { data: updated, error } = await supabase
    .from('businesses')
    .update({
      pricing_plan: 'monthly_subscription',
      subscription_status: 'active',
      subscription_current_period_end: periodEnd.toISOString(),
      subscription_started_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('subscription_reference', reference)
    .eq('subscription_status', 'pending')
    .select('business_id')
    .maybeSingle()
  if (error) throw error
  if (!updated) {
    const { data: existing, error: lookupError } = await supabase
      .from('businesses')
      .select('subscription_status')
      .eq('subscription_reference', reference)
      .maybeSingle()
    if (lookupError) throw lookupError
    if (existing?.subscription_status !== 'active') {
      throw new Error('Paystack subscription could not be reconciled.')
    }
  }
}

async function processBalancePayment(
  supabase: ServiceClient,
  reference: string,
  data: Record<string, unknown>
) {
  if (
    !/^booka_balance_[0-9a-f-]{36}$/i.test(reference) ||
    data.status !== 'success' ||
    data.currency !== 'NGN' ||
    !Number.isSafeInteger(data.amount)
  ) {
    throw new Error('Paystack collection did not match a valid booking balance.')
  }

  const paymentMethod = typeof data.channel === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(data.channel)
    ? data.channel.toLowerCase()
    : 'unknown'
  const { data: recorded, error } = await supabase.rpc('record_paid_booking_balance_payment', {
    p_reference: reference,
    p_amount_kobo: data.amount,
    p_payment_method: paymentMethod,
  })
  if (error) throw error
  if (recorded !== true) {
    const { data: appointment, error: lookupError } = await supabase
      .from('appointments')
      .select('balance_payment_status, balance_paid_kobo')
      .eq('balance_payment_reference', reference)
      .maybeSingle()
    if (lookupError) throw lookupError
    if (appointment?.balance_payment_status !== 'paid' || appointment.balance_paid_kobo !== data.amount) {
      throw new Error('Paystack balance payment could not be reconciled.')
    }
  }
}

async function processRefundEvent(
  supabase: ServiceClient,
  eventType: string,
  data: Record<string, unknown>
) {
  const refundReference = typeof data.refund_reference === 'string'
    ? data.refund_reference
    : typeof data.reference === 'string' && data.reference.startsWith('booka_refund_')
      ? data.reference
      : null
  if (!refundReference) throw new Error('Paystack refund event is missing its Booka refund reference.')

  const { data: refund, error: lookupError } = await supabase
    .from('platform_refund_records')
    .select('id, booking_id, status')
    .eq('paystack_refund_reference', refundReference)
    .maybeSingle()
  if (lookupError) throw lookupError
  if (!refund) throw new Error('Paystack refund event does not match a refund record.')

  const status = eventType === 'refund.processed' ? 'successful'
    : eventType === 'refund.failed' ? 'failed'
      : eventType === 'refund.reversed' ? 'reversed'
        : 'processing'
  const { error: updateError } = await supabase
    .from('platform_refund_records')
    .update({
      paystack_refund_reference: refundReference,
      status,
      failure_reason: status === 'failed'
        ? (typeof data.message === 'string' ? data.message : 'Paystack refund failed.')
        : null,
      completed_at: ['successful', 'failed', 'reversed'].includes(status) ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', refund.id)
  if (updateError) throw updateError

  const { data: booking, error: bookingError } = await supabase
    .from('appointments')
    .select('deposit_paid_kobo, payment_outcome, payment_outcome_note')
    .eq('id', refund.booking_id)
    .maybeSingle()
  if (bookingError) throw bookingError
  if (!booking) throw new Error('Paystack refund booking could not be found.')
  const { data: refunds, error: totalsError } = await supabase
    .from('platform_refund_records')
    .select('amount_kobo, status')
    .eq('booking_id', refund.booking_id)
  if (totalsError) throw totalsError
  const successfulAmount = (refunds ?? [])
    .filter((item) => item.status === 'successful')
    .reduce((sum, item) => sum + item.amount_kobo, 0)
  const hasPending = (refunds ?? []).some((item) => ['pending', 'processing'].includes(item.status))
  const outcome = successfulAmount >= booking.deposit_paid_kobo && booking.deposit_paid_kobo > 0
    ? 'refunded'
    : hasPending ? 'refund_pending' : 'normal'
  const preserveManualOutcome = ['disputed', 'chargeback'].includes(booking.payment_outcome)
  const paymentOutcome = preserveManualOutcome && outcome !== 'refunded' ? booking.payment_outcome : outcome
  const note = paymentOutcome === 'refunded' ? 'Full refund confirmed by Paystack.'
    : hasPending ? 'A Paystack refund is still processing.'
      : successfulAmount > 0 ? 'Partial refund confirmed by Paystack.'
        : status === 'failed' ? 'Paystack refund failed.' : 'Payment refund status updated by Paystack.'
  const { error: bookingUpdateError } = await supabase
    .from('appointments')
    .update({
      payment_outcome: paymentOutcome,
      payment_outcome_note: preserveManualOutcome && outcome !== 'refunded' ? booking.payment_outcome_note : note,
      payment_outcome_updated_at: new Date().toISOString(),
    })
    .eq('id', refund.booking_id)
  if (bookingUpdateError) throw bookingUpdateError
}

async function processTransferEvent(
  supabase: ServiceClient,
  eventType: string,
  data: Record<string, unknown>
) {
  const recipient = isRecord(data.recipient) ? data.recipient : null
  const metadata = recipient && isRecord(recipient.metadata) ? recipient.metadata : null
  const businessId = typeof metadata?.business_id === 'string' ? metadata.business_id : null
  const transferCode = typeof data.transfer_code === 'string' ? data.transfer_code : null
  const reference = typeof data.reference === 'string' ? data.reference : null
  if (!businessId || !transferCode || !Number.isSafeInteger(data.amount) || data.currency !== 'NGN') {
    throw new Error('Paystack transfer event is missing payout details.')
  }
  const status = eventType === 'transfer.success' ? 'successful'
    : eventType === 'transfer.failed' ? 'failed'
      : eventType === 'transfer.reversed' ? 'reversed'
        : 'processing'
  const { error } = await supabase.from('platform_payout_records').upsert({
    business_id: businessId,
    paystack_transfer_code: transferCode,
    paystack_reference: reference,
    amount_kobo: data.amount,
    status,
    failure_reason: status === 'failed'
      ? (typeof data.gateway_response === 'string' ? data.gateway_response : 'Paystack transfer failed.')
      : null,
    completed_at: ['successful', 'failed', 'reversed'].includes(status) ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'paystack_transfer_code', ignoreDuplicates: false })
  if (error) throw error
}

export async function POST(request: Request) {
  const rawBody = await request.text()
  const secret = process.env.PAYSTACK_SECRET_KEY
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret || !supabaseUrl || !serviceRoleKey) {
    return Response.json({ error: 'Paystack webhook processing is not configured.' }, { status: 503 })
  }
  if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(secret)) {
    return Response.json({ error: 'Paystack secret key is misconfigured.' }, { status: 503 })
  }
  if (!verifyPaystackWebhookSignature(request.headers.get('x-paystack-signature'), rawBody, secret)) {
    return Response.json({ error: 'Invalid Paystack webhook signature.' }, { status: 401 })
  }

  let event: unknown
  try {
    event = JSON.parse(rawBody)
  } catch {
    return Response.json({ error: 'Invalid webhook payload.' }, { status: 400 })
  }
  if (!isRecord(event) || typeof event.event !== 'string' || !isRecord(event.data)) {
    return Response.json({ error: 'Invalid Paystack webhook event.' }, { status: 400 })
  }
  const data = event.data
  const eventId = typeof event.id === 'number' || typeof event.id === 'string'
    ? String(event.id)
    : createHash('sha256').update(rawBody).digest('hex')
  const supabase = createServiceClient(supabaseUrl, serviceRoleKey)
  const { error: eventError } = await supabase.from('platform_webhook_events').insert({
    event_id: eventId,
    event_type: event.event,
    payload: event,
    processing_status: 'processing',
    attempt_count: 1,
    last_attempt_at: new Date().toISOString(),
  })
  if (eventError) {
    if (eventError.code !== '23505') {
      console.error('Could not persist Paystack webhook:', eventError.message)
      return Response.json({ error: 'Could not process webhook.' }, { status: 500 })
    }
    const { data: previous, error: previousError } = await supabase
      .from('platform_webhook_events')
      .select('processing_status, attempt_count')
      .eq('event_id', eventId)
      .maybeSingle()
    if (previousError) {
      console.error('Could not inspect duplicate Paystack webhook:', previousError.message)
      return Response.json({ error: 'Could not process webhook.' }, { status: 500 })
    }
    if (previous?.processing_status === 'processed') return Response.json({ received: true, duplicate: true })
    const { error: retryError } = await supabase.from('platform_webhook_events').update({
      processing_status: 'processing',
      error_message: null,
      attempt_count: (previous?.attempt_count ?? 0) + 1,
      last_attempt_at: new Date().toISOString(),
    }).eq('event_id', eventId)
    if (retryError) {
      console.error('Could not retry Paystack webhook:', retryError.message)
      return Response.json({ error: 'Could not retry webhook.' }, { status: 500 })
    }
  }

  try {
    if (event.event === 'charge.success') {
      if (typeof data.reference !== 'string') throw new Error('Paystack charge is missing its reference.')
      if (data.reference.startsWith('booka_subscription_')) {
        await processSubscriptionPayment(supabase, data.reference, data)
      } else if (data.reference.startsWith('booka_balance_')) {
        await processBalancePayment(supabase, data.reference, data)
      } else {
        await processBookingPayment(supabase, data.reference, data, request)
      }
    } else if (event.event.startsWith('refund.')) {
      await processRefundEvent(supabase, event.event, data)
    } else if (event.event.startsWith('transfer.')) {
      await processTransferEvent(supabase, event.event, data)
    }
    const { error } = await supabase.from('platform_webhook_events')
      .update({ processing_status: 'processed', error_message: null })
      .eq('event_id', eventId)
    if (error) throw error
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Webhook processing failed.'
    const storedMessage = message.slice(0, 1000)
    const { error: updateError } = await supabase.from('platform_webhook_events')
      .update({ processing_status: 'failed', error_message: storedMessage })
      .eq('event_id', eventId)
    if (updateError) console.error('Could not save Paystack webhook failure:', updateError.message)
    console.error('Paystack webhook processing failed:', message)
    return Response.json({ error: 'Webhook processing failed.' }, { status: 500 })
  }
  return Response.json({ received: true })
}
