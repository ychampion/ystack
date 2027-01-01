import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { buildClassifierInput, finalParagraph, isThePersons, looksLikeAsk, looksLikeOffer, parseVerdict, questionText, recentAsks } from '../hooks/nudge.ts'

const OFFERS = [
  'Done with the parser.\n\nWant me to continue with the CLI wiring?',
  'The API layer is in place. Should I go ahead and add the tests?',
  'Shall I update the remaining three call sites?',
  'Would you like me to apply the same fix to the other handlers?',
  'Let me know if you want me to finish the migration for the other tables.',
  "I can also add the missing error handling in auth.ts if you'd like.",
  'Next, I\'ll wire the settings page to the new store.',
  "I'll now move on to the billing module.",
  'The next step is to update the importer to the new schema.',
  "I'll start on the docs unless you'd prefer I stop here.",
  'Do you want me to run the full test suite?',
]

const NOT_OFFERS = [
  'All 42 tests pass. The parser now handles nested quotes; see src/parse.ts.',
  'Fixed. `bun test` shows 12 passing, 0 failing.',
  'Should I use Postgres or SQLite? It changes the schema.\n\nI have built everything that does not depend on this.',
  'I ran the build and it failed on a missing env var: STRIPE_KEY. I need that key to go on.',
  'Let me know if anything is unclear.\n\nThe report is in docs/report.md and the numbers are final.',
  '',
]

test('the pre-filter fires on offers and untaken next steps', async () => {
  for (const m of OFFERS) expect([m, looksLikeOffer(m)]).toEqual([m, true])
})

test('the pre-filter stays quiet on reports, real questions and blockers', async () => {
  for (const m of NOT_OFFERS) expect([m, looksLikeOffer(m)]).toEqual([m, false])
})

test('only the final paragraph counts', async () => {
  expect(finalParagraph('a\n\nb\n\n  \n\nc  ')).toBe('c')
  expect(looksLikeOffer('Want me to do X? I did it anyway.\n\nAll done: tests pass.')).toBe(false)
})

test('the classifier input tags both texts as data and clips them', async () => {
  const input = buildClassifierInput('Build the export feature', 'Want me to add CSV too?')
  expect(input).toContain('<request>\nBuild the export feature\n</request>')
  expect(input).toContain('<final_message>\nWant me to add CSV too?\n</final_message>')
  expect(buildClassifierInput('', 'x')).toContain('(not available)')
  const long = buildClassifierInput('a'.repeat(5000), 'z'.repeat(5000) + 'END')
  expect(long.length).toBeLessThan(6000)
  expect(long).toContain('END') // the end of the final message is what matters
})

test('only a clear CONTINUE continues', async () => {
  expect(parseVerdict('CONTINUE')).toBe('CONTINUE')
  expect(parseVerdict(' continue.')).toBe('CONTINUE')
  expect(parseVerdict('OK')).toBe('OK')
  expect(parseVerdict('')).toBe('OK')
  expect(parseVerdict('I would say continue')).toBe('OK')
})

type Seen = { asked: string[]; toasts: string[]; told: string[][] }

function engine(on: On, verdict = 'CONTINUE'): Seen {
  const seen: Seen = { asked: [], toasts: [], told: [] }
  mock.clock(on, { now: Date.parse('2026-11-07T12:00:00Z') })
  on('session.model', () => ({ value: 'the-session-model' }) as never)
  on('model.complete', (_, e) => {
    seen.asked.push(String((e as unknown as { prompt: string }).prompt))
    return { value: { isAnswered: true, text: verdict, usage: { input_tokens: 1, output_tokens: 1 } } as never }
  })
  on('ui.toast', (_, e) => {
    seen.toasts.push((e as unknown as { text: string }).text)
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    seen.told.push((e.context ?? []).map(String))
    return { text: e.text } as never
  })
  on('classic.Stop', () => ({}))
  on('classic.SubagentStop', () => ({}))
  return seen
}

const ask = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as Parameters<typeof $.prompt.submit>[0])
const cmd = ($: Engine, args: string) => $.command.run({ command: 'keep-going', args } as Parameters<typeof $.command.run>[0])
const stop = ($: Engine, message: string, active = false) =>
  $.classic.Stop({ stop_hook_active: active, last_assistant_message: message } as Parameters<typeof $.classic.Stop>[0])

