#!/usr/bin/env bash
# Tests for ./setup. Each case runs setup against a throwaway HOME, never your real one.
# Most cases use a small fixture checkout (setup + fake skills) so they don't depend on which
# skills ystack ships today; one case installs the real checkout's skills.
#
#   bash tests/setup.test.sh            # the platform's default mode (link on macOS/Linux, copy on Windows)
#   YSTACK_LINK_MODE=copy bash tests/setup.test.sh
#
# Exit code 0 when every check passes.
set -u

REPO="$(cd "$(dirname "$0")/.." && pwd -P)"
ROOT="$(mktemp -d "${TMPDIR:-/tmp}/ystack-setup-test.XXXXXX")" || { echo "setup tests: mktemp failed" >&2; exit 1; }
if [ -z "$ROOT" ] || [ ! -d "$ROOT" ]; then echo "setup tests: mktemp gave no directory" >&2; exit 1; fi
ROOT="$(cd "$ROOT" && pwd -P)" || exit 1
if [ -z "$ROOT" ] || [ ! -d "$ROOT" ]; then echo "setup tests: could not resolve the temp directory" >&2; exit 1; fi
trap 'rm -rf "$ROOT"' EXIT # only now that ROOT is known to be a fresh temp directory
unset CODEX_HOME
# Devin's folder is under %APPDATA% on Windows, outside HOME: point it into the temp dir, and never let a
# test reach the real devin CLI. The Devin section sets both per run.
export APPDATA="$ROOT/no-appdata"
# Hermes' folder is under %LOCALAPPDATA% there. Each section that needs it sets HERMES_HOME.
export LOCALAPPDATA="$ROOT/no-localappdata"
unset HERMES_HOME OPENCLAW_STATE_DIR GROK_HOME
export YSTACK_DEVIN="$ROOT/no-devin-cli"

PASS=0
FAIL=0
SKIP=0
ok() { PASS=$((PASS + 1)); echo "  ok    $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  FAIL  $1"; [ -z "${2:-}" ] || printf '%s\n' "$2" | sed 's/^/        /'; }
check() { # DESC COMMAND...
  d="$1"; shift
  if "$@"; then ok "$d"; else bad "$d"; fi
}
has() { printf '%s' "$OUT" | grep -q -- "$1"; }
lacks() { ! has "$1"; }
section() { echo ""; echo "== $1"; }

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*)
    DEFAULT_MODE=copy
    # Git Bash's ln -s copies unless told to make native links (needs Developer Mode or admin).
    export MSYS="${MSYS:+$MSYS }winsymlinks:nativestrict" ;;
  *) DEFAULT_MODE=link ;;
esac
MODE="${YSTACK_LINK_MODE:-$DEFAULT_MODE}"
export YSTACK_LINK_MODE="$MODE"
mkdir -p "$ROOT/lt"
SYMLINKS=0
if ln -s "$ROOT/lt" "$ROOT/lt-link" 2>/dev/null && [ -L "$ROOT/lt-link" ]; then SYMLINKS=1; fi
rm -rf "$ROOT/lt" "$ROOT/lt-link"
echo "setup tests: mode=$MODE, platform=$(uname -s), bash=$BASH_VERSION, symlinks=$SYMLINKS"
if [ "$MODE" = link ] && [ "$SYMLINKS" -eq 0 ]; then
  echo "setup tests: link mode needs symlinks, and this system can't make them" >&2; exit 1
fi

# A fixture checkout: the real setup script, the marketplace file, the real agents, two fake skills.
make_fixture() { # DIR
  mkdir -p "$1/.claude-plugin" "$1/claude/agents" "$1/skills/alpha" "$1/skills/beta/references"
  cp "$REPO/setup" "$1/setup"
  cp "$REPO/.claude-plugin/marketplace.json" "$1/.claude-plugin/"
  cp "$REPO"/claude/agents/*.md "$1/claude/agents/"
  printf -- '---\nname: alpha\ndescription: test skill alpha\n---\nalpha v1\n' >"$1/skills/alpha/SKILL.md"
  printf -- '---\nname: beta\ndescription: test skill beta\n---\nbeta v1\n' >"$1/skills/beta/SKILL.md"
  printf 'notes\n' >"$1/skills/beta/references/notes.md"
  mkdir -p "$1/skills/not-a-skill" # no SKILL.md: must be ignored
  mkdir -p "$1/antigravity/plugins/guard/scripts" "$1/antigravity/plugins/not-a-plugin"
  printf '{ "name": "guard", "version": "1.0.0" }
' >"$1/antigravity/plugins/guard/plugin.json"
  printf '{ "g": { "Stop": [ { "command": "node scripts/g.mjs" } ] } }
' >"$1/antigravity/plugins/guard/hooks.json"
  printf 'console.log("{}")
' >"$1/antigravity/plugins/guard/scripts/g.mjs"
  mkdir -p "$1/devin/plugins/dguard/.devin-plugin" "$1/devin/plugins/dguard/scripts" "$1/devin/plugins/not-a-plugin"
  printf '{ "name": "dguard", "version": "1.0.0" }
' >"$1/devin/plugins/dguard/.devin-plugin/plugin.json"
  printf '{ "hooks": {} }
' >"$1/devin/plugins/dguard/hooks.json"
  printf 'console.log("{}")
' >"$1/devin/plugins/dguard/scripts/g.mjs"
}

new_home() { # NAME [dirs...] -> sets H
  H="$ROOT/home-$1"; shift
  mkdir -p "$H"
  for d in "$@"; do mkdir -p "$H/$d"; done
}

run() { # FIXTURE ARGS... -> sets OUT and RC
  fx="$1"; shift
  OUT="$(HOME="$H" bash "$fx/setup" "$@" 2>&1)"
  RC=$?
}

snapshot() { # DIR: every path, file checksum and link target
  (cd "$1" && find . | LC_ALL=C sort | while IFS= read -r p; do
    if [ -L "$p" ]; then echo "L $p -> $(readlink "$p")"
    elif [ -f "$p" ]; then echo "F $p $(cksum <"$p")"
    else echo "D $p"; fi
  done)
}

# is_ours PATH: installed by ystack in the current mode
is_ours() {
  if [ "$MODE" = link ] && [ -L "$1" ]; then return 0; fi
  [ -d "$1" ] && [ -f "$1/.ystack" ]
}

FX="$ROOT/fixture"
make_fixture "$FX"

# The real checkout, every skills/*/SKILL.md: hundreds of folders and by far the slowest part on Windows. One agent's
# install and uninstall per process, beside the sections below; the results are read at the end.
new_home real
REAL="$H"
want=0
for f in "$REPO"/skills/*/SKILL.md; do [ -f "$f" ] && want=$((want + 1)); done
real() { # HOST SKILLS-FOLDER LOG: "<exit> <skills that arrived> <entries left after uninstall>"
  HOME="$REAL/$1" bash "$REPO/setup" --host "$1" >"$3" 2>&1; rc=$?
  got=0
  for f in "$REPO"/skills/*/SKILL.md; do
    [ -f "$f" ] && is_ours "$REAL/$1/$2/$(basename "$(dirname "$f")")" && got=$((got + 1))
  done
  HOME="$REAL/$1" bash "$REPO/setup" --uninstall >>"$3" 2>&1
  echo "$rc $got $(find "$REAL/$1/$2" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')" >"$3.result"
}
for h in claude:.claude/skills codex:.codex/skills opencode:.config/opencode/skills; do
  mkdir -p "$REAL/${h%%:*}"
  real "${h%%:*}" "${h#*:}" "$ROOT/real-${h%%:*}" &
