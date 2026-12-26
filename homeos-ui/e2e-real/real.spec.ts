import { expect, test, type Page } from '@playwright/test'

const USER = { username: 'tester', password: 'homeos-test-1' }
const compose = (name: string, port: number) => `name: ${name}
services:
  ${name}:
    image: nginx:alpine
    container_name: ${name}
    ports:
      - target: 80
        published: "${port}"
        protocol: tcp
    restart: unless-stopped
x-casaos:
  main: ${name}
  index: /
  port_map: "${port}"
  scheme: http
  title:
    en_us: ${name === 'alpha' ? 'Alpha' : 'Beta'}
  icon: ""
  tips:
    before_install:
      en_us: Hello from ${name}
`
const token = (page: Page) => page.evaluate(() => localStorage.getItem('access_token')!)
const custom = async (page: Page, key: string) => (await (await page.request.get(`/v1/users/current/custom/${key}`, { headers: { Authorization: await token(page) } })).json()).data

async function signIn(page: Page) {
  await page.goto('/next/')
  await page.getByLabel('Username').fill(USER.username)
  await page.getByLabel('Password').fill(USER.password)
  await page.getByRole('button', { name: 'Login' }).click()
  await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible()
}
const app = (page: Page, name: string) => page.getByTestId('app').filter({ hasText: name })

test.describe.configure({ mode: 'serial' })

test('an account exists', async ({ request }) => {
  const { data } = await (await request.get('/v1/users/status')).json()
  if (!data.initialized) expect((await (await request.post('/v1/users/register', { data: { ...USER, key: data.key } })).json()).success).toBe(200)
})

test('a wrong password is refused with a reason', async ({ page }) => {
  await page.goto('/next/')
  await page.getByLabel('Username').fill(USER.username)
  await page.getByLabel('Password').fill('wrong-password')
  await page.getByRole('button', { name: 'Login' }).click()
  await expect(page.getByRole('alert')).not.toBeEmpty()
})

test('real numbers arrive and keep moving', async ({ page }) => {
  await signIn(page)
  await expect(page.getByTestId('widget-status')).toContainText(/RAM 1\.9 GB|RAM 2 GB/)
  await expect(page.getByTestId('widget-storage')).toContainText('Total')
  await expect(page.getByTestId('widget-network').locator('path.down')).toHaveCount(1, { timeout: 30_000 })
})

test('installs two apps, showing them as they appear', async ({ page }) => {
  test.setTimeout(150_000)
  await signIn(page)
  const auth = { Authorization: await token(page), 'Content-Type': 'application/yaml' }
  for (const [name, port] of [['alpha', 9101], ['beta', 9102]] as const) {
    const r = await page.request.post('/v2/app_management/compose', { headers: auth, data: compose(name, port) })
    expect(r.ok(), await r.text()).toBe(true)
  }
  await expect(app(page, 'Alpha')).toBeVisible({ timeout: 120_000 })
  await expect(app(page, 'Beta')).toBeVisible({ timeout: 60_000 })
})

test('stops and starts an app, and shows its tips', async ({ page }) => {
  await signIn(page)
  const act = async (name: string, item: string) => { await app(page, name).click({ button: 'right' }); await page.getByRole('menuitem', { name: item, exact: true }).click() }
  await act('Alpha', 'Stop')
  await expect(app(page, 'Alpha')).toHaveClass(/off/, { timeout: 30_000 })
  await act('Alpha', 'Start')
  await expect(app(page, 'Alpha')).not.toHaveClass(/off/, { timeout: 30_000 })
  await act('Alpha', 'Tips')
  await expect(page.getByRole('dialog')).toContainText('Hello from alpha')
})

test('the app order is saved and the original interface shows the same order', async ({ page }) => {
  await signIn(page)
  const names = () => page.getByTestId('app').locator('.app-name').allTextContents()
  await expect.poll(async () => (await names()).length).toBeGreaterThan(1)
  const before = await names()
  await page.getByTestId('app').first().locator('.app-open').focus()
  await page.keyboard.press('Alt+ArrowRight')
  const after = [before[1], before[0], ...before.slice(2)]
  await expect.poll(names).toEqual(after)
  await expect.poll(async () => ((await custom(page, 'app_order'))?.data ?? []).filter((n: string) => ['alpha', 'beta'].includes(n)).map((n: string) => n[0]!.toUpperCase() + n.slice(1))).toEqual(after.filter((n) => ['Alpha', 'Beta'].includes(n!)))
  await page.goto('/')
  const old = page.locator('.app-card .one-line a')
  await expect(old.filter({ hasText: 'Alpha' })).toBeVisible()
  expect((await old.allTextContents()).map((s) => s.trim()).filter((s) => ['Alpha', 'Beta'].includes(s))).toEqual(after.filter((n) => ['Alpha', 'Beta'].includes(n!)))
})

test('settings, wallpaper and uploads are kept by the engine', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Show search bar' }).click()
  await expect(page.getByRole('search')).toHaveCount(0)
  await expect.poll(async () => (await custom(page, 'system')).search_switch).toBe(false)
  await page.getByRole('switch', { name: 'Show search bar' }).click()
  await expect.poll(async () => (await custom(page, 'system')).search_switch).toBe(true)
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles('public/walls/fuji.jpg')
  await expect.poll(async () => (await custom(page, 'wallpaper'))?.from).toBe('Upload')
  await page.reload()
  await expect.poll(() => page.locator('.wall').last().evaluate((el) => (el as HTMLElement).style.backgroundImage)).toContain('/v1/users/image')
})

test('usage by app and the account picture work', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Usage by app' }).click()
  await expect(page.getByRole('dialog')).toContainText(/alpha|beta/i, { timeout: 30_000 })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Account' }).click()
  await expect(page.getByRole('dialog')).toContainText(USER.username)
  await page.locator('input[type=file]').setInputFiles('public/walls/lake.jpg')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('status')).toContainText(/success/i)
})

test('uninstalls both apps', async ({ page }) => {
  await signIn(page)
  for (const name of ['Alpha', 'Beta']) {
    await app(page, name).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Uninstall' }).click()
    await page.getByRole('checkbox', { name: /delete/i }).check()
    await page.getByRole('button', { name: 'Uninstall' }).click()
    await expect(app(page, name)).toHaveCount(0, { timeout: 40_000 })
  }
})
