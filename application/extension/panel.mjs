import {identify} from './identify.mjs'
import {inspect} from './dom.mjs'
const api = 'https://jobfit.invalid/api/jobfit/application/'
const providers = ['greenhouse']
const $ = selector => document.querySelector(selector)
let access, bound, blobUrl, expires
function reset() {
  clearTimeout(expires)
  if (blobUrl) URL.revokeObjectURL(blobUrl)
  $('iframe').hidden = true
  $('iframe').removeAttribute('src')
  $('main').hidden = true
  $('#login').hidden = false
  for (const id of ['fit','gap','decision','answer','questions','job','status']) $('#'+id).textContent=''
  $('ul').replaceChildren()
  $('#code').value=''
  $('#attach').checked=false
  access=bound=undefined
}
chrome.tabs.onActivated.addListener(reset)
chrome.tabs.onUpdated.addListener((id,info)=>{if(id===bound?.id && (info.url || info.status==='loading')) reset()})
async function active() {
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
  const job = tab.url && identify(tab.url,providers)
  if (!job || (bound && (bound.id!==tab.id || bound.url!==tab.url))) throw Error()
  return {...job,id:tab.id,url:tab.url}
}
async function request(op,extra={},credential=access) {
  const session=bound
  const res=await fetch(api+op,{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',
    referrerPolicy:'no-referrer',headers:{Authorization:'Bearer '+credential,'X-Job-Key':session.key,...extra}})
  if (!res.ok || bound!==session) throw Error()
  return ['preview','download'].includes(op) ? res.blob() : res.json()
}
function action(el,fn) {
  el.onclick=async()=>{
    el.disabled=true
    $('#status').textContent='Working…'
    try {await fn(); if ($('#status').textContent==='Working…') $('#status').textContent=''}
    catch {$('#status').textContent='Unavailable. Check the page, permissions and code. Only verified receipts can confirm submission.'}
    finally {el.disabled=el.id==='fill' && !bound?.reviewed}
  }
}
async function scan(fill=null) {
  const session=bound
  const tab=await active()
  if (!session || session!==bound) throw Error()
  const [result]=await chrome.scripting.executeScript({
    target:{tabId:tab.id,...(session.documentId?{documentIds:[session.documentId]}:{})},
    func:inspect,args:[tab.url,tab.provider,fill ? {...fill,reviewed:session.reviewed} : null]})
  if (bound!==session || !result.result) throw Error()
  session.documentId=result.documentId
  session.reviewed=fill ? null : JSON.stringify(result.result)
  $('ul').replaceChildren()
  $('#fill').disabled=!!fill || !result.result.some(r=>r.state==='Ready')
  for (const {label,state} of result.result) {
    const li=document.createElement('li')
    li.textContent=label+' — '+state
    if (['Review','Sensitive'].includes(state)) li.className='review'
    if (session.reasoning && state==='Review' && ['Given name','Family name','Contact number'].includes(label)) {
      const b=document.createElement('button')
      b.textContent='Ask AI about this label'
      action(b,async()=>{const {field}=await request('suggest',{'X-Label':label}); li.textContent=label+' — possible '+field+' (review manually)'})
      li.append(b)
    }
    $('ul').append(li)
  }
  $('#status').textContent=result.result.length ? 'Review every field on the site.' : 'Posting detected. Open the application and scan again.'
}
action($('#connect'),async()=>{
  const code=$('#code').value.trim()
  $('#code').value=''
  reset()
  const session=bound=await active()
  const reply=await request('exchange',{},code)
  if(session!==bound) throw Error()
  access=reply.access
  expires=setTimeout(reset,600000)
  const data=await request('view')
  if(data.key!==session.key || bound!==session) throw Error()
  session.hash=data.pdfHash
  session.reasoning=data.reasoning
  $('#job').textContent=data.key
  $('#fit').textContent='Fit score · '+data.fit
  $('#gap').textContent='Gap · '+data.gap
  $('#decision').textContent=data.recommendation
  $('#login').hidden=true
  $('main').hidden=false
  for (const question of data.prompts) {
    const b=document.createElement('button')
    b.textContent=question
    action(b,async()=>{const d=await request('draft',{'X-Question':question}); $('#answer').textContent=d.answer+' (Evidence '+d.source+')'})
    $('#questions').append(b)
  }
  await scan()
})
async function pdf(op) {
  const blob=await request(op)
  const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
  if (blob.type!=='application/pdf' || Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')!==bound.hash) throw Error()
  return blob
}
for (const op of ['preview','download']) action($('#'+op),async()=>{
  const blob=await pdf(op)
  if (blobUrl) URL.revokeObjectURL(blobUrl)
  blobUrl=URL.createObjectURL(blob)
  if (op==='preview') { $('iframe').src=blobUrl; $('iframe').hidden=false }
  else {const a=document.createElement('a'); a.href=blobUrl; a.download='Resume.pdf'; a.click()}
})
action($('#scan'),()=>scan())
action($('#fill'),async()=>{
  const session=bound
  if (!session?.reviewed) throw Error()
  const {profile}=await request('view')
  let encoded=null
  if ($('#attach').checked) {
    const bytes=new Uint8Array(await (await pdf('download')).arrayBuffer())
    encoded=''
    for(let i=0;i<bytes.length;i+=12288) encoded+=btoa(String.fromCharCode(...bytes.slice(i,i+12288)))
  }
  if(session!==bound) throw Error()
  await scan({profile,pdf:encoded})
})
action($('#confirm'),async()=>{await request('confirm'); reset(); $('#status').textContent='Verified submission recorded.'})
action($('#logout'),async()=>{try {await request('logout')} finally {reset()}})
active().then(t=>$('#job').textContent=t.key).catch(()=>{})
