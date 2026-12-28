unset CI
claude plugin test claude/mods/ystack-setup 2>&1 | grep -vE '^\(pass\)' ; claude plugin validate . 2>&1 | tail -2
