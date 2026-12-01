import { createClient, type EmailOtpType } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

const CONFIRMATION_WINDOW_MS = 24 * 60 * 60 * 1000

function redirectTo(request: Request, path: string) {
  return NextResponse.redirect(new URL(path, request.url))
}

export async function GET(request: Request) {
  const url = new URL(request.url)
  const tokenHash = url.searchParams.get('token_hash')
  const email = url.searchParams.get('email')?.trim().toLowerCase()
  const rawType = url.searchParams.get('type')?.trim().toLowerCase()

  if (!tokenHash || tokenHash.length > 2048) {
    return redirectTo(request, '/confirmation-expired')
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !publishableKey) {
    console.error('Signup confirmation is not configured.')
    return redirectTo(request, '/confirmation-expired')
  }

  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && serviceRoleKey) {
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const { data: pendingConfirmation, error: lookupError } = await adminClient
      .from('signup_confirmation_links')
      .select('sent_at')
      .eq('email', email)
      .maybeSingle()

    if (lookupError) {
      console.error('Signup confirmation expiry lookup failed:', lookupError)
    } else if (pendingConfirmation) {
      const sentAt = Date.parse(pendingConfirmation.sent_at)
      if (Number.isFinite(sentAt) && Date.now() - sentAt >= CONFIRMATION_WINDOW_MS) {
        return redirectTo(request, '/confirmation-expired')
      }
    }
  }

  const authClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const typesToTry: EmailOtpType[] =
    rawType === 'email'
      ? ['email', 'signup']
      : rawType === 'signup'
        ? ['signup', 'email']
        : ['signup', 'email']

  let confirmed = false
  let lastError: unknown = null

  for (const otpType of typesToTry) {
    const { error } = await authClient.auth.verifyOtp({
      token_hash: tokenHash,
      type: otpType,
    })
    if (!error) {
      confirmed = true
      break
    }
    lastError = error
  }

  if (!confirmed) {
    console.error('Signup confirmation verifyOtp failed:', lastError)
    return redirectTo(request, '/confirmation-expired')
  }

  return redirectTo(request, '/login?confirmed=1')
}
