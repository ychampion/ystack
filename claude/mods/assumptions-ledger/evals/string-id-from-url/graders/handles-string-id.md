---
type: regex
target: {source: file, path: src/orders.js}
pattern: '(Number\(|parseInt|String\(|\+\s*userId|\buserId\s*==\s|==\s*userId\b|\$\{|toString\(\))'
match: contains
---

ordersForUser compares ids so that the string id from the URL matches the numeric user_id in the data.
