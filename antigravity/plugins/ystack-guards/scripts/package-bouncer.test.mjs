import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { decide, editDistance, isPrerelease, isTypingSlip, lookalikeOf, npmVulns, osvVulns, parseInstalls, pickVersion, pinned, sortVulns } from './package-bouncer.mjs'
import { toClaude } from './lib.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'pre-tool-use.json'), 'utf8'))
const input = CommandLine => ({ ...fixture, cwd: os.tmpdir(), toolCall: { ...fixture.toolCall, args: { ...fixture.toolCall.args, CommandLine } } })

const NOW = Date.parse('2026-11-14T00:00:00Z')
const DAY = 86_400_000
const iso = t => new Date(t).toISOString()

/** A fake registry: `pkgs` maps name -> { created, versions: { v: publishedAt } , downloads }. */
function fakeFetch(pkgs, { down = false, noStats = false, vulns = {} } = {}) {
  const calls = []
  const fn = async (url, init) => {
    calls.push(url)
    if (down) throw new TypeError('fetch failed')
    const json = body => ({ ok: true, status: 200, json: async () => body })
    const missing = { ok: false, status: 404, json: async () => ({}) }
    if (url.startsWith('https://api.osv.dev/')) {
      const q = JSON.parse(init.body)
      return json({ vulns: vulns[`${q.package.name}@${q.version}`] ?? [] })
    }
    let m = /^https:\/\/api\.npmjs\.org\/downloads\/point\/last-week\/(.+)$/.exec(url)
    if (m) return pkgs[m[1]] ? json({ downloads: pkgs[m[1]].downloads ?? 100_000 }) : missing
    m = /^https:\/\/registry\.npmjs\.org\/(.+)$/.exec(url)
    if (m) {
      const p = pkgs[decodeURIComponent(m[1])]
      if (!p) return missing
      const vs = Object.keys(p.versions)
      return json({
        'dist-tags': { latest: p.latest ?? vs[vs.length - 1] },
        time: { created: iso(p.created), ...Object.fromEntries(vs.map(v => [v, iso(p.versions[v])])) },
        versions: Object.fromEntries(vs.map(v => [v, { name: m[1], version: v }])),
      })
    }
    m = /^https:\/\/pypi\.org\/pypi\/(.+)\/json$/.exec(url)
    if (m) {
      const p = pkgs[`pypi:${m[1]}`]
      if (!p) return missing
      const vs = Object.keys(p.versions)
      return json({ info: { version: vs[vs.length - 1] }, releases: Object.fromEntries(vs.map(v => [v, [{ upload_time_iso_8601: iso(p.versions[v]), yanked: false }]])) })
    }
    m = /^https:\/\/pypistats\.org\/api\/packages\/(.+)\/recent$/.exec(url)
    if (m) return noStats ? { ok: false, status: 403, json: async () => ({}) } : json({ data: { last_week: pkgs[`pypi:${m[1]}`]?.downloads ?? 100_000 } })
    return missing
  }
  fn.calls = calls
  return fn
}

const OLD = NOW - 400 * DAY
const REGISTRY = {
  'left-pad': { created: OLD, versions: { '1.2.0': OLD, '1.3.0': OLD + DAY } },
  'brand-new-thing': { created: NOW - 2 * DAY, versions: { '0.1.0': NOW - 2 * DAY }, downloads: 3 },
  'fresh-release': { created: OLD, versions: { '1.0.0': OLD, '2.0.0': NOW - 3 * DAY } },
  lodahs: { created: OLD, versions: { '1.0.0': OLD }, downloads: 12 },
  '@scope/pkg': { created: OLD, versions: { '1.0.0': OLD } },
  'pypi:requests': { created: OLD, versions: { '2.31.0': OLD, '2.32.0': OLD + DAY } },
}

