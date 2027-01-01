#!/usr/bin/env node
// Builds claude/cloud, the `ystack-cloud` plugin, from the sources in this repo. Nothing in that folder is
// edited by hand except its README.md and icon.png (ops/plugin-icons.py): the skills are copies of skills/, the guards are copies of
// antigravity/plugins/ystack-guards/scripts, test-guard's decisions are copies of its mod's own files, and the hooks
// made for the cloud (the one that finds a skill, and test-guard's) are in claude/tools/cloud/.
//
//   node claude/tools/build-cloud.mjs           # rebuild claude/cloud
//   node claude/tools/build-cloud.mjs --check   # exit 1 when claude/cloud differs from its sources
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { TRIGGERS } from './cloud/triggers.mjs'

export const VERSION = '0.3.8'
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const GUARDS = path.join('antigravity', 'plugins', 'ystack-guards', 'scripts')
const TEST_GUARD = path.join('claude', 'mods', 'test-guard', 'hooks')

// Skills that need only a repo, a shell and Claude: no browser, second model, Windows, desktop app or files that
// outlive the session. They go in library/, which Claude Code doesn't list, so none costs anything until it is used.
// Claude is pointed at the ones in cloud/triggers.mjs; TYPED ones open only with /ystack-cloud:use <name>, because
// they are meant to be started by a person or do nearly the same as one Claude is pointed at.
export const TYPED = [
  'improve-codebase-architecture', 'packs', 'retro', 'teach', 'to-questionnaire', 'to-spec',
  'to-tickets', 'wayfinder', 'writing-for-agents',
]
// Names that are now part of another skill. They only send a person who types one to the right place, so the index
// leaves them out.
export const MERGED = ['diagnosing-bugs', 'grilling']
export const SKILLS = [...Object.keys(TRIGGERS), ...TYPED].sort()
export const SCRIPTS = ['lib', 'popular', 'push-guard', 'package-bouncer', 'verify']
export const MADE_HERE = ['triggers', 'skills', 'test-guard']

// A cloud session starts on a fresh machine, so there are no earlier sessions to read, and a plugin in Anthropic's
// directory may not read chat history. These skills go in without the lines that say to.
export const LEAVE_OUT = {
  'recall/SKILL.md': [
    [/^description: >-\n[\s\S]*?\n---\n/m, `description: >-
  Rebuild where work on something stands from the repo and its notes, check it against the live code, and
  return a short current-state brief. Use for "where did I leave off", "recall my work on X", "catch me
  up", "what was I doing in this repo", "status of X", or at the start of a session that continues earlier
  work.
---
`],
    [/half in git,\nhalf in old conversations, some in a handoff note/, 'some in git,\nsome in pull requests, some in a handoff note'],
    [/3\. \*\*Past agent sessions\.\*\*[\s\S]*?(?=## Check before you trust)/, '\n'],
    [/A transcript records what an agent said/, 'A note records what somebody said'],
    [/, or mark the claim as from the transcript and unverified/, ', or mark the claim as unverified'],
    [/Unverified \(from past sessions only\)/, 'Unverified (from notes only)'],
    [/<the transcripts, notes and commands this came from>/, '<the notes and commands this came from>'],
    [/- Live repo beats notes, and notes beat transcripts, when they disagree\./, '- The live repo beats notes when they disagree.'],
  ],
  'retro/SKILL.md': [
    [/Read the primary sources for the session the user specifies\. This may mean [^.]*\. If the user doesn't specify a session, default to the current one\./, 'Look back over the current session: what was asked, what was tried, and where time went.'],
  ],
}

/** A skill's file as the plugin ships it. Throws when a passage to leave out is no longer there. */
export function shipped(file, body) {
  const cuts = LEAVE_OUT[file]
  if (!cuts) return body
  let text = body.toString('utf8').replace(/\r\n/g, '\n')
  for (const [find, put] of cuts) {
    if (!find.test(text)) throw new Error(`skills/${file} changed: ${find} no longer matches, so update LEAVE_OUT in claude/tools/build-cloud.mjs`)
    text = text.replace(find, () => put)
  }
  return Buffer.from(text)
}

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
    homepage: 'https://github.com/ychampion/ystack/tree/main/claude/cloud',
    icon: './.claude-plugin/icon.png',
    documentationUrl: 'https://github.com/ychampion/ystack/blob/main/claude/cloud/README.md',
    supportUrl: 'https://github.com/ychampion/ystack/issues',
    privacyPolicyUrl: 'https://github.com/ychampion/ystack/blob/main/PRIVACY.md',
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
  for (const s of [...SKILLS, ...MERGED]) {
    const dir = path.join(repo, 'skills', s)
    for (const f of filesUnder(dir)) {
      const name = f.split(path.sep).join('/')
      out.set(`library/${s}/${name}`, shipped(`${s}/${name}`, fs.readFileSync(path.join(dir, f))))
    }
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
    if (f !== 'README.md' && f !== '.claude-plugin/icon.png' && !f.startsWith('.claude-plugin/types/') && !want.has(f)) diffs.push(`left over ${f}`)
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
