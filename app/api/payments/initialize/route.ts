import { createClient } from '@supabase/supabase-js'
import {
  calculatePlatformFeeKobo,
  getEffectivePlatformFeePercent,
  getPaystackCheckoutUrl,
  hasActiveMonthlySubscription,
  PAYSTACK_FEE_BEARER,
  paystackRequest,
} from '@/lib/paystack'
import { parseAppointmentTime } from '@/lib/booking-time-slots'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

type BookingSelection = { serviceId: string; addonId: string }

function isBookingSelection(value: unknown): value is BookingSelection {
  if (!isRecord(value)) return false
  return (
    typeof value.serviceId === 'string' &&
    value.serviceId.length > 0 &&
    value.serviceId.length <= 120 &&
    typeof value.addonId === 'string' &&
    value.addonId.length > 0 &&
    value.addonId.length <= 120
  )
}

function parseBookingSelections(value: unknown): BookingSelection[] | null {
  if (!Array.isArray(value) || value.length < 1) return null

  const selections: BookingSelection[] = []
  for (const item of value) {
    if (!isBookingSelection(item)) return null
    selections.push(item)
  }

  const selectionKeys = selections.map((item) => `${item.serviceId}\u0000${item.addonId}`)
  return new Set(selectionKeys).size === selections.length ? selections : null
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  if (!isRecord(body)) {
    return Response.json({ error: 'Invalid booking details.' }, { status: 400 })
  }

  const {
    slug,
    items: submittedItems,
    clientName,
    clientPhone,
    clientEmail,
    clientNotes,
    appointmentDate,
    appointmentTime,
  } = body
  const items = parseBookingSelections(submittedItems)
  const appointmentTimeSlot = typeof appointmentTime === 'string'
    ? parseAppointmentTime(appointmentTime)
    : null

  if (
    !items ||
    typeof slug !== 'string' || slug.length > 120 ||
    typeof clientName !== 'string' || clientName.trim().length < 2 || clientName.length > 120 ||
    typeof clientPhone !== 'string' || clientPhone.trim().length < 5 || clientPhone.length > 40 ||
    typeof clientEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail) || clientEmail.length > 254 ||
    typeof clientNotes !== 'string' || clientNotes.length > 1000 ||
    typeof appointmentDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(appointmentDate) ||
    !appointmentTimeSlot
  ) {
    return Response.json({ error: 'Please provide valid booking details and a valid email address.' }, { status: 400 })
  }

  const appointmentDateValue = new Date(`${appointmentDate}T00:00:00.000Z`)
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  const latestDate = new Date(today)
  latestDate.setUTCDate(latestDate.getUTCDate() + 90)
  if (
    Number.isNaN(appointmentDateValue.getTime()) ||
    appointmentDateValue < today ||
    appointmentDateValue > latestDate
  ) {
    return Response.json({ error: 'Please select a date within the next 90 days.' }, { status: 400 })
  }

  const paystackSecret = process.env.PAYSTACK_SECRET_KEY
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!paystackSecret || !supabaseUrl || !serviceRoleKey) {
    return Response.json(
      { error: 'Payment processing is not configured. Please contact the business.' },
      { status: 503 }
    )
  }
  try {
    if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(paystackSecret)) {
      throw new Error('Paystack secret key must be a test or live secret key.')
    }
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : 'Paystack payment processing is misconfigured.',
    }, { status: 503 })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const { data: platformSettings, error: settingsError } = await supabase
    .from('platform_settings')
    .select('booking_deposit_percent, maintenance_mode, subscription_transaction_fee_percent')
    .eq('singleton', true)
    .maybeSingle()
  if (settingsError || !platformSettings) {
    return Response.json({ error: 'Platform checkout settings are unavailable.' }, { status: 503 })
  }
  if (platformSettings.maintenance_mode) {
    return Response.json({ error: 'Booking payments are temporarily paused. Please try again later.' }, { status: 503 })
  }
  const depositPercent = Number(platformSettings.booking_deposit_percent)
  if (!Number.isFinite(depositPercent) || depositPercent < 1 || depositPercent > 100) {
    return Response.json({ error: 'Booking deposit settings are invalid.' }, { status: 503 })
  }

  const { data: business, error: businessError } = await supabase
    .from('businesses')
    .select('business_id, currency, lifecycle_status, paystack_subaccount_code, platform_fee_percent, pricing_plan, subscription_status, subscription_current_period_end')
    .eq('slug', slug)
    .maybeSingle()
  if (businessError) {
    return Response.json({ error: 'Could not load the business for payment.' }, { status: 500 })
  }
  if (!business) {
    return Response.json({ error: 'This business could not be found.' }, { status: 404 })
  }
  if (business.lifecycle_status !== 'active') {
    return Response.json({ error: 'This studio is currently suspended and cannot accept bookings.' }, { status: 409 })
  }
  if (
    business.pricing_plan === 'monthly_subscription' &&
    !hasActiveMonthlySubscription(
      business.pricing_plan,
      business.subscription_status,
      business.subscription_current_period_end
    )
  ) {
    return Response.json(
      { error: 'This business must activate its monthly subscription before accepting bookings.' },
      { status: 409 }
    )
  }
  if (!business.paystack_subaccount_code?.trim()) {
    return Response.json(
      { error: 'This studio has not completed its Paystack settlement setup yet. Please contact the studio before booking.' },
      { status: 409 }
    )
  }
  if (!business.currency.startsWith('NGN')) {
    return Response.json({ error: 'Paystack checkout currently supports NGN bookings only.' }, { status: 400 })
  }
  const paygFeePercent = Number(business.platform_fee_percent)
  const subscriptionFeePercent = Number(platformSettings.subscription_transaction_fee_percent)
  const platformFeePercent = getEffectivePlatformFeePercent(
    business.pricing_plan,
    business.subscription_status,
    business.subscription_current_period_end,
    paygFeePercent,
    subscriptionFeePercent
  )
  if (
    !Number.isFinite(platformFeePercent) ||
    platformFeePercent < 0 ||
    platformFeePercent > 100
  ) {
    return Response.json({ error: 'This studio has invalid Paystack fee settings.' }, { status: 503 })
  }

  const categoryIds = [...new Set(items.map((item) => item.serviceId))]
  const addonIds = [...new Set(items.map((item) => item.addonId))]
  const { data: activeCategories, error: categoriesError } = await supabase
    .from('services')
    .select('id')
    .eq('business_id', business.business_id)
    .in('id', categoryIds)
    .eq('is_active', true)
  if (categoriesError) {
    return Response.json({ error: 'Could not load the selected categories.' }, { status: 500 })
  }
  if ((activeCategories ?? []).length !== categoryIds.length) {
    return Response.json({ error: 'One or more selected categories are no longer available.' }, { status: 400 })
  }

  const { data: availableAddons, error: addonsError } = await supabase
    .from('service_addons')
    .select('id, service_id, name, price, duration_minutes, available_time_slots')
    .eq('business_id', business.business_id)
    .in('service_id', categoryIds)
    .in('id', addonIds)
    .eq('is_active', true)
    .gt('price', 0)
  if (addonsError) {
    return Response.json({ error: 'Could not load the selected bookable items.' }, { status: 500 })
  }
  const availableAddonsByKey = new Map(
    (availableAddons ?? []).map((addon) => [`${addon.service_id}\u0000${addon.id}`, addon])
  )
  const selectedAddons = items.map((item) =>
    availableAddonsByKey.get(`${item.serviceId}\u0000${item.addonId}`)
  ).filter((addon): addon is NonNullable<typeof addon> => addon !== undefined)
  if (selectedAddons.length !== items.length) {
    return Response.json({ error: 'One or more selected items are no longer available.' }, { status: 400 })
  }
  if (!selectedAddons.some((addon) =>
    Array.isArray(addon.available_time_slots) &&
    addon.available_time_slots.includes(appointmentTimeSlot)
  )) {
    return Response.json({ error: 'The selected items are not available at this time. Choose another time.' }, { status: 400 })
  }

  const normalizedClientPhone = clientPhone.trim()
  const normalizedClientEmail = clientEmail.trim().toLowerCase()
  const [phoneRestriction, emailRestriction] = await Promise.all([
    supabase
      .from('platform_customer_restrictions')
      .select('id')
      .eq('business_id', business.business_id)
      .eq('is_active', true)
      .eq('client_phone', normalizedClientPhone)
      .maybeSingle(),
    supabase
      .from('platform_customer_restrictions')
      .select('id')
      .eq('business_id', business.business_id)
      .eq('is_active', true)
      .eq('client_email', normalizedClientEmail)
      .maybeSingle(),
  ])
  const restrictionLookupError = phoneRestriction.error ?? emailRestriction.error
  if (restrictionLookupError) {
    console.error('Could not check customer booking restriction:', restrictionLookupError)
    return Response.json(
      { error: 'Could not verify booking eligibility. Please try again.' },
      { status: 503 }
    )
  }
  if (phoneRestriction.data || emailRestriction.data) {
    return Response.json(
      { error: 'This customer is unable to book with this studio. Please contact support.' },
      { status: 403 }
    )
  }

  const totalPrice = selectedAddons.reduce((total, addon) => total + addon.price, 0)
  const totalBookingKobo = Math.round(totalPrice * 100)
  const depositPaidKobo = Math.round(totalPrice * depositPercent)
  const platformFeeKobo = calculatePlatformFeeKobo(totalBookingKobo, platformFeePercent)
  const reference = `booka_${crypto.randomUUID()}`
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/+$/, '')
  const successUrl = new URL(`/${encodeURIComponent(slug)}`, siteUrl)
  successUrl.searchParams.set('payment_reference', reference)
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
        email: normalizedClientEmail,
        amount: depositPaidKobo,
        currency: 'NGN',
        reference,
        subaccount: business.paystack_subaccount_code,
        ...(platformFeeKobo > 0 ? { transaction_charge: platformFeeKobo } : {}),
        bearer: PAYSTACK_FEE_BEARER,
        callback_url: successUrl.toString(),
        metadata: {
          booka_booking: {
            slug,
            items: items.map((item) => ({
              service_id: item.serviceId,
              addon_id: item.addonId,
            })),
            client_name: clientName.trim(),
            client_phone: normalizedClientPhone,
            client_email: normalizedClientEmail,
            client_notes: clientNotes.trim(),
            appointment_date: appointmentDate,
            appointment_time: appointmentTime,
            deposit_paid_kobo: depositPaidKobo,
            deposit_percent: depositPercent,
            total_booking_kobo: totalBookingKobo,
            platform_fee_kobo: platformFeeKobo,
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
  let checkoutUrl: string
  try {
    checkoutUrl = getPaystackCheckoutUrl(result.data.authorization_url)
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : 'Paystack returned an invalid payment link.',
    }, { status: 502 })
  }
  if (result.data.reference !== reference) {
    return Response.json({ error: 'Paystack returned a mismatched payment reference.' }, { status: 502 })
  }
  return Response.json({
    authorizationUrl: checkoutUrl,
    reference,
  })
}
