import { timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import nodemailer from 'nodemailer'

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
  subaccount: string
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
    typeof value.subaccount !== 'string' ||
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
    subaccount: value.subaccount,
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

function getPaystackUrl(value: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('Paystack returned an invalid payment link.')
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'checkout.paystack.com' ||
    url.username ||
    url.password
  ) {
    throw new Error('Paystack returned an unsupported payment link.')
  }
  return url.toString()
}

async function createBalancePaymentLink(
  reminder: BalanceReminder,
  paystackSecret: string,
  siteUrl: string,
  savePaymentUrl: (reminder: BalanceReminder, paymentUrl: string) => Promise<void>
) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reminder.clientEmail)) {
    throw new Error('The booking is missing a valid customer email address.')
  }
  if (reminder.paymentUrl) return getPaystackUrl(reminder.paymentUrl)
  if (!reminder.subaccount.trim()) {
    throw new Error('The booking is missing a settlement account.')
  }

  const site = new URL(siteUrl)
  const transactionCharge = Math.round(reminder.amountKobo * reminder.platformFeePercent / 100)
  let response: Response
  try {
    response = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: reminder.clientEmail,
        amount: reminder.amountKobo,
        currency: 'NGN',
        reference: reminder.reference,
        subaccount: reminder.subaccount,
        ...(transactionCharge > 0 ? { transaction_charge: transactionCharge } : {}),
        bearer: reminder.feeBearer,
        callback_url: `${site.origin}/${encodeURIComponent(reminder.slug)}?balance_reference=${encodeURIComponent(reminder.reference)}`,
        metadata: {
          booka_balance: {
            booking_id: reminder.bookingId,
            balance_due_kobo: reminder.amountKobo,
          },
        },
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    })
  } catch {
    throw new Error('Could not connect to Paystack.')
  }

  let result: unknown
  try {
    result = await response.json()
  } catch {
    throw new Error('Paystack returned an invalid response.')
  }
  if (
    !response.ok ||
    !isRecord(result) ||
    result.status !== true ||
    !isRecord(result.data) ||
    typeof result.data.authorization_url !== 'string'
  ) {
    const message = isRecord(result) && typeof result.message === 'string'
      ? result.message
      : 'Could not initialize the balance payment.'
    throw new Error(message)
  }

  const paymentUrl = getPaystackUrl(result.data.authorization_url)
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
    if (!paystackSecret?.trim()) missingConfiguration.push('PAYSTACK_SECRET_KEY')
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
  if (!paystackSecret.startsWith('sk_test_')) {
    return Response.json({ error: 'Only Paystack sandbox balance payments are enabled.' }, { status: 503 })
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data, error } = await supabase.rpc('claim_due_booking_balance_reminders', { p_limit: 10 })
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
      .eq('balance_paystack_reference', reminder.reference)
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
      const paymentUrl = await createBalancePaymentLink(reminder, paystackSecret, siteUrl, savePaymentUrl)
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
