#!/usr/bin/env node
// Reads a domain's public email records and says what is missing or weak, with the record to add.
// It only reads DNS: nothing is changed. Node 18+, no dependencies.
//
//   node email-domain.mjs example.com
//   node email-domain.mjs example.com --selector acme      # also look for this DKIM selector (repeatable)
//   node email-domain.mjs example.com --server 1.1.1.1     # ask this DNS server, such as the domain's own
//   node email-domain.mjs example.com --json
//
// Exit code: 0 nothing to fix, 1 something to fix, 2 DNS could not be read (then nothing was judged).
import { execFile } from 'node:child_process'
import { createPublicKey } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import fs from 'node:fs'
import { domainToASCII, fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const NONE = new Set(['ENOTFOUND', 'ENODATA'])

/** DNS could not be read. Never the same thing as "there is no record". */
export class Unreachable extends Error {}

// Selectors mail services use by default, to find keys without being told. A key under another name is missed.
export const SELECTORS = {
  google: 'Google Workspace', selector1: 'Microsoft 365', selector2: 'Microsoft 365', resend: 'Resend', s1: 'SendGrid', s2: 'SendGrid',
  k1: 'Mailchimp or Mailgun', k2: 'Mailchimp', k3: 'Mailchimp', pm: 'Postmark', mail: '', default: '', dkim: '', mx: 'Mailgun', zmail: 'Zoho', zoho: 'Zoho',
  protonmail: 'Proton', fm1: 'Fastmail', fm2: 'Fastmail', fm3: 'Fastmail', sig1: 'iCloud', mandrill: 'Mandrill', 'cf2024-1': 'Cloudflare', 'cf-bounce': 'Cloudflare',
}

/** A reader with a cache: `txt(name)` and `mx(name)` give [] when there is no record and throw Unreachable when unsure. */
export function reader({ server, domain = '', timeout = 4000 } = {}) {
  const resolver = new Resolver({ timeout, tries: 2 })
  if (server) resolver.setServers([server])
  const cache = new Map()
  let useHttps = false
  let usual

  // Some sandboxes let web requests out through a proxy but have no DNS. curl follows the proxy settings.
  async function overHttps(name, type) {
    const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`
    let reply
    try {
      reply = JSON.parse((await run('curl', ['-sSf', '--max-time', '8', '-H', 'accept: application/dns-json', url])).stdout)
    } catch {
      throw new Unreachable(name)
    }
    if (reply.Status !== 0 && reply.Status !== 3) throw new Unreachable(`${name}: DNS status ${reply.Status}`)
    const data = (reply.Answer ?? []).filter(a => a.type === (type === 'MX' ? 15 : 16)).map(a => a.data)
    if (type === 'TXT') return data.map(d => [...d.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1].replace(/\\(.)/g, '$1')).join('') || d)
    return data.map(d => ({ priority: Number(d.split(' ')[0]), exchange: d.split(' ')[1].replace(/\.$/, '') }))
  }

  // The domain's own DNS server knows only its own names. For any other, "nothing here" is checked with the usual DNS.
  async function askServer(name, type) {
    const isOwn = name === domain || name.endsWith(`.${domain}`)
    let code = 'ENODATA'
    try {
      const got = await plain(name, type)
      if (got.length > 0) return got
    } catch (err) {
      code = err.code
    }
    if (isOwn && !NONE.has(code)) throw new Unreachable(`${name}: ${code}`)
    if (isOwn) {
      // A record handed to a mail service is an alias to a name this server doesn't hold.
      const [target] = code === 'ENODATA' ? await resolver.resolveCname(name).catch(() => []) : []
      if (!target) return []
      name = target
    }
    usual ??= reader({ timeout })
    try {
      return await (type === 'MX' ? usual.mx(name) : usual.txt(name))
    } catch (err) {
      if (code === 'ENOTFOUND') return []
      throw err
    }
  }

  const plain = async (name, type) => (type === 'MX' ? resolver.resolveMx(name) : (await resolver.resolveTxt(name)).map(parts => parts.join('')))

  async function ask(name, type) {
    if (server) return askServer(name, type)
    if (!useHttps) {
      try {
        return await plain(name, type)
      } catch (err) {
        // A sandbox with no DNS can answer "not found" for everything, so that answer counts only from a working resolver.
        if (await works()) {
          if (NONE.has(err.code)) return []
          throw new Unreachable(`${name}: ${err.code}`)
        }
        useHttps = true
      }
    }
    return overHttps(name, type)
  }

  let working
  const works = () => (working ??= resolver.resolveNs('.').then(r => r.length > 0, () => resolver.resolveNs('com').then(r => r.length > 0, () => false)))

  const get = type => name => {
    const key = `${type} ${name.toLowerCase()}`
    if (!cache.has(key)) cache.set(key, ask(name, type))
    return cache.get(key)
  }
  return { txt: get('TXT'), mx: get('MX') }
}

const isSpf = t => /^v=spf1(\s|$)/i.test(t)
const isDmarc = t => /^v\s*=\s*DMARC1\s*(;|$)/.test(t)

/** Every lookup a receiver makes for an SPF record (RFC 7208, 4.6.4: ten at most), following includes and redirects. */
export async function countLookups(dns, record, seen = new Set()) {
  const out = { lookups: 0, includes: [], problems: [] }
  const terms = record.trim().split(/\s+/).slice(1)
  for (const term of terms) {
    const m = /^([+\-~?]?)(include|a|mx|ptr|exists)(?=[:/]|$)(?::([^/\s]+))?/i.exec(term)
    const redirect = /^redirect=(\S+)$/i.exec(term)
    if (!m && !redirect) continue
    out.lookups++
    if (m && /^ptr$/i.test(m[2])) out.problems.push('uses `ptr`, which the SPF standard says not to use')
    const target = redirect ? redirect[1] : /^include$/i.test(m[2]) ? m[3] : undefined
    if (!target) continue
    out.includes.push(target)
    if (target.includes('%')) continue
    if (seen.has(target.toLowerCase())) {
      out.problems.push(`\`${target}\` is included twice or includes itself`)
      continue
    }
    const inner = (await dns.txt(target)).filter(isSpf)
    if (inner.length !== 1) {
      out.problems.push(`\`${target}\` has ${inner.length === 0 ? 'no SPF record' : 'more than one SPF record'}, which makes the whole check fail`)
      continue
    }
    const deeper = await countLookups(dns, inner[0], new Set([...seen, target.toLowerCase()]))
    out.lookups += deeper.lookups
    out.problems.push(...deeper.problems)
  }
  return out
}

