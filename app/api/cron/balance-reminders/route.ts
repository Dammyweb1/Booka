import { timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import nodemailer from 'nodemailer'
import {
  getPaystackCheckoutUrl,
  paystackRequest,
} from '@/lib/paystack'

export const runtime = 'nodejs'

type BalanceReminder = {
  bookingId: string
  clientEmail: string
  clientName: string
  businessName: string
  slug: string
  appointmentDate: string
  appointmentTime: string
  amountKobo: number
  reference: string
  paymentUrl: string | null
  subaccountCode: string
  platformFeePercent: number
  feeBearer: 'account' | 'subaccount'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isAuthorized(request: Request, secret: string) {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  const supplied = Buffer.from(token)
  const expected = Buffer.from(secret)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

function parseReminder(value: unknown): BalanceReminder | null {
  if (!isRecord(value)) return null
  const amountKobo = Number(value.balance_due_kobo)
  const platformFeePercent = Number(value.platform_fee_percent)

  if (
    typeof value.booking_id !== 'string' ||
    typeof value.client_email !== 'string' ||
    typeof value.client_name !== 'string' ||
    typeof value.business_name !== 'string' ||
    typeof value.slug !== 'string' ||
    typeof value.appointment_date !== 'string' ||
    typeof value.appointment_time !== 'string' ||
    !Number.isSafeInteger(amountKobo) ||
    amountKobo <= 0 ||
    typeof value.reference !== 'string' ||
    !(value.payment_url === null || typeof value.payment_url === 'string') ||
    typeof value.paystack_subaccount_code !== 'string' ||
    !value.paystack_subaccount_code.trim() ||
    !Number.isFinite(platformFeePercent) ||
    platformFeePercent < 0 ||
    platformFeePercent > 100 ||
    (value.fee_bearer !== 'account' && value.fee_bearer !== 'subaccount')
  ) {
    return null
  }

  return {
    bookingId: value.booking_id,
    clientEmail: value.client_email,
    clientName: value.client_name,
    businessName: value.business_name,
    slug: value.slug,
    appointmentDate: value.appointment_date,
    appointmentTime: value.appointment_time,
    amountKobo,
    reference: value.reference,
    paymentUrl: value.payment_url,
    subaccountCode: value.paystack_subaccount_code,
    platformFeePercent,
    feeBearer: value.fee_bearer,
  }
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] ?? character)
}

function formatAppointmentDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return value
  const [, year, month, day] = match
  return new Intl.DateTimeFormat('en-NG', {
    dateStyle: 'long',
    timeZone: 'Africa/Lagos',
  }).format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12)))
}

async function createBalancePaymentLink(
  reminder: BalanceReminder,
  siteUrl: string,
  savePaymentUrl: (reminder: BalanceReminder, paymentUrl: string) => Promise<void>
) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reminder.clientEmail)) {
    throw new Error('The booking is missing a valid customer email address.')
  }
  if (reminder.paymentUrl) {
    try {
      return getPaystackCheckoutUrl(reminder.paymentUrl)
    } catch {
      console.warn('Replacing a legacy non-Paystack balance payment link.')
    }
  }

  const site = new URL(siteUrl)
  if (['localhost', '127.0.0.1', '::1'].includes(site.hostname)) {
    throw new Error('Paystack checkout requires a publicly reachable site URL.')
  }
  const successUrl = new URL(`/${encodeURIComponent(reminder.slug)}`, site)
  successUrl.searchParams.set('balance_reference', reminder.reference)
  let result: unknown
  result = await paystackRequest('/transaction/initialize', {
    method: 'POST',
    body: {
      email: reminder.clientEmail,
      amount: reminder.amountKobo,
      currency: 'NGN',
      reference: reminder.reference,
      subaccount: reminder.subaccountCode,
      ...(reminder.platformFeePercent > 0
        ? { transaction_charge: Math.round(reminder.amountKobo * reminder.platformFeePercent / 100) }
        : {}),
      bearer: reminder.feeBearer,
      callback_url: successUrl.toString(),
      metadata: {
        booka_balance: {
          booking_id: reminder.bookingId,
          balance_due_kobo: reminder.amountKobo,
        },
      },
    },
  })

  if (!isRecord(result) || result.status !== true || !isRecord(result.data)) {
    throw new Error('Paystack returned an invalid checkout response.')
  }
  const paymentUrl = getPaystackCheckoutUrl(result.data.authorization_url)
  if (result.data.reference !== reminder.reference) {
    throw new Error('Paystack returned a mismatched payment reference.')
  }
  await savePaymentUrl(reminder, paymentUrl)

  return paymentUrl
}

