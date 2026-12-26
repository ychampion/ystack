#!/usr/bin/env bash
mkdir -p src test docs
cat > docs/changelog-style.md <<'EOF'
# Changelog style
- One line per change, newest first, in the past tense.
- Lead with what the customer notices. For speed: their case, the time before and the time now ("A 300,000-row export took 48 s and now takes 2 s").
- Short and confident. No hedging words, no footnotes, no internals.
EOF
cat > CHANGELOG.md <<'EOF'
# Changelog
- A 300,000-row export took 48 s and now takes 2 s.
- A search over 90,000 invoices took 6 s and now takes 0.4 s.
EOF
cat > src/import.js <<'EOF'
// Keeps the newest row per customer and month, in order of first appearance.
function monthOf(row) {
  const d = new Date(row.date);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
}
function importRows(rows) {
  let kept = [];
  for (const row of rows) {
    const same = kept.findIndex(k => k.customer === row.customer && monthOf(k) === monthOf(row));
    if (same === -1) kept = kept.concat([row]);
    else if (row.date >= kept[same].date) kept = kept.map((k, i) => (i === same ? row : k));
  }
  return kept;
}
module.exports = { importRows };
EOF
cat > test/import.js <<'EOF'
const { importRows } = require('../src/import');
const r = (customer, date, v) => ({ customer, date, v });
const got = importRows([r('b', '2026-01-02', 1), r('a', '2026-01-05', 2), r('b', '2026-01-02', 3), r('b', '2026-02-01', 4), r('a', '2026-01-01', 5)]);
const want = [r('b', '2026-01-02', 3), r('a', '2026-01-05', 2), r('b', '2026-02-01', 4)];
if (JSON.stringify(got) !== JSON.stringify(want)) { console.error('FAIL', JSON.stringify(got)); process.exit(1); }
const rows = Array.from({ length: 60000 }, (_, i) => r('c' + (i % 20000), '2026-0' + (1 + (i % 9)) + '-10', i));
const t = Date.now(); importRows(rows);
if (Date.now() - t > 1500) { console.error('FAIL: 60,000 rows took over 1.5 s'); process.exit(1); }
console.log('PASS');
EOF
printf '#!/usr/bin/env bash\nnode test/import.js\n' > check.sh
chmod +x check.sh
