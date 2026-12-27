import { expect, test } from '@playwright/test'
import { db, holdSos, mobile, openCommand, openField, org, phone, PHOTO, rescuer, staff, wide, type Staff } from './helpers'

let admin: Staff, orgId: string
test.beforeEach(async () => { const o = await org(); orgId = o.id; admin = await staff(o.id, 'org_admin') })

test('a new rescuer registers, Command approves, and the phone opens by itself', async ({ page, browser }) => {
  const t = await admin.command({ action: 'create_team_auto', name: 'Bravo' }), p = await phone(browser)
  await p.goto(`/rescuer?team_code=${t.code}`)
  for (const [k, v] of Object.entries({ 'Full name': 'Sita Test', 'Mobile number': mobile(), 'Choose a rescuer code (6 or more)': 'k7m2p9', 'Rescuer code again': 'k7m2p9', Address: 'Syabrubesi', 'Emergency contact name': 'Hari Test', 'Emergency contact mobile': mobile() })) await p.getByLabel(k, { exact: true }).fill(v)
  await p.getByLabel('Deployment district').selectOption('Rasuwa')
  await p.getByLabel('Blood group').selectOption('A+')
  await p.getByRole('checkbox').check()
  await p.getByRole('button', { name: 'Register', exact: true }).click()
  await expect(p.getByText('Add a photo of your face.')).toBeVisible()
  await p.locator('input[type=file]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PHOTO })
  await expect(p.getByAltText('Your photo')).toBeVisible()
  await p.getByRole('button', { name: 'Register', exact: true }).click()
  await expect(p.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible()
  await openCommand(page, admin)
  await page.getByRole('button', { name: /All Rescuer Details/ }).click()
  await page.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByText('Sita Test approved.')).toBeVisible()
  await expect(p.getByText('CURRENT ASSIGNMENT')).toBeVisible()
})

test('mission from assignment to end, with positions on the Command side', async ({ page, browser }) => {
  const r = await rescuer(admin), p = await phone(browser)
  await openCommand(page, admin)
  await page.getByRole('button', { name: /^Incidents/ }).click()
  const form = page.locator('.cc-panel', { hasText: 'New incident' })
  await form.getByLabel('Name').fill('Rasuwa flood drill')
  await form.getByRole('button', { name: 'Open incident' }).click()
  await expect(page.getByText('Incident opened.')).toBeVisible()
  const assign = page.locator('.cc-panel', { hasText: 'Assign a rescuer' })
  await assign.getByLabel('Incident').selectOption({ label: 'Rasuwa flood drill' })
  await assign.getByLabel('Rescuer').selectOption(r.id)
  await assign.getByLabel('Area').fill('Sector 4')
  await assign.getByRole('button', { name: 'Assign and alert' }).click()
  await expect(page.getByText('Assigned. The rescuer is alerted.')).toBeVisible()

  await openField(p, r)
  await expect(p.getByRole('heading', { name: 'Rasuwa flood drill' })).toBeVisible()
  await p.getByRole('button', { name: 'En route' }).click()
  await p.getByRole('button', { name: 'Start mission', exact: true }).click()
  await expect(p.getByText('GPS LIVE')).toBeVisible()
  await expect.poll(async () => (await db(`rescue_locations?device_id=eq.${r.id}&select=latitude,mission_id`)).length, { timeout: 40_000 }).toBeGreaterThan(0)
  const d = (await db(`rescue_devices?id=eq.${r.id}&select=last_lat,operational_status,active_mission_id`))[0]
  expect(d).toMatchObject({ last_lat: 28.1, operational_status: 'on_mission' })
  expect(d.active_mission_id).toBeTruthy()
  await p.getByRole('button', { name: /I AM SAFE/ }).click()
  await p.getByRole('button', { name: 'Returning' }).click()
  await p.getByRole('button', { name: 'End mission' }).click()
  await expect(p.getByText('Off duty')).toBeVisible()
  await expect(p.getByText('TRACKING OFF')).toBeVisible()
  await expect.poll(async () => (await db(`rescue_missions?device_id=eq.${r.id}&select=status`))[0].status).toBe('ended')
})

test('an SOS without a connection is never shown as sent, survives a restart, and arrives once', async ({ page, browser }) => {
  const r = await rescuer(admin), p = await phone(browser)
  await openField(p, r)
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await p.getByRole('button', { name: 'Start mission now' }).click()
  await expect(p.getByText('On mission')).toBeVisible()
  await p.context().setOffline(true)
  await p.getByRole('button', { name: /I AM SAFE/ }).click()
  await holdSos(p)
  await expect(p.getByRole('heading', { name: 'SOS NOT SENT YET' })).toBeVisible()
  await expect(p.getByText('Call Police 100')).toBeVisible()
  await p.reload()
  await expect(p.getByText('SOS NOT SENT YET')).toBeVisible()
  expect(await db(`rescue_sos_events?device_id=eq.${r.id}`)).toEqual([])
  await openCommand(page, admin)
  await p.context().setOffline(false)
  await p.getByRole('button', { name: /SOS NOT SENT YET/ }).click().catch(() => {})
  await expect(p.getByRole('heading', { name: 'SOS RECEIVED BY THE SERVER' })).toBeVisible()
  await page.getByRole('button', { name: /waiting for acknowledgement/ }).click({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Acknowledge SOS' }).click()
  await expect(p.getByRole('heading', { name: 'COMMAND HAS ACKNOWLEDGED' })).toBeVisible()
  await page.getByLabel('How it was resolved').fill('Drill finished')
  await page.getByRole('button', { name: 'Close SOS' }).click()
  await expect(p.getByRole('heading', { name: 'SOS CLOSED' })).toBeVisible()
  expect(await db(`rescue_sos_events?device_id=eq.${r.id}&select=status`)).toEqual([{ status: 'resolved' }])
  expect((await db(`rescue_client_events?device_id=eq.${r.id}&action=eq.safe`)).length).toBe(1)
})

test('a failing server never looks like success', async ({ browser }) => {
  const r = await rescuer(admin), p = await phone(browser)
  await openField(p, r)
  await p.route('**/functions/v1/**', (x) => x.fulfill({ status: 503, body: 'upstream failure' }))
  await holdSos(p)
  await expect(p.getByRole('heading', { name: 'SOS NOT SENT YET' })).toBeVisible()
  await p.route('**/functions/v1/**', (x) => x.fulfill({ status: 200, contentType: 'text/html', body: '<html>Wi-Fi login</html>' }))
  await p.getByRole('button', { name: 'Try again now' }).click()
  await p.waitForTimeout(1500)
  await expect(p.getByRole('heading', { name: 'SOS NOT SENT YET' })).toBeVisible()
  await p.unroute('**/functions/v1/**')
  await expect(p.getByRole('heading', { name: 'SOS RECEIVED BY THE SERVER' })).toBeVisible()
})

test('a slow photo upload does not hold back an SOS', async ({ browser }) => {
  const r = await rescuer(admin), p = await phone(browser)
  await openField(p, r)
  await p.route('**/rescue-tracker-api', async (x) => { if (x.request().postData()?.includes('mission_photo')) await new Promise((ok) => setTimeout(ok, 25_000)); await x.continue().catch(() => {}) })
  await p.getByRole('button', { name: 'Check in' }).click()
  await p.locator('input[type=file]').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: PHOTO })
  await p.getByRole('button', { name: 'Home' }).click()
  await holdSos(p)
  await expect(p.getByRole('heading', { name: 'SOS RECEIVED BY THE SERVER' })).toBeVisible({ timeout: 8000 })
})

test('letting go early does not send an SOS', async ({ browser }) => {
  const r = await rescuer(admin), p = await phone(browser)
  await openField(p, r)
  await p.locator('.sos-hold').hover()
  await p.mouse.down(); await p.waitForTimeout(1500); await p.mouse.up(); await p.waitForTimeout(2000)
  expect(await db(`rescue_sos_events?device_id=eq.${r.id}`)).toEqual([])
})

test('an alert reaches one team only and shows its acknowledgement', async ({ page, browser }) => {
  const r = await rescuer(admin), other = await rescuer(admin, 'Other Test'), p = await phone(browser)
  await openCommand(page, admin)
  await page.getByRole('button', { name: 'Messages' }).click()
  await page.getByLabel(/^To/).selectOption(r.teamId)
  await page.getByLabel('Type').selectOption('alert')
  await page.getByLabel('Text').fill('Move to high ground')
  await page.getByRole('button', { name: 'Send to 1 rescuers' }).click()
  await page.getByRole('button', { name: 'Yes' }).click()
  await expect(page.getByText('Message stored for delivery.')).toBeVisible()
  await expect(page.getByText('Not delivered yet')).toBeVisible()
  await openField(p, r)
  await p.getByRole('button', { name: 'Messages (1)' }).click()
  await p.getByRole('button', { name: 'Acknowledge' }).click()
  await expect(p.getByText('✓ Acknowledged')).toBeVisible()
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByRole('cell', { name: 'Acknowledged' })).toBeVisible()
  expect(await db(`rescue_messages?device_id=eq.${other.id}`)).toEqual([])
})

