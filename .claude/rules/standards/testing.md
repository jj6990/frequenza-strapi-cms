<!-- Synced from app-factory by sync-standards. Do not edit here. -->

# Tests are part of every change

- A feature or fix is not done until its tests exist and pass, written in the same change.
- Test behavior, not implementation. Cover valid input, edges and limits, invalid input, and each external-service error path.
- A bug fix adds a test that fails without the fix.
- Logic gets unit tests next to it; a component gets a story with a play function per state; a user-facing flow gets an e2e check.
- Never use `--no-verify`, never lower a threshold, and never skip, delete or exclude a test to get green. If a test is wrong, fix it and say why.