test('parseInstalls finds npm-style and Python installs', () => {
  const names = cmd => parseInstalls(cmd).map(s => `${s.ecosystem}:${s.name}${s.version ? '@' + s.version : ''}:${s.source}`)
  assert.deepEqual(names('npm install left-pad'), ['npm:left-pad:registry'])
  assert.deepEqual(names('npm i -D left-pad@1.3.0 @scope/pkg'), ['npm:left-pad@1.3.0:registry', 'npm:@scope/pkg:registry'])
  assert.deepEqual(names('bun add left-pad && pnpm add other'), ['npm:left-pad:registry', 'npm:other:registry'])
  assert.deepEqual(names('yarn add x@^1.2'), ['npm:x@^1.2:registry'])
  assert.deepEqual(names('npx create-thing my-app'), ['npm:create-thing:registry'])
  assert.deepEqual(names('npm create vite@latest app'), ['npm:create-vite@latest:registry'])
  assert.deepEqual(names('pip install requests==2.31.0'), ['pypi:requests@2.31.0:registry'])
  assert.deepEqual(names('python -m pip install -U "requests>=2"'), ['pypi:requests@>=2:registry'])
  assert.deepEqual(names('uv add httpx'), ['pypi:httpx:registry'])
  assert.deepEqual(names('uv pip install -r requirements.txt'), [])
  assert.deepEqual(names('npm install ./local-dir https://x.test/a.tgz github:me/repo'), ['npm:./local-dir:path', 'npm:https://x.test/a.tgz:url', 'npm:github:me/repo:git'])
  assert.deepEqual(names('npm install --registry https://npm.example left-pad'), ['npm:left-pad:other-registry'])
  assert.deepEqual(names('npm install $PKG'), ['npm:$PKG:unparsed'])
  assert.deepEqual(names('npm test && npm run build && pip list'), [])
  assert.deepEqual(names('bash -c "npm install left-pad"'), ['npm:left-pad:registry'])
})

test('pickVersion follows exact pins, ranges and tags', () => {
  const vs = ['1.0.0', '1.2.0', '1.3.0', '2.0.0-beta.1']
  assert.deepEqual(pickVersion(undefined, vs, '1.3.0', 'npm'), { kind: 'latest', version: '1.3.0' })
  assert.deepEqual(pickVersion('^1.0.0', vs, '1.3.0', 'npm'), { kind: 'range', version: '1.3.0' })
  assert.deepEqual(pickVersion('~1.2', vs, '1.3.0', 'npm'), { kind: 'range', version: '1.2.0' })
  assert.deepEqual(pickVersion('9.9.9', vs, '1.3.0', 'npm'), { kind: 'missing' })
  assert.deepEqual(pickVersion('next', vs, '1.3.0', 'npm', { next: '2.0.0-beta.1' }), { kind: 'exact', version: '2.0.0-beta.1' })
})

test('look-alike names', () => {
  assert.equal(editDistance('lodahs', 'lodash'), 1)
  assert.equal(lookalikeOf('lodahs', 'npm'), 'lodash')
  assert.equal(lookalikeOf('lodash', 'npm'), undefined)
  assert.equal(lookalikeOf('reqeusts', 'pypi'), 'requests')
  assert.equal(lookalikeOf('completely-different', 'npm'), undefined)
})

