#!/usr/bin/env bash
mkdir -p src test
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
