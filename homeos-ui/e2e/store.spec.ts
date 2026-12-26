import { engine, expect, post, signIn, test } from './helpers'

const openStore = async (page: any) => {
  await page.getByRole('button', { name: 'App Store', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'App Store' })).toBeVisible()
  await expect(page.getByTestId('store-app').first()).toBeVisible()
}
const card = (page: any, name: string) => page.getByTestId('store-app').filter({ hasText: name })
const event = (page: any, name: string, more = {}) => post(page, '/__emit', { name, properties: { 'app:name': 'frigate', 'app:title': '{"en_us":"Frigate"}', ...more } })

test('the App Store opens inside HomeOS, and can be browsed and searched', async ({ page, context }) => {
  await signIn(page)
  let tabs = 0; context.on('page', () => { tabs++ })
  await openStore(page)
  expect(tabs).toBe(0)
  await expect(page.getByRole('heading', { name: 'Featured Apps' })).toBeVisible()
  await page.getByRole('button', { name: 'AI', exact: true }).click()
  await expect(page.getByTestId('store-app')).toHaveCount(1)
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Search an app...' }).fill('camera record')
  await expect(page.getByTestId('store-app')).toHaveCount(1)
  await expect(card(page, 'Frigate')).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search an app...' }).fill('zzz')
  await expect(page.getByText('No apps match')).toBeVisible()
})

test('app details show what it is, and going back keeps the place in the list', async ({ page }) => {
  await signIn(page); await openStore(page)
  const list = page.getByTestId('store-list')
  await card(page, 'Filler 30').scrollIntoViewIfNeeded()
  // Read at the click itself: pictures still arriving can move the list before it.
  await list.evaluate((el) => el.addEventListener('click', () => { el.dataset.place = String(el.scrollTop) }, { capture: true, once: true }))
  await card(page, 'Filler 30').getByRole('button', { name: 'Filler 30' }).click()
  const place = Number(await list.getAttribute('data-place'))
  expect(place).toBeGreaterThan(50)
  const detail = page.getByRole('article', { name: 'Filler 30' })
  await expect(detail).toContainText('64 MB')
  await expect(detail.locator('strong')).toHaveText('thing')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(detail).toHaveCount(0)
  expect(Math.abs(await list.evaluate((el) => el.scrollTop) - place)).toBeLessThan(2)
})

test('installing shows its tips first, then progress, then Open', async ({ page }) => {
  await signIn(page); await openStore(page)
  await card(page, 'Frigate').getByRole('button', { name: 'Install' }).click()
  await expect(page.getByText('Plug in a camera first.')).toBeVisible()
  expect((await engine(page)).installs ?? []).toHaveLength(0)
  await page.getByRole('article').getByRole('button', { name: 'Install', exact: true }).click()
  await expect.poll(async () => (await engine(page)).installs?.length).toBe(1)
  await event(page, 'app:install-begin'); await event(page, 'app:install-progress', { 'app:progress': '40' })
  await expect(page.getByRole('article').getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
  await post(page, '/__state', { installed: ['frigate'] }); await event(page, 'app:install-end')
  await expect(page.getByRole('article').getByRole('button', { name: 'Open' })).toBeVisible()
})

test('an app without tips installs with one click, and a failure is explained', async ({ page }) => {
  await signIn(page); await openStore(page)
  await card(page, 'Filler 1').first().getByRole('button', { name: 'Install' }).click()
  await expect.poll(async () => (await engine(page)).installs?.length).toBe(1)
  await post(page, '/__emit', { name: 'app:install-error', properties: { 'app:name': 'filler-1', message: 'no space left on device' } })
  await expect(card(page, 'Filler 1').first()).toContainText('no space left on device')
  await expect(card(page, 'Filler 1').first().getByRole('button', { name: 'Install' })).toBeEnabled()
})

test('a port that is taken can be changed on the spot', async ({ page }) => {
  await signIn(page)
  await post(page, '/__state', { taken: ['5000'] })
  await openStore(page)
  await card(page, 'Frigate').getByRole('button', { name: 'Install' }).click()
  await page.getByRole('article').getByRole('button', { name: 'Install', exact: true }).click()
  const field = page.getByLabel('Instead of port 5000')
  await expect(field).toHaveValue('5001')
  await field.fill('5005')
  await page.getByRole('article').getByRole('button', { name: 'Install', exact: true }).click()
  await expect.poll(async () => (await engine(page)).installs?.[0]).toMatch(/published: "5005"[\s\S]*port_map: "5005"/)
})

test('an app that cannot run on this device says why', async ({ page }) => {
  await signIn(page); await openStore(page)
  await expect(card(page, 'Pi Only').getByRole('button', { name: 'Install' })).toBeDisabled()
  await card(page, 'Pi Only').getByRole('button', { name: 'Pi Only' }).click()
  await expect(page.getByRole('article')).toContainText('Not compatible with amd64 devices.')
})

test('store sources can be added and removed, and a bad one says so', async ({ page }) => {
  await signIn(page); await openStore(page)
  await page.getByRole('button', { name: 'Sources' }).click()
  await page.getByLabel('Source address').fill('https://github.com/someone/apps/archive/main.zip')
  await page.getByRole('button', { name: 'Add source' }).click()
  await expect(page.getByRole('region', { name: 'Sources' })).toContainText('someone')
  await page.getByRole('button', { name: 'Remove someone' }).click()
  await page.getByRole('button', { name: 'Are you sure?' }).click()
  await expect(page.getByRole('region', { name: 'Sources' })).not.toContainText('someone')
  await page.getByLabel('Source address').fill('https://bad.example/x.zip')
  await page.getByRole('button', { name: 'Add source' }).click()
  await expect(page.getByRole('alert')).toContainText('could not be added')
})

test('when the store does not answer, it can be tried again', async ({ page }) => {
  await signIn(page)
  await post(page, '/__state', { fail: { 'GET /v2/app_management/apps': 500 } })
  await page.getByRole('button', { name: 'App Store', exact: true }).click()
  await expect(page.getByText('The App Store is not answering')).toBeVisible()
  await post(page, '/__state', { fail: {} })
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByTestId('store-app').first()).toBeVisible()
})

test('parts that still open the original interface say so', async ({ page }) => {
  await signIn(page)
  for (const name of ['Files', 'Terminal and Logs']) await expect(page.getByRole('button', { name, exact: true })).toHaveAccessibleDescription('Opens in CasaOS')
})

test('@phone the store fits a phone', async ({ page }) => {
  await signIn(page); await openStore(page)
  const list = page.getByTestId('store-list')
  expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await card(page, 'Frigate').getByRole('button', { name: 'Frigate' }).click()
  await expect(page.getByRole('article').getByRole('button', { name: 'Install', exact: true })).toBeInViewport()
})
