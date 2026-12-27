// Takes the pictures for the README from the fake engine, so they never show a real server.
// Usage, after a build: RUN_IMAGE=mcr.microsoft.com/playwright:v1.66.1-noble RUN_ARGS="--ipc=host -v $PWD/../docs:/docs" ./run node screenshots.mjs
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from '@playwright/test'

const out = '/docs/screenshots', at = 'http://127.0.0.1:8099', server = spawn('node', ['fake-engine/server.mjs'], { stdio: 'inherit' })
// The same white tile the real engine puts behind an app's icon.
const tile = (svg) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#f4f4f7"/><image x="10" y="10" width="44" height="44" href="data:image/svg+xml;base64,${svg}"/></svg>`)}`
const tree = Object.fromEntries([...['', '/AppData', '/Documents', '/Downloads', '/Movies', '/Music', '/Photos'].map((d) => [`/DATA${d}`, null]), ...[['Garden plan.pdf', 48_000], ['House budget.xlsx', 21_500], ['Recipes.md', 6_400], ['Sunset at the lake.jpg', 240_000]].map(([name, size]) => [`/DATA/${name}`, 'x'.repeat(size)])])
mkdirSync(out, { recursive: true })
try {
  for (let i = 0; i < 50; i++) { if (await fetch(`${at}/__state`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 100)) }
  const apps = await Promise.all([['Jellyfin'], ['Immich'], ['Nextcloud'], ['Home Assistant', 'home-assistant'], ['Vaultwarden'], ['Grafana'], ['Paperless', 'paperless-ngx'], ['AdGuard Home', 'adguard-home']].map(async ([title, slug = title.toLowerCase()], i) => {
    const r = await fetch(`https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/${slug}.svg`)
    if (!r.ok) throw new Error(`No icon for ${title}`)
    return { name: slug, app_type: 'v2app', title: { en_us: title }, icon: tile(Buffer.from(await r.arrayBuffer()).toString('base64')), status: 'running', scheme: 'http', hostname: '', port: String(9000 + i), index: '/', image: `${slug}:1`, store_app_id: slug, is_uncontrolled: false }
  }))
  const now = await (await fetch(`${at}/__state`)).json()
  const custom = { ...now.custom, app_order: { data: apps.map((a) => a.name) }, link: [], weather: { place: { name: 'Lisbon', area: 'Portugal', lat: 38.7, lon: -9.1 }, unit: 'c' } }
  await fetch(`${at}/__state`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apps, custom, diskHealth: 'good', steady: true, tree }) })
  const browser = await chromium.launch()
  async function visit(viewport, extra = {}) {
    const page = await (await browser.newContext({ viewport, ...extra })).newPage()
    await page.goto(at); await page.getByLabel('Username').fill('sam'); await page.getByLabel('Password', { exact: true }).fill('secret123'); await page.keyboard.press('Enter')
    await page.getByTestId('app').first().waitFor(); await page.waitForTimeout(6000)
    return page
  }
  const shot = async (page, name) => { await page.waitForTimeout(900); await page.screenshot({ path: `${out}/${name}.png` }) }
  const page = await visit({ width: 1366, height: 850 }), close = async () => { await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click(); await page.waitForTimeout(600) }
  await shot(page, 'home')
  await page.getByRole('button', { name: 'Monitoring', exact: true }).click(); await page.getByRole('figure').nth(4).waitFor(); await shot(page, 'monitoring')
  const disk = page.getByRole('group', { name: 'WD Red Plus' }); await disk.getByRole('button').first().click(); await disk.getByRole('figure').first().waitFor(); await disk.evaluate((e) => e.scrollIntoView({ block: 'start' })); await shot(page, 'drives'); await close()
  await page.getByRole('button', { name: 'Files', exact: true }).first().click(); await page.getByRole('dialog').waitFor(); await shot(page, 'files'); await close()
  await page.getByRole('button', { name: 'Partly cloudy', exact: false }).click(); await page.getByRole('dialog').waitFor(); await shot(page, 'weather')
  await shot(await visit({ width: 390, height: 844 }, { deviceScaleFactor: 2 }), 'phone')
  await browser.close()
} finally { server.kill() }
