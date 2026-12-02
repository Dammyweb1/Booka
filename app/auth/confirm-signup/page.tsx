'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowRight, CheckCircle2 } from 'lucide-react'
import { Logo } from '@/components/brand/logo'

function ConfirmSignupContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const tokenHash = searchParams.get('token_hash') ?? ''
  const email = searchParams.get('email') ?? ''
  const type = searchParams.get('type') ?? 'signup'

  const [isConfirming, setIsConfirming] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  const handleConfirm = async () => {
    if (!tokenHash) {
      router.replace('/confirmation-expired')
      return
    }

    setIsConfirming(true)
    setErrorMessage('')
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

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f5f0] px-6 py-12 text-[#1e1c1a]">
      <section className="w-full max-w-md rounded-3xl border border-[#e4ddd5] bg-white p-8 shadow-sm">
        <Logo />
        <div className="mt-8 grid size-12 place-items-center rounded-2xl bg-[#e7f2ea] text-[#528361]">
          <CheckCircle2 size={24} />
        </div>
        <h1 className="mt-5 text-3xl font-medium tracking-[-.05em]">Confirm your email</h1>
        <p className="mt-3 text-sm leading-6 text-[#756f69]">
          Click the button below to verify your Booka account{email ? ` (${email})` : ''} and continue to login.
        </p>

        {errorMessage && (
          <p role="alert" className="mt-5 rounded-xl bg-[#fff0eb] px-4 py-3 text-sm text-[#a9432e]">
            {errorMessage}
          </p>
        )}

        <button
          type="button"
          onClick={handleConfirm}
          disabled={isConfirming}
          className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#1e1c1a] px-4 py-3.5 text-sm font-semibold text-white transition hover:bg-[#d46b4f] disabled:opacity-60"
        >
          {isConfirming ? 'Confirming...' : 'Confirm email & go to login'}
          <ArrowRight size={16} />
        </button>

        <Link href="/confirmation-expired" className="mt-5 inline-block text-xs font-semibold text-[#756f69] hover:underline">
          Link not working? Request a new confirmation link
        </Link>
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
