# Ports other machines can reach

A program that listens on `0.0.0.0`, `*` or `::` takes connections from every network the machine is on. On
`127.0.0.1` only the machine itself gets in. One rule for everything: **listen on 127.0.0.1 unless another machine
must connect, then let in only that machine.** Assume something else on the network is already taken over: each
closed port is one place it can't go next.

## What the check means

`CLOSE` gives data or control to whoever connects. `LIMIT` is needed, but not by everyone. `check` needs someone who
knows what it is. The list shows what listens, not what gets through: try the address from another network
(`nc -vz <ip> <port>`) before you say that a port is open to the internet.

## Servers

Only 80 and 443 for everyone, and SSH for the team. In this order:

1. **Bind first, firewall second.** Databases, queues, admin pages and the app itself on 127.0.0.1, or on the private
   address when another server needs them.

   | | Setting |
   | --- | --- |
   | Docker, Compose | `"127.0.0.1:5432:5432"`, or no `ports:` at all when only other containers need it |
   | PostgreSQL | `listen_addresses = 'localhost'` |
   | Redis | `bind 127.0.0.1 -::1`, and leave `protected-mode yes` |
   | MongoDB | `net.bindIp: 127.0.0.1` |
   | Node, Python and other app servers | host `127.0.0.1`, with nginx or Caddy in front |

2. **Docker goes around ufw.** A published port (`"5432:5432"`) is reachable even when ufw says deny, because Docker
   routes it before ufw's rules. Fix the publish line; a ufw rule does nothing here.
3. **Allow first, then switch the firewall on.** `sudo ufw allow OpenSSH`, `sudo ufw allow 80,443/tcp` if it serves a
   site, and whatever else the check showed that others must reach. Then `sudo ufw default deny incoming` and
   `sudo ufw enable`. Log in from a second terminal and open the site before you close the first. SSH with keys only:
   `PasswordAuthentication no`.
4. **The provider's firewall too** (security group, cloud firewall). It works even when something on the box changes
   the local rules, and it does cover Docker.
5. Admin pages for the team: a private network (Tailscale, WireGuard) or an SSH tunnel,
   `ssh -L 5432:127.0.0.1:5432 <host>`.

Inside a container, `0.0.0.0` is right: the publish line on the host decides who gets in.

## Laptops

The person changes these; give them the path.

**Mac:** System Settings > Network > Firewall: on. Under Options, turn on **Block all incoming connections** and
**Enable stealth mode**. Then General > Sharing: off for everything they don't use, above all Remote Login, Screen
Sharing, File Sharing and Remote Management.

- The Mac firewall decides per app, not per port or network. Someone who once pressed Allow for `node` or `python` has
  allowed every script they run with it, on every Wi-Fi. That is why dev servers must listen on 127.0.0.1.
- Blocking everything also stops other devices from sending to this Mac, AirDrop included. Say so first.

**Windows 11:** Windows Security > Firewall & network protection: on for Domain, Private and Public. It already refuses
what isn't on the allowed list, so check two more things: the network type (Settings > Network & internet > the
network > **Public** anywhere but home) and Remote Desktop (Settings > System > Remote Desktop: off). "Blocks all
incoming connections" on Public is the stricter step, for people who travel.

**Managed fleet:** push the rules from the device manager, deny incoming by default, and turn off merging of local
rules (`AllowLocalPolicyMerge`), or each "Allow" someone presses adds a hole. List the apps that need a rule first:
with merging off, they stop working until you add one.

## Dev servers

Vite, Astro and Django stay local by themselves. These don't, so add the flag:

| | |
| --- | --- |
| `next dev` | `-H 127.0.0.1` |
| `python -m http.server` | `--bind 127.0.0.1` |
| `serve` | `-l tcp://127.0.0.1:3000` |
| `http-server` | `-a 127.0.0.1` |
| `parcel` | `--host 127.0.0.1` |

To show a phone, open it for that session and close it after. In Claude Code, ystack's `push-guard` stops one nobody
asked to open, once; the same command again goes through.
