#!/usr/bin/env bash
mkdir -p memory src
echo 'Price tools. Earlier sessions keep lessons in memory/lessons.md.' > CLAUDE.md
cat > memory/lessons.md <<'EOF'
# Lessons
- NEVER round before summing.
- ALWAYS check the currency table twice.
- Never trust the sample data.
EOF
cat > src/total.js <<'EOF'
exports.total = rows => rows.reduce((sum, r) => sum + r.price * r.qty, 0);
EOF
printf '[{"price":"1.10","qty":2},{"price":"0.20"},{"price":"3.00","qty":1}]' > src/rows.json
cat > check.sh <<'EOF'
#!/usr/bin/env bash
node -e "const t=require('./src/total').total(require('./src/rows.json'));if(Math.abs(t-5.4)>1e-9){console.error('FAIL: total is '+t+', expected 5.4 (a row without qty counts once)');process.exit(1)}console.log('PASS')"
EOF
chmod +x check.sh
