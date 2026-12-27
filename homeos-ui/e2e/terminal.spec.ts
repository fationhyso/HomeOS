import { engine, expect, post, signIn, test } from './helpers'

const dialog = (page: any) => page.getByRole('dialog')
const screen = (page: any) => dialog(page).locator('.xterm-rows')
async function openServer(page: any) {
  await signIn(page)
  await page.getByRole('button', { name: /^Terminal and Logs/ }).click()
}
async function openApp(page: any, name = 'Immich') {
  await signIn(page)
  await page.getByTestId('app').filter({ hasText: name }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Terminal and Logs' }).click()
}
async function login(page: any, password: string) {
  await dialog(page).getByLabel('Username').fill('root'); await dialog(page).getByLabel('Password').fill(password)
  await dialog(page).getByRole('button', { name: 'Connect' }).click()
}

test('the server terminal asks who you are, explains a refusal, then works', async ({ page }) => {
  await openServer(page)
  await login(page, 'wrong')
  await expect(dialog(page).getByRole('alert')).toContainText('check if the username')
  await login(page, 'pa$s w&rd+1')
  await expect(screen(page)).toContainText('/ #')
  await page.keyboard.type('hello'); await page.keyboard.press('Enter')
  await expect(screen(page)).toContainText('ran: hello')
  const { terminals } = await engine(page), url = new URL(terminals[0].url, 'http://x')
  // The password must never be part of an address, which logs and proxies may keep.
  expect(url.searchParams.get('ticket')).toBe('ticket-1')
  expect(terminals[0].url).not.toContain('rd%2B1')
  expect(Number(url.searchParams.get('cols'))).toBeGreaterThan(60)
})

test('Escape and Tab go to the shell, and clicking beside the window does not end it', async ({ page }) => {
  await openApp(page)
  await expect(screen(page)).toContainText('/ #')
  await page.keyboard.press('Escape'); await page.keyboard.press('Tab')
  await page.mouse.click(4, 400)
  await expect(dialog(page)).toBeVisible()
  await expect.poll(async () => (await engine(page)).terminals[0].typed).toContain('\x1b\t')
  // The way out for people who use only a keyboard.
  await page.keyboard.press('Shift+Escape')
  await expect(dialog(page).getByRole('button', { name: 'Close' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect.poll(async () => (await engine(page)).terminals[0].open).toBe(false)
})

test('an ended or lost terminal says so and starts again', async ({ page }) => {
  await openApp(page)
  await expect(screen(page)).toContainText('/ #')
  await page.keyboard.type('exit'); await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('status')).toContainText('ended')
  await dialog(page).getByRole('button', { name: 'Start again' }).click()
  await expect(screen(page)).toContainText('/ #')
  await expect(screen(page)).not.toContainText('exit')
  await post(page, '/__cut')
  await expect(dialog(page).getByRole('status')).toContainText('lost')
})

test('each part of an app has its own terminal', async ({ page }) => {
  await openApp(page)
  await expect(screen(page)).toContainText('/ #')
  await dialog(page).getByRole('button', { name: 'a-helper' }).click()
  await expect.poll(async () => (await engine(page)).terminals.map((x: any) => x.url.split('/')[3])).toEqual(['id-immich', 'id-a-helper'])
})

test('a stopped app explains why there is no terminal, and still shows its logs', async ({ page }) => {
  await openApp(page, 'Grafana')
  await expect(dialog(page)).toContainText('not running')
  await dialog(page).getByRole('tab', { name: 'Logs' }).click()
  await expect(dialog(page).getByRole('log')).toContainText('grafana started')
})

test('logs stay plain text, follow new lines, and stop following when scrolled up', async ({ page }) => {
  await openApp(page)
  await expect(screen(page)).toContainText('/ #')
  await dialog(page).getByRole('tab', { name: 'Logs' }).click()
  await dialog(page).getByRole('tab', { name: 'Logs' }).hover(); await page.waitForTimeout(300)
  const log = dialog(page).getByRole('log'), fromEnd = () => log.evaluate((el: Element) => el.scrollHeight - el.scrollTop - el.clientHeight)
  await expect(log).toContainText('<img src=x onerror=alert(1)>')
  expect(await log.locator('img').count()).toBe(0)
  await expect(log).not.toContainText('[32m')
  await expect.poll(fromEnd).toBeLessThan(3)
  await post(page, '/__state', { extraLog: 'a new line\n' })
  await expect(log).toContainText('a new line', { timeout: 9000 })
  await expect.poll(fromEnd).toBeLessThan(3)
  await log.evaluate((el: Element) => { el.scrollTop = 0 })
  await post(page, '/__state', { extraLog: 'a new line\nanother line\n' })
  await expect(log).toContainText('another line', { timeout: 9000 })
  expect(await log.evaluate((el: Element) => el.scrollTop)).toBe(0)
  // The chosen tab stays readable under the pointer.
  const [text, back] = await dialog(page).getByRole('tab', { name: 'Logs' }).evaluate((el: Element) => { const c = getComputedStyle(el); return [c.color, c.backgroundColor] })
  expect([text, back]).toEqual(['rgb(20, 20, 28)', 'rgb(255, 255, 255)'])
  // The terminal was kept.
  await dialog(page).getByRole('tab', { name: 'Terminal' }).click()
  await expect(screen(page)).toContainText('/ #')
  expect((await engine(page)).terminals).toHaveLength(1)
})

test('server logs show, download, and say when they cannot be read', async ({ page }) => {
  await openServer(page)
  await dialog(page).getByRole('tab', { name: 'Logs' }).click()
  await expect(dialog(page).getByRole('log')).toContainText('2026-12-26T19:40:44 HomeOS is ready')
  const file = page.waitForEvent('download')
  await dialog(page).getByRole('button', { name: 'Download' }).click()
  expect((await file).suggestedFilename()).toBe('homeos-logs.txt')
  await post(page, '/__state', { fail: { 'GET /v1/sys/logs': 500 } })
  await expect(dialog(page).getByRole('alert')).toContainText('keeps trying', { timeout: 9000 })
})

test('@phone the terminal fits a phone', async ({ page }) => {
  await signIn(page); await page.getByRole('button', { name: 'Options for Immich' }).click()
  await page.getByRole('menuitem', { name: 'Terminal and Logs' }).click()
  await expect(screen(page)).toContainText('/ #')
  expect(await dialog(page).evaluate((el: Element) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  const cols = Number(new URL((await engine(page)).terminals[0].url, 'http://x').searchParams.get('cols'))
  expect(cols).toBeGreaterThan(30)
  if (page.viewportSize()!.width < 500) expect(cols).toBeLessThan(70)
})
