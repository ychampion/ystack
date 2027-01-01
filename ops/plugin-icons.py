#!/usr/bin/env python3
"""Draws .claude-plugin/icon.png for the plugins that are in a plugin directory: one shape each, on the same tile.

    python3 ops/plugin-icons.py            # needs Pillow

A directory reads the icon once, when a plugin is first saved there, so a change here doesn't reach a listing.
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
S = 2048  # drawn large, saved at 512
INK, PAPER, MARK = (24, 26, 32), (244, 240, 230), (255, 122, 69)
W = 130  # line width


class Tile:
    def __init__(self):
        self.im = Image.new('RGB', (S, S), INK)
        self.d = ImageDraw.Draw(self.im)

    def line(self, pts, fill=PAPER, w=W):
        self.d.line(pts, fill=fill, width=w, joint='curve')
        for x, y in (pts[0], pts[-1]):
            self.d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), fill=fill)

    def ring(self, cx, cy, r, a=0, b=360, fill=PAPER, w=W):
        o = r + w / 2
        self.d.arc((cx - o, cy - o, cx + o, cy + o), a, b, fill=fill, width=w)
        for t in (a, b):
            x, y = cx + r * math.cos(math.radians(t)), cy + r * math.sin(math.radians(t))
            self.d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), fill=fill)

    def bar(self, x0, y0, x1, y1, fill=PAPER):
        self.d.rounded_rectangle((x0, y0, x1, y1), radius=(y1 - y0) / 2, fill=fill)


def push_guard(t):  # an arrow that stops at a bar
    t.bar(460, 430, 1588, 560, MARK)
    t.line([(1024, 1600), (1024, 800)])
    t.line([(700, 1110), (1024, 786), (1348, 1110)])


def package_bouncer(t):  # a box with a mark on it
    t.line([(1024, 420), (1560, 720), (1560, 1330), (1024, 1630), (488, 1330), (488, 720), (1024, 420)])
    t.line([(488, 720), (1024, 1020), (1560, 720)])
    t.line([(1024, 1020), (1024, 1630)])
    t.line([(1210, 1290), (1380, 1195)], MARK)


def test_guard(t):  # a test tube that holds its level
    t.line([(760, 440), (1288, 440)])
    t.line([(840, 440), (840, 1420)])
    t.line([(1208, 440), (1208, 1420)])
    t.ring(1024, 1420, 184, 0, 180)
    t.bar(900, 1060, 1148, 1190, MARK)


def verify(t):  # a tick in an open ring
    t.ring(1024, 1024, 600, 20, 320)
    t.line([(740, 1040), (960, 1260), (1480, 660)], MARK, 150)


def slop_guard(t):  # a tidy frame, one thing struck out
    t.d.rounded_rectangle((440, 440, 1608, 1608), radius=150, outline=PAPER, width=W)
    t.bar(700, 780, 1348, 890)
    t.bar(700, 1160, 1120, 1270)
    t.line([(1180, 1090), (1390, 1340)], MARK, 110)
    t.line([(1390, 1090), (1180, 1340)], MARK, 110)


def output_diet(t):  # many lines in, few out
    for k, y in enumerate((470, 680, 890)):
        t.bar(440, y, 1608, y + 110)
    t.line([(820, 1180), (1024, 1360), (1228, 1180)], MARK, 110)
    t.bar(740, 1500, 1308, 1610)


def loop_breaker(t):  # a loop, cut
    t.ring(1024, 1024, 560, 330, 600)
    t.line([(1230, 560), (1500, 420)], MARK)
    t.line([(1420, 800), (1690, 660)], MARK)


def spec_sharpener(t):  # a pencil
    t.line([(560, 1490), (640, 1160), (1290, 510), (1540, 760), (890, 1410), (560, 1490)])
    t.line([(1100, 1600), (1560, 1600)], MARK)


def brief_linter(t):  # a page whose last line was added
    t.d.rounded_rectangle((540, 400, 1508, 1648), radius=130, outline=PAPER, width=W)
    for y in (700, 920, 1140):
        t.bar(760, y, 1288, y + 100)
    t.bar(760, 1360, 1100, 1460, MARK)


def undo(t):  # an arrow back
    t.ring(1060, 1100, 480, 250, 510)
    t.line([(880, 650), (560, 650)])
    t.line([(780, 400), (530, 650), (780, 900)], MARK)


def cloud(t):  # a stack under a cloud
    t.d.ellipse((700, 430, 1320, 1050), fill=PAPER)
    t.d.ellipse((470, 690, 870, 1090), fill=PAPER)
    t.d.ellipse((1160, 660, 1590, 1090), fill=PAPER)
    t.d.rounded_rectangle((560, 860, 1500, 1090), radius=110, fill=PAPER)
    t.bar(560, 1240, 1488, 1360, MARK)
    t.bar(560, 1480, 1488, 1600)


ICONS = {
    'mods/push-guard': push_guard, 'mods/package-bouncer': package_bouncer, 'mods/test-guard': test_guard,
    'mods/verify': verify, 'mods/slop-guard': slop_guard, 'mods/output-diet': output_diet,
    'mods/loop-breaker': loop_breaker, 'mods/spec-sharpener': spec_sharpener, 'mods/brief-linter': brief_linter,
    'mods/undo': undo, 'cloud': cloud,
}

if __name__ == '__main__':
    for folder, draw in ICONS.items():
        tile = Tile()
        draw(tile)
        im = tile.im.resize((512, 512), Image.LANCZOS).quantize(64, dither=Image.Dither.NONE)
        im.save(ROOT / 'claude' / folder / '.claude-plugin' / 'icon.png', optimize=True)
