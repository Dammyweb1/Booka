import { createClient } from '@supabase/supabase-js'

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
    !/^booka_balance_[0-9a-f-]{36}$/i.test(body.reference)
  ) {
    return Response.json({ error: 'Invalid balance payment reference.' }, { status: 400 })
  }

  const paystackSecret = process.env.PAYSTACK_SECRET_KEY
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!paystackSecret || !supabaseUrl || !serviceRoleKey) {
    return Response.json({ error: 'Balance payment verification is not configured.' }, { status: 503 })
  }
  if (!paystackSecret.startsWith('sk_test_')) {
    return Response.json({ error: 'Only Paystack sandbox balance payments are enabled.' }, { status: 503 })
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
    return Response.json({ error: 'Could not verify the balance payment with Paystack. Please try again.' }, { status: 502 })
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
    return Response.json({ error: 'Paystack could not verify this balance payment.' }, { status: 502 })
  }

  const transaction = result.data
  if (
    transaction.status !== 'success' ||
    transaction.reference !== body.reference ||
    transaction.currency !== 'NGN' ||
    !Number.isSafeInteger(transaction.amount)
  ) {
    return Response.json({ error: 'The balance payment was not completed successfully.' }, { status: 402 })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: appointment, error: appointmentError } = await supabase
    .from('appointments')
    .select('id, status, client_name, client_phone, client_email, service_name, selected_addons, appointment_date, appointment_time, amount, deposit_paid_kobo, payment_status, payment_method, balance_paid_kobo, balance_payment_status, balance_payment_method, balance_paystack_reference')
    .eq('balance_paystack_reference', body.reference)
    .maybeSingle()
  if (appointmentError) {
    console.error('Could not load booking for balance verification:', appointmentError.message)
    return Response.json({ error: 'Could not load the booking for this payment.' }, { status: 500 })
  }
  if (!appointment) {
    return Response.json({ error: 'This balance payment does not match an active booking request.' }, { status: 404 })
  }

  const metadata = isRecord(transaction.metadata) ? transaction.metadata : null
  const balanceMetadata = metadata && isRecord(metadata.booka_balance) ? metadata.booka_balance : null
  const dueKobo = appointment.balance_payment_status === 'paid'
    ? appointment.balance_paid_kobo
    : appointment.amount * 100 - appointment.deposit_paid_kobo - appointment.balance_paid_kobo
  if (
    !balanceMetadata ||
    balanceMetadata.booking_id !== appointment.id ||
    balanceMetadata.balance_due_kobo !== transaction.amount ||
    transaction.amount !== dueKobo
  ) {
    return Response.json({ error: 'The payment amount did not match the outstanding booking balance.' }, { status: 400 })
  }

  const paymentMethod = typeof transaction.channel === 'string' &&
    /^[a-zA-Z0-9_-]{1,40}$/.test(transaction.channel)
    ? transaction.channel.toLowerCase()
    : 'unknown'
  const { data: recorded, error: recordError } = await supabase.rpc(
    'record_paid_booking_balance_payment',
    {
      p_reference: body.reference,
      p_amount_kobo: transaction.amount,
      p_payment_method: paymentMethod,
    }
  )
  if (recordError) {
    console.error('Could not record verified booking balance payment:', recordError.message)
    return Response.json({ error: 'Payment succeeded, but Booka could not update the booking. Contact support with your reference.' }, { status: 500 })
  }
  if (recorded !== true) {
    return Response.json({ error: 'This balance payment could not be matched to the booking.' }, { status: 409 })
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
      balance_paid_kobo: transaction.amount,
      balance_payment_status: 'paid',
      balance_payment_method: paymentMethod,
    },
  })
}
