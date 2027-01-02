// Pure loop-detection logic for loop-breaker: no engine calls, so every rule is unit-testable.

/** Commands that check work: a pass after a fail of the same one is real progress. */
export const CHECK_CMD =
  /\b(test|tests|vitest|jest|pytest|tsc|typecheck|lint|clippy|build|cargo\s+(test|check|build)|go\s+(test|vet|build)|playwright|bun\s+(run|test)|bunx|make)\b/i

export type SignalKind = 'command' | 'error' | 'revert' | 'flap'
/**
 * `key` names the thing that repeats: the ladder is climbed per key, so separate snags don't add up to a stop.
 * `cap` is the highest rung this signal may take the ladder to, when it isn't proof of a loop: 1 a note, 2 a second opinion.
 */
export type Signal = { kind: SignalKind; what: string; count: number; key?: string; cap?: 1 | 2; error?: string }
export type Outcome = 'pass' | 'fail'
export type Failure = { cmd: string; error: string }

export type LoopState = {
  /** 0 = never triggered; 1 note given; 2 second opinion given; 3 stopped. */
  level: number
  /** The same, per thing that repeats (Signal.key). */
  rungs: Record<string, number>
  /** The model step the ladder last moved in: it moves at most one rung per step. */
  escalatedStep?: number
  /** Per command, its failures in a row with nothing changed in between. */
  cmdFails: Record<string, number>
  /** Per command, its failures in a row that looked the same, changes in between or not. */
  cmdTries: Record<string, number>
  /** Per command, how many changes (CommandRun.changes) there had been at its last failure. */
  cmdAt: Record<string, number>
  /** Per command, the model step its last counted failure happened in. */
  cmdStep: Record<string, number>
  /** Per command, how its last failure looked (failureShape): a different failure is a fresh count. */
  cmdLast: Record<string, string>
  errSigs: Record<string, { count: number; cmds: string[]; step?: number; at: number }>
  files: Record<string, string[]>
  tests: Record<string, { last: Outcome; flips: number; at: number }>
  failedChecks: Record<string, true>
  failures: Failure[]
  touched: string[]
  task: string
}

export const newLoop = (task = ''): LoopState => ({
  level: 0,
  rungs: {},
  cmdFails: {},
  cmdTries: {},
  cmdAt: {},
  cmdStep: {},
  cmdLast: {},
  errSigs: {},
  files: {},
  tests: {},
  failedChecks: {},
  failures: [],
  touched: [],
  task,
})

/** Counters back to zero (the task and files touched are kept for a later evidence pack). */
export const resetCounters = (s: LoopState): LoopState => ({ ...newLoop(s.task), touched: s.touched })

/** One spelling per command: whitespace collapsed, output plumbing (`2>&1`, `| tail -5`) dropped. */
export function normCommand(cmd: string): string {
  return cmd
    .replace(/\s+/g, ' ')
    .replace(/\s*\d?>&\d/g, '')
    .replace(/\s*\|\s*(tail|head|less|more|cat|Select-Object)\b[^|;&]*$/i, '')
    .replace(/["']/g, '"')
    .trim()
}

/**
 * A command as the shell reads it: no here-document bodies, and quoted text blanked when it holds more than a name.
 * What `ssh host '…'` and `bash -c "…"` are given is a command itself and is kept.
 */
const bare = (cmd: string): string =>
  cmd
    .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$)/g, '<<$2$3\n')
    .replace(/"(?:[^"\\]|\\[\s\S])*"|'[^']*'/g, (quoted, at: number, all: string) => {
      const before = all.slice(0, at).split(/[;&|\n]/).pop() ?? ''
      if (/(?:^|\s)ssh\s|\b(?:ba|z)?sh\s+-\w*c\s*$/.test(before)) return `;${bare(quoted.slice(1, -1))};`
      return /[\s|;&<>()]/.test(quoted) ? '""' : quoted
    })

const READS = /^(?:(?:if|while|until|do|then|else|time|sudo|!|\w+=\S*)\s+)*(?:grep|egrep|rg|cat|bat|sed|awk|head|tail|less|more|ls|find|fd|wc|sort|uniq|cut|diff|jq|echo|printf|cd|pgrep|ps|sleep|git|gh|Get-Content|Select-String)\b/

/** Whether a command runs a check itself. Reading the log of earlier runs, or a file under tests/, does not. */
export const runsCheck = (cmd: string): boolean => bare(cmd).split(/[;&|\n(){}]+/).some(part => CHECK_CMD.test(part) && !READS.test(part.trim()))

