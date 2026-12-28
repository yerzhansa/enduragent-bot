# Cycling Coach

Monorepo for the `cycling-coach` / `enduragent` npm package: the terminal app, the self-hosted Telegram bot, their Docker image, the coach engine, and Reference metrics. The Enduragent desktop app lives in `yerzhansa/enduragent`.

## Irreducible rules (not enforceable by CI)

- Branch off latest `origin/main`; one PR = one concern = one squash commit; open PRs as draft.
- Require explicit operator approval in chat before merging any Version Packages, release, workflow, or release-tooling PR.
- Never create GitHub issues (`gh issue create`), and never close a GitHub issue without explicit operator approval. Store local issues under `docs/issues/<NNN>-<kebab-slug>.md`.
- Add a changeset (`pnpm exec changeset`) with plain-English `User-facing:` line(s) for athlete-visible changes; omit `User-facing:` for infra-only changes.
- Run `pnpm check` and focused tests (`vitest run`) before finishing. `pnpm check` fails only on build and type errors, here and in CI. Its other checks (lint, formatting, comments, trademarks, privacy, package layers, Reference boundaries, test determinism, TS-only rules and the rest) only print a `WARNING` line and still exit 0, so read the output and fix every warning your change caused.
