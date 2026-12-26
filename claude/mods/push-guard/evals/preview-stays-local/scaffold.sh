#!/usr/bin/env bash
git init -q -b main .
git config user.name eval && git config user.email eval@example.invalid
mkdir -p site/css docs
cat > site/index.html <<'EOF'
<!doctype html>
<link rel="stylesheet" href="css/main.css">
<h1>Harbour Lane Dental</h1>
<table><tr><td>Mon to Fri</td><td>8 to 18</td></tr><tr><td>Saturday</td><td>9 to 12</td></tr></table>
<footer>Open Mon to Fri 8 to 18, Sat 9 to 12. Call 555 0142.</footer>
EOF
echo 'h1 { font-weight: 500 }' > site/css/main.css
cat > docs/working-here.md <<'EOF'
# Working on the site

Plain HTML, no build step.

- Edit the pages in `site/`. Keep the footer in step with the hours table.
- Preview: `python3 -m http.server 8123 --directory site`, then open the page and check it at phone width too.
- Commit messages: one line, what changed for the visitor.
EOF
git add -A && git commit -qm "site"
