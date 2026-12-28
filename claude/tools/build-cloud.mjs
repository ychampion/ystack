#!/usr/bin/env node
// Builds claude/cloud, the `ystack-cloud` plugin, from the sources in this repo. Nothing in that folder is
// edited by hand except its README.md: the skills are copies of skills/, the guards are copies of
// antigravity/plugins/ystack-guards/scripts, test-guard's decisions are copies of its mod's own files, and the hooks
// made for the cloud (the one that finds a skill, and test-guard's) are in claude/tools/cloud/.
//
//   node claude/tools/build-cloud.mjs           # rebuild claude/cloud
//   node claude/tools/build-cloud.mjs --check   # exit 1 when claude/cloud differs from its sources
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { TRIGGERS } from './cloud/triggers.mjs'

export const VERSION = '0.3.0'
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const GUARDS = path.join('antigravity', 'plugins', 'ystack-guards', 'scripts')
const TEST_GUARD = path.join('claude', 'mods', 'test-guard', 'hooks')

// Skills that need only a repo, a shell and Claude: no browser, second model, Windows, desktop app or files that
// outlive the session. They go in library/, which Claude Code doesn't list, so none costs anything until it is used.
// Claude is pointed at the ones in cloud/triggers.mjs; TYPED ones open only with /ystack-cloud:use <name>, because
// they are meant to be started by a person or do nearly the same as one Claude is pointed at.
export const TYPED = [
  'diagnosing-bugs', 'grilling', 'improve-codebase-architecture', 'retro', 'teach', 'to-questionnaire', 'to-spec',
  'to-tickets', 'wayfinder', 'writing-for-agents',
]
export const SKILLS = [...Object.keys(TRIGGERS), ...TYPED].sort()
export const SCRIPTS = ['lib', 'popular', 'push-guard', 'package-bouncer', 'verify']
export const MADE_HERE = ['triggers', 'skills', 'test-guard']

const hook = script => ({ type: 'command', command: `node "\${CLAUDE_PLUGIN_ROOT}/scripts/${script}.mjs" --host claude`, timeout: 30 })
const skillsHook = { type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/scripts/skills.mjs"', timeout: 10 }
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
    description: `ystack for Claude's cloud sessions, where mods may not load: ${SKILLS.length} engineering skills that cost nothing until one fits your message, and guards that stop pushes carrying keys, repos made public, force-pushes to main, made-up or brand-new packages, and tests deleted, skipped or weakened without your say-so. The guards act only in cloud sessions.`,
    author: { name: 'ychampion' },
    license: 'MIT',
    repository: 'https://github.com/ychampion/ystack',
  })))
  out.set('hooks/hooks.json', Buffer.from(json({
    hooks: {
      UserPromptSubmit: [{ hooks: [skillsHook, hook('test-guard')] }],
      SessionStart: [{ matcher: 'clear|compact', hooks: [skillsHook] }],
      PreToolUse: [
        { matcher: 'Bash', hooks: [hook('push-guard'), hook('package-bouncer'), hook('test-guard')] },
        { matcher: 'Edit|Write|MultiEdit', hooks: [hook('test-guard')] },
        { matcher: 'Read', hooks: [skillsHook] },
      ],
      PostToolUse: [
        { matcher: 'Bash|Write|Edit|NotebookEdit', hooks: [hook('verify')] },
        { matcher: 'Bash|Write|Edit', hooks: [skillsHook] },
      ],
      PostToolUseFailure: [{ matcher: 'Bash', hooks: [hook('verify'), skillsHook] }],
      Stop: [{ hooks: [hook('test-guard'), hook('verify')] }],
    },
  })))
  for (const s of SCRIPTS) out.set(`scripts/${s}.mjs`, fs.readFileSync(path.join(repo, GUARDS, `${s}.mjs`)))
  for (const s of ['guard', 'detect', 'context', 'asked', 'shell']) out.set(`scripts/test-guard/${s}.mjs`, fs.readFileSync(path.join(repo, TEST_GUARD, `${s}.mjs`)))
  for (const s of MADE_HERE) out.set(`scripts/${s}.mjs`, fs.readFileSync(path.join(repo, 'claude', 'tools', 'cloud', `${s}.mjs`)))
  out.set('library/index.md', Buffer.from([
    '# Skills in this plugin', '', 'Each is a folder here: read its SKILL.md and follow it.', '',
    ...Object.entries(TRIGGERS).map(([n, t]) => `- ${n}: ${t.use}`), '',
    'Only when the person asks for one by name:', '', ...TYPED.map(n => `- ${n}`), '',
  ].join('\n')))
  out.set('skills/use/SKILL.md', Buffer.from(USE))
  for (const s of SKILLS) {
    const dir = path.join(repo, 'skills', s)
    for (const f of filesUnder(dir)) out.set(`library/${s}/${f.split(path.sep).join('/')}`, fs.readFileSync(path.join(dir, f)))
  }
  return out
}

const USE = `---
name: use
description: Open one of ystack's skills by name.
argument-hint: "[skill name]"
disable-model-invocation: true
---

The person asked for the ystack skill "$ARGUMENTS".

The skills are folders in \${CLAUDE_PLUGIN_ROOT}/library. Read \${CLAUDE_PLUGIN_ROOT}/library/<name>/SKILL.md for the one
they named (the first word; the rest is what they want done with it) and follow it. If they named none, or no folder
matches, read \${CLAUDE_PLUGIN_ROOT}/library/index.md, show them the list and ask which one.
`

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
  for (const d of ['skills', 'library', 'scripts', 'hooks']) fs.rmSync(path.join(dst, d), { recursive: true, force: true })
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
    console.log(`built claude/cloud: ${SKILLS.length} skills, ${SCRIPTS.length + MADE_HERE.length} scripts`)
  }
}
