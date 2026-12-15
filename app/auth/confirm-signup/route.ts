import { createClient, type EmailOtpType } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

const CONFIRMATION_WINDOW_MS = 24 * 60 * 60 * 1000

export async function GET(request: Request) {
  const url = new URL(request.url)
  const tokenHash = url.searchParams.get('token_hash')?.trim() ?? ''
  const email = url.searchParams.get('email')?.trim().toLowerCase() ?? ''
  const rawType = url.searchParams.get('type')?.trim().toLowerCase() ?? ''

  if (!tokenHash || tokenHash.length > 2048) {
    return NextResponse.redirect(new URL('/login?confirmation=invalid', url.origin))
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !publishableKey) {
    return NextResponse.redirect(new URL('/login?confirmation=invalid', url.origin))
  }

  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && serviceRoleKey) {
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const { data: pendingConfirmation, error } = await adminClient
      .from('signup_confirmation_links')
      .select('sent_at')
      .eq('email', email)
      .maybeSingle()

    if (!error && pendingConfirmation) {
      const sentAt = Date.parse(pendingConfirmation.sent_at)
      if (Number.isFinite(sentAt) && Date.now() - sentAt >= CONFIRMATION_WINDOW_MS) {
        return NextResponse.redirect(new URL('/login?confirmation=invalid', url.origin))
      }
    }
  }

  const authClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const typesToTry: EmailOtpType[] =
    rawType === 'email' ? ['email', 'signup'] : ['signup', 'email']

  for (const type of typesToTry) {
    const { error } = await authClient.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    })
    if (!error) {
      return NextResponse.redirect(new URL('/login?confirmed=1', url.origin))
    }
  }

  return NextResponse.redirect(new URL('/login?confirmation=invalid', url.origin))
}
