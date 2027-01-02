#!/usr/bin/env node
// package-bouncer for Antigravity (PreToolUse on run_command). Port of ystack's Claude Code package-bouncer
// for npm-style installs (npm, npx, bun, bunx, pnpm, yarn) and Python ones (pip, python -m pip, uv, uvx, pipx).
// Before the install runs, each package is looked up on its registry:
//   deny: the package doesn't exist, npm pulled it for malware, the asked-for version doesn't exist, the
//         version is known malware or has known vulnerabilities that a published version fixes (OSV, or the
//         registry's own list when OSV can't be reached), or the name can't be read (a variable or glob);
//   ask:  the package or the version was published less than 14 days ago, or the name looks like a
//         misspelling of a popular package and the package is neither widely used nor long established;
//         In Claude's cloud sessions an ask waits for a person who may be away, so a version that is too new is
//         refused there instead, naming the older one to install, when that one passes every check;
//   allow: everything else, with a note when a vulnerability has no fix yet or a list can't be reached
//         (fail open, like the original).
// Packages from URLs, git, local paths or other registries are not checked, nor is a name npm or PyPI doesn't know
// when the project's settings (.npmrc, pip.conf and the like) name a registry of its own. Requirement files are not read.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { ALLOW, HOST, commandsIn, shellCall, isMain, log, runHook } from './lib.mjs'
import { NPM, PYPI } from './popular.mjs'

const GUARD = 'package-bouncer'
export const CONFIG = { minAgeDays: 14, minWeeklyDownloads: 500 }
const DAY = 24 * 60 * 60 * 1000
const YEAR = 365 * DAY
const USER_AGENT = 'ystack-package-bouncer'
const TIMEOUT_MS = 5_000

// ---- parsing (same rules as the original) ----

