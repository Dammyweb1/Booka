import { createClient } from '@supabase/supabase-js'
import { paystackRequest } from '@/lib/paystack'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export async function POST(request: Request) {
  const authorization = request.headers.get('authorization')
  const accessToken = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!accessToken) {
    return Response.json({ error: 'Sign in to verify a subscription.' }, { status: 401 })
  }
  if (!supabaseUrl || !publishableKey || !serviceRoleKey) {
    return Response.json({ error: 'Subscription verification is not configured.' }, { status: 503 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 })
  }
  if (
    typeof body !== 'object' ||
    body === null ||
    !('reference' in body) ||
    typeof body.reference !== 'string' ||
    !/^booka_subscription_[0-9a-f-]{36}$/i.test(body.reference)
  ) {
    return Response.json({ error: 'Invalid subscription reference.' }, { status: 400 })
  }

  const ownerClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  })
  const { data: authData, error: authError } = await ownerClient.auth.getUser()
  if (authError || !authData.user) {
    return Response.json({ error: 'Your session has expired. Sign in again.' }, { status: 401 })
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: business, error } = await serviceClient
    .from('businesses')
    .select('business_id, subscription_status, subscription_current_period_end')
    .eq('owner_id', authData.user.id)
    .eq('subscription_reference', body.reference)
    .maybeSingle()
  if (error) {
    return Response.json({ error: 'Could not verify the subscription.' }, { status: 500 })
  }
  if (!business) {
    return Response.json({ pending: true }, { status: 202 })
  }
  if (business.subscription_status === 'active') {
    return Response.json({
      status: business.subscription_status,
      currentPeriodEnd: business.subscription_current_period_end,
    })
  }

  let verification: unknown
  try {
    verification = await paystackRequest(`/transaction/verify/${encodeURIComponent(body.reference)}`)
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : 'Could not verify the subscription payment.',
    }, { status: 502 })
  }
  if (
    !isRecord(verification) ||
    verification.status !== true ||
    !isRecord(verification.data) ||
    verification.data.status !== 'success' ||
    verification.data.currency !== 'NGN' ||
    !Number.isSafeInteger(verification.data.amount) ||
    verification.data.reference !== body.reference
  ) {
    return Response.json({ pending: true }, { status: 202 })
  }

  const { data: settings, error: settingsError } = await serviceClient
    .from('platform_settings')
    .select('subscription_monthly_fee_kobo')
    .eq('singleton', true)
    .maybeSingle()
  if (settingsError || !settings || verification.data.amount !== Number(settings.subscription_monthly_fee_kobo)) {
    return Response.json({ error: 'Subscription payment amount could not be reconciled.' }, { status: 409 })
  }

  const periodEnd = new Date()
  periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1)
  const { data: activated, error: activationError } = await serviceClient
    .from('businesses')
    .update({
      pricing_plan: 'monthly_subscription',
      subscription_status: 'active',
      subscription_current_period_end: periodEnd.toISOString(),
      subscription_started_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('owner_id', authData.user.id)
    .eq('subscription_reference', body.reference)
    .eq('subscription_status', 'pending')
    .select('subscription_status, subscription_current_period_end')
    .maybeSingle()
  if (activationError) {
    return Response.json({ error: 'Could not activate the subscription.' }, { status: 500 })
  }
  if (!activated) {
    return Response.json({ error: 'The subscription payment could not be activated.' }, { status: 409 })
  }

  return Response.json({
    status: activated.subscription_status,
    currentPeriodEnd: activated.subscription_current_period_end,
  })
}
