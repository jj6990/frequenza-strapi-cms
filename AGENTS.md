# frequenza-strapi-cms — agent guide

Strapi CMS that feeds frqz-web (frequenzamusic.com), hosted on Strapi Cloud. Node 22 (`.nvmrc`; `nvm use`); npm (Strapi Cloud installs with npm, so there is no `packageManager` pin).

## Commands

```bash
npm run dev              # strapi develop (autoreload)
npm run build            # admin panel build
npm run i18n:validate    # check the English seed against the Spanish content
npm run i18n:pipeline    # export content → build the English seed → seed localizations
```

## Rules for this repo

- Content schemas live in `src/api/*/content-types`. After a schema change, regenerate frqz-web's types there (`pnpm generate:strapi-types`).
- `npm run transfer:pull` / `transfer:push` move data to and from production Strapi Cloud: run them only when the user asks, and confirm the direction first.
- Never commit `.env` or transfer logs (`transfer_*.log`).

## Rules

Claude Code loads these automatically; other agents (Codex) read them from here.

| File | Read when |
|---|---|
| `.claude/rules/standards/*.md` | Always: shared rules synced from app-factory (language, testing, validation, git workflow, agent files). Never edit them here |