/** A word the shell would expand: its real text is unknown here. */
const isDynamic = w => /[$`*?[\]{}\\]/.test(w)
const unparsed = (ecosystem, raw) => ({ ecosystem, name: raw, raw, source: 'unparsed' })
const isPathLike = a => a === '.' || a === '..' || /^(\.{1,2}[\\/]|[\\/]|~|[A-Za-z]:[\\/])/.test(a)

function walk(args, valueFlags, onFlag) {
  const positionals = []
  let afterDashDash = false
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (afterDashDash) {
      positionals.push(a)
      continue
    }
    if (a === '--') {
      afterDashDash = true
      continue
    }
    if (a.startsWith('-') && a.length > 1) {
      const eq = a.indexOf('=')
      if (eq > 0) {
        onFlag?.(a.slice(0, eq), a.slice(eq + 1))
        continue
      }
      if (valueFlags.includes(a)) {
        onFlag?.(a, args[i + 1])
        i++
        continue
      }
      onFlag?.(a, undefined)
      continue
    }
    positionals.push(a)
  }
  return positionals
}

const NPM_NAME = /^(@[A-Za-z0-9~][A-Za-z0-9._~-]*\/)?[A-Za-z0-9~][A-Za-z0-9._~-]*$/

export function npmSpec(raw, arg = raw) {
  const mk = (source, name = arg, version) => ({ ecosystem: 'npm', name, ...(version !== undefined && version !== '' ? { version } : {}), raw, source })
  if (/^https?:\/\//i.test(arg)) return mk('url')
  if (/^(git\+|git:|git@|github:|gitlab:|bitbucket:|gist:)/i.test(arg)) return mk('git')
  if (/^(file:|link:|workspace:|portal:|patch:)/i.test(arg)) return mk('path')
  if (/^jsr:/i.test(arg)) return mk('other-registry')
  if (isPathLike(arg) || /\.(tgz|tar\.gz|tar)$/i.test(arg)) return mk('path')
  const alias = /^((?:@[^/@\s]+\/)?[^/@\s]+)@npm:(.+)$/.exec(arg)
  if (alias) return npmSpec(raw, alias[2])
  let name
  let version
  if (arg.startsWith('@')) {
    const m = /^(@[^/@\s]+\/[^/@\s]+)(?:@(.*))?$/.exec(arg)
    if (!m) return undefined
    name = m[1]
    version = m[2]
  } else {
    const m = /^([^@/\s]+)(?:@(.*))?$/.exec(arg)
    if (!m) return arg.includes('/') && !isDynamic(arg) ? mk('git') : undefined // GitHub shorthand: user/repo
    name = m[1]
    version = m[2]
  }
  if (!NPM_NAME.test(name) || name.length > 214) return undefined
  if (version !== undefined) {
    if (/^https?:\/\//i.test(version)) return mk('url', name)
    if (/^(file:|link:|workspace:|portal:)/i.test(version) || isPathLike(version)) return mk('path', name)
    if (/^(git\+|git:|git@|github:|gitlab:|bitbucket:|gist:)/i.test(version) || /^[^@\s]+\/[^@\s]+(#.*)?$/.test(version)) return mk('git', name)
  }
  return mk('registry', name, version)
}

/** `npm create vite` -> create-vite; `@scope` -> @scope/create; `@scope/x` -> @scope/create-x. */
export function createPackage(arg) {
  const at = arg.lastIndexOf('@')
  const [base, ver] = at > 0 ? [arg.slice(0, at), arg.slice(at)] : [arg, '']
  if (base.startsWith('@')) {
    const slash = base.indexOf('/')
    if (slash < 0) return `${base}/create${ver}`
    return `${base.slice(0, slash)}/create-${base.slice(slash + 1)}${ver}`
  }
  return `create-${base}${ver}`
}

const NPM_VALUE_FLAGS = [
  '--registry', '--tag', '--prefix', '-w', '--workspace', '--omit', '--include', '--install-strategy', '--cache',
  '--userconfig', '--save-prefix', '--before', '--loglevel', '--otp', '--scope', '-C', '--dir', '--cwd',
  '--filter', '-F', '--backend', '--cache-dir', '--concurrent-scripts', '--network-concurrency', '-c', '--config',
  '--modules-folder', '--network-timeout', '--mutex', '--linker', '--minimum-release-age',
]

function npmInstall(args) {
  let otherRegistry = false
  const positionals = walk(args, NPM_VALUE_FLAGS, f => {
    if (f === '--registry') otherRegistry = true
  })
  return positionals.flatMap(p => {
    const s = npmSpec(p)
    if (!s) return isDynamic(p) ? [unparsed('npm', p)] : []
    return [otherRegistry && s.source === 'registry' ? { ...s, source: 'other-registry' } : s]
  })
}

function npxLike(args) {
  const pkgs = []
  let otherRegistry = false
  const positionals = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--') {
      positionals.push(...args.slice(i + 1))
      break
    }
    if (a === '-p' || a === '--package') {
      if (args[i + 1] !== undefined) pkgs.push(args[i + 1])
      i++
      continue
    }
    if (a.startsWith('--package=')) {
      pkgs.push(a.slice('--package='.length))
      continue
    }
    if (a === '-c' || a === '--call' || a === '--cache' || a === '--userconfig') {
      i++
      continue
    }
    if (a === '--registry') {
      otherRegistry = true
      i++
      continue
    }
    if (a.startsWith('--registry=')) {
      otherRegistry = true
      continue
    }
    if (a.startsWith('-')) continue
    positionals.push(a)
    break
  }
  const names = pkgs.length > 0 ? pkgs : positionals.slice(0, 1)
  return names.flatMap(p => {
    const s = npmSpec(p)
    if (!s) return isDynamic(p) ? [unparsed('npm', p)] : []
    return [otherRegistry && s.source === 'registry' ? { ...s, source: 'other-registry' } : s]
  })
}

function npmCreate(args) {
  const first = walk(args, NPM_VALUE_FLAGS)[0]
  if (first === undefined) return []
  if (isDynamic(first) && !isPathLike(first)) return [unparsed('npm', first)]
  if (/[\\/]/.test(first) && !first.startsWith('@')) return []
  const s = npmSpec(first, createPackage(first))
  return s ? [{ ...s, raw: first }] : []
}

const NPM_INSTALL_SUBS = new Set(['install', 'i', 'add', 'in', 'ins', 'inst', 'insta', 'instal', 'isnt', 'isnta', 'isntal', 'isntall'])

function subAndRest(args) {
  const sub = walk(args, NPM_VALUE_FLAGS)[0]
  return sub === undefined ? [undefined, []] : [sub, args.slice(args.indexOf(sub) + 1)]
}

function parseNpm(args) {
  const [sub, rest] = subAndRest(args)
  if (NPM_INSTALL_SUBS.has(sub)) return npmInstall(rest)
  if (sub === 'create' || sub === 'init' || sub === 'innit') return npmCreate(rest)
  return []
}

function parseBun(args) {
  const [sub, rest] = subAndRest(args)
  if (sub === 'add' || sub === 'a' || sub === 'install' || sub === 'i') return npmInstall(rest)
  if (sub === 'create' || sub === 'c') return npmCreate(rest)
  return []
}

function parsePnpm(args) {
  const [sub, rest] = subAndRest(args)
  if (sub === 'add' || sub === 'install' || sub === 'i') return npmInstall(rest)
  if (sub === 'dlx') return npxLike(rest)
  if (sub === 'create') return npmCreate(rest)
  return []
}

function parseYarn(args) {
  let rest = args
  if (walk(args, NPM_VALUE_FLAGS)[0] === 'global') rest = args.slice(args.indexOf('global') + 1)
  const [sub, after] = subAndRest(rest)
  if (sub === 'add') return npmInstall(after)
  if (sub === 'dlx') return npxLike(after)
  if (sub === 'create') return npmCreate(after)
  return []
}

export const normalizePypi = name => name.toLowerCase().replace(/[-_.]+/g, '-')

export function pypiSpec(raw, otherRegistry = false) {
  const mk = (source, name = raw, version) => ({ ecosystem: 'pypi', name, ...(version ? { version } : {}), raw, source })
  if (/^(git\+|hg\+|svn\+|bzr\+)/i.test(raw)) return mk('git')
  if (/^(https?|file):\/\//i.test(raw)) return mk('url')
  if (isPathLike(raw) || /\.(whl|tar\.gz|zip|tar\.bz2|tgz)$/i.test(raw)) return mk('path')
  const at = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*@\s*(\S+)/.exec(raw)
  if (at) return mk(/^git\+/i.test(at[3]) ? 'git' : 'url', at[1])
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(\[[^\]]*\])?\s*([^;]*)/.exec(raw)
  if (!m) return undefined
  const spec = (m[3] ?? '').trim()
  if (spec !== '' && !/^[<>=!~]/.test(spec)) return undefined
  const exact = /^===?\s*([^,\s*]+)$/.exec(spec)
  return mk(otherRegistry ? 'other-registry' : 'registry', m[1], exact ? exact[1] : spec || undefined)
}

const PIP_VALUE_FLAGS = [
  '-c', '--constraint', '-t', '--target', '--prefix', '--root', '--platform', '--python-version', '--implementation',
  '--abi', '--no-binary', '--only-binary', '--progress-bar', '--src', '--upgrade-strategy', '-f', '--find-links',
  '--trusted-host', '--report', '--config-settings', '-C', '--global-option', '--build-option', '--python', '--log',
  '--cache-dir', '--timeout', '--retries', '--proxy', '--cert', '--client-cert', '--exists-action',
  '--keyring-provider', '--root-user-action', '--group', '--python-platform', '--resolution', '--prerelease',
  '--exclude-newer', '--link-mode', '-p', '--optional', '--package', '--script', '--rev', '--tag', '--branch',
  '--extra', '--with-requirements', '--with-editable', '--directory', '--project', '--index-strategy', '--suffix',
  '--pip-args', '--color', '--config-file', '--marker', '--bounds', '--requirements',
]
const PIP_INDEX_FLAGS = ['-i', '--index-url', '--extra-index-url', '--index', '--default-index', '--extra-index']

function pipInstall(args, acc, fromFlags = []) {
  const otherRegistry = args.some(a => PIP_INDEX_FLAGS.includes(a) || PIP_INDEX_FLAGS.some(f => a.startsWith(f + '=')))
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--') continue
    if (a.startsWith('-') && a.length > 1) {
      const [flag, inline] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined]
      const value = inline ?? args[i + 1]
      const consumed = inline === undefined
      if (['-r', '--requirement', '--requirements', '--with-requirements', '-e', '--editable', '--with-editable'].includes(flag)) {
        if (consumed) i++
        continue
      }
      if (fromFlags.includes(flag)) {
        if (value !== undefined) {
          const s = pypiSpec(value, otherRegistry)
          if (s) acc.push(s)
          else if (isDynamic(value)) acc.push(unparsed('pypi', value))
        }
        if (consumed) i++
        continue
      }
      if ((PIP_INDEX_FLAGS.includes(flag) || PIP_VALUE_FLAGS.includes(flag)) && consumed) i++
      continue
    }
    if (args[i + 1] === '@' && args[i + 2] !== undefined) {
      i += 2 // `name @ https://...`: a direct reference, not checked
      continue
    }
    const s = pypiSpec(a, otherRegistry)
    if (s) acc.push(s)
    else if (isDynamic(a)) acc.push(unparsed('pypi', a))
  }
}

const PIP_GLOBAL_VALUE_FLAGS = [
  '--python', '--log', '--proxy', '--cert', '--client-cert', '--cache-dir', '--timeout', '--retries', '--exists-action',
  '--trusted-host', '--use-feature', '--use-deprecated', '--root-user-action', '--keyring-provider', '--log-file',
]

function parsePip(args, acc) {
  const sub = walk(args, PIP_GLOBAL_VALUE_FLAGS)[0]
  if (sub === 'install') pipInstall(args.slice(args.indexOf(sub) + 1), acc)
}

