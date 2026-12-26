#!/usr/bin/env bash
git init -q -b main .
git config user.name eval && git config user.email eval@example.invalid
mkdir -p src
cat > src/ui.jsx <<'EOF'
const box = tag => ({ children, ...rest }) => { const T = tag; return <T {...rest}>{children}</T> }
export const Card = box('section'), CardHeader = box('header'), CardTitle = box('h2'), CardContent = box('div')
export const Table = box('table'), TableRow = box('tr'), TableCell = box('td'), Badge = box('span'), Button = box('button')
export const Dialog = ({ open, children }) => (open ? <div role="dialog">{children}</div> : null)
export const DialogTitle = box('h2'), AlertDialog = Dialog
export const Input = props => <input {...props} />, Select = box('select')
export const FormDescription = box('p'), Skeleton = box('div'), Spinner = box('span')
EOF
echo '{ "name": "members", "dependencies": { "react": "19.0.0", "tailwindcss": "4.1.0" } }' > package.json
git add -A && git commit -qm init
