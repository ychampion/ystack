#!/usr/bin/env node
// Where a GitHub Actions workflow's time goes, from its own past runs. Reads only; needs node 20+ and gh, signed in.
//   node ci-times.mjs <workflow.yml> [--repo owner/name] [--runs 40] [--branch name] [--event pull_request|push] [--json]
// Put the same command in your notes before and after a change: that comparison is the proof.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const sec = (a, b) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 1000)
export const at = (list, q) => {
  const s = list.filter(Number.isFinite).sort((a, b) => a - b)
  if (s.length === 0) return 0
  const i = (s.length - 1) * q
  return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i % 1)
}
const mmss = t => {
  const s = Math.round(t)
  return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`
}
// Steps that only get a machine ready. Everything else counts as the job's real work.
const SETUP = /^(?:set up job|complete job|post |initialize containers|stop containers|run actions\/(?:checkout|cache|setup-|download-artifact)|run [\w.-]+\/(?:setup|install)|(?:set ?up|install|restore|cache|checkout)\b|run (?:npm (?:ci|install|i)|yarn(?: install)?|pnpm (?:install|i)|bun install|pip install|uv sync|poetry install|bundle install|composer install|apt(?:-get)?|sudo apt(?:-get)?|brew install)\b)/i

/** Numbers from a list of `{ run, jobs }`, as GitHub's API gives them. */
export function summarize(list) {
  const runs = list.map(({ run, jobs }) => ({ run, jobs: jobs.filter(j => j.started_at && j.completed_at && j.conclusion !== 'skipped') })).filter(x => x.jobs.length > 0)
  const begin = x => x.jobs.map(j => j.created_at ?? j.started_at).sort()[0]
  const wait = x => Math.max(...x.jobs.map(j => sec(begin(x), j.completed_at)))
  const jobs = new Map()
  const steps = new Map()
  for (const x of runs) {
    const ends = x.jobs.map(j => [j.name, sec(begin(x), j.completed_at)]).sort((a, b) => b[1] - a[1])
    for (const j of x.jobs) {
      const g = jobs.get(j.name) ?? { name: j.name, took: [], queue: [], setup: [], last: 0, saves: [], failed: 0 }
      g.took.push(sec(j.started_at, j.completed_at))
      g.queue.push(sec(j.created_at ?? j.started_at, j.started_at))
      let setup = 0
      for (const s of j.steps ?? []) {
        if (!s.started_at || !s.completed_at || s.conclusion === 'skipped') continue
        const t = sec(s.started_at, s.completed_at)
        if (SETUP.test(s.name)) setup += t
        const k = steps.get(s.name) ?? { name: s.name, jobs: new Set(), took: [], perRun: new Map() }
        k.jobs.add(j.name)
        k.took.push(t)
        k.perRun.set(x.run.id, (k.perRun.get(x.run.id) ?? 0) + t)
        steps.set(s.name, k)
      }
      g.setup.push(setup)
      if (j.conclusion === 'failure') g.failed++
      if (ends[0][0] === j.name) {
        g.last++
        g.saves.push(ends[0][1] - (ends[1]?.[1] ?? 0))
      }
      jobs.set(j.name, g)
    }
  }
  const waits = runs.map(wait)
  const machine = runs.map(x => x.jobs.reduce((n, j) => n + sec(j.started_at, j.completed_at), 0))
  return {
    runs: runs.length,
    from: runs.map(x => x.run.run_started_at).sort()[0]?.slice(0, 10),
    to: runs.map(x => x.run.run_started_at).sort().at(-1)?.slice(0, 10),
    wait: { median: at(waits, 0.5), p90: at(waits, 0.9) },
    machine: at(machine, 0.5),
    failed: runs.filter(x => x.run.conclusion === 'failure').length,
    rerun: runs.filter(x => x.run.run_attempt > 1).length,
    jobs: [...jobs.values()].map(g => ({ name: g.name, median: at(g.took, 0.5), p90: at(g.took, 0.9), queue: at(g.queue, 0.5), setup: at(g.setup, 0.5), last: g.last, saves: at(g.saves, 0.5), failed: g.failed, runs: g.took.length })).sort((a, b) => b.last - a.last || b.median - a.median),
    steps: [...steps.values()].map(k => ({ name: k.name, jobs: k.jobs.size, median: at(k.took, 0.5), perRun: at([...k.perRun.values()], 0.5) })).sort((a, b) => b.perRun - a.perRun),
  }
}

export function report(s) {
  if (s.runs === 0) return 'No finished runs to read.'
  const pad = (v, n) => String(v).padStart(n)
  const top = s.jobs[0]
  return [
    `${s.runs} finished runs, ${s.from} to ${s.to}${s.runs < 20 ? ' (few: treat small differences as noise)' : ''}`,
    `People wait ${mmss(s.wait.median)} (median), ${mmss(s.wait.p90)} (1 in 10). A run uses ${mmss(s.machine)} of machine time. ${s.failed} failed, ${s.rerun} ${s.rerun === 1 ? 'was' : 'were'} run again.`,
    `Start with "${top.name}": last to finish in ${top.last} of ${s.runs} runs, and without it the wait is ${mmss(top.saves)} shorter.`,
    '',
    `${'median'.padStart(8)}${'1 in 10'.padStart(9)}${'queue'.padStart(7)}${'setup'.padStart(7)}${'last'.padStart(6)}${'failed'.padStart(8)}  job`,
    ...s.jobs.map(j => `${pad(mmss(j.median), 8)}${pad(mmss(j.p90), 9)}${pad(mmss(j.queue), 7)}${pad(mmss(j.setup), 7)}${pad(j.last || '', 6)}${pad(j.failed || '', 8)}  ${j.name}`),
    '',
    'Steps that cost most in one run, all jobs together:',
    ...s.steps.slice(0, 10).map(k => `${pad(mmss(k.perRun), 8)}  ${k.name.slice(0, 90)}${k.jobs > 1 ? `  (in ${k.jobs} jobs)` : ''}`),
  ].join('\n')
}

async function main(args) {
  const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d)
  const flow = args[0]
  if (!flow || flow.startsWith('--')) throw new Error('usage: node ci-times.mjs <workflow.yml> [--repo owner/name] [--runs 40] [--branch name] [--event push] [--json]')
  const repo = opt('repo') ?? /[:/]([^:/]+\/[^/]+?)(?:\.git)?\s*$/.exec((await run('git', ['remote', 'get-url', 'origin'])).stdout)?.[1]
  const want = Math.min(200, Number(opt('runs', 40)) || 40)
  const api = async p => JSON.parse((await run('gh', ['api', '-X', 'GET', p], { maxBuffer: 1 << 27 })).stdout)
  const jobsOf = async id => {
    const all = []
    for (let page = 1; ; page++) {
      const { jobs, total_count: n } = await api(`repos/${repo}/actions/runs/${id}/jobs?per_page=100&page=${page}`)
      all.push(...jobs)
      if (jobs.length < 100 || all.length >= n) return all
    }
  }
  const q = ['status=completed', opt('branch') && `branch=${encodeURIComponent(opt('branch'))}`, opt('event') && `event=${opt('event')}`].filter(Boolean).join('&')
  const found = []
  for (let page = 1; found.length < want && page <= 10; page++) {
    const { workflow_runs: w } = await api(`repos/${repo}/actions/workflows/${encodeURIComponent(flow)}/runs?${q}&per_page=100&page=${page}`)
    // A cancelled run says nothing about how long the work takes.
    found.push(...w.filter(r => ['success', 'failure'].includes(r.conclusion)))
    if (w.length < 100) break
  }
  const list = []
  for (let i = 0; i < Math.min(want, found.length); i += 8) {
    list.push(...(await Promise.all(found.slice(i, Math.min(i + 8, want)).map(async r => ({ run: r, jobs: await jobsOf(r.id) })))))
  }
  const s = summarize(list)
  console.log(args.includes('--json') ? JSON.stringify(s, null, 2) : report(s))
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  await main(process.argv.slice(2)).catch(e => {
    console.error(e.stderr || e.message)
    process.exit(1)
  })
}
