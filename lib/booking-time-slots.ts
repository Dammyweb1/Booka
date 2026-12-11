const TIME_SLOT_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const APPOINTMENT_TIME_PATTERN = /^(0[1-9]|1[0-2]):([0-5]\d) (AM|PM)$/

export function isTimeSlot(value: string) {
  return TIME_SLOT_PATTERN.test(value)
}

export function formatTimeSlot(value: string) {
  if (!isTimeSlot(value)) return ''

  const [hour, minute] = value.split(':').map(Number)
  const suffix = hour < 12 ? 'AM' : 'PM'
  const displayHour = hour % 12 || 12
  return `${String(displayHour).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${suffix}`
}

export function parseAppointmentTime(value: string) {
  const match = APPOINTMENT_TIME_PATTERN.exec(value)
  if (!match) return null

  const hour12 = Number(match[1])
  const hour24 = (hour12 % 12) + (match[3] === 'PM' ? 12 : 0)
  return `${String(hour24).padStart(2, '0')}:${match[2]}`
}
