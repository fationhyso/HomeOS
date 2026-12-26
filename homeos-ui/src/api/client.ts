type Fetcher = (url: string, init?: RequestInit) => Promise<Response>

export interface Tokens { access_token: string; refresh_token: string; expires_at: number }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body?: unknown) { super(message) }
}

/** The same storage keys as the CasaOS interface, so both share one sign-in. */
const KEYS = ['access_token', 'refresh_token', 'expires_at'] as const

export function saveTokens(tokens: Tokens) {
  for (const key of KEYS) localStorage.setItem(key, String(tokens[key]))
}
export function clearTokens() {
  for (const key of [...KEYS, 'user', 'wallpaper']) localStorage.removeItem(key)
}
export const accessToken = () => localStorage.getItem('access_token')

async function read(response: Response): Promise<any> {
  const text = await response.text()
  try { return text ? JSON.parse(text) : undefined } catch { return text }
}

function failure(response: Response, body: any) {
  const message = typeof body?.message === 'string' && body.message ? body.message : `Request failed (${response.status})`
  return new ApiError(message, response.status, body)
}

export interface ClientOptions { fetcher?: Fetcher; onSignedOut?: () => void }

export function createClient({ fetcher = (url, init) => fetch(url, init), onSignedOut }: ClientOptions = {}) {
  let renewal: Promise<void> | undefined

  function signedOut() {
    clearTokens()
    onSignedOut?.()
  }

  async function renew() {
    const sent = localStorage.getItem('refresh_token')
    const response = await fetcher('/v1/users/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: sent }),
    })
    const body = await read(response)
    // The person signed out, or another tab renewed, while this was on its way.
    const kept = localStorage.getItem('refresh_token')
    if (kept !== sent) { if (kept) return; throw new ApiError('Signed out', 401) }
    if (response.ok && body?.success === 200) return saveTokens(body.data)
    // CasaOS refuses with a 401. Anything else, such as the 404 and 405 its gateway gives
    // while services are still starting, must not end the sign-in.
    if (response.status === 401) signedOut()
    throw failure(response, body)
  }

  async function send(method: string, url: string, data?: unknown, headers: Record<string, string> = {}, take = read): Promise<any> {
    const attempt = (token: string | null) => {
      const all = new Headers(headers)
      if (token) all.set('Authorization', token)
      const plain = data === undefined || data instanceof FormData || typeof data === 'string'
      if (!plain) all.set('Content-Type', 'application/json')
      return fetcher(url, { method, headers: all, body: plain ? (data as BodyInit | undefined) : JSON.stringify(data) })
    }
    const used = accessToken()
    let response = await attempt(used)
    if (response.status === 401) {
      // Another request or tab may already have renewed while this one was in flight.
      if (accessToken() === used) {
        renewal ??= renew().finally(() => { renewal = undefined })
        await renewal
      }
      response = await attempt(accessToken())
    }
    const body = await (response.ok ? take : read)(response)
    // Some CasaOS services report a failed change inside a successful answer.
    const refused = method !== 'GET' && typeof body?.success === 'number' && body.success !== 200
    if (!response.ok || refused) throw failure(response, body)
    return body
  }

  return {
    get: (url: string, headers?: Record<string, string>) => send('GET', url, undefined, headers),
    /** A file. CasaOS fails on some of these when the request has no content type. */
    file: (url: string): Promise<Blob> => send('GET', url, undefined, { 'Content-Type': 'application/json' }, (r) => r.blob()),
    post: (url: string, data?: unknown, headers?: Record<string, string>) => send('POST', url, data, headers),
    put: (url: string, data?: unknown, headers?: Record<string, string>) => send('PUT', url, data, headers),
    patch: (url: string, data?: unknown) => send('PATCH', url, data),
    delete: (url: string, data?: unknown) => send('DELETE', url, data),
    async signIn(username: string, password: string) {
      const response = await fetcher('/v1/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      const body = await read(response)
      if (!response.ok || body?.success !== 200) throw failure(response, body)
      saveTokens(body.data.token)
      // The original interface drops a sign-in that has no user or version beside it.
      localStorage.setItem('user', JSON.stringify(body.data.user))
      const version = await send('GET', '/v1/sys/version').then((r) => r?.data?.current_version, () => undefined)
      localStorage.setItem('version', String(version ?? '0'))
      return body.data.user
    },
    signOut: signedOut,
  }
}

export type Client = ReturnType<typeof createClient>
