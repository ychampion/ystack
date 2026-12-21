# Craft notes, per medium

What usually separates a plain result from a good one, roughly in order of how much it changes the
picture. Read the part for your medium after the first look, not before.

## What gives a picture away, in any medium

- No focal point: everything has the same size, contrast and sharpness.
- One flat light, no shadow where things touch the ground.
- Default colours. Take the palette from the reference, and keep it to a few hues with a wide range of
  light and dark.
- Even randomness: real things cluster, wear at the edges and repeat with exceptions.
- Perfect geometry: no bevels, no sag, no dirt, every tree the same height.
- No sense of scale: put something of known size in frame.
- Text laid over busy detail, or labels far from what they name.

## 3D

1. Light before models: a sky or environment light, one key light with a direction, soft shadows, contact
   shadows. Then tone mapping (AgX or ACES) and correct sRGB output; without them highlights clip and
   colours look like plastic.
2. Materials: vary roughness across a surface. Uniform roughness is the clearest sign of a default.
3. Air: distance fog or aerial perspective tinted by the sky, denser near water and at dawn.
4. Camera: 35 to 85 mm equivalent, at the height a person or a film crew would use. Slight depth of field
   only when the subject is close.
5. Detail by distance: displacement and small props near the camera, silhouettes far away.
6. Live: instancing, baked light where nothing moves, resolution that drops before the frame rate does.
   Offline: path trace, denoise last, and render at twice the size when edges crawl.

## Motion

- Nothing starts or stops at full speed, except on impact. Heavy things ease longer.
- Parts move one after another: the arm leads, the hand follows, the cloth arrives last.
- Leave holds. A still moment after a change is when people read it.
- Move one important thing at a time. If two things compete, delay one.
- Loops: match position and speed at the seam, not only position.
- Check neighbouring frames at the fastest moment; popping and sliding feet only show there.

## Simulation

- Fixed time step, accumulated; tie nothing to the frame rate.
- Start from a state that has already settled, so the first second isn't an explosion.
- Look for conservation: water level, total mass, energy that shouldn't grow.
- Render the surface people expect (foam, spray, wet edges), not the particles, unless particles are the
  subject.

## Explanations

- Open on the thing itself, moving, before any words.
- Put labels on the picture, next to the part. No legend if a label will do.
- One idea per view. Use the same colour for the same quantity everywhere, including in the text.
- Give each control a range where something interesting happens at both ends, and a sensible start.
- Show the cause and the effect in the same glance.
- Write for someone clever who has never seen the subject.

## Data

- Say the finding in the title. The chart is the evidence for it.
- Label lines and bars directly. Grid lines faint or gone.
- Axes start where the comparison is fair; say so when they don't start at zero.
- Animate between states only when the viewer has to follow the same items across.

## Illustration

- Block in three or four big shapes of light and dark first. If it doesn't read as a thumbnail, detail
  won't save it.
- Vary line weight: heavy outside, light inside.
- Overlap things. Depth on a flat page comes from overlap, size and paler distance.
- Put small discoveries at the edges, for the second look.

## Games

- The first ten seconds teach the control without text.
- Answer every input within a frame or two: a sound, a squash, a puff of dust.
- Tune by playing the first minute twenty times, not by reading the numbers.