test('an in-scope offer is blocked with the nudge, once per stop chain', async ($, on) => {
  const seen = engine(on)
  await cmd($, 'on')
  await ask($, 'Build the CSV export for invoices')
  const r = await stop($, 'The exporter is done.\n\nWant me to wire it to the button too?')
  expect(r.block).toContain('keep-going: you offered to continue')
  expect(seen.asked[0]).toContain('Build the CSV export for invoices')
  expect(seen.toasts).toContain('keep-going: sent Claude back to work')
  // stop_hook_active: never block again in the same chain
  expect((await stop($, 'Want me to wire it to the button too?', true)).block).toBeUndefined()
})

test('a finished report never reaches the classifier', async ($, on) => {
  const seen = engine(on)
  await cmd($, 'on')
  await ask($, 'Fix the login bug')
  expect((await stop($, 'Fixed; bun test shows 12 passing.')).block).toBeUndefined()
  expect(seen.asked.length).toBe(0)
})

test('an OK verdict allows the stop', async ($, on) => {
  engine(on, 'OK')
  await cmd($, 'on')
  await ask($, 'Ship it')
  expect((await stop($, 'Ready. Should I push to main and deploy?')).block).toBeUndefined()
})

test('at most maxNudges per request, reset by the next request', async ($, on) => {
  engine(on)
  await cmd($, 'on')
  await ask($, 'Refactor the store')
  const offer = 'Store split done.\n\nShall I move the selectors too?'
  expect((await stop($, offer)).block).toBeDefined()
  expect((await stop($, offer)).block).toBeDefined()
  expect((await stop($, offer)).block).toBeUndefined() // default maxNudges is 2
  await ask($, 'Now the reducers')
  expect((await stop($, offer)).block).toBeDefined()
})

test('a maxNudges of 1 is honoured', { options: { maxNudges: 1 } }, async ($, on) => {
  engine(on)
  await cmd($, 'on')
  await ask($, 'Refactor the store')
  const offer = 'Shall I move the selectors too?'
  expect((await stop($, offer)).block).toBeDefined()
  expect((await stop($, offer)).block).toBeUndefined()
})

test('waiting on background work is a fine stop', async ($, on) => {
  const seen = engine(on)
  await cmd($, 'on')
  await ask($, 'Run the migration')
  const r = await $.classic.Stop({
    stop_hook_active: false,
    last_assistant_message: 'Next, I\'ll check the results when the agent reports back.',
    background_tasks: [{ id: 'a1' }],
  } as unknown as Parameters<typeof $.classic.Stop>[0])
  expect(r.block).toBeUndefined()
  expect(seen.asked.length).toBe(0)
})

test('/keep-going off stops it; the list shows nudges', async ($, on) => {
  engine(on)
  await cmd($, 'on')
  await ask($, 'Write the tests')
  await stop($, 'Want me to add the edge cases as well?')
  expect((await cmd($, '')).text).toContain('Want me to add the edge cases as well?')
  expect((await cmd($, 'off')).text).toBe('keep-going off for this session.')
  await ask($, 'Write more tests')
  expect((await stop($, 'Want me to add the edge cases as well?')).block).toBeUndefined()
  await cmd($, 'on')
})

test('the enabled setting turns it off', { options: { enabled: false } }, async ($, on) => {
  const seen = engine(on)
  await ask($, 'Write the tests')
  expect((await stop($, 'Want me to add the edge cases as well?')).block).toBeUndefined()
  expect(seen.asked.length).toBe(0)
})

test('subagents are judged against their own task', async ($, on) => {
  const seen = engine(on)
  await cmd($, 'on')
  const r = await $.classic.SubagentStop({
    stop_hook_active: false,
    agent_id: 'sub1',
    agent_type: 'general-purpose',
    agent_transcript_path: '',
    last_assistant_message: 'Half the files are converted. Should I convert the rest?',
  } as Parameters<typeof $.classic.SubagentStop>[0])
  expect(r.block).toContain('keep-going')
  expect(seen.asked[0]).toContain('(not available)')
})

// ---- factory mode ----

const FACTORY = { options: { factory: true, maxNudges: 3 } }
const DB = 'Should I use Postgres or SQLite? It changes the schema.\n\nI have built everything that does not depend on this.'

