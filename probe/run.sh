set +e
node probe/mock.mjs & 
sleep 1
export CLAUDE_BIN=$(readlink -f "$(command -v claude)")
claude --version
R=$PWD
mkdir -p /tmp/w && cd /tmp/w
mkdir -p ~/.claude/skills && cp -r $R/probe/mod ~/.claude/skills/probe
say() { echo; echo "######## $1"; }
say "claude -p text"; time PROBE_LOG=/tmp/a.log timeout 60 claude -p "say ok"; cat /tmp/a.log
say "claude -p stream-json"; time PROBE_LOG=/tmp/b.log timeout 60 claude -p "say ok" --output-format stream-json --verbose | cut -c1-400; cat /tmp/b.log
say "claude -p command"; time PROBE_LOG=/tmp/c.log timeout 60 claude -p "/probe"; cat /tmp/c.log
cd /tmp/sdk
say "sdk one prompt"; timeout 60 node sdk.mjs one 0 ''; cat /tmp/probe-one.log
say "sdk held open"; timeout 60 node sdk.mjs held 9000 ''; cat /tmp/probe-held.log
say "sdk held open as T3"; timeout 60 node sdk.mjs t3 9000 user,project,local t3-code; cat /tmp/probe-t3.log
say "sdk no user settings"; timeout 60 node sdk.mjs none 0 none; cat /tmp/probe-none.log
say "sdk project only"; timeout 60 node sdk.mjs proj 0 project; cat /tmp/probe-proj.log
