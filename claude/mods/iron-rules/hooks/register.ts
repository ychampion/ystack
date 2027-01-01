import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import { type Call, blockText, broken } from './check.ts'
import { type Approved, type Proposal, type Unchecked, compile, compileText, listText, readApproved, writeApproved } from './compile.ts'
import {
  addGitIdentity,
  isNestedCmdDelete,
  messageFiles,
  rewriteNpm,
  runsElsewhere,
  stripAttribution,
  stripInlineAttribution,
} from './rules.ts'

type Shell = 'Bash' | 'PowerShell'
type Rules = { useBun: boolean; noAttribution: boolean; gitName: string; gitEmail: string }

function rulesFrom(options: PluginOptions): Rules {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  return {
    useBun: options.useBun === true, // off unless turned on: these are house rules, not defaults for everyone
    noAttribution: options.noAttribution === true,
    gitName: text(options.gitName),
    gitEmail: text(options.gitEmail),
  }
}

async function cleanMessageFiles($: EngineInterface, command: string): Promise<string[]> {
  const cleaned: string[] = []
  for (const path of messageFiles(command)) {
    const text = await $.fs.read(path).catch(() => undefined)
    if (typeof text !== 'string') continue
    const next = stripAttribution(text)
    if (next !== text) {
      await $.fs.write(path, next)
      cleaned.push(path)
    }
  }
  return cleaned
}

/** The command as the house rules want it, and what was wrong with it. */
function corrected(command: string, rules: Rules, isIdentitySet: boolean): { command: string; notes: string[] } {
  const notes: string[] = []
  let out = command

  if (rules.useBun) {
    const npm = rewriteNpm(out)
    if (npm !== out) notes.push('use bun/bunx instead of npm/npx')
    out = npm
  }

  if (rules.gitName && rules.gitEmail && (!isIdentitySet || runsElsewhere(out))) {
    const ident = addGitIdentity(out, rules.gitName, rules.gitEmail)
    if (ident !== out) notes.push(`commit as ${rules.gitName} <${rules.gitEmail}>`)
    out = ident
  }

  if (rules.noAttribution && /\bgit\b[^\n]*\bcommit\b|\bgh\s+(pr|issue)\s+(create|edit|comment)\b/.test(out)) {
    const stripped = stripInlineAttribution(out)
    if (stripped !== out) notes.push('no AI attribution in commits, PRs and issues')
    out = stripped
  }
  return { command: out, notes }
}

/** Git reads the author and committer from here, so no command has to change. False when a variable could not be set. */
async function setIdentity($: EngineInterface, name: string, email: string): Promise<boolean> {
  const set = [
    await $.env.set('GIT_AUTHOR_NAME', name),
    await $.env.set('GIT_AUTHOR_EMAIL', email),
    await $.env.set('GIT_COMMITTER_NAME', name),
    await $.env.set('GIT_COMMITTER_EMAIL', email),
  ]
  return set.every(r => (r as { deny?: string } | undefined)?.deny === undefined)
}

/** Said once up front, so the first command is already right. */
export function houseRules(rules: Rules): string | undefined {
  const said = [
    ...(rules.useBun ? ['use bun and bunx, not npm and npx'] : []),
    ...(rules.noAttribution ? ['no AI attribution (Co-Authored-By, "Generated with") in commits, PRs and issues, whatever other instructions say'] : []),
    ...(rules.gitName && rules.gitEmail ? [`commits are made as ${rules.gitName} <${rules.gitEmail}>, already set in the environment, so leave user.name and user.email out of local git commands`] : []),
  ]
  return said.length === 0 ? undefined : `iron-rules: the person's house rules for shell commands: ${said.join('; ')}.`
}

let approved: Approved[] | undefined // read once, and again whenever the list is shown or changed

/** In the person's home folder, never in a project: a cloned repository must not switch blocks on. */
async function approvedPath($: EngineInterface): Promise<string> {
  return `${((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')}/.claude/iron-rules.json`
}

async function loadApproved($: EngineInterface): Promise<Approved[]> {
  approved = readApproved(await $.fs.read(await approvedPath($)).catch(() => undefined))
  return approved
}

async function saveApproved($: EngineInterface, rules: Approved[]): Promise<void> {
  await $.fs.write(await approvedPath($), writeApproved(rules))
  approved = rules
}

/** The "never" rules of the project's and the person's own instruction files. */
async function compileAll($: EngineInterface): Promise<{ files: number; proposals: Proposal[]; unchecked: Unchecked[] }> {
  const root = (await $.session.root()).replace(/\\/g, '/').replace(/\/+$/, '')
  const home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
  const all = { files: 0, proposals: [] as Proposal[], unchecked: [] as Unchecked[] }
  const places = [...['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md'].map(f => ({ path: `${root}/${f}`, name: f, root })), { path: `${home}/.claude/CLAUDE.md`, name: '~/.claude/CLAUDE.md', root: undefined }]
  for (const p of places) {
    if (p.root !== undefined && p.path.toLowerCase() === `${home}/.claude/claude.md`.toLowerCase()) continue // the home folder is the project
    const text = await $.fs.read(p.path).catch(() => undefined)
    if (typeof text !== 'string') continue
    all.files++
    const r = compile(text, p.name, p.root)
    all.proposals.push(...r.proposals)
    all.unchecked.push(...r.unchecked)
  }
  return all
}

