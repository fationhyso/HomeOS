import { createHash } from 'node:crypto'
import { chown, mkdir, readFile, readdir, rmdir } from 'node:fs/promises'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Refused } from './accounts.ts'
import type { Files } from './files.ts'

export type Run = (command: string[]) => Promise<{ code: number; out: string; err: string }>
interface Block { name: string; path: string; type: string; size: number; fstype: string | null; label: string | null; uuid: string | null; mountpoints: (string | null)[]; tran: string | null; ro: boolean; model: string | null; serial: string | null; fsused: number | string | null; fsavail: number | string | null; children?: Block[] }
export interface Part { path: string; name: string; type: string; size: number; used: number | null; mount: string; uuid: string; can: '' | 'connect' | 'disconnect' }
export interface Drive { id: string; path: string; name: string; size: number; usb: boolean; system: boolean; format: string; parts: Part[] }

const COLUMNS = 'NAME,PATH,TYPE,SIZE,FSTYPE,LABEL,UUID,MOUNTPOINTS,TRAN,RO,MODEL,SERIAL,FSUSED,FSAVAIL'
const USABLE = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'vfat', 'exfat', 'ntfs', 'f2fs'])
const OURS = /^\/(mnt|media|DATA)\/./
const all = (b: Block): Block[] => [b, ...(b.children ?? []).flatMap(all)]
const mounts = (b: Block) => (b.mountpoints ?? []).filter((m): m is string => Boolean(m))

/** What the server's drives are, and what may be done with each. A drive the server runs from can only be looked at. */
export function readDrives(report: any, loops = false): Drive[] {
  return ((report?.blockdevices ?? []) as Block[]).filter((b) => (b.type === 'disk' && !/^(zram|ram|nbd)/.test(b.name)) || (loops && b.type === 'loop')).filter((b) => b.size > 0).map((disk) => {
    const tree = all(disk), system = tree.some((b) => mounts(b).some((m) => !OURS.test(m)))
    const odd = tree.slice(1).some((b) => b.type !== 'part') || tree.some((b) => /_member$|^crypto_|^swap$/i.test(b.fstype ?? ''))
    const parts = tree.filter((b) => b.fstype || mounts(b).length).map((b): Part => {
      const mount = mounts(b)[0] ?? ''
      return { path: b.path, name: b.label || b.name, type: b.fstype ?? '', size: b.size, used: mount && b.fsused !== null ? Number(b.fsused) : null, mount, uuid: b.uuid ?? '', can: system ? '' : mount ? 'disconnect' : b.uuid && USABLE.has(b.fstype ?? '') ? 'connect' : '' }
    })
    const format = system ? 'The server runs from this drive.' : disk.ro ? 'This drive is write-protected.' : tree.some((b) => mounts(b).length) ? 'Disconnect it first.' : odd ? 'It is part of a drive group or is encrypted.' : ''
    return { id: createHash('sha256').update(JSON.stringify([disk.path, disk.serial, disk.model, disk.size, tree.map((b) => b.uuid)])).digest('hex').slice(0, 16), path: disk.path, name: disk.model?.trim() || disk.name, size: disk.size, usb: disk.tran === 'usb', system, format, parts }
  })
}

const folderName = (part: Part) => part.name.normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || `drive-${part.uuid.slice(0, 4)}`

export class Storage {
  private run: Run
  private files: Files
  private root: string
  private proc: string
  private keep: string
  private loops: boolean
  private remembered: { uuid: string; mount: string; type: string }[] = []
  private failed = new Set<string>()
  private queue: Promise<unknown> = Promise.resolve()
  constructor(run: Run, files: Files, { root, proc, dataDir, loops = false }: { root: string; proc: string; dataDir: string; loops?: boolean }) {
    this.run = run; this.files = files; this.root = root; this.proc = proc; this.loops = loops; this.keep = join(dataDir, 'drives.json')
    try { this.remembered = JSON.parse(readFileSync(this.keep, 'utf8')) } catch { /* none yet */ }
  }
  private save() { writeFileSync(`${this.keep}.new`, JSON.stringify(this.remembered)); renameSync(`${this.keep}.new`, this.keep) }
  /** One change to the drives at a time. */
  private alone<T>(work: () => Promise<T>): Promise<T> { const next = this.queue.catch(() => {}).then(work); this.queue = next; return next }
  private async must(command: string[], what: string) {
    const { code, out, err } = await this.run(command)
    if (code !== 0) throw new Refused(`${what} ${/busy/.test(err) ? 'Something on the server is still using it.' : (err || out).trim().split('\n').at(-1)?.slice(0, 200) ?? ''}`.trim(), 409)
    return out
  }
  async list() { return readDrives(JSON.parse(await this.must(['lsblk', '-J', '-b', '-o', COLUMNS], 'The drives could not be read.')), this.loops) }

