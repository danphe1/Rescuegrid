import { expect, test, type Page } from '@playwright/test'

/** Collects what the browser blocked or could not load, such as a CSP or CORS problem. */
function problems(page: Page) {
  const found: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy|CORS|blocked|Failed to fetch|net::ERR/.test(m.text())) found.push(m.text()) })
  page.on('pageerror', (e) => found.push(e.message))
  return found
}

test('Responder loads and reaches the staging server', async ({ page }) => {
  const bad = problems(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/rescuer')
  await page.getByLabel('Phone').fill('9800000000')
  await page.getByLabel('Rescuer code').fill('not-a-real-code')
  const answer = page.waitForResponse((r) => r.url().includes('/functions/v1/rescue-tracker-api') && r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('alert').first()).toBeVisible()
  expect(bad).toEqual([]) // Says why, when the browser blocks the request.
  const r = await answer
  expect(new URL(r.url()).host).toBe('rnfenybrgqhtsxnpouzw.supabase.co')
  expect(r.status()).toBe(403)
  await expect(page.getByRole('alert').first()).toBeVisible()
  expect(bad).toEqual([])
})

test('Command loads and reaches the staging sign-in', async ({ page }) => {
  const bad = problems(page)
  await page.goto('/command')
  await page.getByLabel('Email').fill('nobody@staging.example.com')
  await page.getByLabel('Password').fill('not-a-real-password')
  const answer = page.waitForResponse((r) => r.url().includes('/auth/v1/token') && r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Sign in' }).click()
  const r = await answer
  expect(new URL(r.url()).host).toBe('rnfenybrgqhtsxnpouzw.supabase.co')
  expect(r.status()).toBe(400)
  await expect(page.getByRole('alert').first()).toBeVisible()
  expect(bad).toEqual([])
})

test('the service worker makes Responder open without a connection', async ({ page, context }) => {
  await page.goto('/rescuer')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
})

test('a map tile loads', async ({ page }) => {
  await page.goto('/rescuer')
  const ok = await page.evaluate(() => new Promise((done) => { const i = new Image(); i.onload = () => done(i.naturalWidth); i.onerror = () => done(0); i.src = 'https://tile.openstreetmap.org/7/94/53.png' }))
  expect(ok).toBe(256)
})

test('public pages and security headers are there', async ({ request }) => {
  for (const path of ['/', '/rescuer', '/command', '/privacy.html', '/rescuer.webmanifest', '/rescue-sw.js']) expect((await request.get(path)).status(), path).toBe(200)
  const h = (await request.get('/command')).headers()
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(h['strict-transport-security']).toBeTruthy()
})

test('both apps can be installed', async ({ page }) => {
  for (const [path, name] of [['/rescuer', 'Nepal Scouts Rescue'], ['/command', 'Rescue Command']]) {
    await page.goto(path)
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    const cdp = await page.context().newCDPSession(page)
    await expect.poll(async () => JSON.parse((await cdp.send('Page.getAppManifest')).data || '{}').name).toBe(name)
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
    expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito')).toEqual([])
  }
})