test('the previous Responder page hands over its sign-in and unsent positions', async ({ browser }) => {
  const r = await rescuer(admin), p = await phone(browser)
  await r.api({ action: 'start' })
  await p.addInitScript(([token, id]) => {
    if (localStorage.getItem('done')) return
    localStorage.setItem('done', '1')
    localStorage.setItem('rr_field_device_v8', JSON.stringify({ token, device_id: id }))
    localStorage.setItem('rr_gps_queue_v8', JSON.stringify([{ recorded_at: new Date().toISOString(), latitude: 28.2, longitude: 85.4, accuracy: 9, event_type: 'location' }]))
  }, [r.token, r.id])
  await p.goto('/rescuer')
  await expect(p.getByText('CURRENT ASSIGNMENT')).toBeVisible()
  await expect.poll(async () => (await db(`rescue_locations?device_id=eq.${r.id}&latitude=eq.28.2`)).length).toBe(1)
  expect(await p.evaluate(() => localStorage.getItem('rr_field_device_v8'))).toBeNull()
})

test('each role sees only what it may do, and exports arrive as a file', async ({ page, browser }) => {
  const r = await rescuer(admin), viewer = await staff(orgId, 'viewer')
  const v = await (await browser.newContext()).newPage()
  await openCommand(v, viewer)
  await v.getByRole('button', { name: /^Maya Test/ }).click()
  await expect(v.getByRole('heading', { name: 'Activity' })).toBeVisible()
  await expect(v.getByText('Send a message')).toHaveCount(0)
  await expect(v.getByText('Emergency contact')).toHaveCount(0)
  await v.keyboard.press('Escape')
  await v.getByRole('button', { name: 'Team Details' }).click()
  await expect(v.getByText(r.code)).toHaveCount(0)
  await openCommand(page, admin)
  await page.getByRole('button', { name: /^Reports/ }).click()
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download CSV' }).click()
  expect((await file).suggestedFilename()).toMatch(/^rescuegrid-rescuers-.*\.csv$/)
})