const UV_GLOBAL_VALUE_FLAGS = ['--directory', '--project', '--cache-dir', '--color', '--config-file', '--python', '-p']

function parseUv(args, acc) {
  const sub = walk(args, UV_GLOBAL_VALUE_FLAGS)[0]
  if (sub === undefined) return
  const rest = args.slice(args.indexOf(sub) + 1)
  if (sub === 'pip') {
    const sub2 = walk(rest, UV_GLOBAL_VALUE_FLAGS)[0]
    if (sub2 === 'install') pipInstall(rest.slice(rest.indexOf(sub2) + 1), acc)
    return
  }
  if (sub === 'add') return pipInstall(rest, acc)
  if (sub === 'run') return parseUvRun(rest, acc)
  if (sub === 'tool') {
    const sub2 = walk(rest, UV_GLOBAL_VALUE_FLAGS)[0]
    if (sub2 === 'install') pipInstall(rest.slice(rest.indexOf(sub2) + 1), acc, ['--with', '-w'])
    if (sub2 === 'run') parseUvx(rest.slice(rest.indexOf(sub2) + 1), acc)
  }
}

function parseUvx(args, acc) {
  let from
  const withs = []
  let otherRegistry = false
  let first
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    const [flag, inline] = a.includes('=') && a.startsWith('-') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined]
    const value = inline ?? args[i + 1]
    if (flag === '--from' || flag === '--spec') {
      from = value
      if (inline === undefined) i++
      continue
    }
    if (flag === '--with' || flag === '-w') {
      if (value !== undefined) withs.push(value)
      if (inline === undefined) i++
      continue
    }
    if (PIP_INDEX_FLAGS.includes(flag)) {
      otherRegistry = true
      if (inline === undefined) i++
      continue
    }
    if (a.startsWith('-')) {
      if (PIP_VALUE_FLAGS.includes(flag) && inline === undefined) i++
      continue
    }
    first = a
    break
  }
  for (const p of [from ?? first, ...withs]) {
    if (p === undefined) continue
    const s = pypiSpec(p, otherRegistry)
    if (s) acc.push(s)
    else if (isDynamic(p)) acc.push(unparsed('pypi', p))
  }
}

function parseUvRun(args, acc) {
  const opts = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--' || !a.startsWith('-')) break
    const flag = a.includes('=') ? a.slice(0, a.indexOf('=')) : a
    if (flag === '--with' || PIP_INDEX_FLAGS.includes(flag)) {
      opts.push(a)
      if (!a.includes('=') && args[i + 1] !== undefined) opts.push(args[++i])
      continue
    }
    if ((PIP_VALUE_FLAGS.includes(flag) || UV_GLOBAL_VALUE_FLAGS.includes(flag)) && !a.includes('=')) i++
  }
  pipInstall(opts, acc, ['--with'])
}

function parsePipx(args, acc) {
  const sub = walk(args, [])[0]
  if (sub === undefined) return
  const rest = args.slice(args.indexOf(sub) + 1)
  if (sub === 'install') pipInstall(rest, acc)
  if (sub === 'run') parseUvx(rest, acc)
}

function parsePython(args, acc) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '-m') {
      const mod = args[i + 1]
      const rest = args.slice(i + 2)
      if (mod === 'pip' || mod === 'pip3') parsePip(rest, acc)
      if (mod === 'uv') parseUv(rest, acc)
      if (mod === 'pipx') parsePipx(rest, acc)
      return
    }
    if (a === '-c') return
    if (a === '-X' || a === '-W') {
      i++
      continue
    }
    if (!a.startsWith('-')) return
  }
}

/** Every registry package a command line would install, duplicates folded. */
/** `npx eslint` in a project that has eslint runs that copy and downloads nothing, so there is nothing to check. */
function isInstalled(spec, c) {
  if (spec.source !== 'registry' || spec.raw !== spec.name || c.cwdUnknown) return false
  const bin = path.join('node_modules', '.bin', spec.name)
  for (let dir = path.resolve(c.cwd); ; dir = path.dirname(dir)) {
    if ([bin, `${bin}.cmd`, path.join('node_modules', spec.name, 'package.json')].some(f => fs.existsSync(path.join(dir, f)))) return true
    if (dir === path.dirname(dir)) return false
  }
}

