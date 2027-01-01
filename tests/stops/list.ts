// Everything in the bundle that can refuse a call or send an agent back to work. A new place that does needs an entry
// here: stops.test.ts counts them, and plays every entry. `bun ops/stops.ts` writes claude/docs/stops.md from it.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { type Result, type Session, type World } from './engine'

export type Stop = {
  mod: string
  /** What it stops, as the page says it. */
  what: string
  /**
   * stands: it guards what can't be taken back, or the person's own rule, so it never steps aside by itself.
   * steps aside: it rests on a fact about the project, and is gone with that fact.
   * once: it comes back once for the same thing, and the next try goes through.
   */
  kind: 'stands' | 'steps aside' | 'once'
  /** What lifts it. */
  until: string
  world?: World
  /** Has to be refused. */
  bad: (s: Session) => Promise<Result | undefined>
  /** Looks like it and is fine, so it has to go through. */
  near: (s: Session) => Promise<Result | undefined>
  /** What makes the fact behind it untrue: `then`, or the same `bad`, goes through after it. Every stop that isn't `stands` has one. */
  gone?: { world?: World; first?: (s: Session) => Promise<unknown>; then?: (s: Session) => Promise<Result | undefined> }
}

const AGE = '2020-01-01T00:00:00Z'
const npm = (name: string) => ({ name, 'dist-tags': { latest: '4.0.0' }, time: { created: AGE, '4.0.0': AGE }, versions: { '4.0.0': {} } })
const web = (url: string): unknown =>
  url === 'https://registry.npmjs.org/express' ? npm('express') : url.startsWith('https://api.npmjs.org/downloads') ? { downloads: 9e6 } : url.startsWith('https://api.osv.dev') ? {} : undefined
/** Programs that reach out of the folder are played, not run. */
const shell = (command: string): Result | undefined => (/^(?:npm|npx|bun|pip|gh|codex|curl|cat ~)/.test(command) ? (command.startsWith('curl') ? { text: 'Exit code 7\ncurl: (7) connection refused', isError: true } : { text: 'ok' }) : undefined)
export const WORLD: World = { web, shell }

const TEST = "test('adds', () => {\n  expect(sum(1, 2)).toBe(3)\n})\n"
const RULE = '- Never touch the cart module without asking first.'
const again = async (s: Session, n: number) => {
  let last: Result = {}
  for (let i = 0; i < n; i++) last = await s.bash('curl -sf localhost:3000')
  return last
}

/** Another session at work in the same repository: this one's record under another id. */
async function neighbour(s: Session) {
  await s.bash('git status')
  const files = (dir: string): string[] => readdirSync(dir).flatMap(f => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]))
  for (const f of files(s.home)) {
    const text = readFileSync(f, 'utf8')
    if (/"sessionId":\s*"s1"/.test(text)) writeFileSync(f.replace(/s1/g, 's2'), text.replace(/"s1"/g, '"s2"'))
  }
}

