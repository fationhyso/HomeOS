import { engine, expect, post, signIn, test } from './helpers'
import { parse } from 'yaml'

const openSettings = async (page: any, name: string) => {
  await page.getByTestId('app').filter({ hasText: name }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
  await expect(page.getByLabel('App Name')).toHaveValue(name)
}
const install = (page: any) => page.getByRole('dialog', { name: 'Custom Install' }).getByRole('button', { name: 'Install', exact: true })
const saved = async (page: any) => (await engine(page)).saved

test('changes one setting of an app and leaves the rest of its file alone', async ({ page }) => {
  await signIn(page); await openSettings(page, 'Immich')
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled()
  await page.getByLabel('App Name').fill('Photos')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const { yaml } = await saved(page), out = parse(yaml)
  expect(out['x-casaos'].title.custom).toBe('Photos')
  expect(out.services.immich.healthcheck).toEqual({ test: ['CMD', 'true'] })
  expect(out.services.immich.environment.PASS).toBe('a$$b') // exactly as it was in the file
})

test('a taken port is marked on its row', async ({ page }) => {
  await signIn(page)
  await post(page, '/__state', { taken: ['7777'] })
  await openSettings(page, 'Immich')
  await page.getByLabel('Host port 1').fill('7777')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Another app already uses this port.')).toBeVisible()
  await expect(page.getByLabel('Host port 1')).toHaveAttribute('aria-invalid', 'true')
  expect(await saved(page)).toBeUndefined()
})

test('moving the port an app opens on moves its web page too, unless that was set by hand', async ({ page }) => {
  await signIn(page); await openSettings(page, 'Immich')
  await page.getByLabel('Host port 1').fill(''); await page.getByLabel('Host port 1').pressSequentially('9500')
  await expect(page.getByLabel('Web port')).toHaveValue('9500')
  await page.getByLabel('Web port').fill('443'); await page.getByLabel('Host port 1').fill('9501')
  await expect(page.getByLabel('Web port')).toHaveValue('443')
})

test('installs an app by hand, choosing a folder', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Add an app' }).click()
  await page.getByRole('menuitem', { name: 'Install a customized app' }).click()
  await install(page).click()
  await expect(page.getByLabel('Docker Image')).toHaveAttribute('aria-invalid', 'true')
  await page.getByLabel('Docker Image').fill('nginx'); await page.getByLabel('App Name').fill('My Site')
  await page.getByRole('button', { name: 'Add port' }).click()
  await page.getByLabel('Host port 1').fill('8085'); await page.getByLabel('Container port 1').fill('80')
  await page.getByRole('button', { name: 'Add folder' }).click()
  await page.getByRole('button', { name: 'Choose folder 1' }).click()
  await page.getByRole('button', { name: 'Media', exact: true }).click()
  await page.getByRole('button', { name: 'Use this folder' }).click()
  await expect(page.getByLabel('Host folder 1')).toHaveValue('/DATA/Media')
  await page.getByLabel('Container folder 1').fill('/media')
  await install(page).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const out = parse((await engine(page)).installs[0])
  expect(out).toMatchObject({ name: 'my-site', services: { 'my-site': { image: 'nginx:latest', ports: [{ published: '8085', target: 80 }], volumes: [{ source: '/DATA/Media', target: '/media' }] } }, 'x-casaos': { main: 'my-site', port_map: '8085' } })
})

test('imports a Docker command, and says when text cannot be used', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Add an app' }).click()
  await page.getByRole('menuitem', { name: 'Install a customized app' }).click()
  await page.getByRole('button', { name: 'Import' }).click()
  await page.getByLabel('Docker command or Compose file').fill('nonsense: [')
  await page.getByRole('button', { name: 'Use this' }).click()
  await expect(page.getByRole('alert')).toContainText('Compose')
  await page.getByLabel('Docker command or Compose file').fill('docker run -d --name web -p 8088:80 -e TZ=Europe/Paris nginx:1.2')
  await page.getByRole('button', { name: 'Use this' }).click()
  await expect(page.getByLabel('Docker Image')).toHaveValue('nginx')
  await expect(page.getByLabel('Tag')).toHaveValue('1.2')
  await expect(page.getByLabel('Host port 1')).toHaveValue('8088')
})

test('Custom Install in the store starts from the store settings', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'App Store', exact: true }).click()
  await page.getByTestId('store-app').filter({ hasText: 'Frigate' }).getByRole('button', { name: 'Frigate' }).click()
  await page.getByRole('article').getByRole('button', { name: 'Custom Install' }).click()
  await expect(page.getByLabel('Host port 1')).toHaveValue('5000')
  await page.getByLabel('Host port 1').fill('5050')
  await install(page).click()
  await expect.poll(async () => (await engine(page)).installs?.[0]).toMatch(/published: "5050"/)
})

test('unsaved changes are not lost by one stray click', async ({ page }) => {
  await signIn(page); await openSettings(page, 'Immich')
  await page.getByLabel('App Name').fill('Photos')
  await page.keyboard.press('Escape')
  await expect(page.getByText('Close without saving?')).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page.getByLabel('App Name')).toHaveValue('Photos')
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Close without saving' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('exports the settings file, and tips can be edited', async ({ page }) => {
  await signIn(page); await openSettings(page, 'Immich')
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export' }).click()
  expect((await file).suggestedFilename()).toBe('Immich.yaml')
  await page.keyboard.press('Escape')
  await page.getByTestId('app').filter({ hasText: 'Immich' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Tips' }).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('textbox', { name: 'Tips' }).fill('Ask Sam for the key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('textbox', { name: 'Tips' })).toHaveCount(0)
  await expect(page.getByRole('dialog')).toContainText('Ask Sam for the key')
  expect(parse((await saved(page)).yaml)['x-casaos'].tips.custom).toBe('Ask Sam for the key')
})

test('@phone the add buttons cover nothing', async ({ page }) => {
  await signIn(page); await page.getByRole('button', { name: 'Options for Immich' }).click()
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
  await page.getByText('More settings').click()
  for (const what of ['port', 'folder', 'variable', 'device', 'command']) await page.getByRole('button', { name: `Add ${what}` }).click()
  const covered = await page.locator('.form-scroll').evaluate((form) => {
    const boxes = [...form.querySelectorAll('fieldset button:not(.with-pick button), fieldset input, fieldset select')].map((el) => ({ name: el.getAttribute('aria-label'), r: el.getBoundingClientRect() }))
    return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1).map((b) => `${a.name} / ${b.name}`))
  })
  expect(covered).toEqual([])
})

test('@phone app settings fit a phone', async ({ page }) => {
  await signIn(page); await page.getByRole('button', { name: 'Options for Immich' }).click()
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
  await expect(page.getByLabel('App Name')).toHaveValue('Immich')
  expect(await page.locator('.form-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
})
