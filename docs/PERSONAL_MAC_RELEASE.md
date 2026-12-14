# Personal macOS releases

From a clean `e/personal-build*` branch on an Apple Silicon Mac with the
repository's pinned Node and pnpm and Xcode command-line tools:

```bash
bash scripts/personal-mac-release.sh sync
bash scripts/personal-mac-release.sh build 1
bash scripts/personal-mac-release.sh push
```

`sync` fetches and merges upstream main. Resolve and conclude any Git merge
before continuing. Keep the Electron manifest at the upstream desktop version
when merging. Use revision `1` on a new upstream version and increment it for
another build of that version. The build stamps `+erwan.<revision>` in a
temporary worktree and writes a verified, ad hoc signed DMG to Downloads by
default. Pass a second build argument to write to another directory on a
volume that supports hard links.

`push` sends the current branch to `erwamartin/nimbalyst` with the repository’s
pre-push checks. Install the DMG manually. In Settings → Advanced → Release
Channel, turn on **Notify me about upstream releases** for notifications about
new upstream stable releases. **Check for Updates** opens the upstream releases
page.
