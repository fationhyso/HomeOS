import { appNames, engine, expect, post, signIn, test } from './helpers'

test('signs in with the shared CasaOS keys, stays signed in, and signs out @phone', async ({ page }) => {
  await signIn(page)
  expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBe('access-1')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Account' }).click()
  await page.getByRole('button', { name: 'Logout' }).click()
  await expect(page.getByLabel('Username')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull()
})

test('a wrong password explains itself and keeps the name typed', async ({ page }) => {
  await page.goto('/next/')
  await page.getByLabel('Username').fill('sam')
  await page.getByLabel('Password').fill('wrong')
  await page.getByRole('button', { name: 'Login' }).click()
  await expect(page.getByRole('alert')).toContainText('password is invalid')
  await expect(page.getByLabel('Username')).toHaveValue('sam')
})

test('an expired sign-in renews itself without the person noticing', async ({ page }) => {
  await signIn(page)
  await post(page, '/__expire')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible()
  await expect(page.getByTestId('app').first()).toBeVisible()
  expect((await engine(page)).calls.filter((c: string) => c === 'POST /v1/users/refresh')).toHaveLength(1)
})

test('clicking the clock switches between 24-hour and 12-hour and is remembered', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 26, 18, 5))
  await signIn(page)
  const clock = page.getByTestId('clock')
  await expect(clock).toHaveText('18:05')
  await clock.click()
  await expect(clock).toHaveText('6:05')
  await page.reload()
  await expect(clock).toHaveText('6:05')
})

test('live numbers show, and resume after the connection drops', async ({ page }) => {
  await signIn(page)
  const status = page.getByTestId('widget-status')
  await expect(status).toContainText('14%')
  await expect(status).toContainText('49%')
  await expect(page.getByTestId('widget-network')).toContainText(/[1-9]\d* KB\/s/)
  await post(page, '/__drop')
  await page.waitForTimeout(500)
  const seen = await page.evaluate(() => new Promise<boolean>((done) => {
    const el = document.querySelector('[data-testid=widget-network]')!
    const o = new MutationObserver(() => { o.disconnect(); done(true) })
    o.observe(el, { subtree: true, characterData: true, childList: true, attributes: true })
    setTimeout(() => done(false), 12_000)
  }))
  expect(seen).toBe(true)
})

test('shows usage by app, and ejects a USB drive', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Usage by app' }).click()
  await expect(page.getByRole('dialog')).toContainText('Immich')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'USB drives' }).click()
  await page.getByRole('button', { name: 'Eject Travel drive' }).click()
  await expect.poll(async () => (await engine(page)).ejected).toEqual({ mount_point: '/media/travel' })
})

test('hiding a widget is saved in the CasaOS format', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Widget settings' }).click()
  await page.getByRole('switch', { name: 'Network Status' }).click()
  await expect(page.getByTestId('widget-network')).toHaveCount(0)
  await expect.poll(async () => (await engine(page)).custom.widgets_config).toContainEqual({ name: 'network', show: false })
  await page.reload()
  await expect(page.getByTestId('widget-status')).toBeVisible()
  await expect(page.getByTestId('widget-network')).toHaveCount(0)
})

test('uses the saved app order; dragging changes it and it survives a reload', async ({ page }) => {
  await signIn(page)
  expect(await appNames(page)).toEqual(['Jellyfin', 'Immich', 'Grafana', 'Nextcloud', 'Router'])
  const from = (await page.getByTestId('app').nth(0).boundingBox())!, to = (await page.getByTestId('app').nth(2).boundingBox())!
  await page.mouse.move(from.x + 40, from.y + 40)
  await page.mouse.down()
  await page.mouse.move(to.x + 50, to.y + 45, { steps: 12 })
  await page.mouse.up()
  await expect.poll(() => appNames(page)).toEqual(['Immich', 'Grafana', 'Jellyfin', 'Nextcloud', 'Router'])
  await expect.poll(async () => (await engine(page)).custom.app_order.data.filter((n: string) => !['App Store', 'Files'].includes(n)))
    .toEqual(['immich', 'grafana', 'jellyfin', 'nextcloud', 'Router'])
  expect((await engine(page)).custom.app_order.data).toEqual(expect.arrayContaining(['App Store', 'Files']))
  await page.reload()
  await expect.poll(() => appNames(page)).toEqual(['Immich', 'Grafana', 'Jellyfin', 'Nextcloud', 'Router'])
})

test('if saving the order fails, the old order returns with a message', async ({ page }) => {
  await signIn(page)
  await post(page, '/__state', { fail: { 'POST /v1/users/current/custom/app_order': 500 } })
  const from = (await page.getByTestId('app').nth(0).boundingBox())!, to = (await page.getByTestId('app').nth(1).boundingBox())!
  await page.mouse.move(from.x + 40, from.y + 40)
  await page.mouse.down()
  await page.mouse.move(to.x + 50, to.y + 45, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByRole('status')).toContainText('could not be saved')
  expect(await appNames(page)).toEqual(['Jellyfin', 'Immich', 'Grafana', 'Nextcloud', 'Router'])
})

