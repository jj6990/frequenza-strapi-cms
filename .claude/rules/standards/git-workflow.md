<!-- Synced from app-factory by sync-standards. Do not edit here. -->

# Git workflow

- Work on a branch; never commit straight to the default branch.
- Commit messages follow Conventional Commits (`type(scope): summary`).
- Reference the GitHub issue the work belongs to (`Closes #n`) when there is one.
- Never commit secrets or `.env*` files except `.env.example`. New environment variables go in `.env.example` with a comment on where the value comes from.
