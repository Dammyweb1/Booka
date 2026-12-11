'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Logo } from '@/components/brand/logo'
import { AdminNotificationBell } from '@/components/admin/notification-bell'
import {
  Building2,
  FileText,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Store,
  Sparkles,
  X,
  Users,
  WalletCards,
  LifeBuoy,
  UserRound,
  ChartNoAxesCombined,
  Activity,
} from 'lucide-react'
import { createAdminSupabaseClient as createSupabaseClient } from '@/lib/supabase'
import {
  clearAdminSessionActivity,
  getAdminSessionIdleTimeRemaining,
  markAdminSessionActivity,
} from '@/lib/admin-session'

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const [isAuthorized, setIsAuthorized] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [adminEmail, setAdminEmail] = useState('Admin')
  const [adminRole, setAdminRole] = useState('superadmin')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [verificationError, setVerificationError] = useState('')

  // Pages that don't need the admin sidebar
  const isPublicAdminAuthPage = pathname === '/admin/auth' || pathname === '/admin/reset-password'

  useEffect(() => {
    let active = true
    let isSigningOut = false
    let idleTimer: number | undefined
    const supabase = createSupabaseClient()

    const signOutForIdleTimeout = async () => {
      if (!active || isSigningOut) return
      isSigningOut = true
      try {
        const { error } = await supabase.auth.signOut()
        if (error) console.error('Admin idle-timeout sign-out failed:', error.message)
      } catch (error) {
        console.error('Admin idle-timeout sign-out failed:', error)
      } finally {
        clearAdminSessionActivity()
        if (active) router.replace('/admin/auth')
      }
    }

    const scheduleIdleTimeout = () => {
      if (idleTimer !== undefined) window.clearTimeout(idleTimer)
      idleTimer = window.setTimeout(
        () => void signOutForIdleTimeout(),
        getAdminSessionIdleTimeRemaining()
      )
    }

    const recordActivity = () => {
      if (!active || isSigningOut) return
      markAdminSessionActivity()
      scheduleIdleTimeout()
    }

    if (isPublicAdminAuthPage) {
      setIsLoading(false)
      return () => {
        active = false
      }
    }

    const verifyAdminClearance = async () => {
      try {
        if (getAdminSessionIdleTimeRemaining() <= 0) {
          await signOutForIdleTimeout()
          return
        }

        const { data: { user }, error: authError } = await supabase.auth.getUser()
        if (authError) throw authError
        if (!user) {
          clearAdminSessionActivity()
          router.replace('/admin/auth')
          return
        }

        setAdminEmail(user.email?.split('@')[0] || 'Admin')

        // Query platform_admins
        const { data: adminRecord, error: adminError } = await supabase
          .from('platform_admins')
          .select('role, is_active, requires_2fa')
          .eq('id', user.id)
          .maybeSingle()

        if (adminError) throw adminError
        if (!adminRecord?.is_active || !adminRecord?.role || ![
          'superadmin', 'finance', 'operations', 'support', 'auditor',
        ].includes(adminRecord.role)) {
          const { error } = await supabase.auth.signOut()
          if (error) console.error('Inactive admin sign-out failed:', error.message)
          clearAdminSessionActivity()
          router.replace('/admin/auth')
          return
        }

        if (adminRecord.requires_2fa) {
          const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
          if (assuranceError) throw assuranceError
          if (assurance.currentLevel !== 'aal2') {
            router.replace('/admin/auth')
            return
          }
        }

        markAdminSessionActivity()
        scheduleIdleTimeout()
        window.addEventListener('pointerdown', recordActivity, { passive: true })
        window.addEventListener('keydown', recordActivity)
        window.addEventListener('scroll', recordActivity, { passive: true })
        setAdminRole(adminRecord.role)
        setIsAuthorized(true)
        setVerificationError('')
      } catch (error) {
        console.error('Admin clearance verification failed:', error)
        if (active) {
          setVerificationError('Could not verify admin access right now. Your session has not been signed out. Retry verification.')
        }
      } finally {
        if (active) setIsLoading(false)
      }
    }

    void verifyAdminClearance()
    return () => {
      active = false
      if (idleTimer !== undefined) window.clearTimeout(idleTimer)
      window.removeEventListener('pointerdown', recordActivity)
      window.removeEventListener('keydown', recordActivity)
      window.removeEventListener('scroll', recordActivity)
    }
  }, [pathname, isPublicAdminAuthPage, router])

  if (isPublicAdminAuthPage) {
    return <>{children}</>
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#141f19] text-white">
        <div className="flex flex-col items-center gap-3">
          <div className="size-8 rounded-full border-2 border-[#528361] border-t-transparent animate-spin" />
          <p className="font-mono text-xs text-[#8ea396] tracking-wider uppercase">
            Verifying Mission Control Clearance...
          </p>
        </div>
      </div>
    )
  }

  if (!isAuthorized) {
    if (verificationError) {
      return (
        <main className="grid min-h-screen place-items-center bg-[#141f19] px-6 text-center text-white">
          <div className="max-w-md">
            <h1 className="text-xl font-semibold">Admin verification unavailable</h1>
            <p role="alert" className="mt-3 text-sm text-[#f0b4a5]">{verificationError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-full bg-[#528361] px-5 py-3 text-sm font-semibold text-white"
            >
              Retry verification
            </button>
          </div>
        </main>
      )
    }
    return null
  }

  const handleSignOut = async () => {
    const supabase = createSupabaseClient()
    const { error } = await supabase.auth.signOut()
    if (error) console.error('Admin sign-out failed:', error.message)
    clearAdminSessionActivity()
    router.replace('/admin/auth')
  }

  const navItems = [
    {
      group: 'OPERATIONS',
      items: [
        { label: 'Overview', href: '/admin', icon: LayoutDashboard, exact: true, roles: ['superadmin', 'finance', 'operations', 'support', 'auditor'] },
        { label: 'Studios', href: '/admin/studios', icon: Store, roles: ['superadmin', 'finance', 'operations', 'support'] },
        { label: 'Split ledger', href: '/admin/split-ledger', icon: Layers, roles: ['superadmin', 'finance', 'operations', 'support'] },
        { label: 'Payouts', href: '/admin/payouts', icon: WalletCards, roles: ['superadmin', 'finance', 'operations'] },
        { label: 'Customers', href: '/admin/customers', icon: UserRound, roles: ['superadmin', 'operations', 'support'] },
        { label: 'Support', href: '/admin/support', icon: LifeBuoy, roles: ['superadmin', 'operations', 'support'] },
      ],
    },
    {
      group: 'GOVERNANCE',
      items: [
        { label: 'Audit logs', href: '/admin/audit-log', icon: FileText, roles: ['superadmin', 'auditor'] },
        { label: 'Financial reports', href: '/admin/reports', icon: ChartNoAxesCombined, roles: ['superadmin', 'finance', 'auditor'] },
        { label: 'System health', href: '/admin/health', icon: Activity, roles: ['superadmin', 'operations', 'finance', 'auditor'] },
        { label: 'Team access', href: '/admin/team', icon: Users, roles: ['superadmin'] },
        { label: 'Platform settings', href: '/admin/settings', icon: Settings, roles: ['superadmin'] },
      ],
    },
  ]

  return (
    <div className="flex min-h-dvh bg-[#faf8f5] text-[#1e1c1a]">
      {mobileNavOpen && (
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMobileNavOpen(false)}
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
        />
      )}
      <div
        aria-hidden="true"
        className={`hidden shrink-0 lg:block ${sidebarCollapsed ? 'w-20' : 'w-64'}`}
      />
      {/* ========================================================================= */}
      {/* PERSISTENT FOREST DARK SIDEBAR                                            */}
      {/* ========================================================================= */}
      <aside
        id="admin-sidebar"
        className={`fixed inset-y-0 left-0 z-40 flex h-dvh w-64 shrink-0 flex-col justify-between overflow-y-auto border-r border-[#203027] bg-[#141f19] p-5 text-[#f8f5f0] transition-all lg:translate-x-0 ${sidebarCollapsed ? 'lg:w-20 lg:p-3' : 'lg:w-64'} ${mobileNavOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div>
          {/* Logo & Category */}
          <div className={`flex items-center justify-between pb-6 border-b border-white/10 ${sidebarCollapsed ? 'lg:justify-center' : ''}`}>
            <Logo light href="/admin" className={sidebarCollapsed ? 'lg:hidden' : ''} />
            {sidebarCollapsed && (
              <Link
                href="/admin"
                aria-label="Booka admin home"
                title="Booka admin home"
                className="hidden size-8 place-items-center rounded-[10px] bg-white text-[#1e1c1a] lg:grid"
              >
                <Sparkles size={16} />
              </Link>
            )}
            <button type="button" onClick={() => setMobileNavOpen(false)} aria-label="Close navigation" className="rounded-lg p-1 text-[#8ea396] hover:bg-white/10 lg:hidden">
              <X className="size-5" />
            </button>
            <span className={`${sidebarCollapsed ? 'hidden' : 'hidden font-mono text-[9px] uppercase tracking-[0.2em] text-[#8ea396] lg:inline'}`}>
              MISSION CONTROL
            </span>
          </div>

          {/* Workspace Card */}
          <div
            title={sidebarCollapsed ? 'Booka Platform — Superadmin workspace' : undefined}
            className={`mt-5 rounded-xl border border-white/10 bg-[#1b2b23] p-3 flex items-center gap-3 ${sidebarCollapsed ? 'lg:justify-center lg:p-2' : ''}`}
          >
            <div className="size-8 rounded-lg bg-[#273d32] flex items-center justify-center text-[#8ed8a3]">
              <Building2 className="size-4" />
            </div>
            <div className={`min-w-0 flex-1 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
              <p className="text-xs font-semibold text-white truncate">Booka Platform</p>
              <p className="text-[10px] text-[#8ea396] truncate">Superadmin workspace</p>
            </div>
          </div>

          {/* Navigation Groups */}
          <nav className="mt-6 space-y-6">
            {navItems.map((group) => (
              group.items.some((item) => item.roles.includes(adminRole)) &&
              <div key={group.group}>
                <p className={`${sidebarCollapsed ? 'hidden' : 'text-[9px] font-mono tracking-[0.2em] text-[#6c8576] uppercase font-bold px-2 mb-2'}`}>
                  {group.group}
                </p>
                <div className="space-y-1">
                  {group.items.filter((item) => item.roles.includes(adminRole)).map((item) => {
                    const isActive = item.exact
                      ? pathname === item.href
                      : pathname.startsWith(item.href) && item.href !== '/admin'
                    const Icon = item.icon

                    return (
                      <Link
                        key={item.label}
                        href={item.href}
                        onClick={() => setMobileNavOpen(false)}
                        title={sidebarCollapsed ? item.label : undefined}
                        aria-label={sidebarCollapsed ? item.label : undefined}
                        className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-all ${
                          sidebarCollapsed ? 'lg:justify-center lg:px-2' : ''
                        } ${
                          isActive
                            ? 'bg-[#21352a] text-white font-semibold border border-white/10 shadow-sm'
                            : 'text-[#9fb0a5] hover:bg-white/5 hover:text-white'
                        }`}
                      >
                        <div className={`flex items-center gap-2.5 ${sidebarCollapsed ? 'lg:gap-0' : ''}`}>
                          <Icon className={`size-4 ${isActive ? 'text-[#e5b882]' : 'text-[#7d9486]'}`} />
                          <span className={sidebarCollapsed ? 'lg:hidden' : ''}>{item.label}</span>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Bottom Status & Admin Profile */}
        <div className="pt-6 space-y-4 border-t border-white/10">
          {/* Admin Profile */}
          <div className={`flex items-center justify-between pt-2 ${sidebarCollapsed ? 'lg:flex-col lg:gap-3' : ''}`}>
            <div
              title={sidebarCollapsed ? `${adminEmail} — Platform ${adminRole}` : undefined}
              className={`flex items-center gap-2.5 min-w-0 ${sidebarCollapsed ? 'lg:justify-center' : ''}`}
            >
              <div className="size-8 rounded-lg bg-[#273d32] text-[#8ed8a3] flex items-center justify-center shrink-0">
                <ShieldCheck className="size-4" />
              </div>
              <div className={`min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                <p className="text-xs font-semibold text-white capitalize truncate">{adminEmail}</p>
                <p className="text-[10px] text-[#8ea396] truncate">Platform {adminRole}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 rounded-lg text-[#8ea396] hover:bg-white/10 hover:text-white transition-colors"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* ========================================================================= */}
      {/* MAIN VIEWPORT                                                             */}
      {/* ========================================================================= */}
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col bg-[#faf8f5]">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-[#ded8cf]/60 bg-[#faf8f5]/95 px-4 backdrop-blur sm:px-6">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-2 text-[#756f69] hover:bg-black/5 lg:hidden"
            >
              <Menu className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!sidebarCollapsed}
              aria-controls="admin-sidebar"
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden rounded-lg p-2 text-[#756f69] hover:bg-black/5 lg:inline-flex"
            >
              {sidebarCollapsed
                ? <PanelLeftOpen className="size-5" />
                : <PanelLeftClose className="size-5" />}
            </button>
            <div className="min-w-0 leading-tight">
              <p className="max-w-40 truncate whitespace-nowrap text-sm text-[#756f69]">
                Welcome back, <span className="font-semibold capitalize text-[#1e1c1a]">{adminEmail}</span>
              </p>
            </div>
          </div>
          <AdminNotificationBell />
        </header>
        {children}
      </div>
    </div>
  )
}
