import { createClient } from '@supabase/supabase-js'

export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey) {
    return Response.json(
      { error: 'Pricing options are not configured. Please contact support.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    )
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data, error } = await supabase
    .from('platform_settings')
    .select('default_platform_fee_percent, subscription_monthly_fee_kobo, subscription_transaction_fee_percent')
    .eq('singleton', true)
    .maybeSingle()

  if (error || !data) {
    console.error('Onboarding pricing lookup failed:', error)
    return Response.json(
      { error: 'Could not load pricing options. Please try again.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    )
  }

  const pricingSettings = {
    paygFeePercent: Number(data.default_platform_fee_percent),
    subscriptionMonthlyFeeKobo: Number(data.subscription_monthly_fee_kobo),
    subscriptionTransactionFeePercent: Number(data.subscription_transaction_fee_percent),
  }
  if (
    !Number.isFinite(pricingSettings.paygFeePercent) ||
    pricingSettings.paygFeePercent < 0 ||
    pricingSettings.paygFeePercent > 100 ||
    !Number.isSafeInteger(pricingSettings.subscriptionMonthlyFeeKobo) ||
    pricingSettings.subscriptionMonthlyFeeKobo <= 0 ||
    !Number.isFinite(pricingSettings.subscriptionTransactionFeePercent) ||
    pricingSettings.subscriptionTransactionFeePercent < 0 ||
    pricingSettings.subscriptionTransactionFeePercent > 100
  ) {
    console.error('Onboarding pricing lookup returned invalid platform settings.')
    return Response.json(
      { error: 'Pricing options are unavailable. Please contact support.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    )
  }

  return Response.json(pricingSettings, {
    headers: { 'Cache-Control': 'no-store' },
  })
}
