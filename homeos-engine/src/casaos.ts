import { copyFile, readFile, readdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { extname, join } from 'node:path'
import type { Accounts } from './accounts.ts'
import type { Installed } from './compose.ts'
import type { Files } from './files.ts'

const HOME = '/var/lib/casaos'
/** Copies what CasaOS knows about the home screen. CasaOS itself is only read, never changed. */
export class CasaOS {
  private files: Files
  constructor(files: Files) { this.files = files }
  private async json(path: string) { try { return JSON.parse(await readFile(await this.files.inside(path), 'utf8')) } catch { return undefined } }
  private async user() { return (await readdir(await this.files.inside(HOME)).catch(() => [])).filter((n) => /^\d+$/.test(n)).sort((a, b) => Number(a) - Number(b))[0] }

  /** `running` names the apps that have containers. An app without any is left behind. */
  async look(running: ReadonlySet<string>, installed: Installed) {
    const user = await this.user(), at = `${HOME}/${user}`
    if (!user) return { found: false as const }
    const [paper, order, link] = await Promise.all(['wallpaper', 'app_order', 'link'].map((n) => this.json(`${at}/${n}.json`)))
    const picture = String(paper?.path ?? '').match(/[?&]path=([^&]+)/)?.[1], file = picture ? decodeURIComponent(picture) : ''
    const names = (await readdir(await this.files.inside(`${HOME}/apps`)).catch(() => [])).filter((n) => running.has(n) && !installed.has(n))
    return { found: true as const, wallpaper: file.startsWith(`${at}/`) && /^[^/]+\.(jpe?g|png|gif|bmp|svg)$/i.test(file.slice(at.length + 1)) ? file : '', order: Array.isArray(order?.data) ? order.data.filter((n: unknown) => typeof n === 'string') as string[] : [], links: Array.isArray(link) ? link.filter((l) => typeof l?.name === 'string') : [], apps: names }
  }
  async bring(running: ReadonlySet<string>, installed: Installed, accounts: Accounts, pictures: string) {
    const seen = await this.look(running, installed)
    if (!seen.found) return []
    const done: string[] = []
    if (seen.wallpaper) {
      const name = randomUUID() + extname(seen.wallpaper).toLowerCase().replace('.jpeg', '.jpg')
      await copyFile(await this.files.inside(seen.wallpaper), join(pictures, name))
      accounts.setCustom('wallpaper', { path: `SERVER_URL/v1/users/image?path=${name}`, from: 'Upload' }); done.push('wallpaper')
    }
    if (seen.order.length) { accounts.setCustom('app_order', { data: seen.order }); done.push('app order') }
    if (seen.links.length) {
      const now = accounts.custom('link'), mine: any[] = Array.isArray(now) ? now : []
      accounts.setCustom('link', [...mine, ...seen.links.filter((l) => !mine.some((m) => m.name === l.name))]); done.push('links')
    }
    for (const name of seen.apps) {
      const yaml = await readFile(await this.files.inside(`${HOME}/apps/${name}/docker-compose.yml`), 'utf8').catch(() => undefined)
      if (yaml && installed.adopt(name, yaml)) done.push(name)
    }
    return done
  }
}
