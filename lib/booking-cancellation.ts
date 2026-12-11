import { createHmac, timingSafeEqual } from 'node:crypto'

export interface BookingCancellationToken {
  appointmentId: string
  businessId: string
  expiresAt: number
}

export function getCancellationDeadline(
  appointmentDate: string,
  appointmentTime: string,
  cancellationWindow: string
) {
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(appointmentDate)
  const time = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(appointmentTime)
  if (!date || !time) throw new Error('Booking date or time is invalid.')

  const [year, month, day] = date.slice(1).map(Number)
  const hour12 = Number(time[1])
  const minute = Number(time[2])
  if (hour12 < 1 || hour12 > 12 || minute > 59) throw new Error('Booking time is invalid.')

  const hour24 = (hour12 % 12) + (time[3] === 'PM' ? 12 : 0)
  const appointmentUtc = Date.UTC(year, month - 1, day, hour24 - 1, minute)
  const hoursBeforeAppointment = cancellationWindow.startsWith('Strict')
    ? 48
    : cancellationWindow.includes('12 hours')
      ? 12
      : cancellationWindow.includes('2 hours')
        ? 2
        : 24

  return appointmentUtc - hoursBeforeAppointment * 60 * 60 * 1000
}

export function createBookingCancellationToken(
  token: BookingCancellationToken,
  secret: string
) {
  const payload = Buffer.from(JSON.stringify(token)).toString('base64url')
  const signature = createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${signature}`
}

export function verifyBookingCancellationToken(token: string, secret: string) {
  const [payload, suppliedSignature, extra] = token.split('.')
  if (!payload || !suppliedSignature || extra) return null

  const expectedSignature = createHmac('sha256', secret).update(payload).digest()
  let actualSignature: Buffer
  try {
    actualSignature = Buffer.from(suppliedSignature, 'base64url')
  } catch {
    return null
  }
  if (
    actualSignature.length !== expectedSignature.length ||
    !timingSafeEqual(actualSignature, expectedSignature)
  ) {
    return null
  }

  try {
    const value: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (
      typeof value !== 'object' ||
      value === null ||
      !('appointmentId' in value) ||
      typeof value.appointmentId !== 'string' ||
      !('businessId' in value) ||
      typeof value.businessId !== 'string' ||
      !('expiresAt' in value) ||
      !Number.isSafeInteger(value.expiresAt)
    ) {
      return null
    }

    return value as BookingCancellationToken
  } catch {
    return null
  }
}
