import io from 'socket.io-client'
import { accessToken, createClient } from './client'

let whenSignedOut = () => {}
export const onSignedOut = (fn: () => void) => { whenSignedOut = fn }

export const api = createClient({
  fetcher: (url, init) => {
    const headers = new Headers(init?.headers)
    headers.set('Language', localStorage.getItem('lang') ?? 'en_us')
    return fetch(url, { ...init, headers })
  },
  onSignedOut: () => whenSignedOut(),
})

/** Most engine answers wrap their value in `data`. */
export const read = async (url: string) => (await api.get(url))?.data
export const loadCustom = (key: string) => read(`/v1/users/current/custom/${key}`)
export const saveCustom = async (key: string, value: unknown) => { await api.post(`/v1/users/current/custom/${key}`, value) }

const saving: Record<string, Promise<unknown>> = {}
/**
 * Each choice is saved as one whole list, shared with other tabs, other devices and the original
 * interface. So read it again, change only what the person changed, and save one change at a time.
 */
export function changeCustom<T>(key: string, change: (saved: any) => T): Promise<T> {
  const run = (saving[key] ?? Promise.resolve()).catch(() => {}).then(async () => {
    const next = change(await loadCustom(key))
    await saveCustom(key, next)
    return next
  })
  saving[key] = run
  return run
}

/** CasaOS may still be starting, so keep asking until it answers. Returns a way to stop. */
export function keepTrying(work: () => Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined, stopped = false
  const run = () => { work().catch(() => { if (!stopped) timer = setTimeout(run, 4000) }) }
  run()
  return () => { stopped = true; clearTimeout(timer) }
}

const JSON_TYPE = { 'Content-Type': 'application/json' }
const composeUrl = (name: string) => `/v2/app_management/compose/${encodeURIComponent(name)}`
const containerUrl = (name: string) => `/v1/container/${encodeURIComponent(name)}`
export type Power = 'start' | 'stop' | 'restart'

export const compose = {
  get: (name: string) => read(composeUrl(name)),
  power: (name: string, state: Power) => api.put(`${composeUrl(name)}/status`, JSON.stringify(state), JSON_TYPE),
  yaml: (name: string): Promise<string> => api.get(composeUrl(name), { Accept: 'application/yaml' }),
  apply: (name: string, yaml: string) => api.put(`${composeUrl(name)}?dry_run=false&check_port_conflict=true`, yaml, { 'Content-Type': 'application/yaml' }),
  containers: (name: string) => read(`${composeUrl(name)}/containers`),
  logs: (name: string) => read(`${composeUrl(name)}/logs?lines=500`),
  update: (name: string) => api.patch(composeUrl(name)),
  uninstall: (name: string, deleteData: boolean) => api.delete(`${composeUrl(name)}?delete_config_folder=${deleteData}`),
  install: (yaml: string, checkPorts = false) => api.post(`/v2/app_management/compose?dry_run=false&check_port_conflict=${checkPorts}`, yaml, { 'Content-Type': 'application/yaml' }),
}
export const container = {
  power: (name: string, state: Power) => api.put(`${containerUrl(name)}/state`, { state }),
  uninstall: (name: string, deleteData: boolean) => api.delete(containerUrl(name), { delete_config_folder: deleteData }),
  exportCompose: (name: string): Promise<string> => api.get(`${containerUrl(name)}/compose`),
  archive: (name: string) => api.put(`/v1/container/archive/${encodeURIComponent(name)}`),
}

type Listener = (properties: Record<string, any>) => void
let socket: any

/** Live events. The connection retries on its own for as long as the page is open. */
const connect = () => { socket ??= io({ path: '/v2/message_bus/socket.io/', transports: ['websocket', 'polling'], reconnectionDelayMax: 5000 }) }
/** Runs when live events return after a gap, during which some were missed. */
export function onReconnect(fn: () => void) {
  connect()
  socket.on('reconnect', fn)
  return () => { socket.off('reconnect', fn) }
}
export function listen(name: string, fn: Listener) {
  connect()
  const handler = (event: any) => fn(event?.Properties ?? event?.properties ?? {})
  socket.on(name, handler)
  return () => { socket.off(name, handler) }
}

export const avatarUrl = () => `/v1/users/avatar?token=${encodeURIComponent(accessToken() ?? '')}`
