import type { EngineInterface, PluginOptions, Register } from 'claude-code'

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

// A command is never changed here. Auto mode reviews what Claude wrote; a command a hook changed after that
// review is refused or needs the person's yes. One that breaks a rule goes back with the version to send instead.
export const register: Register = (on, options) => {
  const rules = rulesFrom(options)
  let isIdentitySet = false
  let isSaid = false

  on('session.start', async ($, e, next) => {
    isSaid = false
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

    const { command, notes } = corrected(e.command, rules, isIdentitySet)
    if (command !== e.command) return { deny: `iron-rules: not run. The person's house rules: ${notes.join('; ')}. Send this instead:\n${command}` }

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
}
