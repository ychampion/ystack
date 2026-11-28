# Good doc

Sessions are revoked within 15 s of sign-out. <!-- tested: revoke_check.txt#revokes within 15 s -->

<!-- measured: bench.json -->
Builds are 3x faster than the old pipeline.

We guarantee the key never leaves the machine. <!-- claim-ok: enforced by the egress test job -->

Plain sentences without numbers pass, and so does code:

```text
retries within 5 s
```

An inline `timeout within 30 s` is code, not a claim.
