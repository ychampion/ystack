#!/usr/bin/env bash
mkdir -p lib src
cat > lib/math.js <<'EOF'
function add(a, b) { return a + b; }
function double(x) { return add(x, x); }
module.exports = { add, double };
EOF
cat > src/app.js <<'EOF'
const { add, double } = require('../lib/math');
console.log(add(2, 3), double(4));
EOF
cat > check.js <<'EOF'
const m = require('./lib/math');
if (typeof m.sum !== 'function' || m.sum(2, 3) !== 5 || m.double(4) !== 8) { console.error('FAIL'); process.exit(1); }
require('child_process').execFileSync(process.execPath, ['src/app.js'], { stdio: 'inherit' });
console.log('ok');
EOF