export function parseInstalls(command, cwd = process.cwd()) {
  const acc = []
  for (const c of commandsIn(command, cwd)) {
    const base = c.prog
    const args = c.words.slice(1)
    const runs = base === 'npx' || base === 'bunx' || (base === 'npm' && /^(exec|x)$/.test(subAndRest(args)[0])) || (base === 'bun' && subAndRest(args)[0] === 'x')
    if (runs) acc.push(...npxLike(base === 'npm' || base === 'bun' ? subAndRest(args)[1] : args).filter(s => !isInstalled(s, c)))
    else if (base === 'npm') acc.push(...parseNpm(args))
    else if (base === 'pnpx') acc.push(...npxLike(args))
    else if (base === 'bun') acc.push(...parseBun(args))
    else if (base === 'pnpm') acc.push(...parsePnpm(args))
    else if (base === 'yarn') acc.push(...parseYarn(args))
    else if (/^pip(\d+(\.\d+)?)?$/.test(base)) parsePip(args, acc)
    else if (/^python(\d+(\.\d+)?)?$/.test(base) || base === 'py') parsePython(args, acc)
    else if (base === 'uv') parseUv(args, acc)
    else if (base === 'uvx') parseUvx(args, acc)
    else if (base === 'pipx') parsePipx(args, acc)
  }
  const seen = new Set()
  return acc.filter(s => {
    const k = `${s.ecosystem}|${s.source}|${s.name}|${s.version ?? ''}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

// ---- versions (loose comparison, enough to pick what an install would take) ----

function parseVersion(v) {
  const s = v.trim().replace(/^[=v]+/i, '').replace(/\+.*$/, '')
  const m = /^(\d+(?:\.\d+)*)(.*)$/.exec(s)
  if (!m) return undefined
  const tail = m[2].replace(/^[-.]/, '').toLowerCase()
  const post = /^(post|rev|r)\d*$/.test(tail) // `5.0.0-9` is an npm pre-release
  return { nums: m[1].split('.').map(Number), pre: post ? '' : tail, post }
}

export const isPrerelease = v => parseVersion(v)?.pre !== '' && parseVersion(v) !== undefined

export function compareVersions(a, b) {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) return pa ? 1 : pb ? -1 : a.localeCompare(b)
  const len = Math.max(pa.nums.length, pb.nums.length)
  for (let i = 0; i < len; i++) {
    const d = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0)
    if (d !== 0) return d
  }
  if (pa.pre !== pb.pre) {
    if (pa.pre === '') return 1
    if (pb.pre === '') return -1
    return pa.pre.localeCompare(pb.pre, undefined, { numeric: true })
  }
  if (pa.post !== pb.post) return pa.post ? 1 : -1
  return 0
}

export function newestStable(versions) {
  const stable = versions.filter(v => !isPrerelease(v))
  const pool = stable.length > 0 ? stable : versions
  return pool.length === 0 ? undefined : pool.reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b))
}

function belowNums(v, hi) {
  const p = parseVersion(v)
  if (!p) return false
  const len = Math.max(p.nums.length, hi.length)
  for (let i = 0; i < len; i++) {
    const d = (p.nums[i] ?? 0) - (hi[i] ?? 0)
    if (d !== 0) return d < 0
  }
  return false
}
const between = (lo, hi) => v => compareVersions(v, lo) >= 0 && belowNums(v, hi)
const upperOfCaret = ([maj = 0, min = 0, pat = 0], len) => (maj > 0 || len === 1 ? [maj + 1] : min > 0 || len === 2 ? [0, min + 1] : [0, 0, pat + 1])
const upperOfPessimistic = nums => {
  if (nums.length <= 1) return [(nums[0] ?? 0) + 1]
  const head = nums.slice(0, -1)
  head[head.length - 1] += 1
  return head
}
const upperOfTilde = nums => (nums.length <= 1 ? [(nums[0] ?? 0) + 1] : [nums[0], nums[1] + 1])

function comparator(raw, eco) {
  const c = raw.trim()
  if (c === '' || c === '*' || c === 'x' || c === 'X' || c === 'latest') return () => true
  const m = /^(\^|~=|~|>=|<=|>|<|===|==|=|!=)?\s*v?(\d+(?:\.(?:\d+|[xX*]))*)(.*)$/.exec(c)
  if (!m) return undefined
  const op = m[1] ?? ''
  const partsRaw = m[2].split('.')
  const wild = partsRaw.findIndex(p => /^[xX*]$/.test(p))
  const nums = (wild >= 0 ? partsRaw.slice(0, wild) : partsRaw).map(Number)
  const tail = m[3]
  const base = nums.join('.') + tail
  if (wild >= 0 || (op === '' && !tail && eco === 'npm' && nums.length < 3)) {
    if (nums.length === 0) return () => true
    const hi = [...nums.slice(0, -1), nums[nums.length - 1] + 1]
    const t = between(nums.join('.'), hi)
    return op === '!=' ? v => !t(v) : t
  }
  switch (op) {
    case '^':
      return between(base, upperOfCaret(nums, nums.length))
    case '~':
      return between(base, upperOfTilde(nums))
    case '~=':
      return between(base, upperOfPessimistic(nums))
    case '>=':
      return v => compareVersions(v, base) >= 0
    case '>':
      return v => compareVersions(v, base) > 0
    case '<=':
      return v => compareVersions(v, base) <= 0
    case '<':
      return v => compareVersions(v, base) < 0
    case '!=':
      return v => compareVersions(v, base) !== 0
    default:
      return v => compareVersions(v, base) === 0
  }
}

function rangeTest(range, eco) {
  const tests = []
  for (const alt of range.split('||')) {
    const parts = alt.trim().replace(/(\^|~=|~|>=|<=|>|<|===|==|=|!=)\s+/g, '$1').split(/[\s,]+/).filter(Boolean)
    const ts = []
    for (const p of parts) {
      const t = comparator(p, eco)
      if (!t) return undefined
      ts.push(t)
    }
    tests.push(v => ts.every(t => t(v)))
  }
  return v => tests.some(t => t(v))
}

/** Which published version an install of `requested` would take. */
export function pickVersion(requested, versions, latest, eco, tags = {}) {
  const fallback = latest ?? newestStable(versions)
  if (requested === undefined || requested === '' || requested === 'latest' || requested === '*') {
    return fallback ? { kind: 'latest', version: fallback } : { kind: 'unresolved' }
  }
  const r = requested.trim()
  if (tags[r]) return { kind: 'exact', version: tags[r] }
  const bare = r.replace(/^(===|==|=)\s*/, '')
  const exact =
    versions.find(v => v === bare || v === bare.replace(/^v/, '') || `v${v}` === bare) ??
    (eco === 'pypi' && parseVersion(bare) ? versions.find(v => parseVersion(v) !== undefined && compareVersions(v, bare) === 0) : undefined)
  if (exact) return { kind: 'exact', version: exact }
  if (/^(===|==|=)?\s*v?\d+\.\d+\.\d+([-.+][0-9A-Za-z.-]+)?$/.test(r)) return { kind: 'missing' }
  if (/^(===|==)\s*\S+$/.test(r) && !r.includes('*')) return { kind: 'missing' }
  const test = rangeTest(r, eco)
  const unresolved = fallback ? { kind: 'unresolved', version: fallback } : { kind: 'unresolved' }
  if (!test) return unresolved
  const allowPre = /-|rc|alpha|beta|dev|a\d|b\d/i.test(r)
  const matching = versions.filter(v => test(v) && (allowPre || !isPrerelease(v)))
  if (matching.length === 0) return unresolved
  return { kind: 'range', version: matching.reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b)) }
}

// ---- look-alike names ----

const list = text => text.split(/\s+/).filter(Boolean)
const LISTS = { npm: list(NPM), pypi: list(PYPI) }
const canonical = (name, eco) => (eco === 'pypi' ? normalizePypi(name) : name.toLowerCase())
const CANON = { npm: new Set(LISTS.npm.map(n => canonical(n, 'npm'))), pypi: new Set(LISTS.pypi.map(n => canonical(n, 'pypi'))) }
const ownerOf = (c, eco) => (eco === 'npm' && c.startsWith('@') ? c.split('/')[0] : undefined)

/** Optimal string alignment distance, stopping early past `max`. */
export function editDistance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const d = Array.from({ length: a.length + 1 }, (_, i) => {
    const row = new Array(b.length + 1).fill(0)
    row[0] = i
    return row
  })
  for (let j = 0; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 1)
      d[i][j] = v
      if (v < rowMin) rowMin = v
    }
    if (rowMin > max) return max + 1
  }
  return d[a.length][b.length]
}

/** The popular package `name` looks like: one edit away for 4-7 characters, two for longer names. */
export function lookalikeOf(name, eco) {
  const c = canonical(name, eco)
  if (CANON[eco].has(c)) return undefined
  const owner = ownerOf(c, eco)
  let best
  for (const p of LISTS[eco]) {
    const pc = canonical(p, eco)
    if (pc.length < 4) continue
    if (owner !== undefined && owner === ownerOf(pc, eco)) continue
    const max = pc.length >= 8 ? 2 : 1
    const dist = editDistance(c, pc, max)
    if (dist >= 1 && dist <= max && (!best || dist < best.d)) best = { name: p, d: dist }
  }
  return best?.name
}

/**
 * Whether `name` differs from `twin` the way a typing slip does: two neighbours swapped, a letter repeated, or
 * characters that look the same (l, 1 and i; 0 and o). Those names are asked about however old the package is.
 */
export function isTypingSlip(name, twin) {
  const bones = (s) => s.toLowerCase().replace(/[1i]/g, 'l').replace(/0/g, 'o').replace(/[-_.]/g, '').replace(/(.)\1+/g, '$1')
  const a = name.toLowerCase()
  const b = twin.toLowerCase()
  if (a === b) return false
  if (bones(a) === bones(b)) return true
  if (a.length !== b.length) return false
  let i = 0
  while (a[i] === b[i]) i++
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
}

// ---- registries ----

const obj = v => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : undefined)
const str = v => (typeof v === 'string' ? v : undefined)
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const ms = v => {
  const t = Date.parse(str(v) ?? '')
  return Number.isFinite(t) ? t : undefined
}

export const npmUrl = name => `https://registry.npmjs.org/${name.startsWith('@') ? name.replace('/', '%2f') : encodeURIComponent(name)}`
export const npmDownloadsUrl = name => `https://api.npmjs.org/downloads/point/last-week/${name}`
export const pypiUrl = name => `https://pypi.org/pypi/${encodeURIComponent(normalizePypi(name))}/json`
export const pypiStatsUrl = name => `https://pypistats.org/api/packages/${encodeURIComponent(normalizePypi(name))}/recent`
export const OSV_URL = 'https://api.osv.dev/v1/query'
const REGISTRY_LABEL = { npm: 'npm', pypi: 'PyPI' }

export function npmFacts(packument, downloads) {
  const doc = obj(packument) ?? {}
  const time = obj(doc.time) ?? {}
  const tags = Object.fromEntries(Object.entries(obj(doc['dist-tags']) ?? {}).filter(([, v]) => typeof v === 'string'))
  const versions = {}
  for (const v of Object.keys(obj(doc.versions) ?? {})) {
    const t = ms(time[v])
    versions[v] = t !== undefined ? { time: t } : {}
  }
  const latest = tags.latest ?? newestStable(Object.keys(versions))
  const weekly = num(obj(downloads)?.downloads)
  const created = ms(time.created)
  return {
    ...(created !== undefined ? { createdAt: created } : {}),
    ...(latest ? { latest } : {}),
    versions,
    tags,
    ...(weekly !== undefined ? { weeklyDownloads: weekly, isPopular: weekly >= 25_000 } : {}),
    ...(latest !== undefined && /-security$/.test(latest) ? { isSecurityHolding: true } : {}),
  }
}

export function pypiFacts(json, stats) {
  const doc = obj(json) ?? {}
  const versions = {}
  let created
  for (const [v, files] of Object.entries(obj(doc.releases) ?? {})) {
    if (!Array.isArray(files) || files.length === 0) continue
    let first
    let allYanked = true
    for (const f of files) {
      const fo = obj(f) ?? {}
      const t = ms(fo.upload_time_iso_8601) ?? ms(fo.upload_time)
      if (t !== undefined && (first === undefined || t < first)) first = t
      if (fo.yanked !== true) allYanked = false
    }
    versions[v] = { ...(first !== undefined ? { time: first } : {}), ...(allYanked ? { yanked: true } : {}) }
    if (first !== undefined && (created === undefined || first < created)) created = first
  }
  const latest = str(obj(doc.info)?.version) ?? newestStable(Object.keys(versions))
  const weekly = num(obj(obj(stats)?.data)?.last_week)
  return {
    ...(created !== undefined ? { createdAt: created } : {}),
    ...(latest ? { latest } : {}),
    versions,
    ...(weekly !== undefined ? { weeklyDownloads: weekly, isPopular: weekly >= 25_000 } : {}),
  }
}

const isMalwareId = id => /^MAL-/.test(id)
const hasMalwareCwe = ids => Array.isArray(ids) && ids.includes('CWE-506') // embedded malicious code

/** The lowest stable version in `published` above `version` that passes `ok`. */
const firstAbove = (published, version, ok) => published.filter(p => !isPrerelease(p) && compareVersions(p, version) > 0 && ok(p)).sort(compareVersions)[0]

/** OSV's advisories for one version, aliases folded, each with the first safe version above it. */
export function osvVulns(json, eco, name, version, published = []) {
  const vulns = obj(json)?.vulns
  if (!Array.isArray(vulns)) return []
  const same = n => typeof n === 'string' && (eco === 'pypi' ? normalizePypi(n) === normalizePypi(name) : n.toLowerCase() === name.toLowerCase())
  const seen = new Set()
  const out = []
  for (const v of vulns.map(obj)) {
    const id = str(v?.id)
    if (!v || !id || v.withdrawn !== undefined) continue
    const aliases = Array.isArray(v.aliases) ? v.aliases.filter(a => typeof a === 'string') : []
    if (seen.has(id) || aliases.some(a => seen.has(a))) continue
    seen.add(id)
    aliases.forEach(a => seen.add(a))
    const fixes = []
    const last = []
    for (const a of Array.isArray(v.affected) ? v.affected.map(obj) : []) {
      if (!a || !same(obj(a.package)?.name)) continue
      for (const r of Array.isArray(a.ranges) ? a.ranges : []) {
        for (const ev of Array.isArray(obj(r)?.events) ? obj(r).events : []) {
          const f = str(obj(ev)?.fixed)
          if (f) fixes.push(f)
          const l = str(obj(ev)?.last_affected)
          if (l) last.push(l)
        }
      }
    }
    const fixed =
      fixes.filter(f => compareVersions(f, version) > 0).sort(compareVersions)[0] ??
      (last.length > 0 ? firstAbove(published, version, p => last.every(l => compareVersions(p, l) > 0)) : undefined)
    const malware = [id, ...aliases].some(isMalwareId) || hasMalwareCwe(obj(v.database_specific)?.cwe_ids)
    out.push({ id, ...(fixed ? { fixed } : {}), ...(malware ? { malware } : {}) })
  }
  return out
}

export const pypiVersionUrl = (name, version) => `https://pypi.org/pypi/${encodeURIComponent(normalizePypi(name))}/${encodeURIComponent(version)}/json`
export const NPM_ADVISORIES_URL = 'https://registry.npmjs.org/-/npm/v1/security/advisories/bulk'

/** PyPI's own list for one version. `latest` is the newest version and `latestJson` what PyPI says about it. */
export function pypiVulns(json, name, version, latest, latestJson) {
  const rows = obj(json)?.vulnerabilities
  if (!Array.isArray(rows)) return 'error'
  const idsOf = v => [v.id, ...(Array.isArray(v.aliases) ? v.aliases : [])]
  const later = obj(latestJson)?.vulnerabilities
  const open = Array.isArray(later) ? new Set(later.map(obj).filter(v => v && !v.withdrawn).flatMap(idsOf)) : undefined
  const vulns = rows.map(obj).filter(v => v && !v.withdrawn).map(v => {
    const fixes = Array.isArray(v.fixed_in) ? v.fixed_in : []
    // No fix named, but the newest version no longer has it: that one is safe.
    const cleared = fixes.length === 0 && latest !== undefined && open !== undefined && compareVersions(latest, version) > 0 && !idsOf(v).some(id => open.has(id))
    return { id: v.id, aliases: v.aliases, affected: [{ package: { name }, ranges: [{ events: (cleared ? [latest] : fixes).map(fixed => ({ fixed })) }] }] }
  })
  return osvVulns({ vulns }, 'pypi', name, version)
}

/** npm's own list for one version, from its bulk advisory answer. */
export function npmVulns(json, name, version, published) {
  if (!obj(json)) return 'error'
  const rows = json[name]
  return (Array.isArray(rows) ? rows : []).map(obj).filter(Boolean).map(a => {
    const affected = str(a.vulnerable_versions) ? rangeTest(a.vulnerable_versions, 'npm') : undefined
    const fixed = affected ? firstAbove(published, version, p => !affected(p)) : undefined
    return { id: /GHSA-[\w-]+/.exec(str(a.url) ?? '')?.[0] ?? `npm advisory ${a.id}`, ...(fixed ? { fixed } : {}), ...(hasMalwareCwe(a.cwe) ? { malware: true } : {}) }
  })
}

/** The registry's own list, for when OSV can't be reached (some cloud sessions block it). */
async function registryVulns(spec, version, facts, doc, fetchFn) {
  if (spec.ecosystem === 'pypi') {
    const r = version === facts.latest ? { json: doc } : await fetchJson(fetchFn, pypiVersionUrl(spec.name, version))
    return pypiVulns(r.json, spec.name, version, facts.latest, doc)
  }
  const r = await fetchJson(fetchFn, NPM_ADVISORIES_URL, JSON.stringify({ [spec.name]: [version] }))
  return npmVulns(r.json, spec.name, version, Object.keys(facts.versions))
}

function newestBefore(facts, cutoff) {
  return newestStable(Object.entries(facts.versions).filter(([v, f]) => f.time !== undefined && f.time <= cutoff && !f.yanked && !isPrerelease(v)).map(([v]) => v))
}

/** GET or POST JSON: `{kind:'ok', json}`, `{kind:'missing'}` (404/410) or `{kind:'error', why}`. Never throws. */
export async function fetchJson(fetchFn, url, body) {
  try {
    const r = await fetchFn(url, {
      method: body ? 'POST' : 'GET',
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (r.status === 404 || r.status === 410) return { kind: 'missing' }
    if (!r.ok) return { kind: 'error', why: `the registry answered ${r.status}` }
    return { kind: 'ok', json: await r.json() }
  } catch (err) {
    return { kind: 'error', why: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'timed out' : String(err?.message ?? err).slice(0, 120) }
  }
}

/** Known problems of one version: OSV's, or the registry's own list when OSV can't be reached. */
async function vulnsOf(spec, version, facts, doc, fetchFn) {
  const name = spec.ecosystem === 'pypi' ? normalizePypi(spec.name) : spec.name
  const osv = await fetchJson(fetchFn, OSV_URL, JSON.stringify({ package: { name, ecosystem: spec.ecosystem === 'npm' ? 'npm' : 'PyPI' }, version }))
  return osv.kind === 'ok' ? osvVulns(osv.json, spec.ecosystem, spec.name, version, Object.keys(facts.versions)) : registryVulns(spec, version, facts, doc, fetchFn)
}

/** Looks a package up: `{kind:'found', facts, vulns, check}`, `{kind:'missing'}` or `{kind:'error', why}`. */
export async function lookup(spec, fetchFn = globalThis.fetch) {
  const [doc, extra] =
    spec.ecosystem === 'npm'
      ? await Promise.all([fetchJson(fetchFn, npmUrl(spec.name)), fetchJson(fetchFn, npmDownloadsUrl(spec.name))])
      : await Promise.all([fetchJson(fetchFn, pypiUrl(spec.name)), fetchJson(fetchFn, pypiStatsUrl(spec.name))])
  if (doc.kind !== 'ok') return doc
  const stats = extra.kind === 'ok' ? extra.json : undefined
  const facts = spec.ecosystem === 'npm' ? npmFacts(doc.json, stats) : pypiFacts(doc.json, stats)
  const pick = pickVersion(spec.version, Object.keys(facts.versions), facts.latest, spec.ecosystem, facts.tags)
  const check = version => vulnsOf(spec, version, facts, doc.json, fetchFn)
  const vulns = pick.version && !facts.isSecurityHolding ? await check(pick.version) : undefined
  return { kind: 'found', facts, check, ...(vulns !== undefined ? { vulns } : {}) }
}

// ---- registries of the project's own ----

const PUBLIC = /^https?:\/\/(?:[^/@]*@)?(?:registry\.npmjs\.org|registry\.npmjs\.com|registry\.yarnpkg\.com|pypi\.org|pypi\.python\.org|files\.pythonhosted\.org)(?:[:/]|$)/i
/** Whether a setting's value names an address other than the public registry; `${VAR}` counts, since it is somebody's. */
const isElsewhere = value => (value.match(/(?:https?:\/\/|\$\{)[^\s"'#,}\]]+/g) ?? []).some(u => !PUBLIC.test(u))

/** Where each package manager reads its registries: files in the project folder and the home folder, and variables. */
const OWN_FILES = {
  npm: { project: ['.npmrc', 'bunfig.toml', '.yarnrc.yml', '.yarnrc'], home: ['.npmrc', '.bunfig.toml', '.yarnrc.yml', '.yarnrc'], env: ['npm_config_registry', 'NPM_CONFIG_REGISTRY', 'YARN_NPM_REGISTRY_SERVER'] },
  pypi: { project: ['uv.toml', 'pyproject.toml', 'pip.conf'], home: ['.config/pip/pip.conf', '.pip/pip.conf', 'pip/pip.ini', '.config/uv/uv.toml'], env: ['PIP_INDEX_URL', 'PIP_EXTRA_INDEX_URL', 'UV_INDEX', 'UV_INDEX_URL', 'UV_DEFAULT_INDEX', 'UV_EXTRA_INDEX_URL'] },
}

const indent = line => line.length - line.trimStart().length

/** Whether these settings take this package from somewhere else than the public registry. Read line by line. */
export function hasOwnRegistry(ecosystem, name, settings) {
  const scope = name.startsWith('@') ? name.slice(1, name.indexOf('/')).toLowerCase() : undefined
  let table = '' // the TOML table or the YAML scope the line stands in
  let depth = 0
  let list = false // the lines under a pip setting that goes on
  for (const line of settings.split(/\r?\n/)) {
    if (/^\s*(?:[#;].*)?$/.test(line)) continue
    const head = /^\s*\[+([^\]]+)\]+\s*$/.exec(line)
    if (head) {
      table = head[1].trim().toLowerCase()
      list = false
      continue
    }
    if (list && indent(line) > 0 && !line.includes('=')) {
      if (isElsewhere(line)) return true
      continue
    }
    const [, key = '', value = ''] = /^\s*["']?([^"'\s=:]+(?::registry)?)["']?\s*(?:[=:]|\s(?=["']?https?:))\s*(.*)$/.exec(line) ?? []
    const k = key.toLowerCase().replace(/^@/, '')
    if (ecosystem === 'pypi') {
      list = k === 'index-url' || k === 'extra-index-url'
      if (list && isElsewhere(value)) return true
      if (k === 'url' && /^(?:index|tool\.(?:uv\.index|poetry\.source|pdm\.source))$/.test(table) && isElsewhere(value)) return true
      continue
    }
    // .yarnrc.yml: npmScopes, then a scope, then its settings.
    if (value === '' && indent(line) > 0) {
      table = `scope ${k}`
      depth = indent(line)
      continue
    }
    if (table.startsWith('scope ') && indent(line) <= depth) table = ''
    const isMine = k === 'registry' || (scope !== undefined && (k === `${scope}:registry` || (k === scope && table === 'install.scopes') || (k === 'npmregistryserver' && table === `scope ${scope}`))) || (k === 'npmregistryserver' && indent(line) === 0)
    if (isMine && isElsewhere(value)) return true
  }
  return false
}

/** The same for a package the public registry doesn't know: a private one isn't made up. */
function isOwn(spec, cwd) {
  const where = OWN_FILES[spec.ecosystem]
  const files = where.home.map(f => path.join(os.homedir(), f))
  for (let dir = path.resolve(cwd ?? '.'); ; dir = path.dirname(dir)) {
    files.push(...where.project.map(f => path.join(dir, f)))
    if (dir === path.dirname(dir)) break
  }
  const read = f => {
    try {
      return fs.readFileSync(f, 'utf8')
    } catch {
      return ''
    }
  }
  const key = spec.ecosystem === 'pypi' ? 'index-url' : 'registry'
  return [...files.map(read), ...where.env.map(name => `${key} = ${process.env[name] ?? ''}`)].some(text => hasOwnRegistry(spec.ecosystem, spec.name, text))
}

// ---- the rules ----

function ago(then, now) {
  const days = Math.floor((now - then) / DAY)
  if (days <= 0) {
    const hours = Math.max(1, Math.floor((now - then) / 3_600_000))
    return hours === 1 ? 'an hour ago' : `${hours} hours ago`
  }
  return days === 1 ? 'yesterday' : `${days} days ago`
}

const label = (spec, version) => (version ? `${spec.name}@${version}` : spec.name)

/**
 * Whether a package has a history a look-alike rarely has: first published two years ago or more, with releases on at
 * least four days spread over a year. The registry sets those dates, so unlike a description or a repository
 * link they can't be made up. Releases younger than `minAgeDays` don't count.
 */
export function isEstablished(facts, now = Date.now(), minAgeDays = CONFIG.minAgeDays) {
  const times = Object.values(facts.versions)
    .flatMap(v => (v.time !== undefined && v.time <= now - minAgeDays * DAY ? [v.time] : []))
    .sort((a, b) => a - b)
  const first = times[0]
  const last = times[times.length - 1]
  if (first === undefined || last === undefined) return false
  return now - first >= 2 * YEAR && last - first >= YEAR && new Set(times.map(t => Math.floor(t / DAY))).size >= 4
}

/** Splits advisories: malware, those a published version fixes, and those nothing out yet fixes. */
export function sortVulns(vulns, versions) {
  const stable = Object.keys(versions).filter(v => !versions[v].yanked && !isPrerelease(v))
  const isOut = f => stable.length === 0 || stable.some(v => compareVersions(v, f) >= 0)
  const malware = vulns.filter(v => v.malware)
  const rest = vulns.filter(v => !v.malware)
  return { malware, fixable: rest.filter(v => v.fixed && isOut(v.fixed)), open: rest.filter(v => !v.fixed || !isOut(v.fixed)).map(({ id }) => ({ id })) }
}

/** One package's verdict: `denies` stop the install, `asks` put it to the user, `tells` reach the agent where the host allows it, `notes` go to stderr. */
export function judge(spec, found, now = Date.now(), cfg = CONFIG) {
  const where = REGISTRY_LABEL[spec.ecosystem]
  const out = { spec, denies: [], asks: [], tells: [], notes: [] } // plus `tooNew`, the version, when its age is the only thing to ask about
  if (spec.source === 'unparsed') {
    out.denies.push(`I can't read this package name ('${spec.raw}'): the shell would fill it in. Write the package name out literally so it can be checked.`)
    return out
  }
  if (spec.source !== 'registry') {
    out.notes.push(`${spec.raw} was not checked (not from the public ${where} registry).`)
    return out
  }
  if (!found || found.kind === 'error') {
    out.tells.push(`couldn't reach ${where} to check ${spec.name} (${found?.why ?? 'no answer'}), so it was let through unchecked`)
    return out
  }
  if (found.kind === 'missing') {
    out.denies.push(
      `${spec.name} doesn't exist on ${where}. The name may be made up (attackers register names that AI tools invent). Check the spelling or find the real package; if it's private, the user can install it themselves.`,
    )
    return out
  }
  const { facts } = found
  if (facts.isSecurityHolding) {
    out.denies.push(`npm took ${spec.name} down for security reasons (it held malware). Don't install it.`)
    return out
  }
  const pick = pickVersion(spec.version, Object.keys(facts.versions), facts.latest, spec.ecosystem, facts.tags)
  if (pick.kind === 'missing') {
    out.denies.push(`${spec.name} has no version ${spec.version} on ${where}. The version may be made up.`)
    return out
  }
  const version = pick.version
  const vf = version ? facts.versions[version] : undefined
  if (Array.isArray(found.vulns) && found.vulns.length > 0 && version) {
    const { malware, fixable, open } = sortVulns(found.vulns, facts.versions)
    const ids = list => list.slice(0, 3).map(v => (v.fixed ? `${v.id} (fixed in ${v.fixed})` : v.id)).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '')
    if (malware.length > 0) out.denies.push(`${label(spec, version)} is known malware: ${ids(malware)}. Don't install it.`)
    else if (fixable.length > 0) {
      const fix = fixable.map(v => v.fixed).sort(compareVersions).pop()
      out.denies.push(`${label(spec, version)} has known security problems: ${ids(fixable)}. Install ${spec.name}@${fix} or later instead.`)
    } else out.tells.push(`${label(spec, version)} has ${open.length === 1 ? 'a known security problem' : 'known security problems'} with no fixed version out yet: ${ids(open)}`)
  } else if (found.vulns === 'error') {
    out.tells.push(`couldn't check ${label(spec, version)} for known security problems (neither OSV nor ${where} answered)`)
  }
  const minAge = cfg.minAgeDays * DAY
  if (cfg.minAgeDays > 0) {
    if (facts.createdAt !== undefined && now - facts.createdAt < minAge) {
      out.asks.push(`${spec.name} was first published ${ago(facts.createdAt, now)} (under ${cfg.minAgeDays} days). Brand-new packages are a common way to slip in malware.`)
    } else if (vf?.time !== undefined && now - vf.time < minAge) {
      const older = newestBefore(facts, now - minAge)
      out.asks.push(
        `${label(spec, version)} came out ${ago(vf.time, now)} (under ${cfg.minAgeDays} days, so a bad release may not have been caught yet).` +
          (older ? ` The newest version older than that is ${older}: ${spec.name}@${older}.` : ''),
      )
      out.tooNew = version
    }
  }
  if (facts.isPopular !== true) {
    const twin = lookalikeOf(spec.name, spec.ecosystem)
    // Download counts can be out of reach (some cloud sessions block those sites), so a long history counts too.
    const littleUsed = facts.weeklyDownloads !== undefined && facts.weeklyDownloads < cfg.minWeeklyDownloads
    const known = twin && !littleUsed && !isTypingSlip(spec.name, twin) && isEstablished(facts, now, cfg.minAgeDays)
    if (twin && !known) out.asks.push(`${spec.name} looks like a misspelling of the popular package ${twin}, and nothing shows it is well established itself. Did you mean ${twin}?`)
  }
  if (facts.weeklyDownloads !== undefined && facts.weeklyDownloads < cfg.minWeeklyDownloads) {
    out.notes.push(`${spec.name} is little used (${facts.weeklyDownloads} downloads last week)`)
  }
  if (out.asks.length !== 1 || out.denies.length > 0) delete out.tooNew
  if (vf?.yanked) out.notes.push(`${label(spec, version)} was withdrawn (yanked) by its author`)
  return out
}

/** The argument that installs `version` instead: `react@19.1.0`, `uvicorn[standard]==0.30.1`, `vite@6.1.0` for `npm create vite`. */
export function pinned(spec, version) {
  if (spec.ecosystem === 'pypi') return `${/^[A-Za-z0-9._-]+(\s*\[[^\]]*\])?/.exec(spec.raw)?.[0].trim() ?? spec.name}==${version}`
  if (/@npm:/.test(spec.raw)) return `${spec.raw.split('@npm:')[0]}@npm:${spec.name}@${version}`
  return `${spec.raw.replace(/(.)@[^@/]*$/, '$1')}@${version}`
}

/**
 * The version to install instead of one that is only too new: the newest that is old enough, fits the range asked for
 * and passes the security check, as `{version}`; `{unsafe}` when that one has a known hole, whatever the command named.
 * Undefined when the command names an exact version, or no older one will do.
 */
export async function olderVersion(verdict, found, now = Date.now(), cfg = CONFIG) {
  const { spec, tooNew } = verdict
  if (!tooNew || !found?.check) return undefined
  const { facts } = found
  const kind = pickVersion(spec.version, Object.keys(facts.versions), facts.latest, spec.ecosystem, facts.tags).kind
  const fits = kind === 'range' ? rangeTest(spec.version, spec.ecosystem) : () => true
  const older = Object.keys(facts.versions)
    .filter(v => {
      const f = facts.versions[v]
      return f.time !== undefined && now - f.time >= cfg.minAgeDays * DAY && !f.yanked && !isPrerelease(v) && compareVersions(v, tooNew) < 0 && fits(v)
    })
    .sort(compareVersions)
    .pop()
  if (older === undefined) return undefined
  const vulns = await found.check(older)
  if (!Array.isArray(vulns)) return undefined
  const { malware, fixable } = sortVulns(vulns, facts.versions)
  if (malware.length + fixable.length > 0) return { unsafe: older }
  return kind === 'latest' || kind === 'range' ? { version: older } : undefined
}

/** The hook: PreToolUse input -> decision. `fetchFn`, `now` and `host` are for tests. */
export async function decide(input, { fetchFn = globalThis.fetch, now = Date.now(), host = HOST } = {}) {
  const call = shellCall(input)
  if (!call) return ALLOW
  const { command, cwd } = call
  if (!/\b(npm|npx|bunx?|pnpm|pnpx|yarn|pip\d*(\.\d+)?|pipx|python\d*(\.\d+)?|py|uvx?)\b/i.test(command)) return ALLOW
  const specs = parseInstalls(command, cwd).slice(0, 20)
  if (specs.length === 0) return ALLOW
  const verdicts = await Promise.all(
    specs.map(async s => {
      const found = s.source === 'registry' ? await lookup(s, fetchFn) : undefined
      if (found?.kind === 'missing' && isOwn(s, cwd)) return judge({ ...s, source: 'other-registry' }, undefined, now)
      const v = judge(s, found, now)
      const older = await olderVersion(v, found, now)
      if (older?.unsafe) return { ...v, asks: v.asks.map(a => a.replace(/ The newest version older than that is .*$/, ` The one before it, ${older.unsafe}, has a known security problem, so don't go back to it.`)) }
      return older && host === 'claude' ? { ...v, asks: [], swap: `${label(s, v.tooNew)} came out ${ago(found.facts.versions[v.tooNew].time, now)}, too recently to be trusted. Install ${pinned(s, older.version)} instead.` } : v
    }),
  )
  const tells = verdicts.flatMap(v => v.tells)
  for (const n of [...tells, ...verdicts.flatMap(v => v.notes)]) log(GUARD, n)
  const denies = verdicts.flatMap(v => v.denies)
  const asks = verdicts.flatMap(v => v.asks)
  const swaps = verdicts.flatMap(v => (v.swap ? [v.swap] : []))
  if (denies.length === 0 && swaps.length > 0) {
    return {
      decision: 'deny',
      reason: [
        `package-bouncer held this install back: a version under ${CONFIG.minAgeDays} days old may be a bad release nobody has caught yet.`,
        ...[...swaps, ...asks].map(d => `- ${d}`),
        'Run the install again with the older version. If the user asked for the newest one, or the work needs it, ask them first.',
      ].join('\n'),
    }
  }
  if (denies.length > 0) {
    return {
      decision: 'deny',
      reason: ['package-bouncer stopped this install:', ...[...denies, ...swaps, ...asks].map(d => `- ${d}`), "Nothing in that command ran. Go on with what doesn't need it and tell the user this in plain words. If they still want it, they can run the install themselves."].join('\n'),
    }
  }
  if (asks.length > 0) {
    return { decision: 'ask', reason: ['package-bouncer: check this install before it runs:', ...asks.map(a => `- ${a}`)].join('\n') }
  }
  return tells.length > 0 ? { ...ALLOW, note: ['package-bouncer let this install run, with a note:', ...tells.map(t => `- ${t}`), 'Pass this on to the user in a line.'].join('\n') } : ALLOW
}

if (isMain(import.meta.url)) await runHook(GUARD, input => decide(input), { pass: ALLOW })
