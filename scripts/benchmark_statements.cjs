// Local only. Generate fixtures with statement_fixtures.py first. Never submit a confirmation.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(process.argv[2])
const labels = JSON.parse(fs.readFileSync(path.join(root, 'labels.json'), 'utf8'))

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(12000)
    let confirms = 0
    page.on('requestfinished', req => {
      if (req.url().endsWith('/import/jobs') && req.method() === 'POST')
        console.log('job acknowledgement including local upload (ms)', Math.round(req.timing().responseEnd))
    })
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.pathname.includes('import/confirm')) {
        confirms++
        return route.abort()
      }
      if (url.origin !== 'http://localhost:5173') return route.abort()
      if (process.env.FULL_ENGLISH && url.pathname === '/ocr/v7/eng.traineddata.gz') {
        return route.fulfill({ path: path.resolve('frontend/node_modules/@tesseract.js-data/eng/4.0.0/eng.traineddata.gz') })
      }
      if (url.pathname.startsWith('/api/') || !process.env.STATIC_PREVIEW) return route.continue()
      url.port = '4173'
      return route.fulfill({ response: await route.fetch({ url: url.href, maxRedirects: 0 }) })
    })
    const button = name => page.getByRole('button', { name }).first()
    await page.goto('http://localhost:5173/login')
    await button(/Auto-fill Demo/).click()
    const summary = page.waitForResponse(r => r.url().includes('/dashboard/summary') && r.ok())
    const accounts = page.waitForResponse(r => r.url().endsWith('/accounts') && r.ok())
    await button('Sign In').click()
    await page.waitForURL(/dashboard/)
    await summary
    await page.goto('http://localhost:5173/transactions')
    for (const response of await Promise.all([accounts, summary])) {
      const req = response.request()
      const headers = await req.allHeaders()
      const durations = []
      for (let i = 0; i < 20; i++) {
        const started = performance.now()
        const r = await page.request.get(req.url(), { headers: { authorization: headers.authorization }, maxRedirects: 0 })
        assert.ok(r.ok())
        await r.body()
        durations.push(performance.now() - started)
      }
      console.log(new URL(req.url()).pathname, 'warm p95 ms', Math.ceil(durations.sort((a, b) => a - b)[18]))
    }
    for (const key of ['digital', 'encrypted', 'scan', 'mixed', 'rotated', 'low']) {
      await button(/Analyze or import/).click()
      const select = page.getByLabel('Target Financial Account')
      await select.locator('option').nth(1).waitFor({ state: 'attached' })
      const index = await select.locator('option').evaluateAll(opts => opts.findIndex(opt => opt.textContent.includes('₹')))
      assert.ok(index > 0, 'Local demo needs an INR account')
      await select.selectOption({ index })
      await page.locator('input[type=file]').setInputFiles(path.join(root, key + '.pdf'))
      if (key === 'encrypted') await page.getByRole('dialog').locator('input[type=password]').fill('fixture-only')
      const dialog = page.getByRole('dialog')
      const pending = Promise.race([
        page.waitForResponse(async r => {
          if (r.url().endsWith('/import/preview')) return true
          if (!r.url().includes('/import/jobs/') || r.request().method() !== 'GET') return false
          return !['PENDING', 'PROCESSING'].includes((await r.json()).data?.state)
        }, { timeout: 135000 }),
        dialog.getByRole('alert').waitFor({ timeout: 120000 }).then(() => null),
      ])
      const start = Date.now()
      await button('Parse & Preview Statement').click()
      const res = await pending
      const body = res ? await res.json() : {}
      const data = body.data?.preview ?? (body.data?.previewRows ? body.data : undefined)
      const ms = Date.now() - start
      if (!data) {
        await dialog.getByRole('alert').waitFor()
        console.log(key, ms, body.error?.code || await dialog.getByRole('alert').innerText())
        if (key !== 'low') process.exitCode = 1
      } else {
        const rows = data.previewRows
        const accepted = rows.filter(r => !r.validationError)
        const correct = rows.filter((r, i) => !r.validationError &&
          JSON.stringify(labels[i]) === JSON.stringify([r.date, r.direction, r.exactAmount])).length
        console.log(key, { ms, rows: rows.length, accepted: accepted.length, correct, status: data.reconciliation.status })
        if (accepted.length !== correct || (key !== 'low' && correct !== labels.length)) process.exitCode = 1
        if (key !== 'low') {
          assert.equal(rows.length, labels.length)
          assert.equal(data.reconciliation.status, 'MATCH')
        }
        if (key === 'scan' || key === 'mixed') {
          await dialog.getByText('Ask about this selection').click()
          await dialog.getByLabel('Statement question').fill('Summary')
          await dialog.getByText(/Money out ₹325.00 .*Money in ₹400.00 .*Net ₹75.00/).waitFor()
          const confirm = button('Confirm import')
          assert.ok(await confirm.isDisabled())
          await dialog.getByLabel(/I checked scanned/).check()
          assert.ok(await confirm.isEnabled())
          await button(/^Edit row 1$/).click()
          await dialog.getByLabel('Counterparty', { exact: true }).fill('Sample merchant')
          await dialog.getByLabel(/I checked these values/).check()
          const edited = page.waitForResponse(r => r.url().endsWith('/correct'))
          await button('Update preview').click()
          assert.ok((await edited).ok())
          await dialog.getByText('Sample merchant', { exact: true }).first().waitFor()
          assert.ok(await confirm.isDisabled())
          console.log(key, 'checked preview answers, review and edit')
        }
      }
      await button('Close statement import').click()
    }
    assert.equal(confirms, 0)
  } finally {
    await browser.close()
  }
}
run().catch(err => { console.error(err.message.slice(0, 300)); process.exitCode = 1 })
