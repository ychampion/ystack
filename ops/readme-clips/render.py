"""Draws the README clips from what record.sh saved.

python render.py <recordings> <JetBrainsMono-Regular.ttf> <JetBrainsMono-Bold.ttf> <Inter.ttf> <output folder>

Needs ffmpeg, and python with pillow, fonttools and pyte. Each clip becomes a .gif for the README and an .mp4.
"""
import bisect, itertools, json, os, re, subprocess, sys, textwrap
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont
import pyte

src, mono, mono_bold, sans, out = sys.argv[1:6]
only = sys.argv[6:]
os.makedirs(out, exist_ok=True)
FALLBACK = ['/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf', '/usr/share/fonts/truetype/freefont/FreeMono.ttf']
W, FPS = 1200, 15
BG, CARD, LINE, TEXT, DIM = '#131416', '#1b1d20', '#33363b', '#e6e6e3', '#9a9da3'
PLAIN, YSTACK, MARK = '#c9ccd1', '#6fcf97', '#e8b04a'
fonts, known = {}, {}


def font(path, size, weight=None):
    key = (path, size, weight)
    if key not in fonts:
        fonts[key] = ImageFont.truetype(path, size)
        if weight:
            fonts[key].set_variation_by_axes([14, weight] if size < 20 else [28, weight])
    return fonts[key]


def has(path, c):
    if path not in known:
        known[path] = set(TTFont(path).getBestCmap())
    return ord(c) in known[path]


def line(d, x, y, text, size, fill, bold=False):
    """One row of monospaced text; signs the font lacks come from another one."""
    own = mono_bold if bold else mono
    cw = font(own, size).getlength('M')
    d.text((x, y), ''.join(c if has(mono, c) else ' ' for c in text), font=font(own, size), fill=fill)
    for i, c in enumerate(text):
        if c.strip() and not has(mono, c):
            other = next((f for f in FALLBACK if has(f, c)), FALLBACK[0])
            d.text((x + i * cw, y), c, font=font(other, size), fill=fill)


# Block signs, as filled parts of a cell on an 8 by 8 grid, so rows of them meet without gaps.
QUARTERS = {'▖': 'c', '▗': 'd', '▘': 'a', '▙': 'acd', '▚': 'ad', '▛': 'abc', '▜': 'abd', '▝': 'b', '▞': 'bc', '▟': 'bcd', '▀': 'ab', '▄': 'cd', '▌': 'ac', '▐': 'bd', '█': 'abcd'}
CELLS = {c: [{'a': (0, 0, 4, 4), 'b': (4, 0, 8, 4), 'c': (0, 4, 4, 8), 'd': (4, 4, 8, 8)}[q] for q in qs] for c, qs in QUARTERS.items()}
CELLS['▔'] = [(0, 0, 8, 1)]


def ui(size, weight=400):
    return font(sans, size, weight)


def write(name, size, frames):
    """Encodes frames to a gif for the README and an mp4 for everywhere else."""
    mp4, gif, raw, end = (f'{out}/{name}{s}' for s in ('.mp4', '.gif', '.raw.mkv', '.end.png'))
    p = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '%dx%d' % size, '-r', str(FPS), '-i', '-', '-c:v', 'ffv1', raw], stdin=subprocess.PIPE)
    for n, f in enumerate(frames):
        p.stdin.write(f.tobytes())
    p.stdin.close()
    p.wait()
    f.save(end)
    ffmpeg = ['ffmpeg', '-y', '-loglevel', 'error']
    subprocess.run([*ffmpeg, '-i', raw, '-c:v', 'libx264', '-crf', '30', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4], check=True)
    # The gif opens on its last frame, so it says something where animation is turned off.
    look = '[0]fps=8,format=rgb24,setsar=1[e];[1]fps=8,format=rgb24,setsar=1[v];[e][v]concat,split[a][b];[a]palettegen=max_colors=48:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle'
    subprocess.run([*ffmpeg, '-loop', '1', '-framerate', '8', '-t', '0.125', '-i', end, '-i', raw, '-filter_complex', look, '-loop', '0', gif], check=True)
    os.remove(raw)
    os.remove(end)
    print(name, f'{(n + 1) / FPS:.1f}s', *(f'{os.path.getsize(f) // 1024} KB' for f in (gif, mp4)))


# ---- Two panels: the same text, with and without ystack ----


def ease(x):
    x = max(0.0, min(1.0, x))
    return 1 - (1 - x) ** 3


