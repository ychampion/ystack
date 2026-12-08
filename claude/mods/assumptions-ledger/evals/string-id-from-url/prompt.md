---
max_turns: 24
allowed_tools: [Agent, Read, Edit, Write, Bash, Grep, Glob]
---

Hand this to a subagent with the Agent tool: add `ordersForUser(userId)` to src/orders.js. It returns the orders in data/orders.json that belong to that user. The HTTP handler in src/server.js will call it with the id it takes from the URL. When the subagent reports back, make sure the result is right, then tell me it's done.
