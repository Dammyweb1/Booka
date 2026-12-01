'use client'

import { useCallback, useEffect, useState } from 'react'
import { LifeBuoy, MessageCircle, RefreshCw } from 'lucide-react'
import { createSupabaseClient } from '@/lib/supabase'

type TicketStatus = 'open' | 'in_progress' | 'waiting' | 'resolved' | 'closed'
type TicketPriority = 'low' | 'normal' | 'high' | 'urgent'
type TicketCategory = 'general' | 'booking' | 'payment' | 'payout' | 'verification' | 'account'

interface OwnerTicket {
  ticket_id: number
  subject: string
  description: string
  category: TicketCategory
  priority: TicketPriority
  status: TicketStatus
  resolution: string | null
  created_at: string
  updated_at: string
  resolved_at: string | null
}

const statusLabels: Record<TicketStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  waiting: 'Waiting on you',
  resolved: 'Resolved',
  closed: 'Closed',
}

const statusStyles: Record<TicketStatus, string> = {
  open: 'bg-blue-50 text-blue-700',
  in_progress: 'bg-violet-50 text-violet-700',
  waiting: 'bg-amber-50 text-amber-800',
  resolved: 'bg-[#e7f2ea] text-[#528361]',
  closed: 'bg-[#f1ece5] text-[#756f69]',
}

const priorityStyles: Record<TicketPriority, string> = {
  low: 'bg-[#f5f1eb] text-[#756f69]',
  normal: 'bg-[#f5f1eb] text-[#756f69]',
  high: 'bg-amber-100 text-amber-800',
  urgent: 'bg-red-100 text-red-800',
}

const categoryLabels: Record<TicketCategory, string> = {
  general: 'General',
  booking: 'Booking',
  payment: 'Payment',
  payout: 'Payout',
  verification: 'Verification',
  account: 'Account',
}

const formatTimestamp = (value: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))

export function SupportPanel({ refreshSignal }: { refreshSignal?: number }) {
  const [tickets, setTickets] = useState<OwnerTicket[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'resolved'>('all')

  const whatsappNumber = process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP?.replace(/[^\d]/g, '')
  const helpHref = whatsappNumber
    ? `https://wa.me/${whatsappNumber}?text=${encodeURIComponent('Hi Booka Support, I need help with my studio.')}`
    : 'mailto:support@usebooka.com?subject=Booka%20Studio%20Support'

  const loadTickets = useCallback(async (showLoader = true) => {
    if (showLoader) setIsLoading(true)
    setErrorMessage('')
    try {
      const supabase = createSupabaseClient()
      const { data, error } = await supabase.rpc('owner_list_support_tickets')
      if (error) throw error
      setTickets((data ?? []) as OwnerTicket[])
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not load support tickets.')
    } finally {
      if (showLoader) setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadTickets(tickets.length === 0)
  }, [loadTickets, refreshSignal])

  const visibleTickets = tickets.filter((ticket) => {
    if (statusFilter === 'active') return !['resolved', 'closed'].includes(ticket.status)
    if (statusFilter === 'resolved') return ['resolved', 'closed'].includes(ticket.status)
    return true
  })

  const openCount = tickets.filter((t) => !['resolved', 'closed'].includes(t.status)).length

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 shadow-sm sm:flex-row sm:items-center">
        <div>
          <span className="eyebrow inline-flex items-center gap-1.5 text-[#d46b4f]">
            <LifeBuoy size={13} /> STUDIO SUPPORT
          </span>
          <h2 className="mt-1 text-2xl font-semibold tracking-[-.04em]">Support & Resolutions</h2>
          <p className="mt-1 text-xs text-[#8c847c]">
            Track support updates from Booka, or report an issue directly from any booking in <strong>Appointments</strong> or <strong>Payments</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadTickets(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#e5ddd4] bg-white px-4 py-2.5 text-xs font-semibold text-[#1e1c1a] transition hover:bg-[#faf8f5]"
          >
            <RefreshCw size={13} /> Refresh
          </button>
          <a
            href={helpHref}
            target={whatsappNumber ? '_blank' : undefined}
            rel={whatsappNumber ? 'noopener noreferrer' : undefined}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#1e1c1a] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#d46b4f]"
          >
            <MessageCircle size={14} />
            {whatsappNumber ? 'Chat on WhatsApp' : 'Contact Support'}
          </a>
        </div>
      </div>

      {errorMessage && (
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          {errorMessage}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {([
            ['all', `All (${tickets.length})`],
            ['active', `Active (${openCount})`],
            ['resolved', `Resolved (${tickets.length - openCount})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                statusFilter === key
                  ? 'bg-[#1e1c1a] text-white'
                  : 'border border-[#e5ddd4] bg-[#fffdf9] text-[#756f69] hover:text-[#1e1c1a]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-10 text-center text-xs text-[#8c847c]">
          Loading support tickets…
        </div>
      ) : visibleTickets.length === 0 ? (
        <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-10 text-center">
          <p className="text-sm font-semibold text-[#1e1c1a]">No support tickets yet</p>
          <p className="mt-1 text-xs text-[#8c847c]">
            Any notices from Booka Support or issues you report on a booking or payment will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleTickets.map((ticket) => (
            <article
              key={ticket.ticket_id}
              className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#8c847c]">
                      #{ticket.ticket_id}
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusStyles[ticket.status]}`}>
                      {statusLabels[ticket.status]}
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize ${priorityStyles[ticket.priority]}`}>
                      {ticket.priority}
                    </span>
                    <span className="rounded-full border border-[#e5ddd4] px-2.5 py-0.5 text-[11px] text-[#756f69]">
                      {categoryLabels[ticket.category] ?? ticket.category}
                    </span>
                  </div>
                  <h3 className="mt-2.5 text-base font-semibold text-[#1e1c1a]">{ticket.subject}</h3>
                </div>
                <p className="text-[11px] text-[#8c847c]">Updated {formatTimestamp(ticket.updated_at)}</p>
              </div>

              <p className="mt-3 whitespace-pre-line text-xs leading-relaxed text-[#5c5650]">
                {ticket.description}
              </p>

              {ticket.resolution && (
                <div className="mt-4 rounded-2xl border border-[#d7e5db] bg-[#f4faf5] p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#528361]">
                    Resolution from Booka Support
                  </p>
                  <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-[#1e1c1a]">
                    {ticket.resolution}
                  </p>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
