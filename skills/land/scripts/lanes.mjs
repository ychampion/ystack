// Lanes: how much checking a change gets before main. Off unless `.land.json` on main has "lanes". Three ways in:
//   quick    the checks picked by what changed, here, in seconds. The full set runs on main later (land sweep).
//   full     every check before main, as without lanes.
//   person   a pull request or a parked branch: not an agent's to put in.
// Quick is earned, not given: it closes by itself when nobody has run the full set for a while, or when that set fails.

export const LEVELS = ['throwaway', 'normal', 'critical']
const DEFAULTS = { level: 'normal', quick: {}, person: [], lines: 200, hours: 24, changes: 10 }

/** `src/**`, `*.sql`, `setup`: a folder's name covers what is in it. */
export function matches(glob, path) {
  const re = glob.replace(/^\.?\//, '').replace(/\/$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?|\*|\?/g, m => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : m === '*' ? '[^/]*' : '[^/]'))
  return new RegExp(`^${glob.includes('/') ? '' : '(?:.*/)?'}${re}(?:/.*)?$`).test(path)
}

const isList = v => Array.isArray(v) && v.every(x => typeof x === 'string' && x !== '')

/** The lanes with defaults filled in, or what is wrong with them. */
export function readLanes(given) {
  if (given === undefined) return {}
  if (given === null || typeof given !== 'object' || Array.isArray(given)) return { bad: 'lanes is a set of rules in { }' }
  const unknown = Object.keys(given).filter(k => !(k in DEFAULTS) && k !== 'until')
  const l = { ...DEFAULTS, ...given }
  const bad =
    unknown.length > 0 ? `lanes doesn't know ${unknown.join(', ')}`
    : !LEVELS.includes(l.level) ? `lanes.level is one of ${LEVELS.join(', ')}`
    : !isList(l.person) ? 'lanes.person is a list of paths'
    : l.quick === null || typeof l.quick !== 'object' || Object.entries(l.quick).some(([k, v]) => !/^[\w-]+$/.test(k) || !isList(v?.paths) || v.paths.length === 0 || typeof v.run !== 'string' || v.run === '') ? 'lanes.quick is a list of names, each with "paths" and a command in "run"'
    : ['lines', 'hours', 'changes'].some(k => !(l[k] > 0)) ? 'lanes.lines, hours and changes are numbers above 0'
    : l.until !== undefined && !/^\d{4}-\d\d-\d\d$/.test(l.until) ? 'lanes.until is a date like 2027-01-31'
    : ''
  return bad ? { bad } : { lanes: l }
}

const some = list => `${list.slice(0, 2).join(', ')}${list.length > 2 ? ` and ${list.length - 2} more` : ''}`

/**
 * The lane for a change, and why. `state` is what is known about main: `open` are the commits no full run covers yet,
 * newest first ({ at }, in ms), `isRed` when the last full run failed, `isKnown` when one has passed at all, `isSilent` when
 * GitHub couldn't be asked about them.
 */
export function laneOf({ paths, lines, asked }, { lanes, always }, state, now = Date.now()) {
  const hit = globs => paths.filter(p => globs.some(g => matches(g, p)))
  const person = hit(lanes.person)
  if (person.length > 0) return { name: 'person', why: some(person) }
  const full = why => ({ name: 'full', why })
  if (asked) return full(`asked for: ${asked}`)
  if (lanes.level === 'critical') return full('a critical project')
  const strict = hit(always)
  if (strict.length > 0) return full(`always: ${some(strict)}`)
  if (lanes.until && now > Date.parse(`${lanes.until}T23:59:59Z`)) return full(`the trial ended on ${lanes.until}`)
  if (state.isRed) return full('main fails its full checks')
  if (state.isSilent) return full('GitHub gives no answer on how main is doing')
  const quick = Object.entries(lanes.quick).filter(([, q]) => hit(q.paths).length > 0).map(([name]) => name)
  const ok = () => ({ name: 'quick', why: quick.join(', ') || 'no check fits', checks: quick })
  if (lanes.level === 'throwaway') return ok()
  const bare = paths.filter(p => !Object.values(lanes.quick).some(q => q.paths.some(g => matches(g, p))))
  if (bare.length > 0) return full(`no quick check covers ${some(bare)}`)
  if (lines > lanes.lines) return full(`${lines} lines, more than ${lanes.lines}`)
  if (!state.isKnown) return full('no full run has passed on main yet')
  if (state.open.length >= lanes.changes) return full(`${state.open.length} changes since the last full run`)
  const age = state.open.length > 0 ? (now - state.open.at(-1).at) / 3_600_000 : 0
  if (age > lanes.hours) return full(`last full run is ${Math.round(age)} hours behind`)
  return ok()
}

// ---- did it work? ----

const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
const mins = s => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`)

/**
 * What the lanes did, from main's own commits, newest first: { sha, at, subject, checks, lane, undoes, fixes }, and the
 * runs of the full set on GitHub: { sha, branch, conclusion, took } in seconds. `open` are the shas no full run covers.
 */
export function report({ commits, runs, open, days }) {
  const landed = commits.filter(c => c.checks)
  const way = c => /^quick\b/.test(c.lane) ? 'quick' : 'full'
  const [quick, full] = [landed.filter(c => way(c) === 'quick'), landed.filter(c => way(c) === 'full')]
  const waits = {
    quick: quick.map(c => Number(/, (\d+) s$/.exec(c.lane)?.[1])).filter(n => n >= 0),
    full: full.map(c => runs.find(r => r.sha === c.sha && r.branch.startsWith('land/') && r.conclusion === 'success')?.took).filter(n => n > 0),
  }
  const reasons = {}
  for (const c of full) {
    const r = /^full \(\d* ?([^:,\d)]+)/.exec(c.lane)?.[1].trim() ?? 'lanes were off'
    reasons[r] = (reasons[r] ?? 0) + 1
  }
  const broke = commits.flatMap(c => [c.undoes, c.fixes].filter(Boolean).map(sha => {
    const by = commits.find(x => x.sha.startsWith(sha))
    return { how: c.undoes ? 'undone' : 'fixed', sha, subject: by?.subject ?? 'older than this report', lane: by ? way(by) : '', hours: by ? (c.at - by.at) / 3_600_000 : 0 }
  }))
  const bad = broke.filter(b => b.lane === 'quick')
  const ran = runs.filter(r => ['success', 'failure'].includes(r.conclusion))
  const failed = ran.filter(r => r.conclusion === 'failure').length
  const wait = { quick: median(waits.quick), full: median(waits.full) }
  const out = [
    `The last ${days} days on main: ${landed.length} landed, ${commits.length - landed.length} came another way.`,
    `quick: ${quick.length}${wait.quick === undefined ? '' : `, ${mins(wait.quick)} each (median)`}`,
    `full:  ${full.length}${wait.full === undefined ? '' : `, ${mins(wait.full)} each (median)`}${full.length > 0 ? `. Why: ${Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(', ')}` : ''}`,
    ...(ran.length > 0 ? [`The full set ran ${ran.length} times on GitHub and failed ${failed}.`] : []),
    `Quick changes that broke main: ${bad.length} of ${quick.length}${open.length > 0 ? `, with ${open.length} on main that no full run covers yet` : ''}.`,
    ...broke.map(b => `- ${b.sha.slice(0, 9)} ${b.subject}: ${b.how} after ${mins(b.hours * 3600)}${b.lane === 'full' ? ', had passed the full set' : ''}`),
    ...(wait.quick !== undefined && wait.full !== undefined ? [`Waiting saved: about ${mins(quick.length * (wait.full - wait.quick))}.`] : []),
  ]
  const rate = bad.length / (quick.length || 1)
  out.push(
    quick.length < 20 ? `Too early to judge: ${quick.length} quick changes so far, and under 20 say little.`
    : rate > 0.05 ? 'More than 1 in 20 broke main. Take the paths above out of lanes.quick, or give them a better quick check.'
    : ran.length > 0 && failed === 0 ? "Nothing broke, but the full set never failed either, so it hasn't shown that it can. Break something on purpose on a branch and see it fail before you trust this."
    : 'Holding: at most 1 in 20 broke main.',
  )
  return out.join('\n')
}
