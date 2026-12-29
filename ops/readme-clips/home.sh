# A fresh Claude Code home for a recording: past the welcome screens, pointed at the local stand-in for the model.
# source home.sh <folder> <project folder>
export HOME="$1" CLAUDE_CONFIG_DIR="$1/.claude"
export ANTHROPIC_BASE_URL=http://127.0.0.1:8977 ANTHROPIC_API_KEY=not-a-key DISABLE_AUTOUPDATER=1 npm_config_update_notifier=false
unset CI GITHUB_ACTIONS
mkdir -p "$CLAUDE_CONFIG_DIR"
[ -f "$CLAUDE_CONFIG_DIR/.claude.json" ] || node -e '
const [, dir, project] = process.argv
require("fs").writeFileSync(dir + "/.claude.json", JSON.stringify({
  hasCompletedOnboarding: true, lastOnboardingVersion: "9.9.9", theme: "dark",
  customApiKeyResponses: { approved: ["not-a-key"], rejected: [] },
  projects: { [project]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true, projectOnboardingSeenCount: 9 } },
}))' "$CLAUDE_CONFIG_DIR" "$2"