/** Whether a command does something, and isn't only a look at files, processes or the history. */
export const isWork = (cmd: string): boolean =>
  mayChange(cmd) || bare(cmd).split(/[;&|\n(){}]+/).some(part => {
    const p = part.trim()
    return p !== '' && (/^(?:git|gh)\b/.test(p) ? !/^(?:git(?:\s+-C\s+\S+)?\s+(?:status|log|diff|show|branch|remote|rev-parse|ls-files|blame|describe|fetch)|gh\s+\w+\s+(?:view|list|status|diff|checks))\b/.test(p) : !READS.test(p) && !/^(?:export|set|true|test|\[|which|type|pwd|mkdir|curl|wget|ping|nc)\b/.test(p))
  })

/** One command that runs something many times over: a measurement, so the same result again is no proof of a loop. */
const BATCH = /(?:^|\s)-{1,2}(?:count|repeat|repeat-each|rerun-each|runs|iterations|stress)[= ]\d{2,}|\bseq\s+(?:1\s+)?\d{2,}|\{1\.\.\d{2,}\}/

const CHANGES = [
  // a program that changes files, packages, the checkout or what is running
  /(?:^|[;&|\n(]|\b(?:sudo|do|then|xargs)\b)\s*(?:\w+=\S*\s+)*(?:mv|cp|rm|ln|chmod|patch|kill|pkill|killall|systemctl|service|pg_ctl|kubectl\s+(?:apply|delete|rollout|scale)|sed\s+(?:-\w+\s+)*-i|perl\s+-\w*i|git\s+(?:-C\s+\S+\s+)?(?:apply|am|checkout|switch|restore|reset|stash|merge|rebase|pull|cherry-pick|revert)|docker\s+(?:compose\s+)?(?:up|down|run|start|stop|restart|build|rm)|(?:npm|pnpm|yarn|bun|pip3?|uv|cargo|go|gem|brew|apt|apt-get)\s+(?:pip\s+)?(?:i|ci|install|add|remove|uninstall|update|upgrade|sync|get))\b/,
  // a redirect or tee into a file that isn't a log
  /(?:^|[^-=<>\d&])(?:1?>{1,2}|\|\s*tee\s+(?:-a\s+)?)\s*(?!&|\/dev\/|\/tmp\/|\S*\.(?:log|out|txt)\b)[\w$.~/{"'-]/,
]
/** A script given on the command line that writes files. */
const SCRIPT_WRITES = /\.write(?:_text|_bytes|lines)?\(|\b(?:writeFile|appendFile|writeFileSync|Set-Content|Out-File)\b/

/** Whether a command may have changed what the next attempt runs into. */
export const mayChange = (cmd: string): boolean => SCRIPT_WRITES.test(cmd) || CHANGES.some(re => re.test(bare(cmd)))

const ERROR_LINE = /\b(error|failed|failure|exception|traceback|cannot|can't|not found|no such|fatal|panic|denied|undefined|refused|timed? ?out)\b/i

/** The first error-looking line with paths, hex, numbers and quotes stripped, so the same error matches across commands. */
export function errorSignature(output: string): string {
  const line = output
    .split(/\r?\n/)
    .map(l => l.trim())
    .find(l => l.length > 0 && ERROR_LINE.test(l) && !/^exit code \d+$/i.test(l))
  if (!line) return ''
  return line
    .replace(/[A-Za-z]:[\\/][^\s:'"`)]*/g, '<path>')
    .replace(/(?:\.{0,2}\/)?(?:[\w.@-]+\/)+[\w.@-]+/g, '<path>')
    .replace(/0x[0-9a-f]+/gi, '<hex>')
    .replace(/\b[0-9a-f]{7,}\b/gi, '<hex>')
    .replace(/\d+/g, '<n>')
    .replace(/["'`][^"'`]{0,80}["'`]/g, '<q>')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .slice(0, 160)
}

/** The error line a person or model would read, cut short (numbers and paths kept). */
export function errorLine(output: string): string {
  const line = output
    .split(/\r?\n/)
    .map(l => l.trim())
    .find(l => l.length > 0 && ERROR_LINE.test(l) && !/^exit code \d+$/i.test(l))
  return (line ?? output.trim().split(/\r?\n/)[0] ?? '').slice(0, 240)
}

const TEST_LINES: [RegExp, Outcome][] = [
  [/^\s*\(pass\)\s+(.+?)(?:\s+\[[\d.]+m?s\])?$/, 'pass'],
  [/^\s*\(fail\)\s+(.+?)(?:\s+\[[\d.]+m?s\])?$/, 'fail'],
  [/^\s*[✓✔√]\s+(.+?)(?:\s+\(?[\d.]+\s?m?s\)?)?$/, 'pass'],
  [/^\s*[✗✘×]\s+(.+?)(?:\s+\(?[\d.]+\s?m?s\)?)?$/, 'fail'],
  [/^\s*PASSED\s+(\S+)/, 'pass'],
  [/^\s*FAILED\s+(\S+)/, 'fail'],
  [/^(\S+::\S+)\s+PASSED/, 'pass'],
  [/^(\S+::\S+)\s+FAILED/, 'fail'],
  [/^\s*--- PASS:\s+(\S+)/, 'pass'],
  [/^\s*--- FAIL:\s+(\S+)/, 'fail'],
  [/^\s*ok \d+ - (.+)$/, 'pass'],
  [/^\s*not ok \d+ - (.+)$/, 'fail'],
  [/^test (\S+) \.\.\. ok$/, 'pass'],
  [/^test (\S+) \.\.\. FAILED$/, 'fail'],
]

/** Per-test outcomes read from a test runner's output (bun, jest/vitest, pytest, go, TAP, cargo). */
export function testOutcomes(output: string): Map<string, Outcome> {
  const out = new Map<string, Outcome>()
  for (const raw of output.split(/\r?\n/)) {
    for (const [re, outcome] of TEST_LINES) {
      const m = re.exec(raw)
      if (m?.[1]) {
        out.set(m[1].trim(), outcome)
        break
      }
    }
  }
  return out
}

/** FNV-1a over the text plus its length: enough to tell file versions apart. */
export function hashText(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `${(h >>> 0).toString(16)}:${text.length}`
}

const cap = <T>(xs: T[], n: number): T[] => (xs.length > n ? xs.slice(-n) : xs)

/** "3 passed, 1 failed", however a runner words it. Runs of one thing that end in other tallies are results, not repeats. */
const tally = (output: string): string => (output.match(/\b\d+ (?:pass(?:ed)?|fail(?:ed|ures?)?|errors?|ok)\b/gi) ?? []).join(' ').toLowerCase()

/** How a failure looks: its error signature, the tests that failed and the tally, other numbers and paths aside. */
export function failureShape(output: string): string {
  const failing = [...testOutcomes(output)].filter(([, o]) => o === 'fail').map(([name]) => name).sort()
  return `${errorSignature(output)}|${failing.join('|')}|${hashText(tally(output))}`
}

/**
 * `step` numbers the model request the run belongs to. A repeat only counts once the model has seen the
 * earlier failure, so failures inside one step (parallel calls, or several commands one script ran) count
 * as one. Without it every run counts.
 * `changes` is how many changes (edits, shell commands that write) there have been so far. A failure after a
 * change is a new attempt and not a repeat.
 */
export type CommandRun = { cmd: string; isOk: boolean; output: string; step?: number; changes?: number }
/** `isChange`: the edit left the file with content it has not had before. */
export type Observed = { state: LoopState; signals: Signal[]; isProgress: boolean; isChange?: boolean }

/** One Bash/PowerShell run: counts the same failing command, the same error across commands, and test flips. */
export function observeCommand(s0: LoopState, run: CommandRun, repeats: number): Observed {
  const cmd = normCommand(run.cmd)
  const isCheck = runsCheck(run.cmd)
  const at = run.changes ?? 0
  const top = BATCH.test(run.cmd) ? { cap: 2 as const } : {}
  const isNewStepFor = (step: number | undefined) => run.step === undefined || step !== run.step
  let s: LoopState = { ...s0 }
  const signals: Signal[] = []

  if (run.isOk && isCheck && s.failedChecks[cmd]) {
    // Real progress: a check that failed now passes, so every counter starts again.
    s = resetCounters(s)
    return { state: s, signals, isProgress: true }
  }

  if (!run.isOk) {
    // The same command failing the same way is a loop; failing differently (another error, other tests
    // failing) is the normal fix-and-rerun cycle, so its count starts again. So does a change in between, but
    // many attempts that all end the same way are worth a note and a second opinion (never a stop).
    const shape = failureShape(run.output)
    const prevShape = s.cmdLast[cmd]
    const isNewStep = isNewStepFor(s.cmdStep[cmd])
    const isSame = prevShape === undefined || prevShape === shape
    const next = (count = 0) => (!isNewStep ? Math.max(count, 1) : isSame ? count + 1 : 1)
    const n = isNewStep && (s.cmdAt[cmd] ?? at) !== at ? 1 : next(s.cmdFails[cmd])
    const tries = next(s.cmdTries[cmd])
    s.cmdFails = { ...s.cmdFails, [cmd]: n }
    s.cmdTries = { ...s.cmdTries, [cmd]: tries }
    s.cmdAt = { ...s.cmdAt, [cmd]: at }
    s.cmdLast = { ...s.cmdLast, [cmd]: shape }
    if (run.step !== undefined) s.cmdStep = { ...s.cmdStep, [cmd]: run.step }
    if (isCheck) s.failedChecks = { ...s.failedChecks, [cmd]: true }
    s.failures = cap([...s.failures, { cmd: run.cmd.slice(0, 300), error: errorLine(run.output) }], 8)
    const error = errorLine(run.output).slice(0, 160)
    if (isNewStep && n >= repeats) signals.push({ kind: 'command', what: cmd.slice(0, 80), count: n, key: `command ${cmd}`, error, ...top })
    else if (isNewStep && tries >= repeats * 2) signals.push({ kind: 'command', what: cmd.slice(0, 80), count: tries, key: `tries ${cmd}`, cap: 2, error })

    const sig = errorSignature(run.output)
    if (sig) {
      const old = s.errSigs[sig]
      const prev = old && (old.at === at || !isNewStepFor(old.step)) ? old : { count: 0, cmds: [], step: undefined }
      const isNewErrorStep = isNewStepFor(prev.step)
      const entry = {
        count: prev.count + (isNewErrorStep ? 1 : 0),
        cmds: prev.cmds.includes(cmd) ? prev.cmds : cap([...prev.cmds, cmd], 10),
        ...(run.step !== undefined ? { step: run.step } : {}),
        at,
      }
      s.errSigs = { ...s.errSigs, [sig]: entry }
      if (signals.length === 0 && isNewErrorStep && entry.count >= repeats && entry.cmds.length >= 2)
        signals.push({ kind: 'error', what: errorLine(run.output).slice(0, 80), count: entry.count, key: `error ${sig}`, ...top })
    }
  }

  if (isCheck) {
    const tests = { ...s.tests }
    for (const [name, outcome] of testOutcomes(run.output)) {
      // Another result after a change is what the change did. With nothing changed the test is flaky, and running it
      // again is how to find out why: worth one note, never more.
      const prev = tests[name]?.at === at ? tests[name] : undefined
      const flips = prev && prev.last !== outcome ? prev.flips + 1 : (prev?.flips ?? 0)
      tests[name] = { last: outcome, flips, at }
      if (prev && prev.last !== outcome && flips >= 3 && signals.length === 0)
        signals.push({ kind: 'flap', what: name.slice(0, 80), count: flips, key: `test ${name}`, cap: 1 })
    }
    s.tests = tests
  }
  return { state: s, signals, isProgress: false }
}

/**
 * A file's content after a successful edit. `before` seeds the history with the version
 * the edit started from. A→B→A (the content returns to any version but the latest) is a signal. Once is worth a
 * note at most: taking a print line out again looks the same. The same edit made a second time is going in circles.
 */
export function observeFile(s0: LoopState, path: string, after: string, before?: string): Observed {
  const hist = [...(s0.files[path] ?? [])]
  if (hist.length === 0 && before !== undefined) hist.push(before)
  const last = hist[hist.length - 1]
  const signals: Signal[] = []
  if (last !== undefined && last !== after && hist.slice(0, -1).includes(after)) {
    const count = hist.filter(h => h === after).length + 1
    const isAgain = hist.some((h, i) => h === last && hist[i + 1] === after)
    signals.push({ kind: 'revert', what: path.replace(/^.*[\\/]/, ''), count, key: `file ${path}`, ...(isAgain ? {} : { cap: 1 as const }) })
  }
  if (last !== after) hist.push(after)
  const touched = s0.touched.includes(path) ? s0.touched : cap([...s0.touched, path], 20)
  return { state: { ...s0, files: { ...s0.files, [path]: cap(hist, 20) }, touched }, signals, isProgress: false, isChange: last !== after && signals.length === 0 }
}

/** The commands that make up what repeats, so that one step can be set aside. Empty for an edit. */
export const parkedCommands = (s: LoopState, sig: Signal): string[] =>
  sig.kind === 'command' ? [sig.key!.slice('command '.length)] : sig.kind === 'error' ? (s.errSigs[sig.key!.slice('error '.length)]?.cmds ?? []) : []

export type Action = 'note' | 'second-opinion' | 'stop' | 'none'

/**
 * The response ladder: first trigger a note, second a second opinion (only when it is on and
 * the loop's own model is known; otherwise straight to the stop), third and later a stop.
 * With `step` (the model request the trigger happened in) it moves at most one rung per step:
 * the model has to see a rung's message before the next rung can be fair. A second trigger in
 * the same step is 'none'. With `sig` the ladder is that signal's own (its key), and its cap is the top.
 */
export function escalate(s: LoopState, canSecondOpinion: boolean, step?: number, sig?: Signal): { state: LoopState; action: Action } {
  if (step !== undefined && s.escalatedStep === step) return { state: s, action: 'none' }
  const key = sig?.key ?? ''
  const at = key === '' ? s.level : (s.rungs[key] ?? 0)
  const level = at === 0 ? 1 : at === 1 && canSecondOpinion ? 2 : 3
  if (level > (sig?.cap ?? 3)) return { state: s, action: 'none' }
  const state = { ...s, ...(step === undefined ? {} : { escalatedStep: step }), level, rungs: { ...s.rungs, [key]: level } }
  return { state, action: level === 1 ? 'note' : level === 2 ? 'second-opinion' : 'stop' }
}

/** What repeated, in plain words. */
export function describe(sig: Signal): string {
  switch (sig.kind) {
    case 'command':
      return `the command "${sig.what}" has failed ${sig.count} times the same way${sig.cap ? '' : ' with nothing changed in between'}`
    case 'error':
      return `the same error came back ${sig.count} times across different commands with nothing changed in between: "${sig.what}"`
    case 'revert':
      return `${sig.what} went back to an earlier version (the same change is being undone and redone)`
    case 'flap':
      return `the test "${sig.what}" flipped between pass and fail ${sig.count} times with nothing changed in between`
  }
}

/** Short form for the band: "<who> retried <what> N times". */
export function bandWhat(sig: Signal): string {
  switch (sig.kind) {
    case 'command':
      return `"${sig.what.slice(0, 50)}"`
    case 'error':
      return 'the same error'
    case 'revert':
      return `an edit to ${sig.what}`
    case 'flap':
      return `the test ${sig.what.slice(0, 40)}`
  }
}

export const NOTE_TAIL =
  'Stop retrying the same thing; write down what you now believe the cause is, then try something different. If it keeps repeating, this step is set aside and you go on with the rest.'

/** For what may well be on purpose: no order to stop, and no stop to threaten with. */
const SOFT_TAIL: Partial<Record<SignalKind, string>> = {
  command: 'Write down what you now believe the cause is and what would prove it, before the next change.',
  revert: 'Fine if that was on purpose (a print line, a check that a test notices). If not, write down what you now believe the cause is before the next edit.',
  flap: 'So it is flaky, and your last change did not fix or break it. Rerunning it to catch the failure is fine; many runs in one command cost less than one run at a time.',
}

export function firstNote(sig: Signal): string {
  if (sig.cap) return `loop-breaker: ${describe(sig)}. ${SOFT_TAIL[sig.kind] ?? ''}`.trim()
  return `loop-breaker: ${describe(sig)}. ${NOTE_TAIL}`
}

/** The evidence pack for the second opinion: the task, the failing commands with their errors, files touched. No history. */
export function evidencePack(s: LoopState, sig: Signal): string {
  const parts = [
    'An AI coding agent is stuck in a loop. You are giving a fresh second opinion; you see none of its conversation.',
    `What repeated: ${describe(sig)}.`,
  ]
  if (s.task.trim()) parts.push(`The task it was given:\n${s.task.trim().slice(0, 1500)}`)
  if (s.failures.length > 0) parts.push(`Recent failing commands and their error lines:\n${s.failures.map(f => `- ${f.cmd}\n  error: ${f.error}`).join('\n')}`)
  if (s.touched.length > 0) parts.push(`Files it edited:\n${s.touched.map(f => `- ${f}`).join('\n')}`)
  parts.push(
    'In under 200 words: what is the most likely real cause, what is the agent probably assuming wrongly, and what single different thing should it try next? Be concrete.',
  )
  return parts.join('\n\n')
}
