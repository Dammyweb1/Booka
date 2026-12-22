'use client'

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import {
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Link2,
  Settings,
  Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type FeatureId = 'booking-page' | 'appointments' | 'clients' | 'services'

interface FeatureTab {
  id: FeatureId
  tabLabel: string
  title: string
  copy: string
  highlights: string[]
  icon: typeof Link2
  badgeColor: string
}

const FEATURE_TABS: FeatureTab[] = [
  {
    id: 'booking-page',
    tabLabel: 'Booking page',
    title: 'A booking page for your business',
    copy: 'Give clients a direct place to view your services, pick an open time slot, and submit an appointment without endless DMs.',
    highlights: [
      'Shareable studio link for bio & WhatsApp',
      'Mobile-friendly service & time selection',
      '24/7 self-service booking requests',
    ],
    icon: Link2,
    badgeColor: 'bg-[#eee7ff] text-[#7253cb]',
  },
  {
    id: 'appointments',
    tabLabel: 'Appointments',
    title: 'Appointment management',
    copy: 'See every incoming booking in your dashboard and update statuses smoothly as your schedule changes throughout the day.',
    highlights: [
      'Clear daily & upcoming schedule view',
      'Confirm, reschedule, or update in one click',
      'Instant status clarity across your team',
    ],
    icon: CalendarDays,
    badgeColor: 'bg-[#ffe7df] text-[#d46b4f]',
  },
  {
    id: 'clients',
    tabLabel: 'Client workspace',
    title: 'Client details in one workspace',
    copy: 'Keep client contact details, past visits, and booking notes organized right alongside your schedule.',
    highlights: [
      'Automatic client profiles from bookings',
      'Phone & email details always at hand',
      'Track returning clients at a glance',
    ],
    icon: Users,
    badgeColor: 'bg-[#e7f2ea] text-[#528361]',
  },
  {
    id: 'services',
    tabLabel: 'Service control',
    title: 'Control over your services',
    copy: 'Add services with clear descriptions, durations, and prices, or pause offerings anytime as your menu evolves.',
    highlights: [
      'Custom durations & transparent pricing',
      'Organize Hair, Spa, and Grooming menus',
      'Edit or pause services anytime',
    ],
    icon: Settings,
    badgeColor: 'bg-[#f3e9da] text-[#a47328]',
  },
]

const AUTOPLAY_INTERVAL_MS = 4500

function FeaturePreviewBody({ activeId }: { activeId: FeatureId }) {
  if (activeId === 'booking-page') {
    return (
      <>
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="size-2.5 rounded-full bg-[#528361]" />
            <span className="font-mono text-xs text-white/90 sm:text-sm">
              booka.app/your-studio
            </span>
          </div>
          <span className="rounded-full bg-[#d46b4f] px-3 py-1 text-[11px] font-semibold text-white">
            Live
          </span>
        </div>

        <div className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
          {[
            { name: 'Hair & Braiding', duration: '2 hrs', time: '10:30 AM' },
            { name: 'Spa & Skincare', duration: '60 mins', time: '12:00 PM' },
            { name: 'Barber & Grooming', duration: '45 mins', time: '2:00 PM' },
          ].map((item) => (
            <div
              key={item.name}
              className="flex items-center justify-between rounded-xl bg-white/[0.06] px-3.5 py-2.5 text-xs"
            >
              <div>
                <p className="font-semibold text-white">{item.name}</p>
                <p className="text-white/55">{item.duration}</p>
              </div>
              <span className="rounded-full border border-white/15 px-2.5 py-1 text-[11px] font-medium text-[#e89b80]">
                {item.time}
              </span>
            </div>
          ))}
        </div>
      </>
    )
  }

  if (activeId === 'appointments') {
    return (
      <>
        <div className="flex items-center justify-between px-1 text-xs font-semibold text-white/65">
          <span>Today&apos;s schedule</span>
          <span className="text-[#e89b80]">3 bookings</span>
        </div>
        <div className="space-y-2.5">
          {[
            {
              client: 'Chioma Okafor',
              detail: '10:30 AM · Hair & Braiding',
              status: 'Confirmed',
              pill: 'bg-[#528361]/25 text-[#9ee0b0]',
              confirmed: true,
            },
            {
              client: 'Tunde Adebayo',
              detail: '2:00 PM · Barber & Grooming',
              status: 'Pending',
              pill: 'bg-[#d46b4f]/25 text-[#f6b19d]',
              confirmed: false,
            },
            {
              client: 'Amara Eze',
              detail: '4:00 PM · Spa & Skincare',
              status: 'Confirmed',
              pill: 'bg-[#528361]/25 text-[#9ee0b0]',
              confirmed: true,
            },
          ].map((row) => (
            <div
              key={row.client}
              className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-xs"
            >
              <div>
                <p className="font-semibold text-white">{row.client}</p>
                <p className="mt-0.5 text-white/55">{row.detail}</p>
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${row.pill}`}
              >
                {row.confirmed ? <CheckCircle2 size={11} /> : <Clock size={11} />}
                {row.status}
              </span>
            </div>
          ))}
        </div>
      </>
    )
  }

  if (activeId === 'clients') {
    return (
      <>
        <div className="flex items-center justify-between px-1 text-xs font-semibold text-white/65">
          <span>Client directory</span>
          <span className="text-[#9ee0b0]">Auto-synced</span>
        </div>
        <div className="space-y-2.5">
          {[
            {
              initials: 'CO',
              bg: 'bg-[#d46b4f]',
              name: 'Chioma Okafor',
              meta: '4 visits · chioma@example.com',
            },
            {
              initials: 'TA',
              bg: 'bg-[#7253cb]',
              name: 'Tunde Adebayo',
              meta: '2 visits · +234 803 000 1122',
            },
            {
              initials: 'AE',
              bg: 'bg-[#528361]',
              name: 'Amara Eze',
              meta: '6 visits · Preferred: Facials',
            },
          ].map((client) => (
            <div
              key={client.name}
              className="flex items-center gap-3.5 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-xs"
            >
              <span
                className={`grid size-9 shrink-0 place-items-center rounded-full font-bold text-white ${client.bg}`}
              >
                {client.initials}
              </span>
              <div className="min-w-0">
                <p className="truncate font-semibold text-white">{client.name}</p>
                <p className="mt-0.5 truncate text-white/55">{client.meta}</p>
              </div>
            </div>
          ))}
        </div>
      </>
    )
  }

  return (
    <>
      <div className="flex items-center justify-between px-1 text-xs font-semibold text-white/65">
        <span>Service menu</span>
        <span className="text-[#c7b7ff]">Active</span>
      </div>
      <div className="space-y-2.5">
        {[
          { name: 'Hair & Braiding', duration: '2 hrs', price: 'NGN 25,000' },
          { name: 'Spa & Skincare', duration: '60 mins', price: 'NGN 18,000' },
          { name: 'Barber & Grooming', duration: '45 mins', price: 'NGN 8,000' },
        ].map((service) => (
          <div
            key={service.name}
            className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-xs"
          >
            <div>
              <p className="font-semibold text-white">{service.name}</p>
              <p className="mt-0.5 text-white/55">
                {service.duration} · {service.price}
              </p>
            </div>
            <span className="inline-flex h-6 w-10 items-center justify-end rounded-full bg-[#528361] p-1">
              <span className="size-4 rounded-full bg-white" />
            </span>
          </div>
        ))}
      </div>
    </>
  )
}

function FeaturePreview({ activeId }: { activeId: FeatureId }) {
  return (
    <div className="relative overflow-hidden rounded-[24px] bg-[#1e1c1a] p-6 text-white shadow-[0_18px_40px_rgba(30,28,26,0.16)]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-12 -top-12 size-48 rounded-full bg-[radial-gradient(circle,rgba(212,107,79,0.28)_0%,rgba(30,28,26,0)_70%)]"
      />
      <div className="relative z-10 space-y-4">
        <FeaturePreviewBody activeId={activeId} />
      </div>
    </div>
  )
}

export function BusinessFeatures() {
  const [activeId, setActiveId] = useState<FeatureId>('booking-page')
  const [isPaused, setIsPaused] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)
  const panelContentRef = useRef<HTMLDivElement>(null)
  const hasMountedRef = useRef(false)

  const activeIndex = FEATURE_TABS.findIndex((tab) => tab.id === activeId)
  const activeFeature = FEATURE_TABS[activeIndex] ?? FEATURE_TABS[0]
  const ActiveIcon = activeFeature.icon

  useLayoutEffect(() => {
    const section = sectionRef.current
    if (!section) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    gsap.registerPlugin(ScrollTrigger)

    const context = gsap.context(() => {
      const timeline = gsap.timeline({
        scrollTrigger: {
          trigger: section,
          start: 'top 82%',
          once: true,
        },
      })

      timeline
        .fromTo(
          '[data-features-header]',
          { autoAlpha: 0, y: 24 },
          {
            autoAlpha: 1,
            y: 0,
            duration: 0.7,
            ease: 'power3.out',
            clearProps: 'transform,opacity,visibility',
          }
        )
        .fromTo(
          '[data-features-tabs]',
          { autoAlpha: 0, y: 18 },
          {
            autoAlpha: 1,
            y: 0,
            duration: 0.55,
            ease: 'power3.out',
            clearProps: 'transform,opacity,visibility',
          },
          '-=0.45'
        )
        .fromTo(
          '[data-features-panel]',
          { autoAlpha: 0, y: 26, scale: 0.98 },
          {
            autoAlpha: 1,
            y: 0,
            scale: 1,
            duration: 0.75,
            ease: 'power3.out',
            clearProps: 'transform,opacity,visibility',
          },
          '-=0.35'
        )
    }, section)

    return () => context.revert()
  }, [])

  useLayoutEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true
      return
    }
    const content = panelContentRef.current
    if (!content) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const tween = gsap.fromTo(
      content,
      { autoAlpha: 0, y: 12 },
      {
        autoAlpha: 1,
        y: 0,
        duration: 0.4,
        ease: 'power2.out',
        clearProps: 'transform,opacity,visibility',
      }
    )

    return () => {
      tween.kill()
    }
  }, [activeId])

  useEffect(() => {
    if (isPaused) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const timer = setInterval(() => {
      setActiveId((currentId) => {
        const currentIdx = FEATURE_TABS.findIndex((tab) => tab.id === currentId)
        const nextIdx = (currentIdx + 1) % FEATURE_TABS.length
        return FEATURE_TABS[nextIdx].id
      })
    }, AUTOPLAY_INTERVAL_MS)

    return () => clearInterval(timer)
  }, [activeId, isPaused])

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % FEATURE_TABS.length
    else if (event.key === 'ArrowLeft')
      nextIndex = (index - 1 + FEATURE_TABS.length) % FEATURE_TABS.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = FEATURE_TABS.length - 1

    if (nextIndex !== null) {
      event.preventDefault()
      const nextTab = FEATURE_TABS[nextIndex]
      setActiveId(nextTab.id)
      document.getElementById(`feature-tab-${nextTab.id}`)?.focus()
    }
  }

  return (
    <section
      ref={sectionRef}
      id="features"
      className="w-full border-y border-[#ded5c7] bg-[#efe8df] py-20 lg:py-28"
    >
      <div
        className="mx-auto max-w-[1240px] px-6 lg:px-10"
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        onFocusCapture={() => setIsPaused(true)}
        onBlurCapture={() => setIsPaused(false)}
      >
        {/* Centralized Heading & Paragraph */}
        <div data-features-header className="mx-auto max-w-[660px] text-center">
          <p className="eyebrow text-[#d46b4f]">Booka for your business</p>
          <h2 className="mt-3 text-3xl font-medium tracking-[-.05em] text-[#1e1c1a] sm:text-4xl lg:text-5xl">
            The tools to keep bookings{' '}
            <em className="font-serif not-italic text-[#d46b4f]">organized.</em>
          </h2>
          <p className="mx-auto mt-4 max-w-[560px] text-base leading-7 text-[#6b645c]">
            Share a direct booking page with clients and manage every service, appointment, and client record from one calm backoffice.
          </p>
        </div>

        {/* Centralized Tab Bar */}
        <div
          role="tablist"
          aria-label="Booka business features"
          data-features-tabs
          className="mx-auto mt-10 flex w-fit max-w-full flex-wrap items-center justify-center gap-2 rounded-full border border-[#ded5c7] bg-[#f8f5f0] p-1.5 shadow-2xs"
        >
          {FEATURE_TABS.map((tab, index) => {
            const Icon = tab.icon
            const isSelected = tab.id === activeId
            return (
              <button
                key={tab.id}
                id={`feature-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`feature-panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setActiveId(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={cn(
                  'inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold transition-all duration-200 sm:px-5 sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d46b4f]',
                  isSelected
                    ? 'bg-[#1e1c1a] text-white shadow-[0_8px_20px_rgba(30,28,26,0.16)]'
                    : 'text-[#6b645c] hover:bg-white/70 hover:text-[#1e1c1a]'
                )}
              >
                <Icon size={15} />
                <span>{tab.tabLabel}</span>
              </button>
            )
          })}
        </div>

        {/* Centralized Tab-Pane */}
        <div
          id={`feature-panel-${activeFeature.id}`}
          role="tabpanel"
          aria-labelledby={`feature-tab-${activeFeature.id}`}
          data-features-panel
          className="mx-auto mt-8 max-w-[960px] rounded-[32px] border border-[#ded5c7] bg-[#fffdf9] p-6 shadow-[0_24px_60px_rgba(30,28,26,0.07)] sm:p-10"
        >
          <div
            ref={panelContentRef}
            className="grid items-center gap-8 md:grid-cols-[1fr_1.05fr] md:gap-10"
          >
            <div>
              <div
                className={`grid size-12 place-items-center rounded-2xl ${activeFeature.badgeColor}`}
              >
                <ActiveIcon size={21} />
              </div>

              <h3 className="mt-5 text-2xl font-medium tracking-[-.03em] text-[#1e1c1a] sm:text-3xl">
                {activeFeature.title}
              </h3>

              <p className="mt-3 text-sm leading-7 text-[#6b645c] sm:text-base">
                {activeFeature.copy}
              </p>

              <ul className="mt-6 space-y-2.5">
                {activeFeature.highlights.map((highlight) => (
                  <li
                    key={highlight}
                    className="flex items-center gap-2.5 text-sm font-medium text-[#3e3935]"
                  >
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#e7f2ea] text-[#528361]">
                      <Check size={12} />
                    </span>
                    {highlight}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <FeaturePreview activeId={activeFeature.id} />
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
