import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { parse } from 'yaml'

// Needs a Docker network called homeos-lan on the test machine: test-vm/ssh.sh sudo docker network create homeos-lan
test.describe.configure({ mode: 'serial', timeout: 150_000 })

// Each start writes down the password exactly as the app itself sees it.
const FILE = `name: gamma
services:
  gamma:
    image: nginx:alpine
    container_name: gamma
    command: ["sh", "-c", "printenv PASS >> /out/pass.txt; exec nginx -g 'daemon off;'"]
    environment:
      OTHER: x
    ports: ["9103:80"]
    volumes: ["/DATA/AppData/gamma:/out"]
`
const token = (page: Page) => page.evaluate(() => localStorage.getItem('access_token')!)
const passwords = async (page: Page) => {
  const r = await page.request.get(`/v1/file?path=/DATA/AppData/gamma/pass.txt&token=${encodeURIComponent(await token(page))}`)
  return r.ok() ? (await r.text()).trim().split('\n') : []
}
const tile = (page: Page) => page.getByTestId('app').filter({ hasText: /gamma/i })
const dialog = (page: Page) => page.getByRole('dialog')
const save = async (page: Page) => { await dialog(page).getByRole('button', { name: 'Save' }).click(); await expect(dialog(page)).toHaveCount(0, { timeout: 60_000 }) }
async function signIn(page: Page) {
  await page.goto('/next/')
  await page.getByLabel('Username').fill('tester')
  await page.getByLabel('Password').fill('homeos-test-1')
  await page.getByRole('button', { name: 'Login' }).click()
  await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible()
}
async function menu(page: Page, item: string) {
  await tile(page).click({ button: 'right' })
  await page.getByRole('menuitem', { name: item, exact: true }).click()
  await expect(dialog(page)).toBeVisible()
}
async function customInstall(page: Page, file: string) {
  await page.getByRole('button', { name: 'Add an app' }).click()
  await page.getByRole('menuitem', { name: 'Install a customized app' }).click()
  await page.getByRole('button', { name: 'Import' }).click()
  await page.getByLabel('Docker command or Compose file').fill(file)
  await page.getByRole('button', { name: 'Use this' }).click()
}

test('a Compose file installs, and a password with a dollar sign arrives unchanged', async ({ page }) => {
  await signIn(page); await customInstall(page, FILE)
  await expect(page.getByLabel('Host port 1')).toHaveValue('9103')
  await page.getByRole('button', { name: 'Add variable' }).click()
  await page.getByLabel('Variable 2').fill('PASS'); await page.getByLabel('Value 2').fill('pa$1')
  await dialog(page).getByRole('button', { name: 'Install', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 60_000 })
  await expect(tile(page)).toBeVisible({ timeout: 90_000 })
  await expect.poll(() => passwords(page), { timeout: 60_000 }).toEqual(['pa$1'])
})

test('saving another setting leaves the password alone, and a new one is used', async ({ page }) => {
  await signIn(page); await menu(page, 'Settings')
  await expect(page.getByLabel('Value 2')).toHaveValue('pa$1')
  await page.getByLabel('App Name').fill('Gamma two'); await page.getByLabel('Host port 1').fill('9104')
  await save(page)
  await expect(tile(page)).toContainText('Gamma two', { timeout: 60_000 })
  await expect.poll(async () => (await passwords(page)).length, { timeout: 60_000 }).toBeGreaterThan(1)
  expect((await passwords(page)).at(-1)).toBe('pa$1')
  await menu(page, 'Settings')
  await expect(page.getByLabel('Host port 1')).toHaveValue('9104')
  await expect(page.getByLabel('Web port')).toHaveValue('9104')
  await page.getByLabel('Value 2').fill('new$2x')
  await save(page)
  await expect.poll(async () => (await passwords(page)).at(-1), { timeout: 60_000 }).toBe('new$2x')
})

test('a port another app uses is marked on its row', async ({ page }) => {
  await signIn(page); await customInstall(page, 'docker run -d --name delta -p 9104:80 nginx:alpine')
  await expect(page.getByLabel('Docker Image')).toHaveValue('nginx')
  await dialog(page).getByRole('button', { name: 'Install', exact: true }).click()
  await expect(page.getByText('Another app already uses this port.')).toBeVisible()
  await expect(page.getByLabel('Host port 1')).toHaveAttribute('aria-invalid', 'true')
})

test('export gives the file back, and tips are kept', async ({ page }) => {
  await signIn(page); await menu(page, 'Settings')
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export' }).click()
  const out = parse(await readFile(await (await file).path(), 'utf8'))
  expect(out.services.gamma.environment).toMatchObject({ OTHER: 'x', PASS: 'new$2x' })
  await page.keyboard.press('Escape'); await expect(dialog(page)).toHaveCount(0)
  await menu(page, 'Tips')
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('textbox', { name: 'Tips' }).fill('Costs $5')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('textbox', { name: 'Tips' })).toHaveCount(0, { timeout: 60_000 })
  await page.reload(); await menu(page, 'Tips')
  await expect(dialog(page)).toContainText('Costs $5')
})

test('joins an existing network, with a memory limit', async ({ page }) => {
  await signIn(page); await menu(page, 'Settings')
  const starts = (await passwords(page)).length
  await dialog(page).getByRole('combobox', { name: /^Network/ }).selectOption('homeos-lan')
  await page.getByText('More settings').click()
  await page.getByLabel(/Memory Limit/).fill('512')
  await save(page)
  await expect.poll(async () => (await passwords(page)).length, { timeout: 60_000 }).toBeGreaterThan(starts)
  await menu(page, 'Settings')
  await expect(dialog(page).getByRole('combobox', { name: /^Network/ })).toHaveValue('homeos-lan')
})
