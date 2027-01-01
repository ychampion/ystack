# undo

`/rewind` puts back what Claude's edit tools changed. It can't put back what a shell command did: `rm`, `mv`, `git reset --hard`, a generator that wrote over your files. With `snapshots` on, this mod saves the project's files before the first change of each turn and before every destructive command.

```text
/plugin install undo --marketplace ychampion/ystack
```

| Command | |
| --- | --- |
| `/undo-files` | The snapshots of this worktree, and what changed after each. |
| `/undo-files <n>` | What changed since snapshot n. |
| `/undo-files <n> apply` | Puts changed and deleted files back. Files made since stay; `--exact` removes them too. Add a path for only that file or folder. |

The present files are saved first, so an undo can be undone. Only you can apply one; Claude can't.

## Examples

- Turn on `snapshots`, then ask "clean up the old generated files". The files are saved before `rm` runs.
- `/undo-files`: the snapshots of this project, and what changed after each.
- After a `git reset --hard` that took your uncommitted work with it, `/undo-files` puts that work back.

## What it does to your repository

Nothing you can see. Branches, index, HEAD, stash, reflogs and objects stay as they are. Snapshots live in a store of their own, `.git/ystack-undo`, under `refs/ystack/undo/<session>/<n>`, so `git log --all` doesn't list them and no push sends them, `--mirror` included. They go after 7 days. To remove them all, delete that folder.

The store holds copies of untracked files, so on macOS and Linux only you can open it, and files come back with the permission bits they had. Windows has no such bits: the store has the permissions of the `.git` folder around it, and a restored file takes those too, so a file you gave its own access list has to be given it again.

git filters, hooks and fsmonitor named in a repository's config are never run.

## Limits

- git repositories only. Files outside the repository are not saved.
- Ignored files are saved only when a destructive command names them (`rm -rf dist`, `git clean -fdx`, `git worktree remove`), and never `node_modules`, `.venv`, `target` and other folders an install or build makes again.
- Files over 20 MB, and what is over 200 MB in total, are left out and named in `/undo-files <n>`.
- Submodules and repositories inside the repository are left alone.
- A committed file you hadn't changed comes back as git checks it out. With `core.autocrlf` that can mean other line endings than it had on disk; changed and new files come back byte for byte.
- A snapshot that would take over 1.5 seconds at the start of a turn (4 before a destructive command) is given up, and you are told once. Measured with nothing changed: about 0.35 s on 40,000 files on Linux, about 0.6 s on 3,800 files on Windows.

Questions and problems: [issues](https://github.com/ychampion/ystack/issues). What it reads, saves and connects to: [privacy](https://github.com/ychampion/ystack/blob/main/PRIVACY.md).
