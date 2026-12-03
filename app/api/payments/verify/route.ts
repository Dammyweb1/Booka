import { createClient } from '@supabase/supabase-js'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

type BookingSelection = { service_id: string; addon_id: string }

function isBookingSelection(value: unknown): value is BookingSelection {
  if (!isRecord(value)) return false
  return (
    typeof value.service_id === 'string' &&
    value.service_id.length > 0 &&
    value.service_id.length <= 120 &&
    typeof value.addon_id === 'string' &&
    value.addon_id.length > 0 &&
    value.addon_id.length <= 120
  )
}

function parseBookingSelections(value: unknown): BookingSelection[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) return null

  const selections: BookingSelection[] = []
  for (const item of value) {
    if (!isBookingSelection(item)) return null
    selections.push(item)
  }

  const selectionKeys = selections.map((item) => `${item.service_id}\u0000${item.addon_id}`)
  return new Set(selectionKeys).size === selections.length ? selections : null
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

  const paystackSecret = process.env.PAYSTACK_SECRET_KEY
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!paystackSecret || !supabaseUrl || !serviceRoleKey) {
    return Response.json({ error: 'Payment verification is not configured.' }, { status: 503 })
  }
  if (!paystackSecret.startsWith('sk_test_')) {
    return Response.json({ error: 'Only Paystack sandbox test payments are enabled.' }, { status: 503 })
  }

  let paystackResponse: Response
  try {
    paystackResponse = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(body.reference)}`,
      {
        headers: { Authorization: `Bearer ${paystackSecret}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      }
    )
  } catch {
    return Response.json({ error: 'Could not verify the payment with Paystack. Please try again.' }, { status: 502 })
  }

  let result: unknown
  try {
    result = await paystackResponse.json()
  } catch {
    return Response.json({ error: 'Paystack returned an invalid verification response.' }, { status: 502 })
  }

  if (
    !paystackResponse.ok ||
    !isRecord(result) ||
    result.status !== true ||
    !isRecord(result.data)
  ) {
    return Response.json({ error: 'Paystack could not verify this payment.' }, { status: 502 })
  }

  const transaction = result.data
  if (
    transaction.status !== 'success' ||
    transaction.reference !== body.reference ||
    transaction.currency !== 'NGN' ||
    !Number.isInteger(transaction.amount)
  ) {
    return Response.json({ error: 'Payment was not completed successfully.' }, { status: 402 })
  }
  const paymentMethod = typeof transaction.channel === 'string' &&
    /^[a-zA-Z0-9_-]{1,40}$/.test(transaction.channel)
    ? transaction.channel.toLowerCase()
    : 'unknown'

  const metadata = isRecord(transaction.metadata) ? transaction.metadata : null
  const booking = metadata && isRecord(metadata.booka_booking) ? metadata.booka_booking : null
  const items = parseBookingSelections(booking?.items)
  if (
    !booking ||
    !items ||
    typeof booking.slug !== 'string' ||
    typeof booking.client_name !== 'string' ||
    typeof booking.client_phone !== 'string' ||
    typeof booking.client_email !== 'string' ||
    typeof booking.client_notes !== 'string' ||
    typeof booking.appointment_date !== 'string' ||
    typeof booking.appointment_time !== 'string' ||
    !Number.isInteger(booking.deposit_paid_kobo) ||
    typeof booking.deposit_percent !== 'number' ||
    !Number.isFinite(booking.deposit_percent) ||
    booking.deposit_percent < 1 ||
    booking.deposit_percent > 100 ||
    transaction.amount !== booking.deposit_paid_kobo
  ) {
    return Response.json({ error: 'Payment details did not match the booking.' }, { status: 400 })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data, error } = await supabase.rpc('create_paid_public_booking', {
    p_slug: booking.slug,
    p_client_name: booking.client_name,
    p_client_phone: booking.client_phone,
    p_client_email: booking.client_email,
    p_client_notes: booking.client_notes,
    p_appointment_date: booking.appointment_date,
    p_appointment_time: booking.appointment_time,
    p_paystack_reference: body.reference,
    p_deposit_paid_kobo: booking.deposit_paid_kobo,
    p_deposit_percent: booking.deposit_percent,
    p_bookable_items: items,
    p_payment_method: paymentMethod,
  })

  if (error) {
    return Response.json({ error: 'Payment succeeded, but Booka could not save the booking. Contact support with your Paystack reference.' }, { status: 500 })
  }

  return Response.json({ booking: data })
}