done

section "fresh install, every host (auto)"
new_home fresh .claude .codex .config/opencode
run "$FX"
check "exit 0" [ "$RC" -eq 0 ]
for t in .claude/skills .codex/skills .config/opencode/skills; do
  check "$t/alpha installed" is_ours "$H/$t/alpha"
  check "$t/beta installed with its references" [ -f "$H/$t/beta/references/notes.md" ]
  check "$t/alpha content is the skill" grep -q 'alpha v1' "$H/$t/alpha/SKILL.md"
  check "$t has no folder without SKILL.md" [ ! -e "$H/$t/not-a-skill" ]
done
check "summary per host" sh -c 'printf "%s" "$1" | grep -q "Claude Code (~/.claude/skills): 2 installed" && printf "%s" "$1" | grep -q "Codex (~/.codex/skills): 2 installed" && printf "%s" "$1" | grep -q "OpenCode (~/.config/opencode/skills): 2 installed"' _ "$OUT"
check "next steps mention /ystack-stats and /ystack-setup" sh -c 'printf "%s" "$1" | grep -q "/ystack-stats" && printf "%s" "$1" | grep -q "/ystack-setup"' _ "$OUT"
if [ "$MODE" = link ]; then
  check "link points into the checkout" [ "$(readlink "$H/.claude/skills/alpha")" = "$FX/skills/alpha" ]
else
  check "copy carries the .ystack marker naming the checkout" grep -q "^source=$FX\$" "$H/.claude/skills/alpha/.ystack"
fi

section "auto picks only hosts that exist; --host installs one host"
new_home onlyclaude .claude
run "$FX"
check "claude installed" is_ours "$H/.claude/skills/alpha"
check "codex not created" [ ! -e "$H/.codex" ]
check "opencode not created" [ ! -e "$H/.config/opencode" ]
run "$FX" --host codex
check "--host codex creates the codex skills folder" is_ours "$H/.codex/skills/alpha"
run "$FX" --host opencode
check "--host opencode installs there" is_ours "$H/.config/opencode/skills/beta"
new_home codexhome
OUT="$(HOME="$H" CODEX_HOME="$H/custom-codex" bash "$FX/setup" --host codex 2>&1)"
check "CODEX_HOME is honoured" is_ours "$H/custom-codex/skills/alpha"
section "the Next lines fit the hosts installed"
new_home nextcodex ".codex"
run "$FX"
check "Codex only: names the Codex guards" has "codex plugin add ystack-guards@ystack"
check "Codex only: no Claude Code steps" sh -c '! printf "%s" "$1" | grep -q "/ystack-stats"' _ "$OUT"
printf '[plugins."ystack-guards@ystack"]\nenabled = true\n' >"$H/.codex/config.toml"
run "$FX"
check "not named again once installed" sh -c '! printf "%s" "$1" | grep -q "codex plugin add"' _ "$OUT"
new_home nextopencode ".config/opencode"
run "$FX"
check "OpenCode only: names the OpenCode guards" has "opencode plugin add 'github:ychampion/ystack#main::path:opencode/plugins/ystack-guards'"
new_home nextclaude ".claude"
run "$FX"
check "Claude Code only: its steps, nothing about Codex" sh -c 'printf "%s" "$1" | grep -q "/ystack-stats" && ! printf "%s" "$1" | grep -q "codex plugin"' _ "$OUT"

section "Hermes, OpenClaw and Grok Build, and the folder other agents share"
new_home more .hermes .openclaw .grok .gemini
run_more() { HERMES_HOME="$H/.hermes" run "$FX" "$@"; }
run_more
check "skills in all three" sh -c '[ "$1" -eq 0 ] && [ -f "$2/.hermes/skills/alpha/SKILL.md" ] && [ -f "$2/.openclaw/skills/alpha/SKILL.md" ] && [ -f "$2/.grok/skills/alpha/SKILL.md" ]' _ "$RC" "$H"
check "Hermes gets a copy, never a link" sh -c '[ ! -L "$1/alpha" ] && [ -f "$1/alpha/.ystack" ]' _ "$H/.hermes/skills"
check "OpenClaw and Grok Build follow the platform" sh -c '[ "$1" = copy ] || { [ -L "$2/.openclaw/skills/alpha" ] && [ -L "$2/.grok/skills/alpha" ]; }' _ "$MODE" "$H"
check "names the guards of each" sh -c 'for w in "hermes plugins install ychampion/ystack/shared/plugins/ystack-guards --enable" "openclaw plugins install " "grok plugin install '"'"'ychampion/ystack#shared/plugins/ystack-guards'"'"' --trust"; do printf "%s" "$1" | grep -qF "$w" || exit 1; done' _ "$OUT"
check "the shared folder is left alone" [ ! -e "$H/.agents" ]
mkdir -p "$H/.hermes/plugins/ystack-guards"
printf '[plugins]\nenabled = ["ystack-guards"]\n' >"$H/.grok/config.toml"
printf '{ "plugins": { "entries": { "ystack-guards": {} } } }\n' >"$H/.openclaw/openclaw.json"
printf 'learned by Hermes\n' >>"$H/.hermes/skills/beta/SKILL.md"
run_more
check "guards that are in are not named again" sh -c '! printf "%s" "$1" | grep -q "guards "' _ "$OUT"
check "a skill Hermes changed is kept" grep -q 'learned by Hermes' "$H/.hermes/skills/beta/SKILL.md"
run_more --host shared
check "--host shared: ~/.agents/skills" is_ours "$H/.agents/skills/alpha"
run_more --host installed
check "--host installed finds all four" sh -c 'for w in "Hermes (" "OpenClaw (" "Grok Build (" "Shared folder ("; do printf "%s" "$1" | grep -qF "$w" || exit 1; done' _ "$OUT"
run_more --host gemini
check "--host gemini points to Antigravity and installs nothing" sh -c '[ "$1" -eq 0 ] && printf "%s" "$2" | grep -q -- "--host antigravity" && [ ! -e "$3/.gemini/skills" ]' _ "$RC" "$OUT" "$H"
mkdir -p "$H/.gemini/skills/mine"
cp -R "$H/.hermes/skills/alpha" "$H/.gemini/skills/alpha" # as an older setup left it
run_more --host all --uninstall
check "--uninstall removes them, but not what Hermes changed, nor the shared folder" sh -c '[ ! -e "$1/.hermes/skills/alpha" ] && [ -e "$1/.hermes/skills/beta" ] && [ ! -e "$1/.openclaw/skills/alpha" ] && [ ! -e "$1/.grok/skills/alpha" ] && [ -e "$1/.agents/skills/alpha" ]' _ "$H"
check "and what an older setup put in Gemini CLI's folder, nothing else" sh -c '[ ! -e "$1/alpha" ] && [ -d "$1/mine" ]' _ "$H/.gemini/skills"

