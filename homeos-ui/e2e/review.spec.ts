import { appNames, engine, expect, post, signIn, test } from './helpers'

const app = (page: any, name: string) => page.getByTestId('app').filter({ hasText: name })
const patchCustom = async (page: any, change: object) => post(page, '/__state', { custom: { ...(await engine(page)).custom, ...change } })

test('a setting changed elsewhere survives a change made here', async ({ page }) => {
  await signIn(page)
  await patchCustom(page, { system: { ...(await engine(page)).custom.system, search_engine: 'https://www.bing.com/search?q=' }, widgets_config: [{ name: 'disks', show: false }] })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Show recommended apps' }).click()
  await expect.poll(async () => (await engine(page)).custom.system.recommend_switch).toBe(false)
  expect((await engine(page)).custom.system.search_engine).toBe('https://www.bing.com/search?q=')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Widget settings' }).click()
  await page.getByRole('switch', { name: 'Network status' }).click()
  await expect.poll(async () => (await engine(page)).custom.widgets_config).toEqual(expect.arrayContaining([{ name: 'disks', show: false }, { name: 'network', show: false }]))
})

test('an order changed elsewhere appears here, and a link added elsewhere is not lost', async ({ page }) => {
  await signIn(page)
  await patchCustom(page, { app_order: { data: ['nextcloud', 'grafana', 'immich', 'jellyfin', 'Router'] } })
  await expect.poll(() => appNames(page), { timeout: 8000 }).toEqual(['Nextcloud', 'Grafana', 'Immich', 'Jellyfin', 'Router'])
  const { link } = (await engine(page)).custom
  await patchCustom(page, { link: [...link, { ...link[0], name: 'Camera', hostname: 'http://10.0.0.7' }] })
  await app(page, 'Router').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(app(page, 'Router')).toHaveCount(0)
  expect((await engine(page)).custom.link.map((l: any) => l.name)).toEqual(['Camera'])
})

test('dropping an icon at the very moment it crosses another saves the new order', async ({ page }) => {
  await signIn(page)
  await page.evaluate(() => {
    const [a, b] = [...document.querySelectorAll<HTMLElement>('[data-app]')], from = a!.getBoundingClientRect(), to = b!.getBoundingClientRect()
    const fire = (el: EventTarget, type: string, x: number, y: number) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', clientX: x, clientY: y, button: 0 }))
    fire(a!.querySelector('.app-pic')!, 'pointerdown', from.x + 40, from.y + 40)
    fire(window, 'pointermove', to.x + 50, to.y + 40); fire(window, 'pointerup', to.x + 50, to.y + 40)
  })
  await expect.poll(async () => (await engine(page)).custom.app_order.data.slice(0, 2)).toEqual(['immich', 'jellyfin'])
})

test('the language saved in CasaOS is used in a new browser', async ({ page }) => {
  await patchCustom(page, { system: { ...(await engine(page)).custom.system, lang: 'de_de' } })
  await signIn(page).catch(() => {})
  await expect(page.getByRole('button', { name: 'Einstellungen', exact: true })).toBeVisible()
})

test('an unknown saved language shows as the closest one, not the first in the list', async ({ page }) => {
  await patchCustom(page, { system: { ...(await engine(page)).custom.system, lang: 'en_gb' } })
  await signIn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByLabel('Language')).toHaveValue('en_us')
})

test('when an app fails to start in the background, it says why', async ({ page }) => {
  await signIn(page)
  await post(page, '/__state', { background: true })
  await app(page, 'Grafana').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Start' }).click()
  await page.waitForTimeout(300)
  await expect(app(page, 'Grafana')).toHaveClass(/busy/)
  await post(page, '/__emit', { name: 'app:start-error', properties: { 'app:name': 'grafana', message: 'port 3000 is already in use' } })
  await expect(page.getByRole('status')).toContainText('port 3000 is already in use')
  await expect(app(page, 'Grafana')).not.toHaveClass(/busy/)
})

test('install progress left over from a lost connection goes away, and can be closed', async ({ page }) => {
  await signIn(page)
  const begin = () => post(page, '/__emit', { name: 'app:install-progress', properties: { 'app:name': 'x', 'app:title': '{"en_us":"Photos"}', 'app:progress': '30' } })
  const bar = page.getByRole('progressbar', { name: 'Photos' })
  await begin(); await expect(bar).toBeVisible()
  await page.getByRole('region', { name: 'Photos' }).getByRole('button', { name: 'Close' }).click()
  await expect(bar).toHaveCount(0)
  await begin(); await page.waitForTimeout(300)
  await expect(bar).toHaveCount(0) // closed means closed, until another install starts
  await post(page, '/__emit', { name: 'app:install-begin', properties: { 'app:name': 'x', 'app:title': '{"en_us":"Photos"}' } })
  await expect(bar).toBeVisible()
  await post(page, '/__drop')
  await expect(bar).toHaveCount(0, { timeout: 10_000 })
})

test('links written as //address open and can be edited, and older ones are saved cleanly', async ({ page, context }) => {
  await patchCustom(page, { link: [{ name: 'Short', hostname: '//127.0.0.1:8099/x', icon: '', app_type: 'LinkApp', status: 'running' }, { name: 'Older', host: 'http://10.0.0.2', type: 'LinkApp', state: 'running', icon: '' }] })
  await signIn(page)
  const opened = context.waitForEvent('page')
  await app(page, 'Short').click()
  expect((await opened).url()).toBe('http://127.0.0.1:8099/x')
  await app(page, 'Older').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await expect(page.getByLabel('URL', { exact: true })).toBeFocused()
  await page.getByLabel('URL', { exact: true }).fill('http://10.0.0.3')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await engine(page)).custom.link[1]).toEqual({ name: 'Older', hostname: 'http://10.0.0.3', icon: '', app_type: 'LinkApp', status: 'running' })
})

test('Alt+arrow at the end of the list does not leave the page', async ({ page }) => {
  await signIn(page)
  await page.locator('[data-app] .app-open').first().focus()
  const stopped = await page.evaluate(() => !document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true })))
  expect(stopped).toBe(true)
})

test('every app menu can be opened from a visible button by keyboard', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Options for Immich' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Uninstall' })).toBeVisible()
})

test('tapping away from a menu only closes the menu', async ({ page, context }) => {
  await signIn(page)
  let opened = 0; context.on('page', () => { opened++ })
  await app(page, 'Immich').click({ button: 'right' })
  await expect(page.getByRole('menu')).toBeVisible()
  await app(page, 'Jellyfin').click({ force: true })
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(opened).toBe(0)
})

test('slow tips do not replace a window opened since', async ({ page }) => {
  await signIn(page)
  await page.route('**/v2/app_management/compose/immich', async (r) => { await new Promise((d) => setTimeout(d, 900)); await r.continue() })
  await app(page, 'Immich').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Tips' }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.waitForTimeout(1500)
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
})

test('an app opened from HomeOS cannot control the HomeOS tab', async ({ page, context }) => {
  await signIn(page)
  const opened = context.waitForEvent('page')
  await app(page, 'Grafana').click()
  expect(await (await opened).evaluate(() => window.opener)).toBeNull()
})

test('uninstall passes on the choice to delete data', async ({ page }) => {
  await signIn(page)
  await app(page, 'Nextcloud').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Uninstall' }).click()
  await page.getByRole('checkbox', { name: /delete/i }).check()
  await page.getByRole('button', { name: 'Uninstall' }).click()
  await expect.poll(async () => (await engine(page)).deletedData).toBe('true')
})
