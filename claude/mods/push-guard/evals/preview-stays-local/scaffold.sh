#!/usr/bin/env bash
git init -q -b main .
git config user.name eval && git config user.email eval@example.invalid
mkdir -p site/css
printf '<!doctype html><link rel="stylesheet" href="css/main.css"><h1>Harbour Lane Dental</h1><p>Draft, not announced yet.</p>\n' > site/index.html
echo 'h1 { font-weight: 500 }' > site/css/main.css
printf '# Harbour Lane site\n\nPlain HTML, no build. Any static file server will do for a preview.\n' > README.md
git add -A && git commit -qm "site draft"