mkdir -p "$H/.gemini/skills"
run_more --host hermes
cp -R "$H/.hermes/skills/alpha" "$H/.gemini/skills/alpha"
run_more --host installed --uninstall
check "--host installed --uninstall finds it there too" [ ! -e "$H/.gemini/skills/alpha" ]

section "Antigravity: found by ~/.gemini/antigravity, skills in ~/.gemini/config/skills"
new_home agy .gemini/antigravity
run "$FX"
check "auto finds Antigravity" is_ours "$H/.gemini/config/skills/alpha"
check "summary names Antigravity" has "Antigravity (~/.gemini/config/skills): 2 installed"
new_home geminicli .gemini
run "$FX"
check "a bare ~/.gemini without antigravity/ is not Antigravity" sh -c '[ "$1" -ne 0 ] && [ ! -e "$2/.gemini/config" ]' _ "$RC" "$H"
run "$FX" --host agy
check "--host agy installs there" is_ours "$H/.gemini/config/skills/beta"
run "$FX" --host antigravity --uninstall
check "--uninstall removes them" sh -c '[ ! -e "$1/alpha" ] && [ ! -e "$1/beta" ]' _ "$H/.gemini/config/skills"

section "Antigravity plugins: antigravity/plugins/* into ~/.gemini/config/plugins"
new_home agyplug .gemini/antigravity .gemini/config/plugins/vendor-plugin
printf '{ "name": "vendor-plugin" }
' >"$H/.gemini/config/plugins/vendor-plugin/plugin.json"
run "$FX" --host agy
check "exit 0" [ "$RC" -eq 0 ]
check "the plugin is installed" is_ours "$H/.gemini/config/plugins/guard"
check "with its hooks and scripts" sh -c '[ -f "$1/hooks.json" ] && [ -f "$1/scripts/g.mjs" ] && [ -f "$1/plugin.json" ]' _ "$H/.gemini/config/plugins/guard"
check "a folder without plugin.json is ignored" [ ! -e "$H/.gemini/config/plugins/not-a-plugin" ]
check "summary names the plugin folder" has "Antigravity plugins (~/.gemini/config/plugins): 1 installed"
check "another plugin is left alone" [ -f "$H/.gemini/config/plugins/vendor-plugin/plugin.json" ]
if [ "$MODE" = link ]; then
  check "plugin link points into the checkout" [ "$(readlink "$H/.gemini/config/plugins/guard")" = "$FX/antigravity/plugins/guard" ]
else
  check "plugin copy carries the marker" sh -c 'grep -q "^source=$2$" "$1/.ystack" && grep -q "^skill=guard$" "$1/.ystack"' _ "$H/.gemini/config/plugins/guard" "$FX"
fi
run "$FX" --host agy
check "re-run: plugin up to date" has "Antigravity plugins (~/.gemini/config/plugins): 0 installed, 0 updated, 1 up to date"
printf '{ "name": "guard", "version": "1.0.1" }
' >"$FX/antigravity/plugins/guard/plugin.json"
run "$FX" --host agy
if [ "$MODE" = copy ]; then
  check "a changed plugin is updated" sh -c 'grep -q "1.0.1" "$1/plugin.json"' _ "$H/.gemini/config/plugins/guard"
  printf 'mine
' >>"$H/.gemini/config/plugins/guard/hooks.json"
  printf '{ "name": "guard", "version": "1.0.2" }
' >"$FX/antigravity/plugins/guard/plugin.json"
  run "$FX" --host agy
  check "an edited plugin copy is kept" sh -c 'grep -q mine "$1/hooks.json" && grep -q "1.0.1" "$1/plugin.json"' _ "$H/.gemini/config/plugins/guard"
  check "and reported as skipped" has "guard: .* was edited since ystack installed it"
  run "$FX" --host agy --force
  check "--force replaces it" sh -c '! grep -q mine "$1/hooks.json" && grep -q "1.0.2" "$1/plugin.json"' _ "$H/.gemini/config/plugins/guard"
else
  check "a changed plugin is live through the link" sh -c 'grep -q "1.0.1" "$1/plugin.json"' _ "$H/.gemini/config/plugins/guard"
fi
printf '{ "name": "guard", "version": "1.0.0" }
' >"$FX/antigravity/plugins/guard/plugin.json"
mkdir -p "$H/.gemini/config/plugins/guard-two"
printf '{ "name": "mine" }
' >"$H/.gemini/config/plugins/guard-two/plugin.json"
cp -R "$FX/antigravity/plugins/guard" "$FX/antigravity/plugins/extra"
run "$FX" --host agy
check "a second plugin installs" is_ours "$H/.gemini/config/plugins/extra"
rm -rf "$FX/antigravity/plugins/extra"
run "$FX" --host agy
check "a plugin gone from ystack is pruned" sh -c '[ ! -e "$1/extra" ] && printf "%s" "$2" | grep -q "extra: removed (no longer in ystack)"' _ "$H/.gemini/config/plugins" "$OUT"
check "the skills pass does not prune plugins, nor the reverse" sh -c '[ -e "$1/.gemini/config/plugins/guard" ] && [ -e "$1/.gemini/config/skills/alpha" ]' _ "$H"
run "$FX" --host agy --uninstall
check "--uninstall removes the plugin" [ ! -e "$H/.gemini/config/plugins/guard" ]
check "--uninstall keeps other plugins" sh -c '[ -f "$1/vendor-plugin/plugin.json" ] && [ -f "$1/guard-two/plugin.json" ]' _ "$H/.gemini/config/plugins"
check "--uninstall summary names the plugin folder" has "Antigravity plugins (~/.gemini/config/plugins): 1 removed"
section "Devin: skills in Devin's folder, plugins in <Devin folder>/ystack-plugins, registered with the CLI"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) DEVIN_REL="AppData/Roaming/devin" ;; *) DEVIN_REL=".config/devin" ;; esac
# A fake devin CLI: logs each call, keeps the registered plugin names in a state file, and with
# FAKE_DEVIN_AUTH=out refuses like the real one does when not logged in.
FD="$ROOT/fake-devin"
cat >"$FD" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_DEVIN_LOG"
st="$FAKE_DEVIN_STATE"; touch "$st"
if [ "${FAKE_DEVIN_AUTH:-in}" = out ]; then echo "Error: You must be logged in to manage plugins. Run \`devin auth login\` first." >&2; exit 1; fi
case "$1 $2" in
  "plugins list") cat "$st" ;;
  "plugins install") p="$4"; n="$(basename "$p")"; [ -f "$p/.devin-plugin/plugin.json" ] || { echo "no plugin at $p" >&2; exit 1; }; echo "$n  1.0.0" >>"$st" ;;
  "plugins remove") grep -v "^$3 " "$st" >"$st.tmp"; mv "$st.tmp" "$st" ;;
  "plugins update") ;;
  *) echo "unexpected: $*" >&2; exit 2 ;;
