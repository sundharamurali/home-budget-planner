type ServerEnvironment = { process?: { env?: Record<string, string | undefined> } }

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, max-age=0' },
  })
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)

    const origin = request.headers.get('origin')
    if (!origin || origin !== new URL(request.url).origin || request.headers.get('x-requested-with')?.toLowerCase() !== 'xmlhttprequest') {
      return json({ error: 'Request could not be verified.' }, 403)
    }

    const environment = (globalThis as typeof globalThis & ServerEnvironment).process?.env
    const clientSecret = environment?.GOOGLE_CLIENT_SECRET?.trim()
    if (!clientSecret || clientSecret.startsWith('replace-with-')) {
      return json({ error: 'GOOGLE_CLIENT_SECRET is missing from this Vercel environment.' }, 503)
    }

    let body: { code?: unknown; clientId?: unknown }
    try {
      const raw = await request.text()
      if (raw.length > 8192) return json({ error: 'Invalid authorization request.' }, 400)
      body = JSON.parse(raw) as { code?: unknown; clientId?: unknown }
    } catch {
      return json({ error: 'Invalid authorization request.' }, 400)
    }
    if (typeof body.code !== 'string' || body.code.length < 10 || body.code.length > 4096) {
      return json({ error: 'Invalid authorization code.' }, 400)
    }
    if (typeof body.clientId !== 'string' || body.clientId.length > 255 || !body.clientId.endsWith('.apps.googleusercontent.com')) {
      return json({ error: 'Invalid Google OAuth client.' }, 400)
    }

    try {
      const form = new URLSearchParams({
        code: body.code,
        client_id: body.clientId,
        client_secret: clientSecret,
        redirect_uri: origin,
        grant_type: 'authorization_code',
      })
      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
        cache: 'no-store',
      })
      if (!tokenResponse.ok) return json({ error: 'Google authorization failed.' }, 401)
      const tokens = await tokenResponse.json() as { access_token?: string; expires_in?: number }
      if (!tokens.access_token || !tokens.expires_in) return json({ error: 'Google did not provide a usable access token.' }, 502)

      // Return only the short-lived access token. Never persist or return refresh tokens.
      return json({ accessToken: tokens.access_token, expiresIn: tokens.expires_in })
    } catch {
      return json({ error: 'Could not contact Google authorization services.' }, 502)
    }
  },
}
