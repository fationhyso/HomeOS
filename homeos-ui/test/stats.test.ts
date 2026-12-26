import { expect, test } from 'vitest'
import { NetworkHistory, appUsage, cpuPower, readUtilization } from '../src/home/stats'

const disk = { size: 1000, used: 250, avail: 750, health: true }

test('reads a live event, whose values arrive as text', () => {
  const s = readUtilization({
    sys_cpu: JSON.stringify({ percent: 14, num: 4, temperature: 41, model: 'intel', power: { value: 1, timestamp: 2 } }),
    sys_mem: JSON.stringify({ total: 8000, usedPercent: 49 }),
    sys_net: JSON.stringify([{ name: 'eth0', bytesSent: 1, bytesRecv: 2, time: 3 }]),
    sys_disk: JSON.stringify(disk), sys_usb: '[]',
  })
  expect(s.cpu?.percent).toBe(14)
  expect(s.memory?.usedPercent).toBe(49)
  expect(s.disk).toEqual(disk)
  expect(s.networks?.[0]?.name).toBe('eth0')
  expect(s.usb).toEqual([])
})

test('reads the first page load, which uses other names and real values', () => {
  const s = readUtilization({ cpu: { percent: 5 }, mem: { usedPercent: 6 }, net: [], sys_disk: disk, sys_usb: null })
  expect(s.cpu?.percent).toBe(5)
  expect(s.memory?.usedPercent).toBe(6)
  expect(s.usb).toEqual([])
})

test('a damaged part of an event is left out and the rest still works', () => {
  const s = readUtilization({ sys_cpu: '{bad', sys_mem: '{"usedPercent":49}' })
  expect(s.cpu).toBeUndefined()
  expect(s.memory?.usedPercent).toBe(49)
})

test('works out power from two Intel readings and gives nothing otherwise', () => {
  const a = { percent: 0, model: 'intel', power: { value: 10_000_000, timestamp: 10 } }
  const b = { percent: 0, model: 'intel', power: { value: 34_000_000, timestamp: 12 } }
  expect(cpuPower(a, b)).toBe(12)
  expect(cpuPower(undefined, b)).toBeUndefined()
  expect(cpuPower({ ...a, model: 'arm' }, { ...b, model: 'arm' })).toBeUndefined()
  expect(cpuPower(b, b)).toBeUndefined()
})

const net = (time: number, sent: number, recv: number) => [{ name: 'eth0', time, bytesSent: sent, bytesRecv: recv }]

test('network speed is bytes over elapsed time, per interface', () => {
  const h = new NetworkHistory()
  h.add(net(10, 1000, 2000)); h.add(net(12, 3000, 8000))
  expect(h.latest('eth0')).toEqual({ up: 1000, down: 3000 })
})

test('numbers resume without a spike after the engine restarts and its counters reset', () => {
  const h = new NetworkHistory()
  h.add(net(10, 9000, 9000)); h.add(net(12, 9200, 9200)); h.add(net(60, 100, 100))
  expect(h.latest('eth0')).toEqual({ up: 0, down: 0 })
  h.add(net(62, 300, 500))
  expect(h.latest('eth0')).toEqual({ up: 100, down: 200 })
})

test('keeps the last 60 points', () => {
  const h = new NetworkHistory()
  for (let i = 0; i < 100; i++) h.add(net(i, i * 10, i * 10))
  expect(h.points('eth0')).toHaveLength(60)
})

const container = (title: string, now: number, before: number | null, usage: number, cache: number) => ({
  title, icon: '',
  data: { cpu_stats: { cpu_usage: { total_usage: now }, system_cpu_usage: 1999 }, memory_stats: { usage, stats: { inactive_file: cache } } },
  previous: before === null ? null : { cpu_stats: { cpu_usage: { total_usage: before }, system_cpu_usage: 1000 } },
})

test('lists the eight busiest apps and does not count file cache as memory', () => {
  const rows = appUsage([container('Plex', 300, 200, 900, 400), container('New', 10, null, 50, 0), ...Array.from({ length: 9 }, (_, i) => container('x' + i, 201, 200, 1, 0))])
  expect(rows.cpu).toHaveLength(8)
  expect(rows.cpu[0]).toMatchObject({ title: 'Plex', usage: 10 })
  expect(rows.memory[0]).toMatchObject({ title: 'Plex', usage: 500 })
})

test('gives no power reading when the machine has no working energy counter', () => {
  const still = (timestamp: number) => ({ percent: 0, model: 'intel', power: { value: 0, timestamp } })
  expect(cpuPower(still(1), still(3))).toBeUndefined()
})
