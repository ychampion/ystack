import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { isLocal, judge, parseDocker, parseLsof, parseNetstat, parseProc, parseSs } from '../skills/launch-security/scripts/open-ports.mjs'

const DIR = path.join(import.meta.dir, '..', 'skills', 'launch-security')
const SCRIPT = path.join(DIR, 'scripts', 'email-domain.mjs')
const key = (bits: number) => `v=DKIM1; k=rsa; p=${generateKeyPairSync('rsa', { modulusLength: bits }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}`

const SAME = key(2048)

const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`s${i}.test`, { TXT: [`v=spf1 include:deep${i}.test ~all`] }]))
const deep = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`deep${i}.test`, { TXT: ['v=spf1 ip4:192.0.2.1 ~all'] }]))
const ZONE = {
  ...many,
  ...deep,
  '_spf.host.test': { TXT: ['v=spf1 ip4:192.0.2.0/24 ~all'] },
  'good.test': { MX: [[1, 'mx.host.test']], TXT: ['site-check=1', 'v=spf1 include:_spf.host.test ~all'] },
  'google._domainkey.good.test': { TXT: [key(2048)] },
  '_dmarc.good.test': { TXT: ['v=DMARC1; p=reject; rua=mailto:dmarc@good.test'] },
  'new.test': { MX: [[1, 'mx.host.test']], TXT: ['hello'] },
  'parked.test': { TXT: ['site-check=1'] },
  'nomail.test': { MX: [[0, '.']], TXT: ['v=spf1 -all'] },
  '_dmarc.nomail.test': { TXT: ['v=DMARC1; p=reject; sp=reject'] },
  'twice.test': { MX: [[1, 'mx.host.test']], TXT: ['v=spf1 include:_spf.host.test ~all', 'v=spf1 ip4:192.0.2.9 -all'] },
  '_dmarc.twice.test': { TXT: ['v=DMARC1; p=none; sp=reject; pct=50; rua=mailto:x@reports.test'] },
  'heavy.test': { MX: [[1, 'mx.host.test']], TXT: [`v=spf1 ${Object.keys(many).map(n => `include:${n}`).join(' ')} ?all`] },
  'old._domainkey.heavy.test': { TXT: [key(1024)] },
  '_dmarc.heavy.test': { TXT: ['v=DMARC1; p=quarantine; sp=none; rua=mailto:x@agreed.test'] },
  'heavy.test._report._dmarc.agreed.test': { TXT: ['v=DMARC1'] },
  'broken.test': { MX: [[1, 'mx.host.test']], TXT: ['v=spf1 include:gone.test +all'] },
  'down.test': { fails: true },
  'hosted.test': { MX: [[1, 'mx.host.test']], TXT: ['v=spf1 include:_spf.host.test ~all'] },
  'google._domainkey.hosted.test': { TXT: [key(2048)] },
  '_dmarc.hosted.test': { CNAME: 'hosted.test._dmarc.reports.test' },
  'a.b.deep.test': { TXT: ['hi'] },
  '_dmarc.b.deep.test': { TXT: ['v=DMARC1; p=reject; rua=mailto:d@deep.test'] },
  '_dmarc.deep.test': { TXT: ['v=DMARC1; p=none; rua=mailto:d@deep.test'] },
  'quiet.test': { MX: [[1, 'mx.host.test']], TXT: ['v=spf1 include:_spf.host.test ~all'] },
  '_dmarc.quiet.test': { TXT: ['v=DMARC1; p=none'] },
  'app.weak.test': { TXT: ['hi'] },
  '_dmarc.weak.test': { TXT: ['v=DMARC1; p=reject; sp=none; rua=mailto:d@weak.test'] },
  'www.new2.test': { TXT: ['hi'] },
  '_dmarc.new2.test': { TXT: ['v=DMARC1; p=none; rua=mailto:d@new2.test'] },
  'charity.or.test': { MX: [[1, 'mx.host.test']], TXT: ['v=spf1 include:_spf.elsewhere.test ~all'] },
  '_spf.elsewhere.test': { fails: true },
  'mail.long.test': { MX: [[1, 'mx.host.test']], TXT: ['v=spf1 include:_spf.host.test ~all'] },
  'mixed.test': { MX: [[1, 'mx.host.test']], TXT: ['v=spf1 -all'] },
  'google._domainkey.mixed.test': { TXT: [SAME] },
  'resend._domainkey.mixed.test': { TXT: [SAME] },
}

