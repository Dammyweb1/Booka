import { createClient } from '@supabase/supabase-js'
import { getPaystackCheckoutUrl, paystackRequest } from '@/lib/paystack'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export async function POST(request: Request) {
  const authorization = request.headers.get('authorization')
  const accessToken = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null
  const paystackSecret = process.env.PAYSTACK_SECRET_KEY
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!accessToken) {
    return Response.json({ error: 'Sign in to activate a subscription.' }, { status: 401 })
  }
  if (!paystackSecret || !supabaseUrl || !publishableKey || !serviceRoleKey) {
    return Response.json({ error: 'Subscription payment is not configured.' }, { status: 503 })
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

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const [{ data: business, error: businessError }, { data: settings, error: settingsError }] =
    await Promise.all([
      adminClient
        .from('businesses')
        .select('business_id, slug, owner_id, email, pricing_plan, subscription_status, subscription_current_period_end')
        .eq('owner_id', authData.user.id)
        .maybeSingle(),
      adminClient
        .from('platform_settings')
        .select('subscription_monthly_fee_kobo')
        .eq('singleton', true)
        .maybeSingle(),
    ])

  if (businessError || settingsError) {
    return Response.json({ error: 'Could not load subscription settings.' }, { status: 500 })
  }
  if (!business) {
    return Response.json({ error: 'No business profile is linked to this account.' }, { status: 404 })
  }
  if (business.pricing_plan !== 'monthly_subscription') {
    return Response.json(
      { error: 'Monthly subscriptions are available on demand. Contact Booka support to request a monthly subscription.' },
      { status: 403 }
    )
  }
  if (
    business.subscription_status === 'active' &&
    typeof business.subscription_current_period_end === 'string' &&
    Date.parse(business.subscription_current_period_end) > Date.now()
  ) {
    return Response.json({ error: 'Your subscription is already active.' }, { status: 409 })
  }

  const amount = Number(settings?.subscription_monthly_fee_kobo)
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return Response.json({ error: 'The subscription price is invalid.' }, { status: 503 })
  }

  const reference = `booka_subscription_${crypto.randomUUID()}`
  const requestOrigin = new URL(request.url).origin
  const siteUrl = requestOrigin.replace(/\/+$/, '')
  const callbackUrl = new URL('/dashboard', siteUrl)
  callbackUrl.searchParams.set('subscription_reference', reference)

  const { error: pendingError } = await adminClient
    .from('businesses')
    .update({
      pricing_plan: 'monthly_subscription',
      subscription_status: 'pending',
      subscription_reference: reference,
      updated_at: new Date().toISOString(),
    })
    .eq('business_id', business.business_id)
    .eq('owner_id', authData.user.id)
  if (pendingError) {
    return Response.json({ error: 'Could not prepare the subscription payment.' }, { status: 500 })
  }

  let result: unknown
  try {
    result = await paystackRequest('/transaction/initialize', {
      method: 'POST',
      body: {
        email: business.email,
        amount,
        currency: 'NGN',
        reference,
        callback_url: callbackUrl.toString(),
        metadata: {
          booka_subscription: {
            business_id: business.business_id,
            monthly_fee_kobo: amount,
          },
        },
      },
    })
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : 'Could not initialize subscription checkout.',
    }, { status: 502 })
  }

  if (!isRecord(result) || result.status !== true || !isRecord(result.data)) {
    return Response.json({ error: 'Paystack returned an invalid subscription response.' }, { status: 502 })
  }
  let authorizationUrl: string
  try {
    authorizationUrl = getPaystackCheckoutUrl(result.data.authorization_url)
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : 'Paystack returned an invalid subscription link.',
    }, { status: 502 })
  }
  if (result.data.reference !== reference) {
    return Response.json({ error: 'Paystack returned a mismatched subscription reference.' }, { status: 502 })
  }

  return Response.json({ authorizationUrl, reference })
}
