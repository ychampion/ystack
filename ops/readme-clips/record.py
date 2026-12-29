"""Runs a program in a terminal, types into it like a person, and saves what the terminal showed, with its timing.

python record.py out.cast COLSxROWS steps.json -- program args...

steps: {"wait": "text on screen"} | {"type": "text"} | {"key": "enter"} | {"click": "text on screen"} |
{"scroll to": "text", "at": "text in the pane to scroll"} | {"mark": "caption"} | {"shot": "name"}, each with an optional "sleep" after it
"""
import fcntl, json, os, pty, random, select, signal, struct, sys, termios, time
import pyte

out, size, steps = sys.argv[1:4]
argv = sys.argv[sys.argv.index('--') + 1:]
cols, rows = map(int, size.split('x'))
steps = json.load(open(steps))
KEYS = {'enter': '\r', 'esc': '\x1b', 'down': '\x1b[B', 'up': '\x1b[A', 'tab': '\t', 'space': ' ', 'ctrl-c': '\x03', 'pgdn': '\x1b[6~', 'right': '\x1b[C'}
screen = pyte.Screen(cols, rows)
stream = pyte.ByteStream(screen)
pid, fd = pty.fork()
if pid == 0:
    os.environ.update(TERM='xterm-256color', COLORTERM='truecolor', COLUMNS=str(cols), LINES=str(rows))
    os.execvp(argv[0], argv)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
start = time.time()
events = []
random.seed(7)


def pump(seconds):
    end = time.time() + seconds
    while (left := end - time.time()) > 0:
        if not select.select([fd], [], [], left)[0]:
            return True
        try:
            data = os.read(fd, 65536)
        except OSError:
            return False
        if not data:
            return False
        events.append((time.time() - start, data))
        try:
            stream.feed(data)
        except Exception:
            pass
        if b'\x1b[c' in data:
            os.write(fd, b'\x1b[?62c')
        if b'\x1b[6n' in data:
            os.write(fd, b'\x1b[1;1R')
    return True


def text():
    return '\n'.join(screen.display)


def find(what):
    """Column and row of a text on screen, counted from 1."""
    for y, line in enumerate(screen.display):
        if what in line:
            return line.index(what) + 1, y + 1
    show(f'NOT ON SCREEN: {what}')
    sys.exit(1)


def show(name):
    print(f'--- {name} at {time.time() - start:.1f}s')
    print('\n'.join(l.rstrip() for l in screen.display).rstrip(), flush=True)


ok = True
for s in steps:
    if 'wait' in s:
        end = time.time() + s.get('for', 60)
        while s['wait'] not in text() and time.time() < end and pump(0.1):
            pass
        if s['wait'] not in text():
            show(f"NOT SEEN: {s['wait']}")
            ok = False
            if not s.get('maybe'):
                break
            ok = True
    elif 'type' in s:
        for c in s['type']:
            os.write(fd, c.encode())
            pump(random.uniform(0.02, 0.055))
    elif 'key' in s:
        os.write(fd, KEYS[s['key']].encode())
        pump(0.1)
    elif 'click' in s:
        x, y = find(s['click'])
        events.append((time.time() - start, None, 'c', f'{x + 1},{y}'))
        os.write(fd, f'\x1b[<0;{x + 1};{y}M\x1b[<0;{x + 1};{y}m'.encode())
    elif 'scroll to' in s:
        x, y = find(s['at'])
        for _ in range(400):
            if s['scroll to'] in text():
                break
            os.write(fd, f'\x1b[<65;{x + 1};{y}M'.encode())
            pump(0.06)
    elif 'mark' in s:
        events.append((time.time() - start, None, 'm', s['mark']))
    elif 'shot' in s:
        show(s['shot'])
    pump(s.get('sleep', 0))
os.kill(pid, signal.SIGKILL)
with open(out, 'w') as f:
    f.write(json.dumps({'version': 2, 'width': cols, 'height': rows}) + '\n')
    for e in events:
        if e[1] is None:
            f.write(json.dumps([round(e[0], 3), e[2], e[3]]) + '\n')
        else:
            f.write(json.dumps([round(e[0], 3), 'o', e[1].decode('utf-8', 'surrogateescape')]) + '\n')
sys.exit(0 if ok else 1)
