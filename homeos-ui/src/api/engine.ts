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
export const saveCustom = async (key: string, value: unknown) => {
  const body = await api.post(`/v1/users/current/custom/${key}`, value)
  if (body?.success !== undefined && body.success !== 200) throw new Error(body.message)
}

const JSON_TYPE = { 'Content-Type': 'application/json' }
const composeUrl = (name: string) => `/v2/app_management/compose/${encodeURIComponent(name)}`
const containerUrl = (name: string) => `/v1/container/${encodeURIComponent(name)}`
export type Power = 'start' | 'stop' | 'restart'

export const compose = {
  get: (name: string) => read(composeUrl(name)),
  power: (name: string, state: Power) => api.put(`${composeUrl(name)}/status`, JSON.stringify(state), JSON_TYPE),
  update: (name: string) => api.patch(composeUrl(name)),
  uninstall: (name: string, deleteData: boolean) => api.delete(`${composeUrl(name)}?delete_config_folder=${deleteData}`),
  install: (yaml: string) => api.post('/v2/app_management/compose', yaml, { 'Content-Type': 'application/yaml' }),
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
export function listen(name: string, fn: Listener) {
  socket ??= io({ path: '/v2/message_bus/socket.io/', transports: ['websocket', 'polling'], reconnectionDelayMax: 5000 })
  const handler = (event: any) => fn(event?.Properties ?? event?.properties ?? {})
  socket.on(name, handler)
  return () => { socket.off(name, handler) }
}

export const avatarUrl = () => `/v1/users/avatar?token=${encodeURIComponent(accessToken() ?? '')}`
