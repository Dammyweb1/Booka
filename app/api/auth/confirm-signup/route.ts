import { createClient, type EmailOtpType } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

const CONFIRMATION_WINDOW_MS = 24 * 60 * 60 * 1000

export async function POST(request: Request) {
  let body: { tokenHash?: string; email?: string; type?: string }
  try {
    body = (await request.json()) as { tokenHash?: string; email?: string; type?: string }
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }

  const tokenHash = typeof body.tokenHash === 'string' ? body.tokenHash.trim() : ''
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const rawType = typeof body.type === 'string' ? body.type.trim().toLowerCase() : ''

  if (!tokenHash || tokenHash.length > 2048) {
    return NextResponse.json({ expired: true, error: 'Missing confirmation token.' }, { status: 400 })
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !publishableKey) {
    return NextResponse.json({ expired: true, error: 'Signup confirmation is not configured.' }, { status: 500 })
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
        return NextResponse.json({ expired: true, error: 'Confirmation link expired.' }, { status: 410 })
      }
    }
  }

  const authClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const typesToTry: EmailOtpType[] =
    rawType === 'email' ? ['email', 'signup'] : ['signup', 'email']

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
    return NextResponse.json({ expired: true, error: 'Confirmation link expired or already used.' }, { status: 400 })
  }

  return NextResponse.json({ confirmed: true })
}