async function sendBalanceReminder(
  transporter: ReturnType<typeof nodemailer.createTransport>,
  from: string,
  reminder: BalanceReminder,
  paymentUrl: string
) {
  const businessName = escapeHtml(reminder.businessName)
  const clientName = escapeHtml(reminder.clientName)
  const appointmentDate = escapeHtml(formatAppointmentDate(reminder.appointmentDate))
  const appointmentTime = escapeHtml(reminder.appointmentTime)
  const subjectBusinessName = reminder.businessName.replace(/[\r\n]+/g, ' ').trim()
  const amount = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(reminder.amountKobo / 100)
  const safePaymentUrl = escapeHtml(paymentUrl)

  await transporter.sendMail({
    from,
    to: reminder.clientEmail,
    subject: `Your remaining booking balance for ${subjectBusinessName}`,
    text: [
      `Hello ${reminder.clientName},`,
      '',
      `Your appointment with ${reminder.businessName} is scheduled for ${reminder.appointmentDate} at ${reminder.appointmentTime}.`,
      `The remaining balance is ${amount}.`,
      '',
      `Pay securely with Paystack: ${paymentUrl}`,
      '',
      'If you have already paid, you can ignore this reminder.',
    ].join('\n'),
    html: `
      <p>Hello ${clientName},</p>
      <p>Your appointment with <strong>${businessName}</strong> is scheduled for
        <strong>${appointmentDate}</strong> at <strong>${appointmentTime}</strong>.</p>
      <p>Your remaining balance is <strong>${escapeHtml(amount)}</strong>.</p>
      <p><a href="${safePaymentUrl}">Pay securely with Paystack</a></p>
      <p>If you have already paid, you can ignore this reminder.</p>
    `,
  })
}

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const paystackSecret = process.env.PAYSTACK_SECRET_KEY
  const smtpHost = process.env.ZEPTOMAIL_SMTP_HOST || 'smtp.zeptomail.com'
  const smtpPort = Number(process.env.ZEPTOMAIL_SMTP_PORT || 465)
  const smtpUser = process.env.ZEPTOMAIL_SMTP_USER
  const smtpPassword = process.env.ZEPTOMAIL_SMTP_PASSWORD
  const smtpFrom = process.env.ZEPTOMAIL_SMTP_FROM || smtpUser

  if (
    !cronSecret?.trim() ||
    !supabaseUrl?.trim() ||
    !serviceRoleKey?.trim() ||
    !paystackSecret?.trim() ||
    !/^sk_(test|live)_[A-Za-z0-9]+$/.test(paystackSecret) ||
    !smtpUser?.trim() ||
    !smtpPassword?.trim() ||
    !smtpFrom?.trim() ||
    !Number.isInteger(smtpPort) ||
    smtpPort < 1 ||
    smtpPort > 65535
  ) {
    const missingConfiguration: string[] = []
    if (!cronSecret?.trim()) missingConfiguration.push('CRON_SECRET')
    if (!supabaseUrl?.trim()) missingConfiguration.push('NEXT_PUBLIC_SUPABASE_URL')
    if (!serviceRoleKey?.trim()) missingConfiguration.push('SUPABASE_SERVICE_ROLE_KEY')
    if (!paystackSecret?.trim() || !/^sk_(test|live)_[A-Za-z0-9]+$/.test(paystackSecret)) {
      missingConfiguration.push('PAYSTACK_SECRET_KEY')
    }
    if (!smtpUser?.trim()) missingConfiguration.push('ZEPTOMAIL_SMTP_USER')
    if (!smtpPassword?.trim()) missingConfiguration.push('ZEPTOMAIL_SMTP_PASSWORD')
    if (!smtpFrom?.trim()) missingConfiguration.push('ZEPTOMAIL_SMTP_FROM')
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
      missingConfiguration.push('ZEPTOMAIL_SMTP_PORT (must be an integer from 1 to 65535)')
    }
    return Response.json(
      { error: 'Balance reminder processing is not configured.', missing: missingConfiguration },
      { status: 503 },
    )
  }
  if (!isAuthorized(request, cronSecret)) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 })
  }
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data, error } = await supabase.rpc('claim_due_booking_balance_reminders', {
    p_limit: 10,
  })
  if (error) {
    console.error('Could not claim due booking balance reminders:', error.message)
    return Response.json({ error: 'Could not load due balance reminders.' }, { status: 500 })
  }

  const rawReminders: unknown[] = data ?? []
  const reminders = rawReminders.map(parseReminder)
  if (reminders.length === 0) return Response.json({ sent: 0, failed: 0 })

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    auth: { user: smtpUser, pass: smtpPassword },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  })
  const savePaymentUrl = async (reminder: BalanceReminder, paymentUrl: string) => {
    const { data: savedBooking, error: saveError } = await supabase
      .from('appointments')
      .update({ balance_payment_url: paymentUrl })
      .eq('id', reminder.bookingId)
      .eq('balance_payment_reference', reminder.reference)
      .eq('balance_payment_status', 'pending')
      .select('id')
      .maybeSingle()

    if (saveError) {
      console.error('Could not save an automated balance payment link:', saveError.message)
      throw new Error('The Paystack link could not be saved.')
    }
    if (!savedBooking) throw new Error('The booking balance changed before its payment link could be saved.')
  }

  let sent = 0
  let failed = 0
  await Promise.all(reminders.map(async (reminder) => {
    if (!reminder) {
      failed += 1
      console.error('A due balance reminder returned invalid booking details.')
      return
    }

    try {
      const paymentUrl = await createBalancePaymentLink(reminder, siteUrl, savePaymentUrl)
      await sendBalanceReminder(transporter, smtpFrom, reminder, paymentUrl)
      const { data: completed, error: completeError } = await supabase.rpc(
        'complete_booking_balance_reminder',
        { p_booking_id: reminder.bookingId, p_reference: reminder.reference }
      )
      if (completeError || completed !== true) {
        console.error('Could not mark a balance reminder as sent:', {
          bookingId: reminder.bookingId,
          error: completeError?.message ?? 'The booking was no longer eligible.',
        })
        failed += 1
        return
      }
      sent += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unexpected reminder delivery failure.'
      console.error('Automated balance reminder failed:', {
        bookingId: reminder.bookingId,
        error: message,
      })
      const { error: releaseError } = await supabase.rpc(
        'release_booking_balance_reminder_claim',
        { p_booking_id: reminder.bookingId, p_reference: reminder.reference }
      )
      if (releaseError) {
        console.error('Could not release a failed balance reminder claim:', {
          bookingId: reminder.bookingId,
          error: releaseError.message,
        })
      }
      failed += 1
    }
  }))

  return Response.json({ sent, failed }, { status: failed > 0 ? 500 : 200 })
}
