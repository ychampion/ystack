---
name: visualize
description: >-
  Make something people look at or learn from, in code: an interactive explanation of how a thing
  works, a 3D scene, an animation or short film, a simulation, a data story, an illustration, a small
  game, a living diagram of a codebase or system. Picks the medium, builds a rough version end to end,
  then works from rendered pictures until it holds up, with a fresh critic at the end. Use for "show me
  how X works", "visualise this", "animate it", "make a 3D ...", "simulate ...", "turn this sketch,
  photo or drawing into ...", "draw our architecture", or when a visual came out plain. Pages and app
  screens belong to taste; generated photos and textures to make-media.
---

# Visualize

Current models draw far better than their first version shows. The gap is closed by looking: most of the
work here is rendering, opening the picture and fixing the worst thing in it. Take the rounds it needs.
Stop at a limit only when the person set one.

## 1. Say what the viewer should get

Write one sentence before any code: what they will understand, or feel, that they didn't before. For an
explanation, name the wrong picture most people have in their head and the moment it breaks. That moment
is the centre of the piece; everything else is there to reach it. Put a first taste of it in the opening
view: many people judge from that and never press the button.

Then decide what the viewer can change. An explanation works best when they move the one variable that
matters and watch the consequences: the compression ratio, the angle of the wing, the cache size.

## 2. Pick the medium

| The subject is | Build | Because |
| --- | --- | --- |
| A mechanism or process | Interactive 2D (canvas or SVG) driven by the real equations | Faked tweens teach the wrong thing and break when someone drags a slider |
| A thing in space, a place, a machine | 3D: WebGL when it must respond, an offline renderer when it must look real | Depth and scale are the point |
| Nature: water, smoke, cloth, crowds, growth | A simulation, then a renderer for it | Motion nobody could keyframe |
| Data | The real data, annotated; animate only when change is the story | The numbers have to survive checking |
| A codebase or system | A diagram measured from the source: real modules, real calls, sizes from real counts, each part linked to its file | A drawing from memory is wrong in ways nobody notices |
| A story or a proof for people who weren't there | Rendered frames to video | Same for every viewer |

Decide between **live** and **offline** and say which. Live has to hold 60 frames a second on a laptop.
Offline can spend minutes on a frame. They lead to different code, so don't drift from one to the other.
Default to live for understanding and offline for film.

## 3. Get a reference

Work from the real thing: the person's photo, sketch, screenshot or drawing, or a reference you find.
Open it as a picture. Write down five to ten things that make it look like itself: materials, where the
light comes from, what is worn or uneven, how heavy it moves, what is small next to it. With several
sources, also say what in them doesn't match up.

## 4. Rough, end to end, first

Get the whole thing running in its plainest form: every scene, every control, the full length. Then you
improve something that exists. A perfect first scene with no second one is a common way to fail.

## 5. Look, fix the worst, look again

`scripts/look.mjs` renders a page at the moments you ask for, with no dependencies beyond Chrome:

```bash
node scripts/look.mjs page.html --at 0,1,2.5,4 --size 1440x900 --out shots
node scripts/look.mjs page.html --exact --at 2,2.05,2.1,2.15 --out fast   # neighbouring frames: is the motion right?
node scripts/look.mjs page.html --at 3 --size 390x844 --out phone
```

Each round:
1. Render, and open the pictures with your image tool. Look at full size, then crop into the busiest and
   emptiest parts.
2. Use it like the person would: drag every control to both ends, resize, wait, click twice.
3. Name the single worst thing. Fix that one. `references/craft.md` has the usual upgrades per medium.
4. Compare with the last version side by side, without assuming the new one is better. Keep the winner.

Two looks in a row that turn up nothing worth fixing means you have a first draft.

## 6. Check that it is true

An explanation that is beautiful and wrong is worse than none. Check one or two outputs against known
values (the real thrust, the real orbit time, the total in the source file), at both ends of each
control. Say on the piece what is simplified, in a few words.

## 7. A fresh critic, then one more full pass

You can't see your own habits. Give a fresh subagent only the request and the rendered pictures, no code
and no story of how it was made. Ask what gives it away as computer-made, what a first-time viewer would
misread, and what it would fix first. Then take another full pass over the whole piece, not only the
listed points.

## 8. Hand it over

One self-contained file where possible, and how to open it. Say whether it is live or rendered, what is
simplified, what is still weak and what you could not check. 3D that you only saw in software rendering
has not run on a real graphics card: some pages draw perfectly in one and come out black on the other,
so say so.