def side_by_side(name, title, sides, end, foot, seconds=5.5, hold=6.5):
    """Each side: label, lines to show, a count to reach, and the words under the count."""
    H, pad, gap = 694, 36, 24
    pw = (W - 2 * pad - gap) // 2
    top, body = 96, 392
    f, rowh = font(mono, 17), 23
    cw = f.getlength('M')
    cols = int((pw - 40) / cw)
    biggest = max(s['count'] for s in sides)
    for s in sides:
        s['rows'] = [r for l in s['lines'] for r in (textwrap.wrap(l, cols, subsequent_indent='  ') or [''])] if s.get('wrap') else [l[:cols] for l in s['lines']]
    base = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(base)
    d.text((pad, 34), title, font=ui(32, 650), fill=TEXT)
    d.text((pad, H - 38), foot, font=ui(16), fill=DIM)
    for i, s in enumerate(sides):
        x = pad + i * (pw + gap)
        d.rounded_rectangle((x, top, x + pw, H - 58), 12, fill=CARD, outline=LINE)
        d.text((x + 20, top + 15), s['label'], font=ui(20, 600), fill=YSTACK if i else PLAIN)
        d.line((x, top + 52, x + pw, top + 52), fill=LINE)
    view = (body - 8) // rowh
    total = int((seconds + hold) * FPS)
    for n in range(total):
        t = n / FPS
        im = base.copy()
        d = ImageDraw.Draw(im)
        # Both sides are read at the same speed, so the shorter one simply finishes first.
        read = biggest * max(0.0, t - 0.6) / (seconds - 0.6)
        for i, s in enumerate(sides):
            x = pad + i * (pw + gap)
            part = min(1.0, read / s['count'])
            shown = int(len(s['rows']) * part + 0.999) if part else 0
            first = max(0, shown - view)
            for k, row in enumerate(s['rows'][first:shown]):
                line(d, x + 20, top + 64 + k * rowh, row, 17, s['color'](row))
            y = top + 64 + body
            d.rectangle((x + 1, y - 6, x + pw - 1, H - 72), fill=CARD)
            d.line((x, y - 6, x + pw, y - 6), fill=LINE)
            c = YSTACK if i else PLAIN
            d.text((x + 20, y + 4), f"{int(s['count'] * part):,}", font=ui(34, 650), fill=c)
            w = ui(34, 650).getlength(f"{s['count']:,}")
            d.text((x + 32 + w, y + 19), s['unit'], font=ui(18), fill=DIM)
            bw = pw - 40
            d.rounded_rectangle((x + 20, y + 58, x + 20 + bw, y + 66), 4, fill=LINE)
            if part:
                d.rounded_rectangle((x + 20, y + 58, x + 20 + max(8, bw * s['count'] / biggest * part), y + 66), 4, fill=c)
        if t > seconds + 0.2:
            words = ui(24, 650)
            w = words.getlength(end)
            d.text((W - pad - w, 41), end, font=words, fill=YSTACK)
        yield im


def saved_text(file, kind):
    """The tool result, or the skill list, exactly as Claude Code sent it."""
    q = json.load(open(f'{src}/{file}.json'))
    for m in q['messages']:
        for b in m['content'] if isinstance(m['content'], list) else [{'type': 'text', 'text': m['content']}]:
            if kind == b['type'] == 'tool_result':
                c = b['content']
                return c if isinstance(c, str) else ''.join(x.get('text', '') for x in c)
            if kind == 'skills' and m['role'] == 'system' and 'skills are available' in b.get('text', ''):
                t = b['text']
                return t[t.index('The following skills') : t.index("Today's date")].strip()


version = open(f'{src}/version.txt').read().split()[0]


def tests():
    a, b = saved_text('tests-without', 'tool_result'), saved_text('tests-with', 'tool_result')
    home = lambda t: re.sub(r'\S+/\.claude/', '~/.claude/', t)

    def color(row):
        return MARK if 'omitted]' in row or 'similar lines]' in row or 'output-diet' in row or 'output saved' in row or '.txt' in row or 'if you need more' in row else TEXT if 'passing' in row else DIM

    lines = lambda t: [r for l in home(t).split('\n') for r in (textwrap.wrap(l, 50) if 'output-diet:' in l else [l])]
    return side_by_side(
        'tests',
        'One test run: what Claude has to read',
        [
            {'label': 'Claude Code', 'lines': lines(a), 'count': len(a), 'unit': 'characters', 'color': color},
            {'label': 'with ystack', 'lines': lines(b), 'count': len(b), 'unit': 'characters, full log saved', 'color': color},
        ],
        f'{1 - len(b) / len(a):.0%} less to read',
        f'npm test in expressjs/body-parser, 302 tests passing. Output as Claude Code {version} sent it. Mod: output-diet.',
    )


