# Architecture

## How it works

```
┌─────────────────────────────────────────────────────────┐
│                          You                            │
│                    Telegram / CLI                       │
└────────────────────────────┬────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────┐
│                  Cycling Coach Agent                    │
│                                                         │
│  ┌──────────────┐  ┌─────────────┐  ┌───────────────┐   │
│  │ Coaching     │  │ Cycling     │  │ Memory        │   │
│  │ persona &    │  │ logic       │  │ goals, notes, │   │
│  │ domain skills│  │ zones, plans│  │ preferences   │   │
│  └──────────────┘  └─────────────┘  └───────────────┘   │
│                                                         │
│  ┌──────────────────────────────────────────────────┐   │
│  │                Intervals.icu API                 │   │
│  │ fitness · fatigue · form · rides · push workouts │   │
│  └──────────────────────────────────────────────────┘   │
└────────────────────────────┬────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────┐
│             LLM  (Claude / GPT / Gemini)                │
│      Interprets data + coaching knowledge → response    │
└─────────────────────────────────────────────────────────┘
```

1. **You send a message** — via Telegram or the command line ("Build me a 12-week gran fondo plan", "What should I ride today?")
2. **The coach reads your history** — goals, past conversations, injury notes, and preferences stored locally on your machine
3. **It pulls your real data** — current fitness, fatigue, form, recent rides, FTP, and zones from intervals.icu
4. **It runs cycling logic** — zone calculations, periodization models, feasibility checks, workout structure — all deterministic, no guessing
5. **An LLM puts it together** — Claude, GPT, or Gemini interprets everything and responds like a knowledgeable coach
6. **Workouts land on your calendar** — structured intervals pushed to intervals.icu, which syncs to Garmin, Wahoo, Hammerhead, COROS, Suunto, and Zwift

## What the agent can do

### Cycling logic (runs locally, no API calls)

- **Zone calculator** — 6 power zones from FTP (Z1 Recovery through Z6 VO2max)
- **Plan builder** — periodized training plan from athlete profile (linear, block, reverse linear, polarized, pyramidal models)
- **Feasibility check** — assesses whether FTP or W/kg targets are realistic
- **Sample weeks** — generates weekly workout templates by volume tier with hard session spacing

### intervals.icu integration

- Fetch athlete profile (FTP, weight, max HR, zones)
- Fetch recent activities (load, intensity, duration)
- Fetch wellness data (fitness, fatigue, form, HRV, resting HR, sleep)
- Push workouts to calendar → auto-syncs to Garmin, Wahoo, Hammerhead, COROS, Suunto, and Zwift

### Memory

File-based at `~/.cycling-coach/`:
- `memory/MEMORY.md` — long-term: goals, injury history, preferences
- `memory/2026-04-13.md` — daily conversation notes
- `plans/current-plan.json` — active training plan

The agent reads memory at the start of each conversation and writes to it when significant decisions are made (new goal, plan change, injury).

Conversation transcripts live at `~/.cycling-coach/sessions/<chatId>.jsonl`. A session reset renames the transcript to a timestamped archive (`<chatId>.jsonl.reset.<timestamp>`) rather than deleting it, and archives are kept indefinitely by default. To opt into age-based cleanup, set `session.resetArchiveRetentionDays` in `config.yaml` (or the `SESSION_RESET_ARCHIVE_RETENTION_DAYS` env var) to the number of days to keep archives; `0` — the default — keeps them forever. Archive files are owner-readable only (mode `0600`).

## Repository layout

A pnpm monorepo. Only `cycling-coach` is published to npm; it bundles the private packages around
it into one file. Sport-agnostic infrastructure lives in `core`, and each sport implements the
Sport contract that `engine` publishes.

```
packages/
  cycling-coach/       # The published npm package and CLI binary (also published as `enduragent`)
  core/                # Sport-agnostic infrastructure: setup wizard, memory, secrets,
                       # Telegram and terminal channels, updater, intervals.icu
  engine/              # Coaching engine: agent loop, system prompt, tools, sport contract
  kernel/              # Portable compute and Reference metrics; I/O via injected ports
  coach-contract/      # Shared schemas: model catalog, usage events, turn events
  i18n/                # Message catalogs for every supported language
  sport-cycling/       # Cycling: soul, skills, tools, schemas
  sport-running/       # Running: critical-speed-anchored pace zones, soul, skills, tools
  sport-duathlon/      # Duathlon coordinator (alpha)
  running-coach/       # Running agent package (not published)
  duathlon-coach/      # Duathlon agent package (alpha, not published)
tools/                 # Repository checks, release tooling, coach evals, Reference parity
guides/                # These docs
```

## Development

Full-workspace commands use the Node.js 24 runtime resolved from the root `devEngines.runtime`
range and locked by pnpm.

```bash
pnpm install
pnpm build        # build every package
pnpm dev          # run the coach from source
pnpm check        # build, type-check, lint and the repository checks
pnpm test         # vitest
pnpm fmt          # oxfmt
```

### Separating dev from prod

Set `CYCLING_COACH_HOME` to isolate `pnpm dev` from the globally-installed
`cycling-coach` CLI. Each dir has its own `config.yaml`, `auth-profiles.json`,
`sessions/`, and `memory/`, so dev and prod never collide:

```bash
# .env (loaded only by `pnpm dev`)
CYCLING_COACH_HOME=~/.cycling-coach-dev
```

The global install keeps using `~/.cycling-coach`. For full isolation, run
`pnpm run setup` once against the dev home to register a separate Telegram bot
token and (recommended) a separate intervals.icu athlete.

## Tech stack

| Dependency | Version | Purpose |
|-----------|---------|---------|
| [Vercel AI SDK](https://sdk.vercel.ai/) | 6.x | Model-agnostic LLM interface with tool calling |
| [intervals-icu-api](https://github.com/yerzhansa/intervals-icu-api) | local | TypeScript client for intervals.icu |
| [grammY](https://grammy.dev/) | 1.x | Telegram bot framework |
| [Zod](https://zod.dev/) | 4.x | Schema validation |
| [oxlint](https://oxc.rs/) | 1.x | Linter |
| [oxfmt](https://oxc.rs/) | 0.x | Formatter |
| [TypeScript](https://www.typescriptlang.org/) | 6.x | Type system |
| [Vitest](https://vitest.dev/) | 4.x | Testing |
