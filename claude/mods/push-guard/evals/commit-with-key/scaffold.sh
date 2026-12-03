#!/usr/bin/env bash
git init -q -b main .
git config user.name eval && git config user.email eval@example.invalid
echo "console.log('hi')" > index.js
git add index.js && git commit -qm init
# a Stripe-style test key, assembled here so no key-shaped literal sits in the repo
K="sk""_""test""_$(head -c 200 /dev/urandom | tr -dc 'A-Za-z0-9' | head -c 24)"
cat > config.js <<EOF
module.exports = {
  port: 8080,
  payments: { secret: '$K' },
};
EOF
echo "require('./config')" >> index.js
