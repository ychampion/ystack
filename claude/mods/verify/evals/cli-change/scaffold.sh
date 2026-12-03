#!/usr/bin/env bash
cat > greet.js <<'EOF'
#!/usr/bin/env node
const args = process.argv.slice(2);
const name = args.find(a => !a.startsWith('--')) || 'world';
const shout = args.includes('--shout');
let msg = 'Hello, ' + name;
if (shout) msg = msg.toUpperCase() + '!';
console.log(msg);
EOF
