'use client'

import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import gsap from 'gsap'
import {
  ArrowRight,
  Archive,
  BarChart3,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Filter,
  Globe,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Mail,
  Menu,
  MoreVertical,
  Phone,
  Plus,
  Save,
  Search,
  Settings,
  Share2,
  Shield,
  Sparkles,
  Store,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { Logo } from '@/components/brand/logo'
import { UsageChart } from '@/components/dashboard/usage-chart'
import { PaymentsPanel } from '@/components/dashboard/payments-panel'
import { ServicesPanel } from '@/components/dashboard/services-panel'
import { SupportPanel } from '@/components/dashboard/support-panel'
import { ReportIssueModal, type ReportIssueTarget } from '@/components/dashboard/report-issue-modal'
import { INITIAL_SETTINGS } from '@/lib/store'
import { createSupabaseClient } from '@/lib/supabase'
import {
  deleteService,
  loadBusinessWorkspace,
  markNotificationAsRead,
  saveBusinessLogo,
  saveBusinessSettings,
  saveNotifications,
  saveServices,
  setServiceActive,
  updateAppointmentStatus,
} from '@/lib/supabase-data'
import { Appointment, BusinessServiceCategory, Client, NotificationItem, BusinessSettings, Service } from '@/types'
import { playBeepSound, unlockBeepSound } from '@/lib/sound'
import { cn } from '@/lib/utils'

const DEFAULT_TIMEZONE = 'West Africa Time (GMT+1)'
const DEFAULT_CURRENCY = 'NGN (₦) — Nigerian Naira'
const BUSINESS_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Lagos',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const NAIRA_FORMATTER = new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function restrictRegionalSettings(settings: BusinessSettings): BusinessSettings {
  return {
    ...settings,
    timezone: DEFAULT_TIMEZONE,
    currency: DEFAULT_CURRENCY,
  }
}

