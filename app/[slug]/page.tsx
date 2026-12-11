'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  CalendarDays,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  MapPin,
  Phone,
  Scissors,
  Share2,
  ShieldCheck,
  User,
  X,
  ArrowRight,
} from 'lucide-react'
import { Logo } from '@/components/brand/logo'
import { TopNav } from '@/components/navigation/top-nav'
import { Footer } from '@/components/navigation/footer'
import { createSupabaseClient } from '@/lib/supabase'
import { Service, ServiceAddon, BusinessSettings } from '@/types'
import { cn } from '@/lib/utils'
import { formatTimeSlot } from '@/lib/booking-time-slots'

type BookableAddon = ServiceAddon & {
  serviceId: string
  category: Service['category']
  categoryName: string
}

interface ConfirmedBooking {
  id: string
  status: 'Confirmed' | 'Pending'
  client_name: string
  client_phone: string
  client_email: string
  service_name: string
  selected_addons: Array<{
    id: string
    name: string
    price: number
    duration_minutes: number
  }>
  appointment_date: string
  appointment_time: string
  amount: number
  deposit_paid_kobo: number
  payment_status: 'unpaid' | 'paid'
  payment_method?: string | null
  balance_paid_kobo?: number
  balance_payment_status?: 'unpaid' | 'pending' | 'paid'
  balance_payment_method?: string | null
}

function formatLocalDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export default function BusinessBookingPage() {
  const params = useParams()
  const router = useRouter()
  const rawSlug = (params?.slug as string) || ''

  // Dynamic business settings & services
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings | null>(null)
  const [services, setServices] = useState<Service[]>([])
  const [activeSlug, setActiveSlug] = useState<string>(rawSlug)
  const [isLoadingBusiness, setIsLoadingBusiness] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [bookingError, setBookingError] = useState('')
  const [isSubmittingBooking, setIsSubmittingBooking] = useState(false)
  const [isVerifyingPayment, setIsVerifyingPayment] = useState(false)
  const [paymentConfirmationPending, setPaymentConfirmationPending] = useState(false)
  const [bookingStep, setBookingStep] = useState<1 | 2 | 3>(1)

  // Booking selections
  const [selectedAddonKeys, setSelectedAddonKeys] = useState<string[]>([])
  const [selectedCategory, setSelectedCategory] = useState<string>('All')
  const [selectedDateIso, setSelectedDateIso] = useState(() => formatLocalDate(new Date()))
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const today = new Date()
    return new Date(today.getFullYear(), today.getMonth(), 1)
  })
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<string>('10:15 AM')

  // Guest contact info
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [customerNotes, setCustomerNotes] = useState('')

  // Confirmation state
  const [bookingConfirmed, setBookingConfirmed] = useState(false)
  const [confirmedBookingId, setConfirmedBookingId] = useState('')
  const [bookingStatus, setBookingStatus] = useState<'Confirmed' | 'Pending'>('Confirmed')
  const [confirmedBooking, setConfirmedBooking] = useState<ConfirmedBooking | null>(null)
  const [cancellationUrl, setCancellationUrl] = useState<string | null>(null)
  const [notificationWarning, setNotificationWarning] = useState('')

  useEffect(() => {
    let active = true
    const loadBusiness = async () => {
      setIsLoadingBusiness(true)
      setLoadError('')
      try {
        const { data, error } = await createSupabaseClient()
          .rpc('get_public_business_by_slug', { p_slug: rawSlug })
        if (error) throw error
        if (!data) {
          setLoadError('This business could not be found.')
          return
        }

        const result = data as {
          business_id: string
          slug: string
          business_name: string
          owner_name: string
          phone: string
          location: string
          logo_url: string | null
          timezone: string
          currency: string
          auto_confirm: boolean
          lifecycle_status: 'active' | 'suspended'
          services: Array<{
            id: string
            name: string
            detail: string
            category: Service['category']
            duration_minutes: number
            price: number
            color: string
            icon_color: string
            is_active: boolean
            addons: Array<{
              id: string
              name: string
              price: number
              duration_minutes: number
              available_time_slots: string[]
              is_active: boolean
            }>
          }>
        }
        if (result.lifecycle_status !== 'active') {
          setLoadError('This studio is currently suspended and cannot accept bookings.')
          return
        }
        const loadedServices = result.services
          .map((service) => ({
            id: service.id,
            name: service.name,
            detail: service.detail,
            category: service.category,
            durationMinutes: service.duration_minutes,
            price: 0,
            color: service.color,
            iconColor: service.icon_color,
            isActive: service.is_active,
            addons: service.addons
              .filter((addon) => addon.is_active && addon.price > 0)
              .map((addon) => ({
                id: addon.id,
                name: addon.name,
                price: addon.price,
                durationMinutes: addon.duration_minutes,
                availableTimeSlots: addon.available_time_slots ?? [],
                isActive: addon.is_active,
              })),
          }))
        if (!active) return
        setBusinessSettings({
          businessId: result.business_id,
          slug: result.slug,
          businessName: result.business_name,
          ownerName: result.owner_name,
          email: '',
          phone: result.phone,
          location: result.location,
          logoUrl: result.logo_url ?? undefined,
          timezone: result.timezone,
          currency: result.currency,
          autoConfirm: result.auto_confirm,
          emailAlerts: true,
          cancellationWindow: '',
        })
        setServices(loadedServices)
        setSelectedAddonKeys([])
        setActiveSlug(result.slug)
      } catch (error) {
        if (active) setLoadError(error instanceof Error ? error.message : 'Could not load this business.')
      } finally {
        if (active) setIsLoadingBusiness(false)
      }
    }

    void loadBusiness()
    return () => { active = false }
  }, [rawSlug])

  useEffect(() => {
    const url = new URL(window.location.href)
    const balanceReference = url.searchParams.get('balance_reference')
    const reference = url.searchParams.get('payment_reference')
    if (url.searchParams.get('payment_cancelled') === '1') {
      setBookingError('Payment was canceled. You can try booking again whenever you are ready.')
      url.searchParams.delete('payment_cancelled')
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
    }
    if (!reference && !balanceReference) return

    let active = true
    setIsVerifyingPayment(true)
    setPaymentConfirmationPending(false)
    setBookingError('')

    void (async () => {
      try {
          let result: {
            error?: string
            pending?: boolean
            booking?: ConfirmedBooking
            cancellationUrl?: string | null
            ownerAlertFailed?: boolean
            customerEmailFailed?: boolean
          } = {}
          let confirmed = false
          for (let attempt = 0; attempt < 20; attempt += 1) {
            const response = await fetch(
              balanceReference ? '/api/payments/balance/verify' : '/api/payments/verify',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reference: balanceReference ?? reference }),
              }
            )
            result = await response.json() as typeof result
            if (response.status === 202 && result.pending) {
              if (attempt < 19) {
                await new Promise((resolve) => window.setTimeout(resolve, 2000))
                continue
              }
              if (active) {
                setPaymentConfirmationPending(true)
                setBookingError('Paystack is still confirming your payment. Your booking will appear here after the webhook arrives. Do not pay again.')
              }
              return
            }
            if (!response.ok || !result.booking) {
              throw new Error(result.error || 'Could not verify the Paystack payment.')
            }
            confirmed = true
            break
        }
        if (!active) return
          if (!confirmed || !result.booking) return

        setConfirmedBooking(result.booking)
        setConfirmedBookingId(result.booking.id)
        setBookingStatus(result.booking.status)
        setCustomerName(result.booking.client_name)
        setCustomerPhone(result.booking.client_phone)
        setCustomerEmail(result.booking.client_email)
        setCancellationUrl(result.cancellationUrl ?? null)
        setNotificationWarning([
          result.ownerAlertFailed ? 'The business may not have received an automatic alert. Please contact them directly to confirm.' : '',
          result.customerEmailFailed ? 'We could not send your confirmation email. Keep this page for your booking details.' : '',
        ].filter(Boolean).join(' '))
        setBookingConfirmed(true)
        url.searchParams.delete('balance_reference')
        url.searchParams.delete('payment_reference')
        url.searchParams.delete('checkout_id')
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
      } catch (error) {
        if (active) {
          setPaymentConfirmationPending(true)
          setBookingError(error instanceof Error ? error.message : 'Could not verify the Paystack payment.')
        }
      } finally {
        if (active) setIsVerifyingPayment(false)
      }
    })()

    return () => { active = false }
  }, [rawSlug])

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const todayIso = formatLocalDate(today)
  const tomorrow = new Date(today)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const monthStart = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1)
  const calendarDays = Array.from(
    { length: new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate() },
    (_, index) => new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), index + 1)
  )
  const calendarCells: (Date | null)[] = [
    ...Array.from({ length: monthStart.getDay() }, () => null),
    ...calendarDays,
  ]
  const selectedDate = new Date(`${selectedDateIso}T00:00:00`)
  const selectedDateObj = {
    isoDate: selectedDateIso,
    label:
      selectedDateIso === todayIso
        ? 'Today'
        : selectedDateIso === formatLocalDate(tomorrow)
          ? 'Tomorrow'
          : selectedDate.toLocaleDateString('en-US', { weekday: 'short' }),
    fullDateString: selectedDate.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }),
  }
  const isCurrentCalendarMonth =
    calendarMonth.getFullYear() === today.getFullYear() &&
    calendarMonth.getMonth() === today.getMonth()

  // Filter services by category
  const categories = ['All', ...Array.from(new Set(services.map((s) => s.category)))]
  const filteredServices =
    selectedCategory === 'All'
      ? services
      : services.filter((s) => s.category.toLowerCase() === selectedCategory.toLowerCase())

  const bookableAddons: BookableAddon[] = services.flatMap((service) =>
    service.addons.map((addon) => ({
      ...addon,
      serviceId: service.id,
      category: service.category,
      categoryName: service.name,
    }))
  )
  const selectedAddons = bookableAddons.filter((addon) =>
    selectedAddonKeys.includes(JSON.stringify([addon.serviceId, addon.id]))
  )
  const availableTimeSlots = selectedAddons.length > 0
    ? selectedAddons
      .slice(1)
      .reduce(
        (available, addon) => available.filter((time) => addon.availableTimeSlots.includes(time)),
        [...selectedAddons[0].availableTimeSlots]
      )
      .sort()
    : []
  const availableTimeSlotKey = availableTimeSlots.join('|')
  const timeSlots = [
    { period: 'Morning', slots: availableTimeSlots.filter((time) => Number(time.slice(0, 2)) < 12) },
    { period: 'Afternoon', slots: availableTimeSlots.filter((time) => {
      const hour = Number(time.slice(0, 2))
      return hour >= 12 && hour < 17
    }) },
    { period: 'Evening', slots: availableTimeSlots.filter((time) => Number(time.slice(0, 2)) >= 17) },
  ]
    .filter((group) => group.slots.length > 0)
    .map((group) => ({ ...group, slots: group.slots.map(formatTimeSlot) }))

  useEffect(() => {
    if (selectedAddons.length === 0) return
    const slots = availableTimeSlotKey ? availableTimeSlotKey.split('|').map(formatTimeSlot) : []
    if (slots.length === 0) {
      if (selectedTimeSlot) setSelectedTimeSlot('')
      return
    }
    if (!slots.includes(selectedTimeSlot)) setSelectedTimeSlot(slots[0])
  }, [availableTimeSlotKey, selectedAddons.length, selectedTimeSlot])

  const totalServicePrice = selectedAddons.reduce((total, addon) => total + addon.price, 0)
  const totalDuration = selectedAddons.reduce((total, addon) => total + addon.durationMinutes, 0)
  const depositPaidKobo = totalServicePrice * 30
  const formatNairaKobo = (amountKobo: number) =>
    `₦${(amountKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const handleToggleBookableAddon = (addon: BookableAddon) => {
    const key = JSON.stringify([addon.serviceId, addon.id])
    setSelectedAddonKeys((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : current.length < 10
          ? [...current, key]
          : current
    )
  }

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (
      !businessSettings ||
      !customerName ||
      !customerPhone ||
      !customerEmail ||
      selectedAddons.length === 0 ||
      !selectedTimeSlot ||
      !timeSlots.some((group) => group.slots.includes(selectedTimeSlot))
    ) return
    setBookingError('')
    setIsSubmittingBooking(true)
    try {
      const response = await fetch('/api/payments/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: activeSlug,
          items: selectedAddons.map((addon) => ({
            serviceId: addon.serviceId,
            addonId: addon.id,
          })),
          clientName: customerName.trim(),
          clientPhone: customerPhone.trim(),
          clientEmail: customerEmail.trim(),
          clientNotes: customerNotes.trim(),
          appointmentDate: selectedDateObj.isoDate,
          appointmentTime: selectedTimeSlot,
        }),
      })
      const result = await response.json() as { error?: string; authorizationUrl?: string }
      if (!response.ok || !result.authorizationUrl) {
        throw new Error(result.error || 'Could not start Paystack checkout.')
      }
      window.location.assign(result.authorizationUrl)
    } catch (error) {
      setBookingError(error instanceof Error ? error.message : 'Could not submit your booking. Please try again.')
    } finally {
      setIsSubmittingBooking(false)
    }
  }

  const handleResetBooking = () => {
    setBookingConfirmed(false)
    setBookingStep(1)
    setConfirmedBooking(null)
    setConfirmedBookingId('')
    setCancellationUrl(null)
    setNotificationWarning('')
    setBookingError('')
    setCustomerName('')
    setCustomerPhone('')
    setCustomerEmail('')
    setCustomerNotes('')
    setSelectedAddonKeys([])
  }

  const navigateBookingStep = (step: 1 | 2 | 3) => {
    setBookingError('')
    setBookingStep(step)
    document.getElementById('booking-flow')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    })
  }

  if (isLoadingBusiness) {
    return <main className="grid min-h-screen place-items-center bg-[#f8f5f0] text-sm text-[#756f69]">Loading business details…</main>
  }

  if (loadError || !businessSettings) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f8f5f0] px-6 text-center">
        <div>
          <h1 className="text-2xl font-semibold">Business unavailable</h1>
          <p role="alert" className="mt-2 text-sm text-[#756f69]">{loadError || 'This business could not be found.'}</p>
          <Link href="/" className="mt-5 inline-flex rounded-full bg-[#1e1c1a] px-5 py-3 text-sm font-semibold text-white">Return to Booka</Link>
        </div>
      </main>
    )
  }

  return (
    <div className="min-h-screen bg-[#f8f5f0] text-[#1e1c1a] flex flex-col justify-between">
      <TopNav />

      <main className="mx-auto max-w-[1240px] px-6 py-8 md:py-12 lg:px-10 w-full flex-1">
        {/* ============================================================== */}
        {/* STUDIO PROFILE HERO WITH UNIQUE BRAND URL IDENTIFIER           */}
        {/* ============================================================== */}
        <div className="relative overflow-hidden rounded-[32px] bg-[#211f1c] text-white p-6 sm:p-10 lg:p-12 shadow-xl border border-white/10">
          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-center gap-5">
              {businessSettings.logoUrl ? (
                <img
                  src={businessSettings.logoUrl}
                  alt={businessSettings.businessName}
                  className="size-20 sm:size-24 rounded-2xl object-contain bg-white/10 p-2 border border-white/20 shadow-md"
                />
              ) : (
                <div className="grid size-20 sm:size-24 place-items-center rounded-2xl bg-[#d46b4f] text-white font-serif text-3xl font-bold shadow-md">
                  {businessSettings.businessName.slice(0, 2).toUpperCase()}
                </div>
              )}

              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#d46b4f]/20 px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#efb49f] border border-[#d46b4f]/30">
                    Business booking page
                  </span>
                  <span className="rounded-full bg-white/10 px-3 py-0.5 font-mono text-[10px] text-white/70">
                    /{activeSlug}
                  </span>
                </div>

                <h1 className="mt-2 text-2xl sm:text-4xl font-medium tracking-[-0.04em]">
                  {businessSettings.businessName}
                </h1>

                <p className="mt-1 flex items-center gap-1.5 text-xs text-white/60">
                  <MapPin size={13} className="text-[#efb49f] shrink-0" />
                  {businessSettings.location}
                </p>
              </div>
            </div>

            {/* Booking page details */}
            <div className="flex flex-wrap md:flex-col items-start md:items-end gap-2 border-t md:border-t-0 border-white/10 pt-4 md:pt-0">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-xs text-white/80">
              <Clock size={13} className="text-[#efb49f]" /> Choose an appointment time
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-xs text-[#528361] font-medium bg-[#e7f2ea]/10">
                <ShieldCheck size={13} /> 30% deposit via Paystack
              </span>
            </div>
          </div>
        </div>

        {/* ============================================================== */}
        {/* MAIN BOOKING EXPERIENCE                                        */}
        {/* ============================================================== */}
        {isVerifyingPayment ? (
          <div className="mx-auto mt-12 max-w-xl rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-8 text-center shadow-lg">
            <p className="text-sm font-semibold text-[#1e1c1a]">Confirming your Paystack payment…</p>
            <p className="mt-2 text-xs text-[#756f69]">Please keep this page open while Paystack confirms your booking.</p>
          </div>
        ) : paymentConfirmationPending ? (
          <div className="mx-auto mt-12 max-w-xl rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-8 text-center shadow-lg">
            <p className="text-sm font-semibold text-[#1e1c1a]">Payment confirmation is pending</p>
            <p role="status" className="mt-2 text-xs text-[#756f69]">{bookingError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-full bg-[#1e1c1a] px-5 py-3 text-xs font-semibold text-white"
            >
              Check again
            </button>
          </div>
        ) : !bookingConfirmed ? (
          <form
            id="booking-flow"
            onSubmit={handleBookingSubmit}
            className="mt-10 grid scroll-mt-24 gap-8 lg:grid-cols-[1.55fr_1fr]"
          >
            {bookingError && (
              <p role="alert" className="rounded-xl bg-[#fff0eb] px-4 py-3 text-sm text-[#a9432e] lg:col-span-2">
                {bookingError}
              </p>
            )}
            {/* LEFT COLUMN: SERVICE MENU, DATE, TIME, CONTACT DETAILS */}
            <div className="space-y-8">
              {/* STEP 1: SERVICE SELECTION */}
              {bookingStep === 1 && (
              <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 md:p-8 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#eee7df] pb-5">
                  <div>
                    <span className="eyebrow text-[#d46b4f]">Step 01 / Choose items</span>
                    <h2 className="mt-1 text-2xl font-semibold tracking-[-0.03em]">Select bookable items</h2>
                  </div>

                  {/* Category Pills */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSelectedCategory(cat)}
                        className={cn(
                          'rounded-full px-3 py-1.5 text-xs font-semibold transition capitalize',
                          selectedCategory.toLowerCase() === cat.toLowerCase()
                            ? 'bg-[#1e1c1a] text-white shadow-sm'
                            : 'border border-[#ded8cf] bg-[#fbfaf7] text-[#756f69] hover:text-[#1e1c1a]'
                        )}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="mt-5 text-xs text-[#8c847c]">Choose one or more items. Categories are for organization only.</p>
                <div className="mt-4 space-y-5">
                  {filteredServices.map((group) => (
                    <section key={group.id} aria-label={`${group.name} items`}>
                      <div className="mb-2 flex items-center gap-2">
                        <span className={cn(
                          'rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider',
                          group.color,
                          group.iconColor
                        )}>
                          {group.category}
                        </span>
                        <h3 className="text-sm font-semibold text-[#302c27]">{group.name}</h3>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {group.addons.map((addon) => {
                          const key = JSON.stringify([group.id, addon.id])
                          const isSelected = selectedAddonKeys.includes(key)
                          return (
                            <button
                              key={key}
                              type="button"
                              aria-pressed={isSelected}
                              disabled={!isSelected && selectedAddonKeys.length >= 10}
                              onClick={() => handleToggleBookableAddon({
                                ...addon,
                                serviceId: group.id,
                                category: group.category,
                                categoryName: group.name,
                              })}
                              className={cn(
                                'flex items-center gap-3 rounded-2xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-45',
                                isSelected
                                  ? 'border-[#d46b4f] bg-[#fff8f4] ring-2 ring-[#d46b4f]/15'
                                  : 'border-[#eee7df] bg-[#fbfaf7] hover:border-[#caa08f] hover:bg-white'
                              )}
                            >
                              <span className={cn(
                                'grid size-5 shrink-0 place-items-center rounded-full border',
                                isSelected ? 'border-[#d46b4f] bg-[#d46b4f] text-white' : 'border-[#d8d0c8] bg-white'
                              )}>
                                {isSelected && <Check size={12} strokeWidth={3} />}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-semibold text-[#211f1c]">{addon.name}</span>
                                <span className="mt-1 block text-[11px] text-[#8c847c]">
                                  {addon.durationMinutes} min
                                </span>
                              </span>
                              <span className="shrink-0 text-sm font-semibold text-[#d46b4f]">
                                ₦{addon.price.toLocaleString()}
                              </span>
                            </button>
                          )
                        })}
                        {group.addons.length === 0 && (
                          <p className="rounded-2xl border border-dashed border-[#ded8cf] bg-[#fbfaf7] p-4 text-xs text-[#8c847c] sm:col-span-2">
                            No bookable items are currently available in this category.
                          </p>
                        )}
                      </div>
                    </section>
                  ))}
                  {filteredServices.length === 0 && (
                    <p className="rounded-2xl border border-dashed border-[#ded8cf] bg-[#fbfaf7] p-5 text-sm text-[#756f69]">
                      This business hasn&apos;t published any bookable items yet. Please check back soon.
                    </p>
                  )}
                </div>
                <div className="mt-7 flex items-center justify-between gap-4 border-t border-[#eee7df] pt-5">
                  <span className="text-xs font-medium text-[#8c847c]">Step 1 of 3</span>
                  <button
                    type="button"
                    disabled={selectedAddons.length === 0 || availableTimeSlots.length === 0}
                    onClick={() => navigateBookingStep(2)}
                    className="inline-flex items-center gap-2 rounded-full bg-[#211f1c] px-5 py-3 text-xs font-semibold text-white transition hover:bg-[#d46b4f] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Next: schedule <ArrowRight size={14} />
                  </button>
                </div>
              </div>
              )}

              {/* STEP 2: DATE & TIME SELECTION */}
              {bookingStep === 2 && (
              <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 md:p-8 shadow-sm">
                <span className="eyebrow text-[#d46b4f]">Step 02 / Schedule</span>
                <h2 className="mt-1 text-2xl font-semibold tracking-[-0.03em]">Choose a date & time</h2>

                <div className="mt-5 overflow-hidden rounded-[24px] border border-[#eee7df] bg-white">
                  <div className="flex items-center justify-between border-b border-[#eee7df] bg-[#fbfaf7] px-4 py-3 sm:px-5">
                    <p className="font-semibold text-sm">
                      {calendarMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                    </p>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={isCurrentCalendarMonth}
                        onClick={() =>
                          setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))
                        }
                        aria-label="Previous month"
                        className="grid size-9 place-items-center rounded-full text-[#756f69] transition hover:bg-white hover:text-[#1e1c1a] disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <ChevronLeft size={17} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))
                        }
                        aria-label="Next month"
                        className="grid size-9 place-items-center rounded-full text-[#756f69] transition hover:bg-white hover:text-[#1e1c1a]"
                      >
                        <ChevronRight size={17} />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-7 gap-y-1 p-3 sm:gap-y-2 sm:p-5">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((weekday) => (
                      <span
                        key={weekday}
                        className="pb-2 text-center text-[10px] font-semibold uppercase tracking-wider text-[#a39a91] sm:pb-3 sm:text-[11px]"
                      >
                        {weekday}
                      </span>
                    ))}
                    {calendarCells.map((date, index) => {
                      if (!date) return <span key={`empty-${index}`} aria-hidden="true" />
                      const isoDate = formatLocalDate(date)
                      const isSelected = isoDate === selectedDateIso
                      const isToday = isoDate === todayIso
                      const isPastDate = isoDate < todayIso
                      return (
                        <button
                          key={isoDate}
                          type="button"
                          disabled={isPastDate}
                          onClick={() => setSelectedDateIso(isoDate)}
                          aria-label={date.toLocaleDateString('en-US', {
                            weekday: 'long',
                            month: 'long',
                            day: 'numeric',
                          })}
                          aria-pressed={isSelected}
                          className={cn(
                            'relative mx-auto grid size-9 place-items-center rounded-full text-sm font-medium transition sm:size-10',
                            isSelected
                              ? 'bg-[#d46b4f] text-white shadow-sm'
                              : isPastDate
                                ? 'cursor-not-allowed text-[#d3ccc4]'
                                : 'text-[#332f2b] hover:bg-[#f8eee9]',
                            isToday && !isSelected && 'ring-1 ring-[#d46b4f]/50'
                          )}
                        >
                          {date.getDate()}
                          {isToday && !isSelected && (
                            <span className="absolute bottom-1 size-1 rounded-full bg-[#d46b4f]" />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <p className="mt-3 flex items-center gap-2 text-xs text-[#756f69]">
                  <CalendarDays size={14} className="text-[#d46b4f]" />
                  Selected: <span className="font-semibold text-[#1e1c1a]">{selectedDateObj.fullDateString}</span>
                </p>

                {/* Grouped Time Slots */}
                <div className="mt-8 space-y-5">
                  {timeSlots.length > 0 ? timeSlots.map(({ period, slots }) => (
                    <div key={period}>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8c847c]">
                        {period} Slots
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2.5">
                        {slots.map((slot) => {
                          const isSelected = selectedTimeSlot === slot
                          return (
                            <button
                              key={slot}
                              type="button"
                              onClick={() => setSelectedTimeSlot(slot)}
                              className={cn(
                                'flex items-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-semibold transition',
                                isSelected
                                  ? 'bg-[#1e1c1a] text-white shadow-sm'
                                  : 'border border-[#ded8cf] bg-[#fbfaf7] text-[#1e1c1a] hover:border-[#d46b4f] hover:bg-white'
                              )}
                            >
                              <Clock size={12} className={isSelected ? 'text-[#efb49f]' : 'text-[#8c847c]'} />
                              {slot}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )) : (
                    <p className="rounded-xl border border-dashed border-[#ded8cf] px-4 py-3 text-xs leading-5 text-[#8c847c]">
                      {selectedAddons.length > 0
                        ? 'The selected items have no shared appointment times. Choose a different combination or contact the business.'
                        : 'Choose one or more items to see their available appointment times.'}
                    </p>
                  )}
                </div>
                <div className="mt-7 flex items-center justify-between gap-3 border-t border-[#eee7df] pt-5">
                  <button
                    type="button"
                    onClick={() => navigateBookingStep(1)}
                    className="inline-flex items-center gap-2 rounded-full border border-[#ded8cf] px-4 py-3 text-xs font-semibold text-[#514a44] transition hover:bg-[#f5f1eb]"
                  >
                    <ArrowLeft size={14} /> Back to items
                  </button>
                  <span className="hidden text-xs font-medium text-[#8c847c] sm:inline">Step 2 of 3</span>
                  <button
                    type="button"
                    disabled={!selectedDateIso || !timeSlots.some((group) => group.slots.includes(selectedTimeSlot))}
                    onClick={() => navigateBookingStep(3)}
                    className="inline-flex items-center gap-2 rounded-full bg-[#211f1c] px-5 py-3 text-xs font-semibold text-white transition hover:bg-[#d46b4f] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Next: your details <ArrowRight size={14} />
                  </button>
                </div>
              </div>
              )}

              {/* STEP 3: CLIENT CONTACT INFO */}
              {bookingStep === 3 && (
              <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 md:p-8 shadow-sm">
                <span className="eyebrow text-[#d46b4f]">Step 03 / Your Details</span>
                <h2 className="mt-1 text-2xl font-semibold tracking-[-0.03em]">Who is this reservation for?</h2>
                <p className="mt-1 text-xs text-[#8c847c]">
                  Your contact details will be included with the booking for the business.
                </p>

                <div className="mt-6 grid gap-4 sm:grid-cols-2">
                  <label className="field">
                    Full name *
                    <input
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="e.g. David Adeleke"
                    />
                  </label>

                  <label className="field">
                    Phone number *
                    <input
                      required
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="+234 800 000 0000"
                    />
                  </label>

                  <label className="field sm:col-span-2">
                    Email address * <span className="font-normal">Required for Paystack checkout</span>
                    <input
                      type="email"
                      required
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="david@example.com"
                    />
                  </label>

                  <label className="field sm:col-span-2">
                    Special notes or preferences (optional)
                    <input
                      value={customerNotes}
                      onChange={(e) => setCustomerNotes(e.target.value)}
                      placeholder="e.g. Low skin fade taper, beard oil preferred"
                    />
                  </label>
                </div>
                <div className="mt-7 flex items-center justify-between gap-4 border-t border-[#eee7df] pt-5">
                  <button
                    type="button"
                    onClick={() => navigateBookingStep(2)}
                    className="inline-flex items-center gap-2 rounded-full border border-[#ded8cf] px-4 py-3 text-xs font-semibold text-[#514a44] transition hover:bg-[#f5f1eb]"
                  >
                    <ArrowLeft size={14} /> Back to schedule
                  </button>
                  <span className="text-xs font-medium text-[#8c847c]">Step 3 of 3</span>
                </div>
              </div>
              )}
            </div>

            {/* RIGHT COLUMN: STICKY CLASSIC RESERVATION SLIP */}
            <div>
              <div className="sticky top-24 rounded-[32px] border border-[#e5ddd4] bg-[#fffdf9] p-6 sm:p-7 shadow-lg">
                <div className="border-b border-[#eee7df] pb-4">
                  <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#d46b4f]">
                    Reservation Slip
                  </span>
                  <h3 className="mt-1 text-xl font-semibold tracking-tight">{businessSettings.businessName}</h3>
                  <p className="text-xs text-[#8c847c]">{businessSettings.location}</p>
                </div>

                {/* Appointment breakdown */}
                <div className="mt-5 space-y-4 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#8c847c]">Duration</span>
                    <span className="font-semibold text-[#1e1c1a]">
                      {totalDuration} minutes
                    </span>
                  </div>

                  <div>
                    <p className="text-[#8c847c]">Selected items</p>
                    {selectedAddons.length > 0 ? (
                      <ul className="mt-1 space-y-1 text-right font-semibold text-[#1e1c1a]">
                        {selectedAddons.map((addon) => (
                          <li key={`${addon.serviceId}:${addon.id}`}>
                            {addon.name} <span className="font-normal text-[#8c847c]">({addon.categoryName})</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-right font-medium text-[#a39a91]">Choose at least one item</p>
                    )}
                  </div>

                  <div className="flex justify-between">
                    <span className="text-[#8c847c]">Date</span>
                    <span className="font-semibold text-[#1e1c1a]">
                      {selectedDateObj.fullDateString} ({selectedDateObj.label})
                    </span>
                  </div>

                  <div className="flex justify-between">
                    <span className="text-[#8c847c]">Time</span>
                    <span className="font-semibold text-[#d46b4f]">{selectedTimeSlot}</span>
                  </div>

                  <div className="border-t border-[#eee7df] pt-4 space-y-2">
                    {selectedAddons.map((addon) => (
                      <div key={`${addon.serviceId}:${addon.id}`} className="flex justify-between gap-3 text-[#756f69]">
                        <span className="truncate">{addon.name}</span>
                        <span className="shrink-0 font-semibold text-[#1e1c1a]">₦{addon.price.toLocaleString()}</span>
                      </div>
                    ))}
                    <div className="flex justify-between border-t border-[#eee7df] pt-2">
                      <span className="font-semibold text-[#1e1c1a]">Total service price</span>
                      <span className="font-semibold text-[#1e1c1a]">
                        ₦{totalServicePrice.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8c847c]">30% deposit due now</span>
                      <span className="font-semibold text-[#1e1c1a]">
                        {formatNairaKobo(depositPaidKobo)}
                      </span>
                    </div>
                    <div className="border-t border-[#eee7df] pt-3 flex justify-between items-baseline">
                        <span className="font-semibold text-sm text-[#1e1c1a]">Balance due at appointment</span>
                      <span className="text-2xl font-bold tracking-tight text-[#d46b4f]">
                        {formatNairaKobo(totalServicePrice * 100 - depositPaidKobo)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Assurance pills */}
                <div className="mt-6 rounded-2xl bg-[#f8f5f0] p-4 text-[11px] text-[#756f69] space-y-1.5 border border-[#eee7df]">
                  <p className="flex items-center gap-2">
                    <CheckCircle2 size={13} className="text-[#528361] shrink-0" />
                    <span>30% deposit collected securely through Paystack</span>
                  </p>
                  <p className="flex items-center gap-2">
                    <CheckCircle2 size={13} className="text-[#528361] shrink-0" />
                    <span>Pay the remaining balance at the appointment or through a secure link from the business</span>
                  </p>
                  <p className="flex items-center gap-2">
                    <CheckCircle2 size={13} className="text-[#528361] shrink-0" />
                    <span>Use the cancellation link on your receipt or confirmation email to cancel before the policy cutoff</span>
                  </p>
                </div>

                {/* Action CTA */}
                {bookingStep === 3 ? (
                  <button
                    type="submit"
                    disabled={
                      isSubmittingBooking ||
                      selectedAddons.length === 0 ||
                      !selectedTimeSlot ||
                      !timeSlots.some((group) => group.slots.includes(selectedTimeSlot))
                    }
                    className="mt-6 w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#1e1c1a] py-4 text-sm font-semibold text-white shadow-md transition hover:bg-[#d46b4f] hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isSubmittingBooking ? 'Opening Paystack…' : `Pay 30% Deposit · ${formatNairaKobo(depositPaidKobo)}`}
                    {!isSubmittingBooking && <ArrowRight size={16} />}
                  </button>
                ) : (
                  <p className="mt-6 rounded-xl bg-[#f8f5f0] px-4 py-3 text-center text-xs text-[#756f69]">
                    Continue through the steps to confirm your booking.
                  </p>
                )}
              </div>
            </div>
          </form>
        ) : (
          /* ============================================================== */
          /* CLASSIC CONFIRMATION RECEIPT SCREEN                            */
          /* ============================================================== */
          <div className="mx-auto mt-12 max-w-xl animate-in zoom-in-95 duration-300">
            <div className="rounded-[32px] border border-[#e5ddd4] bg-[#fffdf9] p-8 sm:p-10 shadow-2xl text-center">
              <div className="mx-auto grid size-20 place-items-center rounded-3xl bg-[#e7f2ea] text-[#528361] shadow-inner">
                <Check size={36} strokeWidth={2.5} />
              </div>

              <span className="mt-6 inline-block rounded-full bg-[#e7f2ea] px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-[#528361]">
                {bookingStatus === 'Confirmed' ? 'Reservation Confirmed' : 'Request Received'}
              </span>

              <h2 className="mt-3 text-3xl sm:text-4xl font-medium tracking-tight">
                {bookingStatus === 'Confirmed' ? 'You’re booked!' : 'Your request is pending.'}
              </h2>
              <p className="mt-2 text-sm text-[#756f69]">
                Your booking details are available to <strong>{businessSettings.businessName}</strong>.
              </p>
              {notificationWarning && (
                <p role="status" className="mt-4 rounded-xl bg-[#fff5e8] px-4 py-3 text-left text-xs leading-5 text-[#8a642c]">
                  {notificationWarning}
                </p>
              )}

              {/* Receipt Ticket Box */}
              <div className="mt-8 rounded-2xl border border-[#eee7df] bg-[#fbfaf7] p-6 text-left space-y-3.5 text-xs">
                <div className="flex justify-between items-center border-b border-[#eee7df] pb-3">
                  <span className="text-[#8c847c]">Reference ID</span>
                  <span className="font-mono font-bold text-sm text-[#1e1c1a]">{confirmedBookingId}</span>
                </div>

                <div className="flex justify-between">
                  <span className="text-[#8c847c]">Studio URL</span>
                  <span className="font-mono text-[11px] text-[#d46b4f]">/{activeSlug}</span>
                </div>

                <div className="flex justify-between">
                  <span className="text-[#8c847c]">Client</span>
                  <span className="font-semibold text-[#1e1c1a]">{customerName}</span>
                </div>

                <div className="flex justify-between">
                  <span className="text-[#8c847c]">Phone</span>
                  <span className="font-semibold text-[#1e1c1a]">{customerPhone}</span>
                </div>

                <div className="flex justify-between gap-4">
                  <span className="shrink-0 text-[#8c847c]">Booked items</span>
                  <span className="text-right font-semibold text-[#1e1c1a]">
                    {[
                      confirmedBooking?.service_name ?? selectedAddons[0]?.name,
                      ...(confirmedBooking?.selected_addons.map((addon) => addon.name) ??
                        selectedAddons.slice(1).map((addon) => addon.name)),
                    ].filter(Boolean).join(', ')}
                  </span>
                </div>

                <div className="flex justify-between">
                  <span className="text-[#8c847c]">Date & Time</span>
                  <span className="font-semibold text-[#d46b4f]">
                    {confirmedBooking?.appointment_date || selectedDateObj.fullDateString} at {confirmedBooking?.appointment_time || selectedTimeSlot}
                  </span>
                </div>
                {cancellationUrl && (
                  <div className="border-t border-[#eee7df] pt-3">
                    <a
                      href={cancellationUrl}
                      className="inline-flex w-full items-center justify-center rounded-full border border-[#d46b4f] px-4 py-2.5 text-xs font-semibold text-[#d46b4f] transition hover:bg-[#fff0eb]"
                    >
                      Cancel this booking
                    </a>
                    <p className="mt-2 text-center text-[10px] leading-4 text-[#8c847c]">
                      Online cancellation closes at the policy cutoff. Deposits are not automatically refunded.
                    </p>
                  </div>
                )}

                <div className="flex justify-between">
                  <span className="text-[#8c847c]">Location</span>
                  <span className="font-semibold text-[#1e1c1a]">{businessSettings.location}</span>
                </div>

                <div className="flex justify-between border-t border-[#eee7df] pt-3">
                  <span className="text-[#8c847c]">Total for booked items</span>
                  <span className="font-semibold text-[#1e1c1a]">
                    ₦{(confirmedBooking?.amount ?? totalServicePrice).toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#8c847c]">
                    {confirmedBooking && confirmedBooking.amount > 0
                      ? `${Number((confirmedBooking.deposit_paid_kobo / confirmedBooking.amount).toFixed(1))}% deposit paid`
                      : 'Deposit paid'}
                  </span>
                  <span className="font-semibold text-[#528361]">
                    {formatNairaKobo(confirmedBooking?.deposit_paid_kobo ?? depositPaidKobo)}
                  </span>
                </div>
                {(() => {
                  const balancePaidKobo = confirmedBooking?.balance_paid_kobo ?? 0
                  const balanceDueKobo = Math.max(
                    0,
                    (confirmedBooking?.amount ?? totalServicePrice) * 100 -
                      (confirmedBooking?.deposit_paid_kobo ?? depositPaidKobo) -
                      balancePaidKobo
                  )
                  return (
                    <>
                      {balancePaidKobo > 0 && (
                        <div className="flex justify-between">
                          <span className="text-[#8c847c]">Remaining balance paid</span>
                          <span className="font-semibold text-[#528361]">{formatNairaKobo(balancePaidKobo)}</span>
                        </div>
                      )}
                      <div className="flex justify-between border-t border-[#eee7df] pt-3 text-sm">
                        <span className="font-bold text-[#1e1c1a]">
                          {balanceDueKobo > 0 ? 'Balance due at appointment' : 'Balance remaining'}
                        </span>
                        <span className={`font-bold ${balanceDueKobo > 0 ? 'text-[#d46b4f]' : 'text-[#528361]'}`}>
                          {formatNairaKobo(balanceDueKobo)}
                        </span>
                      </div>
                      {confirmedBooking?.balance_payment_method && balancePaidKobo > 0 && (
                        <p className="text-right text-[10px] text-[#8c847c]">
                          Paid by {confirmedBooking.balance_payment_method.replace(/[_-]+/g, ' ')}
                        </p>
                      )}
                    </>
                  )
                })()}
              </div>

              {/* Action Buttons */}
              <div className="mt-8 flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={handleResetBooking}
                  className="flex-1 rounded-full border border-[#ded8cf] bg-white py-3.5 text-xs font-semibold text-[#1e1c1a] hover:bg-[#f1ece5] transition"
                >
                  Book another appointment
                </button>
                <Link
                  href="/"
                  className="flex-1 inline-flex items-center justify-center rounded-full bg-[#1e1c1a] py-3.5 text-xs font-semibold text-white hover:bg-[#d46b4f] transition"
                >
                  Return to Home
                </Link>
              </div>
            </div>
          </div>
        )}
      </main>

      <Footer />
    </div>
  )
}
