import { test as base, expect, type Page } from '@playwright/test'

export { expect }
export const post = (page: Page, path: string, data: unknown = {}) => page.request.post(path, { data })
export const engine = async (page: Page) => (await page.request.get('/__state')).json()

export async function signIn(page: Page) {
  await page.goto('/next/')
  await page.getByLabel('Username').fill('sam')
  await page.getByLabel('Password').fill('secret123')
  await page.getByRole('button', { name: 'Login' }).click()
  await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible()
}
export const appNames = (page: Page) => page.getByTestId('app').locator('.app-name').allTextContents()

/** Every test starts from a fresh engine and must finish without page errors. */
export const test = base.extend<{ clean: void }>({
  clean: [async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await post(page, '/__reset')
    await use()
    expect(errors).toEqual([])
  }, { auto: true }],
})
