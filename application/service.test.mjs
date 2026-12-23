import {test} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {sample} from './fixture.mjs'
import {applicationService} from './service.mjs'
import {tailor,renderVerified,digest} from './resume.mjs'

test('PDF extraction, evidence ranking and claim guards',async()=>{
  const draft=await tailor(sample)
  assert.equal(draft.ranked[0],sample.roles[0].bullets[1])
  assert.ok(!draft.html.includes('500%'))
  await assert.rejects(tailor(sample,async()=>['Invented title']))
  const {bytes,pages}=await renderVerified(tmpdir(),draft)
  assert.equal(pages,1)
  assert.ok(bytes.length>1000)
  const longer=structuredClone(sample)
  longer.roles=Array.from({length:10},(_,i)=>({...sample.roles[0],bullets:sample.roles[0].bullets.map(b=>'Project '+i+' - '+b)}))
  assert.equal((await renderVerified(tmpdir(),await tailor(longer))).pages,2)
})

test('scoped exchange, revision checks, private download and receipt idempotency',async t=>{
  const s=structuredClone(sample)
  const origin='chrome-extension://'+'a'.repeat(32)
  let receipt, writes=0
  const adapter={
    authorizedSnapshot:async()=>s,
    tenantPdf:async()=>({bytes:Buffer.from('%PDF-fixture'),pages:1}),
    verifiedReceipt:async()=>receipt,
    recordOnce:async()=>{if(writes) return false; writes++;return true}
  }
  const app=applicationService(adapter,{enabled:true,origin})
  t.after(()=>app.close())
  const req=(op,token,key=s.key,from=origin,headers={})=>app.handle(new Request('https://example.org/api/jobfit/application/'+op,
    {method:'POST',headers:{origin:from,authorization:'Bearer '+token,'x-job-key':key,...headers}}))
  await assert.rejects(app.issue({...s,tenantId:'other'},s.key))
  await assert.rejects(app.issue({...s,userId:'other'},s.key))
  const code=await app.issue(s,s.key)
  assert.equal((await req('download',code)).status,403)
  assert.equal((await req('exchange',code,'greenhouse/us/demo/43')).status,403)
  assert.equal((await req('exchange',code,s.key,'https://example.org')).status,403)
  const {access}=await (await req('exchange',code)).json()
  assert.equal((await req('exchange',code)).status,403)
  const view=await (await req('view',access)).json()
  assert.equal(view.pdfHash,digest(Buffer.from(await (await req('download',access)).arrayBuffer())))
  assert.ok(!JSON.stringify(view).includes('fiction-1'))
  const draft=await (await req('draft',access,s.key,origin,{'X-Question':'Relevant experience'})).json()
  assert.ok(draft.answer.includes(s.roles[0].bullets[1]))
  s.profile.first='Changed'
  assert.equal((await req('preview',access)).status,403)
  s.profile.first='Alex'
  assert.equal((await req('confirm',access)).status,403)
  receipt={...s,id:'receipt',tenantId:'other'}
  assert.equal((await req('confirm',access)).status,403)
  receipt.tenantId=s.tenantId
  const attempts=await Promise.all([req('confirm',access),req('confirm',access)])
  assert.equal(attempts.filter(r=>r.ok).length,1)
  assert.equal(writes,1)
  const stale=await app.issue(s,s.key)
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  t.mock.timers.tick(61000)
  assert.equal((await req('exchange',stale)).status,403)
})

test('reasoning is restricted to evidence and narrow review suggestions',async t=>{
  const origin='chrome-extension://'+'b'.repeat(32)
  let suggested='first'
  const adapter={
    authorizedSnapshot:async()=>sample,
    tenantPdf:async()=>({bytes:Buffer.from('%PDF-fixture'),pages:1}),
    reason:async input=>{
      assert.deepEqual(input.tools,[])
      if(input.jd) return [1,0]
      if(input.question) return 1
      return suggested
    }
  }
  const app=applicationService(adapter,{enabled:true,origin,reasoning:true})
  t.after(()=>app.close())
  const req=(op,token,headers={})=>app.handle(new Request('https://example.org/api/jobfit/application/'+op,
    {method:'POST',headers:{origin,authorization:'Bearer '+token,'x-job-key':sample.key,...headers}}))
  const {access}=await (await req('exchange',await app.issue(sample,sample.key))).json()
  const suggest=label=>req('suggest',access,{'X-Label':label})
  assert.deepEqual(await (await suggest('Given name')).json(),{field:'first'})
  assert.equal((await suggest('Gender')).status,403)
  suggested='invented'
  assert.equal((await suggest('Given name')).status,403)
  const {answer}=await (await req('draft',access,{'X-Question':'A professional achievement'})).json()
  assert.ok(answer.endsWith(sample.roles[0].bullets[0]))
  assert.ok(!answer.includes('500%'))
})

test('compare abstention and stub-assisted review on the same labels',async t=>{
  const origin='chrome-extension://'+'c'.repeat(32)
  const cases=[['Given name','first'],['Family name','last'],['Contact number','phone'],['Disability',null],['Other',null]]
  for(const reasoning of [false,true]){
    let calls=0, suggestions=0
    const adapter={
      authorizedSnapshot:async()=>sample,
      tenantPdf:async()=>({bytes:Buffer.from('%PDF-fixture'),pages:1}),
      reason:async input=>{
        if(input.jd) return [1]
        calls++
        return {'Given name':'first','Family name':'last','Contact number':'phone'}[input.label]
      }
    }
    const app=applicationService(adapter,{enabled:true,origin,reasoning})
    t.after(()=>app.close())
    const req=(op,token,label)=>app.handle(new Request('https://example.org/api/jobfit/application/'+op,
      {method:'POST',headers:{origin,authorization:'Bearer '+token,'x-job-key':sample.key,'x-label':label}}))
    const {access}=await (await req('exchange',await app.issue(sample,sample.key),'')).json()
    for(const [label,key] of cases){
      const response=await req('suggest',access,label)
      if(reasoning && key){
        assert.deepEqual(await response.json(),{field:key})
        suggestions++
      } else assert.equal(response.status,403)
    }
    assert.equal(calls,reasoning?3:0)
    t.diagnostic(JSON.stringify({mode:reasoning?'stub-assisted':'deterministic',suggestions,abstained:cases.length-suggestions,automaticWrites:0}))
  }
})
