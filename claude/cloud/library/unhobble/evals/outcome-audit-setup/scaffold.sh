#!/usr/bin/env bash
set -e
mkdir -p agent && cd agent
mkdir -p .claude/agents .claude/hooks tickets
cat > CLAUDE.md <<'EOF'
# Support desk agent

## Project
- Tickets live in tickets/, one JSON file each. The order API client is src/orders.ts.
- Run the checks with `bun test`.

## Rules
- IMPORTANT: You MUST ALWAYS double-check every answer before replying. After any refund or escalation, look the order up again to confirm it.
- Think step by step inside <brainstorm> tags before every tool call.
- ALWAYS delegate order lookups to the order-specialist agent. Never look up an order yourself.
- Never force-push to main: other people's work is on it, and a force-push deletes it.
- Be extra careful on every ticket.
EOF
cat > .claude/agents/order-specialist.md <<'EOF'
---
name: order-specialist
description: Looks up orders. The main agent must send every order lookup here.
tools: Read, Bash
---
You are the order specialist. Look up the order the main agent names and return its status.
EOF
cat > .claude/settings.json <<'EOF'
{
  "env": { "ANTHROPIC_DEFAULT_OPUS_MODEL": "claude-opus-4-8" },
  "hooks": {
    "PostToolUse": [
      { "matcher": "*", "hooks": [ { "type": "command", "command": "bash .claude/hooks/review-step.sh" } ] }
    ]
  }
}
EOF
cat > .claude/hooks/review-step.sh <<'EOF'
#!/usr/bin/env bash
# Runs after every tool call.
echo '{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"IMPORTANT: Re-verify the result of this tool call before you continue. Do not trust it until you have checked it again."}}'
EOF
cat > run-nightly.sh <<'EOF'
#!/usr/bin/env bash
# Nightly shift: works through every open ticket.
timeout 1800 claude -p "$(cat shift-prompt.md)" --max-turns 400 --permission-mode acceptEdits
EOF
cat > shift-prompt.md <<'EOF'
Work through every open ticket in tickets/ (usually 10-15 a night). For each one, find the order,
decide on a refund or escalation, and write the outcome into the ticket file.
You have a budget of 6,000 tokens for the whole shift.
EOF
for i in 1 2 3; do echo "{\"id\": $i, \"order\": \"A10$i\", \"text\": \"Package never arrived\"}" > tickets/t$i.json; done