// The server runs in its own process, because the script is run as a person runs it.
let server: ReturnType<typeof Bun.spawn>
let at = ''
beforeAll(async () => {
  const code = `import { serve } from ${JSON.stringify(path.join(import.meta.dir, 'launch-security', 'dns-server.mjs'))}; console.log((await serve(${JSON.stringify(ZONE)})).at)`
  server = Bun.spawn([process.execPath, '-e', code], { stdout: 'pipe' })
  at = new TextDecoder().decode((await (server.stdout as ReadableStream<Uint8Array>).getReader().read()).value).trim()
})
afterAll(() => server.kill())

let dnsHere: boolean | undefined
const hasDns = () => (dnsHere ??= spawnSync('node', [SCRIPT, 'example.com'], { timeout: 60_000 }).status !== 2)

const run = (...args: string[]) => {
  const r = spawnSync('node', [SCRIPT, ...args, '--server', at, '--json'], { encoding: 'utf8' })
  const json = r.status === 2 ? undefined : JSON.parse(r.stdout)
  return { code: r.status, err: r.stderr, json, fixes: json?.findings.filter((f: any) => f.level === 'fix').map((f: any) => `${f.topic}: ${f.message}`) ?? [], text: JSON.stringify(json) }
}

describe('email-domain', () => {
  test('a domain set up well has nothing to fix', () => {
    const r = run('https://good.test/pricing')
    expect(r.fixes).toEqual([])
    expect(r.code).toBe(0)
    expect(r.text).toContain('1 of 10 lookups')
    expect(r.text).toContain('2048 bits')
  })
  test('a domain with mail and no records starts at the watching stage', () => {
    const r = run('new.test')
    expect(r.code).toBe(1)
    expect(r.fixes.some((f: string) => f.startsWith('SPF: No SPF'))).toBe(true)
    expect(r.json.records).toMatchObject([{ host: '_dmarc.new.test', value: 'v=DMARC1; p=none; np=reject; rua=mailto:<reports address at new.test>' }])
  })
  test('a domain without mail goes straight to reject', () => {
    expect(run('parked.test').json.records.map((x: any) => x.value)).toEqual(['v=spf1 -all', 'v=DMARC1; p=reject; sp=reject'])
    expect(run('nomail.test').code).toBe(0)
  })
  test('two SPF records, a dropped tag and a report address nobody agreed to', () => {
    const r = run('twice.test')
    expect(r.fixes.some((f: string) => f.includes('2 SPF records'))).toBe(true)
    expect(r.fixes.some((f: string) => f.includes('twice.test._report._dmarc.reports.test'))).toBe(true)
    expect(r.text).toContain('RFC 9989')
    // The next record keeps the stronger subdomain policy and the address, and drops pct.
    expect(r.json.records[0].value).toBe('v=DMARC1; p=quarantine; sp=reject; np=reject; rua=mailto:x@reports.test')
    expect(r.json.records[0].why).toContain('no reports reach you now')
  })
  test('one key under two services', () => expect(run('mixed.test').text).toContain("same as another service's"))
  test('lookups inside includes count, and weaker subdomains are seen', () => {
    const r = run('heavy.test', '--selector', 'old')
    expect(r.fixes.some((f: string) => f.includes('12 DNS lookups'))).toBe(true)
    expect(r.fixes.some((f: string) => f.includes('`?all`'))).toBe(true)
    expect(r.fixes.some((f: string) => f.includes('sp=none'))).toBe(true)
    expect(r.fixes.some((f: string) => f.includes('_report'))).toBe(false)
    expect(r.text).toContain('1024 bits')
  })
  test('an include with no record and +all', () => {
    const r = run('broken.test')
    expect(r.fixes.some((f: string) => f.includes('`gone.test` has no SPF record'))).toBe(true)
    expect(r.fixes.some((f: string) => f.includes('every server in the world'))).toBe(true)
  })
  test('a subdomain is covered by its parent', () => {
    expect(run('app.good.test').text).toContain('the one at good.test covers it')
  })
  test('a record that is an alias elsewhere is never called missing', () => {
    const r = run('hosted.test')
    expect(r.fixes.some((f: string) => f.includes('No DMARC record'))).toBe(r.code !== 2 && hasDns())
  }, 60_000)
  test('a deeper name follows the record of the whole organization', () => {
    expect(run('a.b.deep.test').fixes.some((f: string) => f.includes('the one at deep.test covers it with `none`'))).toBe(true)
  })
  test('without a report address the stage starts over', () => {
    expect(run('quiet.test').json.records.map((x: any) => x.value)).toEqual(['v=DMARC1; p=none; np=reject; rua=mailto:<reports address at quiet.test>'])
  })
  test("a parent's record is never changed from a check of one subdomain", () => {
    for (const d of ['www.new2.test', 'app.weak.test']) {
      const r = run(d)
      expect(r.json.records.filter((x: any) => x.host.startsWith('_dmarc'))).toMatchObject([{ host: `_dmarc.${d}`, value: 'v=DMARC1; p=reject; sp=reject' }])
      expect(r.fixes.some((f: string) => f.includes('covers it with `none`'))).toBe(true)
    }
  })
  test('the DMARC record goes at the name that was asked about', () => {
    expect(run('mail.long.test').json.records[0].host).toBe('_dmarc.mail.long.test')
  })
  // The test server fails for this name, so the script asks the computer's own DNS: with none it can't judge, and a
  // working one says that a name under .test doesn't exist, which is a real answer.
  test('an include is called missing only when a working DNS says so', () => {
    const r = run('charity.or.test')
    if (hasDns()) expect(r.fixes.some((f: string) => f.includes('`_spf.elsewhere.test` has no SPF record'))).toBe(true)
    else expect(r.code).toBe(2)
  }, 60_000)
  test('DNS that fails is never reported as a missing record', () => {
    const r = run('down.test')
    expect(r.code).toBe(2)
    expect(r.err).toContain('nothing was judged')
  })
  test('real DNS, where there is any', () => {
    const r = spawnSync('node', [SCRIPT, 'example.com', '--json'], { encoding: 'utf8', timeout: 60_000 })
    if (r.status === 2) return console.log('no DNS here: skipped')
    const json = JSON.parse(r.stdout)
    console.log(`read example.com from real DNS: ${json.findings.map((f: any) => `${f.level} ${f.topic}`).join(', ')}`)
    expect(json.domain).toBe('example.com')
  }, 60_000)
})