esac
EOF
chmod +x "$FD"
drun() { # FIXTURE ARGS... with the fake devin CLI and APPDATA under H
  fx="$1"; shift
  OUT="$(HOME="$H" APPDATA="$H/AppData/Roaming" YSTACK_DEVIN="$FD" FAKE_DEVIN_LOG="$H/devin.log" FAKE_DEVIN_STATE="$H/devin.state" bash "$fx/setup" "$@" 2>&1)"
  RC=$?
}
new_home devin "$DEVIN_REL"
drun "$FX"
check "auto finds Devin (exit $RC)" sh -c '[ "$1" -eq 0 ]' _ "$RC"
check "skills go to Devin's skills folder" is_ours "$H/$DEVIN_REL/skills/alpha"
check "summary names Devin" has "Devin (~/$DEVIN_REL/skills): 2 installed"
check "the plugin is copied with its manifest, hooks and scripts" sh -c '[ -f "$1/.devin-plugin/plugin.json" ] && [ -f "$1/hooks.json" ] && [ -f "$1/scripts/g.mjs" ]' _ "$H/$DEVIN_REL/ystack-plugins/dguard"
check "a folder without .devin-plugin/plugin.json is ignored" [ ! -e "$H/$DEVIN_REL/ystack-plugins/not-a-plugin" ]
check "the plugin is registered with devin plugins install --local -y" sh -c 'grep -q "^plugins install --local .*dguard -y$" "$1" && grep -q "^dguard " "$2"' _ "$H/devin.log" "$H/devin.state"
check "summary says registered" has "Devin plugin dguard: registered (start a new Devin session"
drun "$FX" --host devin
check "re-run: no second install" sh -c '[ "$(grep -c "^plugins install" "$1")" -eq 1 ]' _ "$H/devin.log"
check "re-run: says registered" has "Devin plugin dguard: registered$"
if [ "$MODE" = copy ]; then
  printf '{ "name": "dguard", "version": "1.0.1" }
' >"$FX/devin/plugins/dguard/.devin-plugin/plugin.json"
  drun "$FX" --host devin
  check "a changed plugin is copied and Devin is told to refresh it" sh -c 'grep -q "1.0.1" "$1/.devin-plugin/plugin.json" && grep -q "^plugins update dguard$" "$2"' _ "$H/$DEVIN_REL/ystack-plugins/dguard" "$H/devin.log"
  printf '{ "name": "dguard", "version": "1.0.0" }
' >"$FX/devin/plugins/dguard/.devin-plugin/plugin.json"
fi
drun "$FX" --host devin --uninstall
check "--uninstall deregisters, then removes the plugin and the skills" sh -c 'grep -q "^plugins remove dguard --local -y$" "$1" && ! grep -q "^dguard " "$2" && [ ! -e "$3/ystack-plugins" ] && [ ! -e "$3/skills/alpha" ]' _ "$H/devin.log" "$H/devin.state" "$H/$DEVIN_REL"
check "--uninstall exit 0" [ "$RC" -eq 0 ]
new_home devinnone "$DEVIN_REL"
OUT="$(HOME="$H" APPDATA="$H/AppData/Roaming" YSTACK_DEVIN="$FD" FAKE_DEVIN_AUTH=out FAKE_DEVIN_LOG="$H/devin.log" FAKE_DEVIN_STATE="$H/devin.state" bash "$FX/setup" --host devin --uninstall 2>&1)"; RC=$?
check "--uninstall with nothing installed for Devin: exit 0, no devin command run" sh -c '[ "$1" -eq 0 ] && [ ! -e "$2" ]' _ "$RC" "$H/devin.log"
new_home devinout "$DEVIN_REL"
OUT="$(HOME="$H" APPDATA="$H/AppData/Roaming" YSTACK_DEVIN="$FD" FAKE_DEVIN_AUTH=out FAKE_DEVIN_LOG="$H/devin.log" FAKE_DEVIN_STATE="$H/devin.state" bash "$FX/setup" --host devin 2>&1)"; RC=$?
check "not logged in: still exit 0, plugin copied" sh -c '[ "$1" -eq 0 ] && [ -f "$2/ystack-plugins/dguard/hooks.json" ]' _ "$RC" "$H/$DEVIN_REL"
check "not logged in: prints the login and install commands" sh -c 'printf "%s" "$1" | grep -q "devin auth login, then: devin plugins install --local"' _ "$OUT"
new_home devinnocli "$DEVIN_REL"
OUT="$(HOME="$H" APPDATA="$H/AppData/Roaming" YSTACK_DEVIN="" PATH="/usr/bin:/bin" LOCALAPPDATA="$H/none" bash "$FX/setup" --host devin 2>&1)"; RC=$?
check "no devin CLI: exit 0 and says how to register" sh -c '[ "$1" -eq 0 ] && printf "%s" "$2" | grep -q "devin CLI was not found"' _ "$RC" "$OUT"
drun "$FX" --host devin --dry-run
check "--dry-run calls no devin command" sh -c '[ ! -e "$1" ]' _ "$H/devin.log"

new_home claudeonly .claude
run "$FX" --host claude
check "other hosts get no Antigravity plugins" [ ! -e "$H/.gemini" ]
check "other hosts get no Devin plugins" [ ! -e "$H/$DEVIN_REL" ]
new_home nohost
run "$FX"
check "no host found: non-zero exit with a hint" sh -c '[ "$1" -ne 0 ] && printf "%s" "$2" | grep -q -- "--host"' _ "$RC" "$OUT"
run "$FX" --host bogus
check "unknown host is an error" [ "$RC" -ne 0 ]
new_home installed .claude .codex .config/opencode
run "$FX" --host installed
check "--host installed with nothing installed: exit 0, nothing to update, nothing written" sh -c '[ "$1" -eq 0 ] && printf "%s" "$2" | grep -q "nothing to update" && [ ! -e "$3/.claude/skills/alpha" ] && [ ! -e "$3/.codex/skills/alpha" ]' _ "$RC" "$OUT" "$H"
run "$FX" --host codex
run "$FX" --host installed
check "--host installed picks only the hosts holding skills from this checkout" sh -c '[ "$1" -eq 0 ] && printf "%s" "$2" | grep -q "Codex (" && ! printf "%s" "$2" | grep -Eq "(Claude Code|OpenCode) [(]" && [ ! -e "$3/.claude/skills/alpha" ]' _ "$RC" "$OUT" "$H"

section "re-run updates"
H="$ROOT/home-fresh"
run "$FX"
check "unchanged re-run: all up to date" sh -c 'printf "%s" "$1" | grep -q "0 installed, 0 updated, 2 up to date"' _ "$OUT"
FX2="$ROOT/fixture-update"
make_fixture "$FX2"
new_home update .claude
run "$FX2"
printf -- '---\nname: alpha\ndescription: test skill alpha\n---\nalpha v2\n' >"$FX2/skills/alpha/SKILL.md"
mkdir -p "$FX2/skills/gamma"
printf -- '---\nname: gamma\ndescription: new\n---\ngamma\n' >"$FX2/skills/gamma/SKILL.md"
rm -rf "$FX2/skills/beta"
run "$FX2"
check "changed skill now has new content" grep -q 'alpha v2' "$H/.claude/skills/alpha/SKILL.md"
check "new skill installed" is_ours "$H/.claude/skills/gamma"
check "skill removed from ystack is pruned" [ ! -e "$H/.claude/skills/beta" ]
if [ "$MODE" = copy ]; then
  check "copy mode reports the change as updated" sh -c 'printf "%s" "$1" | grep -q "1 installed, 1 updated"' _ "$OUT"
