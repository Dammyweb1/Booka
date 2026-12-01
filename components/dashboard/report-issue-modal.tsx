'use client'

import { FormEvent, useEffect, useState } from 'react'
import { CheckCircle2, LifeBuoy, X } from 'lucide-react'
import { createSupabaseClient } from '@/lib/supabase'
import { Appointment } from '@/types'

export interface ReportIssueTarget {
  category: 'booking' | 'payment'
  appointment: Appointment
}

function formatNaira(amount: number) {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 0,
  }).format(amount)
}

export function ReportIssueModal({
  target,
  onClose,
  onSubmitted,
}: {
  target: ReportIssueTarget | null
  onClose: () => void
  onSubmitted?: (ticketId: number) => void
}) {
  const [details, setDetails] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [createdTicketId, setCreatedTicketId] = useState<number | null>(null)

  useEffect(() => {
    setDetails('')
    setErrorMessage('')
    setCreatedTicketId(null)
  }, [target])

  if (!target) return null

  const { appointment, category } = target
  const isPayment = category === 'payment'
  const paidNaira = appointment.deposit_paid_kobo > 0
    ? appointment.deposit_paid_kobo / 100
    : appointment.amount

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setIsSubmitting(true)
    setErrorMessage('')

    try {
      const supabase = createSupabaseClient()
      const refLabel = appointment.paystackReference || appointment.id
      const subject = isPayment
        ? `Payment issue (${refLabel}) — ${appointment.clientName}`
        : `Booking issue (${appointment.id}) — ${appointment.clientName}`

      const contextLines = [
        `Booking ID: ${appointment.id}`,
        `Client: ${appointment.clientName}${appointment.clientPhone ? ` (${appointment.clientPhone})` : ''}${appointment.clientEmail ? ` · ${appointment.clientEmail}` : ''}`,
        `Service: ${appointment.serviceName}`,
        `Scheduled: ${appointment.date} at ${appointment.time}`,
        `Amount: ${formatNaira(paidNaira)} (${appointment.payment_status === 'paid' ? 'Paid deposit' : appointment.status})`,
        appointment.paystackReference ? `Paystack Ref: ${appointment.paystackReference}` : null,
      ].filter(Boolean)

      const fullDescription = `${details.trim()}\n\n--- Context ---\n${contextLines.join('\n')}`

      const { data: ticketId, error } = await supabase.rpc('owner_create_support_ticket', {
        p_subject: subject.slice(0, 160),
        p_description: fullDescription.slice(0, 5000),
        p_category: category,
        p_priority: 'normal',
      })

      if (error) throw error
      const idNum = Number(ticketId)
      setCreatedTicketId(idNum)
      onSubmitted?.(idNum)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not submit issue.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-issue-title"
      className="fixed inset-0 z-[1100] grid place-items-center bg-black/50 px-4 py-6 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-md rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="eyebrow inline-flex items-center gap-1.5 text-[#d46b4f]">
              <LifeBuoy size={12} /> {isPayment ? 'PAYMENT ISSUE' : 'BOOKING ISSUE'}
            </span>
            <h3 id="report-issue-title" className="mt-1 text-lg font-semibold tracking-[-.03em] text-[#1e1c1a]">
              Report an issue
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="grid size-8 place-items-center rounded-full text-[#756f69] transition hover:bg-[#f1ece5] hover:text-[#1e1c1a]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 rounded-2xl border border-[#eee7df] bg-[#fbfaf7] p-3.5 text-xs">
          <p className="font-semibold text-[#1e1c1a]">{appointment.clientName} · {appointment.serviceName}</p>
          <p className="mt-1 text-[#756f69]">
            {appointment.date} at {appointment.time} · {formatNaira(paidNaira)}
          </p>
          {appointment.paystackReference && (
            <p className="mt-1 font-mono text-[11px] text-[#8c847c]">
              Ref: {appointment.paystackReference}
            </p>
          )}
        </div>

        {createdTicketId !== null ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-start gap-3 rounded-2xl border border-[#c7decb] bg-[#e7f2ea] p-4 text-xs text-[#3b6649]">
              <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">Issue reported (Ticket #{createdTicketId})</p>
                <p className="mt-1 leading-relaxed">
                  Our support team received the booking details and will follow up. You can track updates in the <strong>Support</strong> tab.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-full bg-[#1e1c1a] py-2.5 text-xs font-semibold text-white transition hover:bg-[#d46b4f]"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {errorMessage && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {errorMessage}
              </p>
            )}
            <label className="block text-xs font-medium text-[#1e1c1a]">
              What went wrong?
              <textarea
                required
                minLength={3}
                maxLength={4000}
                rows={4}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder={isPayment ? 'e.g. Deposit shows paid on Paystack but payout is missing...' : 'e.g. Client requested a reschedule or had a booking conflict...'}
                className="mt-1.5 w-full rounded-xl border border-[#e5ddd4] bg-[#fbfaf7] p-3 text-xs outline-none transition focus:border-[#d46b4f]"
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-[#e5ddd4] px-4 py-2 text-xs font-semibold text-[#756f69] transition hover:text-[#1e1c1a]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="rounded-full bg-[#1e1c1a] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[#d46b4f] disabled:opacity-50"
              >
                {isSubmitting ? 'Sending…' : 'Send to Support'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