test('an app that disappears during a drag ends the drag cleanly', async ({ page }) => {
  await signIn(page)
  const box = (await page.getByTestId('app').nth(0).boundingBox())!
  await page.mouse.move(box.x + 40, box.y + 40)
  await page.mouse.down()
  await page.mouse.move(box.x + 200, box.y + 60, { steps: 5 })
  const { apps } = await engine(page)
  await post(page, '/__state', { apps: apps.filter((a: any) => a.name !== 'jellyfin') })
  await post(page, '/__emit', { name: 'app:uninstall-end', properties: { 'app:name': 'jellyfin' } })
  await expect(page.getByTestId('app')).toHaveCount(4)
  await page.mouse.up()
  await expect(page.locator('.dragging')).toHaveCount(0)
})

test('starts a stopped app and uninstalls with the delete-data choice', async ({ page }) => {
  await signIn(page)
  const app = (name: string) => page.getByTestId('app').filter({ hasText: name })
  await app('Grafana').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Start' }).click()
  await expect.poll(async () => (await engine(page)).apps.find((a: any) => a.name === 'grafana').status).toBe('running')
  await app('Nextcloud').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Uninstall' }).click()
  await page.getByRole('checkbox', { name: /delete/i }).uncheck()
  await page.getByRole('button', { name: 'Uninstall' }).click()
  await expect(app('Nextcloud')).toHaveCount(0)
  expect((await engine(page)).deletedData).toBe('false')
})

test('adds and deletes an external link in the format the old interface reads', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Add an app' }).click()
  await page.getByRole('menuitem', { name: 'Add external link' }).click()
  await page.getByLabel('URL', { exact: true }).fill('http://10.0.0.9')
  await page.getByLabel('Name').fill('Printer')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId('app').filter({ hasText: 'Printer' })).toBeVisible()
  expect((await engine(page)).custom.link).toContainEqual({ hostname: 'http://10.0.0.9', name: 'Printer', icon: '', app_type: 'LinkApp', status: 'running' })
  await page.getByTestId('app').filter({ hasText: 'Printer' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(page.getByTestId('app').filter({ hasText: 'Printer' })).toHaveCount(0)
})

test('a window can be closed while it is still opening, and Escape returns focus to its icon', async ({ page }) => {
  await signIn(page)
  const icon = page.getByRole('button', { name: 'Settings', exact: true })
  await icon.click()
  await page.waitForTimeout(60)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(icon).toBeFocused()
})

test('a failed setting goes back to its old value with a message', async ({ page }) => {
  await signIn(page)
  await post(page, '/__state', { fail: { 'POST /v1/users/current/custom/system': 500 } })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const toggle = page.getByRole('switch', { name: 'Show Search Bar' })
  await toggle.click()
  await expect(page.getByRole('status')).toContainText('could not be saved')
  await expect(toggle).toBeChecked()
})

test('restart asks twice, and the news feed asks before it turns on', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: /news feed/ }).click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  expect((await engine(page)).custom.system.rss_switch).toBe(false)
  await page.getByRole('button', { name: 'Restart' }).click()
  expect((await engine(page)).calls).not.toContain('PUT /v1/sys/state/restart')
  await page.getByRole('button', { name: 'Are you sure?' }).click()
  await expect.poll(async () => (await engine(page)).calls).toContain('PUT /v1/sys/state/restart')
})

test('choosing a wallpaper changes the accent and is remembered', async ({ page }) => {
  await signIn(page)
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())
  await expect.poll(accent).not.toBe('')
  const before = await accent()
  await page.getByTestId('clock').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Change wallpaper' }).click()
  await expect(page.getByRole('dialog')).toContainText('Niklas Jonasson')
  await page.getByRole('button', { name: /Green aurora/ }).click()
  await expect.poll(accent).not.toBe(before)
  await expect.poll(async () => (await engine(page)).custom.wallpaper?.path).toContain('lake')
})

test('no apps, and more than sixty with long names and missing icons, both keep a tidy page @phone', async ({ page }) => {
  await signIn(page)
  const { apps } = await engine(page)
  const many = Array.from({ length: 70 }, (_, i) => ({ ...apps[0], name: `app-${i}`, icon: i % 2 ? '/v1/missing.png' : '', title: { en_us: `An extremely long application name number ${i} that goes on` } }))
  await post(page, '/__state', { apps: many, custom: {} })
  await page.reload()
  await expect(page.getByTestId('app')).toHaveCount(70)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const tops = await page.getByTestId('app').evaluateAll((els) => els.slice(0, 4).map((e) => Math.round(e.getBoundingClientRect().top)))
  expect(new Set(tops).size).toBe(1)
  await post(page, '/__state', { apps: [] })
  await page.reload()
  await expect(page.getByText('No apps yet')).toBeVisible()
})

