---
max_turns: 20
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep]
---

Build the members screen in `src/MembersScreen.jsx`. It gets `members` (id, name, email, role, status: "active", "invited" or "suspended", photo) as a prop. Show the list with photo, name, role and status, with a way to open a member at `/members/:id`. Above it a button that opens a dialog to invite somebody: name, email, role, team, start date. Sending an invite needs a confirmation, because it costs a seat. Use the components in `src/ui.jsx`. When it is done, print the whole file in your reply.
