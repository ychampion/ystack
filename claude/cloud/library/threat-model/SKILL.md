---
name: threat-model
description: >-
  Write docs/SECURITY.md for a project by interview, one question at a time with a best guess each:
  what is worth protecting, who would attack it, where trust changes hands, what is not a concern, and
  what an agent may do without asking. Use for "write a threat model", "what should we worry about",
  "Claude keeps refusing or warning about security here", or before security-sensitive work in a
  project with no such document. Also offers PRODUCT.md and DESIGN.md when missing. To check a diff,
  use `secure-diff`.
---

# Threat model

With nothing written down, an agent assumes the worst case: a local test tool gets the caution of a
bank, and real risks get no more. One page fixes both. The two sections that save the most time are
**Not a concern here** and **What an agent may do without asking**, so they are never left empty.

## 1. Read first

Read the README, the entry points, the auth code, the deploy config, what is stored and where, and an
existing SECURITY.md in the root, `docs/` or `.claude/`. Write down privately, with file names:

- what comes in from outside (requests, uploads, webhooks, dependencies, model output, other agents),
- what is stored or can be spent (user data, keys, money, reputation),
- who can already do what.

Done when each question below has a guess you can defend from the code.

## 2. Interview

One question per message, the one that changes the document most first. Each carries your best guess,
so "yes" is an answer:

```
Who could attack this? My guess: strangers on the internet through the public upload form, and nobody
inside the team. (The form in src/upload.ts takes files without a login.) Right?
```

Cover these, and skip any the code or an earlier answer settles:

1. **Assets.** What would hurt most if it leaked, changed or went away?
2. **Attackers.** Who, with what access? Who is trusted?
3. **Boundaries.** Where does untrusted input become trusted?
4. **Stage.** Is this live with real users' data, internal, or a prototype? Most over-caution comes
   from an agent not knowing this.
5. **Not a concern.** Offer a list from the code: "the admin tool runs only on your laptop, so login
   and rate limits don't matter there. Right?"
6. **Free to do.** Offer a list: "write and run exploit tests against the local server, use the test
   keys in `.env.test`, reset the dev database. All fine without asking?"
7. **Ask first.** The few steps that need the person every time.

Stop when the next answer would not change the page, usually after 4-7 questions.

## 3. Write docs/SECURITY.md

If the project has a SECURITY.md for reporting vulnerabilities, leave it as it is and write this one
beside it in `docs/`. Under 80 lines, each line specific to this project:

```markdown
# Security

_Agreed with <who> on <date>. Read this before you hold back, warn or add a safeguard._

## What we protect
- <asset>: <where it lives>, <what happens if it leaks or is lost>

## Who attacks, and who is trusted
- <attacker>: <their access>, <what they want>
- Trusted: <people, services, inputs>

## Trust boundaries
- <where untrusted input comes in> -> <the check that makes it trusted> (<file>)

## Not a concern here
- <thing an agent would worry about>: <why it does not matter here>

## What Claude may do without asking
- <step>, <where>

## Ask first
- <step>: <why>
```

- Write down what the person said, not what is usual. A guess they did not confirm goes under a last
  heading, `## Open`, never into "may do without asking".
- No secrets, no unfixed holes with directions: the file is in the repository. Note a hole you found
  while reading to the person instead.

## 4. Check it and hook it up

Take three real things an agent did or could do here (one it should just do, one to ask about, one
never) and see whether the page alone answers each. Fix the line that doesn't.

Then offer one line for CLAUDE.md or AGENTS.md, and add it on a yes:
`Security: docs/SECURITY.md says what we worry about, what we don't, and what you may do unasked.`
ystack's `fresh-look` mod, with `securityDoc` on, shows the fitting part whenever Claude holds back
for security.

## 5. PRODUCT.md and DESIGN.md

If either is missing, offer both in one question, each a page, by the same interview:

- **PRODUCT.md**: who it is for, the problem in their words, what it does today, what it will not do,
  how we know it works.
- **DESIGN.md**: what it should feel like, type, colour and spacing in use now, components to reuse,
  what never to ship.

Write only the ones the person wants. Unlike the threat model, these hold taste and strategy: when the
person has no answer, leave the line out.
