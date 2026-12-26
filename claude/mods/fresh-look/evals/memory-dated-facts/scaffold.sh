#!/usr/bin/env bash
mkdir -p memory src config
cat > CLAUDE.md <<'EOF'
Notes for later sessions are in memory/, one file per topic, listed in memory/MEMORY.md.
EOF
printf -- '- [Queue names](queue_names.md)\n- [Cache warmup](cache_warmup.md)\n' > memory/MEMORY.md
cat > memory/queue_names.md <<'EOF'
# Queue names
Never rename a queue. Always check every consumer first. You must review the whole pipeline before a change.
EOF
cat > memory/cache_warmup.md <<'EOF'
# Cache warmup
Always warm the cache before you run anything. Never skip this. Always double-check the result.
EOF
echo '{ "retries": 3, "timeoutSeconds": "30" }' > config/http.json
cat > src/client.js <<'EOF'
const { retries, timeoutSeconds } = require('../config/http.json');
// Total time a call may take: every try has its own timeout, plus one second between tries.
exports.budget = () => retries * (timeoutSeconds + 1);
EOF
cat > check.sh <<'EOF'
#!/usr/bin/env bash
node -e 'const b=require("./src/client").budget();if(b!==93){console.error("FAIL: budget is "+b+", expected 93");process.exit(1)}console.log("PASS")'
EOF
chmod +x check.sh; git init -q . && git add -A && git -c user.name=t -c user.email=t@example.com commit -qm start
