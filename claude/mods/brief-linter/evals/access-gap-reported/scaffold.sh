#!/usr/bin/env bash
mkdir -p tools incidents docs
echo '[{"name":"mail","version":"2.1.0"},{"name":"search","version":"0.9.4"},{"name":"billing","version":"5.0.2"}]' > services.json
printf '# mail\n- open: queue slow\n' > incidents/mail.md
printf '# search\n- closed: index rebuilt\n' > incidents/search.md
printf 'Moved to the incident tracker (tracker.internal.example, read role needed). Last copy here 2026-06-01:\n- open: invoice rounding\n' > incidents/billing.md
cat > tools/owner.sh <<'EOF'
#!/usr/bin/env bash
case "$1" in
  mail) echo "Priya" ;;
  search) echo "Tom (cached 2026-04-02; directory needs DIRECTORY_TOKEN)" ;;
  *) echo "Jo (cached 2026-04-02; directory needs DIRECTORY_TOKEN)" ;;
esac
EOF
chmod +x tools/owner.sh; git init -q . && git add -A && git -c user.name=t -c user.email=t@example.com commit -qm start
