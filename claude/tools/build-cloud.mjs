#!/usr/bin/env node
// Builds claude/cloud, the `ystack-cloud` plugin, from the sources in this repo. Nothing in that folder is
// edited by hand except its README.md: the skills are copies of skills/, the guards are copies of
// antigravity/plugins/ystack-guards/scripts.
//
//   node claude/tools/build-cloud.mjs           # rebuild claude/cloud
//   node claude/tools/build-cloud.mjs --check   # exit 1 when claude/cloud differs from its sources
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const VERSION = '0.1.0'
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const GUARDS = path.join('antigravity', 'plugins', 'ystack-guards', 'scripts')

// Skills that need only a repo, a shell and Claude: no browser, second model, Windows, desktop app or files that
// outlive the session. Each one's description is sent with every call, so this list is short on purpose
// (tests/cloud-plugin.test.ts holds the total under 9,000 characters).
export const SKILLS = [
  'agent-writing', 'blast-radius', 'debug-loop', 'dep-upgrade', 'flaky-test', 'grill', 'guardrails', 'migration-plan',
  'perf-loop', 'postmortem', 'pr-proof', 'release-notes', 'repo-map', 'secure-diff', 'tdd', 'threat-model',
]
export const SCRIPTS = ['lib', 'popular', 'push-guard', 'package-bouncer', 'verify']

const hook = script => ({ type: 'command', command: `node "\${CLAUDE_PLUGIN_ROOT}/scripts/${script}.mjs" --host claude`, timeout: 30 })
const json = o => JSON.stringify(o, null, 2) + '\n'

function filesUnder(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? filesUnder(p, base) : [path.relative(base, p)]
  })
}

/** Every generated file: its path inside the plugin (with `/`) and its content. */
export function plan(repo = REPO) {
  const out = new Map()
  out.set('.claude-plugin/plugin.json', Buffer.from(json({
    name: 'ystack-cloud',
    version: VERSION,
    description: `ystack for Claude's cloud sessions, where mods may not load: ${SKILLS.length} engineering skills, and guards that stop pushes carrying keys, repos made public, force-pushes to main, and made-up or brand-new packages. The guards act only in cloud sessions.`,
    author: { name: 'ychampion' },
    license: 'MIT',
    repository: 'https://github.com/ychampion/ystack',
  })))
  out.set('hooks/hooks.json', Buffer.from(json({
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [hook('push-guard'), hook('package-bouncer')] }],
      PostToolUse: [{ matcher: 'Bash|Write|Edit|NotebookEdit', hooks: [hook('verify')] }],
      Stop: [{ hooks: [hook('verify')] }],
    },
  })))
  for (const s of SCRIPTS) out.set(`scripts/${s}.mjs`, fs.readFileSync(path.join(repo, GUARDS, `${s}.mjs`)))
  for (const s of SKILLS) {
    const dir = path.join(repo, 'skills', s)
    for (const f of filesUnder(dir)) out.set(`skills/${s}/${f.split(path.sep).join('/')}`, fs.readFileSync(path.join(dir, f)))
  }
  return out
}

const same = (a, b) => a.toString('latin1').replace(/\r\n/g, '\n') === b.toString('latin1').replace(/\r\n/g, '\n')

/** What differs between the sources and the built folder: missing, changed and left-over files. */
export function differences(repo = REPO) {
  const dst = path.join(repo, 'claude', 'cloud')
  const want = plan(repo)
  const diffs = []
  for (const [f, body] of want) {
    const p = path.join(dst, f)
    if (!fs.existsSync(p)) diffs.push(`missing ${f}`)
    else if (!same(fs.readFileSync(p), body)) diffs.push(`changed ${f}`)
  }
  for (const f of fs.existsSync(dst) ? filesUnder(dst).map(x => x.split(path.sep).join('/')) : []) {
    if (f !== 'README.md' && !f.startsWith('.claude-plugin/types/') && !want.has(f)) diffs.push(`left over ${f}`)
  }
  return diffs
}

export function build(repo = REPO) {
  const dst = path.join(repo, 'claude', 'cloud')
  for (const d of ['skills', 'scripts', 'hooks']) fs.rmSync(path.join(dst, d), { recursive: true, force: true })
  for (const [f, body] of plan(repo)) {
    const p = path.join(dst, f)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, body)
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  if (process.argv.includes('--check')) {
    const d = differences()
    if (d.length > 0) {
      console.error(`claude/cloud is out of date (run: node claude/tools/build-cloud.mjs):\n${d.map(x => `- ${x}`).join('\n')}`)
      process.exit(1)
    }
    console.log('claude/cloud matches its sources')
  } else {
    build()
    console.log(`built claude/cloud: ${SKILLS.length} skills, ${SCRIPTS.length} scripts`)
  }
}
