import { accessToken } from '../api/client'
import { onDevice } from '../api/device'
import { api, read } from '../api/engine'

export interface Entry { name: string; path: string; is_dir: boolean; size: number; modified: number; link: boolean }
export interface Folder { path: string; content: Entry[]; more: boolean; writable: boolean }
export type Order = 'name' | 'size' | 'modified'

export const parentOf = (path: string) => path.replace(/\/[^/]+\/?$/, '') || '/'
export const inFolder = (folder: string, name: string) => `${folder === '/' ? '' : folder}/${name}`

/** Folders first, then by what was chosen. "2" comes before "10". */
export function arrange(entries: Entry[], { search = '', order = 'name' as Order, hidden = false } = {}) {
  const words = search.trim().toLowerCase()
  return entries.filter((e) => (hidden || !e.name.startsWith('.')) && e.name.toLowerCase().includes(words))
    .sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || (order === 'size' ? b.size - a.size : order === 'modified' ? b.modified - a.modified : 0) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}
/** The folders on the way to a path, for the row of buttons at the top. */
export function crumbs(path: string) {
  const parts = path.split('/').filter(Boolean)
  return parts.map((name, i) => ({ name, path: `/${parts.slice(0, i + 1).join('/')}` }))
}

const URL_ = '/v1/files'
export const files = {
  list: (path: string): Promise<Folder> => read(`/v1/folder?path=${encodeURIComponent(path)}`),
  places: (): Promise<{ name: string; path: string }[]> => read(`${URL_}/places`),
  text: (path: string): Promise<string> => read(`${URL_}/text?path=${encodeURIComponent(path)}`),
  makeFolder: (path: string, name: string) => api.post(`${URL_}/folder`, { path, name }),
  rename: (path: string, name: string) => api.post(`${URL_}/rename`, { path, name }),
  change: (what: 'copy' | 'move' | 'delete', paths: string[], to?: string) => api.post(`${URL_}/${what}`, { paths, to }),
  save: (path: string, text: string) => api.put(`${URL_}/upload?replace=true&path=${encodeURIComponent(path)}`, text, { 'Content-Type': 'application/octet-stream' }),
  async address(path: string): Promise<{ url: string; view: string }> {
    const { ticket, view } = (await api.post(`${URL_}/ticket`, { path })).data
    return { url: onDevice(`${URL_}/get/${ticket}`), view }
  },
}
export async function download(path: string) {
  const { url } = await files.address(path), a = document.createElement('a')
  a.href = `${url}?save=1`; a.download = ''
  document.body.append(a); a.click(); a.remove()
}

export class UploadError extends Error { readonly status: number; constructor(message: string, status: number) { super(message); this.status = status } }
/** Fetch cannot say how far an upload is, so this uses the older way. */
export function upload(file: File, path: string, replace: boolean, onProgress: (part: number) => void, stop: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    const x = new XMLHttpRequest()
    x.open('PUT', onDevice(`${URL_}/upload?replace=${replace}&path=${encodeURIComponent(path)}`))
    x.setRequestHeader('Authorization', accessToken() ?? ''); x.setRequestHeader('Content-Type', 'application/octet-stream')
    x.upload.onprogress = (e) => { if (e.total) onProgress(e.loaded / e.total) }
    x.onload = () => { if (x.status === 200) return done(); let message = `The upload failed (${x.status}).`; try { message = JSON.parse(x.responseText).message } catch { /* no reason given */ } fail(new UploadError(message, x.status)) }
    x.onerror = () => fail(new UploadError('The connection was lost.', 0)); x.onabort = () => fail(new UploadError('Stopped.', -1))
    stop.addEventListener('abort', () => x.abort()); x.send(file)
  })
}
