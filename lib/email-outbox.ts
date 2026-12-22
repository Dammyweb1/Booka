import type { SupabaseClient } from '@supabase/supabase-js'
import { sendEmail, type CustomerEmailContent } from '@/lib/booking-alerts'

export type EmailOutboxType = 'booking_confirmation' | 'booking_cancellation'

export interface EmailDeliveryResult {
  sent: boolean
  alreadySent?: boolean
  processing?: boolean
  statusSaveFailed?: boolean
  error?: string
}

export async function enqueueAndSendEmail(
  supabase: SupabaseClient,
  input: {
    dedupeKey: string
    type: EmailOutboxType
    email: CustomerEmailContent
    appointmentId?: string
  }
): Promise<EmailDeliveryResult> {
  const { error: enqueueError } = await supabase.from('email_outbox').upsert({
    dedupe_key: input.dedupeKey,
    email_type: input.type,
    recipient_email: input.email.to,
    subject: input.email.subject,
    text_body: input.email.text,
    html_body: input.email.html,
    status: 'pending',
  }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
  if (enqueueError) {
    console.error('Could not queue customer email:', enqueueError.message)
    return { sent: false, error: 'Could not queue customer email.' }
  }

  return deliverQueuedEmail(supabase, input.dedupeKey, input.appointmentId)
}

export async function deliverQueuedEmail(
  supabase: SupabaseClient,
  dedupeKey: string,
  appointmentId?: string
): Promise<EmailDeliveryResult> {
  const { data: message, error: loadError } = await supabase
    .from('email_outbox')
    .select('id,status,attempt_count,sent_at,recipient_email,subject,text_body,html_body')
    .eq('dedupe_key', dedupeKey)
    .maybeSingle()
  if (loadError || !message) {
    const errorMessage = loadError?.message ?? 'Queued email was not found.'
    console.error('Could not load queued customer email:', errorMessage)
    return { sent: false, error: 'Could not load queued customer email.' }
  }

  if (message.status === 'sent') {
    if (appointmentId && message.sent_at) {
      const { error } = await supabase
        .from('appointments')
        .update({ confirmation_email_sent_at: message.sent_at })
        .eq('id', appointmentId)
      if (error) console.error('Could not sync booking confirmation email status:', error.message)
    }
    return { sent: true, alreadySent: true }
  }
  if (message.attempt_count >= 10) {
    return { sent: false, error: 'Email retry limit reached.' }
  }

  const attemptAt = new Date().toISOString()
  const { data: claimed, error: claimError } = await supabase
    .from('email_outbox')
    .update({
      status: 'processing',
      attempt_count: message.attempt_count + 1,
      last_attempt_at: attemptAt,
      error_message: null,
    })
    .eq('id', message.id)
    .in('status', ['pending', 'failed'])
    .lt('attempt_count', 10)
    .select('id,attempt_count')
    .maybeSingle()
  if (claimError) {
    console.error('Could not claim queued customer email:', claimError.message)
    return { sent: false, error: 'Could not claim queued customer email.' }
  }
  if (!claimed) {
    return { sent: false, processing: true }
  }

  try {
    await sendEmail(message.recipient_email, message.subject, message.text_body, message.html_body)
  } catch (sendError) {
    const errorMessage = sendError instanceof Error ? sendError.message : 'Email delivery failed.'
    const { error: updateError } = await supabase
      .from('email_outbox')
      .update({
        status: claimed.attempt_count >= 10 ? 'failed' : 'pending',
        error_message: errorMessage.slice(0, 1000),
      })
      .eq('id', message.id)
      .eq('status', 'processing')
    if (updateError) console.error('Could not save customer email failure:', updateError.message)
    console.error('Could not send queued customer email:', errorMessage)
    return { sent: false, error: errorMessage }
  }

  const sentAt = new Date().toISOString()
  const { error: sentError } = await supabase
    .from('email_outbox')
    .update({ status: 'sent', sent_at: sentAt, error_message: null })
    .eq('id', message.id)
    .eq('status', 'processing')
  if (sentError) {
    console.error('Email was accepted but outbox status could not be saved:', sentError.message)
    return { sent: true, statusSaveFailed: true }
  }

  if (appointmentId) {
    const { error: appointmentError } = await supabase
      .from('appointments')
      .update({ confirmation_email_sent_at: sentAt })
      .eq('id', appointmentId)
    if (appointmentError) {
      console.error('Could not save booking confirmation email status:', appointmentError.message)
    }
  }

  return { sent: true }
}
