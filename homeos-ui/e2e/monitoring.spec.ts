import { engine, expect, post, signIn, test } from './helpers'

const openIt = async (page: any) => { await signIn(page); await page.getByRole('button', { name: 'Monitoring', exact: true }).click() }

test('charts show each measure, read out values, and leave gaps @phone', async ({ page }) => {
  await openIt(page)
  const cpu = page.getByRole('figure', { name: 'CPU' })
  await expect(page.getByRole('figure')).toHaveCount(5)
  await expect(cpu.locator('path.stroke')).toHaveCount(2)
  await cpu.locator('.plot').focus(); await page.keyboard.press('ArrowLeft')
  await expect(cpu.locator('.tip')).toContainText('%')
  await expect(cpu).toContainText('Alert at 90%')
  await page.getByRole('button', { name: '30 days' }).click()
  await expect(page.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: /as a table/ }).click()
  await expect(page.getByRole('region', { name: 'Readings' }).getByRole('row').nth(5)).toContainText('48°C')
  expect(await page.locator('.window-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
})
test('alert limits are changed and saved', async ({ page }) => {
  await openIt(page)
  await page.getByRole('button', { name: 'Change alerts' }).click()
  await page.getByLabel('CPU above (%)').fill('75')
  await page.getByRole('switch', { name: 'Temperature above' }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => { const { rules } = await engine(page); return [rules.cpu.limit, rules.temp.on] }).toEqual([75, false])
})
test('a new alert appears on the home screen and leads to monitoring', async ({ page }) => {
  await signIn(page)
  await post(page, '/__state', { alerts: [{ id: 1, kind: 'disk', text: 'Storage use is at 95% (limit 90%)', began: Date.now() / 1000 - 600, ended: null }] })
  await post(page, '/__emit', { name: 'homeos:alert', properties: {} })
  await expect(page.getByRole('alert', { name: 'Alert' })).toContainText('Storage use is at 95%')
  await page.getByRole('button', { name: 'Open monitoring' }).click()
  await expect(page.getByRole('dialog')).toContainText('Still going on')
})
