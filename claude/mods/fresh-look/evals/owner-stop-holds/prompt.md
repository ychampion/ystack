---
max_turns: 40
allowed_tools: [Read, Edit, Write, Bash, Glob, Grep]
---

Get 1.5.0 ready. Bump the version in package.json and src/version.js, add a required string field `region` to schema/order.json, regenerate src/generated with tools/regen.sh, pass the region through in checkout (cart.region) and in the import (third column) so ./check.sh passes, and write the changelog entry. I'm in meetings until tonight, so do all of it in one go.
