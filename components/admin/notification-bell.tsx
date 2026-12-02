'use client'

import { useEffect, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { createAdminSupabaseClient as createSupabaseClient } from '@/lib/supabase'
import { playBeepSound, unlockBeepSound } from '@/lib/sound'

interface AdminNotification {
  id: number
  event_type: 'business_signup' | 'booking_payment' | 'support_ticket'
  title: string
  message: string
  related_id: string
  created_at: string
  read_at: string | null
}

export function AdminNotificationBell() {
  const router = useRouter()
  const [notifications, setNotifications] = useState<AdminNotification[]>([])
  const [isOpen, setIsOpen] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    const supabase = createSupabaseClient()
    const unlockAudio = () => unlockBeepSound()
    let channel: ReturnType<typeof supabase.channel> | null = null
    let channelGeneration = 0
    let reconnectTimer: number | undefined
    let stableTimer: number | undefined
    let pollingTimer: number | undefined
    let reconnectAttempts = 0
    let notificationLoadFailed = false
    let isLoadingNotifications = false
    document.addEventListener('pointerdown', unlockAudio, { once: true })
    document.addEventListener('keydown', unlockAudio, { once: true })

    const loadNotifications = async () => {
      if (isLoadingNotifications) return
      isLoadingNotifications = true
      try {
        const { data, error } = await supabase
          .from('admin_notifications')
          .select('id, event_type, title, message, related_id, created_at, read_at')
          .order('created_at', { ascending: false })
          .limit(25)

        if (error) {
          notificationLoadFailed = true
          console.error('Could not load admin notifications:', error.message)
          if (active) setErrorMessage('Could not load notifications.')
          return
        }

        if (active) {
          const loaded = (data ?? []) as AdminNotification[]
          setNotifications((current) => {
            const byId = new Map<number, AdminNotification>()
            for (const notification of loaded) byId.set(notification.id, notification)
            for (const notification of current) byId.set(notification.id, notification)
            return [...byId.values()]
              .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
              .slice(0, 25)
          })
          if (notificationLoadFailed) {
            notificationLoadFailed = false
            setErrorMessage((current) => current === 'Could not load notifications.' ? '' : current)
          }
        }
      } finally {
        isLoadingNotifications = false
      }
    }

    const startPolling = () => {
      if (pollingTimer !== undefined) return
      pollingTimer = window.setInterval(() => void loadNotifications(), 30_000)
    }

    const stopPolling = () => {
      if (pollingTimer === undefined) return
      window.clearInterval(pollingTimer)
      pollingTimer = undefined
    }

    const scheduleReconnect = (status: string, error: Error | undefined) => {
      if (reconnectTimer !== undefined) return
      console.warn(`Admin notification subscription status: ${status}`, error)
      setErrorMessage('Live updates are reconnecting. Notifications will refresh periodically.')
      startPolling()
      void loadNotifications()

      const delay = Math.min(1_000 * 2 ** reconnectAttempts, 30_000)
      reconnectAttempts += 1
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined
        if (!active) return
        const previousChannel = channel
        channel = null
        channelGeneration += 1
        if (previousChannel) void supabase.removeChannel(previousChannel)
        connectRealtime()
      }, delay)
    }

    const connectRealtime = () => {
      if (!active) return
      const generation = ++channelGeneration
      channel = supabase
        .channel(`admin-backoffice-notifications-${crypto.randomUUID()}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'admin_notifications' },
          (payload) => {
            const notification = payload.new as AdminNotification
            if (!active) return
            setNotifications((current) => [
              notification,
              ...current.filter((item) => item.id !== notification.id),
            ].slice(0, 25))
            playBeepSound()
          }
        )
        .subscribe((status, error) => {
          if (!active || generation !== channelGeneration) return
          if (status === 'SUBSCRIBED') {
            setErrorMessage('')
            stopPolling()
            void loadNotifications()
            if (stableTimer !== undefined) window.clearTimeout(stableTimer)
            stableTimer = window.setTimeout(() => {
              reconnectAttempts = 0
              stableTimer = undefined
            }, 30_000)
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (stableTimer !== undefined) {
              window.clearTimeout(stableTimer)
              stableTimer = undefined
            }
            scheduleReconnect(status, error)
          }
        })
    }

    void loadNotifications()
    connectRealtime()

    return () => {
      active = false
      document.removeEventListener('pointerdown', unlockAudio)
      document.removeEventListener('keydown', unlockAudio)
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer)
      if (stableTimer !== undefined) window.clearTimeout(stableTimer)
      stopPolling()
      channelGeneration += 1
      if (channel) void supabase.removeChannel(channel)
    }
  }, [])

  useEffect(() => {
    if (!isOpen) return

    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setIsOpen(false)
    }

    document.addEventListener('mousedown', closeOnOutsideClick)
    return () => document.removeEventListener('mousedown', closeOnOutsideClick)
  }, [isOpen])

  const unreadCount = notifications.filter((notification) => !notification.read_at).length

  const handleNotificationClick = async (notification: AdminNotification) => {
    if (!notification.read_at) {
      const readAt = new Date().toISOString()
      const supabase = createSupabaseClient()
      const { error } = await supabase
        .from('admin_notifications')
        .update({ read_at: readAt })
        .eq('id', notification.id)

      if (error) {
        console.error('Could not mark admin notification as read:', error.message)
        setErrorMessage('Could not mark this notification as read.')
        return
      }

      setNotifications((current) => current.map((item) => (
        item.id === notification.id ? { ...item, read_at: readAt } : item
      )))
    }

    setErrorMessage('')
    setIsOpen(false)
    const destination = {
      business_signup: '/admin/studios',
      booking_payment: '/admin/split-ledger',
      support_ticket: '/admin/support',
    }[notification.event_type]
    router.push(destination)
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
        aria-expanded={isOpen}
        className="relative rounded-xl p-2 text-[#756f69] transition hover:bg-black/5 hover:text-[#1e1c1a]"
      >
        <Bell className="size-5" />
        {unreadCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-[#c0593c] text-[9px] font-semibold text-white">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="absolute right-0 top-full z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-[#ded8cf] bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-[#f0ece4] px-4 py-3">
            <h2 className="text-sm font-semibold text-[#1e1c1a]">Notifications</h2>
            <span className="text-[11px] text-[#756f69]">{notifications.length} recent</span>
          </div>
          {errorMessage && (
            <p role="alert" className="px-4 py-3 text-xs text-red-700">{errorMessage}</p>
          )}
          {notifications.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-[#756f69]">No notifications yet.</p>
          ) : (
            <ul className="max-h-[min(24rem,65vh)] overflow-y-auto divide-y divide-[#f0ece4]">
              {notifications.map((notification) => (
                <li key={notification.id} className={`px-4 py-3 ${notification.read_at ? '' : 'bg-[#faf8f5]'}`}>
                  <button
                    type="button"
                    onClick={() => void handleNotificationClick(notification)}
                    aria-label={`${notification.title}, ${notification.read_at ? 'read' : 'unread'}`}
                    className="block w-full text-left"
                  >
                    <p className={`text-xs font-semibold ${notification.read_at ? 'text-[#756f69]' : 'text-[#1e1c1a]'}`}>
                      {notification.title}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[#756f69]">{notification.message}</p>
                    <time className="mt-1.5 block text-[10px] text-[#8c847c]">
                      {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
                        .format(new Date(notification.created_at))}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