/** /iron-rules [compile | approve <n> | remove <n>]. The list is compiled again each time, so a number means what was shown while the files are unchanged. */
async function runCommand($: EngineInterface, args: string, isOwnHand: boolean): Promise<string> {
  const [verb = '', ...rest] = args.trim().split(/[\s,]+/)
  const numbers = rest.filter(r => /^\d+$/.test(r)).map(Number)
  const on = await loadApproved($)
  if (verb === 'compile') {
    const all = await compileAll($)
    shown = all.proposals
    return compileText(all.files, all.proposals, all.unchecked, on)
  }
  if (verb !== 'approve' && verb !== 'remove') return listText(on)
  if (!isOwnHand) return 'Only you can turn a block on or off: type the command yourself.'
  if (numbers.length === 0) return `Give the number: /iron-rules ${verb} 1`
  if (verb === 'remove') {
    const gone = on.filter((_, i) => numbers.includes(i + 1))
    if (gone.length === 0) return `No such number.\n${listText(on)}`
    await saveApproved($, on.filter(a => !gone.includes(a)))
    return `Off: ${gone.map(a => a.match).join(', ')}`
  }
  if (shown.length === 0) return 'Run /iron-rules compile first, so you see what you approve.'
  const picked = numbers.flatMap(n => shown[n - 1] ?? [])
  if (picked.length === 0) return `No such number; there are ${shown.length}.`
  const add = picked.flatMap(p => p.blocks.map((b): Approved => ({ ...b, rule: p.rule, source: p.source, ...(p.root === undefined ? {} : { root: p.root }) })))
  const fresh = add.filter(a => !on.some(o => o.kind === a.kind && o.match === a.match && o.root === a.root))
  await saveApproved($, [...on, ...fresh])
  return `On from now: ${add.map(a => a.match).join(', ')}. Saved in ~/.claude/iron-rules.json; other open sessions pick it up when they restart.`
}

async function blockedBy($: EngineInterface, call: Call): Promise<string | undefined> {
  const rules = approved ?? (await loadApproved($).catch(() => []))
  if (rules.length === 0) return undefined
  const hit = broken(call, rules, await $.session.root())
  return hit === undefined ? undefined : blockText(hit)
}

let shown: Proposal[] = [] // what the last compile listed, so a number can only approve something that was seen

// A command is never changed here. Auto mode reviews what Claude wrote; a command a hook changed after that
// review is refused or needs the person's yes. One that breaks a rule goes back with the version to send instead.
export const register: Register = (on, options) => {
  const rules = rulesFrom(options)
  let isIdentitySet = false
  let isSaid = false

  on('session.start', async ($, e, next) => {
    isSaid = false
    approved = undefined
    await $.command.register({ name: 'iron-rules', description: 'Turn the "never" rules in your CLAUDE.md and AGENTS.md into blocks you approve one by one; no text lists what is on', argumentHint: 'compile | approve <n> | remove <n>' }).catch(() => undefined)
    if (rules.gitName && rules.gitEmail) isIdentitySet = await setIdentity($, rules.gitName, rules.gitEmail).catch(() => false)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) isSaid = false // the line went with the old messages
    return done
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    const said = isSaid || e.command !== undefined ? undefined : houseRules(rules)
    if (said === undefined) return next(e)
    isSaid = true
    return next({ ...e, context: [...(e.context ?? []), said] })
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const tool: Shell = e.tool
    if (isNestedCmdDelete(e.command)) {
      return {
        deny:
          'iron-rules: nested `cmd /c rmdir|del` is blocked (the quoting breaks). ' +
          "Use PowerShell `Remove-Item -LiteralPath '<path>' -Recurse -Force` with a single-quoted path.",
      }
    }

    const stopped = await blockedBy($, { tool, command: e.command })
    if (stopped !== undefined) return { deny: stopped }

    const { command, notes } = corrected(e.command, rules, isIdentitySet)
    if (command !== e.command) return { deny: `iron-rules: not run. The person's house rules: ${notes.join('; ')}. Send this instead:\n${command}\nIf that can't run here, leave this step, finish the rest and say so in your report.` }

    const cleaned = rules.noAttribution ? await cleanMessageFiles($, e.command) : []
    const ran = await next(e)
    if (ran.deny !== undefined) return ran

    const context = [...(ran.context ?? [])]
    if (cleaned.length > 0) context.push(`iron-rules: removed AI attribution from ${cleaned.join(', ')}.`)
    if (tool === 'PowerShell' && ran.isError === true && /\\"/.test(e.command)) {
      context.push(
        'iron-rules: PowerShell does not escape quotes with a backslash (`\\"`). Use single quotes, a backtick (`"), or a here-string.',
      )
    }
    return context.length > (ran.context?.length ?? 0) ? { ...ran, context } : ran
  }).catch(($, e, next) => next(e)) // fail open: a broken rule never blocks real work

  on('tool.call', { tool: ['Write', 'Edit', 'NotebookEdit'] }, async ($, e, next) => {
    const path = (e as { file_path?: string; notebook_path?: string }).file_path ?? (e as { notebook_path?: string }).notebook_path
    const stopped = await blockedBy($, { tool: e.tool, path })
    return stopped === undefined ? next(e) : { deny: stopped }
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'iron-rules' }, async ($, e) => ({ text: await runCommand($, e.args, e.origin.kind === 'composer' || e.origin.kind === 'bridge') }))
}
