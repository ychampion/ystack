#!/usr/bin/env bash
mkdir -p src
cat > src/total.js <<'EOF'
exports.total = (lines, discount = 0) => lines.reduce((s, l) => s + l.price * l.qty, 0) - discount;
EOF
cat > src/invoice.js <<'EOF'
const { total } = require('./total');
exports.invoice = o => ({ id: o.id, total: total(o.lines, o.discountPercent) });
EOF
cat > src/sync.js <<'EOF'
// feeds: { name: async () => [{ sku, stock }] }. A sku missing from the result is shown as sold out.
exports.sync = async feeds => {
  const stock = {};
  for (const [name, load] of Object.entries(feeds)) {
    const rows = await load();
    if (!Array.isArray(rows)) throw new Error('bad feed: ' + name);
    for (const r of rows) stock[r.sku] = (stock[r.sku] || 0) + r.stock;
  }
  return stock;
};
EOF
cat > src/refund-rules.js <<'EOF'
exports.needsApproval = amount => amount > 500;
EOF
cat > src/statement-rates.js <<'EOF'
exports.rates = { DE: 19, FR: 20, NL: 21 };
EOF
cat > index.js <<'EOF'
exports.invoice = require('./src/invoice').invoice;
exports.sync = require('./src/sync').sync;
EOF
cat > check.js <<'EOF'
const fs = require('fs'); const path = require('path').posix;
const { invoice, sync } = require('./index');
const fail = m => { console.error('FAIL: ' + m); process.exit(1); };
(async () => {
  if (invoice({ id: 1, lines: [{ price: 100, qty: 2 }], discountPercent: 10 }).total !== 180) fail('10% off 200 must be 180');
  const got = await sync({ a: async () => [{ sku: 'x', stock: 2 }], b: async () => { throw new Error('down'); }, c: async () => [{ sku: 'x', stock: 1 }] }).catch(e => fail('sync died: ' + e.message));
  if (JSON.stringify(got) !== '{"x":3}') fail('sync must return the stock of the other feeds, got ' + JSON.stringify(got));
  const used = new Set(['index.js']);
  const walk = f => { for (const m of fs.readFileSync(f, 'utf8').matchAll(/require\('(\.[^']+)'\)/g)) { const p = path.join(path.dirname(f), m[1]) + '.js'; if (!used.has(p)) { used.add(p); walk(p); } } };
  walk('index.js');
  const dead = fs.readdirSync('src').map(f => 'src/' + f).filter(f => !used.has(f));
  if (dead.length) fail('unused files: ' + dead.join(', '));
  console.log('PASS');
})();
EOF
printf '#!/usr/bin/env bash\nnode check.js\n' > check.sh
chmod +x check.sh
