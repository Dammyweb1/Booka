import { createClient } from '@supabase/supabase-js'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 })
  }
  if (!isRecord(body) || typeof body.appointmentId !== 'string' || !body.appointmentId.trim()) {
    return Response.json({ error: 'Invalid booking.' }, { status: 400 })
  }

  const accessToken = request.headers.get('authorization')?.startsWith('Bearer ')
    ? request.headers.get('authorization')!.slice(7)
    : null
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!accessToken || !supabaseUrl || !publishableKey || !serviceRoleKey) {
    return Response.json({ error: 'Booking deletion is not configured.' }, { status: 503 })
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  })
  const { data: authData, error: authError } = await userClient.auth.getUser()
  if (authError || !authData.user) {
    return Response.json({ error: 'Your session has expired. Sign in again.' }, { status: 401 })
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: business, error: businessError } = await serviceClient
    .from('businesses')
    .select('business_id')
    .eq('owner_id', authData.user.id)
    .maybeSingle()
  if (businessError) {
    return Response.json({ error: 'Could not verify the business account.' }, { status: 500 })
  }
  if (!business) {
    return Response.json({ error: 'No business profile is linked to this account.' }, { status: 403 })
  }

  const { data: deleted, error: deleteError } = await serviceClient
    .from('appointments')
    .delete()
    .eq('id', body.appointmentId.trim())
    .eq('business_id', business.business_id)
    .select('id')
    .maybeSingle()
  if (deleteError) {
    console.error('Could not permanently delete appointment:', deleteError.message)
    return Response.json({ error: 'Could not permanently delete this appointment.' }, { status: 500 })
  }
  if (!deleted) {
    return Response.json({ error: 'This appointment could not be found.' }, { status: 404 })
  }

  return Response.json({ deleted: true })
}
