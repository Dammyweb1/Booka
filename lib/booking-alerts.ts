import nodemailer from 'nodemailer'

export interface BookingAlertDetails {
  id: string
  clientName: string
  clientEmail: string
  clientPhone: string
  serviceName: string
  appointmentDate: string
  appointmentTime: string
}

export interface BookingAlertBusiness {
  businessName: string
  ownerName: string
  email: string
  emailAlerts: boolean
}

export type BookingAlertEvent = 'new' | 'cancelled'

export interface CustomerEmailContent {
  to: string
  subject: string
  text: string
  html: string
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

function createTransporter() {
  const host = process.env.ZEPTOMAIL_SMTP_HOST || 'smtp.zeptomail.com'
  const port = Number(process.env.ZEPTOMAIL_SMTP_PORT || 465)
  const user = process.env.ZEPTOMAIL_SMTP_USER
  const password = process.env.ZEPTOMAIL_SMTP_PASSWORD
  const from = process.env.ZEPTOMAIL_SMTP_FROM || user

  if (!user || !password || !from || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('ZeptoMail SMTP is not fully configured.')
  }

  return {
    from,
    transporter: nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass: password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    }),
  }
}

export async function sendEmail(to: string, subject: string, text: string, html: string) {
  const { from, transporter } = createTransporter()
  await transporter.sendMail({ from, to, subject, text, html })
}

function getEventLabels(event: BookingAlertEvent) {
  return event === 'new'
    ? { subject: 'New booking' }
    : { subject: 'Booking cancelled by client' }
}

export async function sendOwnerBookingAlerts(
  event: BookingAlertEvent,
  booking: BookingAlertDetails,
  business: BookingAlertBusiness
) {
  const failures: string[] = []
  const labels = getEventLabels(event)
  const details = [
    `Booking: ${booking.id}`,
    `Client: ${booking.clientName}`,
    `Service: ${booking.serviceName}`,
    `Date and time: ${booking.appointmentDate} at ${booking.appointmentTime}`,
    `Phone: ${booking.clientPhone}`,
    `Email: ${booking.clientEmail || 'Not provided'}`,
  ]
  const text = `Hello ${business.ownerName},\n\n${labels.subject} for ${business.businessName}.\n\n${details.join('\n')}`
  const htmlDetails = details
    .map((detail) => `<li>${escapeHtml(detail)}</li>`)
    .join('')
  const html = `<p>Hello ${escapeHtml(business.ownerName)},</p><p>${escapeHtml(labels.subject)} for ${escapeHtml(business.businessName)}.</p><ul>${htmlDetails}</ul><p>Open your Booka backoffice to manage this booking.</p>`

  if (business.emailAlerts) {
    try {
      if (!business.email) throw new Error('Business owner email address is missing.')
      await sendEmail(business.email, `${labels.subject} — ${business.businessName}`, text, html)
    } catch (error) {
      console.error(`Could not send ${event} booking email alert:`, error)
      failures.push('email')
    }
  }

  return failures
}

export function createCustomerBookingEmail(
  booking: BookingAlertDetails,
  businessName: string,
  cancellationUrl: string | null
): CustomerEmailContent | null {
  if (!booking.clientEmail) return null

  const cancelInstructions = cancellationUrl
    ? `To cancel, visit: ${cancellationUrl}\nYour cancellation link is valid until the cancellation deadline. No refund is issued automatically. Contact Booka support to request a refund for this paid booking.`
    : `The online cancellation window has closed. Contact ${businessName} directly if you need to change your booking.`
  const text = [
    `Your booking with ${businessName} is confirmed.`,
    `Service: ${booking.serviceName}`,
    `Date and time: ${booking.appointmentDate} at ${booking.appointmentTime}`,
    `Booking reference: ${booking.id}`,
    cancelInstructions,
  ].join('\n\n')
  const html = `<p>Your booking with <strong>${escapeHtml(businessName)}</strong> is confirmed.</p><ul><li>Service: ${escapeHtml(booking.serviceName)}</li><li>Date and time: ${escapeHtml(booking.appointmentDate)} at ${escapeHtml(booking.appointmentTime)}</li><li>Booking reference: ${escapeHtml(booking.id)}</li></ul><p>${cancellationUrl ? `To cancel, <a href="${escapeHtml(cancellationUrl)}">review your booking cancellation</a>. No refund is issued automatically. Contact Booka support to request a refund for this paid booking.` : `The online cancellation window has closed. Contact ${escapeHtml(businessName)} directly if you need to change your booking.`}</p>`

  return {
    to: booking.clientEmail,
    subject: `Booking confirmed — ${businessName}`,
    text,
    html,
  }
}

export function createCustomerCancellationEmail(
  booking: BookingAlertDetails,
  businessName: string
): CustomerEmailContent | null {
  if (!booking.clientEmail) return null

  const text = `Your booking with ${businessName} has been cancelled.\n\nBooking reference: ${booking.id}\nService: ${booking.serviceName}\nDate and time: ${booking.appointmentDate} at ${booking.appointmentTime}\n\nNo refund is issued automatically. Contact Booka support to request a refund for this paid booking.`
  const html = `<p>Your booking with <strong>${escapeHtml(businessName)}</strong> has been cancelled.</p><ul><li>Booking reference: ${escapeHtml(booking.id)}</li><li>Service: ${escapeHtml(booking.serviceName)}</li><li>Date and time: ${escapeHtml(booking.appointmentDate)} at ${escapeHtml(booking.appointmentTime)}</li></ul><p>No refund is issued automatically. Contact Booka support to request a refund for this paid booking.</p>`

  return {
    to: booking.clientEmail,
    subject: `Booking cancelled — ${businessName}`,
    text,
    html,
  }
}
