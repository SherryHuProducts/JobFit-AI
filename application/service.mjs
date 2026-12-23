import {randomBytes} from 'node:crypto'
import {tailor, digest, check, renderVerified} from './resume.mjs'

const token = () => randomBytes(32).toString('hex')
const json = body => Response.json(body,{headers:{'Cache-Control':'no-store'}})
const bind = s => digest(JSON.stringify([s.tenantId,s.userId,s.key,s.analysisId,
  s.applicationId,s.revision,s.evidenceId,s.jd,s.profile,s.roles,s.skills,s.education]))
const profileKeys = ['first','last','email','phone','city','linkedin']
const prompts = ['Relevant experience','A professional achievement','Relevant skills']

// Single-process short-lived grants. A restart invalidates every grant.
// Call issue only from the existing CSRF-protected human APPLY handler.
export function applicationService(adapter, flags = {}) {
  const grants = new Map()
  function sweep() {
    for (const [k,g] of grants) if (g.until <= Date.now()) grants.delete(k)
  }
  const timer = setInterval(sweep,30000)
  timer.unref()
  async function current(g) {
    const s = structuredClone(await adapter.authorizedSnapshot(g.principal,g.key))
    for (const field of ['tenantId','userId','analysisId','applicationId','revision','evidenceId','key'])
      check(typeof s[field]==='string' && s[field].trim())
    check(s.tenantId===g.principal.tenantId && s.userId===g.principal.userId &&
      s.key===g.key && s.verified===true && s.decision==='APPLY' && !s.submitted &&
      (flags.providers ?? ['greenhouse']).includes(s.key.split('/')[0]))
    if (g.binding) check(g.binding===bind(s))
    return s
  }
  async function issue(principal,key) {
    check(flags.enabled===true)
    sweep()
    const g = {principal:{tenantId:principal.tenantId,userId:principal.userId},key}
    const s = await current(g)
    g.binding = bind(s)
    if (flags.reasoning) check(typeof adapter.reason==='function')
    const draft = await tailor(s,flags.reasoning ? input=>adapter.reason(input) : undefined)
    const {bytes,pages} = await adapter.tenantPdf(g.principal,g.binding,draft,renderVerified)
    check(Buffer.isBuffer(bytes) && bytes.length<5000000 && bytes.subarray(0,5).toString()==='%PDF-')
    await current(g)
    const code = token()
    grants.set(digest(code),{...g,bytes:Buffer.from(bytes),pdfHash:digest(bytes),pages,
      ranked:draft.ranked,until:Date.now()+60000,scope:'exchange'})
    return code
  }
  // Mount behind the private gateway with exact extension-origin allowlisting.
  async function handle(req) {
    try {
      check(flags.enabled===true && /^chrome-extension:\/\/[a-p]{32}$/.test(flags.origin) &&
        req.headers.get('origin')===flags.origin && req.method==='POST')
      const url = new URL(req.url)
      check(!url.search && /^\/api\/jobfit\/application\/(exchange|view|preview|download|confirm|draft|suggest|logout)$/.test(url.pathname))
      const op = url.pathname.split('/').pop()
      const auth = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization'))
      check(auth)
      const id = digest(auth[1])
      sweep()
      const g = grants.get(id)
      check(g && g.scope===(op==='exchange'?'exchange':'review') && req.headers.get('x-job-key')===g.key)
      if (op==='exchange' || op==='logout') grants.delete(id)
      if (op==='logout') return json({ok:true})
      const s = await current(g)
      check(Number.isFinite(s.fit) && typeof s.gap==='string' && typeof s.recommendation==='string')
      check(g.until>Date.now() && (op==='exchange'||grants.has(id)))
      if (op==='exchange') {
        const access = token()
        grants.set(digest(access),{...g,scope:'review',until:Date.now()+600000})
        return json({access})
      }
      if (op==='view') return json({key:s.key,fit:s.fit,gap:s.gap,recommendation:s.recommendation,reasoning:!!flags.reasoning,
        profile:Object.fromEntries(profileKeys.filter(k=>typeof s.profile[k]==='string').map(k=>[k,s.profile[k]])),
        pdfHash:g.pdfHash,pages:g.pages,prompts})
      if (op==='preview'||op==='download') {
        check(digest(g.bytes)===g.pdfHash)
        return new Response(g.bytes,{headers:{'Content-Type':'application/pdf','Cache-Control':'no-store',
          'Content-Disposition':(op==='preview'?'inline':'attachment')+'; filename="Resume.pdf"'}})
      }
      if (op==='confirm') {
        // Trusted server-side receipt lookup only. Never accept page text as proof.
        const receipt = await adapter.verifiedReceipt(g.principal,s.applicationId,g.key)
        check(receipt?.verified===true && receipt.id && receipt.key===s.key &&
          receipt.userId===s.userId && receipt.tenantId===s.tenantId && receipt.applicationId===s.applicationId)
        check(await adapter.recordOnce(g.principal,s.applicationId,g.binding,receipt))
        grants.delete(id)
        return json({confirmed:true})
      }
      if (op==='suggest') {
        const label = req.headers.get('x-label')
        check(flags.reasoning && ['Given name','Family name','Contact number'].includes(label))
        const field = await adapter.reason({task:'Suggest one field key for human review only',label,choices:profileKeys,tools:[]})
        check(profileKeys.includes(field))
        return json({field})
      }
      const question = req.headers.get('x-question')
      check(prompts.includes(question))
      if (question===prompts[2]) return json({answer:s.skills.join(', '),source:s.evidenceId})
      const n = flags.reasoning ? await adapter.reason({task:'Choose one supporting fact index. Return an integer only.',
        tools:[],question,facts:g.ranked}) : 0
      check(Number.isInteger(n) && n>=0 && n<g.ranked.length)
      const fact = g.ranked[n]
      const role = s.roles.find(r=>r.bullets.includes(fact))
      return json({answer:'As '+role.title+' at '+role.employer+', my work included the following. '+fact,source:s.evidenceId})
    } catch { return jsonError() }
  }
  return {issue,handle,close(){clearInterval(timer); grants.clear()}}
}
function jsonError() {
  return new Response('Unavailable',{status:403,headers:{'Cache-Control':'no-store'}})
}