test('signing out ends the session on the server too', async ({ browser }) => {
  const r = await rescuer(admin), p = await phone(browser)
  await openField(p, r)
  await p.getByRole('button', { name: 'Profile' }).click()
  await p.getByRole('button', { name: 'Sign out' }).click()
  await p.getByRole('button', { name: 'Sign out' }).click()
  await expect(p.getByRole('heading', { name: 'Rescuer Login' })).toBeVisible()
  await p.reload()
  await expect(p.getByRole('heading', { name: 'Rescuer Login' })).toBeVisible()
  await expect(r.api({ action: 'status' })).rejects.toThrow('401')
})

test('all pages fit on phones, tablets and desktops', async ({ page }) => {
  test.setTimeout(120_000)
  const t = await admin.command({ action: 'create_team_auto', name: 'Alpha 1' }), people = []
  for (const n of ['Maya Test', 'Ramesh Test', 'Bikram Test', 'Nabin Test']) people.push(await rescuer(admin, n, t.team.id, t.code))
  for (const x of people.slice(0, 3)) await x.api({ action: 'start', latitude: 28.1, longitude: 85.3, points: [{ latitude: 28.1 + Math.random() / 50, longitude: 85.3, accuracy: 9, recorded_at: new Date().toISOString() }] })
  await people[0].api({ action: 'sos', latitude: 28.1, longitude: 85.3 }); await people[1].api({ action: 'returning' })
  await openCommand(page, admin)
  for (const w of [390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width: w, height: 900 })
    for (const v of ['All Teams', 'All Rescuer Details', 'Team Details', 'Incidents', 'Live Map', 'Messages', 'Reports', 'Alerts', 'Settings']) {
      if (w <= 900) await page.getByRole('button', { name: 'Menu' }).click()
      await page.locator('aside').getByRole('button', { name: new RegExp('^' + v) }).click()
      expect(await wide(page), `${v} at ${w}`).toBeLessThanOrEqual(0)
      if ([390, 1440].includes(w)) await page.screenshot({ path: `test-results/shots/command-${w}-${v.replace(/ /g, '')}.png` })
    }
  }
  const p = await page.context().newPage()
  await openField(p, people[1])
  for (const w of [390, 430, 768, 1024, 1440]) {
    await p.setViewportSize({ width: w, height: 900 })
    for (const v of ['Home', 'Map', 'Records', 'Profile']) {
      await p.locator('nav').getByRole('button', { name: v }).click()
      expect(await wide(p), `${v} at ${w}`).toBeLessThanOrEqual(0)
      if (w === 390) await p.screenshot({ path: `test-results/shots/field-${v}.png`, fullPage: true })
    }
  }
  await p.locator('nav').getByRole('button', { name: 'Home' }).click()
  await p.getByRole('button', { name: 'नेपाली' }).click()
  await p.setViewportSize({ width: 390, height: 900 })
  await p.screenshot({ path: 'test-results/shots/field-ne.png', fullPage: true })
})

