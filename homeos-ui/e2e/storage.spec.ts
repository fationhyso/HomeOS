import { engine, expect, signIn, test } from './helpers'

const openIt = async (page: any) => { await signIn(page); await page.getByRole('button', { name: 'Drives', exact: true }).click(); await expect(page.getByRole('region', { name: 'Fast Stick' })).toBeVisible() }

test('the system drive offers nothing, a stick is connected and disconnected @phone', async ({ page }) => {
  await openIt(page)
  await expect(page.getByRole('region', { name: 'Card' }).getByRole('button')).toHaveCount(0)
  const stick = page.getByRole('region', { name: 'Fast Stick' })
  await stick.getByRole('button', { name: 'Connect', exact: true }).click(); await expect(stick).toContainText('At /mnt/Photos')
  await expect(stick.getByRole('button', { name: /Erase/ })).toBeDisabled()
  await stick.getByRole('button', { name: 'Disconnect', exact: true }).click(); await expect(stick).toContainText('Not connected')
})
test('erasing needs the name of the drive', async ({ page }) => {
  await openIt(page); await page.getByRole('button', { name: 'Erase…' }).click()
  await page.getByLabel(/to confirm/).fill('wrong'); await page.getByRole('button', { name: 'Erase the drive' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('not the name'); expect((await engine(page)).erased).toBeNull()
  await page.getByLabel(/to confirm/).fill('Fast Stick'); await page.getByLabel('Used for').selectOption('exfat'); await page.getByRole('button', { name: 'Erase the drive' }).click()
  await expect(page.getByText('ready at /mnt/Data')).toBeVisible(); expect((await engine(page)).erased).toMatchObject({ id: 'd2', name: 'Data', kind: 'exfat' })
})
