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

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey) {
    return Response.json({ error: 'Balance payment verification is not configured.' }, { status: 503 })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: appointment, error } = await supabase
    .from('appointments')
    .select('id, status, client_name, client_phone, client_email, service_name, selected_addons, appointment_date, appointment_time, amount, deposit_paid_kobo, payment_status, payment_method, balance_paid_kobo, balance_payment_status, balance_payment_method, balance_payment_reference')
    .eq('balance_payment_reference', body.reference)
    .maybeSingle()
  if (error) {
    console.error('Could not load booking for Paystack balance verification:', error.message)
    return Response.json({ error: 'Could not load the booking for this payment.' }, { status: 500 })
  }
  if (!appointment || appointment.balance_payment_status !== 'paid') {
    return Response.json({ pending: true }, { status: 202 })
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
      balance_paid_kobo: appointment.balance_paid_kobo,
      balance_payment_status: appointment.balance_payment_status,
      balance_payment_method: appointment.balance_payment_method,
    },
  })
}
