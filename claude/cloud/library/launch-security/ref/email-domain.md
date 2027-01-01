# Email on your own domain

Three DNS records stop strangers from sending mail as you, and keep your own mail out of spam:

- **SPF** lists the servers that may send with your domain as the return address.
- **DKIM** signs each mail with a key whose public half is in DNS. It survives forwarding; SPF doesn't.
- **DMARC** says what to do when neither passes for the domain in the visible From line, and sends you reports.

Mail passes DMARC when SPF **or** DKIM passes for a domain that matches the From line. DKIM is the one to get right
for every service. Gmail wants SPF or DKIM from everyone, and all three from anyone who sends 5,000 or more a day to
Gmail addresses. Outlook.com asks the same of senders that size.

## 1. List who sends

Search the repo, then ask once: the mailbox host (Google Workspace, Microsoft 365), app mail (Resend, Postmark,
SendGrid, SES), newsletters, support desk, billing, CRM. A sender you miss is the one whose mail is lost later.

## 2. SPF: one record, short

One TXT record on the domain that starts `v=spf1`. Two records count as none. At most 10 DNS lookups in total,
counting those inside each `include`; the script counts them.

| Mailbox host | Record, as its own docs give it |
| --- | --- |
| Google Workspace | `v=spf1 include:_spf.google.com ~all` |
| Microsoft 365 | `v=spf1 include:spf.protection.outlook.com -all` |
| No mail at all | `v=spf1 -all` |

- **Most app mail services don't belong in this record.** Resend, SendGrid and Postmark send with a return address on
  a subdomain or on their own domain, and SPF is checked there. Add the subdomain records they ask for and leave the
  main record alone. An `include` for them uses up lookups and lets their other customers' servers pass for you.
- `~all` or `-all`: both fail an unlisted server, and DMARC treats them the same. Some receivers refuse at `-all`
  before they look at DKIM, so forwarded mail can be lost and never shows in your reports. Use what the mailbox host
  says, and `-all` on a domain that sends nothing. Never `?all` or `+all`.

## 3. DKIM: every service, its own key

Turn it on in each service and add what it shows, one TXT or a few CNAME records at `<selector>._domainkey`. 2048 bits
where offered. Google Workspace also needs **Start authentication** pressed once the record is in DNS. On Cloudflare,
set these CNAME records to "DNS only".

Prove it with a real mail to a Gmail address: **Show original** must say `DKIM: PASS` with *your* domain, and
`DMARC: PASS`. A pass for the service's own domain doesn't help you.

## 4. DMARC: three stages

One TXT record at `_dmarc.<domain>`. Current standard: RFC 9989 (May 2026).

| Stage | Record | Stay at least |
| --- | --- | --- |
| 1. Watch | `v=DMARC1; p=none; np=reject; rua=mailto:dmarc@<domain>` | a month |
| 2. Spam folder | `v=DMARC1; p=quarantine; np=reject; rua=mailto:dmarc@<domain>` | a month |
| 3. Refuse | `v=DMARC1; p=reject; sp=reject; rua=mailto:dmarc@<domain>` | for good |
| No mail at all | `v=DMARC1; p=reject; sp=reject` | from day one |

- Move on when the reports show every real sender passing, not only when the month is over. Cover a full billing
  cycle: invoices are the sender people forget.
- `np` covers subdomains that don't exist. Nobody real sends from those, so it is safe at `reject` from the start.
- `sp` covers subdomains that do exist. Left out, they follow `p`.
- Don't ramp up with `pct=25`. The new standard dropped `pct`, and receivers that follow it apply the policy to all
  mail. `t=y` is the new test switch: the policy acts one step weaker than written.
- Reports are XML files, one or more a day. Send them to a group or a report reader. An address on another domain
  works only if that domain publishes `<your domain>._report._dmarc.<theirs>`; the script checks.
- People who post to mailing lists from this domain (open source, standards groups) can lose those posts at
  `p=reject`, and the standard advises against it for such domains. Ask; then stay at `quarantine`, or post from
  another domain.

Put the date of the next stage where the person will see it (an issue, a calendar entry). Stage 1 only watches: a
domain left there is as easy to fake as before.

## 5. The other domains

Every domain they own can be faked: the `.io` and `.ai` spares, the old name. Give each one the two "no mail at all"
records the same day; there is nothing to watch for first.

Newsletters and cold mail go out from a subdomain or a second domain, so a bad week there doesn't sink invoices and
password resets.
