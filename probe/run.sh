set +e
unset CI
R=$GITHUB_WORKSPACE
echo "######## mod tests"; claude plugin test $R/claude/mods/ystack-setup 2>&1 | tail -60
node $R/probe/mock.mjs &
sleep 1
export CLAUDE_BIN=$(readlink -f "$(command -v claude)")
git config --global user.email t@t; git config --global user.name t; git config --global protocol.file.allow always
git clone -q $R /tmp/src; cd /tmp/src; git checkout -q -B main; 
git config --global url."file:///tmp/src".insteadOf https://git.example.com/ystack.git
claude plugin marketplace add https://git.example.com/ystack.git 2>&1 | tail -1
claude plugin install ystack-core@ystack 2>&1 | tail -1
git clone -q https://git.example.com/ystack.git ~/ystack; mkdir -p ~/.codex; ~/ystack/setup --host codex -q 2>&1 | tail -2
rm -rf ~/.claude/plugins/store
bump() { cd /tmp/src; v=$1; sed -i "s/\"version\": \"[0-9.]*\"/\"version\": \"9.0.$v\"/" claude/mods/pin/.claude-plugin/plugin.json; echo "marker $v" >> skills/tdd/SKILL.md; git commit -qam "v$v"; cd /tmp/sdk; }
st() { echo "pin: $(claude plugin list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).find(p=>p.id=="pin@ystack").version))')  checkout: $(git -C ~/ystack log -1 --format=%s | cut -c1-20)  codex skill: $(tail -1 ~/.codex/skills/tdd/SKILL.md | cut -c1-20)  cached: $(ls ~/.claude/plugins/cache/ystack/pin | tr '\n' ' ')"; }
day() { node -e 'const fs=require("fs"),p=require("os").homedir()+"/.claude/plugins/store";for(const f of fs.readdirSync(p,{recursive:true})){const q=p+"/"+f;if(fs.statSync(q).isFile()&&f.includes("ystack-setup")){const j=JSON.parse(fs.readFileSync(q));const walk=o=>{for(const k in o){if(k==="autoUpdate.lastRun")o[k]=0;else if(o[k]&&typeof o[k]==="object")walk(o[k])}};walk(j);fs.writeFileSync(q,JSON.stringify(j))}}'; }
say() { echo; echo "######## $1"; }
bump 1
say "before"; st
say "one-shot claude -p"; time claude -p "say ok"; st
say "one-shot in the SDK"; node sdk.mjs one 0 ''; st
say "app session in CI"; CI=true node sdk.mjs ci 40000 '' | grep -v init; st
say "app session, updates off"; DISABLE_AUTOUPDATER=1 node sdk.mjs off 30000 '' | grep -v init; st
say "app session as T3 Code starts it"; node sdk.mjs t3 60000 user,project,local t3-code | grep -v init; st
bump 2
say "a second one the same day"; node sdk.mjs t3b 40000 '' t3-code | grep -v init; st
say "six at once, a day later"; day; for i in 1 2 3 4 5 6; do node sdk.mjs c$i 60000 '' t3-code > /tmp/c$i.txt & done; sleep 75; grep -c 'updated' /tmp/c?.txt; st
bump 3
say "closed in the middle of an update"; day; node sdk.mjs cut 23500 '' t3-code | grep -v init; st; ls ~/ystack/.git/*.lock 2>/dev/null; git -C ~/ystack status --short | head -3
sleep 5; st; say "and the next day"; day; node sdk.mjs next 60000 '' t3-code | grep -v init; st
bump 4
say "claude -p /ystack-setup update"; time claude -p "/ystack-setup update"; st
claude -p "/ystack-setup update"
say "in CI, by hand"; bump 5; CI=true claude -p "/ystack-setup update"; st
say "exec path"; mkdir -p ~/.claude/skills && cp -r $R/probe/mod ~/.claude/skills/probe; PROBE_LOG=/tmp/x.log claude -p "/probe"; cat /tmp/x.log
