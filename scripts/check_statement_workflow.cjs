// Local Vite + local INR demo only. Supply directories of paired PDFs and JSON labels.
// No exports, input contents or previews are written to disk. Review is never confirmed.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const path = require('node:path')
const root = path.resolve(process.argv[2])
const labels = path.resolve(process.argv[3])
const { execFileSync } = require('node:child_process')


const origin = process.env.PREVIEW_BUILD ? 'http://127.0.0.1:15173' : 'http://localhost:5173'
async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(12000)
    let confirms = 0
    await page.addInitScript(()=>{window.print=()=>{window.printed=document.querySelector('.statement-print')?.outerHTML}})
    page.on('pageerror',()=>{ process.exitCode=1 })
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
      if (url.origin !== origin && url.origin !== 'http://127.0.0.1:18088') return route.abort()
      return route.continue()
    })
    const button = name => page.getByRole('button', { name }).first()
    await page.goto(origin + '/login')
    await button(/Auto-fill Demo/).click()
    const summary = page.waitForResponse(r => r.url().includes('/dashboard/summary') && r.ok())
    const accounts = page.waitForResponse(r => r.url().endsWith('/accounts') && r.ok())
    await button('Sign In').click()
    await page.waitForURL(/dashboard/)
    await summary
    await page.goto(origin + '/analyzer')
    await accounts
    for (const key of (process.env.CASES||'Sample Bank Statement,00018,00001,00004,00010,00023').split(',')) {
      if (!(await page.locator('.analyzer').count())) await page.goto(origin + '/analyzer')
      const select = page.getByLabel('Target Financial Account')
      await select.locator('option').nth(1).waitFor({ state: 'attached' })
      const index = await select.locator('option').evaluateAll(opts => opts.findIndex(opt => opt.textContent.includes('₹')))
      assert.ok(index > 0, 'Local demo needs an INR account')
      await select.selectOption({ index })
      assert.match(key, /^(?:Sample Bank Statement|000(?:01|04|10|18|23))$/)
      await page.locator('input[type=file]').setInputFiles(path.join(root, key + '.pdf'))
      const dialog = page.locator('.analyzer-body')
      const tab = name => dialog.getByRole('group',{name:'Statement sections'}).getByRole('button',{name,exact:true}).click()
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
        process.exitCode=1
        console.log(key, ms, 'abstained',body.error?.code || body.data?.state || 'before upload')
      } else {
        const rows = data.previewRows
        const score = execFileSync('python3', [path.join(__dirname, 'score_statement_preview.py'),
          path.join(labels,key+'.json'), '-'], { input: JSON.stringify({ms,...data}), encoding:'utf8' })
        console.log(key, score.trim())
        const accepted = rows.filter(r => !r.validationError)
        console.log(key,ms,rows.length,accepted.length,data.reconciliation.status,data.reconciliation.compared)
        const curr=v=>'₹'+Number(v).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})
        const details=async name=>dialog.locator('summary').filter({hasText:name}).first().click()
        const report=dialog.locator('[aria-label="Statement analysis"]')
        try {
          await report.waitFor()
          for(const width of [390,1366]){
            await page.setViewportSize({width,height:860})
            await page.emulateMedia({colorScheme:width===390?'light':'dark'})
            await dialog.evaluate(e=>e.scrollTop=0)
            await page.waitForTimeout(160)
            const size=await dialog.evaluate(e=>e.scrollWidth-e.clientWidth)
            assert.ok(size<=1,'dialog overflow '+size)
            await tab('Overview')
            const amounts=await report.locator('dd').allTextContents()
            assert.equal(amounts[0],curr(data.reconciliation.debits))
            assert.equal(amounts[1],curr(data.reconciliation.credits))
            const month=accepted[0].date.slice(0,7)
            const cash=report.locator('button[aria-label*=" · In "]').first()
            const label=await cash.getAttribute('aria-label')
            const total=side=>accepted.filter(r=>r.date.startsWith(month)&&r.direction===side).reduce((v,r)=>v+Number(r.exactAmount),0)
            assert.ok(label.includes('Out '+curr(total('DEBIT'))) &&label.includes('In '+curr(total('CREDIT'))),'chart')
            await cash.click()
            assert.equal(await report.locator('dd').first().textContent(),curr(total('DEBIT')))
            await button('Reset filters').click()
            await tab('People & merchants')
            const people=dialog.locator('details').filter({hasText:'People & businesses'}).first()
            await people.locator('button').first().click()
            await people.getByText(/Average sent|Recent entries/).first().waitFor()
            await tab('Overview')
            await report.locator('.balance-plot svg').first().waitFor()
            await details('Ask about this selection')
            await dialog.getByLabel('Statement question').fill('How much did I spend through UPI?')
            await dialog.getByText(/UPI debits|No matching entries/).first().waitFor()
            await details('Ask about this selection')
            await tab('Review')
            const status=dialog.getByLabel('Payment status')
            await status.selectOption(data.reconciliation.failed?'failed':'errors')
            assert.equal(await dialog.locator('.statement-rows tbody tr').count(),Math.min(25,data.reconciliation.failed||data.errorRows))
            await button('Reset filters').click()
            console.log(key,width,'UI passed')
          }
          await button('Print / Save PDF').click()
          assert.ok(await page.evaluate(()=>!!window.printed?.includes('Cash flow')))
          const printPage=await browser.newPage()
          await printPage.setContent(await page.evaluate(()=>'<html><head>'+[...document.querySelectorAll('style')].map(e=>e.outerHTML).join('')+'</head><body>'+window.printed+'</body></html>'))
          assert.ok((await printPage.pdf({format:'A4'})).length>6000)
          await printPage.close()
          const category=dialog.locator('select[aria-label^="Category for row"]').first()
          await category.selectOption({index:2})
          await button(/^Edit row /).click()
          await dialog.getByLabel('Counterparty',{exact:true}).fill('Reviewed example')
          await dialog.getByLabel(/I checked these values/).check()
          const edited=page.waitForResponse(r=>r.url().endsWith('/correct'))
          await button('Update preview').click()
          const resp=await edited
          assert.ok(resp.ok())
          assert.ok((await resp.json()).data.previewRows.some(r=>r.merchant==='Reviewed example'))
          await dialog.locator('.statement-rows').getByText('Reviewed example',{exact:true}).first().waitFor()
          assert.ok(await button('Confirm import').isDisabled())
          console.log(key,'print, category and correction passed')
        }catch(e){console.log(key,'check failed',e.name,e.stack.split('\n').find(s=>s.includes('check_statement_workflow')),e.message.split('\n')[0].slice(0,70));process.exitCode=1}
      }
      await page.goto(origin + '/analyzer')
    }
    assert.equal(confirms, 0)
  } finally {
    await browser.close()
  }
}
run().catch(err => { console.error('Workflow failed',err.name); process.exitCode = 1 })
