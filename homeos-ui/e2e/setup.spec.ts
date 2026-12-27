import { engine, expect, post, signIn, test } from './helpers'

test('a new HomeOS asks for the setup code, then opens signed in @phone', async ({ page }) => {
  await post(page, '/__state', { initialized: false })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Welcome to HomeOS' })).toBeVisible()
  const fill = async (code: string, again: string) => {
    await page.getByLabel('Setup code').fill(code); await page.getByLabel('Username').fill('alex')
    await page.getByLabel('Password', { exact: true }).fill('long enough'); await page.getByLabel('Confirm Password').fill(again)
    await page.getByRole('button', { name: 'Create account' }).click()
  }
  await fill('GOODCODE', 'different'); await expect(page.getByRole('alert')).toContainText('do not match')
  await fill('BADCODE', 'long enough'); await expect(page.getByRole('alert')).toContainText('not right')
  await fill('GOODCODE', 'long enough')
  await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible()
  expect((await engine(page)).user.username).toBe('alex')
})

test('what the engine cannot do yet is not offered', async ({ page }) => {
  await post(page, '/__state', { features: { apps: false, usb: false, updates: false } })
  await signIn(page)
  const dock = page.getByRole('navigation', { name: 'Dock' }).or(page.getByLabel('Dock')).first()
  await expect(dock.getByRole('button', { name: 'Settings' })).toBeVisible()
  await expect(dock.getByRole('button', { name: 'App Store' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Files', exact: true })).toHaveCount(0)
  await page.getByTestId('app').first().click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Restart' })).toBeVisible()
  for (const name of ['Uninstall', 'Tips', 'Setting']) await expect(page.getByRole('menuitem', { name, exact: true })).toHaveCount(0)
})

test('a starting app gets a page that waits, then goes there', async ({ page, baseURL }) => {
  const url = `${baseURL}/v1/users/status`
  let up = false
  await page.route(url, (route) => (up ? route.continue() : route.abort()))
  await page.goto(`/#open=${encodeURIComponent(JSON.stringify({ title: 'Grafana', url }))}`)
  await expect(page.getByRole('heading', { name: 'Starting Grafana…' })).toBeVisible()
  await page.waitForTimeout(1500); await expect(page.getByRole('heading', { name: 'Starting Grafana…' })).toBeVisible()
  up = true
  await page.waitForURL(url)
})

test('a crafted link cannot run anything', async ({ page }) => {
  await page.goto(`/#open=${encodeURIComponent(JSON.stringify({ title: 'x', url: 'javascript:alert(1)' }))}`)
  await expect(page.getByRole('button', { name: 'Login' })).toBeVisible()
})
