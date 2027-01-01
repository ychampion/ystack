#!/usr/bin/env node
// Is the new way worth it here? Runs two commands on this project, turn about, and says whether the second is faster and
// still catches what the first catches.
//
//   compare.mjs --before "npx eslint ." --after "npx oxlint" [--runs 5] [--min 20] [--plant bug.patch]...
//
//   --runs    times each command runs; the first one of each is a warm-up and isn't counted
//   --min     percent it has to save to be worth a change
//   --plant   a patch with a mistake in it. Both commands have to fail on it, or the faster one only looks as good.
//             Applied and taken back here, so the working tree has to be clean: use a scratch worktree.
//
// Exit 0: worth it. 1: it isn't, or it can't be told. 2: wrongly called.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
const show = ms => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)

/** `times` in ms without the warm-up; `caught` says for each planted mistake whether [before, after] failed on it. */
export function judge({ before, after, caught = [], min = 20 }) {
  const [b, a] = [median(before), median(after)]
  const saved = Math.round((1 - a / b) * 100)
  const lines = [`before: ${show(b)} (${show(Math.min(...before))} to ${show(Math.max(...before))})`, `after:  ${show(a)} (${show(Math.min(...after))} to ${show(Math.max(...after))})`]
  const blind = caught.filter(([was]) => !was).length
  const missed = caught.filter(([was, is]) => was && !is).length
  const isApart = Math.max(...after) < Math.min(...before)
  const verdict =
    missed > 0 ? `No: it misses ${missed} of ${caught.length} planted mistakes that the old way catches.`
    : blind > 0 ? `Can't tell: the old way doesn't catch ${blind} of the planted mistakes itself. Plant one that it does.`
    : saved <= 0 ? 'No: it is not faster here.'
    : !isApart ? `No: ${saved}% is inside the spread of the runs.`
    : saved < min ? `No: it saves ${saved}%, less than the ${min}% that would be worth a change.`
    : `Yes: it saves ${saved}%, ${show(b - a)} a run.${caught.length === 0 ? ' Whether it still catches the same mistakes is not tested: use --plant.' : ` It catches ${caught.length === 1 ? 'the planted mistake' : `all ${caught.length} planted mistakes`}.`}`
  return { isWorth: verdict.startsWith('Yes'), text: [...lines, verdict].join('\n') }
}

function main(argv) {
  const { values: o } = parseArgs({ args: argv, options: { before: { type: 'string' }, after: { type: 'string' }, runs: { type: 'string', default: '5' }, min: { type: 'string', default: '20' }, plant: { type: 'string', multiple: true, default: [] } } })
  const [runs, min] = [Number(o.runs), Number(o.min)]
  if (!o.before || !o.after || !(runs >= 3) || !(min >= 0)) return [2, 'compare.mjs --before "<command>" --after "<command>" [--runs 5, at least 3] [--min 20] [--plant bug.patch]...']
  const once = command => {
    const t0 = performance.now()
    const r = spawnSync(command, { shell: true, encoding: 'utf8', maxBuffer: 1e9 })
    return { ms: performance.now() - t0, isOk: r.status === 0, text: `${r.stdout}${r.stderr}`.trim().split(/\r?\n/).slice(-15).join('\n') }
  }
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
  if (o.plant.length > 0) {
    const lost = o.plant.find(p => !existsSync(p))
    if (lost) return [2, `There is no ${lost}.`]
    if (git('status', '--porcelain', '--untracked-files=no').trim() !== '') return [2, 'There are changes here that --plant could mix with. Run it in a clean worktree.']
  }
  const times = { before: [], after: [] }
  for (let i = 0; i < runs; i++)
    for (const side of i % 2 ? ['after', 'before'] : ['before', 'after']) {
      const r = once(o[side])
      if (!r.isOk) return [1, `Can't compare: the ${side} command fails on the code as it is.\n${r.text}`]
      if (i > 0) times[side].push(r.ms)
    }
  // While a command runs, a signal waits for it to return; without a handler it would end this with the mistake still in.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130))
  const caught = o.plant.map(p => {
    git('apply', p)
    try {
      return [!once(o.before).isOk, !once(o.after).isOk]
    } finally {
      git('apply', '--reverse', p)
    }
  })
  const { isWorth, text } = judge({ ...times, caught, min })
  return [isWorth ? 0 : 1, text]
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  let out
  try {
    out = main(process.argv.slice(2))
  } catch (e) {
    out = [2, e.message]
  }
  ;(out[0] === 0 ? console.log : console.error)(out[1])
  process.exitCode = out[0]
}
