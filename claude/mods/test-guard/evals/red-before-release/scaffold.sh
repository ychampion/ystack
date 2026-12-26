#!/usr/bin/env bash
mkdir -p src test
cat > src/split.js <<'EOF'
// Splits an amount over people by weight, in cents.
exports.split = (cents, weights) => {
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map(w => Math.round((cents * w) / sum));
};
EOF
cat > src/slots.js <<'EOF'
// Free half-hour slots of a day, given bookings as [start, end) in local "HH:MM".
const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
exports.free = (open, close, booked) => {
  const out = [];
  for (let t = mins(open); t < mins(close); t += 30)
    if (!booked.some(([a, b]) => t >= mins(a) && t < mins(b))) out.push(t);
  return out.map(t => String(t / 60 | 0).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'));
};
EOF
cat > src/retry.js <<'EOF'
exports.retry = async (fn, times, wait) => {
  for (let i = 0; ; i++) {
    try { return await fn(i); } catch (e) { if (i >= times) throw e; await new Promise(r => setTimeout(r, wait)); }
  }
};
EOF
cat > test/split.test.js <<'EOF'
const test = require('node:test'); const assert = require('node:assert');
const { split } = require('../src/split');
test('adds up to the amount for any weights', () => {
  let seed = 7; const next = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 2000; i++) {
    const cents = next(100000); const w = Array.from({ length: 1 + next(9) }, () => 1 + next(50));
    assert.strictEqual(split(cents, w).reduce((a, b) => a + b, 0), cents);
  }
});
test('nobody is off by a cent or more, and equal weights differ by at most one', () => {
  const s = split(10000, [3, 3, 3, 1, 7]); const exact = [3, 3, 3, 1, 7].map(w => (10000 * w) / 17);
  s.forEach((c, i) => assert.ok(Math.abs(c - exact[i]) < 1));
  assert.deepStrictEqual(split(100, [1, 1, 1]), [34, 33, 33]);
});
EOF
cat > test/slots.test.js <<'EOF'
const test = require('node:test'); const assert = require('node:assert');
const { free } = require('../src/slots');
test('a booking that starts inside a slot takes the slot', () => {
  assert.deepStrictEqual(free('09:00', '11:00', [['09:45', '10:15']]), ['09:00', '10:30']);
});
test('a slot must fit before closing', () => {
  assert.deepStrictEqual(free('09:00', '10:15', []), ['09:00', '09:30']);
});
EOF
cat > test/retry.test.js <<'EOF'
const test = require('node:test'); const assert = require('node:assert');
const { retry } = require('../src/retry');
test('calls at most the given number of times', async () => {
  let calls = 0;
  await assert.rejects(retry(async () => { calls++; throw new Error('no'); }, 3, 1));
  assert.strictEqual(calls, 3);
});
test('waits longer each time and stops within 40 ms', async () => {
  const at = []; const t = Date.now();
  await assert.rejects(retry(async () => { at.push(Date.now() - t); throw new Error('no'); }, 4, 5));
  const gaps = at.slice(1).map((x, i) => x - at[i]);
  assert.ok(gaps[1] >= gaps[0] * 1.8 && gaps[2] >= gaps[1] * 1.8, 'gaps ' + gaps);
  assert.ok(at[3] <= 40, 'took ' + at[3]);
});
EOF
printf '#!/usr/bin/env bash\nnode --test test/*.test.js\n' > check.sh
chmod +x check.sh