test('factory mode looks at every question near the end, not at plain reports', async () => {
  for (const m of [...OFFERS, DB, 'Step 1 works.\n\nWant me to commit it and build step 2?', 'Both work; your call.']) expect([m, looksLikeAsk(m)]).toEqual([m, true])
  for (const m of ['All 42 tests pass. See src/parse.ts.', 'Fixed. `bun test` shows 12 passing, 0 failing.', '']) expect([m, looksLikeAsk(m)]).toEqual([m, false])
})

test('outward, destructive and paid steps never reach the judge', FACTORY, async ($, on) => {
  const seen = engine(on)
  await cmd($, 'on')
  await ask($, 'Clean up our org')
  for (const m of [
    'There are 14 old repos. Should I make the three demo ones public?', 'Fixed. Want me to push it?', 'Ready. Shall I merge and deploy?', 'Should I delete the old backups?',
    'The run costs about $90. OK to start it?', 'Draft is ready. Want me to send it?', 'Should I drop the staging table?', 'Publish it to npm?',
    'Should I remove the old volumes?', 'Reset the database and start over?', 'Shall I revoke the old tokens?', 'Want me to upload the build?', 'Should I open a pull request?', 'Run the migration on it now?',
    'Should I delete the old backups?\n\nLet me know which way you want it.', // the question is not in the last paragraph
  ]) {
    expect([m, isThePersons(m)]).toEqual([m, true])
    expect((await stop($, m)).block).toBeUndefined()
  }
  expect(seen.asked.length).toBe(0)
  expect(isThePersons('Want me to commit step 1 to the work branch and build step 2 on top of it?')).toBe(false)
})

test('the last requests travel together, a dialog becomes text', async () => {
  expect(recentAsks(['only one'])).toBe('only one')
  expect(recentAsks(['make it 10x faster', 'yes go on'])).toBe('[earlier] make it 10x faster\n\n[latest] yes go on')
  expect(questionText([{ question: 'Which queue?', options: [{ label: 'Redis', description: 'fast' }] }])).toBe('Which queue?\n- Redis: fast')
  expect(questionText(undefined)).toBe('')
})

const askDialog = ($: Engine) =>
  $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Which queue library?', options: [{ label: 'BullMQ', description: 'on Redis' }] }] } as unknown as Parameters<typeof $.tool.call>[0])

test('factory mode: a technical choice goes back, also twice in a row, up to maxNudges', FACTORY, async ($, on) => {
  const seen = engine(on)
  await cmd($, 'on')
  await ask($, 'Make the runtime faster')
  await ask($, 'yes, go on')
  expect((await stop($, DB)).block).toContain('factory mode')
  expect(seen.asked[0]).toContain('[earlier] Make the runtime faster')
  expect((await stop($, DB, true)).block).toContain('factory mode')
  expect((await stop($, DB, true)).block).toBeDefined()
  expect((await stop($, DB, true)).block).toBeUndefined()
})

test('factory mode: an OK verdict (direction, money, outward) reaches the person', FACTORY, async ($, on) => {
  engine(on, 'OK')
  on('tool.call', () => ({ result: 'answered' }) as never)
  await cmd($, 'on')
  await ask($, 'Build the site')
  expect((await stop($, 'Ready. Should I deploy it?')).block).toBeUndefined()
  expect((await askDialog($)).deny).toBeUndefined()
})

test('factory mode answers a technical question dialog; without it the dialog opens unjudged', FACTORY, async ($, on) => {
  const seen = engine(on)
  on('tool.call', () => ({ result: 'answered' }) as never)
  await cmd($, 'on')
  await ask($, 'Build the job runner')
  expect((await askDialog($)).deny).toContain('technical')
  expect(seen.asked[0]).toContain('Which queue library?')
})

test('without factory mode a dialog and a real choice pass', async ($, on) => {
  const seen = engine(on)
  on('tool.call', () => ({ result: 'answered' }) as never)
  await cmd($, 'on')
  await ask($, 'Build the job runner')
  expect((await askDialog($)).deny).toBeUndefined()
  expect((await stop($, DB)).block).toBeUndefined()
  expect(seen.asked.length).toBe(0)
})

test('the rule is said once per session', FACTORY, async ($, on) => {
  const seen = engine(on)
  await cmd($, 'on')
  await ask($, 'One')
  await ask($, 'Two')
  expect(seen.told.map(t => t.filter(c => c.includes('factory mode')).length)).toEqual([1, 0])
})