  private async part(path: string, can: Part['can']) {
    const drive = (await this.list()).find((d) => d.parts.some((p) => p.path === path)), part = drive?.parts.find((p) => p.path === path)
    if (!drive || !part) throw new Refused('That drive is no longer there.', 404)
    if (part.can !== can) throw new Refused(drive.system ? 'The server runs from this drive.' : can === 'connect' ? 'That drive cannot be connected.' : 'That drive is not connected.', 409)
    return part
  }
  private async mount(part: Pick<Part, 'path' | 'type'>, target: string) {
    const own = ['vfat', 'exfat', 'ntfs'].includes(part.type) ? ',uid=1000,gid=1000' : ''
    await this.must(['mount', '-o', `nosuid,nodev${own}`, part.path, target], 'The drive could not be connected.')
  }
  private async place(part: Part) {
    const known = this.remembered.find((r) => r.uuid === part.uuid)?.mount
    for (let i = 1; i < 100; i++) {
      const target = i === 1 && known ? known : `/mnt/${folderName(part)}${i > 1 ? `-${i}` : ''}`, at = await this.files.inside(target), inside = await readdir(at).catch(() => undefined)
      if (!inside) { await mkdir(at, { recursive: true }); return target }
      if (!inside.length && !(await this.mounted()).has(target)) return target
    }
    throw new Refused('There is no free folder for this drive in /mnt.')
  }
  connect(path: string) { return this.alone(() => this.connectNow(path)) }
  private async connectNow(path: string) {
    const part = await this.part(path, 'connect'), mount = await this.place(part)
    try { await this.mount(part, mount) } catch (e) { await rmdir(await this.files.inside(mount)).catch(() => {}); throw e }
    this.remembered = [...this.remembered.filter((r) => r.uuid !== part.uuid), { uuid: part.uuid, mount, type: part.type }]; this.failed.delete(part.uuid); this.save()
    return { mount }
  }
  /** `users` tells which running apps use a folder. Taking a drive away under them could lose their data. */
  disconnect(path: string, users: (mount: string) => Promise<string[]>) {
    return this.alone(async () => {
      const part = await this.part(path, 'disconnect'), apps = await users(part.mount)
      if (apps.length) throw new Refused(`${apps.join(', ')} ${apps.length === 1 ? 'uses' : 'use'} this drive. Stop ${apps.length === 1 ? 'it' : 'them'} first.`, 409)
      await this.must(['umount', part.mount], 'The drive could not be disconnected.')
      this.remembered = this.remembered.filter((r) => r.uuid !== part.uuid); this.save()
      await rmdir(await this.files.inside(part.mount)).catch(() => {}) // only goes when it is empty
    })
  }

  /** Checks first, then hands back the part that erases everything. */
  async format(id: string, typed: string, name: string, kind: string) {
    const find = async () => {
      const drive = (await this.list()).find((d) => d.id === id)
      if (!drive) throw new Refused('The drives have changed. Look at the list again.', 409)
      if (drive.format) throw new Refused(drive.format, 409)
      return drive
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{0,10}$/.test(name)) throw new Refused('Give the drive a name of up to 11 letters or digits.')
    if (!['ext4', 'exfat'].includes(kind)) throw new Refused('Choose how the drive will be used.')
    if ((await find()).name !== typed) throw new Refused('The name you typed is not the name of this drive.')
    return () => this.alone(async () => {
      const drive = await find(), failed = 'The drive could not be erased.' // looked at again, right before
      for (const path of [...drive.parts.map((p) => p.path).filter((p) => p !== drive.path), drive.path]) await this.must(['wipefs', '-a', path], failed)
      await this.must(['parted', '-s', drive.path, 'mklabel', 'gpt', 'mkpart', 'data', kind === 'ext4' ? 'ext4' : 'ntfs', '1MiB', '100%'], failed)
      await this.run(['udevadm', 'settle', '--timeout=10'])
      const report = JSON.parse(await this.must(['lsblk', '-J', '-b', '-o', COLUMNS, drive.path], failed)), made = (report.blockdevices?.[0]?.children ?? []) as Block[]
      if (made.length !== 1 || made[0]!.type !== 'part') throw new Error(`${failed} The new partition did not appear.`)
      const path = made[0]!.path
      await this.must(kind === 'ext4' ? ['mkfs.ext4', '-q', '-F', '-L', name, path] : ['mkfs.exfat', '-L', name, path], failed)
      await this.run(['udevadm', 'settle', '--timeout=10'])
      const { mount } = await this.connectNow(path)
      if (kind === 'ext4') await chown(await this.files.inside(mount), 1000, 1000)
      return { mount }
    })
  }

  private async mounted() {
    const text = await readFile(join(this.proc, '1/mountinfo'), 'utf8').catch(() => '')
    return new Set(text.split('\n').map((l) => (l.split(' ')[4] ?? '').replace(/\\(\d{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8)))))
  }
  /** Connects known drives again after a restart, or when they are plugged back in. */
  async restore(onProblem: (text: string) => void) {
    if (!this.remembered.length) return
    const now = await this.mounted()
    for (const r of this.remembered) {
      if (!/^[\w-]+$/.test(r.uuid) || now.has(r.mount)) continue
      const device = `/dev/disk/by-uuid/${r.uuid}`
      if (!existsSync(join(this.root, 'dev/disk/by-uuid')) || !(await readdir(join(this.root, 'dev/disk/by-uuid')).catch(() => [] as string[])).includes(r.uuid)) { this.failed.delete(r.uuid); continue }
      if (this.failed.has(r.uuid)) continue
      await this.alone(async () => {
        const at = await this.files.inside(r.mount)
        await mkdir(at, { recursive: true })
        if ((await readdir(at)).length) throw new Error(`${r.mount} is not empty.`)
        await this.mount({ path: device, type: r.type }, r.mount)
      }).catch((e: Error) => { this.failed.add(r.uuid); onProblem(`${r.mount}: ${e.message}`) })
    }
  }
}
