'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, Check, ChevronLeft, Eye, EyeOff, Scissors, Sparkles, Upload, Wand2 } from 'lucide-react'
import { Logo } from '@/components/brand/logo'
import { createSupabaseClient } from '@/lib/supabase'
import { saveBusinessLogo } from '@/lib/supabase-data'
import { cn, generateBusinessId, generateUniqueSlug } from '@/lib/utils'

const duplicateEmailMessage = 'This email is already registered. Use another email address or log in to your existing account.'

type PricingSettings = {
  paygFeePercent: number
  subscriptionMonthlyFeeKobo: number
  subscriptionTransactionFeePercent: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

async function checkBusinessEmailAvailability(email: string) {
  const response = await fetch('/api/onboarding/check-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })

  let result: unknown
  try {
    result = await response.json()
  } catch {
    throw new Error('Could not verify this email address. Please try again.')
  }

  if (
    response.status === 409 &&
    typeof result === 'object' &&
    result !== null &&
    'available' in result &&
    result.available === false
  ) {
    return false
  }

  if (!response.ok) {
    const message = typeof result === 'object' && result !== null && 'error' in result &&
      typeof result.error === 'string'
      ? result.error
      : 'Could not verify this email address. Please try again.'
    throw new Error(message)
  }

  if (
    typeof result !== 'object' ||
    result === null ||
    !('available' in result) ||
    result.available !== true
  ) {
    throw new Error('Could not verify this email address. Please try again.')
  }

  return true
}

export default function OnboardingPage() {
  const router = useRouter()
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [businessData, setBusinessData] = useState({
    businessName: '',
    ownerFirstName: '',
    ownerLastName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    address: '',
    logoUrl: '',
  })
  const [selectedServices, setSelectedServices] = useState<string[]>([])
  const [selectedPricingPlan, setSelectedPricingPlan] = useState<'payg'>('payg')
  const [pricingSettings, setPricingSettings] = useState<PricingSettings | null>(null)
  const [pricingSettingsError, setPricingSettingsError] = useState('')
  const [pricingSettingsAttempt, setPricingSettingsAttempt] = useState(0)
  const [isLoadingPricingSettings, setIsLoadingPricingSettings] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isCheckingEmail, setIsCheckingEmail] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [confirmationRequired, setConfirmationRequired] = useState(false)
  const [isResendingConfirmation, setIsResendingConfirmation] = useState(false)
  const [confirmationResendMessage, setConfirmationResendMessage] = useState('')
  const [registrationMessage, setRegistrationMessage] = useState('')
  const [logoNeedsUpload, setLogoNeedsUpload] = useState(false)

  useEffect(() => {
    if (step !== 4) return

    let active = true
    const loadPricingSettings = async () => {
      setIsLoadingPricingSettings(true)
      setPricingSettings(null)
      setPricingSettingsError('')
      try {
        const response = await fetch('/api/onboarding/pricing', { cache: 'no-store' })
        let result: unknown
        try {
          result = await response.json()
        } catch {
          throw new Error('Could not load pricing options. Please try again.')
        }

        if (!response.ok) {
          const message = isRecord(result) && typeof result.error === 'string'
            ? result.error
            : 'Could not load pricing options. Please try again.'
          throw new Error(message)
        }

        if (
          !isRecord(result) ||
          typeof result.paygFeePercent !== 'number' ||
          !Number.isFinite(result.paygFeePercent) ||
          result.paygFeePercent < 0 ||
          result.paygFeePercent > 100 ||
          typeof result.subscriptionMonthlyFeeKobo !== 'number' ||
          !Number.isSafeInteger(result.subscriptionMonthlyFeeKobo) ||
          result.subscriptionMonthlyFeeKobo <= 0 ||
          typeof result.subscriptionTransactionFeePercent !== 'number' ||
          !Number.isFinite(result.subscriptionTransactionFeePercent) ||
          result.subscriptionTransactionFeePercent < 0 ||
          result.subscriptionTransactionFeePercent > 100
        ) {
          throw new Error('Pricing options are unavailable. Please try again later.')
        }

        if (active) {
          setPricingSettings({
            paygFeePercent: result.paygFeePercent,
            subscriptionMonthlyFeeKobo: result.subscriptionMonthlyFeeKobo,
            subscriptionTransactionFeePercent: result.subscriptionTransactionFeePercent,
          })
        }
      } catch (error) {
        if (active) {
          setPricingSettingsError(
            error instanceof Error ? error.message : 'Could not load pricing options. Please try again.'
          )
        }
      } finally {
        if (active) setIsLoadingPricingSettings(false)
      }
    }

    void loadPricingSettings()
    return () => { active = false }
  }, [step, pricingSettingsAttempt])

  const serviceOptions = [
    { name: 'Barbing', detail: 'Cuts, fades & grooming', icon: Scissors },
    { name: 'Spa', detail: 'Treatments & wellness', icon: Sparkles },
    { name: 'Hair dressing', detail: 'Styling, color & care', icon: Wand2 },
  ]

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/') || file.size > 100 * 1024) {
      setSubmitError('Please choose an image file smaller than 100 KB.')
      return
    }
    setSubmitError('')
    const reader = new FileReader()
    reader.onload = (event) => {
      const base64Url = event.target?.result as string
      setBusinessData((prev) => ({ ...prev, logoUrl: base64Url }))
    }
    reader.readAsDataURL(file)
  }

  const toggleService = (name: string) => {
    setSelectedServices((prev) =>
      prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name]
    )
  }

  const handleResendConfirmation = async () => {
    setConfirmationResendMessage('')
    setIsResendingConfirmation(true)
    try {
      const { error } = await createSupabaseClient().auth.resend({
        type: 'signup',
        email: businessData.email.trim(),
        options: {
          emailRedirectTo: new URL('/login', window.location.origin).toString(),
        },
      })
      if (error) throw error
    } catch (error) {
      console.error('Confirmation email resend failed:', error)
      setConfirmationResendMessage(
        error instanceof Error ? error.message : 'Could not resend the confirmation email. Please try again later.'
      )
    } finally {
      setIsResendingConfirmation(false)
    }
  }

  const handleComplete = async () => {
    setSubmitError('')
    setConfirmationRequired(false)

    const email = businessData.email.trim()
    if (!email || !businessData.password) {
      setSubmitError('Enter your email address and password to create your account.')
      setStep(2)
      return
    }
    if (businessData.password !== businessData.confirmPassword) {
      setSubmitError('Your passwords do not match.')
      setStep(2)
      return
    }
    if (
      selectedServices.length === 0 ||
      selectedServices.some((selected) => !serviceOptions.some((option) => option.name === selected))
    ) {
      setSubmitError('Choose at least one supported service: Barbing, Spa, or Hair dressing.')
      setStep(3)
      return
    }
    if (selectedPricingPlan !== 'payg') {
      setSubmitError('Choose a pricing plan before completing registration.')
      setStep(4)
      return
    }

    setIsSubmitting(true)
    const uniqueId = generateBusinessId()
    const businessName = businessData.businessName.trim() || 'My Studio'
    const ownerName = `${businessData.ownerFirstName.trim()} ${businessData.ownerLastName.trim()}`.trim() || 'Studio Owner'
    const uniqueSlug = generateUniqueSlug(businessName, uniqueId)

    try {
      const emailAvailable = await checkBusinessEmailAvailability(email)
      if (!emailAvailable) {
        setSubmitError(duplicateEmailMessage)
        setStep(2)
        return
      }

      const supabase = createSupabaseClient()
      const { data, error } = await supabase.auth.signUp({
        email,
        password: businessData.password,
        options: {
          emailRedirectTo: new URL('/login', window.location.origin).toString(),
          data: {
            business_id: uniqueId,
            business_slug: uniqueSlug,
            business_name: businessName,
            registration_success_message: "You're successfully registered on Booka.",
            welcome_message: `Welcome to Booka, ${businessName}. Your business profile is ready. You're all set to manage your appointments, services, and clients.`,
            welcome_popup_pending: true,
            owner_name: ownerName,
            owner_first_name: businessData.ownerFirstName.trim(),
            owner_last_name: businessData.ownerLastName.trim(),
            phone: businessData.phone.trim(),
            address: businessData.address.trim(),
            selected_services: selectedServices,
            pricing_plan: selectedPricingPlan,
          },
        },
      })

      if (error) {
        if (error.message.toLowerCase().includes('already registered')) {
          setSubmitError(duplicateEmailMessage)
          setStep(2)
          return
        }
        setSubmitError(error.message)
        return
      }

      if (!data.user) {
        throw new Error('Supabase did not return the registered account.')
      }

      if (data.user.identities?.length === 0) {
        setSubmitError('This email may already be registered. Use another email address or log in to your existing account.')
        setStep(2)
        return
      }

      let needsManualLogoUpload = false
      if (data.session) {
        if (businessData.logoUrl) await saveBusinessLogo(data.user.id, businessData.logoUrl)
        const { error: signOutError } = await supabase.auth.signOut()
        if (signOutError) throw signOutError
      } else if (businessData.logoUrl) {
        try {
          window.localStorage.setItem(`booka:pending-logo:${uniqueId}`, businessData.logoUrl)
          window.localStorage.setItem(
            `booka:pending-logo-email:${email.toLowerCase()}`,
            businessData.logoUrl
          )
        } catch (error) {
          console.error('Could not preserve the onboarding logo until login:', error)
          needsManualLogoUpload = true
        }
      }

      const successMessage = data.user.user_metadata.registration_success_message
      if (typeof successMessage !== 'string' || !successMessage.trim()) {
        throw new Error('Supabase did not return the registration confirmation message.')
      }
      setRegistrationMessage(successMessage)
      setConfirmationRequired(!data.session)
      setLogoNeedsUpload(needsManualLogoUpload)
      setBusinessData((current) => ({ ...current, password: '', confirmPassword: '' }))
      setStep(5)
    } catch (error) {
      console.error('Account registration failed:', error)
      setSubmitError(error instanceof Error ? error.message : 'Could not create your account. Check your connection and try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen lg:h-screen lg:overflow-hidden bg-[#f8f5f0] text-[#1e1c1a] no-scrollbar">
      {/* Dark Sidebar Panel (Present on desktop across all steps) */}
      <aside className="hidden w-[38%] flex-col justify-between bg-[#1e1c1a] p-8 lg:p-10 text-white lg:flex h-full no-scrollbar">
        <Logo light />
        <div>
          <p className="eyebrow text-[#efb49f]">
            {step === 1 && '01 / Registration'}
            {step === 2 && '02 / Profile & Security'}
            {step === 3 && '03 / Services'}
            {step === 4 && '04 / Pricing plan'}
            {step === 5 && '05 / Complete'}
          </p>
          <h1 className="mt-5 max-w-[390px] text-5xl lg:text-6xl font-medium leading-[.95] tracking-[-.07em]">
            Build your <em className="font-serif not-italic text-[#e89b80]">place</em> on Booka.
          </h1>
          <p className="mt-5 max-w-[360px] text-sm lg:text-base leading-6 lg:leading-7 text-white/60">
            {step === 1 && 'Set up your details and let customers discover your services with confidence.'}
            {step === 2 && 'Upload your business logo, contact details, and secure your owner account.'}
            {step === 3 && 'Choose your services, then select a plan before your booking page goes live.'}
            {step === 4 && 'Choose how you want Booka to charge for your bookings.'}
            {step === 5 && 'Your registration is complete. Log in to continue to your Booka backoffice.'}
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-white/40">
          <span className="size-2 rounded-full bg-[#e89b80]" />
          Takes about 3 minutes · Booka for business
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex flex-1 flex-col justify-between h-full overflow-y-auto no-scrollbar">
        {/* Top Header */}
        <div className="flex items-center justify-between px-6 py-4 lg:px-10 lg:py-5">
          <div className="flex items-center gap-2">
            <Logo className="sm:hidden" />
            {step !== 5 && (
              <button
                onClick={() => {
                  if (step === 2) setStep(1)
                  else if (step === 3) setStep(2)
                  else if (step === 4) setStep(3)
                  else router.push('/')
                }}
                className="hidden items-center gap-1.5 text-sm font-semibold text-[#1e1c1a] transition hover:text-[#d46b4f] sm:inline-flex"
              >
                <ChevronLeft size={18} /> Back
              </button>
            )}
          </div>
          <div className="flex items-center gap-4 text-sm text-[#8c847c]">
            <span className="hidden sm:inline">Step {step} of 5</span>
            <span className="hidden text-xs sm:inline">·</span>
            <span>
              <span className="hidden sm:inline">Already have an account?{' '}</span>
              <Link href="/login" className="font-semibold text-[#1e1c1a] hover:underline">
                Log in
              </Link>
            </span>
          </div>
        </div>

        {/* Dynamic Form Area */}
        <div className="mx-auto w-full max-w-xl px-6 py-2 my-auto no-scrollbar">
          {/* Progress bar pills */}
          <div className="mb-5 flex gap-2">
            <span className={cn('h-1.5 w-16 rounded-full transition-colors', step >= 1 ? 'bg-[#d46b4f]' : 'bg-[#ded8cf]')} />
            <span className={cn('h-1.5 w-16 rounded-full transition-colors', step >= 2 ? 'bg-[#d46b4f]' : 'bg-[#ded8cf]')} />
            <span className={cn('h-1.5 w-16 rounded-full transition-colors', step >= 3 ? 'bg-[#d46b4f]' : 'bg-[#ded8cf]')} />
            <span className={cn('h-1.5 w-16 rounded-full transition-colors', step >= 4 ? 'bg-[#d46b4f]' : 'bg-[#ded8cf]')} />
            <span className={cn('h-1.5 w-16 rounded-full transition-colors', step >= 5 ? 'bg-[#d46b4f]' : 'bg-[#ded8cf]')} />
          </div>

          {submitError && (
            <p role="alert" className="mb-4 rounded-xl bg-[#fff0eb] px-4 py-3 text-sm text-[#a9432e]">
              {submitError}
            </p>
          )}
          {/* STEP 1: BUSINESS & OWNER DETAILS */}
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <p className="eyebrow text-[#d46b4f]">01 / Your details</p>
                <h2 className="mt-2 text-3xl lg:text-4xl font-medium tracking-[-.06em]">Tell us about your place.</h2>
                <p className="mt-1 text-sm text-[#756f69]">
                  Create the owner profile you'll use to manage bookings and receive payments.
                </p>
              </div>

              <form
                className="space-y-3.5"
                onSubmit={(e) => {
                  e.preventDefault()
                  setSubmitError('')
                  if (
                    !businessData.businessName.trim() ||
                    !businessData.ownerFirstName.trim() ||
                    !businessData.ownerLastName.trim() ||
                    !businessData.address.trim()
                  ) {
                    setSubmitError('Complete all required fields before continuing.')
                    return
                  }
                  setStep(2)
                }}
              >
                {/* Business name - full width */}
                <label className="block space-y-1">
                  <span className="text-sm font-medium">Business name</span>
                  <input
                    required
                    value={businessData.businessName}
                    onChange={(e) => setBusinessData({ ...businessData, businessName: e.target.value })}
                    placeholder="e.g. The Common Room"
                    className="w-full rounded-[14px] border border-[#ded8cf] bg-white px-4 py-2.5 text-sm transition focus:border-[#d46b4f] focus:outline-none"
                  />
                </label>

                {/* First name & Last name beside each other */}
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-sm font-medium">First name</span>
                    <input
                      required
                      value={businessData.ownerFirstName}
                      onChange={(e) => setBusinessData({ ...businessData, ownerFirstName: e.target.value })}
                      placeholder="First name"
                      className="w-full rounded-[14px] border border-[#ded8cf] bg-white px-4 py-2.5 text-sm transition focus:border-[#d46b4f] focus:outline-none"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-sm font-medium">Last name</span>
                    <input
                      required
                      value={businessData.ownerLastName}
                      onChange={(e) => setBusinessData({ ...businessData, ownerLastName: e.target.value })}
                      placeholder="Last name"
                      className="w-full rounded-[14px] border border-[#ded8cf] bg-white px-4 py-2.5 text-sm transition focus:border-[#d46b4f] focus:outline-none"
                    />
                  </label>
                </div>

                {/* Studio / business address */}
                <label className="block space-y-1">
                  <span className="text-sm font-medium">Studio / business address</span>
                  <input
                    required
                    value={businessData.address}
                    onChange={(e) => setBusinessData({ ...businessData, address: e.target.value })}
                    placeholder="e.g. 14 Admiralty Way, Lekki Phase 1, Lagos"
                    className="w-full rounded-[14px] border border-[#ded8cf] bg-white px-4 py-2.5 text-sm transition focus:border-[#d46b4f] focus:outline-none"
                  />
                </label>

                <div className="pt-2 flex gap-3">
                  <button
                    type="submit"
                    className="flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-[#d46b4f] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#c6604f]"
                  >
                    Next: Profile & Security
                    <ArrowRight size={15} />
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* STEP 2: PROFILE & SECURITY (Logo upload, Email & Phone, Password, Confirm Password) */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <p className="eyebrow text-[#d46b4f]">02 / Profile & Security</p>
                <h2 className="mt-2 text-3xl lg:text-4xl font-medium tracking-[-.06em]">Profile & security.</h2>
                <p className="mt-1 text-sm text-[#756f69]">
                  Upload your brand logo, add your contact details, and set a password to secure your owner account.
                </p>
              </div>

              <form
                className="space-y-3.5"
                onSubmit={async (e) => {
                  e.preventDefault()
                  setSubmitError('')
                  if (!businessData.email.trim() || !businessData.phone.trim()) {
                    setSubmitError('Enter your email address and phone number before continuing.')
                    return
                  }
                  if (!businessData.password || !businessData.confirmPassword) {
                    setSubmitError('Enter and confirm your password before continuing.')
                    return
                  }
                  if (businessData.password !== businessData.confirmPassword) {
                    setSubmitError('Your passwords do not match.')
                    return
                  }
                  setIsCheckingEmail(true)
                  try {
                    const emailAvailable = await checkBusinessEmailAvailability(businessData.email.trim())
                    if (!emailAvailable) {
                      setSubmitError(duplicateEmailMessage)
                      return
                    }
                    setStep(3)
                  } catch (error) {
                    console.error('Business email availability check failed:', error)
                    setSubmitError(
                      error instanceof Error ? error.message : 'Could not verify this email address. Please try again.'
                    )
                  } finally {
                    setIsCheckingEmail(false)
                  }
                }}
              >
                {/* Upload Logo Card */}
                <div>
                  <span className="mb-1 block text-sm font-medium">Brand logo <span className="text-xs font-normal text-[#8c847c]">(optional)</span></span>
                  <div className="flex items-center gap-4 rounded-2xl border border-dashed border-[#ded8cf] bg-[#fffaf8] p-3">
                    <div className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#ded8cf] bg-white">
                      {businessData.logoUrl ? (
                        <img src={businessData.logoUrl} alt="Logo preview" className="size-full object-contain p-1" />
                      ) : (
                        <Upload size={18} className="text-[#8c847c]" />
                      )}
                    </div>
                    <div className="flex flex-1 items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-[#1e1c1a]">Business Logo</p>
                        <p className="text-xs text-[#8c847c]">PNG, JPG, or SVG for your booking page</p>
                      </div>
                      <label className="cursor-pointer rounded-full border border-[#ded8cf] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1e1c1a] shadow-sm transition hover:border-[#d46b4f] hover:text-[#d46b4f]">
                        <span>{businessData.logoUrl ? 'Change logo' : 'Upload logo'}</span>
                        <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
                      </label>
                    </div>
                  </div>
                </div>

                {/* Contact: Email & Phone beside each other */}
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-sm font-medium">Email address</span>
                    <input
                      type="email"
                      required
                      disabled={isCheckingEmail}
                      value={businessData.email}
                      onChange={(e) => {
                        setBusinessData({ ...businessData, email: e.target.value })
                        setSubmitError('')
                      }}
                      placeholder="owner@yourplace.com"
                      className="w-full rounded-[14px] border border-[#ded8cf] bg-white px-4 py-2.5 text-sm transition focus:border-[#d46b4f] focus:outline-none"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-sm font-medium">Phone number</span>
                    <input
                      type="tel"
                      required
                      value={businessData.phone}
                      onChange={(e) => setBusinessData({ ...businessData, phone: e.target.value })}
                      placeholder="+234 800 000 0000"
                      className="w-full rounded-[14px] border border-[#ded8cf] bg-white px-4 py-2.5 text-sm transition focus:border-[#d46b4f] focus:outline-none"
                    />
                  </label>
                </div>

                {/* Password & Confirm password beside each other */}
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-sm font-medium">Password</span>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={businessData.password}
                        onChange={(e) => setBusinessData({ ...businessData, password: e.target.value })}
                        placeholder="••••••••"
                        className="w-full rounded-[14px] border border-[#ded8cf] bg-white px-4 py-2.5 pr-10 text-sm transition focus:border-[#d46b4f] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#8c847c] transition hover:text-[#1e1c1a]"
                        aria-label="Toggle password visibility"
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-sm font-medium">Confirm password</span>
                    <div className="relative">
                      <input
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        value={businessData.confirmPassword}
                        onChange={(e) => setBusinessData({ ...businessData, confirmPassword: e.target.value })}
                        placeholder="••••••••"
                        className="w-full rounded-[14px] border border-[#ded8cf] bg-white px-4 py-2.5 pr-10 text-sm transition focus:border-[#d46b4f] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#8c847c] transition hover:text-[#1e1c1a]"
                        aria-label="Toggle confirm password visibility"
                      >
                        {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </label>
                </div>

                {businessData.password && businessData.confirmPassword && businessData.password !== businessData.confirmPassword && (
                  <p className="text-xs font-medium text-[#d46b4f]">Passwords do not match</p>
                )}

                <div className="pt-2 flex gap-3">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="rounded-full border border-[#ded8cf] px-5 py-3 text-sm font-semibold transition hover:bg-white"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={isCheckingEmail}
                    className="flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-[#d46b4f] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#c6604f] disabled:opacity-60"
                  >
                    {isCheckingEmail ? 'Checking email...' : 'Next: Choose services'}
                    {!isCheckingEmail && <ArrowRight size={15} />}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* STEP 3: SERVICES */}
          {step === 3 && (
            <div className="space-y-4">
              <div>
                <p className="eyebrow text-[#d46b4f]">03 / Services</p>
                <h2 className="mt-2 text-3xl lg:text-4xl font-medium tracking-[-.06em]">What type of service do you offer?</h2>
                <p className="mt-1 text-sm text-[#756f69]">
                  Choose at least one service you offer now. You can add or adjust services in the dashboard anytime.
                </p>
              </div>

              {/* Service cards */}
              <div className="grid gap-3">
                {serviceOptions.map(({ name, detail, icon: Icon }) => {
                  const isSelected = selectedServices.includes(name)
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => toggleService(name)}
                      className={cn(
                        'flex items-center gap-4 rounded-2xl border p-4 text-left transition',
                        isSelected
                          ? 'border-[#d46b4f] bg-[#fff8f5] shadow-[0_8px_20px_rgba(212,107,79,.10)]'
                          : 'border-[#ded8cf] bg-white hover:border-[#caa08f]'
                      )}
                    >
                      <span
                        className={cn(
                          'grid size-10 place-items-center rounded-xl',
                          isSelected ? 'bg-[#d46b4f] text-white' : 'bg-[#f1ebe4] text-[#d46b4f]'
                        )}
                      >
                        <Icon size={18} />
                      </span>
                      <span className="flex-1">
                        <span className="block text-sm font-semibold">{name}</span>
                        <span className="mt-0.5 block text-xs text-[#8c847c]">{detail}</span>
                      </span>
                      <span
                        className={cn(
                          'grid size-5 place-items-center rounded-md border transition',
                          isSelected
                            ? 'border-[#d46b4f] bg-[#d46b4f] text-white shadow-sm'
                            : 'border-[#cfc7be] bg-white text-transparent hover:border-[#8c847c]'
                        )}
                      >
                        <Check size={12} strokeWidth={3} />
                      </span>
                    </button>
                  )
                })}
              </div>

              {/* Navigation buttons */}
              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="rounded-full border border-[#ded8cf] px-5 py-3 text-sm font-semibold transition hover:bg-white"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={selectedServices.length === 0}
                  onClick={() => {
                    setSubmitError('')
                    setStep(4)
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-[#1e1c1a] px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-[#d46b4f] disabled:opacity-40"
                >
                  Choose pricing plan <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div>
                <p className="eyebrow text-[#d46b4f]">04 / Pricing plan</p>
                <h2 className="mt-2 text-3xl lg:text-4xl font-medium tracking-[-.06em]">Choose how you want to pay.</h2>
                <p className="mt-1 text-sm text-[#756f69]">
                  Select the plan that works best for your business. No plan is selected for you.
                </p>
              </div>

              {pricingSettingsError && (
                <div className="rounded-xl bg-[#fff0eb] px-4 py-3 text-sm text-[#a9432e]">
                  <p role="alert">{pricingSettingsError}</p>
                  <button
                    type="button"
                    onClick={() => setPricingSettingsAttempt((attempt) => attempt + 1)}
                    className="mt-2 font-semibold underline"
                  >
                    Try again
                  </button>
                </div>
              )}

              {isLoadingPricingSettings && (
                <p role="status" className="rounded-xl bg-white px-4 py-3 text-sm text-[#756f69]">
                  Loading current pricing...
                </p>
              )}

              {pricingSettings && (
                <fieldset className="grid gap-3">
                  <legend className="sr-only">Choose a pricing plan</legend>
                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition',
                      selectedPricingPlan === 'payg'
                        ? 'border-[#d46b4f] bg-[#fff8f5] shadow-[0_8px_20px_rgba(212,107,79,.10)]'
                        : 'border-[#ded8cf] bg-white hover:border-[#caa08f]'
                    )}
                  >
                    <input
                      type="radio"
                      name="pricing-plan"
                      value="payg"
                      checked={selectedPricingPlan === 'payg'}
                      onChange={() => setSelectedPricingPlan('payg')}
                      className="mt-1 accent-[#d46b4f]"
                    />
                    <span>
                      <span className="block text-sm font-semibold">Pay as you go</span>
                      <span className="mt-1 block text-xs leading-5 text-[#756f69]">
                        {pricingSettings.paygFeePercent}% of each booking. No monthly subscription.
                      </span>
                    </span>
                  </label>
                  <div className="rounded-2xl border border-[#ded8cf] bg-[#fbfaf7] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="block text-sm font-semibold text-[#1e1c1a]">Monthly subscription</span>
                      <span className="rounded-full bg-[#f1ece5] px-2.5 py-0.5 text-[11px] font-semibold text-[#756f69]">
                        On demand
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-5 text-[#756f69]">
                      ₦{(pricingSettings.subscriptionMonthlyFeeKobo / 100).toLocaleString('en-NG')} per month plus {pricingSettings.subscriptionTransactionFeePercent}% per booking.
                    </p>
                    <p className="mt-2 text-xs leading-5 text-[#756f69]">
                      Monthly subscriptions are available on demand. Contact{' '}
                      <a href="mailto:support@booka.com?subject=Monthly%20Subscription%20Request" className="font-semibold text-[#d46b4f] underline">
                        Booka support
                      </a>{' '}
                      or open a support ticket in your dashboard to request one.
                    </p>
                  </div>
                </fieldset>
              )}

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  disabled={isSubmitting}
                  className="rounded-full border border-[#ded8cf] px-5 py-3 text-sm font-semibold transition hover:bg-white disabled:opacity-50"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={!pricingSettings || isLoadingPricingSettings || Boolean(pricingSettingsError) || !selectedPricingPlan || isSubmitting}
                  onClick={handleComplete}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-[#1e1c1a] px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-[#d46b4f] disabled:opacity-40"
                >
                  {isSubmitting ? 'Creating account...' : 'Complete registration'}
                  {!isSubmitting && <ArrowRight size={15} />}
                </button>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="rounded-[28px] border border-[#e5ddd4] bg-[#fffdf9] p-7 text-center shadow-sm sm:p-10">
              <div className="mx-auto grid size-16 place-items-center rounded-[22px] bg-[#e7f2ea] text-[#528361]">
                <Check size={28} />
              </div>
              <p className="eyebrow mt-6 text-[#528361]">Registration complete</p>
              <h2 className="mt-3 text-3xl font-medium tracking-[-.06em]">{registrationMessage}</h2>
              <p className="mx-auto mt-4 max-w-[380px] text-sm leading-7 text-[#756f69]">
                {confirmationRequired
                  ? `Check ${businessData.email.trim()} for a confirmation link. Confirm your email, then log in to your backoffice.`
                  : 'Your account is ready. Log in to open your backoffice.'}
              </p>
              {confirmationRequired && (
                <>
                  <button
                    type="button"
                    onClick={handleResendConfirmation}
                    disabled={isResendingConfirmation}
                    className="mt-4 text-sm font-semibold text-[#d46b4f] underline-offset-4 hover:underline disabled:opacity-50"
                  >
                    {isResendingConfirmation ? 'Sending...' : 'Resend confirmation email'}
                  </button>
                  {confirmationResendMessage && (
                    <p role="status" className="mt-3 text-xs leading-5 text-[#756f69]">
                      {confirmationResendMessage}
                    </p>
                  )}
                </>
              )}
              {logoNeedsUpload && (
                <p className="mt-3 text-xs leading-5 text-[#8c847c]">
                  We couldn&apos;t save your logo for later automatically. After confirming your email and logging in, upload it from Dashboard → Settings.
                </p>
              )}
              <Link
                href="/login"
                className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#1e1c1a] px-6 py-4 text-sm font-semibold text-white transition hover:bg-[#d46b4f]"
              >
                Continue to login <ArrowRight size={16} />
              </Link>
            </div>
          )}
        </div>

        {/* Footer info */}
        <div className="py-3 px-6 text-center text-xs text-[#8c847c]">
          By signing up, you agree to Booka&apos;s Owner Terms & Privacy Policy.
        </div>
      </main>
    </div>
  )
}