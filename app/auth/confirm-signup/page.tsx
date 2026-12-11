'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { Logo } from '@/components/brand/logo'

function ConfirmSignupContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const tokenHash = searchParams.get('token_hash') ?? ''
  const email = searchParams.get('email') ?? ''
  const type = searchParams.get('type') ?? 'signup'

  const confirmationStarted = useRef(false)
  const [isConfirming, setIsConfirming] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    if (confirmationStarted.current) return
    confirmationStarted.current = true

    if (!tokenHash) {
      router.replace('/confirmation-expired')
      return
    }

    const confirmEmail = async () => {
      try {
        const response = await fetch('/api/auth/confirm-signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tokenHash, email, type }),
        })
        const result = (await response.json()) as { confirmed?: boolean; expired?: boolean; error?: string }

        if (response.ok && result.confirmed) {
          router.replace('/login?confirmed=1')
          return
        }

        if (result.expired) {
          router.replace('/confirmation-expired')
          return
        }

        setErrorMessage(result.error || 'Could not confirm your email. Please request a new link.')
      } catch {
        setErrorMessage('Network error while confirming your email. Please try again.')
      } finally {
        setIsConfirming(false)
      }
    }

    void confirmEmail()
  }, [email, router, tokenHash, type])

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f5f0] px-6 py-12 text-[#1e1c1a]">
      <section className="w-full max-w-md rounded-3xl border border-[#e4ddd5] bg-white p-8 shadow-sm">
        <Logo />
        {isConfirming && (
          <div className="mt-8 grid size-12 place-items-center rounded-2xl bg-[#f3eee8] text-[#756f69]">
            <Loader2 size={24} className="animate-spin" />
          </div>
        )}
        <h1 className="mt-5 text-3xl font-medium tracking-[-.05em]">
          {isConfirming ? 'Confirming your email' : 'Email confirmation'}
        </h1>
        <p className="mt-3 text-sm leading-6 text-[#756f69]">
          {isConfirming
            ? `We’re verifying your Booka account${email ? ` (${email})` : ''}. You’ll be redirected to login automatically.`
            : 'We could not confirm your email.'}
        </p>

        {errorMessage && (
          <p role="alert" className="mt-5 rounded-xl bg-[#fff0eb] px-4 py-3 text-sm text-[#a9432e]">
            {errorMessage}
          </p>
        )}

        {!isConfirming && (
          <Link href="/confirmation-expired" className="mt-5 inline-block text-xs font-semibold text-[#756f69] hover:underline">
            Request a new confirmation link
          </Link>
        )}
      </section>
    </main>
  )
}

export default function ConfirmSignupPage() {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-screen place-items-center bg-[#f8f5f0] text-sm text-[#756f69]">
          Loading confirmation…
        </main>
      }
    >
      <ConfirmSignupContent />
    </Suspense>
  )
}
