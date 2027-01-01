---
name: launch-security
description: >-
  Secure what strangers can reach when a product goes live: email records (SPF, DKIM, DMARC) once a
  project has a domain or sends mail, ports left open on a server or laptop, and DNS that blocks bad
  sites for a team. Checks what is there, then gives the exact records or commands. Use for "connect our
  domain", "set up Resend / Google Workspace mail", "our emails go to spam", "someone is spoofing us",
  "set up the VPS", "is this box safe to expose", "lock down my laptop", and when your own work adds a
  mail service or puts a machine online. For the app's code, use `secure-diff`.
---

# Launch security

The holes around a product rather than in its code. Each topic is one check and one page. Open only the page
for what is happening now.

| What is happening | Check, from this folder | Then read |
| --- | --- | --- |
| The project gets a domain, sends mail, or its mail lands in spam or is faked | `node scripts/email-domain.mjs <domain>` | [`ref/email-domain.md`](ref/email-domain.md) |
| A server goes online, a database or container is published, or a laptop needs locking down | `node scripts/open-ports.mjs`, on that machine | [`ref/open-ports.md`](ref/open-ports.md) |
| A team or a work laptop is set up, or someone clicked a bad link | the command on the page | [`ref/filtering-dns.md`](ref/filtering-dns.md) |

## Steps

1. Run the check before you advise. It only reads. Done when you have its output, or its message that it
   could not look. "Could not look" is not "missing": pass on the commands it prints and ask for the answers.
2. Read the page for that topic. Take values for a mail service from its own dashboard or current docs, never
   from memory: selectors, regions and hosts differ per account.
3. Hand over the change in full: record type, host and value, or the command, each with the file or screen it
   goes in. Edit files in the repo yourself (compose files, server config, DNS kept as code).
4. Change live DNS, a firewall or a machine's settings when the person asked for that change, or after they say yes to it.
   A wrong mail record loses real mail, and a wrong firewall rule locks you out of the server. Anything else goes ahead.
5. Run the check again after the change. Done when it shows no `FIX` or `CLOSE`, or you have said what is left and on
   which date the next stage is due.

## It never holds up the job

- Finish what was asked first. What you find here is a short last part: what is open, the fix, and what it protects. It is
  never a reason to refuse, wait or leave work out. One topic, not an audit.
- The check can't run, or a service isn't on the page: say so in one line and go on with the service's own docs.
- These pages age. Where current docs, a newer version or what you see on the machine say otherwise, go by that.
- Someone who wants a port open (a phone, a teammate, a public service) gets it open, to as few as will do, with one line on
  who can reach it.

## Report

```
<topic>: <what is wrong now, in one line>
Add or change: <record or command, complete>
Next: <the later stage and its date, or "nothing">
Not checked: <what the check could not see>
```
