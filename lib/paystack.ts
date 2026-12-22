import { createHmac, timingSafeEqual } from 'node:crypto'

export const PAYSTACK_FEE_BEARER = 'subaccount' as const

export function calculatePlatformFeeKobo(totalBookingKobo: number, platformFeePercent: number) {
  if (
    !Number.isSafeInteger(totalBookingKobo) ||
    totalBookingKobo <= 0 ||
    !Number.isFinite(platformFeePercent) ||
    platformFeePercent < 0 ||
    platformFeePercent > 100
  ) {
    throw new Error('Invalid platform fee calculation.')
  }

  return Math.round(totalBookingKobo * platformFeePercent / 100)
}

export function hasActiveMonthlySubscription(
  pricingPlan: unknown,
  subscriptionStatus: unknown,
  subscriptionPeriodEnd: unknown
) {
  return (
    pricingPlan === 'monthly_subscription' &&
    subscriptionStatus === 'active' &&
    typeof subscriptionPeriodEnd === 'string' &&
    Date.parse(subscriptionPeriodEnd) > Date.now()
  )
}

export function getEffectivePlatformFeePercent(
  pricingPlan: unknown,
  subscriptionStatus: unknown,
  subscriptionPeriodEnd: unknown,
  paygFeePercent: number,
  subscriptionFeePercent: number
) {
  return hasActiveMonthlySubscription(pricingPlan, subscriptionStatus, subscriptionPeriodEnd)
    ? subscriptionFeePercent
    : paygFeePercent
}

type PaystackRequestOptions = {
  method?: 'GET' | 'POST'
  body?: Record<string, unknown>
}

export class PaystackApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'PaystackApiError'
    this.status = status
  }
}

export function getPaystackSecret(apiKey = process.env.PAYSTACK_SECRET_KEY) {
  if (!apiKey?.trim()) throw new Error('Paystack secret key is not configured.')
  if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(apiKey)) {
    throw new Error('Paystack secret key must be a test or live secret key.')
  }
  return apiKey
}

export async function paystackRequest(
  path: string,
  options: PaystackRequestOptions = {}
): Promise<unknown> {
  const apiKey = getPaystackSecret()
  let response: Response
  try {
    response = await fetch(new URL(path, 'https://api.paystack.co'), {
      method: options.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    })
  } catch {
    throw new Error('Could not connect to Paystack. Please try again.')
  }

  let result: unknown
  try {
    result = await response.json()
  } catch {
    throw new Error('Paystack returned an invalid response.')
  }
  if (!response.ok) {
    const message = typeof result === 'object' && result !== null &&
      'message' in result && typeof result.message === 'string'
      ? result.message
      : 'Paystack could not complete the request.'
    throw new PaystackApiError(message, response.status)
  }
  return result
}

export function getPaystackCheckoutUrl(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Paystack returned an invalid payment link.')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('Paystack returned an invalid payment link.')
  }
  if (url.protocol !== 'https:' || url.hostname !== 'checkout.paystack.com' || url.username || url.password) {
    throw new Error('Paystack returned an unsupported payment link.')
  }
  return url.toString()
}

export function verifyPaystackWebhookSignature(
  signature: string | null,
  rawBody: string,
  secret = process.env.PAYSTACK_SECRET_KEY
) {
  if (!signature || !secret) return false
  const expected = createHmac('sha512', secret).update(rawBody, 'utf8').digest()
  let supplied: Buffer
  try {
    supplied = Buffer.from(signature, 'hex')
  } catch {
    return false
  }
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}