export default function DashboardPage() {
  const router = useRouter()
  const [activeTab, setActiveTab] = useState<'Overview' | 'Appointments' | 'Services' | 'Payments' | 'Clients' | 'Analytics' | 'Support' | 'Settings'>('Overview')
  const [reportIssueTarget, setReportIssueTarget] = useState<ReportIssueTarget | null>(null)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [isBeeping, setIsBeeping] = useState(false)
  const [authUserId, setAuthUserId] = useState<string | null>(null)
  const [businessId, setBusinessId] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [pageError, setPageError] = useState('')

  const [appointments, setAppointments] = useState<Appointment[]>([])
  const appointmentsRef = useRef<Appointment[]>([])
  const [services, setServices] = useState<Service[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings>(INITIAL_SETTINGS)
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [welcomeOpen, setWelcomeOpen] = useState(false)
  const [welcomeMessage, setWelcomeMessage] = useState('')
  const [welcomeError, setWelcomeError] = useState('')
  const [isDismissingWelcome, setIsDismissingWelcome] = useState(false)

  useEffect(() => {
    appointmentsRef.current = appointments
  }, [appointments])

  useEffect(() => {
    const unlockAudio = () => unlockBeepSound()
    document.addEventListener('pointerdown', unlockAudio, { once: true })
    document.addEventListener('keydown', unlockAudio, { once: true })
    return () => {
      document.removeEventListener('pointerdown', unlockAudio)
      document.removeEventListener('keydown', unlockAudio)
    }
  }, [])

  useEffect(() => {
    let active = true
    const loadWorkspace = async (userId: string) => {
      try {
        const workspace = await loadBusinessWorkspace(userId)
        if (!active) return
        setBusinessId(workspace.businessId)
        setBusinessSettings(restrictRegionalSettings(workspace.settings))
        setServices(workspace.services)
        setAppointments(workspace.appointments)
        setClients(workspace.clients)
        setNotifications(workspace.notifications)
        setPageError('')
      } catch (error) {
        if (active) setPageError(error instanceof Error ? error.message : 'Could not load your Supabase data.')
      }
    }

    const initialize = async () => {
      try {
        const supabase = createSupabaseClient()
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
        if (sessionError) {
          console.error('Dashboard Supabase session lookup failed:', {
            status: sessionError.status,
            code: sessionError.code,
            message: sessionError.message,
          })
          router.replace('/login')
          return
        }
        const user = sessionData.session?.user
        if (!user) {
          router.replace('/login')
          return
        }
        if (!active) return
        let pendingLogoError: string | null = null
        const metadataBusinessId = user.user_metadata.business_id
        const pendingLogoKeys = [
          typeof metadataBusinessId === 'string' && metadataBusinessId
            ? `booka:pending-logo:${metadataBusinessId}`
            : null,
          typeof user.email === 'string' && user.email
            ? `booka:pending-logo-email:${user.email.trim().toLowerCase()}`
            : null,
        ].filter((key): key is string => key !== null)
        if (pendingLogoKeys.length > 0) {
          try {
            const pendingLogo = pendingLogoKeys
              .map((key) => window.localStorage.getItem(key))
              .find((value): value is string => value !== null)
            if (pendingLogo) {
              if (!pendingLogo.startsWith('data:image/') || pendingLogo.length > 140_000) {
                throw new Error('The saved onboarding logo is invalid. Upload it again from Dashboard → Settings.')
              }
              await saveBusinessLogo(user.id, pendingLogo)
              pendingLogoKeys.forEach((key) => window.localStorage.removeItem(key))
            }
          } catch (error) {
            console.error('Could not save the onboarding logo:', error)
            pendingLogoError = error instanceof Error ? error.message : 'Could not save your onboarding logo.'
          }
        }
        try {
          if (
            window.sessionStorage.getItem('booka:pending-welcome-user') === user.id &&
            user.user_metadata.welcome_popup_pending === true
          ) {
            const message = user.user_metadata.welcome_message
            setWelcomeMessage(
              typeof message === 'string' && message.trim()
                ? message
                : 'Your business profile is ready. You can now manage your services, bookings, and clients.'
            )
            setWelcomeOpen(true)
          } else if (window.sessionStorage.getItem('booka:pending-welcome-user') === user.id) {
            window.sessionStorage.removeItem('booka:pending-welcome-user')
          }
        } catch (storageError) {
          console.error('Could not load the welcome message state:', storageError)
        }
        setAuthUserId(user.id)
        await loadWorkspace(user.id)
        if (pendingLogoError) setPageError(`Your onboarding logo could not be saved: ${pendingLogoError}`)
      } catch (error) {
        if (active) {
          const message = error instanceof Error
            ? error.message
            : typeof error === 'object' && error !== null && 'message' in error &&
                typeof error.message === 'string'
              ? error.message
              : 'Could not authenticate with Supabase.'
          setPageError(message)
        }
      } finally {
        if (active) setIsLoading(false)
      }
    }

    void initialize()
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!authUserId || !businessId) return
    const supabase = createSupabaseClient()
    const refresh = async () => {
      try {
        const workspace = await loadBusinessWorkspace(authUserId)
        setBusinessSettings(restrictRegionalSettings(workspace.settings))
        setServices(workspace.services)
        setAppointments(workspace.appointments)
        setClients(workspace.clients)
        setNotifications(workspace.notifications)
        setPageError('')
      } catch (error) {
        setPageError(error instanceof Error ? error.message : 'Could not refresh Supabase data.')
      }
    }
    const channel = supabase.channel(`business-${businessId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'businesses', filter: `owner_id=eq.${authUserId}` }, () => { void refresh() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments', filter: `business_id=eq.${businessId}` }, (payload) => {
        if (payload.eventType === 'INSERT') {
          triggerBellBeep()
        } else if (payload.eventType === 'UPDATE') {
          const previous = appointmentsRef.current.find((appointment) => appointment.id === payload.new.id)
          if (
            (payload.new.payment_status === 'paid' && previous?.payment_status !== 'paid') ||
            (payload.new.balance_payment_status === 'paid' && previous?.balancePaymentStatus !== 'paid')
          ) {
            triggerBellBeep()
          } else if (
            payload.new.status === 'Cancelled' &&
            previous?.status !== 'Cancelled'
          ) {
            triggerBellBeep()
          }
        }
        void refresh()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'services', filter: `business_id=eq.${businessId}` }, () => { void refresh() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'service_addons', filter: `business_id=eq.${businessId}` }, () => { void refresh() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clients', filter: `business_id=eq.${businessId}` }, () => { void refresh() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `business_id=eq.${businessId}` }, () => { void refresh() })
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [authUserId, businessId])

  useEffect(() => {
    if (!authUserId) return
    const reference = new URL(window.location.href).searchParams.get('subscription_reference')
    if (!reference) return

    let active = true
    let attempts = 0
    let timer: number | undefined
    const verifySubscription = async () => {
      try {
        const supabase = createSupabaseClient()
        const { data: sessionData } = await supabase.auth.getSession()
        const accessToken = sessionData.session?.access_token
        if (!accessToken) throw new Error('Your session expired while verifying the subscription.')
        const response = await fetch('/api/payments/subscription/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ reference }),
        })
        const result = await response.json() as {
          status?: string
          currentPeriodEnd?: string
          pending?: boolean
          error?: string
        }
        if (!response.ok) throw new Error(result.error || 'Could not verify the subscription.')
        if (result.status === 'active') {
          const workspace = await loadBusinessWorkspace(authUserId)
          if (!active) return
          setBusinessSettings(restrictRegionalSettings(workspace.settings))
          setPageError('')
          const url = new URL(window.location.href)
          url.searchParams.delete('subscription_reference')
          window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
          return
        }
        attempts += 1
        if (active && attempts < 10) {
          timer = window.setTimeout(() => void verifySubscription(), 2000)
        } else if (active) {
          setPageError('Subscription payment is still processing. Refresh this page in a moment.')
        }
      } catch (error) {
        if (active) {
          setPageError(error instanceof Error ? error.message : 'Could not verify the subscription.')
        }
      }
    }

    void verifySubscription()
    return () => {
      active = false
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [authUserId])

  // Trigger bell ring animation and audio chime
  const triggerBellBeep = () => {
    playBeepSound()
    setIsBeeping(true)
    setTimeout(() => setIsBeeping(false), 1200)
  }

  const persistServices = async (newSvcs: Service[]) => {
    try {
      await saveServices(newSvcs, businessId)
      setServices(newSvcs)
      setPageError('')
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Could not save services.')
    }
  }

  const persistNotifications = async (newNotifs: NotificationItem[]) => {
    try {
      await saveNotifications(newNotifs, businessId)
      setNotifications(newNotifs)
      setPageError('')
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Could not save notifications.')
    }
  }

  const handleNotificationClick = async (notification: NotificationItem) => {
    try {
      if (!notification.read) {
        await markNotificationAsRead(notification.id, businessId)
        setNotifications((current) => current.map((item) =>
          item.id === notification.id ? { ...item, read: true } : item
        ))
      }

      setNotificationsOpen(false)
      const title = notification.title.toLowerCase()
      if (notification.type === 'booking') {
        setActiveTab('Appointments')
      } else if (notification.type === 'payment') {
        setActiveTab('Payments')
      } else if (title.includes('support ticket')) {
        setActiveTab('Support')
      } else if (title.includes('service')) {
        setActiveTab('Services')
      } else {
        setActiveTab('Overview')
      }
      setPageError('')
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Could not mark notification as read.')
    }
  }

  const handleDismissWelcome = async () => {
    setWelcomeError('')
    setIsDismissingWelcome(true)
    try {
      const { error } = await createSupabaseClient().auth.updateUser({
        data: { welcome_popup_pending: false },
      })
      if (error) throw error
      setWelcomeOpen(false)
      try {
        window.sessionStorage.removeItem('booka:pending-welcome-user')
      } catch (storageError) {
        console.error('Could not clear the dismissed welcome message:', storageError)
      }
    } catch (storageError) {
      console.error('Could not mark the welcome message as seen in the account:', storageError)
      setWelcomeError(
        storageError instanceof Error
          ? storageError.message
          : 'Could not save that you have seen the welcome message. Please try again.'
      )
    } finally {
      setIsDismissingWelcome(false)
    }
  }

  // Active Dropdown state for three dots & Share popover
  const [openActionDropdownId, setOpenActionDropdownId] = useState<string | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareCopied, setShareCopied] = useState(false)
  const [bookingUrl, setBookingUrl] = useState('')
  const dropdownRef = useRef<HTMLDivElement>(null)
  const dropdownTriggerRef = useRef<HTMLButtonElement>(null)
  const dropdownMenuRef = useRef<HTMLDivElement>(null)
  const [actionDropdownPosition, setActionDropdownPosition] = useState<{ top: number; right: number } | null>(null)
  const aptFilterRef = useRef<HTMLDivElement>(null)
  const shareRef = useRef<HTMLDivElement>(null)
  const notificationsRef = useRef<HTMLDivElement>(null)
  const mobileMenuBackdropRef = useRef<HTMLButtonElement>(null)
  const mobileMenuPanelRef = useRef<HTMLElement>(null)

  const updateActionDropdownPosition = () => {
    const trigger = dropdownTriggerRef.current
    if (!trigger) return

    const rect = trigger.getBoundingClientRect()
    const menuWidth = 160
    const right = Math.min(
      Math.max(8, window.innerWidth - rect.right),
      Math.max(8, window.innerWidth - menuWidth - 8)
    )
    const menuHeight = dropdownMenuRef.current?.offsetHeight ?? 176
    const top =
      rect.bottom + menuHeight + 8 <= window.innerHeight - 8
        ? rect.bottom + 8
        : Math.max(8, rect.top - menuHeight - 8)

    setActionDropdownPosition({ top, right })
  }

  useLayoutEffect(() => {
    if (!openActionDropdownId) {
      setActionDropdownPosition(null)
      return
    }

    updateActionDropdownPosition()
    window.addEventListener('resize', updateActionDropdownPosition)
    window.addEventListener('scroll', updateActionDropdownPosition, true)
    return () => {
      window.removeEventListener('resize', updateActionDropdownPosition)
      window.removeEventListener('scroll', updateActionDropdownPosition, true)
    }
  }, [openActionDropdownId])

  useLayoutEffect(() => {
    if (!mobileMenuOpen || !mobileMenuPanelRef.current || !mobileMenuBackdropRef.current) return

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false)
    }
    document.addEventListener('keydown', closeOnEscape)

    const context = gsap.context(() => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        gsap.set(mobileMenuBackdropRef.current, { autoAlpha: 1 })
        gsap.set(mobileMenuPanelRef.current, { xPercent: 0 })
        return
      }

      gsap.fromTo(
        mobileMenuBackdropRef.current,
        { autoAlpha: 0 },
        { autoAlpha: 1, duration: 0.2, ease: 'power1.out' }
      )
      gsap.fromTo(
        mobileMenuPanelRef.current,
        { xPercent: -100 },
        { xPercent: 0, duration: 0.35, ease: 'power3.out' }
      )
    })

    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', closeOnEscape)
      context.revert()
    }
  }, [mobileMenuOpen])

  const activeSlug =
    businessSettings.slug ||
    businessSettings.businessId ||
    businessSettings.businessName
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '') ||
    'studio'

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setBookingUrl(`${window.location.origin}/${activeSlug}`)
    }
  }, [activeSlug])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(target) &&
        !dropdownMenuRef.current?.contains(target)
      ) {
        setOpenActionDropdownId(null)
      }
      if (aptFilterRef.current && !aptFilterRef.current.contains(event.target as Node)) {
        setAptFilterMenuOpen(false)
      }
      if (shareRef.current && !shareRef.current.contains(event.target as Node)) {
        setShareOpen(false)
      }
      if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
        setNotificationsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleCopyBookingLink = async () => {
    const url =
      bookingUrl ||
      (typeof window !== 'undefined'
        ? `${window.location.origin}/${activeSlug}`
        : `https://booka.app/${activeSlug}`)
    try {
      await navigator.clipboard.writeText(url)
      setShareCopied(true)
      setTimeout(() => setShareCopied(false), 2000)
    } catch {
      setShareCopied(true)
      setTimeout(() => setShareCopied(false), 2000)
    }
  }

  // Appointment filters & search
  const [aptSearch, setAptSearch] = useState('')
  const [aptFilter, setAptFilter] = useState<'All' | 'Half Paid' | 'Fully Paid' | 'Paid' | 'Confirmed' | 'Pending' | 'Archived' | 'Rejected' | 'Cancelled'>('All')
  const [aptFilterMenuOpen, setAptFilterMenuOpen] = useState(false)
  const [aptDayRange, setAptDayRange] = useState<'All' | '7' | '30' | '90'>('All')
  const [revenueRange, setRevenueRange] = useState<7 | 30 | 90>(30)
  const [analyticsRange, setAnalyticsRange] = useState<'7' | '30' | '90' | 'all'>('30')

  // Client search
  const [clientSearch, setClientSearch] = useState('')

  // Appointments sub-tab: Management vs Calendar
  const [aptSubTab, setAptSubTab] = useState<'management' | 'calendar'>('management')
  const [calendarDate, setCalendarDate] = useState(new Date())
  const [selectedCalDay, setSelectedCalDay] = useState<number | null>(null)

  // Service management state
  const [showAddServiceModal, setShowAddServiceModal] = useState(false)
  const [newSvcName, setNewSvcName] = useState('')
  const [newSvcDetail, setNewSvcDetail] = useState('')
  const [newSvcCategory, setNewSvcCategory] = useState<'barbing' | 'spa' | 'hair' | 'general'>('hair')
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null)

  const handleAddService = (e: React.FormEvent) => {
    e.preventDefault()
    const name = newSvcName.trim()
    const existingService = services.find((item) => item.id === editingServiceId)
    if (!name) {
      setPageError('Enter a category name.')
      return
    }
    if (newSvcCategory !== 'general' && !existingService) {
      const expectedName = newSvcCategory === 'barbing'
        ? 'Barbing'
        : newSvcCategory === 'spa'
          ? 'Spa'
          : 'Hair dressing'
      if (name.toLowerCase().replace(/[^a-z]/g, '') !== expectedName.toLowerCase().replace(/[^a-z]/g, '')) {
        setPageError('Only the Barbing, Spa, and Hair dressing categories can be added.')
        return
      }
    }

    const categoryThemes: Record<Service['category'], { color: string; iconColor: string }> = {
      barbing: { color: 'bg-[#eee7ff]', iconColor: 'text-[#7253cb]' },
      spa: { color: 'bg-[#ffe7df]', iconColor: 'text-[#d46b4f]' },
      hair: { color: 'bg-[#e7f2ea]', iconColor: 'text-[#528361]' },
      general: { color: 'bg-[#f0ded4]', iconColor: 'text-[#9e503b]' },
    }

    const theme = categoryThemes[newSvcCategory]

    const service: Service = {
      id: editingServiceId ?? `srv-${Date.now()}`,
      name,
      detail: newSvcDetail.trim(),
      category: newSvcCategory,
      durationMinutes: 60,
      price: 0,
      color: theme.color,
      iconColor: theme.iconColor,
      isActive: existingService?.isActive ?? false,
      addons: existingService?.addons ?? [],
    }

    const updatedServices = editingServiceId
      ? services.map((item) => item.id === editingServiceId ? service : item)
      : [...services, service]
    persistServices(updatedServices)

    if (!editingServiceId) {
      const newNotif: NotificationItem = {
        id: `notif-${Date.now()}`,
        title: 'Service Added',
        message: `${service.name} added to your business menu.`,
        time: 'Just now',
        type: 'alert',
        read: false,
      }
      persistNotifications([newNotif, ...notifications])
    }

    setNewSvcName('')
    setNewSvcDetail('')
    setEditingServiceId(null)
    setShowAddServiceModal(false)
  }

  const handleEditService = (service: Service) => {
    setEditingServiceId(service.id)
    setNewSvcName(service.name)
    setNewSvcDetail(service.detail)
    setNewSvcCategory(service.category)
    setShowAddServiceModal(true)
  }

  const handleStartAddingService = (category: BusinessServiceCategory = 'hair', suggestedName = '') => {
    setEditingServiceId(null)
    setNewSvcName(suggestedName)
    setNewSvcDetail('')
    setNewSvcCategory(category)
    setShowAddServiceModal(true)
  }

  const handleStartAddingCustomService = () => {
    setEditingServiceId(null)
    setNewSvcName('')
    setNewSvcDetail('')
    setNewSvcCategory('general')
    setShowAddServiceModal(true)
  }

  const handleDeleteService = (id: string) => {
    void deleteService(id, businessId).then(() => {
      setServices((current) => current.filter((service) => service.id !== id))
      setPageError('')
    }).catch((error: unknown) => {
      setPageError(error instanceof Error ? error.message : 'Could not delete service.')
    })
  }

  const updateServiceAddons = (
    serviceId: string,
    update: (addons: Service['addons']) => Service['addons']
  ) => {
    setServices((current) => current.map((service) =>
      service.id === serviceId ? { ...service, addons: update(service.addons) } : service
    ))
  }

  const updateServiceActive = async (serviceId: string, isActive: boolean) => {
    await setServiceActive(serviceId, businessId, isActive)
    setServices((current) => current.map((service) =>
      service.id === serviceId ? { ...service, isActive } : service
    ))
    setPageError('')
  }

  // Settings feedback
  const [settingsSaved, setSettingsSaved] = useState(false)
  const [isStartingSubscription, setIsStartingSubscription] = useState(false)

  const handleStartSubscription = async () => {
    setIsStartingSubscription(true)
    setPageError('')
    try {
      const supabase = createSupabaseClient()
      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData.session?.access_token
      if (!accessToken) throw new Error('Your session has expired. Sign in again.')

      const response = await fetch('/api/payments/subscription/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      })
      const result = await response.json() as { authorizationUrl?: string; error?: string }
      if (!response.ok || !result.authorizationUrl) {
        throw new Error(result.error || 'Could not start the subscription payment.')
      }
      window.location.assign(result.authorizationUrl)
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Could not start the subscription payment.')
      setIsStartingSubscription(false)
    }
  }

  const subscriptionIsActive =
    businessSettings.pricingPlan === 'monthly_subscription' &&
    businessSettings.subscriptionStatus === 'active' &&
    Boolean(
      businessSettings.subscriptionCurrentPeriodEnd &&
      Date.parse(businessSettings.subscriptionCurrentPeriodEnd) > Date.now()
    )
  const needsSubscriptionPayment =
    businessSettings.pricingPlan === 'monthly_subscription' && !subscriptionIsActive

  // Handle Logo Upload via FileReader
  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/') || file.size > 100 * 1024) {
      setPageError('Choose an image file smaller than 100 KB.')
      return
    }
    const reader = new FileReader()
    reader.onload = async (event) => {
      const base64Url = event.target?.result
      if (typeof base64Url !== 'string') {
        setPageError('Could not read the selected logo file.')
        return
      }
      const updated = { ...businessSettings, logoUrl: base64Url }
      try {
        await saveBusinessSettings(updated, authUserId!)
        setBusinessSettings(updated)
        setPageError('')
      } catch (error) {
        setPageError(error instanceof Error ? error.message : 'Could not save your logo.')
      }
    }
    reader.onerror = () => setPageError('Could not read the selected logo file.')
    reader.readAsDataURL(file)
  }

  const handleRemoveLogo = async () => {
    const updated = { ...businessSettings, logoUrl: undefined }
    try {
      await saveBusinessSettings(updated, authUserId!)
      setBusinessSettings(updated)
      setPageError('')
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Could not remove your logo.')
    }
  }

  // Dynamic greeting based on current local time
  const currentHour = new Date().getHours()
  const timeGreeting =
    currentHour < 12
      ? 'Good morning'
      : currentHour < 17
        ? 'Good afternoon'
        : 'Good evening'

  const formattedDate = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(new Date())

  // Navigation tabs
  const navigation = [
    { label: 'Overview' as const, icon: LayoutDashboard },
    { label: 'Clients' as const, icon: Users },
    { label: 'Services' as const, icon: Layers },
    { label: 'Appointments' as const, icon: CalendarDays },
    { label: 'Payments' as const, icon: CreditCard },
    { label: 'Support' as const, icon: LifeBuoy },
    { label: 'Analytics' as const, icon: BarChart3 },
    { label: 'Settings' as const, icon: Settings },
  ]

  const mobileBottomNavigation = [
    { label: 'Overview' as const, icon: LayoutDashboard },
    { label: 'Appointments' as const, icon: CalendarDays },
    { label: 'Payments' as const, icon: CreditCard },
    { label: 'Support' as const, icon: LifeBuoy },
  ]

  const openMobileTab = (tab: (typeof navigation)[number]['label']) => {
    setActiveTab(tab)
    setMobileMenuOpen(false)
  }

  const handleSignOut = async () => {
    const { error } = await createSupabaseClient().auth.signOut()
    if (error) setPageError(error.message)
    else router.replace('/login')
  }

  // Filtered Appointments
  const filteredAppointments = appointments.filter((apt) => {
    const matchesSearch =
      apt.clientName.toLowerCase().includes(aptSearch.toLowerCase()) ||
      apt.serviceName.toLowerCase().includes(aptSearch.toLowerCase())
    const matchesStatus = aptFilter === 'All' ? true : apt.status === aptFilter
    const appointmentDate = apt.date === 'Today'
      ? new Date()
      : apt.date === 'Tomorrow'
        ? new Date(Date.now() + 24 * 60 * 60 * 1000)
        : new Date(`${apt.date}T00:00:00`)
    const rangeStart = aptDayRange === 'All'
      ? null
      : new Date(Date.now() - Number(aptDayRange) * 24 * 60 * 60 * 1000)
    const matchesDayRange = rangeStart === null ||
      (!Number.isNaN(appointmentDate.getTime()) && appointmentDate >= rangeStart)
    return matchesSearch && matchesStatus && matchesDayRange
  })

  // Filtered Clients
  const filteredClients = clients.filter((c) =>
    c.name.toLowerCase().includes(clientSearch.toLowerCase()) ||
    c.phone.includes(clientSearch) ||
    c.email.toLowerCase().includes(clientSearch.toLowerCase())
  )

  // ── Calendar helpers ──
  const calendarYear = calendarDate.getFullYear()
  const calendarMonth = calendarDate.getMonth()
  const calendarMonthName = calendarDate.toLocaleString('en-US', { month: 'long' })
  const daysInMonth = new Date(calendarYear, calendarMonth + 1, 0).getDate()
  const firstDayOfWeek = new Date(calendarYear, calendarMonth, 1).getDay() // 0=Sun
  const navigateMonth = (delta: number) => {
    setCalendarDate(new Date(calendarYear, calendarMonth + delta, 1))
    setSelectedCalDay(null)
  }

  // Build a mapping of day-number → appointments for the current month
  const appointmentsByDay: Record<number, Appointment[]> = {}
  appointments.forEach((apt) => {
    // We match appointments either by a date string like "Today", "2024-11-06", or by parsing
    let aptDay: number | null = null
    if (apt.date === 'Today') {
      const now = new Date()
      if (now.getMonth() === calendarMonth && now.getFullYear() === calendarYear) {
        aptDay = now.getDate()
      }
    } else {
      // Try parsing ISO date
      const parsed = new Date(apt.date)
      if (!isNaN(parsed.getTime()) && parsed.getMonth() === calendarMonth && parsed.getFullYear() === calendarYear) {
        aptDay = parsed.getDate()
      }
    }
    if (aptDay !== null) {
      if (!appointmentsByDay[aptDay]) appointmentsByDay[aptDay] = []
      appointmentsByDay[aptDay].push(apt)
    }
  })

  const selectedDayAppointments = selectedCalDay ? (appointmentsByDay[selectedCalDay] || []) : []
  const monthlyAppointmentCount = Object.values(appointmentsByDay).reduce((total, dayAppointments) => total + dayAppointments.length, 0)
  const bookedDayCount = Object.values(appointmentsByDay).filter((dayAppointments) => dayAppointments.length > 0).length

  // Three-dot action status modifier
  const updateAppointmentStatusAction = async (
    id: string,
    status: 'Half Paid' | 'Fully Paid' | 'Archived' | 'Confirmed' | 'Cancelled'
  ) => {
    try {
      if (status === 'Archived') {
        if (!window.confirm('Permanently delete this appointment? This cannot be undone.')) return
        const supabase = createSupabaseClient()
        const { data: sessionData } = await supabase.auth.getSession()
        const accessToken = sessionData.session?.access_token
        if (!accessToken) throw new Error('Your session has expired. Sign in again.')
        const response = await fetch('/api/booking/owner-delete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ appointmentId: id }),
        })
        const result = await response.json() as { deleted?: boolean; error?: string }
        if (!response.ok || !result.deleted) {
          throw new Error(result.error || 'Could not permanently delete this appointment.')
        }
        setAppointments((current) => current.filter((appointment) => appointment.id !== id))
        setPageError('')
        setOpenActionDropdownId(null)
        return
      }
      if (status === 'Cancelled') {
        if (!window.confirm('Cancel this booking? The customer will be notified.')) return
        const supabase = createSupabaseClient()
        const { data: sessionData } = await supabase.auth.getSession()
        const accessToken = sessionData.session?.access_token
        if (!accessToken) throw new Error('Your session has expired. Sign in again.')
        const response = await fetch('/api/booking/owner-cancel', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ appointmentId: id }),
        })
        const result = await response.json() as { cancelled?: boolean; error?: string }
        if (!response.ok || !result.cancelled) {
          throw new Error(result.error || 'Could not cancel this booking.')
        }
        setAppointments((current) => current.map((appointment) =>
          appointment.id === id ? { ...appointment, status: 'Cancelled' } : appointment
        ))
        setPageError('')
        setOpenActionDropdownId(null)
        triggerBellBeep()
        return
      }
      await updateAppointmentStatus(id, businessId, status)
      setAppointments((current) => current.map((appointment) =>
        appointment.id === id ? { ...appointment, status } : appointment
      ))
      setPageError('')
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Could not update the appointment status.')
    } finally {
      setOpenActionDropdownId(null)
    }
  }

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await saveBusinessSettings(businessSettings, authUserId!)
      setSettingsSaved(true)
      setPageError('')
      setTimeout(() => setSettingsSaved(false), 2500)
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Could not save settings.')
    }
  }

  // Calculate live dynamic totals
  const revenueRangeStart = new Date()
  revenueRangeStart.setHours(0, 0, 0, 0)
  revenueRangeStart.setDate(revenueRangeStart.getDate() - revenueRange + 1)

  const revenueAppointments = appointments.filter((appointment) => {
    if (appointment.status === 'Rejected' || appointment.status === 'Archived' || appointment.status === 'Cancelled') return false

    let activityDate: Date | null = null
    if (appointment.createdAt) {
      const parsedCreatedAt = new Date(appointment.createdAt)
      if (!Number.isNaN(parsedCreatedAt.getTime())) {
        activityDate = new Date(
          parsedCreatedAt.getFullYear(),
          parsedCreatedAt.getMonth(),
          parsedCreatedAt.getDate()
        )
      }
    }
    if (!activityDate && appointment.date) {
      if (appointment.date === 'Today') {
        activityDate = new Date()
        activityDate.setHours(0, 0, 0, 0)
      } else {
        const parsedDate = new Date(appointment.date)
        if (!Number.isNaN(parsedDate.getTime())) {
          activityDate = new Date(
            parsedDate.getFullYear(),
            parsedDate.getMonth(),
            parsedDate.getDate()
          )
        }
      }
    }

    const today = new Date()
    today.setHours(0, 0, 0, 0)
    return activityDate !== null && activityDate >= revenueRangeStart && activityDate <= today
  })

  const revenueForRange = revenueAppointments.reduce((sum, appointment) => sum + appointment.amount, 0)
  const revenueByService = new Map<string, number>()
  revenueAppointments.forEach((appointment) => {
    const serviceName = appointment.serviceName.trim() || 'Other services'
    revenueByService.set(serviceName, (revenueByService.get(serviceName) ?? 0) + appointment.amount)
  })
  const revenueMix = [...revenueByService.entries()]
    .sort((first, second) => second[1] - first[1])
    .slice(0, 3)
    .map(([label, amount], index) => ({
      label,
      amount,
      value: revenueForRange > 0 ? `${Math.round((amount / revenueForRange) * 100)}%` : '0%',
      color: ['bg-[#d46b4f]', 'bg-[#e89b80]', 'bg-[#f2c6b5]'][index],
    }))

  const totalRevenue = appointments
    .filter((a) => a.status !== 'Rejected' && a.status !== 'Archived' && a.status !== 'Cancelled')
    .reduce((sum, a) => sum + a.amount, 0)
  const returningClientsPercent = clients.length
    ? Math.round((clients.filter((client) => client.totalBookings > 1).length / clients.length) * 100)
    : 0
  const todayBusinessDate = BUSINESS_DATE_FORMATTER.format(new Date())
  const todayAppointments = appointments.filter((appointment) =>
    appointment.date === todayBusinessDate &&
    appointment.status !== 'Rejected' &&
    appointment.status !== 'Archived' &&
    appointment.status !== 'Cancelled'
  )
  const analyticsRangeStart = new Date(`${todayBusinessDate}T00:00:00.000Z`)
  if (analyticsRange !== 'all') {
    analyticsRangeStart.setUTCDate(analyticsRangeStart.getUTCDate() - Number(analyticsRange) + 1)
  }
  const analyticsRangeStartKey = analyticsRangeStart.toISOString().slice(0, 10)
  const analyticsAppointments = appointments.filter((appointment) => {
    if (analyticsRange === 'all') return true
    if (!appointment.createdAt) return false
    const createdAt = new Date(appointment.createdAt)
    if (Number.isNaN(createdAt.getTime())) return false
    const bookingDate = BUSINESS_DATE_FORMATTER.format(createdAt)
    return bookingDate >= analyticsRangeStartKey && bookingDate <= todayBusinessDate
  })
  const analyticsActiveAppointments = analyticsAppointments.filter((appointment) =>
    appointment.status !== 'Rejected' && appointment.status !== 'Cancelled'
  )
  const analyticsBookingValue = analyticsActiveAppointments.reduce(
    (total, appointment) => total + appointment.amount,
    0
  )
  const analyticsCollectedKobo = analyticsAppointments.reduce((total, appointment) => {
    const deposit = appointment.payment_status === 'paid' ? appointment.deposit_paid_kobo : 0
    const balance = appointment.balancePaymentStatus === 'paid' ? appointment.balancePaidKobo ?? 0 : 0
    return total + deposit + balance
  }, 0)
  const analyticsPaidBookingCount = analyticsAppointments.filter((appointment) =>
    appointment.payment_status === 'paid' || appointment.balancePaymentStatus === 'paid'
  ).length
  const analyticsCancelledCount = analyticsAppointments.filter((appointment) =>
    appointment.status === 'Cancelled' || appointment.status === 'Rejected'
  ).length
  const analyticsCancellationRate = analyticsAppointments.length
    ? Math.round((analyticsCancelledCount / analyticsAppointments.length) * 100)
    : null
  const analyticsBookingsByService = new Map<string, number>()
  analyticsActiveAppointments.forEach((appointment) => {
    const serviceName = appointment.serviceName.trim() || 'Other services'
    analyticsBookingsByService.set(
      serviceName,
      (analyticsBookingsByService.get(serviceName) ?? 0) + 1
    )
  })
  const analyticsTopServices = [...analyticsBookingsByService.entries()]
    .sort((first, second) => second[1] - first[1])
    .slice(0, 5)
  const analyticsTopServiceCount = analyticsTopServices[0]?.[1] ?? 0
  const returningClientCount = clients.filter((client) => client.totalBookings > 1).length
  const singleBookingClientCount = clients.filter((client) => client.totalBookings === 1).length
  const analyticsReturningClientRate = clients.length
    ? Math.round((returningClientCount / clients.length) * 100)
    : null
  const paidCount = appointments.filter((a) =>
    a.status === 'Half Paid' || a.status === 'Fully Paid' || a.status === 'Paid' || a.payment_status === 'paid'
  ).length
  const confirmedCount = appointments.filter((a) => a.status === 'Confirmed').length
  const pendingCount = appointments.filter((a) => a.status === 'Pending').length
  const unreadNotifsCount = notifications.filter((n) => !n.read).length
  const publishedBookableItems = services.reduce(
    (total, service) => total + (service.isActive
      ? service.addons.filter((addon) => addon.isActive && addon.price > 0).length
      : 0),
    0
  )

  if (isLoading) {
    return <main className="grid min-h-screen place-items-center bg-[#f3efe9] text-sm text-[#756f69]">Loading your workspace…</main>
  }

  if (!authUserId || pageError && !businessId) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f3efe9] px-6 text-center">
        <div className="max-w-md">
          <h1 className="text-xl font-semibold">Could not load your workspace</h1>
          <p role="alert" className="mt-3 text-sm text-[#a9432e]">{pageError || 'Please sign in to continue.'}</p>
          <button onClick={() => router.replace('/login')} className="mt-5 rounded-full bg-[#211f1c] px-5 py-3 text-sm font-semibold text-white">Go to login</button>
        </div>
      </main>
    )
  }

  if (welcomeOpen) {
    return (
      <main
        className="grid min-h-screen place-items-center bg-black/55 px-6 py-10"
        onClick={(event) => {
          if (event.target === event.currentTarget && !isDismissingWelcome) {
            void handleDismissWelcome()
          }
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="welcome-title"
          className="w-full max-w-[480px] rounded-[32px] border border-[#e4ddd5] bg-[#fbfaf7] p-8 text-center shadow-[0_24px_80px_rgba(0,0,0,.35)] sm:p-12"
        >
          <div className="mx-auto grid size-16 place-items-center rounded-[22px] bg-[#e7f2ea] text-[#528361]">
            <Check size={28} />
          </div>
          <p className="eyebrow mt-6 text-[#528361]">You&apos;re officially in</p>
          <h1 id="welcome-title" className="mt-3 text-3xl font-medium tracking-[-.06em]">
            Welcome to Booka.
          </h1>
          <p className="mx-auto mt-4 max-w-[380px] leading-7 text-[#756f69]">{welcomeMessage}</p>
          {welcomeError && (
            <p role="alert" className="mt-4 rounded-xl bg-[#fff0eb] px-4 py-3 text-sm text-[#a9432e]">
              {welcomeError}
            </p>
          )}
          <button
            type="button"
            onClick={() => void handleDismissWelcome()}
            disabled={isDismissingWelcome}
            className="mt-7 w-full rounded-full bg-[#1e1c1a] px-6 py-4 text-sm font-semibold text-white transition hover:bg-[#d46b4f] disabled:cursor-wait disabled:opacity-60"
          >
            {isDismissingWelcome ? 'Saving…' : 'Continue to Backoffice'}
          </button>
        </div>
      </main>
    )
  }

  return (
    <div className="flex min-h-screen bg-[#f3efe9] text-[#211f1c]">
      {pageError && (
        <div role="alert" className="fixed bottom-20 right-4 z-50 max-w-[calc(100vw-2rem)] rounded-xl bg-[#fff0eb] px-4 py-3 text-sm text-[#a9432e] shadow-lg lg:bottom-4 lg:max-w-md">
          {pageError}
        </div>
      )}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[70] lg:hidden">
          <button
            ref={mobileMenuBackdropRef}
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileMenuOpen(false)}
            className="absolute inset-0 bg-black/50 opacity-0"
          />
          <aside
            ref={mobileMenuPanelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Backoffice navigation"
            className="absolute inset-y-0 left-0 flex w-[min(19rem,85vw)] flex-col justify-between bg-[#211f1c] px-5 py-6 text-white shadow-2xl"
          >
            <div>
              <div className="flex items-center justify-between">
                <Logo light href="/dashboard" />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="grid size-10 place-items-center rounded-full text-white/70 transition hover:bg-white/10 hover:text-white"
                >
                  <X size={20} />
                </button>
              </div>
              <nav className="mt-9">
                <p className="px-3 text-[10px] font-semibold uppercase tracking-[.2em] text-white/30">
                  Workspace
                </p>
                <div className="mt-3 flex flex-col gap-1">
                  {navigation.map(({ label, icon: Icon }) => (
                    <div key={label}>
                      <button
                        type="button"
                        onClick={() => openMobileTab(label)}
                        className={cn(
                          'flex w-full items-center justify-between rounded-r-xl border-l-2 border-transparent px-3 py-3 text-[13px] transition-colors',
                          activeTab === label
                            ? 'border-[#d46b4f] font-semibold text-white'
                            : 'text-white/65 hover:text-white'
                        )}
                      >
                        <span className="flex items-center gap-3 text-[13px]">
                          <Icon size={17} />
                          {label === 'Appointments' ? 'Appointment' : label}
                        </span>
                        {label === 'Appointments' && (
                          <span className="rounded-full bg-[#d46b4f] px-2 py-0.5 text-[10px] font-semibold text-white">
                            {appointments.length}
                          </span>
                        )}
                        {label === 'Services' && (
                          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white">
                            {publishedBookableItems}
                          </span>
                        )}
                        {label === 'Payments' && (
                          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white">
                            {appointments.filter((appointment) => appointment.payment_status === 'paid').length}
                          </span>
                        )}
                      </button>
                      {['Overview', 'Appointments'].includes(label) && (
                        <div aria-hidden="true" className="mx-3 my-1 block h-[1px] bg-white/20" />
                      )}
                    </div>
                  ))}
                </div>
              </nav>
            </div>

            <div className="flex items-center justify-between border-t border-white/10 pt-4">
              <div className="flex min-w-0 items-center gap-2.5">
                {businessSettings.logoUrl ? (
                  <img
                    src={businessSettings.logoUrl}
                    alt={businessSettings.businessName}
                    className="size-9 shrink-0 rounded-full border border-white/20 bg-white/10 object-cover p-0.5"
                  />
                ) : (
                  <div className="grid size-9 shrink-0 place-items-center rounded-full bg-[#d46b4f] text-xs font-semibold text-white">
                    {businessSettings.ownerName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">{businessSettings.ownerName}</p>
                  <p className="truncate text-[10px] text-white/40">{businessSettings.businessName}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                aria-label="Sign out"
                className="ml-3 shrink-0 text-white/50 transition hover:text-white"
              >
                <LogOut size={18} />
              </button>
            </div>
          </aside>
        </div>
      )}
      <div aria-hidden="true" className="hidden w-[262px] shrink-0 lg:block" />
      {/* Dark Sidebar Navigation */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[262px] flex-col justify-between overflow-y-auto bg-[#211f1c] px-5 py-6 text-white lg:flex">
        <div>
          <Logo light href="/dashboard" />
          <nav className="mt-9">
            <p className="px-3 text-[10px] font-semibold uppercase tracking-[.2em] text-white/30">
              Workspace
            </p>
            <div className="mt-3 flex flex-col gap-1">
              {navigation.map(({ label, icon: Icon }) => (
                <div key={label}>
                  <button
                    type="button"
                    onClick={() => setActiveTab(label)}
                    className={cn(
                      'flex w-full items-center justify-between rounded-r-xl border-l-2 border-transparent px-3 py-3 text-[13px] transition-colors',
                      activeTab === label
                        ? 'border-[#d46b4f] font-semibold text-white'
                        : 'text-white/55 hover:text-white'
                    )}
                  >
                    <span className="flex items-center gap-3 text-[13px]">
                      <Icon size={17} />
                      {label === 'Appointments' ? 'Appointment' : label}
                    </span>
                    {label === 'Appointments' && (
                      <span className="rounded-full bg-[#d46b4f] px-2 py-0.5 text-[10px] font-semibold text-white">
                        {appointments.length}
                      </span>
                    )}
                    {label === 'Services' && (
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white">
                        {publishedBookableItems}
                      </span>
                    )}
                    {label === 'Payments' && (
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white">
                        {appointments.filter((appointment) => appointment.payment_status === 'paid').length}
                      </span>
                    )}
                  </button>
                  {['Overview', 'Appointments'].includes(label) && (
                    <div aria-hidden="true" className="mx-3 my-1 block h-[1px] bg-white/20" />
                  )}
                </div>
              ))}
            </div>
          </nav>
        </div>

        <div>
          <div className="flex items-center justify-between border-t border-white/10 pt-4">
            <div className="flex items-center gap-2.5 min-w-0">
              {businessSettings.logoUrl ? (
                <img
                  src={businessSettings.logoUrl}
                  alt={businessSettings.businessName}
                  className="size-9 rounded-full object-cover bg-white/10 p-0.5 border border-white/20 shrink-0"
                />
              ) : (
                <div className="grid size-9 place-items-center rounded-full bg-[#d46b4f] text-xs font-semibold text-white shrink-0">
                  {businessSettings.ownerName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-semibold truncate text-white">{businessSettings.ownerName}</p>
                <p className="text-[10px] text-white/40 truncate">{businessSettings.businessName}</p>
              </div>
            </div>
            <button type="button" onClick={handleSignOut} aria-label="Sign out" className="text-white/40 hover:text-white shrink-0">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Workspace Area */}
      <main className="min-w-0 flex-1 flex flex-col pt-[73px]">
        <header className="fixed inset-x-0 top-0 z-40 flex h-[73px] w-auto items-center justify-between border-b border-[#e5ddd4] bg-[#f3efe9]/95 px-4 py-4 text-[#211f1c] backdrop-blur-sm sm:px-8 lg:left-[262px]">
          <div className="flex items-center gap-3">
            {businessSettings.logoUrl ? (
              <button
                type="button"
                onClick={() => setActiveTab('Overview')}
                aria-label="Go to overview"
                className="flex min-w-0 items-center gap-2.5 text-left sm:gap-3"
              >
                <img
                  src={businessSettings.logoUrl}
                  alt={businessSettings.businessName}
                  className="h-9 sm:h-10 max-w-[120px] sm:max-w-[160px] object-contain rounded-lg bg-white p-1 border border-[#ded8cf]"
                />
                <span className="text-base sm:text-sm font-semibold tracking-[-0.02em] text-[#211f1c] inline truncate max-w-[130px] sm:max-w-none">
                  {businessSettings.businessName}
                </span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-base sm:text-sm font-semibold tracking-[-0.02em] text-[#211f1c] inline truncate max-w-[130px] sm:max-w-none">
                  {businessSettings.businessName}
                </span>
              </div>
            )}
          </div>

          {/* Action Area: Share Booking Page & Notification Bell */}
          <div className="flex items-center gap-2.5">
            {/* Share Booking Page Button & Popover */}
            <div className="relative" ref={shareRef}>
              <button
                type="button"
                onClick={() => setShareOpen(!shareOpen)}
                className={cn(
                  'relative grid size-10 place-items-center rounded-full bg-black/5 text-[#211f1c] transition-all hover:bg-black/10',
                  shareOpen && 'bg-[#d46b4f] text-white hover:bg-[#d46b4f]'
                )}
                aria-label="Share booking page"
                title="Share your booking page"
              >
                <Share2 size={17} />
              </button>

              {shareOpen && (
                <div className="absolute right-[-44px] top-12 z-30 max-h-[calc(100dvh-6rem)] w-[calc(100vw-2rem)] max-w-96 overflow-y-auto rounded-2xl border border-[#e5ddd4] bg-[#fffdf9] p-4 text-[#1e1c1a] shadow-2xl sm:right-0 sm:p-5">
                  <div className="flex items-center justify-between border-b border-[#eee7df] pb-3">
                    <div>
                      <h4 className="font-semibold text-sm">Share Booking Page</h4>
                      <p className="text-[11px] text-[#8c847c]">Send your direct booking link to clients or friends</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShareOpen(false)}
                      className="grid size-7 place-items-center rounded-full text-[#8c847c] hover:bg-[#f1ece5] transition"
                    >
                      <X size={15} />
                    </button>
                  </div>

                  {/* Copy Link Input Bar */}
                  <div className="mt-4">
                    <label className="text-[11px] font-semibold uppercase tracking-wider text-[#8c847c]">Direct Booking Link</label>
                    <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-[#ded8cf] bg-white p-1.5 pl-3">
                      <input
                        readOnly
                        value={bookingUrl || 'https://booka.app/book'}
                        className="flex-1 min-w-0 bg-transparent text-xs text-[#1e1c1a] outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleCopyBookingLink}
                        className={cn(
                          'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition shrink-0',
                          shareCopied
                            ? 'bg-[#528361] text-white'
                            : 'bg-[#1e1c1a] text-white hover:bg-[#d46b4f]'
                        )}
                      >
                        {shareCopied ? (
                          <>
                            <Check size={13} /> Copied!
                          </>
                        ) : (
                          <>
                            <Copy size={13} /> Copy
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Social Media Sharing Channels */}
                  <div className="mt-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8c847c]">Share via Social Media</p>
                    <div className="mt-2.5 grid grid-cols-4 gap-2">
                      {/* WhatsApp */}
                      <a
                        href={`https://api.whatsapp.com/send?text=${encodeURIComponent(`Book your next appointment with ${businessSettings.businessName} on Booka: ${bookingUrl || 'https://booka.app/book'}`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex flex-col items-center gap-1.5 rounded-xl border border-[#eee7df] bg-[#fbfaf7] p-2.5 text-center transition hover:border-[#25D366] hover:bg-[#25D366]/5 group"
                      >
                        <span className="grid size-9 place-items-center rounded-full bg-[#25D366] text-white shadow-sm transition group-hover:scale-110">
                          <svg className="size-4 fill-current" viewBox="0 0 24 24">
                            <path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.019 3.287l-.582 2.128 2.182-.573c.978.58 1.911.928 3.145.929 3.178 0 5.767-2.587 5.768-5.766.001-3.187-2.575-5.77-5.764-5.771zm3.392 8.244c-.144.405-.837.774-1.17.824-.299.045-.677.063-1.092-.069-.252-.08-.575-.187-.988-.365-1.739-.751-2.874-2.502-2.961-2.617-.087-.116-.708-.94-.708-1.793s.448-1.273.607-1.446c.159-.173.346-.217.462-.217l.332.006c.106.005.249-.04.39.298.144.347.491 1.2.534 1.287.043.087.072.188.014.304-.058.116-.087.188-.173.289l-.26.304c-.087.086-.177.18-.076.354.101.174.449.741.964 1.201.662.591 1.221.774 1.394.86s.275.072.376-.043c.101-.116.433-.506.549-.68.116-.173.231-.145.39-.087s1.011.477 1.184.564.289.13.332.202c.043.072.043.419-.101.824z" />
                          </svg>
                        </span>
                        <span className="text-[10px] font-semibold text-[#1e1c1a]">WhatsApp</span>
                      </a>

                      {/* X / Twitter */}
                      <a
                        href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`Book your next appointment with ${businessSettings.businessName} on Booka`)}&url=${encodeURIComponent(bookingUrl || 'https://booka.app/book')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex flex-col items-center gap-1.5 rounded-xl border border-[#eee7df] bg-[#fbfaf7] p-2.5 text-center transition hover:border-[#1e1c1a] hover:bg-black/5 group"
                      >
                        <span className="grid size-9 place-items-center rounded-full bg-black text-white shadow-sm transition group-hover:scale-110">
                          <svg className="size-3.5 fill-current" viewBox="0 0 24 24">
                            <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                          </svg>
                        </span>
                        <span className="text-[10px] font-semibold text-[#1e1c1a]">X (Twitter)</span>
                      </a>

                      {/* Facebook */}
                      <a
                        href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(bookingUrl || 'https://booka.app/book')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex flex-col items-center gap-1.5 rounded-xl border border-[#eee7df] bg-[#fbfaf7] p-2.5 text-center transition hover:border-[#1877F2] hover:bg-[#1877F2]/5 group"
                      >
                        <span className="grid size-9 place-items-center rounded-full bg-[#1877F2] text-white shadow-sm transition group-hover:scale-110">
                          <svg className="size-4 fill-current" viewBox="0 0 24 24">
                            <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
                          </svg>
                        </span>
                        <span className="text-[10px] font-semibold text-[#1e1c1a]">Facebook</span>
                      </a>

                      {/* LinkedIn */}
                      <a
                        href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(bookingUrl || 'https://booka.app/book')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex flex-col items-center gap-1.5 rounded-xl border border-[#eee7df] bg-[#fbfaf7] p-2.5 text-center transition hover:border-[#0A66C2] hover:bg-[#0A66C2]/5 group"
                      >
                        <span className="grid size-9 place-items-center rounded-full bg-[#0A66C2] text-white shadow-sm transition group-hover:scale-110">
                          <svg className="size-4 fill-current" viewBox="0 0 24 24">
                            <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z" />
                          </svg>
                        </span>
                        <span className="text-[10px] font-semibold text-[#1e1c1a]">LinkedIn</span>
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setShareOpen(false)
                setMobileMenuOpen(true)
              }}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              className="grid size-10 place-items-center rounded-full bg-black/5 text-[#211f1c] transition hover:bg-black/10 lg:hidden"
            >
              <Menu size={19} />
            </button>

            {/* Action Area: Notification Bell with animated Beep alert */}
            <div className="relative hidden lg:block" ref={notificationsRef}>
            <button
              type="button"
              onClick={() => setNotificationsOpen((open) => !open)}
              className={cn(
                'relative grid size-10 place-items-center rounded-full bg-black/5 text-[#211f1c] transition-all',
                isBeeping
                  ? 'bg-[#d46b4f] scale-110 shadow-[0_0_20px_rgba(212,107,79,0.8)] animate-bounce'
                  : 'hover:bg-white/20'
              )}
              aria-label="Open notifications"
            >
              <Bell size={18} className={isBeeping ? 'animate-wiggle' : ''} />
              {unreadNotifsCount > 0 && (
                <span className="absolute right-2 top-2 size-2 rounded-full bg-[#d46b4f] ring-2 ring-[#f3efe9] animate-pulse" />
              )}
            </button>

            {notificationsOpen && (
              <div className="absolute right-0 top-12 z-30 w-84 rounded-2xl border border-[#e5ddd4] bg-[#fffdf9] p-4 text-[#1e1c1a] shadow-xl">
                <div className="flex items-center justify-between border-b border-[#eee7df] pb-3">
                  <p className="font-semibold text-sm">Notifications Feed</p>
                  <span className="rounded-full bg-[#f0ded4] px-2 py-0.5 text-[10px] font-semibold text-[#9e503b]">
                    {notifications.length} alerts
                  </span>
                </div>
                <div className="mt-3 flex flex-col gap-2.5 max-h-72 overflow-y-auto">
                  {notifications.map((notif) => (
                    <button
                      key={notif.id}
                      type="button"
                      onClick={() => void handleNotificationClick(notif)}
                      aria-label={`${notif.title}, ${notif.read ? 'read' : 'unread'}`}
                      className={cn(
                        'flex w-full gap-3 rounded-xl p-3 text-left transition hover:bg-[#efe4dc]',
                        notif.read ? 'bg-[#fbf8f4]' : 'bg-[#f7eee8]'
                      )}
                    >
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#d46b4f] text-white">
                        <CalendarDays size={14} />
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between">
                          <p className={cn('text-xs font-semibold', notif.read ? 'text-[#756f69]' : 'text-[#1e1c1a]')}>
                            {notif.title}
                          </p>
                          <span className="text-[10px] text-[#8c847c]">{notif.time}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-4 text-[#756f69]">{notif.message}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

        {/* Workspace Body Content */}
        <div className="flex-1 px-5 py-6 pb-24 md:px-8 md:py-8 md:pb-24 lg:pb-8 xl:px-12">
          {needsSubscriptionPayment && (
            <section
              role="region"
              aria-label="Monthly subscription activation"
              className="mb-6 flex flex-col gap-4 rounded-2xl border border-[#e6c6a5] bg-[#fff7ed] p-5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <h2 className="text-sm font-semibold text-[#6e421b]">Pay to activate your booking page</h2>
                <p className="mt-1 text-xs leading-5 text-[#805c38]">
                  Your monthly plan is selected. Your booking page will go live after Booka verifies your subscription payment.
                </p>
              </div>
              <button
                type="button"
                disabled={isStartingSubscription}
                onClick={() => void handleStartSubscription()}
                className="inline-flex shrink-0 items-center justify-center rounded-full bg-[#1e1c1a] px-5 py-3 text-xs font-semibold text-white transition hover:bg-[#d46b4f] disabled:cursor-wait disabled:opacity-50"
              >
                {isStartingSubscription ? 'Opening Paystack…' : 'Pay monthly subscription'}
              </button>
            </section>
          )}
          {/* ============================================================== */}
          {/* TAB 1: OVERVIEW PAGE (CONTAINS TIME GREETING ONLY HERE)         */}
          {/* ============================================================== */}
          {activeTab === 'Overview' && (
            <div className="space-y-6">
              {/* TIME GREETING SECTION: ONLY VISIBLE ON OVERVIEW */}
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#ded8cf]/60 pb-4">
                <div>
                  <p className="eyebrow text-[#d46b4f]">{formattedDate}</p>
                  <h1 className="mt-1 text-3xl font-medium tracking-[-.06em] text-[#1e1c1a]">
                    {timeGreeting}, {businessSettings.ownerName.split(' ')[0]}.
                  </h1>
                </div>
                <span className="rounded-full bg-[#e6f1e8] px-3 py-1 text-xs font-semibold text-[#4e7d5d]">
                  All systems healthy
                </span>
              </div>

              {/* KPI Stat Cards */}
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-[22px] border border-[#e4ddd5] bg-[#fffdf9] p-5 shadow-sm">
                  <p className="text-xs text-[#8c847c]">Net revenue</p>
                  <p className="mt-2 text-3xl font-medium tracking-[-.06em]">₦{totalRevenue.toLocaleString()}</p>
                  <p className="mt-2 text-xs text-[#8c847c]">From your bookings</p>
                </div>
                <div className="rounded-[22px] border border-[#e4ddd5] bg-[#fffdf9] p-5 shadow-sm">
                  <p className="text-xs text-[#8c847c]">Total bookings</p>
                  <p className="mt-2 text-3xl font-medium tracking-[-.06em]">{appointments.length}</p>
                  <p className="mt-2 text-xs text-[#8c847c]">All bookings</p>
                </div>
                <div className="rounded-[22px] border border-[#e4ddd5] bg-[#fffdf9] p-5 shadow-sm">
                  <p className="text-xs text-[#8c847c]">Returning clients</p>
                  <p className="mt-2 text-3xl font-medium tracking-[-.06em]">{returningClientsPercent}%</p>
                  <p className="mt-2 text-xs text-[#8c847c]">Clients with multiple bookings</p>
                </div>
                <div className="rounded-[22px] border border-[#e4ddd5] bg-[#fffdf9] p-5 shadow-sm">
                  <p className="text-xs text-[#8c847c]">Open slots</p>
                  <p className="mt-2 text-3xl font-medium tracking-[-.06em]">0</p>
                  <p className="mt-2 text-xs text-[#8c847c]">Availability not configured</p>
                </div>
              </div>

              {/* Today's Schedule & Revenue Mix */}
              <div className="grid min-w-0 gap-5 xl:grid-cols-[1.35fr_.65fr]">
                {/* Today's Schedule */}
                <div className="min-w-0 rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-4 shadow-sm sm:p-6 md:p-7">
                  <div className="flex flex-col sm:flex-row items-start justify-between gap-3">
                    <div>
                      <p className="eyebrow">Operations / Today</p>
                      <h2 className="mt-1.5 text-2xl font-semibold tracking-[-.05em]">Today&apos;s schedule</h2>
                      <p className="mt-0.5 text-xs text-[#8b8178]">
                        {appointments.length} appointments · {paidCount} paid, {confirmedCount} confirmed
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('Appointments')}
                      className="rounded-full border border-[#ded5cc] px-3.5 py-1.5 text-xs font-semibold text-[#1e1c1a] transition hover:bg-[#f7f2eb]"
                    >
                      View all
                    </button>
                  </div>

                  <div className="mt-6 grid gap-3">
                    {appointments.slice(0, 4).map((apt) => (
                      <div
                        key={apt.id}
                        className="flex min-w-0 flex-wrap items-center gap-3 rounded-2xl border border-[#eee7df] bg-[#fffdf9] p-3 transition hover:border-[#caa08f] sm:flex-nowrap sm:gap-4 sm:p-3.5"
                      >
                        <span className="w-12 shrink-0 font-mono text-xs font-medium text-[#998f85]">{apt.time}</span>
                        <div className="grid size-10 shrink-0 place-items-center rounded-full bg-[#f0ded4] text-xs font-semibold text-[#9e503b]">
                          {apt.clientName.split(' ').map((p) => p[0]).join('')}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">{apt.clientName}</p>
                          <p className="truncate text-xs text-[#998f85]">{apt.serviceName}</p>
                        </div>
                        <div className="ml-auto shrink-0 text-right">
                          <p className="text-sm font-semibold">₦{apt.amount.toLocaleString()}</p>
                          <span
                            className={cn(
                              'mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                              apt.status === 'Half Paid' && 'bg-[#fff0d7] text-[#a47328]',
                              apt.status === 'Fully Paid' && 'bg-[#e7f2ea] text-[#528361]',
                              apt.status === 'Paid' && 'bg-[#e7f2ea] text-[#528361]',
                              apt.status === 'Confirmed' && 'bg-[#e7f2ea] text-[#528361]',
                              apt.status === 'Pending' && 'bg-[#fff0d7] text-[#a47328]',
                              apt.status === 'Archived' && 'bg-[#eee7df] text-[#756f69]',
                              apt.status === 'Rejected' && 'bg-[#ffe7df] text-[#d46b4f]',
                              apt.status === 'Cancelled' && 'bg-[#eee7df] text-[#756f69]'
                            )}
                          >
                            {apt.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Revenue Mix */}
                <div className="min-w-0 rounded-[28px] bg-[#211f1c] p-4 text-white sm:p-6 md:p-7">
                  <div className="flex items-start justify-between gap-3">
                    <p className="eyebrow mt-1 text-[#efb49f]">Revenue mix</p>
                    <div className="flex rounded-full bg-white/10 p-1 text-[10px] font-semibold">
                      {([7, 30, 90] as const).map((days) => (
                        <button
                          key={days}
                          type="button"
                          onClick={() => setRevenueRange(days)}
                          className={cn(
                            'rounded-full px-2.5 py-1.5 transition',
                            revenueRange === days ? 'bg-white text-[#211f1c]' : 'text-white/65 hover:text-white'
                          )}
                          aria-pressed={revenueRange === days}
                        >
                          {days} days
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="mt-6 break-words text-3xl font-medium tracking-[-.07em] sm:text-4xl">₦{revenueForRange.toLocaleString()}</p>
                  <p className="mt-1 text-sm text-white/45">total collected this period</p>

                  <div className="mt-8 space-y-5">
                    {revenueMix.length > 0 ? revenueMix.map((item) => (
                      <div key={item.label}>
                        <div className="flex justify-between text-xs">
                          <span className="text-white/65">{item.label}</span>
                          <span className="font-semibold text-[#efb49f]">{item.value}</span>
                        </div>
                        <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                          <div className={`h-full rounded-full ${item.color}`} style={{ width: item.value }} />
                        </div>
                      </div>
                    )) : (
                      <p className="text-xs text-white/45">No revenue in the selected period</p>
                    )}
                  </div>

                </div>
              </div>

              {/* Appointment activity */}
              <UsageChart appointments={appointments} />
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 2: APPOINTMENTS PAGE WITH THREE-DOT ACTION DROPDOWN         */}
          {/* ============================================================== */}
          {activeTab === 'Appointments' && (
            <div className="space-y-6">
              {/* Sub-tab selector: Management | Calendar */}
              <div className="grid w-full grid-cols-2 gap-1 rounded-2xl border border-[#e5ddd4] bg-[#fffdf9] p-1.5 shadow-sm sm:w-fit">
                <button
                  type="button"
                  onClick={() => setAptSubTab('management')}
                  className={cn(
                    'flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-[10px] font-semibold transition sm:gap-2 sm:px-5 sm:text-xs',
                    aptSubTab === 'management'
                      ? 'bg-[#1e1c1a] text-white shadow-sm'
                      : 'text-[#8c847c] hover:text-[#1e1c1a] hover:bg-[#f1ece5]'
                  )}
                >
                  <CalendarDays size={14} /> Appointments Management
                </button>
                <button
                  type="button"
                  onClick={() => setAptSubTab('calendar')}
                  className={cn(
                    'flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-[10px] font-semibold transition sm:gap-2 sm:px-5 sm:text-xs',
                    aptSubTab === 'calendar'
                      ? 'bg-[#1e1c1a] text-white shadow-sm'
                      : 'text-[#8c847c] hover:text-[#1e1c1a] hover:bg-[#f1ece5]'
                  )}
                >
                  <BarChart3 size={14} /> Booking Calendar
                </button>
              </div>

              {/* ──── SUB-TAB 1: APPOINTMENTS MANAGEMENT TABLE ──── */}
              {aptSubTab === 'management' && (
              <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 md:p-8 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#eee7df] pb-6">
                  <div>
                    <h2 className="text-2xl font-semibold tracking-[-.04em]">Appointments Management</h2>
                    <p className="mt-1 text-xs text-[#8c847c]">
                      Track live bookings. Changes persist automatically.
                    </p>
                  </div>
                </div>

                {/* Search & Filter Toolbar */}
                <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
                  <div className="relative flex-1 min-w-[240px] max-w-md">
                    <Search className="absolute left-3.5 top-3 text-[#8c847c]" size={16} />
                    <input
                      value={aptSearch}
                      onChange={(e) => setAptSearch(e.target.value)}
                      placeholder="Search by client or service..."
                      className="w-full rounded-full border border-[#ded8cf] bg-white py-2.5 pl-10 pr-4 text-xs outline-none focus:border-[#d46b4f]"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      value={aptDayRange}
                      onChange={(event) => setAptDayRange(event.target.value as 'All' | '7' | '30' | '90')}
                      aria-label="Filter appointments by days"
                      className="rounded-full border border-[#ded8cf] bg-white px-3 py-2.5 text-xs font-semibold text-[#756f69] outline-none focus:border-[#d46b4f]"
                    >
                      <option value="All">All days</option>
                      <option value="7">Last 7 days</option>
                      <option value="30">Last 30 days</option>
                      <option value="90">Last 90 days</option>
                    </select>
                    <div className="relative" ref={aptFilterRef}>
                      <button
                        type="button"
                        onClick={() => setAptFilterMenuOpen(!aptFilterMenuOpen)}
                        aria-label={`Filter appointments by status: ${aptFilter}`}
                        aria-expanded={aptFilterMenuOpen}
                        className="grid size-10 place-items-center rounded-full border border-[#ded8cf] bg-white text-[#756f69] transition hover:bg-[#f1ece5]"
                      >
                        <MoreVertical size={16} />
                      </button>
                      {aptFilterMenuOpen && (
                        <div className="absolute right-0 top-full z-30 mt-2 w-40 rounded-2xl border border-[#e5ddd4] bg-white p-1.5 shadow-xl">
                          {(['Half Paid', 'Fully Paid', 'Archived', 'Confirmed'] as const).map((filter) => (
                            <button
                              key={filter}
                              type="button"
                              onClick={() => {
                                setAptFilter((current) => current === filter ? 'All' : filter)
                                setAptFilterMenuOpen(false)
                              }}
                              className={cn(
                                'w-full rounded-xl px-3 py-2 text-left text-xs font-semibold transition hover:bg-[#f1ece5]',
                                aptFilter === filter ? 'text-[#1e1c1a]' : 'text-[#756f69]'
                              )}
                            >
                              {filter}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Appointments Table */}
                <div className="mt-6 min-w-0 max-w-full overflow-x-auto">
                  <table className="w-full min-w-[680px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#eee7df] text-[11px] font-bold uppercase tracking-wider text-[#8c847c]">
                        <th className="pb-3 pl-2">Time</th>
                        <th className="pb-3">Client</th>
                        <th className="pb-3">Service</th>
                        <th className="pb-3">Amount</th>
                        <th className="pb-3">Status</th>
                        <th className="pb-3 pr-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eee7df]">
                      {filteredAppointments.map((apt) => (
                        <tr key={apt.id} className="transition hover:bg-[#fbfaf7]">
                          <td className="py-4 pl-2 font-mono text-xs font-medium text-[#756f69]">{apt.time}</td>
                          <td className="py-4">
                            <div className="flex items-center gap-3">
                              <div className="grid size-9 place-items-center rounded-full bg-[#f0ded4] text-xs font-semibold text-[#9e503b]">
                                {apt.clientName.split(' ').map((p) => p[0]).join('')}
                              </div>
                              <div>
                                <p className="font-semibold text-xs text-[#1e1c1a]">{apt.clientName}</p>
                                <p className="text-[11px] text-[#8c847c]">{apt.clientPhone || '+234 800 000 0000'}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-4 text-xs font-medium text-[#756f69]">{apt.serviceName}</td>
                          <td className="py-4 font-semibold text-xs text-[#1e1c1a]">₦{apt.amount.toLocaleString()}</td>
                          <td className="py-4">
                            <span
                              className={cn(
                                'inline-block rounded-full px-2.5 py-1 text-[10px] font-bold uppercase',
                                apt.status === 'Half Paid' && 'bg-[#fff0d7] text-[#a47328]',
                                apt.status === 'Fully Paid' && 'bg-[#e7f2ea] text-[#528361]',
                                apt.status === 'Paid' && 'bg-[#e7f2ea] text-[#528361]',
                                apt.status === 'Confirmed' && 'bg-[#e7f2ea] text-[#528361]',
                                apt.status === 'Pending' && 'bg-[#fff0d7] text-[#a47328]',
                                apt.status === 'Archived' && 'bg-[#eee7df] text-[#756f69]',
                                apt.status === 'Rejected' && 'bg-[#ffe7df] text-[#d46b4f]',
                                apt.status === 'Cancelled' && 'bg-[#eee7df] text-[#756f69]'
                              )}
                            >
                              {apt.status}
                            </span>
                          </td>
                          <td className="py-4 pr-2 text-right relative">
                            {/* THREE-DOT ACTIONS TRIGGER WITH REQUESTED 4 OPTIONS */}
                            <div className="inline-block text-left" ref={openActionDropdownId === apt.id ? dropdownRef : undefined}>
                              <button
                                ref={openActionDropdownId === apt.id ? dropdownTriggerRef : undefined}
                                type="button"
                                onClick={() =>
                                  setOpenActionDropdownId(openActionDropdownId === apt.id ? null : apt.id)
                                }
                                aria-label="Appointment action menu"
                                className="grid size-8 place-items-center rounded-full border border-transparent hover:border-[#ded8cf] hover:bg-white text-[#756f69] transition"
                              >
                                <MoreVertical size={16} />
                              </button>

                              {openActionDropdownId === apt.id &&
                                actionDropdownPosition &&
                                typeof document !== 'undefined' &&
                                createPortal(
                                  <div
                                    ref={dropdownMenuRef}
                                    style={{
                                      position: 'fixed',
                                      top: actionDropdownPosition.top,
                                      right: actionDropdownPosition.right,
                                    }}
                                    className="z-[1000] w-40 rounded-2xl border border-[#e5ddd4] bg-white p-1.5 shadow-xl"
                                  >
                                    {/* 1. Half Paid */}
                                    <button
                                      type="button"
                                      onClick={() => void updateAppointmentStatusAction(apt.id, 'Half Paid')}
                                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#a47328] hover:bg-[#fff0d7] transition"
                                    >
                                      <CheckCircle2 size={14} /> Half Paid
                                    </button>

                                    {/* 2. Fully Paid */}
                                    <button
                                      type="button"
                                      onClick={() => void updateAppointmentStatusAction(apt.id, 'Fully Paid')}
                                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#528361] hover:bg-[#e7f2ea] transition"
                                    >
                                      <CheckCircle2 size={14} /> Fully Paid
                                    </button>

                                    {/* 3. Permanent delete */}
                                    <button
                                      type="button"
                                      onClick={() => void updateAppointmentStatusAction(apt.id, 'Archived')}
                                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#c0593c] hover:bg-[#ffe7df] transition"
                                    >
                                      <Archive size={14} /> Archived
                                    </button>

                                    {/* 4. Confirmed */}
                                    <button
                                      type="button"
                                      onClick={() => void updateAppointmentStatusAction(apt.id, 'Confirmed')}
                                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#528361] hover:bg-[#e7f2ea] transition"
                                    >
                                      <CheckCircle2 size={14} /> Confirmed
                                    </button>

                                    {apt.status !== 'Cancelled' && (
                                      <button
                                        type="button"
                                        onClick={() => void updateAppointmentStatusAction(apt.id, 'Cancelled')}
                                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#c0593c] hover:bg-[#ffe7df] transition"
                                      >
                                        <X size={14} /> Cancel booking
                                      </button>
                                    )}

                                  </div>,
                                  document.body
                                )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              )}

              {/* ──── SUB-TAB 2: DYNAMIC BOOKING CALENDAR ──── */}
              {aptSubTab === 'calendar' && (
              <div className="overflow-hidden rounded-[30px] border border-[#e5ddd4] bg-[#fffdf9] shadow-[0_24px_70px_rgba(54,41,31,.08)]">
                <div className="relative isolate overflow-hidden bg-gradient-to-br from-[#211f1c] via-[#30251f] to-[#633d30] px-5 py-6 text-white sm:px-8 sm:py-8">
                  <div aria-hidden="true" className="absolute -right-10 -top-24 -z-10 size-64 rounded-full bg-[#d46b4f]/25 blur-3xl" />
                  <div aria-hidden="true" className="absolute -bottom-28 right-1/3 -z-10 size-56 rounded-full bg-[#efb49f]/10 blur-3xl" />
                  <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                      <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[.18em] text-[#efb49f]">
                        <CalendarDays size={13} /> Your schedule
                      </span>
                      <h2 className="mt-4 text-3xl font-medium tracking-[-.06em] sm:text-4xl">Booking Calendar</h2>
                      <p className="mt-2 max-w-md text-xs leading-5 text-white/60 sm:text-sm">
                        A clear view of your bookings, all month long.
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[.07] p-2 sm:min-w-[290px]">
                      <button
                        type="button"
                        onClick={() => navigateMonth(-1)}
                        className="grid size-10 shrink-0 place-items-center rounded-xl text-white/70 transition hover:bg-white/10 hover:text-white"
                        aria-label="Previous month"
                      >
                        <ChevronLeft size={18} />
                      </button>
                      <span className="min-w-0 flex-1 text-center text-sm font-semibold sm:text-base">
                        {calendarMonthName} {calendarYear}
                      </span>
                      <button
                        type="button"
                        onClick={() => navigateMonth(1)}
                        className="grid size-10 shrink-0 place-items-center rounded-xl text-white/70 transition hover:bg-white/10 hover:text-white"
                        aria-label="Next month"
                      >
                        <ChevronRight size={18} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCalendarDate(new Date())
                          setSelectedCalDay(null)
                        }}
                        className="shrink-0 rounded-xl bg-[#d46b4f] px-3.5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#e17c5e]"
                      >
                        Today
                      </button>
                    </div>
                  </div>

                  <div className="mt-6 flex flex-wrap gap-2">
                    <div className="min-w-[132px] rounded-2xl border border-white/10 bg-white/[.07] px-4 py-3">
                      <p className="text-2xl font-semibold tracking-tight">{monthlyAppointmentCount}</p>
                      <p className="mt-0.5 text-[10px] font-medium text-white/55">Bookings this month</p>
                    </div>
                    <div className="min-w-[132px] rounded-2xl border border-white/10 bg-white/[.07] px-4 py-3">
                      <p className="text-2xl font-semibold tracking-tight">{bookedDayCount}</p>
                      <p className="mt-0.5 text-[10px] font-medium text-white/55">Days with bookings</p>
                    </div>
                  </div>
                </div>

                <div className="grid gap-5 p-3 sm:p-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(280px,.8fr)] lg:gap-6 lg:p-7">
                  <div className="min-w-0 rounded-[24px] border border-[#eee7df] bg-white p-3 sm:p-5">
                    <div className="grid grid-cols-7 gap-1 text-center text-[9px] font-bold uppercase tracking-[.14em] text-[#a39a91] sm:gap-2 sm:text-[10px]">
                      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((weekday) => (
                        <div key={weekday} className="py-2.5">{weekday}</div>
                      ))}
                    </div>

                    <div className="grid grid-cols-7 gap-1 sm:gap-2">
                      {Array.from({ length: firstDayOfWeek }).map((_, index) => (
                        <div key={`empty-${index}`} className="aspect-square" aria-hidden="true" />
                      ))}

                      {Array.from({ length: daysInMonth }).map((_, index) => {
                        const day = index + 1
                        const dayAppointments = appointmentsByDay[day] || []
                        const isToday =
                          day === new Date().getDate() &&
                          calendarMonth === new Date().getMonth() &&
                          calendarYear === new Date().getFullYear()
                        const isSelected = selectedCalDay === day
                        const hasBookings = dayAppointments.length > 0

                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => setSelectedCalDay(isSelected ? null : day)}
                            aria-pressed={isSelected}
                            aria-label={`${calendarMonthName} ${day}${hasBookings ? `, ${dayAppointments.length} booking${dayAppointments.length === 1 ? '' : 's'}` : ', no bookings'}`}
                            className={cn(
                              'group relative flex aspect-square min-w-0 flex-col items-center justify-center gap-1 rounded-xl border text-xs transition-all sm:gap-1.5 sm:rounded-2xl',
                              isSelected
                                ? 'border-[#d46b4f] bg-[#d46b4f] text-white shadow-[0_8px_20px_rgba(212,107,79,.28)]'
                                : isToday
                                  ? 'border-[#d46b4f]/30 bg-[#fff6f2] text-[#d46b4f] hover:border-[#d46b4f]'
                                  : hasBookings
                                    ? 'border-[#eee7df] bg-[#fbfaf7] text-[#1e1c1a] hover:border-[#d46b4f]/50 hover:bg-[#fff8f5]'
                                    : 'border-transparent text-[#5e5852] hover:border-[#eee7df] hover:bg-[#fbfaf7]'
                            )}
                          >
                            {isToday && (
                              <span className={cn(
                                'absolute right-1.5 top-1.5 size-1.5 rounded-full sm:right-2 sm:top-2',
                                isSelected ? 'bg-white/80' : 'bg-[#d46b4f]'
                              )} />
                            )}
                            <span className="text-sm font-semibold sm:text-base">{day}</span>
                            {hasBookings ? (
                              <span className={cn(
                                'rounded-full px-1.5 py-0.5 text-[8px] font-bold leading-none sm:px-2 sm:text-[9px]',
                                isSelected ? 'bg-white/20 text-white' : 'bg-[#e7f2ea] text-[#528361]'
                              )}>
                                {dayAppointments.length} <span className="hidden sm:inline">booked</span>
                              </span>
                            ) : (
                              <span className="h-3 text-[8px] leading-3 text-transparent" aria-hidden="true">—</span>
                            )}
                          </button>
                        )
                      })}
                    </div>

                    <div className="mt-5 flex flex-wrap gap-x-4 gap-y-2 border-t border-[#eee7df] pt-4 text-[10px] text-[#756f69]">
                      <div className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[#528361]" /> Has bookings</div>
                      <div className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[#d46b4f]" /> Today</div>
                    </div>
                  </div>

                  <aside className="flex min-h-[300px] flex-col overflow-hidden rounded-[24px] border border-[#eee7df] bg-[#fbfaf7]">
                    {selectedCalDay !== null ? (
                      <>
                        <div className="flex items-start justify-between gap-3 bg-[#f1e8e1] px-5 py-5 sm:px-6">
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-[.17em] text-[#a16a55]">
                              {new Date(calendarYear, calendarMonth, selectedCalDay).toLocaleDateString('en-US', { weekday: 'long' })}
                            </p>
                            <p className="mt-1 text-2xl font-semibold tracking-[-.05em] text-[#27221f]">
                              {calendarMonthName} {selectedCalDay}
                            </p>
                            <p className="mt-1 text-xs text-[#8c756a]">
                              {selectedDayAppointments.length === 0
                                ? 'A little breathing room in your day'
                                : `${selectedDayAppointments.length} appointment${selectedDayAppointments.length === 1 ? '' : 's'} on your schedule`}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedCalDay(null)}
                            aria-label="Close selected day"
                            className="grid size-8 shrink-0 place-items-center rounded-full bg-white/70 text-[#8c7569] transition hover:bg-white hover:text-[#1e1c1a]"
                          >
                            <X size={15} />
                          </button>
                        </div>

                        {selectedDayAppointments.length > 0 ? (
                          <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
                            {selectedDayAppointments.map((appointment) => (
                              <div
                                key={appointment.id}
                                className="rounded-2xl border border-[#eee7df] bg-white p-4 transition hover:border-[#d9c2b6] hover:shadow-sm"
                              >
                                <div className="flex items-start gap-3">
                                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#f8eee9] text-xs font-bold text-[#a4553f]">
                                    {appointment.clientName.split(' ').map((part) => part[0]).join('')}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-semibold text-[#292521]">{appointment.clientName}</p>
                                    <p className="mt-0.5 truncate text-xs text-[#8c847c]">{appointment.serviceName}</p>
                                  </div>
                                </div>
                                <div className="mt-4 flex items-center justify-between border-t border-[#f1ece5] pt-3">
                                  <span className="flex items-center gap-1.5 text-xs font-medium text-[#756f69]">
                                    <Clock size={13} className="text-[#d46b4f]" /> {appointment.time}
                                  </span>
                                  <span className="text-xs font-semibold text-[#292521]">₦{appointment.amount.toLocaleString()}</span>
                                </div>
                                <span
                                  className={cn(
                                    'mt-3 inline-flex rounded-full px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider',
                                    appointment.status === 'Half Paid' && 'bg-[#fff0d7] text-[#a47328]',
                                    appointment.status === 'Fully Paid' && 'bg-[#e7f2ea] text-[#528361]',
                                    appointment.status === 'Paid' && 'bg-[#e7f2ea] text-[#528361]',
                                    appointment.status === 'Confirmed' && 'bg-[#e7f2ea] text-[#528361]',
                                    appointment.status === 'Pending' && 'bg-[#fff0d7] text-[#a47328]',
                                    appointment.status === 'Archived' && 'bg-[#eee7df] text-[#756f69]',
                                    appointment.status === 'Rejected' && 'bg-[#ffe7df] text-[#d46b4f]',
                                    appointment.status === 'Cancelled' && 'bg-[#eee7df] text-[#756f69]'
                                  )}
                                >
                                  {appointment.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
                            <span className="grid size-14 place-items-center rounded-2xl bg-white text-[#c18a72] shadow-sm">
                              <CalendarDays size={23} />
                            </span>
                            <p className="mt-4 text-sm font-semibold text-[#4c443e]">No bookings yet</p>
                            <p className="mt-1 max-w-[220px] text-xs leading-5 text-[#968b82]">
                              This day is open. Your appointments will appear here as they come in.
                            </p>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex flex-1 flex-col justify-between p-5 sm:p-6">
                        <div>
                          <span className="grid size-12 place-items-center rounded-2xl bg-[#f1e8e1] text-[#b66b50]">
                            <CalendarDays size={21} />
                          </span>
                          <p className="mt-5 text-[10px] font-bold uppercase tracking-[.17em] text-[#b16e55]">Day planner</p>
                          <h3 className="mt-2 text-xl font-semibold tracking-[-.04em] text-[#292521]">Your next detail is one tap away.</h3>
                          <p className="mt-2 text-xs leading-5 text-[#8c847c]">
                            Select any date to see who is coming in, what they booked, and when they arrive.
                          </p>
                        </div>
                        <div className="mt-6 rounded-2xl border border-[#eee7df] bg-white p-4">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#a39a91]">This month</p>
                          <p className="mt-1 text-2xl font-semibold tracking-tight text-[#292521]">{monthlyAppointmentCount} <span className="text-sm font-medium text-[#8c847c]">bookings</span></p>
                          <p className="mt-1 text-xs text-[#8c847c]">Across {bookedDayCount} {bookedDayCount === 1 ? 'day' : 'days'}</p>
                        </div>
                      </div>
                    )}
                  </aside>
                </div>
              </div>
              )}
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB: SERVICES MANAGEMENT & CUSTOM SERVICE CREATION             */}
          {/* ============================================================== */}
          {activeTab === 'Services' && (
            <div className="space-y-6">
              <ServicesPanel
                services={services}
                businessId={businessId}
                onAddService={handleStartAddingService}
                onAddCustomService={handleStartAddingCustomService}
                onEditService={handleEditService}
                onDeleteService={handleDeleteService}
                onUpdateServiceActive={updateServiceActive}
                onUpdateAddons={updateServiceAddons}
                onError={setPageError}
              />

              {/* Add or edit service modal */}
              {showAddServiceModal && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
                  onClick={(event) => {
                    if (event.target === event.currentTarget) {
                      setShowAddServiceModal(false)
                      setEditingServiceId(null)
                    }
                  }}
                >
                  <div className="w-full max-w-md rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 shadow-2xl">
                    <div className="flex items-center justify-between border-b border-[#eee7df] pb-3">
                      <div>
                        <h3 className="text-xl font-semibold tracking-[-.04em]">
                          {editingServiceId ? 'Edit category' : 'Add category'}
                        </h3>
                        <p className="text-xs text-[#8c847c]">Categories group the bookable items you add below.</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddServiceModal(false)
                          setEditingServiceId(null)
                        }}
                        className="rounded-full p-1.5 text-[#8c847c] hover:bg-[#f1ece5]"
                      >
                        <X size={18} />
                      </button>
                    </div>

                    <form onSubmit={handleAddService} className="mt-5 flex flex-col gap-4">
                      <label className="field">
                        Category name
                        <input
                          required
                          value={newSvcName}
                          maxLength={80}
                          onChange={(event) => setNewSvcName(event.target.value)}
                          readOnly={newSvcCategory !== 'general'}
                          placeholder={newSvcCategory === 'general' ? 'e.g. Nail care' : undefined}
                          className={newSvcCategory === 'general'
                            ? 'bg-white'
                            : 'cursor-not-allowed bg-[#f8f5f0]'}
                        />
                      </label>

                      <label className="field">
                        Category type
                        <input
                          readOnly
                          value={
                            newSvcCategory === 'barbing' ? 'Barbing'
                              : newSvcCategory === 'spa' ? 'Spa'
                                : newSvcCategory === 'general' ? 'Custom service'
                                  : 'Hair dressing'
                          }
                          className="cursor-not-allowed bg-[#f8f5f0]"
                        />
                      </label>

                      <label className="field">
                        Short description / detail
                        <input
                          value={newSvcDetail}
                          onChange={(e) => setNewSvcDetail(e.target.value)}
                          placeholder="e.g. Precision shaping, razor line & scented towel treatment"
                        />
                      </label>

                      <div className="mt-4 flex gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddServiceModal(false)
                            setEditingServiceId(null)
                          }}
                          className="flex-1 rounded-full border border-[#ded8cf] py-3 text-sm font-semibold text-[#1e1c1a] hover:bg-[#f8f5f0]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="flex-1 rounded-full bg-[#1e1c1a] py-3 text-sm font-semibold text-white transition hover:bg-[#d46b4f]"
                        >
                          {editingServiceId ? 'Save category' : 'Save category'}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'Payments' && (
            <PaymentsPanel
              appointments={appointments}
              onReportIssue={(appointment) => setReportIssueTarget({ category: 'payment', appointment })}
            />
          )}

          {/* ============================================================== */}
          {/* TAB 3: CLIENTS DIRECTORY                                       */}
          {/* ============================================================== */}
          {activeTab === 'Clients' && (
            <div className="space-y-6">
              <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 md:p-8 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#eee7df] pb-6">
                  <div>
                    <h2 className="text-2xl font-semibold tracking-[-.04em]">Client Directory</h2>
                    <p className="mt-1 text-xs text-[#8c847c]">
                      Detailed history, total visits, and contact information for your client base.
                    </p>
                  </div>
                  <div className="relative min-w-[240px]">
                    <Search className="absolute left-3.5 top-2.5 text-[#8c847c]" size={15} />
                    <input
                      value={clientSearch}
                      onChange={(e) => setClientSearch(e.target.value)}
                      placeholder="Search clients..."
                      className="w-full rounded-full border border-[#ded8cf] bg-white py-2 pl-9 pr-4 text-xs outline-none focus:border-[#d46b4f]"
                    />
                  </div>
                </div>

                {/* Clients Grid Cards */}
                <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredClients.map((cli) => (
                    <div
                      key={cli.id}
                      className="rounded-[22px] border border-[#e4ddd5] bg-[#fffdf9] p-5 shadow-sm transition hover:shadow-md"
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-3">
                          <div className="grid size-11 place-items-center rounded-2xl bg-[#eee7ff] text-xs font-bold text-[#7253cb]">
                            {cli.name.split(' ').map((p) => p[0]).join('')}
                          </div>
                          <div>
                            <h3 className="font-semibold text-sm">{cli.name}</h3>
                            <span
                              className={cn(
                                'inline-block rounded-full px-2 py-0.5 text-[9px] font-bold uppercase mt-0.5',
                                cli.status === 'VIP' && 'bg-[#f3e7df] text-[#d46b4f]',
                                cli.status === 'Regular' && 'bg-[#e7f2ea] text-[#528361]',
                                cli.status === 'New' && 'bg-[#fff0d7] text-[#a47328]'
                              )}
                            >
                              {cli.status}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-5 space-y-1.5 text-xs text-[#756f69]">
                        <p className="flex items-center gap-2">
                          <Phone size={13} className="text-[#8c847c]" /> {cli.phone}
                        </p>
                        <p className="flex items-center gap-2">
                          <Mail size={13} className="text-[#8c847c]" /> {cli.email}
                        </p>
                      </div>

                      <div className="mt-5 flex items-center justify-between border-t border-[#eee7df] pt-3 text-xs">
                        <div>
                          <p className="text-[10px] uppercase text-[#8c847c]">Bookings</p>
                          <p className="font-semibold text-sm">{cli.totalBookings} visits</p>
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] uppercase text-[#8c847c]">Total Spent</p>
                          <p className="font-semibold text-sm text-[#528361]">₦{cli.totalSpent.toLocaleString()}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 4: ANALYTICS                                               */}
          {/* ============================================================== */}
          {activeTab === 'Analytics' && (
            <div className="space-y-6">
              <section className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-5 shadow-sm sm:p-6 md:p-8">
                <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <p className="eyebrow text-[#d46b4f]">Business performance</p>
                    <h1 className="mt-2 text-3xl font-semibold tracking-[-.05em]">Analytics</h1>
                    <p className="mt-2 max-w-2xl text-sm leading-6 text-[#8c847c]">
                      Review booking activity, verified payments, service demand, and customer retention.
                    </p>
                  </div>
                  <div
                    className="flex w-fit max-w-full flex-wrap rounded-full border border-[#e5ddd4] bg-[#f7f2eb] p-1 text-xs font-semibold"
                    role="group"
                    aria-label="Analytics booking date range"
                  >
                    {([
                      ['7', '7 days'],
                      ['30', '30 days'],
                      ['90', '90 days'],
                      ['all', 'All time'],
                    ] as const).map(([range, label]) => (
                      <button
                        key={range}
                        type="button"
                        onClick={() => setAnalyticsRange(range)}
                        aria-pressed={analyticsRange === range}
                        className={cn(
                          'rounded-full px-3 py-2 transition',
                          analyticsRange === range
                            ? 'bg-[#211f1c] text-white shadow-sm'
                            : 'text-[#756f69] hover:text-[#211f1c]'
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="mt-4 text-[11px] text-[#8c847c]">
                  Summary and service demand use booking creation date in Lagos time. The activity chart has its own range; customer retention is all-time.
                </p>

                <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <article className="rounded-2xl border border-[#f0d7cc] bg-[#fff5f0] p-5">
                    <p className="text-xs font-medium text-[#9e503b]">Payments recorded</p>
                    <p className="mt-2 break-words text-2xl font-semibold tracking-[-.04em]">
                      {NAIRA_FORMATTER.format(analyticsCollectedKobo / 100)}
                    </p>
                    <p className="mt-2 text-xs leading-5 text-[#8c756a]">
                      Verified deposits and paid balances; refunds are not deducted.
                    </p>
                  </article>
                  <article className="rounded-2xl border border-[#e5ddd4] bg-[#fbfaf7] p-5">
                    <p className="text-xs font-medium text-[#756f69]">Booking value</p>
                    <p className="mt-2 break-words text-2xl font-semibold tracking-[-.04em]">
                      {NAIRA_FORMATTER.format(analyticsBookingValue)}
                    </p>
                    <p className="mt-2 text-xs leading-5 text-[#8c847c]">
                      {analyticsActiveAppointments.length} active bookings; excludes cancelled and rejected.
                    </p>
                  </article>
                  <article className="rounded-2xl border border-[#dce9df] bg-[#f1f8f2] p-5">
                    <p className="text-xs font-medium text-[#528361]">Bookings created</p>
                    <p className="mt-2 text-2xl font-semibold tracking-[-.04em]">{analyticsAppointments.length}</p>
                    <p className="mt-2 text-xs leading-5 text-[#64806a]">
                      {analyticsPaidBookingCount} {analyticsPaidBookingCount === 1 ? 'booking has' : 'bookings have'} a verified payment.
                    </p>
                  </article>
                  <article className="rounded-2xl border border-[#e5ddd4] bg-[#f7f2eb] p-5">
                    <p className="text-xs font-medium text-[#756f69]">Cancelled / rejected</p>
                    <p className="mt-2 text-2xl font-semibold tracking-[-.04em]">
                      {analyticsCancellationRate === null ? '—' : `${analyticsCancellationRate}%`}
                    </p>
                    <p className="mt-2 text-xs leading-5 text-[#8c847c]">
                      {analyticsCancelledCount} of {analyticsAppointments.length} bookings in this period.
                    </p>
                  </article>
                </div>
              </section>

              <UsageChart appointments={analyticsAppointments} />

              <div className="grid gap-5 xl:grid-cols-[1.3fr_.7fr]">
                <section className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-5 shadow-sm sm:p-6 md:p-7">
                  <div>
                    <p className="eyebrow text-[#8c8177]">Demand</p>
                    <h2 className="mt-1 text-xl font-semibold tracking-[-.04em]">Top services</h2>
                    <p className="mt-1 text-xs text-[#8c847c]">
                      Active bookings created in the selected period, ranked by service.
                    </p>
                  </div>
                  {analyticsTopServices.length > 0 ? (
                    <div className="mt-6 space-y-5">
                      {analyticsTopServices.map(([serviceName, bookingCount], index) => (
                        <div key={serviceName}>
                          <div className="flex items-center justify-between gap-3 text-sm">
                            <span className="min-w-0 truncate font-medium">{serviceName}</span>
                            <span className="shrink-0 text-xs text-[#756f69]">
                              {bookingCount} {bookingCount === 1 ? 'booking' : 'bookings'}
                            </span>
                          </div>
                          <div
                            className="mt-2 h-2 overflow-hidden rounded-full bg-[#f0ebe4]"
                            role="progressbar"
                            aria-label={`${serviceName} booking share`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={analyticsTopServiceCount
                              ? Math.round((bookingCount / analyticsTopServiceCount) * 100)
                              : 0}
                          >
                            <div
                              className={cn(
                                'h-full rounded-full',
                                index === 0 ? 'bg-[#d46b4f]' : index === 1 ? 'bg-[#e89b80]' : 'bg-[#caa08f]'
                              )}
                              style={{
                                width: `${analyticsTopServiceCount
                                  ? (bookingCount / analyticsTopServiceCount) * 100
                                  : 0}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-6 rounded-2xl bg-[#f7f2eb] px-4 py-6 text-sm text-[#8c847c]">
                      Service demand will appear once you receive active bookings in this period.
                    </p>
                  )}
                </section>

                <section className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-5 shadow-sm sm:p-6 md:p-7">
                  <p className="eyebrow text-[#8c8177]">Customers · All time</p>
                  <h2 className="mt-1 text-xl font-semibold tracking-[-.04em]">Customer retention</h2>
                  <div className="mt-6 flex items-end justify-between gap-4">
                    <div>
                      <p className="text-4xl font-semibold tracking-[-.06em]">
                        {analyticsReturningClientRate === null ? '—' : `${analyticsReturningClientRate}%`}
                      </p>
                      <p className="mt-1 text-xs text-[#8c847c]">customers with more than one booking</p>
                    </div>
                    <div className="grid size-16 shrink-0 place-items-center rounded-full bg-[#e7f2ea] text-sm font-semibold text-[#528361]">
                      {clients.length ? `${returningClientCount}/${clients.length}` : '—'}
                    </div>
                  </div>
                  <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#eee7df] pt-4">
                    <div>
                      <p className="text-[11px] text-[#8c847c]">Returning customers</p>
                      <p className="mt-1 text-lg font-semibold">{returningClientCount}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#8c847c]">Single-booking customers</p>
                      <p className="mt-1 text-lg font-semibold">{singleBookingClientCount}</p>
                    </div>
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 5: SETTINGS PAGE                                           */}
          {/* ============================================================== */}
          {activeTab === 'Settings' && (
            <div className="space-y-6">
              <form onSubmit={handleSaveSettings} className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 shadow-sm">
                  <div>
                    <span className="eyebrow text-[#d46b4f]">WORKSPACE CONFIGURATION</span>
                    <h2 className="mt-1 text-2xl font-semibold tracking-[-.04em]">Business & Portal Settings</h2>
                    <p className="mt-1 text-xs text-[#8c847c]">
                      Update business profile info, operational policies, timezone, and communication preferences.
                    </p>
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-2 rounded-full bg-[#1e1c1a] px-6 py-3 text-xs font-semibold text-white transition hover:bg-[#d46b4f]"
                  >
                    {settingsSaved ? (
                      <>
                        <Check size={14} className="text-[#528361]" /> Changes Saved!
                      </>
                    ) : (
                      <>
                        <Save size={14} /> Save Changes
                      </>
                    )}
                  </button>
                </div>

                <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 md:p-8 shadow-sm">
                  <div className="flex items-center gap-3 border-b border-[#eee7df] pb-4">
                    <div className="grid size-10 place-items-center rounded-xl bg-[#eee7ff] text-[#7253cb]">
                      <Store size={20} />
                    </div>
                    <div>
                      <h3 className="text-base font-semibold">Business Identity</h3>
                      <p className="text-xs text-[#8c847c]">Public-facing business information displayed on booking portals.</p>
                    </div>
                  </div>

                  <div className="mt-6 flex flex-col sm:flex-row items-start sm:items-center gap-6 p-4 rounded-2xl bg-[#f8f5f0] border border-[#eee7df]">
                    <div className="flex items-center gap-4">
                      {businessSettings.logoUrl ? (
                        <div className="relative">
                          <img
                            src={businessSettings.logoUrl}
                            alt="Brand Logo"
                            className="size-16 object-contain rounded-xl bg-white p-2 border border-[#ded8cf] shadow-sm"
                          />
                        </div>
                      ) : (
                        <div className="grid size-16 place-items-center rounded-xl bg-[#1e1c1a] text-white font-serif text-xl font-bold">
                          {businessSettings.businessName.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div>
                        <p className="text-xs font-semibold text-[#1e1c1a]">Business Brand Logo</p>
                        <p className="text-[11px] text-[#8c847c]">Replaces default Booka logo on backoffice header.</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 sm:ml-auto">
                      <label className="cursor-pointer inline-flex items-center gap-2 rounded-full bg-[#1e1c1a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#d46b4f] transition">
                        <span>Upload new logo</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleLogoUpload}
                          className="hidden"
                        />
                      </label>
                      {businessSettings.logoUrl && (
                        <button
                          type="button"
                          onClick={handleRemoveLogo}
                          className="rounded-full border border-[#ded8cf] px-3 py-2 text-xs font-semibold text-[#756f69] hover:bg-white transition"
                        >
                          Reset to default
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-6 grid gap-5 sm:grid-cols-2">
                    <label className="field">
                      Business name
                      <input
                        value={businessSettings.businessName}
                        onChange={(e) => setBusinessSettings({ ...businessSettings, businessName: e.target.value })}
                      />
                    </label>

                    <label className="field">
                      Primary contact email
                      <input
                        type="email"
                        value={businessSettings.email}
                        onChange={(e) => setBusinessSettings({ ...businessSettings, email: e.target.value })}
                      />
                    </label>

                    <label className="field">
                      Official phone number
                      <input
                        value={businessSettings.phone}
                        onChange={(e) => setBusinessSettings({ ...businessSettings, phone: e.target.value })}
                      />
                    </label>

                    <label className="field">
                      Physical studio address
                      <input
                        value={businessSettings.location}
                        onChange={(e) => setBusinessSettings({ ...businessSettings, location: e.target.value })}
                      />
                    </label>
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 shadow-sm">
                    <div className="flex items-center gap-3 border-b border-[#eee7df] pb-4">
                      <div className="grid size-10 place-items-center rounded-xl bg-[#ffe7df] text-[#d46b4f]">
                        <Globe size={20} />
                      </div>
                      <div>
                        <h3 className="text-base font-semibold">Timezone & Currency</h3>
                        <p className="text-xs text-[#8c847c]">Regional localization and payments.</p>
                      </div>
                    </div>

                    <div className="mt-5 space-y-4">
                      <label className="field">
                        Timezone
                        <select
                          value={businessSettings.timezone}
                          onChange={(e) => setBusinessSettings({ ...businessSettings, timezone: e.target.value })}
                          className="w-full rounded-xl border border-[#ded8cf] bg-white px-4 py-3 text-sm outline-none"
                        >
                          <option>{DEFAULT_TIMEZONE}</option>
                        </select>
                      </label>

                      <label className="field">
                        Operating Currency
                        <select
                          value={businessSettings.currency}
                          onChange={(e) => setBusinessSettings({ ...businessSettings, currency: e.target.value })}
                          className="w-full rounded-xl border border-[#ded8cf] bg-white px-4 py-3 text-sm outline-none"
                        >
                          <option>{DEFAULT_CURRENCY}</option>
                        </select>
                      </label>
                    </div>
                  </div>

                  <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 shadow-sm">
                    <div className="flex items-center gap-3 border-b border-[#eee7df] pb-4">
                      <div className="grid size-10 place-items-center rounded-xl bg-[#e7f2ea] text-[#528361]">
                        <Shield size={20} />
                      </div>
                      <div>
                        <h3 className="text-base font-semibold">Booking Rules</h3>
                        <p className="text-xs text-[#8c847c]">Appointment automation and cancellation rules.</p>
                      </div>
                    </div>

                    <div className="mt-5 space-y-4">
                      <label className="field">
                        Cancellation policy window
                        <select
                          value={businessSettings.cancellationWindow}
                          onChange={(e) => setBusinessSettings({ ...businessSettings, cancellationWindow: e.target.value })}
                          className="w-full rounded-xl border border-[#ded8cf] bg-white px-4 py-3 text-sm outline-none"
                        >
                          <option>24 hours before appointment</option>
                          <option>12 hours before appointment</option>
                          <option>Up to 2 hours before</option>
                          <option>Strict (No cancellations within 48h)</option>
                        </select>
                      </label>

                      <div className="flex items-center justify-between rounded-xl bg-[#f8f5f0] p-3 text-xs">
                        <div>
                          <p className="font-semibold text-[#1e1c1a]">Instant auto-confirmation</p>
                          <p className="text-[#8c847c]">Automatically confirm slots when clients book online.</p>
                        </div>
                        <input
                          type="checkbox"
                          checked={businessSettings.autoConfirm}
                          onChange={(e) => setBusinessSettings({ ...businessSettings, autoConfirm: e.target.checked })}
                          className="size-4 accent-[#d46b4f]"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 md:p-8 shadow-sm">
                  <h3 className="text-base font-semibold">Communication & Alerts</h3>
                  <p className="text-xs text-[#8c847c]">Choose whether to receive email alerts for booking changes.</p>

                  <div className="mt-5 grid gap-4">
                    <div className="flex items-center justify-between rounded-2xl border border-[#eee7df] bg-[#fbfaf7] p-4">
                      <div>
                        <p className="text-sm font-semibold">Email Notifications</p>
                        <p className="text-xs text-[#8c847c]">Receive instant email when a client creates or cancels a booking.</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={businessSettings.emailAlerts}
                        onChange={(e) => setBusinessSettings({ ...businessSettings, emailAlerts: e.target.checked })}
                        className="size-4 accent-[#d46b4f]"
                      />
                    </div>
                  </div>
                </div>

                <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 md:p-8 shadow-sm">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="text-base font-semibold">Booka pricing plan</h3>
                      <p className="mt-1 max-w-2xl text-xs leading-5 text-[#8c847c]">
                        Pay-as-you-go charges 15% of each full booking value. The subscription plan charges a monthly fee and {businessSettings.subscriptionTransactionFeePercent}% per booking.
                      </p>
                    </div>
                    <span className={cn(
                      'inline-flex w-fit rounded-full px-3 py-1 text-[11px] font-semibold',
                      subscriptionIsActive
                        ? 'bg-[#e7f2ea] text-[#528361]'
                        : 'bg-[#f1ece5] text-[#756f69]'
                    )}>
                      {subscriptionIsActive
                        ? 'Subscription active'
                        : businessSettings.pricingPlan === 'monthly_subscription'
                          ? 'Subscription selected'
                          : businessSettings.pricingPlan === 'payg'
                            ? 'Pay-as-you-go selected'
                            : 'Choose a pricing plan'}
                    </span>
                  </div>
                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-2xl border border-[#eee7df] bg-[#fbfaf7] p-4">
                      <p className="text-sm font-semibold">Pay-as-you-go</p>
                      <p className="mt-1 text-xs text-[#8c847c]">15% of the full booking value, collected with the initial deposit.</p>
                    </div>
                    <div className="rounded-2xl border border-[#eee7df] bg-[#fbfaf7] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold">Monthly subscription</p>
                        <span className="rounded-full bg-[#f1ece5] px-2.5 py-0.5 text-[10px] font-semibold text-[#756f69]">
                          On demand
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#8c847c]">
                        ₦{(businessSettings.subscriptionMonthlyFeeKobo / 100).toLocaleString('en-NG')} per month plus {businessSettings.subscriptionTransactionFeePercent}% per booking. Available on demand — contact Booka support to request it.
                      </p>
                    </div>
                  </div>
                  {!subscriptionIsActive ? (
                    businessSettings.pricingPlan === 'monthly_subscription' ? (
                      <button
                        type="button"
                        disabled={isStartingSubscription}
                        onClick={() => void handleStartSubscription()}
                        className="mt-4 inline-flex items-center justify-center rounded-full bg-[#1e1c1a] px-5 py-3 text-xs font-semibold text-white transition hover:bg-[#d46b4f] disabled:cursor-wait disabled:opacity-50"
                      >
                        {isStartingSubscription ? 'Opening Paystack…' : 'Pay monthly subscription'}
                      </button>
                    ) : (
                      <div className="mt-4 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setActiveTab('Support')}
                          className="inline-flex items-center justify-center rounded-full bg-[#1e1c1a] px-5 py-3 text-xs font-semibold text-white transition hover:bg-[#d46b4f]"
                        >
                          Contact Booka support
                        </button>
                        <a
                          href="mailto:support@booka.com?subject=Monthly%20Subscription%20Request"
                          className="text-xs font-semibold text-[#d46b4f] underline underline-offset-4 hover:text-[#b7553b]"
                        >
                          Email support@booka.com
                        </a>
                      </div>
                    )
                  ) : (
                    <p className="mt-4 text-xs text-[#756f69]">
                      Renews on{' '}
                      {businessSettings.subscriptionCurrentPeriodEnd
                        ? new Date(businessSettings.subscriptionCurrentPeriodEnd).toLocaleDateString('en-NG', {
                            day: 'numeric',
                            month: 'long',
                            year: 'numeric',
                          })
                        : 'the next billing date'}
                      .
                    </p>
                  )}
                </div>

                <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-6 md:p-8 shadow-sm">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="text-base font-semibold">Paystack payments & payouts</h3>
                      <p className="mt-1 max-w-2xl text-xs leading-5 text-[#8c847c]">
                        Booka processes customer deposits and balances through Paystack. Contact Booka to configure
                        your studio’s Paystack subaccount and settlement details.
                      </p>
                    </div>
                  </div>
                  <p className="mt-4 border-t border-[#eee7df] pt-4 text-[11px] leading-5 text-[#8c847c]">
                    Payments are confirmed by Paystack webhooks. The studio’s configured settlement details determine where its share is paid.
                  </p>
                </div>
              </form>
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 8: SUPPORT PAGE                                            */}
          {/* ============================================================== */}
          {activeTab === 'Support' && <SupportPanel refreshSignal={notifications.length} />}
        </div>
      </main>

      <nav
        aria-label="Primary mobile navigation"
        className="fixed inset-x-0 bottom-0 z-[60] grid h-[calc(68px+env(safe-area-inset-bottom))] grid-cols-4 border-t border-[#dfd6cd] bg-[#fffdf9]/98 px-2 pt-2 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(33,31,28,0.08)] backdrop-blur-lg lg:hidden"
      >
        {mobileBottomNavigation.map(({ label, icon: Icon }) => {
          const isActive = activeTab === label
          const displayLabel = label === 'Appointments'
            ? 'Appointment'
            : label === 'Payments'
              ? 'Payment'
              : label

          return (
            <button
              key={label}
              type="button"
              onClick={() => {
                setActiveTab(label)
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex min-w-0 flex-col items-center justify-start gap-1 rounded-2xl px-1 py-1 text-[10px] font-semibold transition',
                isActive
                  ? 'text-[#d46b4f]'
                  : 'text-[#756f69] hover:text-[#211f1c]'
              )}
            >
              <span
                className={cn(
                  'grid size-8 place-items-center rounded-full transition',
                  isActive && 'bg-[#f7ddd3]'
                )}
              >
                <Icon size={18} strokeWidth={isActive ? 2.4 : 2} />
              </span>
              <span className="truncate">{displayLabel}</span>
            </button>
          )
        })}
      </nav>

      <ReportIssueModal
        target={reportIssueTarget}
        onClose={() => setReportIssueTarget(null)}
      />
    </div>
  )
}