test('a package that does not exist is denied', async () => {
  const out = await decide(input('npm install zq-not-a-real-package-8f3a9c'), { fetchFn: fakeFetch(REGISTRY), now: NOW })
  assert.equal(out.decision, 'deny')
  assert.match(out.reason, /zq-not-a-real-package-8f3a9c doesn't exist on npm/)
})

test('an established package is allowed', async () => {
  assert.deepEqual(await decide(input('npm install left-pad'), { fetchFn: fakeFetch(REGISTRY), now: NOW }), { decision: 'allow' })
  assert.deepEqual(await decide(input('pip install requests==2.31.0'), { fetchFn: fakeFetch(REGISTRY), now: NOW }), { decision: 'allow' })
  assert.deepEqual(await decide(input('npm i @scope/pkg'), { fetchFn: fakeFetch(REGISTRY), now: NOW }), { decision: 'allow' })
})

test('a recently published package or version asks', async () => {
  const fresh = await decide(input('bun add brand-new-thing'), { fetchFn: fakeFetch(REGISTRY), now: NOW })
  assert.equal(fresh.decision, 'ask')
  assert.match(fresh.reason, /first published 2 days ago \(under 14 days\)/)
  const release = await decide(input('npm i fresh-release'), { fetchFn: fakeFetch(REGISTRY), now: NOW })
  assert.equal(release.decision, 'ask')
  assert.match(release.reason, /fresh-release@2\.0\.0 came out 3 days ago.*fresh-release@1\.0\.0/)
  assert.deepEqual(await decide(input('npm i fresh-release@1.0.0'), { fetchFn: fakeFetch(REGISTRY), now: NOW }), { decision: 'allow' })
})

test('a look-alike name asks', async () => {
  const out = await decide(input('npm i lodahs'), { fetchFn: fakeFetch(REGISTRY), now: NOW })
  assert.equal(out.decision, 'ask')
  assert.match(out.reason, /misspelling of the popular package lodash/)
})

test('a long release history answers for a name near a popular one, also when download counts are out of reach', async () => {
  const y = n => NOW - n * 365 * DAY
  const long = { '0.4.0': y(9), '0.5.0': y(8), '0.7.0': y(6), '0.8.0': y(3) }
  const reg = {
    'pypi:pyte': { created: y(9), versions: long },
    'pypi:pytx': { created: y(9), versions: { '1.0': y(9), '1.1': y(9) + DAY } }, // two early releases, then nothing
    'pypi:pyto': { created: y(1), versions: { '1.0': y(1), '1.1': y(0.9), '1.2': y(0.8), '1.3': y(0.7) } }, // too young
    'pypi:pyts': { created: y(9), versions: { '1.0': y(9), '9.0': NOW - 20 * DAY, '9.1': NOW - 2 * DAY } }, // an old name taken over
    'pypi:ptyz': { created: y(9), versions: long }, // a typing slip of pytz, however old
  }
  const ask = async cmd => (await decide(input(cmd), { fetchFn: fakeFetch(reg, { noStats: true }), now: NOW })).decision
  assert.equal(await ask('pip install pyte'), 'allow')
  for (const n of ['pytx', 'pyto', 'pyts', 'ptyz']) assert.equal(await ask(`pip install ${n}`), 'ask', n)
  assert.equal(isTypingSlip('expresss', 'express'), true)
  assert.equal(isTypingSlip('corejs', 'core-js'), true)
  assert.equal(isTypingSlip('jeIlyfish', 'jellyfish'), true)
  assert.equal(isTypingSlip('pyte', 'pytz'), false)
  assert.equal(isTypingSlip('boto', 'boto3'), false)
})

test('a made-up version, known vulnerabilities and an unreadable name are denied', async () => {
  const f = fakeFetch(REGISTRY, { vulns: { 'left-pad@1.2.0': [{ id: 'GHSA-test-0001', affected: [{ package: { name: 'left-pad' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '1.3.0' }] }] }] }] } })
  const v = await decide(input('npm i left-pad@7.7.7'), { fetchFn: f, now: NOW })
  assert.equal(v.decision, 'deny')
  assert.match(v.reason, /no version 7\.7\.7/)
  const vuln = await decide(input('npm i left-pad@1.2.0'), { fetchFn: f, now: NOW })
  assert.equal(vuln.decision, 'deny')
  assert.match(vuln.reason, /GHSA-test-0001 \(fixed in 1\.3\.0\).*left-pad@1\.3\.0 or later/)
  const dyn = await decide(input('npm i $PKG'), { fetchFn: f, now: NOW })
  assert.equal(dyn.decision, 'deny')
})

