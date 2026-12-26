// /ystack doctor: settings that look right and do nothing. Each check follows the Claude Code docs (memory, hooks, auto mode).
// Pure: it gets the files and says what is wrong.

type Json = Record<string, unknown>
export type Found = { area: 'rules' | 'hooks' | 'auto mode' | 'settings'; what: string; fix: string }
export type SettingsFile = { path: string; scope: 'user' | 'project' | 'local'; json: Json }

const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const lines = (t: string): string[] => t.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 3)

/** `claude` and `agents` are the instruction files found from the working folder upwards. */
export function checkRules(claude: readonly { path: string; text: string }[], agents: readonly { path: string; text: string }[]): Found[] {
  const out: Found[] = []
  if (claude.length === 0) return out
  for (const a of agents) {
    if (claude.some(c => /^\s*(?:[-*] )?@\S*AGENTS\.md\b/m.test(c.text))) continue
    const mine = new Set(claude.flatMap(c => lines(c.text)))
    const theirs = lines(a.text)
    const only = theirs.filter(l => !mine.has(l))
    if (theirs.length === 0 || only.length === 0) continue
    const isCopy = only.length / theirs.length < 0.5
    out.push({
      area: 'rules',
      what: isCopy ? `${a.path} and your CLAUDE.md are copies that have drifted: ${only.length} line(s) are only in AGENTS.md, and Claude doesn't read them.` : `Claude never reads ${a.path}: a CLAUDE.md in this folder or above it takes its place (${only.length} lines unread).`,
      fix: 'Keep the shared rules in AGENTS.md and put the line "@AGENTS.md" at the top of CLAUDE.md.',
    })
  }
  return out
}

const BLOCKING = new Set(['PreToolUse', 'UserPromptSubmit', 'Stop', 'SubagentStop', 'TaskCompleted', 'TaskCreated', 'TeammateIdle'])

export type HookCommand = { event: string; command: string; file: string; isStrict: boolean }

export const hookCommands = (files: readonly SettingsFile[]): HookCommand[] =>
  files.flatMap(f =>
    Object.entries(obj(f.json.hooks)).flatMap(([event, groups]) =>
      (Array.isArray(groups) ? groups : []).flatMap(g =>
        (Array.isArray(obj(g).hooks) ? (obj(g).hooks as unknown[]) : []).flatMap(h => {
          const { command, onFailure } = obj(h)
          return typeof command === 'string' ? [{ event, command, file: f.path, isStrict: onFailure === 'block' }] : []
        }),
      ),
    ),
  )

/** The script file a hook command runs, when it names one. */
export function scriptOf(command: string, projectDir: string, home: string): string | undefined {
  const m = /(?:^|[\s"'])((?:[A-Za-z]:[\\/]|~[\\/]|\/|\$\{?(?:CLAUDE_PROJECT_DIR|HOME)\}?"?[\\/])[^\s"']+\.(?:sh|py|js|mjs|cjs|ts|ps1|rb))/.exec(command)
  return m?.[1]
    ?.replace('"', '')
    .replace(/^~/, home)
    .replace(/\$\{?CLAUDE_PROJECT_DIR\}?/, projectDir)
    .replace(/\$\{?HOME\}?/, home)
}

/** `text` is the script's source, null when the file isn't there. */
export function checkHook(h: HookCommand, script: string, text: string | null): Found[] {
  if (text === null) return [{ area: 'hooks', what: `The ${h.event} hook in ${h.file} runs ${script}, which doesn't exist. Claude Code goes on as if the hook passed.`, fix: 'Correct the path or remove the hook.' }]
  const isOne = /\bexit 1\b|sys\.exit\(1\)|process\.exit\(1\)/.test(text)
  const canBlock = /\bexit 2\b|sys\.exit\(2\)|process\.exit\(2\)|process\.exitCode = 2|["']?(?:decision|permissionDecision|continue)["']?\s*[:=]/.test(text)
  if (!BLOCKING.has(h.event) || h.isStrict || !isOne || canBlock) return []
  return [{ area: 'hooks', what: `${script} (${h.event}) ends with exit 1, which only shows a warning: it never blocks anything.`, fix: 'Use exit 2 and write the reason to stderr.' }]
}

const LISTS = ['environment', 'allow', 'soft_deny', 'hard_deny'] as const
export const missingDefaults = (autoMode: unknown): string[] => LISTS.filter(k => Array.isArray(obj(autoMode)[k]) && !(obj(autoMode)[k] as unknown[]).includes('$defaults'))

export function checkAuto(files: readonly SettingsFile[]): Found[] {
  const out: Found[] = []
  for (const f of files) {
    if (f.json.autoMode === undefined) continue
    if (f.scope !== 'user') out.push({ area: 'auto mode', what: `${f.path} has an autoMode block. Claude Code ignores it in project settings.`, fix: 'Move it to ~/.claude/settings.json.' })
    else
      for (const k of missingDefaults(f.json.autoMode))
        out.push({ area: 'auto mode', what: `autoMode.${k} has no "$defaults", so your entries replace every built-in ${k} rule.`, fix: 'Tick "Auto mode keeps its built-in rules" in /ystack-setup, or add "$defaults" to the list.' })
  }
  return out
}

export const doctorText = (found: readonly Found[], checked: string): string =>
  found.length === 0 ? `ystack doctor: nothing wrong found. Checked ${checked}.` : [`ystack doctor: ${found.length} thing(s) that don't do what they look like. Checked ${checked}.`, '', ...found.flatMap((f, i) => [`${i + 1}. [${f.area}] ${f.what}`, `   Fix: ${f.fix}`])].join('\n')