export function parseTags(record) {
  const tags = {}
  for (const part of record.split(';')) {
    const at = part.indexOf('=')
    if (at > 0) tags[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim()
  }
  return tags
}

/** Bits in a DKIM key: undefined when it can't be read, 0 when the key is withdrawn (`p=` empty). */
export function keyBits(record) {
  const { p, k = 'rsa' } = parseTags(record)
  if (p === undefined) return undefined
  const body = p.replace(/\s+/g, '')
  if (body === '') return 0
  if (/^ed25519$/i.test(k)) return 256
  try {
    return createPublicKey({ key: Buffer.from(body, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyDetails?.modulusLength
  } catch {
    return undefined
  }
}

// Good enough to compare a reporting address with the domain; a wrong guess only adds a line to check by hand.
const TWO_PART = /\.(co|com|net|org|gov|edu|ac|or|ne|go|me|in|nom|gob)\.[a-z]{2}$/i
export const orgDomain = d => d.split('.').slice(TWO_PART.test(`.${d}`) && d.split('.').length > 2 ? -3 : -2).join('.')

const fix = (topic, message) => ({ level: 'fix', topic, message })
const note = (topic, message) => ({ level: 'note', topic, message })
const ok = (topic, message) => ({ level: 'ok', topic, message })

export async function check(domain, dns, { selectors = [] } = {}) {
  const org = orgDomain(domain)
  const findings = []
  const records = []
  const add = (host, value, why, type = 'TXT') => records.push({ host, type, value, why })

  const mx = await dns.mx(domain)
  const isNullMx = mx.length === 1 && (mx[0].exchange === '' || mx[0].exchange === '.')
  const receives = mx.length > 0 && !isNullMx

  // DKIM first: a key is a sign that the domain sends.
  const names = [...new Set([...selectors, ...Object.keys(SELECTORS)])]
  const keys = (await Promise.all(names.map(async s => {
    const found = (await dns.txt(`${s}._domainkey.${domain}`)).filter(t => /(^|;)\s*p\s*=/.test(t))
    return found.slice(0, 1).map(t => ({ selector: s, service: SELECTORS[s] ?? '', bits: keyBits(t), key: parseTags(t).p.replace(/\s+/g, '') }))
  }))).flat()
  const live = keys.filter(k => k.bits !== 0)

  const spfs = (await dns.txt(domain)).filter(isSpf)
  const spf = spfs[0]
  const sendsBySpf = spf !== undefined && spf.trim().split(/\s+/).slice(1).some(t => !/^[+\-~?]?all$/i.test(t) && !/^exp=/i.test(t))
  const sends = receives || live.length > 0 || sendsBySpf

  if (!sends) findings.push(note('use', 'No sign that this domain sends or receives mail. The records below say so to everyone; if it does send mail, name the services and use ref/email-domain.md instead.'))

  // SPF
  if (spfs.length > 1) findings.push(fix('SPF', `${spfs.length} SPF records. Receivers treat that as an error, so none counts. Merge them into one.`))
  else if (!spf) {
    if (sends) findings.push(fix('SPF', 'No SPF record. Add one that lists the services that send with this domain as the return address; the values are in ref/email-domain.md.'))
    else {
      findings.push(fix('SPF', 'No SPF record, so a stranger\'s mail from this domain is not marked as false.'))
      add(domain, 'v=spf1 -all', 'nothing sends mail from this domain')
    }
  } else {
    const c = await countLookups(dns, spf)
    const all = /(^|\s)([+\-~?]?)all(\s|$)/i.exec(spf)?.[2]
    const hasRedirect = /\sredirect=/i.test(spf)
    if (all === undefined && !hasRedirect) findings.push(fix('SPF', 'The record has no `all` at the end, so unlisted servers are neither allowed nor refused. End it with `~all` or `-all`.'))
    else if (all === '' || all === '+') findings.push(fix('SPF', '`+all` lets every server in the world send as this domain. Change it to `~all` or `-all`.'))
    else if (all === '?') findings.push(fix('SPF', '`?all` says nothing about unlisted servers. Change it to `~all` or `-all`.'))
    if (c.lookups > 10) findings.push(fix('SPF', `${c.lookups} DNS lookups, and receivers stop at 10 with an error. Remove services you no longer use, and the ones that send with their own return address.`))
    for (const p of new Set(c.problems)) findings.push(fix('SPF', `The record ${p.startsWith('uses') ? p : `is broken: ${p}`}.`))
    if (!findings.some(f => f.topic === 'SPF')) findings.push(ok('SPF', `${spf} (${c.lookups} of 10 lookups)`))
    else findings.push(note('SPF', `Now: ${spf}`))
  }

  // DKIM
  if (sends) {
    if (live.length === 0) findings.push(note('DKIM', 'No key found under the usual names. That doesn\'t prove there is none: open a mail you sent, read `s=` in its DKIM-Signature header, and run this again with --selector <s>. No such header, or `d=` another domain: turn DKIM on at the mail service.'))
    for (const k of live) {
      const who = `${k.selector}${k.service ? ` (${k.service})` : ''}`
      if (k.bits === undefined) findings.push(fix('DKIM', `The key ${who} can't be read. Copy it from the mail service again; a part is often cut off.`))
      else if (k.bits !== 256 && k.bits < 1024) findings.push(fix('DKIM', `The key ${who} has ${k.bits} bits. Gmail refuses keys under 1024; make a 2048-bit one.`))
      else if (k.bits === 1024) findings.push(note('DKIM', `The key ${who} has 1024 bits. It works; 2048 is the better choice where the service offers it.`))
      else if (live.some(o => o !== k && o.key === k.key && o.service !== k.service)) findings.push(note('DKIM', `The key ${who} is the same as another service's. Each service has its own, so one was probably pasted in the wrong place.`))
      else findings.push(ok('DKIM', `key ${who}, ${k.bits === 256 ? 'ed25519' : `${k.bits} bits`}`))
    }
  }

  // DMARC: the domain's own record, else the one of the organization above it, as receivers pick it (RFC 9989, 4.10):
  // the highest one found, unless one on the way says by `psd` where the organization starts.
  let at = domain
  let dmarcs = (await dns.txt(`_dmarc.${domain}`)).filter(isDmarc)
  if (dmarcs.length === 0) {
    for (let up = domain.split('.').slice(1); up.length >= 2; up = up.slice(1)) {
      const found = (await dns.txt(`_dmarc.${up.join('.')}`)).filter(isDmarc)
      const psd = found.length === 1 ? parseTags(found[0]).psd : undefined
      if (found.length > 0 && !(psd === 'y' && dmarcs.length > 0)) [at, dmarcs] = [up.join('.'), found]
      if (psd === 'n' || psd === 'y') break
    }
  }
  const host = `_dmarc.${at}`
  const parked = 'v=DMARC1; p=reject; sp=reject'
  let hasReports = true
  if (dmarcs.length > 1) findings.push(fix('DMARC', `${dmarcs.length} DMARC records at ${host}. Receivers throw them all away. Keep one.`))
  else if (dmarcs.length === 0) {
    findings.push(fix('DMARC', 'No DMARC record, so receivers have no instructions for mail that fakes this domain, and you get no reports.'))
    if (sends) add(`_dmarc.${domain}`, `v=DMARC1; p=none; np=reject; rua=mailto:<reports address at ${domain}>`, 'stage 1: watch for a month')
    else add(`_dmarc.${domain}`, parked, 'nothing sends mail from this domain')
    if (domain !== org) findings.push(note('DMARC', `If ${org} is yours, check it too: a record there covers every subdomain.`))
  } else {
    const t = parseTags(dmarcs[0])
    const valid = v => ['none', 'quarantine', 'reject'].includes(v)
    const p = (t.p ?? 'none').toLowerCase()
    const sp = (t.sp ?? p).toLowerCase()
    const inherited = at !== domain
    const policy = inherited ? sp : p
    if (!valid(p) || !valid(sp)) findings.push(fix('DMARC', `\`p=${t.p}${t.sp ? `; sp=${t.sp}` : ''}\` has a value receivers don't know. Use none, quarantine or reject.`))
    const keep = Object.entries(t).filter(([k]) => !['v', 'p', 'sp', 'np', 'pct', 'rf', 'ri', 't'].includes(k)).map(([k, v]) => `; ${k}=${v}`).join('')
    const rua = t.rua ? '' : `; rua=mailto:<reports address at ${at}>`
    // The parent's record also covers mail this check hasn't looked at, so it is never changed from here.
    if (inherited) {
      const says = `${domain} has no record of its own; the one at ${at} covers it with \`${policy}\`${t.sp ? ' (its `sp`)' : ''}.`
      if (policy === 'reject') findings.push(ok('DMARC', says))
      else findings.push(fix('DMARC', `${says} Check ${at} itself for its next stage, or give ${domain} its own record.`))
      if (policy !== 'reject' && !sends) add(`_dmarc.${domain}`, parked, 'nothing sends mail from this name')
    } else if (sends && !t.rua) {
      findings.push(fix('DMARC', `The policy is \`${p}\` and there is no \`rua\` address, so no reports have ever arrived and nobody can tell which real senders fail. Add one, and count the month of this stage from then.`))
      add(host, `v=DMARC1; p=${p}${t.sp ? `; sp=${sp}` : ''}${p === 'reject' ? '' : '; np=reject'}${keep}${rua}`, `the same policy, with reports${p === 'reject' ? '' : '; the next stage comes after a clean month'}`)
    } else if (!sends && p !== 'reject') {
      findings.push(fix('DMARC', `The policy is \`${p}\`, but this domain sends no mail, so it can go straight to reject.`))
      add(host, parked + keep, 'nothing sends mail from this domain')
    } else if (policy === 'none') {
      findings.push(fix('DMARC', 'The policy is `none`: fakes are reported, not stopped. After a month of reports with every real sender passing, go to quarantine.'))
      // A subdomain policy that is already stronger stays.
      add(host, `v=DMARC1; p=quarantine${t.sp && sp !== 'none' ? `; sp=${sp}` : ''}; np=reject${keep}${rua}`, 'stage 2, only when the reports are clean')
    } else if (policy === 'quarantine') {
      findings.push(note('DMARC', 'The policy is `quarantine`: fakes go to spam. After a month at this stage with no real mail lost, go to reject.'))
      add(host, `v=DMARC1; p=reject; sp=reject${keep}${rua}`, 'stage 3, only when the reports are clean')
    } else findings.push(ok('DMARC', dmarcs[0]))
    if (!inherited && p !== 'none' && sp !== p && sp !== 'reject') findings.push(fix('DMARC', `Subdomains are weaker than the domain: \`sp=${sp}\` against \`p=${p}\`. A fake only needs a subdomain.`))
    if (/^y/i.test(t.t ?? '')) findings.push(note('DMARC', '`t=y` is test mode: receivers apply the policy one step weaker than written.'))
    const old = ['pct', 'rf', 'ri'].filter(k => k in t)
    if (old.length > 0) findings.push(note('DMARC', `\`${old.join('`, `')}\` left the standard in May 2026 (RFC 9989).${Number(t.pct) < 100 ? ` Receivers on the new standard ignore \`pct=${t.pct}\` and apply the policy to all mail; the others still apply it to ${t.pct}%.` : ' Drop it at the next change.'}`))
    for (const uri of (t.rua ?? '').split(',')) {
      const to = /^\s*mailto:[^@]+@([^!\s]+)/i.exec(uri)?.[1]?.toLowerCase()
      if (!to || orgDomain(to) === orgDomain(at)) continue
      const allowed = (await dns.txt(`${at}._report._dmarc.${to}`)).some(isDmarc)
      if (!allowed) hasReports = false
      if (!allowed) findings.push(fix('DMARC', `Reports go to ${to}, which hasn't agreed to take them, so receivers don't send them. ${to} must publish TXT \`${at}._report._dmarc.${to}\` = \`v=DMARC1\`, or use an address at ${orgDomain(at)}.`))
    }
  }
  // A month of silence proves nothing: the stage starts over once reports come in.
  if (!hasReports) for (const r of records) if (r.why.startsWith('stage')) r.why += '; no reports reach you now, so fix that first and count the month from there'
  return { domain, sends, receives, findings, records }
}

export function report(r) {
  const label = { fix: 'FIX ', note: 'note', ok: 'ok  ' }
  const lines = [`${r.domain}: ${r.sends ? 'used for mail' : 'no mail use seen'}`, '', ...r.findings.map(f => `${label[f.level]}  ${f.topic}: ${f.message}`)]
  if (r.records.length > 0) lines.push('', 'Records (replace what is in <>; one record per host, so edit an existing one):', ...r.records.map(x => `  ${x.type}  ${x.host}\n       ${x.value}\n       ${x.why}`))
  return lines.join('\n')
}

const unreadable = domain => `DNS can't be read from here, so nothing was judged: this is no sign that records are missing.
Run it on a computer with normal internet, or have the person run these and paste the answers:
  dig +short MX ${domain}; dig +short TXT ${domain}; dig +short TXT _dmarc.${domain}
Windows: Resolve-DnsName ${domain} -Type TXT; Resolve-DnsName _dmarc.${domain} -Type TXT
In a cloud sandbox, allowing the host cloudflare-dns.com is enough.`

async function main(argv) {
  const opts = { selectors: [] }
  let domain
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--selector') opts.selectors.push(argv[++i])
    else if (argv[i] === '--server') opts.server = argv[++i]
    else if (argv[i] === '--json') opts.json = true
    else domain ??= argv[i]
  }
  const ascii = domainToASCII(String(domain ?? '').replace(/^.*@|^https?:\/\/|[/?#].*$/g, '').replace(/\.$/, '')).toLowerCase()
  if (!/^([a-z0-9_]([a-z0-9_-]*[a-z0-9])?\.)+[a-z0-9-]{2,}$/.test(ascii)) {
    console.error('usage: node email-domain.mjs <domain> [--selector <name>]... [--server <ip[:port]>] [--json]')
    return 2
  }
  try {
    const r = await check(ascii, reader({ ...opts, domain: ascii }), opts)
    console.log(opts.json ? JSON.stringify(r, null, 2) : report(r))
    return r.findings.some(f => f.level === 'fix') ? 1 : 0
  } catch (err) {
    if (!(err instanceof Unreachable)) throw err
    console.error(unreadable(ascii))
    return 2
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2))