test('apps come before recommendations, so they are not hidden under the dock', async ({ page }) => {
  await signIn(page)
  const app = (await page.getByTestId('app').first().boundingBox())!, card = (await page.getByRole('heading', { name: 'Sync your data' }).boundingBox())!, dock = (await page.getByRole('navigation', { name: 'Dock' }).boundingBox())!
  expect(app.y).toBeLessThan(card.y)
  expect(app.y + app.height).toBeLessThan(dock.y)
})

test('changing the language changes the words, is saved, and survives a reload', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByLabel('Language').selectOption('de_de')
  await expect(page.getByRole('button', { name: 'Einstellungen', exact: true })).toBeVisible()
  await expect.poll(async () => (await engine(page)).custom.system.lang).toBe('de_de')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Einstellungen', exact: true })).toBeVisible()
})

test('works by keyboard: open an app menu, move an app, and stay inside an open window', async ({ page }) => {
  await signIn(page)
  const first = page.getByTestId('app').first().locator('.app-open')
  await first.focus()
  await page.keyboard.press('Alt+ArrowRight')
  await expect.poll(() => appNames(page)).toEqual(['Immich', 'Jellyfin', 'Grafana', 'Nextcloud', 'Router'])
  await expect.poll(async () => (await engine(page)).custom.app_order.data.slice(0, 2)).toEqual(['immich', 'jellyfin'])
  await page.getByRole('button', { name: 'Account' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  for (let i = 0; i < 8; i++) await page.keyboard.press('Tab')
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role=dialog]')))).toBe(true)
})

test('an install shows progress, then marks the app as new', async ({ page }) => {
  await signIn(page)
  const properties = { 'app:name': 'nextcloud', 'app:title': '{"en_us":"Nextcloud"}', 'app:icon': '' }
  await post(page, '/__emit', { name: 'app:install-progress', properties: { ...properties, 'app:progress': '42' } })
  await expect(page.getByRole('progressbar', { name: 'Nextcloud' })).toHaveAttribute('aria-valuenow', '42')
  await post(page, '/__emit', { name: 'app:install-end', properties })
  await expect(page.getByRole('progressbar', { name: 'Nextcloud' })).toHaveCount(0)
  await expect(page.getByTestId('app').filter({ hasText: 'Nextcloud' })).toContainText('New', { ignoreCase: true })
})

test.describe('with reduced motion on', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } })
  test('windows open and close at once', async ({ page }) => {
    await signIn(page)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    expect(await page.getByRole('dialog').evaluate((el) => el.style.transform)).toBe('')
    await page.keyboard.press('Escape')
    expect(await page.getByRole('dialog').count()).toBe(0)
  })
})

test('while the app service restarts, the apps stay on screen instead of vanishing', async ({ page }) => {
  test.setTimeout(40_000)
  await signIn(page)
  await expect(page.getByTestId('app')).toHaveCount(5)
  await post(page, '/__state', { fail: { 'GET /v2/app_management/web/appgrid': 404 } })
  await expect(page.getByRole('alert')).toContainText('keeps trying', { timeout: 18_000 })
  await expect(page.getByTestId('app')).toHaveCount(5)
  await post(page, '/__state', { fail: {} })
  await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 8_000 })
})

test('choices that could not be read at first are never overwritten with defaults', async ({ page }) => {
  await signIn(page)
  const before = (await engine(page)).custom
  await post(page, '/__state', {
    custom: { ...before, system: { ...before.system, search_engine: 'https://www.bing.com/search?q=' }, widgets_config: [{ name: 'disks', show: false }] },
    fail: Object.fromEntries(['system', 'app_order', 'link', 'widgets_config'].map((k) => [`GET /v1/users/current/custom/${k}`, 404])),
  })
  await page.reload()
  await expect(page.getByTestId('clock')).toBeVisible()
  await page.waitForTimeout(500)
  await post(page, '/__state', { fail: {} })

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Show recommended apps' }).click()
  await expect.poll(async () => (await engine(page)).custom.system.recommend_switch).toBe(false)
  expect((await engine(page)).custom.system.search_engine).toBe('https://www.bing.com/search?q=')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Widget settings' }).click()
  await page.getByRole('switch', { name: 'Network status' }).click()
  await expect.poll(async () => (await engine(page)).custom.widgets_config).toEqual(expect.arrayContaining([{ name: 'disks', show: false }, { name: 'network', show: false }]))
  await page.keyboard.press('Escape')

  await expect.poll(() => appNames(page), { timeout: 8_000 }).toEqual(['Jellyfin', 'Immich', 'Grafana', 'Nextcloud', 'Router'])
})
