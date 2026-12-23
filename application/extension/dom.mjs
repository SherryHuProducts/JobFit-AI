// Injected into the top frame in Chrome's isolated world. No network or submit.
export function inspect(expectedUrl, provider, fill = null) {
  if (location.href !== expectedUrl || window.top !== window) return
  const names = {
    greenhouse:{first_name:'first',last_name:'last',email:'email',phone:'phone',resume:'resume'},
    lever:{name:'full',email:'email',phone:'phone',resume:'resume','urls[LinkedIn]':'linkedin'},
    ashby:{_systemfield_name:'full',_systemfield_email:'email',_systemfield_phone:'phone',_systemfield_resume:'resume'}
  }[provider]
  if (!names) return
  const labels = new Map(Object.entries({
    'first name':'first','last name':'last','full name':'full','name':'full','email':'email',
    'email address':'email','phone':'phone','phone number':'phone','linkedin profile':'linkedin',
    'linkedin url':'linkedin','city':'city','resume':'resume','resume/cv':'resume','resume / cv':'resume'
  }))
  const results = []
  const seen = new Map()
  for (const el of document.querySelectorAll('input,textarea,select')) {
    if (el.matches(':disabled') || ['hidden','button','submit','reset','image'].includes(el.type) || el.disabled || el.readOnly ||
        el.closest('[hidden],[inert],[aria-hidden=true]') || !el.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue
    const texts = [...Array.from(el.labels || [],l=>l.innerText),el.getAttribute('aria-label')]
      .filter(Boolean).map(t=>t.trim().replace(/\s*\*$/,'').trim().slice(0,160))
    const label = texts[0] || 'Unlabeled field'
    const sensitive = /gender|race|ethnic|veteran|disab|citizen|visa|sponsor|authorized|salary|pronoun|orientation|birth|religion|password|ssn|demographic|nationality|consent|criminal|self.identif/i
    const context = [el.name,el.id,...texts,el.closest('fieldset')?.querySelector('legend')?.innerText].join(' ')
    const key = labels.get(label.toLowerCase())
    const hints = [el.id,el.name].filter(n=>Object.hasOwn(names,n)).map(n=>names[n])
    const valid = key && !/reference|referral|previous|manager|emergency|supervisor|recruiter|relative|parent|spouse|preferred|confirm|alternate/i.test(context) && texts.every(t=>labels.get(t.toLowerCase())===key) &&
      hints.every(h=>h===key) && !el.hasAttribute('aria-labelledby') &&
      (key==='resume' ? el.type==='file' && !el.multiple :
       el.tagName==='INPUT' && ['text',...({phone:['tel'],email:['email'],linkedin:['url']}[key]||[])].includes(el.type))
    let state = sensitive.test(context) ? 'Sensitive' : !valid ? 'Review' :
      el.value ? 'Already filled' : 'Ready'
    const row = {label,state}
    results.push(row)
    if (valid) {
      if (seen.has(key)) {
        seen.get(key).row.state = 'Review'
        row.state = 'Review'
      } else seen.set(key,{el,row})
    }
  }
  if (fill) {
    if (fill.reviewed && JSON.stringify(results)!==fill.reviewed) return
    for (const [key,{el,row}] of seen) {
      if (row.state!=='Ready' || !el.isConnected || el.value || location.href!==expectedUrl) continue
      try {
        if (key==='resume') {
          if (!fill.pdf || (el.accept && !/\.pdf|application\/pdf/i.test(el.accept))) continue
          const transfer = new DataTransfer()
          transfer.items.add(new File([Uint8Array.from(atob(fill.pdf),c=>c.charCodeAt(0))],'Resume.pdf',{type:'application/pdf'}))
          el.files = transfer.files
        } else {
          const value = key==='full' ? [fill.profile.first,fill.profile.last].join(' ') : fill.profile[key]
          if (!value || (el.maxLength>=0 && value.length>el.maxLength)) { row.state='Review'; continue }
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value)
          if (!el.validity.valid) { el.value=''; row.state='Review'; continue }
        }
        for (const event of ['input','change']) el.dispatchEvent(new Event(event,{bubbles:true}))
        row.state = el.isConnected && el.value ? 'Check value' : 'Review'
      } catch { row.state='Review' }
    }
  }
  return results
}
