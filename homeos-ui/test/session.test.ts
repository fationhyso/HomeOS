import { beforeEach, expect, test, vi } from 'vitest'
import { createClient } from '../src/api/client'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const tokens = { access_token: 'new', refresh_token: 'r2', expires_at: 99 }

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('access_token', 'old')
  localStorage.setItem('refresh_token', 'r1')
})

/** An engine that accepts only the renewed token. */
function engine(refresh: () => Response) {
  const calls: string[] = []
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(url)
    if (url === '/v1/users/refresh') return refresh()
    const auth = new Headers(init?.headers).get('Authorization')
    return auth === 'new' ? json(200, { data: url }) : json(401, {})
  })
  return { calls, fetcher }
}

test('requests that expire together renew the sign-in once and all succeed', async () => {
  const { calls, fetcher } = engine(() => json(200, { success: 200, data: tokens }))
  const client = createClient({ fetcher })
  const results = await Promise.all(['/v1/a', '/v1/b', '/v1/c'].map((u) => client.get(u)))
  expect(results).toEqual([{ data: '/v1/a' }, { data: '/v1/b' }, { data: '/v1/c' }])
  expect(calls.filter((u) => u === '/v1/users/refresh')).toHaveLength(1)
  expect(localStorage.getItem('access_token')).toBe('new')
  expect(localStorage.getItem('refresh_token')).toBe('r2')
  expect(localStorage.getItem('expires_at')).toBe('99')
})

test('a refused renewal signs out once and rejects every waiting request', async () => {
  const { fetcher } = engine(() => json(401, {}))
  const onSignedOut = vi.fn()
  const client = createClient({ fetcher, onSignedOut })
  const results = await Promise.allSettled([client.get('/v1/a'), client.get('/v1/b')])
  expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
  expect(onSignedOut).toHaveBeenCalledTimes(1)
  expect(localStorage.getItem('access_token')).toBeNull()
})

test('a network failure during renewal keeps the sign-in for a later try', async () => {
  const { fetcher } = engine(() => { throw new TypeError('offline') })
  const onSignedOut = vi.fn()
  const client = createClient({ fetcher, onSignedOut })
  await expect(client.get('/v1/a')).rejects.toThrow()
  expect(onSignedOut).not.toHaveBeenCalled()
  expect(localStorage.getItem('refresh_token')).toBe('r1')
})

test('a wrong password reports the engine message without trying to renew', async () => {
  const fetcher = vi.fn(async () => json(401, { success: 10013, message: 'User does not exist or password is invalid' }))
  const client = createClient({ fetcher })
  await expect(client.signIn('sam', 'nope')).rejects.toThrow('User does not exist or password is invalid')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test.each([404, 405, 502])('a %i while the engine is still starting does not sign the person out', async (status) => {
  const { fetcher } = engine(() => json(status, { message: 'Method Not Allowed' }))
  const onSignedOut = vi.fn()
  await expect(createClient({ fetcher, onSignedOut }).get('/v1/a')).rejects.toThrow()
  expect(onSignedOut).not.toHaveBeenCalled()
  expect(localStorage.getItem('refresh_token')).toBe('r1')
})

test.each([['signIn', '/v1/users/login'], ['setUp', '/v1/users/register']] as const)('%s keeps the sign-in, and signing out clears it', async (how, address) => {
  localStorage.clear()
  const fetcher = vi.fn(async (url: string) => url === address ? json(200, { success: 200, data: { token: tokens, user: { username: 'sam' } } }) : json(404, {}))
  const client = createClient({ fetcher })
  await (how === 'signIn' ? client.signIn('sam', 'x') : client.setUp('code', 'sam', 'x'))
  expect(localStorage.getItem('refresh_token')).toBe(tokens.refresh_token)
  client.signOut()
  expect(localStorage.getItem('refresh_token')).toBeNull()
})

test('signing out while a renewal is on its way stays signed out', async () => {
  let release = () => {}
  const wait = new Promise<void>((r) => { release = r })
  const fetcher = vi.fn(async (url: string) => { if (url !== '/v1/users/refresh') return json(401, {}); await wait; return json(200, { success: 200, data: tokens }) })
  const client = createClient({ fetcher }), request = client.get('/v1/a').catch(() => {})
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  client.signOut(); release(); await request
  expect(localStorage.getItem('access_token')).toBeNull()
})

test('an engine answer that reports failure counts as a failure', async () => {
  const fetcher = vi.fn(async () => json(200, { success: 500, message: 'port is in use' }))
  await expect(createClient({ fetcher }).put('/v1/x', {})).rejects.toThrow('port is in use')
})
