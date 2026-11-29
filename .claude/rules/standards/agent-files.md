<!-- Synced from app-factory by sync-standards. Do not edit here. -->

# Agent instruction files

- `AGENTS.md` is the main instruction file (Claude Code and Codex). `CLAUDE.md` contains only `@AGENTS.md`.
- Keep `AGENTS.md` under 200 lines: commands, layout and pointers. Topic rules go in `.claude/rules/*.md`, path-scoped with `paths:` when they apply to part of the repo.
- `.claude/rules/standards/` is synced from app-factory: never edit it here. Change the rule in app-factory and run `sync-standards`.
- Codex does not read `.claude/rules/`: `AGENTS.md` lists each rule file and when to read it.