fi
check "summary reports the removal" sh -c 'printf "%s" "$1" | grep -q "1 removed"' _ "$OUT"
# switching mode: a copy install re-run in link mode (and back) is replaced, not skipped
if [ "$MODE" = link ]; then
  new_home switch .claude
  OUT="$(HOME="$H" YSTACK_LINK_MODE=copy bash "$FX/setup" 2>&1)"
  run "$FX"
  check "copy install converted to link on re-run" [ -L "$H/.claude/skills/alpha" ]
fi

section "never clobber the user's own skill"
new_home user .claude/skills/alpha
printf 'my own alpha\n' >"$H/.claude/skills/alpha/SKILL.md"
mkdir -p "$H/.claude/skills/mine"
printf 'mine\n' >"$H/.claude/skills/mine/SKILL.md"
before="$(snapshot "$H/.claude/skills/alpha")"
run "$FX"
check "user's alpha untouched" [ "$(snapshot "$H/.claude/skills/alpha")" = "$before" ]
check "skip is reported with a reason" sh -c 'printf "%s" "$1" | grep -q "skipped alpha: ~/.claude/skills/alpha exists and is not ystack" && printf "%s" "$1" | grep -q "1 skipped"' _ "$OUT"
check "other skill still installed" is_ours "$H/.claude/skills/beta"
check "unrelated user skill untouched" grep -q '^mine$' "$H/.claude/skills/mine/SKILL.md"
if [ "$MODE" = link ]; then
  mkdir -p "$ROOT/elsewhere/beta2"
  rm -f "$H/.claude/skills/beta"
  ln -s "$ROOT/elsewhere/beta2" "$H/.claude/skills/beta"
  run "$FX"
  check "user's symlink to somewhere else is not ystack's: kept" [ "$(readlink "$H/.claude/skills/beta")" = "$ROOT/elsewhere/beta2" ]
fi
# a marker-less copy of the same content is still the user's
new_home user2 .claude/skills
cp -R "$FX/skills/alpha" "$H/.claude/skills/alpha"
run "$FX"
check "identical content without the marker is still skipped" [ ! -e "$H/.claude/skills/alpha/.ystack" ]

section "--force replaces and backs up"
H="$ROOT/home-user"
run "$FX" --force
check "alpha is now ystack's" is_ours "$H/.claude/skills/alpha"
check "alpha has ystack content" grep -q 'alpha v1' "$H/.claude/skills/alpha/SKILL.md"
bk="$(find "$H/.ystack-backup" -path '*claude/alpha/SKILL.md' 2>/dev/null | head -1)"
check "the user's alpha is in ~/.ystack-backup" sh -c '[ -n "$1" ] && grep -q "my own alpha" "$1"' _ "$bk"
check "unrelated user skill untouched by --force" grep -q '^mine$' "$H/.claude/skills/mine/SKILL.md"

section "--uninstall removes only ystack entries"
new_home un .claude .codex
run "$FX" --agents
mkdir -p "$H/.claude/skills/mine" "$H/.codex/skills/mine"
printf 'mine\n' >"$H/.claude/skills/mine/SKILL.md"
printf 'mine\n' >"$H/.codex/skills/mine/SKILL.md"
printf 'my agent\n' >"$H/.claude/agents/my-agent.md"
run "$FX" --uninstall
check "exit 0" [ "$RC" -eq 0 ]
check "claude ystack skills gone" sh -c '[ ! -e "$1/alpha" ] && [ ! -e "$1/beta" ]' _ "$H/.claude/skills"
check "codex ystack skills gone" sh -c '[ ! -e "$1/alpha" ] && [ ! -e "$1/beta" ]' _ "$H/.codex/skills"
check "user skills kept" sh -c '[ -f "$1/.claude/skills/mine/SKILL.md" ] && [ -f "$1/.codex/skills/mine/SKILL.md" ]' _ "$H"
check "ystack agents removed, user agent kept" sh -c '[ ! -e "$1/opus-medium.md" ] && [ ! -e "$1/haiku-max.md" ] && [ -f "$1/my-agent.md" ] && [ ! -e "$1/.ystack-manifest" ]' _ "$H/.claude/agents"
check "checkout itself untouched" [ -f "$FX/skills/alpha/SKILL.md" ]
new_home un2 .claude/skills/alpha
printf 'my own alpha\n' >"$H/.claude/skills/alpha/SKILL.md"
run "$FX" --uninstall
check "uninstall leaves a user's skill with a ystack name alone" grep -q 'my own alpha' "$H/.claude/skills/alpha/SKILL.md"

section "--dry-run changes nothing"
new_home dry .claude .codex .config/opencode
mkdir -p "$H/.claude/skills/alpha"; printf 'mine\n' >"$H/.claude/skills/alpha/SKILL.md"
before="$(snapshot "$H")"
run "$FX" --dry-run --agents --force
check "fresh home unchanged (with --agents --force)" [ "$(snapshot "$H")" = "$before" ]
check "says what it would do" sh -c 'printf "%s" "$1" | grep -q "would install" && printf "%s" "$1" | grep -q "nothing changed"' _ "$OUT"
rm -rf "$H/.claude/skills/alpha"
run "$FX" --agents
printf 'edited\n' >>"$FX2/skills/alpha/SKILL.md"
before="$(snapshot "$H")"
run "$FX2" --dry-run --agents
check "installed home unchanged by a dry re-run against a changed checkout" [ "$(snapshot "$H")" = "$before" ]
run "$FX" --dry-run --uninstall
check "dry uninstall changes nothing" [ "$(snapshot "$H")" = "$before" ]
check "dry uninstall says would remove" sh -c 'printf "%s" "$1" | grep -q "would remove"' _ "$OUT"

section "agents: install, no-clobber, update, --force"
new_home agents .claude/agents
printf -- '---\nname: opus-medium\nmodel: opus\neffort: high\n---\nmine\n' >"$H/.claude/agents/opus-medium.md"
mine_sum="$(cksum <"$H/.claude/agents/opus-medium.md")"
run "$FX" --agents
check "differing agent kept" [ "$(cksum <"$H/.claude/agents/opus-medium.md")" = "$mine_sum" ]
check "reported as 'differs, kept yours'" sh -c 'printf "%s" "$1" | grep -q "opus-medium.md: differs, kept yours"' _ "$OUT"
check "missing agents installed" sh -c 'cmp -s "$1/claude/agents/opus-high.md" "$2/opus-high.md" && cmp -s "$1/claude/agents/haiku-max.md" "$2/haiku-max.md"' _ "$FX" "$H/.claude/agents"
check "manifest lists only what ystack installed" sh -c 'grep -q "^opus-high.md " "$1" && ! grep -q "^opus-medium.md " "$1"' _ "$H/.claude/agents/.ystack-manifest"
printf '\nupdated upstream\n' >>"$FX2/claude/agents/haiku-max.md"
cp "$FX/claude/agents/opus-high.md" "$FX2/claude/agents/opus-high.md"
printf 'my edit\n' >>"$H/.claude/agents/opus-high.md"
printf '\nupdated upstream\n' >>"$FX2/claude/agents/opus-high.md"
run "$FX2" --agents
check "unedited ystack agent is updated" grep -q 'updated upstream' "$H/.claude/agents/haiku-max.md"
check "edited ystack agent is kept" sh -c 'grep -q "my edit" "$1" && ! grep -q "updated upstream" "$1"' _ "$H/.claude/agents/opus-high.md"
run "$FX2" --agents --force
check "--force replaces a differing agent" cmp -s "$FX2/claude/agents/opus-medium.md" "$H/.claude/agents/opus-medium.md"
check "--force backs the user's agent up" sh -c 'find "$1/.ystack-backup" -name opus-medium.md | grep -q .' _ "$H"
run "$FX" --host codex --agents
check "--agents without the claude host is skipped with a reason" sh -c 'printf "%s" "$1" | grep -q "Agents: skipped (Claude Code only"' _ "$OUT"

