import { engine, expect, post, signIn, test } from './helpers'

const openIt = async (page: any) => { await signIn(page); await page.getByRole('button', { name: 'Files', exact: true }).click(); await expect(row(page, 'Media')).toBeVisible() }
const list = (page: any) => page.getByRole('list', { name: 'Files' })
const row = (page: any, name: string) => list(page).getByRole('listitem').filter({ hasText: name })
const enter = (page: any, name: string) => row(page, name).getByRole('button').click()

test('folders are walked in and out of, in a sensible order @phone', async ({ page }) => {
  await openIt(page)
  await expect(list(page)).not.toContainText('.hidden')
  await enter(page, 'Media')
  await expect(list(page).locator('b')).toHaveText(['film 2.mkv', 'film 10.mkv'])
  await page.getByRole('button', { name: 'Up one folder' }).click(); await expect(row(page, 'note.txt')).toBeVisible()
  await page.getByRole('button', { name: 'Whole server' }).click(); await enter(page, 'etc')
  await expect(page.getByRole('dialog')).toContainText('not change it'); await expect(page.getByRole('button', { name: 'Upload' })).toHaveCount(0)
  expect(await page.locator('.window-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
})
test('makes, renames and moves', async ({ page }) => {
  await openIt(page)
  await page.getByRole('button', { name: 'New folder' }).click(); await page.getByLabel('Folder name').fill('Trips'); await page.getByRole('button', { name: 'Create' }).click()
  await row(page, 'note.txt').getByRole('checkbox').check(); await page.getByRole('button', { name: 'Rename' }).click()
  await page.getByLabel('New name').fill('plan.txt'); await page.locator('form').getByRole('button', { name: 'Rename' }).click()
  await row(page, 'plan.txt').getByRole('checkbox').check(); await page.getByRole('button', { name: 'Move', exact: true }).click()
  await enter(page, 'Trips'); await page.getByRole('button', { name: 'Move here' }).click()
  await expect(row(page, 'plan.txt')).toBeVisible()
  expect(Object.keys((await engine(page)).tree).filter((p) => /note|plan/.test(p))).toEqual(['/DATA/Trips/plan.txt'])
})
test('deleting asks first', async ({ page }) => {
  await openIt(page)
  await row(page, 'note.txt').getByRole('checkbox').check(); await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click(); expect((await engine(page)).tree['/DATA/note.txt']).toBe('hello')
  await page.getByRole('button', { name: 'Delete' }).click(); await page.getByRole('button', { name: 'Delete for good' }).click()
  await expect(row(page, 'note.txt')).toHaveCount(0)
})
test('uploads, and asks before replacing', async ({ page }) => {
  await openIt(page)
  await page.getByTestId('upload').setInputFiles([{ name: 'new.txt', mimeType: 'text/plain', buffer: Buffer.from('fresh') }, { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('second') }])
  await expect(page.getByRole('alertdialog')).toContainText('note.txt'); expect((await engine(page)).tree['/DATA/new.txt']).toBe('fresh')
  await page.getByRole('button', { name: 'Replace' }).click()
  await expect.poll(async () => (await engine(page)).tree['/DATA/note.txt']).toBe('second')
})
test('shows pictures, edits text, and downloads', async ({ page }) => {
  await openIt(page)
  await enter(page, 'sun.png'); await expect(page.getByRole('img', { name: 'sun.png' })).toBeVisible(); await page.getByRole('button', { name: 'Back to the folder' }).click()
  await enter(page, 'note.txt'); await page.getByRole('textbox', { name: 'note.txt' }).fill('changed')
  await page.getByRole('button', { name: 'Back to the folder' }).click(); await expect(page.getByRole('alert')).toContainText('not saved')
  await page.getByRole('button', { name: 'Save' }).click(); await expect.poll(async () => (await engine(page)).tree['/DATA/note.txt']).toBe('changed')
  const saved = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download' }).click(); expect((await saved).suggestedFilename()).toBe('note.txt')
})
test('Files stays away while the engine cannot do it', async ({ page }) => {
  await post(page, '/__state', { features: { apps: true, files: false, usb: false, updates: false } })
  await signIn(page); await expect(page.getByRole('button', { name: 'Monitoring', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Files', exact: true })).toHaveCount(0)
})
test('a long folder scrolls to its last file @phone', async ({ page }) => {
  const tree: Record<string, string | null> = { '/DATA': null, '/DATA/Media': null }
  for (let i = 0; i < 80; i++) tree[`/DATA/file ${i}.txt`] = 'x'
  await post(page, '/__state', { tree }); await openIt(page)
  await expect(row(page, 'file 79.txt')).not.toBeInViewport()
  await page.getByRole('dialog').hover(); await page.locator('.window-body').evaluate((el) => el.scrollTo(0, 1e6))
  await expect(row(page, 'file 79.txt')).toBeInViewport()
  const [box, body] = await Promise.all([list(page).boundingBox(), page.locator('.window-body').boundingBox()])
  expect(box!.x - body!.x).toBeGreaterThan(10)
})
