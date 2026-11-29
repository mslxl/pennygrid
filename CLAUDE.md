# wealth

## Coding conventions

- Reuse existing repository logic first; do not introduce unnecessary or premature abstractions.
- Keep code readable; do not sacrifice clarity for overly compressed or "clever" shortcuts.
- Avoid unnecessary layers of indirection.

## Cross-platform parity

- All work is cross-platform by default: when a change touches behavior one surface has, check the other surfaces and align them in the same change. Share the implementation rather than duplicating it.

## Testing

- Skip new tests unless requested, required by the repo, or needed to catch a specific regression existing tests would miss.

## Git merges

Merge feature branches into `main` only after verifying the baseline.

- **Baseline:** run `git fetch origin --prune`; confirm local `main` matches `origin/main` (or that divergence is intentional). `git merge-base main <feature>` must be the intended old `main`.
- **Branch name:** before merging, check that the branch name accurately describes the change. If it does not, stop and ask the user whether to rename it before merging; do not rename silently.
- **Merge strategy:** from a clean `main` checkout (use a temporary worktree if `main` is not checked out):
  - **Single-commit branch** (exactly one commit after branching off `main`): fast-forward merge (`git merge --ff-only <feature>`) is allowed when `main` can fast-forward; otherwise use `--no-ff`.
  - **Multi-commit branch** (more than one commit after branching off `main`): use `git merge --no-ff <feature>` so the feature commits and their SHAs are preserved. `git update-ref` is fast-forward only and is not a substitute for a merge commit.
- **Fast-forward or direct push override:** for multi-commit branches, if the user asks for a fast-forward or a direct push to `main` instead of a `--no-ff` merge, ask them to confirm and suggest using `git merge --no-ff <feature>` instead. Proceed only if they confirm after being asked.
- **Message:** for `--no-ff` merges, keep Git's generated message and do not pass `-m`, e.g. `Merge branch '<feature>' into main`. Do not rewrite it as `feat:` or `chore:`; Conventional Commits defines no merge type and commitlint ignores merge messages by default. Use a Conventional Commit only for squash merges, where the squashed commit is the feature commit.
- **Verify before push:**
  - For `--no-ff` merges, `main^1` is the old `main` and `main^2` is the feature tip; when `main` has no independent changes, `main^{tree}` equals `<feature>^{tree}`. For single-commit fast-forward merges, `main` matches `<feature>` and `main^1` is the old `main`.
  - Run the repo's full test gate on the merged tree, not only on the feature branch.
- **Rewrites:** do not rewrite pushed history without explicit approval. If approved, preserve tree, parents, author, committer, and timestamps; verify all headers are byte-identical except the message.

## Agent skills

### Issue tracker

Issues and specs are tracked as local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles, recorded as `Status:` lines in the issue file. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