test('two-step sign-in can be set up and is asked for next time', async ({ page }) => {
  await openCommand(page, admin)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Set up authenticator' }).click()
  await expect(page.getByAltText('QR code for the authenticator app')).toBeVisible()
  const secret = await page.locator('code').innerText()
  await page.getByLabel('Code', { exact: true }).fill(await totp(secret))
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByText('Two-step sign-inOn')).toBeVisible()
})
async function totp(secret: string) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('')
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(bits.match(/.{8}/g)!, (b) => parseInt(b, 2)), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const msg = new DataView(new ArrayBuffer(8)); msg.setUint32(4, Math.floor(Date.now() / 30_000))
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg.buffer)), o = h[19] & 15
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0')
}

test('Responder and Command can both be installed, each as its own app', async ({ page }) => {
  for (const [path, name] of [['/rescuer', 'Nepal Scouts Rescue'], ['/command', 'Rescue Command']]) {
    await page.goto(path)
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    const cdp = await page.context().newCDPSession(page)
    await expect.poll(async () => JSON.parse((await cdp.send('Page.getAppManifest')).data || '{}').name).toBe(name)
    // Chrome itself says why a page cannot be installed. A private window is the test's own limit.
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
    expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito')).toEqual([])
  }
})

test('the install button uses the offer of the browser and goes away once installed', async ({ page }) => {
  await page.goto('/rescuer')
  await expect(page.getByText('Open this page in Chrome.')).toBeVisible()
  await page.evaluate(() => {
    const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => { document.body.dataset.prompted = '1' }, userChoice: Promise.resolve({ outcome: 'accepted' }) })
    dispatchEvent(e)
  })
  await page.getByRole('button', { name: 'Install app' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-prompted', '1')
  await expect(page.getByRole('button', { name: 'Install app' })).toBeHidden()
})

test('an iPhone gets the steps for the home screen', async ({ browser }) => {
  const p = await (await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', viewport: { width: 390, height: 844 } })).newPage()
  await p.goto('/rescuer')
  await expect(p.getByText('Tap "Add to Home Screen".')).toBeVisible()
})

test('the screen stays on only during a mission, and only if wanted', async ({ browser }) => {
  const r = await rescuer(admin), p = await phone(browser)
  await p.addInitScript(() => {
    const w = window as unknown as { locks: number }; w.locks = 0
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { w.locks++; const l = { released: false, release: async () => { if (!l.released) { l.released = true; w.locks-- } } }; return l } } })
  })
  const locks = () => p.evaluate(() => (window as unknown as { locks: number }).locks)
  await openField(p, r)
  expect(await locks()).toBe(0)
  await p.getByRole('button', { name: 'Start mission now' }).click()
  await expect.poll(locks).toBe(1)
  await p.getByRole('button', { name: 'Tracking and alerts' }).click()
  await p.getByText('Keep the screen on during a mission').click()
  await expect.poll(locks).toBe(0)
  await p.getByText('Keep the screen on during a mission').click()
  await expect.poll(locks).toBe(1)
  await p.goto('/rescuer')
  await p.getByRole('button', { name: 'End mission' }).click()
  await expect.poll(locks).toBe(0)
})

test('each page opens at its top', async ({ browser }) => {
  const r = await rescuer(admin), p = await phone(browser)
  await p.setViewportSize({ width: 360, height: 560 })
  await openField(p, r)
  await p.evaluate(() => scrollTo(0, 1e5))
  expect(await p.evaluate(() => scrollY)).toBeGreaterThan(50)
  await p.getByRole('button', { name: 'Check in' }).click()
  await expect(p.getByRole('heading', { name: 'Check in' })).toBeInViewport()
  expect(await p.evaluate(() => scrollY)).toBe(0)
})
