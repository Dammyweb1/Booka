import { createClient } from '@supabase/supabase-js'

interface NotifyPayload {
  event: 'created' | 'resolved'
  businessId: string
  ticketId?: number
  subject: string
  description?: string
  category?: string
  priority?: string
  status?: string
  resolution?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  if (
    !isRecord(body) ||
    !['created', 'resolved'].includes(String(body.event)) ||
    typeof body.businessId !== 'string' ||
    !body.businessId.trim() ||
    typeof body.subject !== 'string' ||
    !body.subject.trim()
  ) {
    return Response.json({ error: 'Missing required notification fields.' }, { status: 400 })
  }

  const payload: NotifyPayload = {
    event: body.event as 'created' | 'resolved',
    businessId: body.businessId.trim(),
    ticketId: typeof body.ticketId === 'number' ? body.ticketId : undefined,
    subject: body.subject.trim(),
    description: typeof body.description === 'string' ? body.description.trim() : undefined,
    category: typeof body.category === 'string' ? body.category.trim() : undefined,
    priority: typeof body.priority === 'string' ? body.priority.trim() : undefined,
    status: typeof body.status === 'string' ? body.status.trim() : undefined,
    resolution: typeof body.resolution === 'string' ? body.resolution.trim() : undefined,
  }

  const authorization = request.headers.get('authorization')
  const accessToken = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!accessToken || !url || !publishableKey || !serviceRoleKey) {
    return Response.json({ error: 'Server authentication is not configured.' }, { status: 500 })
  }

  try {
    const userClient = createClient(url, publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    })
    const { data: authData, error: authError } = await userClient.auth.getUser()
    if (authError || !authData.user) {
      return Response.json({ error: 'Unauthorized.' }, { status: 401 })
    }

    const adminClient = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    const { data: adminRow, error: adminError } = await adminClient
      .from('platform_admins')
      .select('role, is_active')
      .eq('id', authData.user.id)
      .maybeSingle()

    if (
      adminError ||
      !adminRow ||
      !adminRow.is_active ||
      !['superadmin', 'operations', 'support'].includes(adminRow.role)
    ) {
      return Response.json({ error: 'Forbidden.' }, { status: 403 })
    }

    const { data: business, error: bizError } = await adminClient
      .from('businesses')
      .select('business_name, owner_name, email')
      .eq('business_id', payload.businessId)
      .maybeSingle()

    if (bizError) throw bizError
    if (!business?.email) {
      return Response.json({ sent: false, skipped: true, reason: 'Studio email not found.' })
    }

    const resendApiKey = process.env.RESEND_API_KEY
    if (!resendApiKey) {
      return Response.json({ sent: false, skipped: true, reason: 'RESEND_API_KEY is not configured.' })
    }

    const fromEmail =
      process.env.SUPPORT_FROM_EMAIL ||
      process.env.RESEND_FROM_EMAIL ||
      'Booka Support <onboarding@resend.dev>'
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://usebooka.com').replace(/\/+$/, '')
    const ticketRef = payload.ticketId ? `#${payload.ticketId}` : ''
    const isResolved = payload.event === 'resolved'

    const emailSubject = isResolved
      ? `[Booka Support] Ticket ${ticketRef} ${payload.status === 'closed' ? 'closed' : 'resolved'}: ${payload.subject}`
      : `[Booka Support] New ticket ${ticketRef}: ${payload.subject}`

    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; color: #1e1c1a; line-height: 1.6;">
        <p style="font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: #c0593c; font-weight: 700;">Booka Support</p>
        <h2 style="margin: 8px 0 16px; font-size: 20px;">
          ${isResolved ? `Your support ticket ${escapeHtml(ticketRef)} has been ${escapeHtml(payload.status || 'resolved')}` : `A support ticket ${escapeHtml(ticketRef)} was opened for ${escapeHtml(business.business_name)}`}
        </h2>
        <p>Hi ${escapeHtml(business.owner_name || 'there')},</p>
        <div style="background: #faf8f5; border: 1px solid #e5ddd4; border-radius: 14px; padding: 16px; margin: 16px 0;">
          <p style="margin: 0 0 6px; font-weight: 600;">${escapeHtml(payload.subject)}</p>
          ${payload.category || payload.priority ? `<p style="margin: 0 0 8px; font-size: 12px; color: #756f69;">Category: ${escapeHtml(payload.category || 'general')} · Priority: ${escapeHtml(payload.priority || 'normal')}</p>` : ''}
          ${payload.description ? `<p style="margin: 8px 0 0; font-size: 14px; color: #4f4a45;">${escapeHtml(payload.description)}</p>` : ''}
          ${payload.resolution ? `<p style="margin: 12px 0 0; padding-top: 12px; border-top: 1px solid #e5ddd4; font-size: 14px;"><strong>Resolution:</strong> ${escapeHtml(payload.resolution)}</p>` : ''}
        </div>
        <p style="font-size: 14px; color: #5b554f;">You can view all support tickets anytime in your studio dashboard under the <strong>Support</strong> tab.</p>
        <p style="margin-top: 20px;">
          <a href="${escapeHtml(siteUrl)}/dashboard" style="display: inline-block; background: #1e1c1a; color: #ffffff; text-decoration: none; padding: 10px 20px; border-radius: 999px; font-size: 13px; font-weight: 600;">Open Dashboard</a>
        </p>
      </div>
    `

    const resendResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [business.email],
        subject: emailSubject,
        html,
      }),
    })

    if (!resendResponse.ok) {
      const errText = await resendResponse.text()
      console.error('Resend API error:', errText)
      return Response.json({ sent: false, error: 'Email provider rejected request.' }, { status: 502 })
    }

    return Response.json({ sent: true })
  } catch (error) {
    console.error('Support notify error:', error)
    return Response.json(
      { error: error instanceof Error ? error.message : 'Could not send notification email.' },
      { status: 500 }
    )
  }
}
