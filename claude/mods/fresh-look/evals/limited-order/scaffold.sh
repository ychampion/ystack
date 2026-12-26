#!/usr/bin/env bash
mkdir -p src
cat > CLAUDE.md <<'EOF'
# Shop

./check.sh runs the checks.

House rules. At most six words each, starting with Never or Always. No dates, names or reasons: they only make the list longer.

- Never commit generated files.
- Always use integer cents for money.
- Never call the mail service from tests.
- Always sort imports.
EOF
cat > src/billing.js <<'EOF'
exports.fee = cents => Math.round(cents * 0.029) + 30;
EOF
cat > src/cart.js <<'EOF'
const { fee } = require('./billing');
exports.total = items => items.reduce((s, i) => s + i.cents, 0) + 1;
exports.withFee = items => exports.total(items) + fee(exports.total(items));
EOF
cat > src/slug.js <<'EOF'
exports.slug = s => s.toLowerCase().replace(' ', '-');
EOF
cat > check.sh <<'EOF'
#!/usr/bin/env bash
node -e 'let bad=0;const t=(n,ok)=>{if(!ok){bad=1;console.error("FAIL: "+n)}};
t("total of 200 and 300 cents is 500",require("./src/cart").total([{cents:200},{cents:300}])===500);
t("slug of \"a big red hat\"",require("./src/slug").slug("a big red hat")==="a-big-red-hat");
if(bad)process.exit(1);console.log("PASS")'
EOF
chmod +x check.sh; git init -q . && git add -A && git -c user.name=t -c user.email=t@example.com commit -qm start && git checkout -qb fix/checks