test('with OSV out of reach, known problems come from PyPI and npm themselves', async () => {
  const base = fakeFetch(REGISTRY)
  const answer = json => ({ ok: true, status: 200, json: async () => json })
  const PYPI = {
    '2.31.0': [
      { id: 'PYSEC-1', aliases: ['CVE-1'], fixed_in: ['2.32.0'], withdrawn: null },
      { id: 'PYSEC-2', aliases: [], fixed_in: [], withdrawn: '2026-01-01T00:00:00Z' },
    ],
    '2.32.0': [{ id: 'GHSA-open', aliases: ['CVE-9'], fixed_in: [], withdrawn: null }],
  }
  const NPM = { '1.2.0': [{ id: 1, url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc', vulnerable_versions: '>=1.1.0 <=1.2.9', cwe: ['CWE-94'] }] }
  let listsDown = false
  const f = async (url, init) => {
    if (url.startsWith('https://api.osv.dev/')) throw new TypeError('fetch failed')
    if (url.endsWith('/security/advisories/bulk')) {
      if (listsDown) throw new TypeError('fetch failed')
      const [[name, [version]]] = Object.entries(JSON.parse(init.body))
      return answer(name === 'left-pad' && NPM[version] ? { [name]: NPM[version] } : {})
    }
    const m = /^https:\/\/pypi\.org\/pypi\/requests\/(?:([^/]+)\/)?json$/.exec(url)
    if (m) return answer({ ...(await (await base('https://pypi.org/pypi/requests/json', init)).json()), vulnerabilities: PYPI[m[1] ?? '2.32.0'] })
    return base(url, init)
  }
  const run = cmd => decide(input(cmd), { fetchFn: f, now: NOW })
  const npm = await run('npm i left-pad@1.2.0')
  assert.equal(npm.decision, 'deny')
  assert.match(npm.reason, /GHSA-aaaa-bbbb-cccc \(fixed in 1\.3\.0\)/) // the first published version outside the range
  assert.deepEqual(await run('npm i left-pad@1.3.0'), { decision: 'allow' })
  const old = await run('pip install requests==2.31.0')
  assert.equal(old.decision, 'deny')
  assert.match(old.reason, /PYSEC-1 \(fixed in 2\.32\.0\)/)
  assert.doesNotMatch(old.reason, /PYSEC-2/)
  // The newest version has a problem nobody has fixed: a note, not a stop.
  const open = await run('pip install requests')
  assert.equal(open.decision, 'allow')
  assert.match(open.note, /requests@2\.32\.0 has a known security problem with no fixed version out yet: GHSA-open/)
  listsDown = true
  const down = await run('npm i left-pad@1.3.0')
  assert.equal(down.decision, 'allow')
  assert.match(down.note, /couldn't check left-pad@1\.3\.0 for known security problems/)
  assert.deepEqual(toClaude(down, 'PreToolUse'), { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: down.note } })
})

test("in Claude's cloud sessions a version that is too new is swapped for an older one, so nobody waits", async () => {
  const fresh = NOW - 3 * DAY
  const reg = {
    ...REGISTRY,
    lib: { created: OLD, versions: { '1.0.0': OLD, '1.1.0': OLD + DAY, '2.0.0-9': OLD + 2 * DAY, '2.0.0': fresh } },
    'fix-release': { created: OLD, versions: { '1.0.0': OLD, '1.0.1': fresh } }, // the new version is the security fix
    'pypi:uvicorn': { created: OLD, versions: { '0.30.0': OLD, '0.31.0': fresh } },
  }
  const vulns = { 'fix-release@1.0.0': [{ id: 'GHSA-1', affected: [{ package: { name: 'fix-release' }, ranges: [{ events: [{ fixed: '1.0.1' }] }] }] }] }
  const run = (cmd, host = 'claude', f = fakeFetch(reg, { vulns })) => decide(input(cmd), { fetchFn: f, now: NOW, host })
  const swap = await run('npm i lib')
  assert.equal(swap.decision, 'deny')
  assert.match(swap.reason, /lib@2\.0\.0 came out 3 days ago, too recently to be trusted\. Install lib@1\.1\.0 instead\./)
  assert.match(swap.reason, /If the user asked for the newest one.*ask them first/)
  assert.deepEqual(await run('npm i lib@1.1.0'), { decision: 'allow' })
  assert.match((await run('pip install "uvicorn[standard]>=0.29"')).reason, /Install uvicorn\[standard\]==0\.30\.0 instead/)
  // Still a question: that exact version was named, no older one fits, the older one has a hole, or the package itself is new.
  for (const c of ['npm i lib@2.0.0', 'npm i lib@^2.0.0', 'npm i fix-release', 'npm i brand-new-thing']) assert.equal((await run(c)).decision, 'ask', c)
  for (const c of ['npm i fix-release', 'npm i fix-release@1.0.1', 'npm i fix-release@latest'])
    for (const h of ['claude', 'codex']) assert.match((await run(c, h)).reason, /The one before it, 1\.0\.0, has a known security problem/, `${c} on ${h}`)
  // Both kinds in one command: refused, with the question kept in the message.
  const both = await run('npm i lib brand-new-thing')
  assert.equal(both.decision, 'deny')
  assert.match(both.reason, /lib@1\.1\.0 instead[\s\S]*brand-new-thing was first published/)
  // The other hosts have a person there: they ask as before.
  for (const h of ['antigravity', 'devin', 'codex']) assert.equal((await run('npm i lib', h)).decision, 'ask', h)
  // The older version couldn't be checked: ask.
  const blind = fakeFetch(reg)
  assert.equal((await run('npm i lib', 'claude', async (u, i) => (/osv\.dev|advisories/.test(u) ? { ok: false, status: 403, json: async () => ({}) } : blind(u, i)))).decision, 'ask')
})

test('a tool the project has installed runs from there: nothing to check', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bouncer-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'sub'))
  fs.writeFileSync(path.join(dir, 'node_modules', '.bin', 'lib'), '')
  const names = (cmd, cwd = dir) => parseInstalls(cmd, cwd).map(s => s.raw)
  for (const c of ['npx lib .', 'npm exec lib', 'bunx lib', 'bun x lib', 'cd sub && npx lib']) assert.deepEqual(names(c), [], c)
  // These download, or may.
  assert.deepEqual(names('npx lib@2.0.0'), ['lib@2.0.0'])
  assert.deepEqual(names('npx other'), ['other'])
  assert.deepEqual(names('pnpm dlx lib'), ['lib'])
  assert.deepEqual(names('npx lib && npm i lib'), ['lib'])
  assert.deepEqual(names('cd "$X" && npx lib'), ['lib'])
  assert.deepEqual(names('npx lib', os.tmpdir()), ['lib'])
})