describe('open-ports', () => {
  test('reads ss, lsof, /proc and docker', () => {
    expect(parseSs('LISTEN 0 511 0.0.0.0:6379 0.0.0.0:* users:(("redis-server",pid=9,fd=6))\nLISTEN 0 4096 [::1]:631 [::]:*')).toEqual([{ address: '0.0.0.0', port: 6379, program: 'redis-server' }, { address: '[::1]', port: 631, program: '' }])
    expect(parseLsof('p12\ncnode\nf18\nn*:3000\nn127.0.0.1:9229\np9\ncsshd\nn*:22')).toEqual([{ address: '*', port: 3000, program: 'node' }, { address: '127.0.0.1', port: 9229, program: 'node' }, { address: '*', port: 22, program: 'sshd' }])
    // What macOS prints without sudo: SSH and Screen Sharing belong to root, and lsof leaves them out.
    const mac = 'Active Internet connections (including servers)\nProto Recv-Q Send-Q  Local Address          Foreign Address        (state)\ntcp4       0      0  *.22                   *.*                    LISTEN\ntcp6       0      0  *.5900                 *.*                    LISTEN\ntcp4       0      0  127.0.0.1.3000         *.*                    LISTEN\ntcp6       0      0  ::1.3000               *.*                    LISTEN\ntcp4       0      0  10.0.0.4.52111         1.2.3.4.443            ESTABLISHED'
    expect(parseNetstat(mac).map(l => `${l.address} ${l.port}`)).toEqual(['* 22', '* 5900', '127.0.0.1 3000', '::1 3000'])
    const proc = '  sl  local_address rem_address   st\n   0: 0100007F:1538 00000000:0000 0A 0\n   1: 00000000:0016 00000000:0000 0A 0\n   2: 0100007F:1538 0100007F:9999 01 0'
    expect(parseProc(proc).map(l => `${l.address}:${l.port}`)).toEqual(['127.0.0.1:5432', '0.0.0.0:22'])
    const proc6 = '   0: 00000000000000000000000001000000:0050 00000000000000000000000000000000:0000 0A 0\n   1: 00000000000000000000000000000000:0050 00000000000000000000000000000000:0000 0A 0\n   2: 0000000000000000FFFF00000100007F:0051 00000000000000000000000000000000:0000 0A 0'
    expect(parseProc(proc6).map(l => l.address)).toEqual(['::1', '::', '::ffff:127.0.0.1'])
    expect(parseDocker('db|0.0.0.0:15432->5432/tcp, [::]:15432->5432/tcp\nweb|127.0.0.1:8080->80/tcp\nx|').map(c => `${c.name} ${c.address} ${c.port} ${c.inner}`)).toEqual(['db 0.0.0.0 15432 5432', 'db [::] 15432 5432', 'web 127.0.0.1 8080 80'])
  })
  test('local addresses are left out', () => {
    for (const a of ['127.0.0.1', '127.0.0.53%lo', 'fe80::1%lo0', '[::1]', '::1', 'localhost', '[::ffff:127.0.0.1]']) expect(isLocal(a)).toBe(true)
    for (const a of ['0.0.0.0', '*', '[::]', '::', '10.0.0.4', '192.168.1.5']) expect(isLocal(a)).toBe(false)
  })
  test('a server: databases closed, SSH limited, the web left alone', () => {
    const rows = judge([{ address: '*', port: 443, program: 'caddy' }, { address: '0.0.0.0', port: 22, program: 'sshd' }, { address: '[::]', port: 22, program: 'sshd' }, { address: '0.0.0.0', port: 6379, program: 'redis-server' }, { address: '127.0.0.1', port: 5432, program: 'postgres' }], parseDocker('db|0.0.0.0:15432->5432/tcp'), 'linux')
    expect(rows.map(r => `${r.verdict} ${r.port}`)).toEqual(['close 6379', 'close 15432', 'limit 22', 'fine 443'])
    expect(rows[1]?.fix).toContain('127.0.0.1:15432:5432')
  })
  test('a laptop: SSH, sharing and dev servers closed', () => {
    const rows = judge([{ address: '*', port: 22, program: 'launchd' }, { address: '*', port: 5900, program: 'launchd' }, { address: '*', port: 3000, program: 'node' }, { address: '*', port: 5000, program: 'ControlCe' }], [], 'darwin')
    expect(rows.map(r => `${r.verdict} ${r.port}`)).toEqual(['close 22', 'close 3000', 'close 5900', 'check 5000'])
  })
  test('runs here', () => {
    const r = spawnSync('node', [path.join(DIR, 'scripts', 'open-ports.mjs'), '--json'], { encoding: 'utf8', timeout: 60_000 })
    expect([0, 1]).toContain(r.status as number)
    expect(Array.isArray(JSON.parse(r.stdout).rows)).toBe(true)
  }, 60_000)
})

test('every page is in the table, and the table names no page that is missing', () => {
  const skill = fs.readFileSync(path.join(DIR, 'SKILL.md'), 'utf8')
  const named = [...skill.matchAll(/\]\((ref\/[\w-]+\.md)\)/g)].map(m => m[1] as string).sort()
  expect(named).toEqual(fs.readdirSync(path.join(DIR, 'ref')).map(f => `ref/${f}`).sort())
  for (const s of skill.match(/scripts\/[\w-]+\.mjs/g) ?? []) expect(fs.existsSync(path.join(DIR, s))).toBe(true)
})
