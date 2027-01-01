# DNS that refuses known bad sites

Every link starts with a DNS lookup. A filtering resolver doesn't answer for known phishing and malware sites, so the
click fails whatever the app or browser, and so does a download that an agent or a script starts. It doesn't stop a
site nobody has reported yet.

| Who | Use | Why |
| --- | --- | --- |
| One person, a server, a very small team | [Quad9](https://docs.quad9.net/): `9.9.9.9`, `149.112.112.112` | Free, no account |
| A team that wants its own block list and a log of what was blocked | [NextDNS](https://nextdns.io) or a similar service | One profile for the team, installed on each device |
| A company with managed devices | The DNS filter in the security product it already pays for | Pushed by the device manager, so nobody can forget it |

Look up current plans and prices before you name one: these products are renamed and retired often.

## Set it up

- On the **device**, not only the office router: a laptop leaves the building. Use the service's app or profile; it
  encrypts the lookups too.
- Linux server with systemd, in `/etc/systemd/resolved.conf`, then `sudo systemctl restart systemd-resolved`:

  ```
  [Resolve]
  DNS=9.9.9.9#dns.quad9.net 149.112.112.112#dns.quad9.net
  DNSOverTLS=yes
  Domains=~.
  ```

  Skip this where the provider's own DNS resolves private names (AWS, GCP, Kubernetes), or those names stop working.
- **Browsers can go around it.** Chrome, Edge and Firefox have their own "secure DNS". Set it to the current provider,
  or to the same service.
- A company VPN or Tailscale often sets DNS as well. Check again with it on.

## Check that it works

```bash
dig +short txt proto.on.quad9.net.   # an answer such as doh or dot: lookups go to Quad9. Empty: they don't
dig isitblocked.org                  # NXDOMAIN with AUTHORITY: 0: the block works
```

Windows: `Resolve-DnsName -Type txt proto.on.quad9.net.` In the browser, open `on.quad9.net`; that also shows a browser
that goes around it. Other services have a test page of their own.

When something legitimate is blocked, allow that one name in the service. Don't turn the filter off.
