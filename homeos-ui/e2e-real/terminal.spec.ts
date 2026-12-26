import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

// Run after settings.spec.ts, which leaves the app `gamma` behind. The server account is made by hand on the test machine (see TODO.md).
test.describe.configure({ timeout: 60_000 })
const dialog = (page: Page) => page.getByRole('dialog'), screen = (page: Page) => dialog(page).locator('.xterm-rows')
const line = async (page: Page, text: string) => { await page.keyboard.type(text); await page.keyboard.press('Enter') }
async function signIn(page: Page) {
  await page.goto('/next/')
  await page.getByLabel('Username').fill('tester'); await page.getByLabel('Password').fill('homeos-test-1')
  await page.getByRole('button', { name: 'Login' }).click()
  await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible()
}

test('an app: shell, size, other alphabets, the end, and logs', async ({ page }) => {
  await signIn(page)
  await page.getByTestId('app').filter({ hasText: /gamma/i }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Terminal and Logs' }).click()
  await expect(screen(page)).toContainText('/ #')
  await line(page, 'stty size; echo é✓世')
  await expect(screen(page)).toContainText('é✓世')
  // The size the app sees is the size on screen, or long lines would wrap in the wrong place.
  const [, rows] = /(\d+) \d+/.exec(await screen(page).innerText().then((s) => s.split('\n').find((l) => /^\d+ \d+\s*$/.test(l)) ?? ''))!
  expect(Number(rows)).toBe(await screen(page).locator('> div').count())
  await line(page, 'echo exit')
  await page.waitForTimeout(1200)
  await expect(dialog(page).getByRole('status')).toHaveCount(0)
  await line(page, 'exit')
  await expect(dialog(page).getByRole('status')).toContainText('ended')
  await dialog(page).getByRole('button', { name: 'Start again' }).click()
  await expect(screen(page)).toContainText('/ #')
  await dialog(page).getByRole('tab', { name: 'Logs' }).click()
  await expect(dialog(page).getByRole('log')).toContainText('start worker process')
})

test('the server: sign in, shell follows the window size, logs and their download', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Terminal and Logs', exact: true }).click()
  const login = async (password: string) => { await dialog(page).getByLabel('Username').fill('shelly'); await dialog(page).getByLabel('Password').fill(password); await dialog(page).getByRole('button', { name: 'Connect' }).click() }
  await login('wrong')
  await expect(dialog(page).getByRole('alert')).toContainText('username')
  await login('pa$s w&rd+1')
  await expect(screen(page)).toContainText('shelly@homeos-test')
  await page.setViewportSize({ width: 900, height: 600 }); await page.waitForTimeout(500)
  await line(page, 'clear; stty size')
  const rows = await screen(page).locator('> div').count()
  await expect(screen(page)).toContainText(new RegExp(`${rows} \\d+`))
  await line(page, 'exit')
  await expect(dialog(page).getByRole('status')).toContainText('ended')
  await dialog(page).getByRole('tab', { name: 'Logs' }).click()
  await expect(dialog(page).getByRole('log')).toContainText('CasaOS')
  const file = page.waitForEvent('download')
  await dialog(page).getByRole('button', { name: 'Download' }).click()
  expect((await readFile(await (await file).path())).subarray(0, 2).toString()).toBe('PK')
})