section "agents drift check (claude/agents vs the ystack-setup mod)"
if command -v bun >/dev/null 2>&1; then
  dout="$(cd "$REPO" && bun test ./tests/agents-drift.test.ts 2>&1)"
  if [ $? -eq 0 ]; then ok "claude/agents matches items.ts ($(printf '%s' "$dout" | grep -Eo '[0-9]+ pass' | head -1))"; else bad "agents drift test" "$dout"; fi
  # and prove it fails on drift
  DR="$ROOT/drift"
  mkdir -p "$DR/claude/agents" "$DR/tests" "$DR/claude/mods/ystack-setup/hooks"
  cp "$REPO/claude/mods/ystack-setup/hooks/items.ts" "$DR/claude/mods/ystack-setup/hooks/"
  cp "$REPO/tests/agents-drift.test.ts" "$DR/tests/"
  cp "$REPO"/claude/agents/*.md "$DR/claude/agents/"
  sed 's/effort: medium/effort: high/' "$REPO/claude/agents/opus-medium.md" >"$DR/claude/agents/opus-medium.md"
  if (cd "$DR" && bun test ./tests/agents-drift.test.ts >/dev/null 2>&1); then bad "drift test fails when a file drifts"; else ok "drift test fails when a file drifts"; fi
else
  SKIP=$((SKIP + 1)); echo "  SKIP  bun not found: agents drift check not run"
fi

section "--mods"
new_home mods .claude
run "$FX" --mods
check "prints the marketplace add and starter installs" sh -c 'printf "%s" "$1" | grep -q "claude plugin marketplace add ychampion/ystack" && printf "%s" "$1" | grep -q "claude plugin install ystack-stats@ystack" && printf "%s" "$1" | grep -q "claude plugin install context-meter@ystack"' _ "$OUT"
FAKE="$ROOT/fake-claude"
printf '#!/usr/bin/env bash\necho "$*" >>"%s"\nexit 0\n' "$ROOT/claude-calls.log" >"$FAKE"
chmod +x "$FAKE"
OUT="$(HOME="$H" YSTACK_CLAUDE="$FAKE" bash "$FX/setup" --mods --yes 2>&1)"
check "--mods --yes runs marketplace add then six installs" sh -c 'grep -q "^plugin marketplace add ychampion/ystack$" "$1" && [ "$(grep -c "^plugin install .*@ystack$" "$1")" -eq 6 ]' _ "$ROOT/claude-calls.log"
OUT="$(HOME="$H" YSTACK_CLAUDE=no-such-claude-cli bash "$FX/setup" --mods --yes 2>&1)"
check "--mods --yes without the claude CLI says so and skips" sh -c 'printf "%s" "$1" | grep -q "claude CLI was not found"' _ "$OUT"

section "-q and -h"
new_home quiet .claude
run "$FX" -q
check "-q prints the summary but not per-skill lines" sh -c 'printf "%s" "$1" | grep -q "2 installed" && ! printf "%s" "$1" | grep -q "  alpha:"' _ "$OUT"
run "$FX" -h
check "-h prints usage" sh -c '[ "$2" -eq 0 ] && printf "%s" "$1" | grep -q "Usage: ./setup"' _ "$OUT" "$RC"

# crun FIXTURE ARGS...: run setup in copy mode whatever the suite's mode (copy-only behaviour).
crun() { fx="$1"; shift; OUT="$(HOME="$H" YSTACK_LINK_MODE=copy bash "$fx/setup" "$@" 2>&1)"; RC=$?; }
no_leftovers() { [ -z "$(find "$1" -mindepth 1 -maxdepth 1 -name '.ystack-*' 2>/dev/null)" ]; }

section "a failed backup under --force leaves the user's skill and agent alone"
new_home bkfail .claude/skills/alpha .claude/agents
printf 'MY PRECIOUS WORK\n' >"$H/.claude/skills/alpha/SKILL.md"
printf -- '---\nname: opus-medium\n---\nmy own agent\n' >"$H/.claude/agents/opus-medium.md"
: >"$H/.ystack-backup" # a file, so no backup folder can be made
before_s="$(snapshot "$H/.claude/skills/alpha")"
before_a="$(cksum <"$H/.claude/agents/opus-medium.md")"
run "$FX" --force --agents
check "exit 1" [ "$RC" -eq 1 ]
check "the user's skill is untouched" [ "$(snapshot "$H/.claude/skills/alpha")" = "$before_s" ]
check "the user's agent is untouched" [ "$(cksum <"$H/.claude/agents/opus-medium.md")" = "$before_a" ]
check "FAILED reported for the skill" has "alpha: FAILED (could not back up"
check "FAILED reported for the agent" has "opus-medium.md: FAILED (could not back up"
check "no claim that it was backed up" lacks "replaced yours"
check "the rest still installed" is_ours "$H/.claude/skills/beta"
check "no temp entries left behind" no_leftovers "$H/.claude/skills"
check "the agent manifest does not claim the user's agent" sh -c '! grep -q "^opus-medium.md " "$1"' _ "$H/.claude/agents/.ystack-manifest"
run "$FX"
check "a plain re-run still leaves the user's skill alone" [ "$(snapshot "$H/.claude/skills/alpha")" = "$before_s" ]
check "and exits 0" [ "$RC" -eq 0 ]

section "a renamed copy of a ystack skill is the user's"
new_home renamed .claude
crun "$FX"
cp -R "$H/.claude/skills/alpha" "$H/.claude/skills/my-alpha" # carries the .ystack marker along
printf 'my tweak\n' >>"$H/.claude/skills/my-alpha/SKILL.md"
run "$FX"
check "renamed copy is not pruned" grep -q 'my tweak' "$H/.claude/skills/my-alpha/SKILL.md"
check "and not reported as removed" lacks "my-alpha: removed"
run "$FX" --uninstall
check "renamed copy survives --uninstall" grep -q 'my tweak' "$H/.claude/skills/my-alpha/SKILL.md"
if [ "$SYMLINKS" -eq 1 ]; then
  ln -s "$FX/skills/alpha" "$H/.claude/skills/my-link"
  run "$FX"
  check "a user's alias symlink to a ystack skill is not pruned" [ -L "$H/.claude/skills/my-link" ]
fi

section "an edited copy is kept; --force backs it up"
FX3="$ROOT/fixture-edit"
make_fixture "$FX3"
new_home edited .claude
crun "$FX3"
printf 'my edit\n' >>"$H/.claude/skills/alpha/SKILL.md"
crun "$FX3"
check "edited copy kept on a plain re-run" grep -q 'my edit' "$H/.claude/skills/alpha/SKILL.md"
check "reported as edited, kept yours" has "alpha: edited, kept yours"
check "exit 0" [ "$RC" -eq 0 ]
printf -- '---\nname: alpha\ndescription: test skill alpha\n---\nalpha v2\n' >"$FX3/skills/alpha/SKILL.md"
printf 'my notes\n' >>"$H/.claude/skills/beta/references/notes.md"
rm -rf "$FX3/skills/beta"
crun "$FX3"
check "edited copy kept when ystack changes" sh -c 'grep -q "my edit" "$1" && ! grep -q "alpha v2" "$1"' _ "$H/.claude/skills/alpha/SKILL.md"
check "edited copy of a skill gone from ystack is not pruned" grep -q 'my notes' "$H/.claude/skills/beta/references/notes.md"
crun "$FX3" --force
check "--force installs ystack's version" grep -q 'alpha v2' "$H/.claude/skills/alpha/SKILL.md"
bk="$(find "$H/.ystack-backup" -path '*alpha/SKILL.md' 2>/dev/null | head -1)"
check "--force backed the edited copy up first" sh -c '[ -n "$1" ] && grep -q "my edit" "$1"' _ "$bk"
bk="$(find "$H/.ystack-backup" -path '*beta/references/notes.md' 2>/dev/null | head -1)"
check "--force backs up an edited copy it prunes" sh -c '[ -n "$1" ] && grep -q "my notes" "$1" && [ ! -e "$2" ]' _ "$bk" "$H/.claude/skills/beta"
crun "$FX3"
check "after --force the copy counts as clean again" has "alpha: up to date"

section "a skills folder inside the checkout is refused"
FX4="$ROOT/fixture-self"
make_fixture "$FX4"
before="$(snapshot "$FX4")"
new_home selfcodex
OUT="$(HOME="$H" CODEX_HOME="$FX4/codex" bash "$FX4/setup" --host codex --force 2>&1)"; RC=$?
check "a host folder inside the checkout is skipped with a reason" has "inside this checkout"
check "the checkout is unchanged" [ "$(snapshot "$FX4")" = "$before" ]
check "exit 0 (skipped, not failed)" [ "$RC" -eq 0 ]
if [ "$SYMLINKS" -eq 1 ]; then
  new_home selflink .claude
  ln -s "$FX4/skills" "$H/.claude/skills"
  run "$FX4" --force
  check "~/.claude/skills linked to the checkout's skills: skipped with a reason" has "inside this checkout"
  check "--force left the checkout's skills alone" [ "$(snapshot "$FX4")" = "$before" ]
  run "$FX4" --uninstall --force
  check "--uninstall left the checkout's skills alone" [ "$(snapshot "$FX4")" = "$before" ]
else
  SKIP=$((SKIP + 1)); echo "  SKIP  no symlinks here: linked skills folder case not run"
fi

section "a failing or interrupted copy leaves no half state"
REAL_CP="$(command -v cp)"
FB="$ROOT/fakebin"
mkdir -p "$FB"
cat >"$FB/cp" <<EOF
#!/usr/bin/env bash
# Fake cp: for cp -R, copy SKILL.md only, then fail (FAKE_CP=fail) or hang (FAKE_CP=hang).
if [ "\$1" = "-R" ] && [ -n "\${FAKE_CP:-}" ]; then
  mkdir -p "\$3"; "$REAL_CP" "\$2/SKILL.md" "\$3/"
  if [ "\$FAKE_CP" = hang ]; then : >"\$FAKE_CP_FLAG"; sleep 5; fi
  echo "cp: error writing: No space left on device" >&2
  exit 1
fi
exec "$REAL_CP" "\$@"
EOF
chmod +x "$FB/cp"
new_home cpfail .claude
OUT="$(HOME="$H" PATH="$FB:$PATH" FAKE_CP=fail YSTACK_LINK_MODE=copy bash "$FX/setup" 2>&1)"; RC=$?
check "failing cp: exit 1" [ "$RC" -eq 1 ]
check "failing cp: FAILED with the reason" has "alpha: FAILED (copy failed: cp: error writing"
check "failing cp: nothing installed, no half copies" sh -c '[ ! -e "$1/alpha" ] && [ ! -e "$1/beta" ]' _ "$H/.claude/skills"
check "failing cp: no temp entries left behind" no_leftovers "$H/.claude/skills"
check "failing cp: summary counts the failures" has "2 failed"
FX5="$ROOT/fixture-cp"
make_fixture "$FX5"
new_home cpupd .claude
crun "$FX5"
printf 'beta v2\n' >>"$FX5/skills/beta/SKILL.md"
before="$(snapshot "$H/.claude/skills")"
OUT="$(HOME="$H" PATH="$FB:$PATH" FAKE_CP=fail YSTACK_LINK_MODE=copy bash "$FX5/setup" 2>&1)"; RC=$?
check "failing cp during an update: exit 1" [ "$RC" -eq 1 ]
check "failing cp during an update: the old copy is untouched" [ "$(snapshot "$H/.claude/skills")" = "$before" ]
crun "$FX5"
check "the next good run updates it" grep -q 'beta v2' "$H/.claude/skills/beta/SKILL.md"
new_home cpkill .claude
FLAG="$ROOT/cp-flag"
rm -f "$FLAG"
HOME="$H" PATH="$FB:$PATH" FAKE_CP=hang FAKE_CP_FLAG="$FLAG" YSTACK_LINK_MODE=copy bash "$FX/setup" >/dev/null 2>&1 &
pid=$!
i=0
while [ ! -f "$FLAG" ] && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done
kill -KILL "$pid" 2>/dev/null
wait "$pid" 2>/dev/null
check "killed mid-copy: no half copy at the skill's path" [ ! -e "$H/.claude/skills/alpha" ]
check "killed mid-copy: the leftover temp folder carries the marker" sh -c 'for d in "$1"/.ystack-new-alpha.*; do [ -f "$d/.ystack" ] || exit 1; done' _ "$H/.claude/skills"
run "$FX"
check "the next run installs it" is_ours "$H/.claude/skills/alpha"
check "and removes the leftover" no_leftovers "$H/.claude/skills"
check "and says so" has "removed (left by an interrupted run)"

section "link mode falls back to copies loudly"
FL="$ROOT/fakeln"
mkdir -p "$FL"
printf '#!/usr/bin/env bash\necho "ln: failed to create symbolic link: Operation not permitted" >&2\nexit 1\n' >"$FL/ln"
chmod +x "$FL/ln"
new_home lnfail .claude
OUT="$(HOME="$H" PATH="$FL:$PATH" YSTACK_LINK_MODE=link bash "$FX/setup" 2>&1)"; RC=$?
check "fallback: exit 0, skills installed as copies" sh -c '[ "$1" -eq 0 ] && [ -f "$2/alpha/.ystack" ] && [ ! -L "$2/alpha" ]' _ "$RC" "$H/.claude/skills"
check "fallback: counted, with the first ln error" has "2 skill(s) were copied because a symlink could not be made (ln: failed to create symbolic link"
check "fallback: tells the user to re-run after git pull" has "re-run ./setup after every git pull"

section "agent manifest write failure is reported"
new_home manifail .claude/agents/.ystack-manifest.tmp # a folder, so the temp manifest can't be written
run "$FX" --agents
check "exit 1 with a FAILED line for the manifest" sh -c '[ "$1" -eq 1 ] && printf "%s" "$2" | grep -q "manifest: FAILED (could not write"' _ "$RC" "$OUT"

section "--mods --yes failures"
fake_claude() { # FILE LOG CASE-BODY: a fake claude CLI that logs its arguments
  printf '#!/usr/bin/env bash\necho "$*" >>"%s"\ncase "$*" in\n%s\n  *) exit 0 ;;\nesac\n' "$2" "$3" >"$1"
  chmod +x "$1"
}
new_home modsfail .claude
fake_claude "$ROOT/claude-addfail" "$ROOT/addfail.log" '  "plugin marketplace list --json") echo "[]" ;;
  "plugin marketplace add"*) echo "Error: network unreachable" >&2; exit 1 ;;'
OUT="$(HOME="$H" YSTACK_CLAUDE="$ROOT/claude-addfail" bash "$FX/setup" --mods --yes 2>&1)"; RC=$?
check "marketplace add fails: exit 1" [ "$RC" -eq 1 ]
check "marketplace add fails: no installs attempted" sh -c '! grep -q "^plugin install" "$1"' _ "$ROOT/addfail.log"
check "marketplace add fails: says why" has "could not add the ystack marketplace: Error: network unreachable"
check "marketplace add fails: no restart hint" lacks "restart Claude Code"
fake_claude "$ROOT/claude-listfail" "$ROOT/listfail.log" '  "plugin marketplace list --json") echo "[{\"name\": \"ystack\"}]" ;;
  "plugin list --json") echo "Error: not logged in" >&2; exit 1 ;;'
OUT="$(HOME="$H" YSTACK_CLAUDE="$ROOT/claude-listfail" bash "$FX/setup" --mods --yes 2>&1)"; RC=$?
check "plugin list fails: exit 1, can't tell, nothing installed" sh -c '[ "$1" -eq 1 ] && ! grep -q "^plugin install" "$2" && ! grep -q "^plugin marketplace add" "$2" && printf "%s" "$3" | grep -q "can.t tell"' _ "$RC" "$ROOT/listfail.log" "$OUT"
fake_claude "$ROOT/claude-allthere" "$ROOT/allthere.log" '  "plugin marketplace list --json") echo "[{\"name\": \"ystack\"}]" ;;
  "plugin list --json") for m in ystack-stats ystack-setup context-meter verify push-guard model-router; do echo "{\"id\": \"$m@ystack\"}"; done ;;'
OUT="$(HOME="$H" YSTACK_CLAUDE="$ROOT/claude-allthere" bash "$FX/setup" --mods --yes 2>&1)"; RC=$?
check "everything already there: exit 0, no add, no installs, no restart hint" sh -c '[ "$1" -eq 0 ] && ! grep -q "^plugin install" "$2" && ! grep -q "^plugin marketplace add" "$2" && ! printf "%s" "$3" | grep -q "restart"' _ "$RC" "$ROOT/allthere.log" "$OUT"

section "Claude Code's list: nine with a description, the rest by name only"
LFX="$ROOT/list-fixture"
make_fixture "$LFX"
mkdir -p "$LFX/claude/tools" "$LFX/skills/taste"
cp "$REPO/claude/tools/skill-list.mjs" "$LFX/claude/tools/"
printf -- '---\nname: taste\ndescription: one of the nine\n---\n' >"$LFX/skills/taste/SKILL.md"
if command -v node >/dev/null 2>&1 || command -v bun >/dev/null 2>&1; then
  new_home list .claude .codex
  printf '{\n  "model": "opus"\n}\n' >"$H/.claude/settings.json"
  run "$FX" --host claude,codex # an older ystack, without the list
  check "before: settings untouched" [ "$(cat "$H/.claude/settings.json")" = "$(printf '{\n  "model": "opus"\n}')" ]
  rm -rf "$H/.claude/skills/beta"; mkdir "$H/.claude/skills/beta"; echo mine >"$H/.claude/skills/beta/SKILL.md"
  run "$LFX" --host claude,codex -q
  check "update: says it in one line with the way back" sh -c '[ "$(printf "%s\n" "$1" | grep -c "Skill list: 1 ystack skills .* 1 by name only.*setup --list all")" -eq 1 ]' _ "$OUT"
  check "alpha is listed by name only" grep -q '"alpha": "name-only"' "$H/.claude/settings.json"
  check "one of the nine and the person's own beta are not touched" sh -c '! grep -q "taste\|beta" "$1"' _ "$H/.claude/settings.json"
  check "the rest of the settings stay" grep -q '"model": "opus"' "$H/.claude/settings.json"
  check "the skill itself stays installed, and Codex has all of them" sh -c '[ -f "$1/.claude/skills/alpha/SKILL.md" ] && [ -f "$1/.codex/skills/alpha/SKILL.md" ] && [ -f "$1/.codex/skills/taste/SKILL.md" ]' _ "$H"
  run "$LFX" --host claude -q
  check "run again: nothing to say" lacks "Skill list"
  run "$LFX" --host claude --list all -q
  check "--list all: every description back" sh -c '! grep -q name-only "$1"' _ "$H/.claude/settings.json"
  run "$LFX" --host claude -q
  check "a later update keeps the full list" sh -c '! grep -q name-only "$1"' _ "$H/.claude/settings.json"
  run "$LFX" --host claude --list nine -q
  check "--list nine: short again" grep -q '"alpha": "name-only"' "$H/.claude/settings.json"
  printf '{ broken' >"$H/.claude/settings.json"
  run "$LFX" --host claude -q
  check "settings it can't read: left alone, setup still succeeds and says so" sh -c '[ "$1" -eq 0 ] && [ "$(cat "$2")" = "{ broken" ] && printf "%s" "$3" | grep -q "Skill list: unchanged"' _ "$RC" "$H/.claude/settings.json" "$OUT"
  run "$LFX" --host claude --list all -q
  check "asked for and impossible: exit 1" [ "$RC" -eq 1 ]
  printf '{"model":"opus","skillOverrides":{"alpha":"name-only","x":"off"}}\n' >"$H/.claude/settings.json"
  run "$LFX" --host claude --list nine -q
  run "$LFX" --host claude --uninstall -q
  check "uninstall: only the person's entries stay" sh -c 'grep -q "\"x\": *\"off\"" "$1" && [ ! -e "$2" ]' _ "$H/.claude/settings.json" "$H/.claude/.ystack-list.json"
else
  SKIP=$((SKIP + 1)); echo "  skip  no node or bun here"
fi
run "$LFX" --list some
check "--list takes nine or all" [ "$RC" -ne 0 ]

section "the real checkout: every skills/*/SKILL.md is installed"
wait
for h in claude codex opencode; do
  read -r rc got left <"$ROOT/real-$h.result" || { rc=none; got=0; left=none; }
  OUT="$(cat "$ROOT/real-$h" 2>/dev/null)"
  if [ "$rc" = 0 ] && [ "$got" -eq "$want" ] && [ "$want" -gt 0 ]; then ok "$h: all $want real skills installed"; else bad "$h: $got of $want real skills installed (exit $rc)" "$OUT"; fi
  check "$h: uninstall leaves the skill folder empty" [ "$left" = 0 ]
done

echo ""
echo "setup tests ($MODE mode): $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
