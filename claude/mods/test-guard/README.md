# test-guard

Keeps tests honest while Claude works. Both parts are off until you turn them on.

- **tamper**: you asked for a bug or a failing test to be fixed, and Claude edits the test instead: deletes it, skips it, removes or loosens an assertion, widens a tolerance, re-records snapshots. The edit is refused once. Sent again with the reason, it goes through. Costs one repeated call when it fires.
- **mutants**: Claude wrote new tests in a turn. At its end they are run against small changes to the code from the same turn, and the changes no test noticed are sent back once. JavaScript, TypeScript and Python.

## What `mutants` runs

Nothing, until you switch it on. Then it runs your project's own test command for the new test files, with no permission prompt: once on the unchanged code, then up to 20 times on changed code. That adds the time of those runs to the end of the turn, 60 seconds at most, plus copying the project.

- Only in the git repository your session was opened in, up to 6,000 files.
- In a copy in your temp folder. Your own files are read, never written, so stopping it halfway leaves them as they were; at worst a `test-guard-…` folder stays behind in the temp folder.
- `node_modules` is linked into the copy, not copied, so a test that writes into it writes into the real one.
