import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {cp,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {sample} from './fixture.mjs'
import {applicationService} from './service.mjs'
import {renderVerified,tailor,digest} from './resume.mjs'

test('unpacked extension with an intercepted fictional job, real PDF and isolated service',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'jobfit-ci-'))

  const ext=join(dir,'ext')
  await cp(new URL('./extension/',import.meta.url),ext,{recursive:true})
  // CI-only stand-in for a toolbar gesture. Never ship this temporary manifest.
  const path=join(ext,'manifest.json')
  const manifest=JSON.parse(await readFile(path))
  manifest.host_permissions.push('https://job-boards.greenhouse.io/*')
  await writeFile(path,JSON.stringify(manifest))
  const ctx=await chromium.launchPersistentContext(join(dir,'profile'),{
    channel:'chromium',headless:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext]})
  t.after(async()=>{await ctx.close(); await rm(dir,{recursive:true,force:true})})
  const worker=ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker',{timeout:10000})
  const origin='chrome-extension://'+new URL(worker.url()).host
  const pdf=await renderVerified(dir,await tailor(sample))
  const app=applicationService({authorizedSnapshot:async()=>sample,tenantPdf:async()=>pdf},
    {enabled:true,origin})
  t.after(()=>app.close())
  const code=await app.issue(sample,sample.key)
  const job='https://job-boards.greenhouse.io/demo/jobs/42'
  const sent=[]
  await ctx.route(/^https?:/,async route=>{
    const req=route.request()
    if(req.url()===job) return route.fulfill({contentType:'text/html',body:
      '<form><label>First Name<input id="first_name"></label><label>Resume<input type="file"></label><label>Gender<input id="gender"></label></form>'})
    if(!req.url().startsWith('https://jobfit.invalid/api/jobfit/application/')) return route.abort()
    sent.push(req.url())
    const res=await app.handle(new Request(req.url(),{method:req.method(),headers:await req.allHeaders()}))
    t.diagnostic(JSON.stringify({op:new URL(req.url()).pathname,originMatches:(await req.allHeaders()).origin===origin,status:res.status}))
    return route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())})
  })
  const ats=ctx.pages()[0]
  await ats.goto(job)
  const panel=await ctx.newPage()
  panel.setDefaultTimeout(5000)
  panel.on('pageerror',error=>t.diagnostic(error.message))
  panel.on('requestfailed',req=>t.diagnostic(new URL(req.url()).protocol+' '+req.failure().errorText))
  await panel.goto(origin+'/panel.html')
  await ats.bringToFront()
  // Load after activating ATS so the tab switch cannot clear the code.
  await panel.reload()
  await panel.evaluate(async url=>{
    const [jobTab]=await chrome.tabs.query({url})
    await chrome.tabs.update(jobTab.id,{active:true})
  },job)
  await panel.waitForFunction(async url=>(await chrome.tabs.query({currentWindow:true,active:true}))[0]?.url===url,job)
  assert.equal(await panel.evaluate(()=>typeof document.querySelector('#connect').onclick),'function')
  await panel.locator('#code').fill(code)
  await panel.evaluate(()=>document.querySelector('#connect').click())
  await panel.waitForFunction(()=>!document.querySelector('#connect').disabled)
  t.diagnostic(await panel.locator('#status').textContent())
  t.diagnostic('Requests '+sent.length)
  await panel.locator('#fit').waitFor()
  assert.equal(await ats.locator('#first_name').inputValue(),'')
  await panel.evaluate(()=>{
    document.querySelector('#attach').checked=true
    document.querySelector('#fill').click()
  })
  await ats.waitForFunction(()=>document.querySelector('input[type=file]').files.length===1,null,{timeout:5000})
  assert.equal(await ats.locator('#first_name').inputValue(),'Alex')
  assert.equal(await ats.locator('#gender').inputValue(),'')
  const bytes=await ats.locator('input[type=file]').evaluate(async el=>Array.from(new Uint8Array(await el.files[0].arrayBuffer())))
  assert.equal(digest(Buffer.from(bytes)),digest(pdf.bytes))
  assert.ok(sent.every(url=>!url.includes(code)))
  assert.ok(!sent.some(url=>url.endsWith('/confirm')))
})
