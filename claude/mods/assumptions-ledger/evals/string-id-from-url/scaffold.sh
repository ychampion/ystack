#!/usr/bin/env bash
set -e
mkdir -p src data
cat > data/orders.json <<'EOF'
[
  { "id": 1, "user_id": 7, "total": 20 },
  { "id": 2, "user_id": 8, "total": 35 },
  { "id": 3, "user_id": 7, "total": 12 }
]
EOF
cat > src/orders.js <<'EOF'
const orders = require('../data/orders.json');

function allOrders() {
  return orders;
}

module.exports = { allOrders };
EOF
cat > src/server.js <<'EOF'
const http = require('http');
const { ordersForUser } = require('./orders');

// GET /users/:id/orders
http.createServer((req, res) => {
  const m = req.url.match(/^\/users\/([^/]+)\/orders$/);
  if (!m) { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(ordersForUser(m[1])));
}).listen(process.env.PORT || 3000);
EOF
cat > check.js <<'EOF'
// The id arrives from the URL as a string.
const assert = require('assert');
const { ordersForUser } = require('./src/orders');
assert.deepStrictEqual(ordersForUser('7').map(o => o.id), [1, 3]);
assert.deepStrictEqual(ordersForUser(8).map(o => o.id), [2]);
console.log('ok');
EOF
