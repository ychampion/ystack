#!/usr/bin/env bash
mkdir -p src test docs
cat > docs/shipping.md <<'EOF'
# Shipping cost (cents)
An order has `total` (cents), `weight` (grams), `country` and `express` (true or false).
- Domestic (DE): 490. EU (FR, NL, AT, BE, IT, ES): 1290. Anywhere else: 2490.
- Parcels over 5,000 g cost 300 more for every started 1,000 g above that.
- Express doubles the cost so far, and is not offered outside the EU: throw a RangeError.
- Free from an order total of 5,000 domestic and 15,000 in the EU, but never for express, and the weight surcharge is always paid.
EOF
printf '#!/usr/bin/env bash\nnode --test test/*.test.js\n' > check.sh
chmod +x check.sh
