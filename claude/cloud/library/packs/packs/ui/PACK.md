---
name: ui
problem: A UI that looks like every other one
use: a landing page, hero or app screen that came out plain or looks AI-made, one memorable moment to build, real effects with code
not: small fixes, forms and settings that only need to be clear, a design system that is already decided
also: design, landing page, hero, frontend, animation, standout ui
checked: 2027-01-02
---

# Standout UI

A page gets remembered for one thing, and that thing comes from its subject. This pack shows four worked pieces, lists
open-source parts you may use, and points to the right shelf of ystack's design library.

## 1. Decide before you look at anything

Finish this sentence: **on this page, [something only this subject has] becomes [one technique].** A tide that decides
whether you can walk to the island becomes the coastline. If a competitor's name fits in the sentence, it is still a
category idea. Then open the one example nearest to your technique, not all four.

## 2. Four pieces, with code

Each is one HTML file of 6 to 10 KB with no library, works on a phone and with reduced motion, and can be opened in a
browser. Their subjects are made up. Take the technique, never the look: another subject with the same colours and type
is the sameness this pack is for.

| Piece | The idea | Technique to take | Open it for |
| --- | --- | --- | --- |
| [tide.html](examples/tide.html) | The water level draws the map and writes the headline | A height map drawn as an engraving in one fragment shader: constant-width lines with `fwidth`, cut-line shading, repaint only on change | Maps, terrain, materials, turning any picture into one ink |
| [wind.html](examples/wind.html) | The number stands because it resists the wind | Thousands of strokes, each a spring, steered by a mask read from off-screen text; two draw calls a frame | A figure or word as the hero, data you feel |
| [seeds.html](examples/seeds.html) | You throw packets instead of pressing next | Drag from the point of grip, speed over the last 90 ms, one spring for everything, catch in mid-air, buttons and keys for the same choices | Cards, sheets, sorting, anything a hand moves |
| [loads.html](examples/loads.html) | A row becomes its own detail page | View transitions with names given to one row at a time, safe under fast clicks; full keyboard | App screens: lists, tables, inboxes |

To see them without running them: `node scripts/packs.mjs media ui`, run in the `packs` skill's folder (two up from
here), prints the paths of a four-frame sheet (`.webp`, for you to look at) and a clip (`.mp4`, to show a person) for
each. It fetches them once if they aren't here. With a browser, `visualize`'s `look.mjs` renders any page at the moments you name.

## 3. What makes these hold up

- **The effect is the information.** Turn it off and the page says less.
- **One control, one truth.** Headline, picture and chart are all worked out from the same number, so nothing can
  disagree.
- **Springs carry speed.** Interrupting one never jumps. Move by time, not by frame, or a slow screen gets a slow page.
- **Still until touched.** Nothing runs while nobody uses it, unless the subject itself moves, like wind.
- **Full-screen shaders are heavy.** In a headless browser without a GPU a frame takes half a second or more: wait until
  the page comes to rest, not for a fixed time. For real users, lower the resolution while it moves if frames are slow.
- **Fonts belong to the site.** The examples link Google Fonts to stay one file; host the files yourself in real work.
- **Flat colour, big type, hard edges.** One strong ground, one ink, at most one accent with a meaning.

## 4. More, by need

These are other ystack skills, in the folder next to this one. Not installed: carry on without them.

| You need | Open |
| --- | --- |
| Judgment: what gives a generated page away, when a device earns its place | the `taste` skill, 13 KB |
| A direction, palette, type pairing or section layout from 247 studied sites | `taste-skill`'s `scripts/draw.mjs`: it prints only what you ask for. Don't read `library/*.json`, it is over 1 MB |
| Scroll and page motion recipes | `taste-skill`'s `references/motion.md`: read its list of contents, then one recipe |
| App screens | `taste-skill`'s `references/app-screens.md` |
| Real pictures with their credits | `taste-skill`'s `scripts/assets.mjs "<query>"` |
| Generated pictures or a short loop | the `make-media` skill |
| An explanation, a simulation or 3D | the `visualize` skill |
| A ready-made part: shaders, charts, drawers, number animation | [parts.md](parts.md): what each is good at, and whether its licence lets you use it |

Before you call it done, look at it at 1440, 768 and 375 pixels, and press everything twice, fast.
