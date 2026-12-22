import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, test } from 'node:test'
import {
  calculatePlatformFeeKobo,
  getEffectivePlatformFeePercent,
  getPaystackCheckoutUrl,
  getPaystackSecret,
  hasActiveMonthlySubscription,
  PAYSTACK_FEE_BEARER,
  paystackRequest,
  PaystackApiError,
  verifyPaystackWebhookSignature,
} from '../lib/paystack.ts'

const originalSecret = process.env.PAYSTACK_SECRET_KEY
const originalFetch = globalThis.fetch

beforeEach(() => {
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_bookaUnitTestKey'
})

afterEach(() => {
  if (originalSecret === undefined) delete process.env.PAYSTACK_SECRET_KEY
  else process.env.PAYSTACK_SECRET_KEY = originalSecret
  globalThis.fetch = originalFetch
})

test('accepts test and live secret-key formats and rejects invalid values', () => {
  assert.equal(getPaystackSecret('sk_test_bookaUnitTestKey'), 'sk_test_bookaUnitTestKey')
  assert.equal(getPaystackSecret('sk_live_bookaUnitTestKey'), 'sk_live_bookaUnitTestKey')
  assert.throws(() => getPaystackSecret(''))
  assert.throws(() => getPaystackSecret('pk_test_publicKey'))
  assert.throws(() => getPaystackSecret('sk_live_has spaces'))
})

test('accepts only secure Paystack checkout links', () => {
  assert.equal(
    getPaystackCheckoutUrl('https://checkout.paystack.com/abc123'),
    'https://checkout.paystack.com/abc123'
  )
  assert.throws(() => getPaystackCheckoutUrl('http://checkout.paystack.com/abc123'))
  assert.throws(() => getPaystackCheckoutUrl('https://example.com/abc123'))
  assert.throws(() => getPaystackCheckoutUrl('https://user:pass@checkout.paystack.com/abc123'))
  assert.throws(() => getPaystackCheckoutUrl('not a url'))
})

test('charges Paystack processing fees to the business subaccount', () => {
  assert.equal(PAYSTACK_FEE_BEARER, 'subaccount')
})

test('calculates the Booka fee from the full booking value', () => {
  assert.equal(calculatePlatformFeeKobo(1_000_000, 15), 150_000)
  assert.equal(calculatePlatformFeeKobo(300_000, 15), 45_000)
  assert.throws(() => calculatePlatformFeeKobo(0, 3))
})

test('uses the lower fee only for active subscriptions', () => {
  const activeUntil = new Date(Date.now() + 60_000).toISOString()
  assert.equal(hasActiveMonthlySubscription('monthly_subscription', 'active', activeUntil), true)
  assert.equal(hasActiveMonthlySubscription('payg', 'active', activeUntil), false)
  assert.equal(hasActiveMonthlySubscription('monthly_subscription', 'inactive', activeUntil), false)
  assert.equal(hasActiveMonthlySubscription('monthly_subscription', 'active', '2000-01-01T00:00:00Z'), false)
  assert.equal(getEffectivePlatformFeePercent('monthly_subscription', 'active', activeUntil, 15, 10), 10)
  assert.equal(getEffectivePlatformFeePercent('payg', 'active', activeUntil, 15, 10), 15)
  assert.equal(getEffectivePlatformFeePercent('monthly_subscription', 'inactive', activeUntil, 15, 10), 15)
  assert.equal(getEffectivePlatformFeePercent('monthly_subscription', 'active', '2000-01-01T00:00:00Z', 15, 10), 15)
})

test('verifies a webhook signature against the exact raw payload', () => {
  const rawBody = '{"event":"charge.success","data":{"reference":"booka_test"}}'
  const secret = 'sk_test_bookaUnitTestKey'
  const signature = createHmac('sha512', secret).update(rawBody, 'utf8').digest('hex')

  assert.equal(verifyPaystackWebhookSignature(signature, rawBody, secret), true)
  assert.equal(verifyPaystackWebhookSignature(signature, `${rawBody} `, secret), false)
  assert.equal(verifyPaystackWebhookSignature(signature, rawBody, 'sk_test_differentKey'), false)
  assert.equal(verifyPaystackWebhookSignature('invalid', rawBody, secret), false)
  assert.equal(verifyPaystackWebhookSignature(null, rawBody, secret), false)
})

test('sends authenticated JSON requests to Paystack and returns the response', async () => {
  let observedUrl
  let observedOptions
  globalThis.fetch = async (url, options) => {
    observedUrl = url
    observedOptions = options
    return Response.json({ status: true, data: { reference: 'booka_test' } })
  }

  const result = await paystackRequest('/transaction/initialize', {
    method: 'POST',
    body: { reference: 'booka_test' },
  })

  assert.equal(observedUrl.toString(), 'https://api.paystack.co/transaction/initialize')
  assert.equal(observedOptions.method, 'POST')
  assert.equal(observedOptions.headers.Authorization, 'Bearer sk_test_bookaUnitTestKey')
  assert.equal(observedOptions.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(observedOptions.body), { reference: 'booka_test' })
  assert.deepEqual(result, { status: true, data: { reference: 'booka_test' } })
})

test('surfaces provider HTTP errors with their status code', async () => {
  globalThis.fetch = async () => Response.json(
    { status: false, message: 'Invalid request.' },
    { status: 400 }
  )

  await assert.rejects(
    paystackRequest('/transaction/initialize', { method: 'POST', body: {} }),
    (error) => error instanceof PaystackApiError && error.status === 400 && error.message === 'Invalid request.'
  )
})

test('rejects invalid provider JSON responses', async () => {
  globalThis.fetch = async () => new Response('not json', { status: 200 })

  await assert.rejects(paystackRequest('/transaction/initialize'), {
    message: 'Paystack returned an invalid response.',
  })
})
