import { expect, test } from 'claude-code/testing'

import { LAYOUT_RULES } from '../hooks/layout.ts'
import { scan } from '../hooks/rules.ts'

const LAYOUT = new Set<string>(LAYOUT_RULES.map(r => r.id))
const ids = (src: string, path = 'a.tsx') => scan(path, src, { layout: true }).map(f => f.rule).filter(r => LAYOUT.has(r))
const rows = (cell: string, tr = '<tr key={r.id}>') => `{rows.map(r => (\n  ${tr}\n    <td>{r.name}</td>\n    <td>${cell}</td>\n  </tr>\n))}`
const field = (help: string) => `<div>\n<label>Name</label>\n<Input name="x" />\n${help}\n</div>\n`
const HELP = '<p className="text-sm text-muted-foreground">Your name.</p>'

// [rule, flagged, not flagged]
const CASES: [string, string[], string[]][] = [
  ['nested-dialog', ['<Dialog><DialogContent><AlertDialog>x</AlertDialog></DialogContent></Dialog>'], ['<Dialog><DialogContent><DialogTitle>a</DialogTitle></DialogContent></Dialog>\n<Dialog>b</Dialog>', '<><Sheet open={a} onOpenChange={() => set(!a)} /><Dialog>x</Dialog></>']],
  ['card-in-card', ['<Card><CardContent><Card>x</Card></CardContent></Card>'], ['<div><Card><CardHeader>a</CardHeader></Card><Card>b</Card></div>', '<div>{a.map(x => <Card key={x}>{x}</Card>)}</div>']],
  ['badge-every-row', [rows('<Badge>{r.status}</Badge>'), 'function Row({ r }) {\n  return <li>{r.name} <Badge>{r.status}</Badge></li>\n}\nexport const List = ({ rows }) => <ul>{rows.map(r => <Row key={r.id} r={r} />)}</ul>'], ['function Row({ r }) {\n  return <li>{r.name} {r.isLate && <Badge>Late</Badge>}</li>\n}\nexport const List = ({ rows }) => <ul>{rows.map(r => <Row key={r.id} r={r} />)}</ul>', 'function Title() {\n  return <h1>Plan <Badge>Beta</Badge></h1>\n}\nexport const List = ({ rows }) => <ul>{rows.map(r => <li key={r.id}>{r.name}</li>)}</ul>', rows("{r.status === 'failed' && <Badge>Failed</Badge>}"), rows('{r.isLate ? <Badge>Late</Badge> : null}'), '<h1>Plan <Badge>Beta</Badge></h1>']],
  ['image-no-size', ['<div className="flex p-4 gap-2 border rounded mb-2"><p className="px-3 mt-1">x</p><img src="/a.png" alt="a" /></div>', '<style>p { margin: 0 }</style><img src="/a.png" alt="a">', '<img src="/a.png" alt="a" className="rounded-lg border" />', '<img src="/a.png" alt="a" class="w-full" />'], ['<img src="/a.png" alt="a" width={300} height={200} />', '<img src="/a.png" alt="a" className="aspect-video w-full" />', '<img src="/a.png" alt="a" className="h-10 w-10" />', '<img src="/a.png" alt="a" className="hero-shot" />', '<img alt="a" {...rest} />', '<img src="/a.png" alt="a" />', '<style>.x img { height: 40px }</style><img src="/a.png" alt="a">', '<Image src={a} alt="a" />', '<img src="/a.png" alt="a" className={cn(size)} />']],
  ['view-link-row', [rows('<a href={r.url}>View</a>'), rows('<Button size="sm" onClick={() => open(r)}>View details</Button>')], [rows('<a href={r.url}>View</a>', '<tr key={r.id} onClick={() => open(r)}>'), rows('<a href={r.url}>{r.number}</a>'), rows('<a href={r.url}>View</a><a href={r.edit}>Edit</a>'), '<p><a href="/x">View</a></p>']],
  ['mixed-loaders', ['<><Skeleton /><Spinner /><div className="animate-pulse h-4" /></>', '<><Skeleton /><Loader2 className="animate-spin" /><CircularProgress /></>'], ['<><Skeleton /><Skeleton /><Loader2 className="animate-spin" /></>']],
  ['helper-every-field', [field(HELP).repeat(4), field('<FormDescription>x</FormDescription>').repeat(5)], [field(HELP).repeat(2), field('').repeat(3) + field(HELP).repeat(2)]],
]
for (const [rule, yes, no] of CASES)
  test(`${rule}: flagged, and what looks like it is not`, () => {
    for (const s of yes) expect([s.slice(0, 80), ids(s)]).toEqual([s.slice(0, 80), [rule]])
    for (const s of no) expect([s.slice(0, 80), ids(s)]).toEqual([s.slice(0, 80), []])
  })

test('cream-orange: a cream page with an orange accent, not either alone', () => {
  expect(ids(':root { --background: #faf6ef; --accent: #d9662b; }', 'a.css')).toEqual(['cream-orange'])
  expect(ids('body { margin: 0; background: #FBF7F0; }\n.btn { background: #e8703a; }', 'a.css')).toEqual(['cream-orange'])
  expect(ids('<body className="bg-orange-50"><a className="text-orange-600">x</a></body>')).toEqual(['cream-orange'])
  for (const s of [':root { --background: #faf6ef; --accent: #1f4d3a; }', ':root { --background: #ffffff; --accent: #d9662b; }', ':root { --background: #0f0f10; --accent: #f97316; }', '.note { background: #faf6ef; }\n.warn { color: #d9662b; }']) expect(ids(s, 'a.css')).toEqual([])
})

test('off by default, and none of them can hold the turn unless asked to', () => {
  const s = '<Card><Card>x</Card></Card>'
  expect(scan('a.tsx', s).length).toBe(0)
  expect(scan('a.tsx', s, { layout: true }).every(f => !f.blocks)).toBe(true)
  expect(scan('a.tsx', s, { layout: true, levels: new Map([['card-in-card', 'off']]) }).length).toBe(0)
  expect(scan('a.tsx', '{/* slop-ok: the outer card is the page frame */}\n<Card><Card>x</Card></Card>', { layout: true }).length).toBe(0)
})
