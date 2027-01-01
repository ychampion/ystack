# When there is no reproduction yet

You want one command that goes red on this bug and green without it, in seconds, with the same answer each time. Most of
the work on a hard bug is building it.

## Ways to build one, roughly in this order

1. A failing test at whatever level reaches the bug.
2. An HTTP request against a running dev server.
3. A CLI call with a saved input, its output compared with a known good one.
4. A browser script that drives the page and checks the DOM, the console or the network.
5. A real request, message or event log, saved and replayed through the code by itself.
6. A small harness: one service, the rest faked, one call into the suspect path.
7. Random input: a thousand generated cases, checked against a simple model of what should happen. Best for "sometimes the
   result is wrong", for crashes halfway through a write, and for anything with many orders of events.
8. The same input through two versions or two configurations, and a diff of the outputs.
9. A person in the loop, last: copy [`../scripts/hitl-loop.template.sh`](../scripts/hitl-loop.template.sh), which asks for
   one click or reading at a time and hands you the answers.

Then make it faster (skip setup that doesn't matter), sharper (check the exact symptom, not "it didn't crash") and
steadier (pin the clock, seed randomness, use a temp folder, cut the network).

## It happens once in a hundred runs

Raise the rate instead of waiting for a clean case: loop the trigger, run it in parallel, add load, narrow the timing
window, put a sleep where you suspect a race. At one in two you can debug it. At one in a hundred you can't tell a fix
from luck.

## Make it small

Once it's red, take away inputs, callers, settings and steps one at a time, and run it after each. What is left is what
the bug needs, and it makes the best test. Check that it is still the failure the person described and not a neighbour.

## You really can't

Say so, list what you tried, and ask for one of: a way into the environment where it happens, a saved capture (a HAR file,
a log, a core dump, a recording with times), or a yes to adding temporary logging in production.
