# A project's own verify skill

An agent checks its work as well as the project lets it. Before any routine, give the project one page that says how to start
the real thing and how to try to break it. It costs nothing until a change calls for it.

## Write it

Start the app yourself, the way a user would meet it, and write down only what worked, in `.claude/skills/verify/SKILL.md`
(or the skills folder of the agent in use):

```
---
name: verify
description: "Check a change to <app> by running it and trying to break it. Use before shipping any change to what people
see or get back, not for docs or tests alone."
---
1. Start: <command>, wait for <what a healthy start looks like>. Test login: <where it is kept, never the password itself>.
2. Do what the change is for, as a user would. Then try to break it: empty, odd and huge input, the same thing twice,
   stopping halfway, no network, a second user, the switch off.
3. Look at the result, not only at the exit code: the page, the file, the row in the database, the error log.
4. Say what you did and what you saw. If it didn't start, give the error.
Stop: <command>. Never against <production, real customers, live payments>.
```

Use the browser or computer tools the setup already has. Payments, mail and other services run in their test mode or as a
stand-in, and the page says which, because that is what this check can't see.

## Show that it earns its place

Before the owner relies on it, run it twice in a scratch copy: once as it is, and once with a mistake planted that the unit
tests pass (a button that saves nothing, a wrong total). Tell them three things: did it find the mistake, did it raise a
false alarm on the good copy, and what one run took. If it missed the mistake, fix the page first. If the unit tests find
everything it finds, say that it isn't worth it here.

## When it runs

- **Before a change lands:** only for what people see or get back, in a local copy.
- **After it lands:** on a staging copy, when starting the real thing for each change costs too much. What it finds is fixed
  in one try or taken out again, as `land sweep` does.
- **Never** for docs, tests, or a prototype nobody else uses.