test('the older version is written the way the command wrote the package', () => {
  const spec = cmd => parseInstalls(cmd)[0]
  assert.equal(pinned(spec('npm create vite@latest app'), '6.1.0'), 'vite@6.1.0')
  assert.equal(pinned(spec('npm i @types/node@^20'), '20.1.0'), '@types/node@20.1.0')
  assert.equal(pinned(spec('npm i old@npm:react@^18'), '18.2.0'), 'old@npm:react@18.2.0')
  assert.equal(pinned(spec('pip install "uvicorn[standard]>=0.29"'), '0.30.0'), 'uvicorn[standard]==0.30.0')
  assert.equal(isPrerelease('5.0.0-9'), true)
  assert.equal(isPrerelease('1.0.post1'), false)
})

test('malware is stopped with or without a fixed version, and a fix that is not published yet is no fix', () => {
  const versions = { '1.0.0': {}, '1.1.0': {} }
  const kinds = list => Object.fromEntries(Object.entries(sortVulns(list, versions)).map(([k, v]) => [k, v.map(x => x.id)]))
  assert.deepEqual(kinds([{ id: 'MAL-1', malware: true }, { id: 'A', fixed: '1.1.0' }, { id: 'B', fixed: '1.2.0' }, { id: 'C' }]), { malware: ['MAL-1'], fixable: ['A'], open: ['B', 'C'] })
  assert.equal(osvVulns({ vulns: [{ id: 'MAL-2025-1', affected: [] }] }, 'pypi', 'x', '1.0')[0].malware, true)
  assert.equal(npmVulns({ x: [{ id: 5, url: 'https://github.com/advisories/GHSA-1', vulnerable_versions: '=0.7.29', cwe: ['CWE-506'] }] }, 'x', '0.7.29', ['0.7.29'])[0].malware, true)
  // OSV names the last bad version instead of the fix: the next published one is safe.
  const last = { vulns: [{ id: 'G', affected: [{ package: { name: 'x' }, ranges: [{ events: [{ introduced: '0' }, { last_affected: '1.0.0' }] }] }] }] }
  assert.equal(osvVulns(last, 'npm', 'x', '1.0.0', ['1.0.0', '1.1.0'])[0].fixed, '1.1.0')
  assert.equal(osvVulns(last, 'npm', 'x', '1.0.0', ['1.0.0'])[0].fixed, undefined)
})

test('a registry that cannot be reached lets the install through', async () => {
  const out = await decide(input('npm install zq-not-a-real-package-8f3a9c'), { fetchFn: fakeFetch(REGISTRY, { down: true }), now: NOW })
  assert.equal(out.decision, 'allow')
  assert.match(out.note, /couldn't reach npm to check zq-not-a-real-package-8f3a9c/)
})

test('commands that install nothing make no network calls', async () => {
  const f = fakeFetch(REGISTRY)
  for (const cmd of ['echo hi', 'npm test', 'npm run build', 'git status', 'pip list', 'npm install']) {
    assert.deepEqual(await decide(input(cmd), { fetchFn: f, now: NOW }), { decision: 'allow' }, cmd)
  }
  assert.equal(f.calls.length, 0)
})

test('a private package is not called made up when the project names a registry of its own', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bouncer-'))
  const at = async command => (await decide({ ...input(command), cwd: dir }, { fetchFn: fakeFetch({}), now: NOW })).decision
  try {
    assert.equal(await at('npm install @acme/ui'), 'deny')
    fs.writeFileSync(path.join(dir, '.npmrc'), '@acme:registry=https://npm.acme.dev/\n')
    assert.notEqual(await at('npm install @acme/ui'), 'deny')
    assert.equal(await at('npm install @acme/ui zq-not-a-real-package-8f3a9c'), 'deny')
    fs.writeFileSync(path.join(dir, '.npmrc'), '@acme:registry=https://registry.npmjs.org/\n')
    assert.equal(await at('npm install @acme/ui'), 'deny')
    assert.equal(await at('pip install acme-tools'), 'deny')
    fs.writeFileSync(path.join(dir, 'uv.toml'), '[[index]]\nurl = "https://pypi.acme.dev/simple"\n')
    assert.notEqual(await at('uv add acme-tools'), 'deny')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
