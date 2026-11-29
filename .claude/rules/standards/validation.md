<!-- Synced from app-factory by sync-standards. Do not edit here. -->

# Validate before committing and pushing

- Before a commit, run the repo's lint, type check and unit tests and read the output.
- Before a push or PR, run every suite the repo has (lint, types, unit with coverage, stories, e2e), not only the ones you think you touched.
- In the commit summary and the PR body, say which suites ran and their result. If one could not run, say so instead of implying it passed.
