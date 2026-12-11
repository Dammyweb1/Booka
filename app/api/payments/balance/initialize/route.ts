import { createClient } from '@supabase/supabase-js'
import { getPaystackCheckoutUrl, paystackRequest } from '@/lib/paystack'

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
  if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(paystackSecret)) {
    return Response.json({ error: 'Paystack secret key is misconfigured.' }, { status: 503 })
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
    {
      p_booking_id: body.bookingId,
      p_new_reference: newReference,
    }
  )
  if (prepareError) {
    const status = prepareError.code === '42501'
      ? 403
      : prepareError.message.includes('Paystack settlement')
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
  const subaccountCode = preparedData.paystack_subaccount_code
  const amount = preparedData.balance_due_kobo
  const platformFeePercent = Number(preparedData.platform_fee_percent)
  const feeBearer = preparedData.fee_bearer

  if (typeof paymentUrl === 'string' && paymentUrl.length > 0) {
    try {
      return Response.json({ authorizationUrl: getPaystackCheckoutUrl(paymentUrl), reference })
    } catch {
      console.warn('Replacing a legacy non-Paystack balance payment link.')
    }
  }
  if (
    typeof reference !== 'string' ||
    typeof email !== 'string' ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    typeof slug !== 'string' ||
    typeof subaccountCode !== 'string' ||
    !subaccountCode.trim() ||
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
  const successUrl = new URL(`/${encodeURIComponent(slug)}`, siteUrl)
  successUrl.searchParams.set('balance_reference', reference)
  if (['localhost', '127.0.0.1', '::1'].includes(new URL(siteUrl).hostname)) {
    return Response.json(
      { error: 'Paystack checkout requires a publicly reachable site URL. Configure NEXT_PUBLIC_SITE_URL or use a public development tunnel.' },
      { status: 503 }
    )
  }

  let result: unknown
  try {
    result = await paystackRequest('/transaction/initialize', {
      method: 'POST',
      body: {
        email,
        amount,
        currency: 'NGN',
        reference,
        subaccount: subaccountCode,
        ...(platformFeePercent > 0
          ? { transaction_charge: Math.round(amount * platformFeePercent / 100) }
          : {}),
        bearer: feeBearer,
        callback_url: successUrl.toString(),
        metadata: {
          booka_balance: {
            booking_id: body.bookingId,
            balance_due_kobo: amount,
          },
        },
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not initialize Paystack checkout.'
    return Response.json(
      { error: message },
      { status: 502 }
    )
  }
  if (!isRecord(result) || result.status !== true || !isRecord(result.data)) {
    return Response.json({ error: 'Paystack returned an invalid checkout response.' }, { status: 502 })
  }
  let authorizationUrl: string
  try {
    authorizationUrl = getPaystackCheckoutUrl(result.data.authorization_url)
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : 'Paystack returned an invalid payment link.',
    }, { status: 502 })
  }
  if (result.data.reference !== reference) {
    return Response.json({ error: 'Paystack returned a mismatched payment reference.' }, { status: 502 })
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: savedBooking, error: saveError } = await adminClient
    .from('appointments')
    .update({ balance_payment_url: authorizationUrl.toString() })
    .eq('id', body.bookingId)
    .eq('balance_payment_reference', reference)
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

  return Response.json({ authorizationUrl, reference })
}
