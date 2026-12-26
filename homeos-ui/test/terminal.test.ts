import { expect, test } from 'vitest'
import { plainLog, saysGoodbye } from '../src/terminal/text'

test('log text loses colour codes and overwritten progress lines, and keeps everything else', () => {
  expect(plainLog('\x1b[32mok\x1b[0m done\r\n[a] <b>é✓\n')).toBe('ok done\n[a] <b>é✓\n')
  expect(plainLog('10%\r50%\r100%\nend')).toBe('100%\nend')
  expect(plainLog('\x1b]0;title\x07x\x1b[?2004l')).toBe('x')
})

test('a shell that has said goodbye is over; one that only printed the word is not', () => {
  expect(saysGoodbye('exit\r\n')).toBe(true)
  expect(saysGoodbye('/ # exit\r\n')).toBe(true)
  expect(saysGoodbye('exit\r\n\x1b[?2004l\rlogout\r\n')).toBe(true)
  expect(saysGoodbye('echo exit\r\nexit\r\n/ # ')).toBe(false)
  expect(saysGoodbye('no such exit code')).toBe(false)
})