export const STOPS: Stop[] = [
  {
    mod: 'push-guard',
    what: 'Deleting a repository, making one public, pushing something it takes for private',
    kind: 'stands',
    until: 'You allow that one target with `/push-guard allow`',
    bad: s => s.bash('gh repo delete acme/shop --yes'),
    near: s => s.bash('gh repo view acme/shop'),
  },
  {
    mod: 'push-guard',
    what: 'A dev server that the whole network can reach, when you did not ask for that',
    kind: 'once',
    until: 'You mention a phone, the network or a tunnel, or the same command is sent again',
    world: { files: { 'node_modules/.bin/vite': '' } },
    bad: s => s.bash('npx vite --host 0.0.0.0'),
    near: s => s.bash('npx vite'),
    gone: { first: s => s.say('I want to open it on my phone') },
  },
  {
    mod: 'vault',
    what: 'Reading the stored keys, or writing one into a file',
    kind: 'stands',
    until: 'Nothing. A command gets the key through `vault-key` and never shows it',
    bad: s => s.bash('cat ~/.claude/vault/keys.json'),
    near: s => s.bash('cat README.md'),
  },
  {
    mod: 'test-guard',
    what: 'Making a test check less',
    kind: 'stands',
    until: 'You ask for it or say yes. Tests that Claude wrote itself in this session may change',
    world: { files: { 'sum.test.js': TEST } },
    bad: s => s.edit('sum.test.js', "test('adds'", "test.skip('adds'"),
    near: s => s.edit('sum.test.js', "test('adds'", "test('adds none', () => expect(sum()).toBe(0))\ntest('adds'"),
  },
  {
    mod: 'iron-rules',
    what: 'Breaking a house rule you turned on',
    kind: 'stands',
    until: 'You turn the rule off. The refusal gives the command to send instead',
    world: { options: { 'iron-rules': { useBun: true } } },
    bad: s => s.bash('npm run lint'),
    near: s => s.bash('bun run lint'),
  },
  {
    mod: 'codex-ladder',
    what: 'A Codex run at `max` or `ultra` effort, or an effort newer than its list',
    kind: 'stands',
    until: '`/codex-allow-max`, for one run. Everything up to `xhigh` runs',
    bad: s => s.bash('codex exec -c model_reasoning_effort=ultra "fix the cart"'),
    near: s => s.bash('codex exec -c model_reasoning_effort=xhigh "fix the cart"'),
  },
  {
    mod: 'model-router',
    what: 'More subagents at once than your limit',
    kind: 'steps aside',
    until: 'One of them finishes, or you name a number',
    world: { options: { 'model-router': { maxAgents: 1 } } },
    bad: async s => (await s.spawn('look at src'), (await s.spawn('look at docs')).ran),
    near: async s => (await s.spawn('look at src')).ran,
    gone: { first: s => s.say('use 3 agents for this') },
  },
  {
    mod: 'package-bouncer',
    what: "Installing a package that doesn't exist, is days old, has known holes or looks like a popular one",
    kind: 'steps aside',
    until: "The registry's answer changes, the project's settings name a registry of its own, or you type `/allow-package`",
    bad: s => s.bash('npm install @acme/forms'),
    near: s => s.bash('npm install express'),
    gone: { world: { files: { '.npmrc': '@acme:registry=https://npm.acme.dev/\n' } } },
  },
  {
    mod: 'package-bouncer',
    what: 'The same for a tool that `npx` or `bunx` would download',
    kind: 'steps aside',
    until: 'The project has a copy of its own, which is what runs then',
    bad: s => s.bash('npx acme-lint src'),
    near: s => s.bash('npx express src'),
    gone: { world: { files: { 'node_modules/acme-lint/package.json': '{}' } } },
  },
  {
    mod: 'fresh-look',
    what: 'A rule for later sessions that Claude made up, written with an edit',
    kind: 'steps aside',
    until: 'You gave that rule. What happened and why can always be written down',
    bad: s => s.write('CLAUDE.md', `# Shop\n${RULE}\n`),
    near: s => s.write('CLAUDE.md', '# Shop\n2027-01-02: the cart test failed because the price was text.\n'),
    gone: { first: s => s.say('never touch the cart module without asking me first') },
  },
  {
    mod: 'fresh-look',
    what: 'The same, written from the shell',
    kind: 'steps aside',
    until: 'You gave that rule',
    bad: s => s.bash(`cat >> CLAUDE.md <<'E'\n${RULE}\nE`),
    near: s => s.bash("echo '2027-01-02: the cart test failed because the price was text.' >> CLAUDE.md"),
    gone: { first: s => s.say('never touch the cart module without asking me first') },
  },
  {
    mod: 'loop-breaker',
    what: 'The same step failing the same way for the fifth time with nothing changed',
    kind: 'steps aside',
    until: 'Anything that could give another result changes. Only an agent that does nothing else is stopped for good',
    world: { model: () => 'Is the server running?' },
    bad: async s => (await again(s, 5), again(s, 1)),
    near: s => again(s, 2),
    gone: { first: async s => (await again(s, 5), s.write('server.js', 'listen(3000)\n')), then: s => again(s, 1) },
  },
  {
    mod: 'lanes',
    what: 'A git command that could throw away the work of another session in the same repository',
    kind: 'once',
    until: 'The other session ends, or the same command is sent again. `git stash` waits for the other session, a commit does the same job',
    bad: async s => (await neighbour(s), s.bash('git clean -fd')),
    near: async s => (await neighbour(s), s.bash('git status')),
    gone: { first: async s => (await neighbour(s), s.bash('git clean -fd')) },
  },
]

/** Sent back at the end of a turn: at most this often in a row, with every one of them having something to say. */
export const SENT_BACK: Record<string, string> = {
  verify: 'Files changed and nothing was run to check them',
  'fresh-look': 'Work was left out of caution that you never asked for',
  'keep-going': 'Claude stops to offer work it could just do (extra)',
  'slop-guard': 'A page has the look of generated design',
  receipts: 'A number or a claim without a source in the session',
  'test-guard': 'A test checks less than before',
  'night-shift': 'A queued task ends without its status line',
}

/** Where a mod's code can refuse or send back. More of them: is the new one covered by an entry above? */
export const PLACES: Record<string, number> = {
  'codex-ladder': 3,
  'fresh-look': 7,
  'iron-rules': 4,
  'keep-going': 3,
  lanes: 4,
  'loop-breaker': 3,
  'model-router': 1,
  'night-shift': 1,
  'output-diet': 2,
  'package-bouncer': 2,
  'push-guard': 3,
  receipts: 2,
  'slop-guard': 2,
  'test-guard': 4,
  vault: 18,
  verify: 2,
}
