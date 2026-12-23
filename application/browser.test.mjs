import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {inspect} from './extension/dom.mjs'
import {sample} from './fixture.mjs'
import {readFile} from 'node:fs/promises'

test('MV3 privilege budget',async()=>{
  const manifest=JSON.parse(await readFile(new URL('./extension/manifest.json',import.meta.url)))
  assert.deepEqual(manifest.permissions,['sidePanel','activeTab','scripting'])
  assert.deepEqual(manifest.host_permissions,['https://jobfit.invalid/*'])
  assert.doesNotMatch(inspect.toString(),/fetch\(|\.submit\(|requestSubmit|Authorization|CF-Access/i)
})

test('offline forms and attachment fidelity',async t=>{
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.context().setOffline(true)
  const pdf=Buffer.from('%PDF-fiction-42').toString('base64')
  for(const provider of ['greenhouse','ashby','lever']) {
    const names=provider==='greenhouse'
      ? '<label>First Name<input id="first_name"></label><label>Last Name<input id="last_name"></label>'
      : '<label>Full name<input name="'+(provider==='lever'?'name':'_systemfield_name')+'"></label>'
    await page.setContent('<form onsubmit="throw Error()">'+names+`
      <label>Email<input name="email" type="email"></label>
      <label>Phone<input name="phone" type="tel"></label>
      <label>Resume<input type="file" name="resume" accept=".pdf"></label>
      <label>Gender<input></label><label>Visa sponsorship<input></label>
      <label>Why this company?<textarea></textarea></label>
      <label>Given name<input></label><label>City<input value="Kept"></label>
      <input type="hidden" name="token" value="private"><button>Apply</button></form>`)
    const run=fill=>page.evaluate(({fn,provider,fill})=>(0,eval)('('+fn+')')(location.href,provider,fill),
      {fn:inspect.toString(),provider,fill})
    const start=performance.now()
    const rows=await run(null)
    const expected=provider==='greenhouse'?['Alex','Reed']:['Alex Reed']
    expected.push(sample.profile.email,sample.profile.phone)
    assert.equal(rows.length,expected.length+6)
    assert.equal(rows.filter(r=>r.state==='Sensitive').length,2)
    assert.ok(!JSON.stringify(rows).includes('private'))
    const reviewed=JSON.stringify(rows)
    const changeStart=performance.now()
    await page.locator('form').evaluate(form=>form.append(document.createElement('input')))
    assert.equal(await run({profile:sample.profile,pdf,reviewed}),undefined)
    assert.equal(await page.locator('input').first().inputValue(),'')
    await page.locator('form > input:last-child').evaluate(e=>e.remove())
    const changeElapsed=performance.now()-changeStart
    await run({profile:sample.profile,pdf,reviewed})
    const elapsed=performance.now()-start-changeElapsed
    const values=await page.locator('input:not([type=file]):not([type=hidden]),textarea').evaluateAll(els=>els.map(e=>e.value))
    assert.deepEqual(values,[...expected,'','','','','Kept'])
    const file=await page.locator('input[type=file]').evaluate(async e=>btoa(await e.files[0].text()))
    assert.equal(file,pdf)
    t.diagnostic(JSON.stringify({provider,detected:rows.length,total:expected.length+6,correct:expected.length,
      incorrect:0,corrections:0,attachmentMatches:1,automationMs:elapsed,humanCompletionMs:null,
      ambiguousAbstained:1,liveModel:null}))
  }
})
