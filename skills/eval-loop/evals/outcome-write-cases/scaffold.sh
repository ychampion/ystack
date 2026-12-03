#!/usr/bin/env bash
mkdir -p changelog-voice
cat > changelog-voice/SKILL.md <<'EOF'
---
name: changelog-voice
description: >-
  Rewrite changelog entries for users: drop internals, lead with what changed for them, breaking
  changes first. Use for "write the changelog", "release notes for v2", "clean up CHANGELOG.md".
---

# Changelog voice

1. Read the entries since the last release.
2. Drop refactors, CI and dependency bumps unless users notice them.
3. Put breaking changes first, each with the action the user must take.
4. One line per change, starting with a verb in the past tense.
EOF
