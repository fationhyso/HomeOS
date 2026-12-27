import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

/** Reads chosen files from a zip on disk. Only those are unpacked, and never to a path the zip names. */
export function readZip(path: string, wanted: (name: string) => boolean, limit = 2_000_000): Map<string, Buffer> {
  const fd = openSync(path, 'r'), bad = () => new Error('That is not a readable zip file.')
  const read = (at: number, length: number) => { const b = Buffer.alloc(length); if (at < 0 || readSync(fd, b, 0, length, at) !== length) throw bad(); return b }
  try {
    const { size } = fstatSync(fd), tail = read(Math.max(0, size - 65_557), Math.min(size, 65_557)), end = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'))
    if (end < 0 || end + 22 > tail.length) throw bad()
    const length = tail.readUInt32LE(end + 12), start = tail.readUInt32LE(end + 16)
    if (length > 64_000_000 || start + length > size) throw bad()
    const list = read(start, length), found = new Map<string, Buffer>()
    for (let at = 0; at + 46 <= list.length && list.readUInt32LE(at) === 0x02014b50;) {
      const method = list.readUInt16LE(at + 10), packed = list.readUInt32LE(at + 20), full = list.readUInt32LE(at + 24), nameLength = list.readUInt16LE(at + 28), where = list.readUInt32LE(at + 42)
      const name = list.toString('utf8', at + 46, at + 46 + nameLength)
      at += 46 + nameLength + list.readUInt16LE(at + 30) + list.readUInt16LE(at + 32)
      if (!wanted(name) || full > limit || packed > limit) continue
      const head = read(where, 30), body = read(where + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), packed)
      if (method === 0) found.set(name, body)
      else if (method === 8) found.set(name, inflateRawSync(body, { maxOutputLength: limit }))
    }
    return found
  } finally { closeSync(fd) }
}
