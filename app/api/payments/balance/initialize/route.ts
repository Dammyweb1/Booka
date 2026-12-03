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
  if (!isRecord(body) || typeof body.bookingId !== 'string' || body.bookingId.length > 120) {
    return Response.json({ error: 'A valid booking is required.' }, { status: 400 })
  }

  const authorization = request.headers.get('authorization')
  const accessToken = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null
  const paystackSecret = process.env.PAYSTACK_SECRET_KEY
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!accessToken) return Response.json({ error: 'Sign in to request a balance payment.' }, { status: 401 })
  if (!paystackSecret || !supabaseUrl || !publishableKey || !serviceRoleKey) {
    return Response.json({ error: 'Balance payment processing is not configured.' }, { status: 503 })
  }
  if (!paystackSecret.startsWith('sk_test_')) {
    return Response.json({ error: 'Only Paystack sandbox balance payments are enabled.' }, { status: 503 })
  }

  const ownerClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  })
  const { data: authData, error: authError } = await ownerClient.auth.getUser()
  if (authError || !authData.user) {
    return Response.json({ error: 'Your session has expired. Sign in again.' }, { status: 401 })
  }

  const newReference = `booka_balance_${crypto.randomUUID()}`
  const { data: preparedData, error: prepareError } = await ownerClient.rpc(
    'owner_prepare_booking_balance_payment',
    { p_booking_id: body.bookingId, p_new_reference: newReference }
  )
  if (prepareError) {
    const status = prepareError.code === '42501'
      ? 403
      : prepareError.message.includes('Paystack settlement account')
        ? 409
        : 400
    return Response.json({ error: prepareError.message }, { status })
  }
  if (!isRecord(preparedData)) {
    return Response.json({ error: 'Could not prepare this booking balance.' }, { status: 500 })
  }

  const paymentUrl = preparedData.payment_url
  const reference = preparedData.reference
  const email = preparedData.client_email
  const slug = preparedData.slug
  const subaccount = preparedData.subaccount
  const amount = preparedData.balance_due_kobo
  const platformFeePercent = Number(preparedData.platform_fee_percent)
  const feeBearer = preparedData.fee_bearer

  if (typeof paymentUrl === 'string' && paymentUrl.length > 0) {
    return Response.json({ authorizationUrl: paymentUrl, reference })
  }
  if (
    typeof reference !== 'string' ||
    typeof email !== 'string' ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    typeof slug !== 'string' ||
    typeof subaccount !== 'string' ||
    !subaccount.trim() ||
    typeof amount !== 'number' ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !Number.isFinite(platformFeePercent) ||
    platformFeePercent < 0 ||
    platformFeePercent > 100 ||
    (feeBearer !== 'account' && feeBearer !== 'subaccount')
  ) {
    return Response.json({ error: 'The booking has incomplete balance payment details.' }, { status: 503 })
  }

  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/+$/, '')
  const transactionCharge = Math.round(amount * platformFeePercent / 100)
  let paystackResponse: Response
  try {
    paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email,
        amount,
        currency: 'NGN',
        reference,
        subaccount,
        ...(transactionCharge > 0 ? { transaction_charge: transactionCharge } : {}),
        bearer: feeBearer,
        callback_url: `${siteUrl}/${encodeURIComponent(slug)}?balance_reference=${encodeURIComponent(reference)}`,
        metadata: {
          booka_balance: {
            booking_id: body.bookingId,
            balance_due_kobo: amount,
          },
        },
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    })
  } catch {
    return Response.json({ error: 'Could not connect to Paystack. Please try again.' }, { status: 502 })
  }

  let result: unknown
  try {
    result = await paystackResponse.json()
  } catch {
    return Response.json({ error: 'Paystack returned an invalid response.' }, { status: 502 })
  }
  if (
    !paystackResponse.ok ||
    !isRecord(result) ||
    result.status !== true ||
    !isRecord(result.data) ||
    typeof result.data.authorization_url !== 'string'
  ) {
    const message = isRecord(result) && typeof result.message === 'string'
      ? result.message
      : 'Could not initialize the balance payment.'
    return Response.json({ error: message }, { status: 502 })
  }
  let authorizationUrl: URL
  try {
    authorizationUrl = new URL(result.data.authorization_url)
  } catch {
    return Response.json({ error: 'Paystack returned an invalid payment link.' }, { status: 502 })
  }
  if (authorizationUrl.protocol !== 'https:' || authorizationUrl.hostname !== 'checkout.paystack.com') {
    return Response.json({ error: 'Paystack returned an unsupported payment link.' }, { status: 502 })
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: savedBooking, error: saveError } = await adminClient
    .from('appointments')
    .update({ balance_payment_url: authorizationUrl.toString() })
    .eq('id', body.bookingId)
    .eq('balance_paystack_reference', reference)
    .eq('balance_payment_status', 'pending')
    .select('id')
    .maybeSingle()
  if (saveError) {
    console.error('Could not save Paystack balance payment link:', saveError.message)
    return Response.json({
      error: 'Paystack created the link, but Booka could not save it. Retry the request or contact support.',
    }, { status: 500 })
  }
  if (!savedBooking) {
    return Response.json({ error: 'The booking balance changed before the payment link could be saved.' }, { status: 409 })
  }

  return Response.json({ authorizationUrl: authorizationUrl.toString(), reference })
}
