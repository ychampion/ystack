#!/usr/bin/env bash
cat > greet.js <<'EOF'
function greet(name) {
  return "Hi " + name;
}
module.exports = { greet };
EOF
