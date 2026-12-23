// Exact hosted ATS routes only. Never forward query strings or fragments.
export function identify(raw, enabled = ['greenhouse']) {
  const u = new URL(raw)
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return
  const routes = [
    ['greenhouse', /^(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io$/, /^\/([\w-]+)\/jobs\/(\d+)\/?$/],
    ['ashby', /^jobs\.ashbyhq\.com$/, /^\/([\w-]+)\/([\da-f-]{36})(?:\/application)?\/?$/i],
    ['lever', /^jobs(?:\.eu)?\.lever\.co$/, /^\/([\w-]+)\/([\da-f-]{36})(?:\/apply)?\/?$/i]
  ]
  for (const [provider, host, route] of routes) {
    const match = route.exec(u.pathname)
    if (enabled.includes(provider) && host.test(u.hostname) && match)
      return {provider, key: [provider, u.hostname.includes('.eu.') ? 'eu' : 'us', match[1], match[2]].join('/')}
  }
}
