# Backward compatibility

During development, target the current version of Pennygrid. Unless the user explicitly requests backward compatibility, skip migrations, fallbacks, and special cases for older app versions, stored data, and internal APIs. Update callers and test fixtures to use the current format.

# Git commits

Use Conventional Commits for all non-merge commits, including squash commits. Write the subject as `type: description` or `type(scope): description`, for example `fix(nav): keep settings at the bottom of the sidebar`.

For merge commits, keep Git’s generated message as specified in [CLAUDE.md](CLAUDE.md#git-merges).
