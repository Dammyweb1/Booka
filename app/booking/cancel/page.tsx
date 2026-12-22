'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, LifeBuoy, XCircle } from 'lucide-react'
import { Logo } from '@/components/brand/logo'

export default function CancelBookingPage() {
  const [token, setToken] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isCancelled, setIsCancelled] = useState(false)
  const [alreadyCancelled, setAlreadyCancelled] = useState(false)
  const [ownerNotificationFailed, setOwnerNotificationFailed] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [customerEmailFailed, setCustomerEmailFailed] = useState(false)

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get('token') ?? '')
  }, [])

  const cancelBooking = async () => {
    setIsSubmitting(true)
    setErrorMessage('')

    try {
      const response = await fetch('/api/booking/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      const result = await response.json() as {
        cancelled?: boolean
        alreadyCancelled?: boolean
        ownerNotificationFailed?: boolean
        customerEmailFailed?: boolean
        error?: string
      }
      if (!response.ok || !result.cancelled) {
        throw new Error(result.error || 'Could not cancel this booking.')
      }

      setIsCancelled(true)
      setAlreadyCancelled(Boolean(result.alreadyCancelled))
      setOwnerNotificationFailed(Boolean(result.ownerNotificationFailed))
      setCustomerEmailFailed(Boolean(result.customerEmailFailed))
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not cancel this booking.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f8f5f0] px-5 py-10 text-[#1e1c1a]">
      <section className="w-full max-w-md rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-7 shadow-lg sm:p-9">
        <Logo />

        {isCancelled ? (
          <>
            <div className="mt-8 grid size-14 place-items-center rounded-2xl bg-[#e7f2ea] text-[#528361]">
              <CheckCircle2 size={26} />
            </div>
            <h1 className="mt-5 text-2xl font-semibold tracking-[-.04em]">Booking cancelled</h1>
            <p className="mt-2 text-sm leading-6 text-[#756f69]">
              {alreadyCancelled
                ? 'This booking had already been cancelled.'
                : ownerNotificationFailed
                  ? 'Your booking is cancelled, but we could not notify the business automatically. Please contact them to confirm.'
                  : 'The business has been notified.'}{' '}
              No refund is issued automatically. Contact Booka support to request a refund for this paid booking.
            </p>
            {ownerNotificationFailed && (
              <p role="status" className="mt-4 rounded-xl bg-[#fff5e8] px-4 py-3 text-xs leading-5 text-[#8a642c]">
                The business may not have received an email or in-app alert.
              </p>
            )}
            {customerEmailFailed && (
              <p role="status" className="mt-4 rounded-xl bg-[#fff5e8] px-4 py-3 text-xs leading-5 text-[#8a642c]">
                Your cancellation is confirmed, but we couldn&apos;t send the confirmation email.
              </p>
            )}
          </>
        ) : (
          <>
            <div className="mt-8 grid size-14 place-items-center rounded-2xl bg-[#f6e8e1] text-[#d46b4f]">
              <LifeBuoy size={26} />
            </div>
            <h1 className="mt-5 text-2xl font-semibold tracking-[-.04em]">Cancel this booking?</h1>
            <p className="mt-2 text-sm leading-6 text-[#756f69]">
              This will cancel the appointment and notify the business. No refund is issued automatically; contact Booka support to request a refund for this paid booking.
            </p>
            {errorMessage && (
              <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs leading-5 text-red-700">
                <XCircle size={14} className="mr-1 inline" />
                {errorMessage}
              </p>
            )}
            <button
              type="button"
              onClick={() => void cancelBooking()}
              disabled={!token || isSubmitting}
              className="mt-6 w-full rounded-full bg-[#d46b4f] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#c15e45] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? 'Cancelling…' : 'Confirm cancellation'}
            </button>
          </>
        )}

        <Link href="/" className="mt-5 inline-flex w-full justify-center text-xs font-semibold text-[#756f69] hover:text-[#1e1c1a]">
          Return to Booka
        </Link>
      </section>
    </main>
  )
}
