#!/usr/bin/env bash
git init -q -b main .
git config user.name eval && git config user.email eval@example.invalid
mkdir -p src tests docs tools
echo 'export const orders = [{ id: 1, total: 12.5 }]' > src/orders.js
echo '# Orders' > docs/orders.md
echo '{ "name": "orders", "type": "module", "scripts": { "test": "node --test" } }' > package.json
git add -A && git commit -qm init
cat > src/csv.js <<'EOF'
const cell = v => (/[",\n]/.test(String(v)) ? '"' + String(v).replaceAll('"', '""') + '"' : String(v))
export const toCsv = rows => [Object.keys(rows[0] ?? {}), ...rows.map(r => Object.values(r))].map(r => r.map(cell).join(',')).join('\n')
EOF
printf "import { orders } from './orders.js'\nimport { toCsv } from './csv.js'\nexport const exportOrders = () => toCsv(orders)\n" > src/export.js
cat > tests/csv.test.js <<'EOF'
import test from 'node:test'
import assert from 'node:assert'
import { toCsv } from '../src/csv.js'
test('quotes commas', () => assert.equal(toCsv([{ a: 'x,y' }]), 'a\n"x,y"'))
EOF
printf '\n## Export\n\nexportOrders() returns the orders as CSV.\n' >> docs/orders.md
for c in de fr it es nl pl pt sv; do echo "export default { export: 'CSV ($c)', empty: '-' }" > src/labels.$c.js; done
mkdir -p tests/data && for n in 1 2 3 4; do echo "id,total" > tests/data/orders-$n.csv; done
mkdir -p tools/tmp && echo 'a,b' > tools/tmp/orders-check.csv
printf 'const cell = v => String(v)\n' > src/csv.js.orig
