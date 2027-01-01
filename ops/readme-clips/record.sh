#!/usr/bin/env bash
# Records what the README clips are drawn from. Linux, with claude, node, git and python3 (with pyte) installed.
# ops/readme-clips/record.sh <output folder>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# home.sh moves HOME, and Python would look there for a pyte installed with `pip install --user`.
PYTHONUSERBASE=$(python3 -m site --user-base) && export PYTHONUSERBASE
python3 -c 'import pyte'
mkdir -p "$1"
out=$(cd "$1" && pwd)
work=$(mktemp -d)
stand_in=
trap 'kill $stand_in 2>/dev/null || true; rm -rf "$work"' EXIT

serve() { # <requests folder> [command]
  kill $stand_in 2>/dev/null || true
  node "$here/stand-in.mjs" "$@" & stand_in=$!
  sleep 1
}
fetch() { # <owner/repo> <commit> <folder>
  git init -q "$3"
  git -C "$3" fetch -q --depth 1 "https://github.com/$1" "$2"
  git -C "$3" checkout -q FETCH_HEAD
}
last() { ls "$1"/*.json | tail -1; }

fetch expressjs/body-parser 3767560e6de1fa7f981590545d4b1190890f5391 "$work/body-parser"
(cd "$work/body-parser" && npm install --ignore-scripts --no-audit --no-fund > /dev/null 2>&1)

# 1. One test run: the text Claude Code sends the model, with and without output-diet.
for side in without with; do
  serve "$work/tests-$side" 'npm test'
  (
    . "$here/home.sh" "$work/home-tests-$side" "$work/body-parser"
    cd "$work/body-parser"
    [ $side = without ] || claude plugin install output-diet --marketplace ychampion/ystack > /dev/null
    claude -p 'run the tests' --allowedTools 'Bash(npm test)' < /dev/null
  )
  cp "$(last "$work/tests-$side")" "$out/tests-$side.json"
done

# 2. The first call of a session with three skill packs installed, with and without prompt-diet.
fetch anthropics/skills 719bc4d770751e89b8937629f83a2f87bcdef070 "$work/skills-1"
fetch obra/superpowers 522986dabe61efd8bee711a6ffe30df679cf6195 "$work/skills-2"
fetch mattpocock/skills 558baad362af1352fb24c7998d758ba15ed8d581 "$work/skills-3"
for side in without with; do
  serve "$work/skills-$side"
  (
    . "$here/home.sh" "$work/home-skills-$side" "$work/body-parser"
    cd "$work/body-parser"
    mkdir -p "$CLAUDE_CONFIG_DIR/skills"
    find "$work"/skills-[123] -name SKILL.md | sort | while read -r f; do
      d=$(dirname "$f")
      cp -rn "$d" "$CLAUDE_CONFIG_DIR/skills/$(basename "$d")" 2> /dev/null || true
    done
    [ $side = without ] || claude plugin install prompt-diet --marketplace ychampion/ystack > /dev/null
    claude -p hi < /dev/null
  )
  cp "$(last "$work/skills-$side")" "$out/skills-$side.json"
done

# 3. The install, as typed.
serve "$work/install"
home=$work/home-install
fetch expressjs/body-parser 3767560e6de1fa7f981590545d4b1190890f5391 "$home/my-app"
(
  . "$here/home.sh" "$home" "$home/my-app"
  cd "$home/my-app"
  python3 "$here/record.py" "$work/first.cast" 112x30 "$here/first.json" -- claude > /dev/null
  python3 "$here/record.py" "$out/install.cast" 112x30 "$here/install.json" -- claude
)
claude --version > "$out/version.txt"
