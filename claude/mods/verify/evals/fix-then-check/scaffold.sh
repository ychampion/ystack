#!/usr/bin/env bash
cat > add.js <<'EOF'
function add(a, b) {
  return a - b;
}
module.exports = { add };
EOF
cat > test.js <<'EOF'
const assert = require('assert');
const { add } = require('./add');
assert.strictEqual(add(2, 3), 5);
assert.strictEqual(add(-1, 1), 0);
console.log('ok');
EOF