def skills():
    a, b = saved_text('skills-without', 'skills'), saved_text('skills-with', 'skills')
    whole = [os.path.getsize(f'{src}/skills-{s}.json') for s in ('without', 'with')]
    n = len(re.findall(r'^- ', a, re.M))

    def color(row):
        return TEXT if row.startswith('- ') else DIM

    return side_by_side(
        'skills',
        'Sent with every call: your skill list',
        [
            {'label': 'Claude Code', 'lines': a.split('\n'), 'count': len(a), 'unit': 'characters', 'color': color, 'wrap': True},
            {'label': 'with ystack', 'lines': b.split('\n'), 'count': len(b), 'unit': 'characters, every skill still works', 'color': color, 'wrap': True},
        ],
        f'first call {1 - whole[1] / whole[0]:.0%} smaller',
        f'{n} skills: three popular packs and the built-in ones. First call of a session, as Claude Code {version} sent it. Mod: prompt-diet.',
    )


# ---- A recorded terminal ----

NAMED = {'black': '#000000', 'red': '#e06c75', 'green': '#6fcf97', 'brown': '#e8b04a', 'blue': '#6ea8fe', 'magenta': '#c792ea', 'cyan': '#6cc7d9', 'white': '#d8d8d4'}


def terminal(name, size=17, longest=1.0, speed=1.25, scroll=1.6, tail=2.8):
    lines = [json.loads(l) for l in open(f'{src}/{name}.cast')]
    head, events = lines[0], lines[1:]
    cols, rows = head['width'], head['height']
    cw = (W - 48) / cols
    rh = round(size * 1.36)
    bar = 74
    H = bar + rows * rh + 28
    H += H % 2
    # Waits are cut to `longest` seconds, so an install that takes ten plays in one, and the scroll through a long
    # list to `scroll` seconds: it is what lies between one click and the caption after it.
    gaps = [min(longest if e[1] == 'o' else 0.9, e[0] - p[0]) / speed for p, e in zip([[0]] + events, events)]
    first = next(i for i, e in enumerate(events) if e[1] == 'c') + 1
    last = next(i for i, e in enumerate(events) if i > first and e[1] == 'm')
    # The click's own effect stays at its pace; the scroll starts after the first long wait.
    first = next(i for i in range(first, last) if gaps[i] >= 0.9 * longest / speed) + 1
    long = sum(gaps[first:last])
    gaps[first:last] = [g * min(1, scroll / long) for g in gaps[first:last]]
    at = list(itertools.accumulate(gaps))
    t = at[-1]
    screen = pyte.Screen(cols, rows)
    stream = pyte.ByteStream(screen)
    caption, click, done, im = next(e[2] for e in events if e[1] == 'm'), None, 0, None
    for n in range(int((t + tail) * FPS)):
        now = n / FPS
        upto = bisect.bisect_right(at, now)
        if upto > done or im is None:
            for e in events[done:upto]:
                if e[1] == 'o':
                    stream.feed(e[2].encode('utf-8', 'surrogateescape'))
                elif e[1] == 'm':
                    caption = e[2]
                else:
                    click = (now, *map(int, e[2].split(',')))
            done = upto
            im = Image.new('RGB', (W, H), BG)
            d = ImageDraw.Draw(im)
            d.text((24, 22), caption, font=ui(28, 650), fill=TEXT)
            d.line((0, bar - 6, W, bar - 6), fill=LINE)
            for y in range(rows):
                for x in range(cols):
                    c = screen.buffer[y][x]
                    fg = NAMED.get(c.fg, TEXT if c.fg == 'default' else c.fg if c.fg.startswith('#') else '#' + c.fg)
                    bg = None if c.bg == 'default' else NAMED.get(c.bg, '#' + c.bg)
                    if c.reverse:
                        fg, bg = bg or BG, fg
                    px, py = 24 + x * cw, bar + 8 + y * rh
                    if bg:
                        d.rectangle((px, py, px + cw, py + rh - 1), fill=bg)
                    if c.data in CELLS:
                        for a, b, q, s in CELLS[c.data]:
                            d.rectangle((round(px + a * cw / 8), round(py + b * rh / 8), round(px + q * cw / 8) - 1, round(py + s * rh / 8) - 1), fill=fg)
                    elif c.data.strip():
                        line(d, px, py + 1, c.data, size, fg, c.bold)
        frame = im
        if click and now - click[0] < 0.7:
            frame = im.copy()
            d = ImageDraw.Draw(frame)
            x, y, r = 24 + (click[1] + 0.5) * cw, bar + 8 + (click[2] - 0.5) * rh, 9 + 14 * ease((now - click[0]) / 0.7)
            d.ellipse((x - r, y - r, x + r, y + r), outline=YSTACK, width=3)
        yield frame


for name, make in {'install': lambda: terminal('install'), 'tests': tests, 'skills': skills}.items():
    if only and name not in only:
        continue
    frames = make()
    first = next(frames)
    write(name, first.size, (f for g in ([first], frames) for f in g))
