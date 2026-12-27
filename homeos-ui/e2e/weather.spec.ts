import { appNames, engine, expect, post, signIn, test } from './helpers'

test('weather is set up next to the clock, changes unit, and can be turned off @phone', async ({ page }) => {
  await signIn(page)
  const button = page.getByRole('button', { name: 'Set up the weather' }), clock = page.getByTestId('clock')
  const [w, c] = [(await button.boundingBox())!, (await clock.boundingBox())!]
  expect(w.x).toBeGreaterThanOrEqual(c.x + c.width); expect(Math.abs(w.y + w.height / 2 - c.y - c.height / 2)).toBeLessThan(6)
  await button.click(); await page.getByLabel('Town or city').fill('ath'); await page.getByRole('button', { name: 'Search' }).click()
  await page.getByRole('button', { name: /Athens/ }).click()
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(6); await expect(page.getByRole('dialog')).toContainText('Partly cloudy, Athens')
  await page.getByRole('button', { name: '°F' }).click(); await expect(page.getByRole('dialog')).toContainText('54°')
  await page.keyboard.press('Escape'); await expect(page.getByRole('button', { name: 'Partly cloudy, 54° in Athens' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: /in Athens/ }).click(); await page.getByRole('button', { name: 'Turn off' }).click()
  await expect.poll(async () => (await engine(page)).custom.weather).toBeUndefined()
})
test('the licence and project links are folded away in Settings', async ({ page }) => {
  await signIn(page); await expect(page.getByText('Apache 2.0')).toHaveCount(0); await expect(page.getByRole('link', { name: 'Code' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByText('Apache 2.0')).toBeHidden(); await page.getByText('About HomeOS').click()
  await expect(page.getByText('Apache 2.0')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Report a problem' })).toHaveAttribute('href', /issues$/); await expect(page.getByRole('link', { name: 'Code' })).toBeVisible()
})
test('copies the home screen from CasaOS after asking', async ({ page }) => {
  await post(page, '/__state', { casaos: { found: true, wallpaper: '', order: ['jellyfin', 'immich'], links: [], apps: [] } })
  await signIn(page); await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Look' }).click(); await expect(page.getByRole('dialog')).toContainText('the order of your apps')
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(async () => (await appNames(page))[0]).toBe('Jellyfin')
})
test('the whole dock fits on the screen @phone', async ({ page }) => {
  await signIn(page)
  const width = page.viewportSize()!.width
  for (const b of await page.getByRole('navigation', { name: 'Dock' }).getByRole('button').all()) { const box = (await b.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width); expect(box.width).toBeGreaterThan(36) }
})
