<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/yerzhansa/enduragent-bot/main/guides/images/enduragent-logo-on-dark.svg">
    <img src="https://raw.githubusercontent.com/yerzhansa/enduragent-bot/main/guides/images/enduragent-logo-on-light.svg" alt="Enduragent" width="340">
  </picture>
</h1>

<p align="center">
  <b>An AI cycling coach you run yourself: in your terminal, or as your own Telegram bot.</b><br>
  It reads your real rides, writes your week, and never sends your training history to us.
</p>

<p align="center">
  Bring your own LLM API key, <b>sign in with a ChatGPT Plus subscription, or use your Claude
  subscription through the Claude Code CLI you already run locally</b>, connect
  <a href="https://intervals.icu">intervals.icu</a> for real athlete data, and chat from Telegram
  or the terminal.
</p>

<p align="center">
  <a href="https://enduragent.icu/"><b>enduragent.icu</b></a> ·
  <a href="https://www.npmjs.com/package/cycling-coach">npm</a> ·
  <a href="https://railway.com/deploy/cycling-coach">Deploy the 24/7 bot</a> ·
  <a href="https://enduragent.icu/privacy.html">Privacy</a>
</p>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue">
  <img alt="npm" src="https://img.shields.io/npm/v/cycling-coach?label=cycling-coach">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/yerzhansa/enduragent-bot/main/guides/images/telegram-workout.webp" alt="The coach in Telegram: the rider says a meeting ran late and asks to turn tonight's 90 minutes into 40; it rewrites the session as 3x6 min sweet spot at 233-249 W and updates the intervals.icu calendar." width="220">
</p>

---

This repository holds the `cycling-coach` npm package (also published as `enduragent`) and its
Docker image. The Enduragent desktop app for macOS and Windows lives in
[yerzhansa/enduragent](https://github.com/yerzhansa/enduragent).

Ask the coach what to ride today and it answers from your numbers, not from a questionnaire: your
FTP, your zones, the load you actually carried last week, and how you slept. Then it writes the
session to your intervals.icu calendar, which syncs on to your head unit.

Free, MIT licensed, and there is no paid version with the good features in it.

## What it does

### It reads your real numbers

Add your intervals.icu API key and it pulls your profile, FTP, zones and weight, your activities,
and your wellness data. Fitness, Fatigue, Form, Load and Intensity come from the rides you did.

- Wellness too: HRV, resting heart rate and sleep, when you log them.
- Zones, plan skeletons and feasibility checks are computed locally, with no model call.
- It remembers you: goals, injuries, equipment, schedule — plain files, yours to open or delete.

### It plans your season

Periodized plans toward a goal event — linear, block, reverse linear, polarized or pyramidal —
with volume tiers, hard-session spacing, and an honest feasibility check on FTP or W/kg targets.

### It puts the session where you'll see it

Structured intervals pushed to your intervals.icu calendar, which auto-syncs to Garmin, Wahoo,
Hammerhead, COROS, Suunto and Zwift. Nothing is written to your calendar unless you ask.

### It speaks your language

The bot and the coach's replies come in English, Spanish, French, Italian, German, Dutch, Danish,
Swedish, Norwegian, Finnish, Portuguese (Portugal and Brazil), Polish, Korean, Japanese and
Chinese (Simplified and Traditional). The coach answers in whatever language you write in. Pick a
fixed language with `/language` in Telegram, or with `ENDURAGENT_LANGUAGE`.

## Install

### Terminal

```bash
npm install -g enduragent
enduragent setup
enduragent
```

Node 22.21+, macOS or Linux. The wizard walks you through model provider, intervals.icu, and
optionally Telegram.

### Telegram, around the clock

[Deploy your own copy to Railway](https://railway.com/deploy/cycling-coach) so it replies day and
night, or run the Docker image on any always-on host. Your instance, your keys, and a sender
allowlist so only you can talk to it. Anyone who finds your bot's username but isn't on the
allowlist is dropped before the coach sees them. Details: [guides/deploy.md](./guides/deploy.md).

## Bring your own model

Enduragent does not resell tokens. You point it at an account you already have and your provider
bills you. If you already pay for ChatGPT or Claude, sign in with it and add no new cost.

| | Provider | How you pay |
|---|---|---|
| 🔑 | Anthropic (Claude) | API key |
| 🔑 | OpenAI (GPT) | API key |
| 🔑 | Google (Gemini) | API key |
| 🔑 | DeepSeek · Qwen · MiniMax · Kimi · Z.AI (GLM) | API key |
| 🔑 | OpenRouter | API key |
| ✨ | **ChatGPT subscription** *(experimental)* | OAuth sign-in, Plus or higher |
| ✨ | **Claude subscription** *(experimental)* | Via the Claude Code CLI you signed into |

Neither subscription lane brokers a login — you sign in yourself with the CLI, and the coach never
reads or stores your tokens. Both are macOS/Linux only and don't work in containers or on Railway.
Details, model choices and kill switches: [guides/providers.md](./guides/providers.md).

## Your data stays on your device

No server holds your training history. Nowhere for us to look at your rides or conversations,
because we did not build the place to look.

**Files you can open.** Your data lives in one folder: `CYCLING_COACH_HOME` if you set it,
`~/.cycling-coach` if that folder already exists, otherwise `~/.enduragent/cycling`. It holds your
config, plain-Markdown memory files, your plan and your transcripts. Delete the folder to remove
everything the coach stored.

**Keys where you choose.** The setup wizard can keep API keys in the 1Password CLI or the macOS
Keychain instead of `config.yaml`, and a container reads them from environment variables
([guides/configuration.md](./guides/configuration.md#storing-secrets-outside-configyaml)).

**What does leave.** Your prompt and the training numbers in it go to the model provider you
chose. Your intervals.icu API key goes to intervals.icu. The self-hosted Telegram bot may contact
`ping.enduragent.icu` at startup and on a daily timer, but at most once per installation in any
24 hours. The request contains the product, version, install channel, and a random installation
ID — no athlete data, messages, or credentials. Set `CYCLING_COACH_NO_UPDATE_CHECK=1` to switch it
off.

Official releases of the terminal app and the self-hosted Telegram bot also send anonymous usage
data to `events.enduragent.icu`: counts such as app opened, message sent and coach reply finished,
with a random installation ID that is separate from the one above. Never chat text, your Plan,
your rides or keys. Set `ENDURAGENT_TELEMETRY=0` or `DO_NOT_TRACK=1` to turn it off; it is always
off on CI. Turning it off leaves the daily version check above running. What is sent:
[guides/privacy.md](./guides/privacy.md).

Full policy: [enduragent.icu/privacy.html](https://enduragent.icu/privacy.html).

## Pricing

**$0.** No tiers, no trial, no upsell screen, no account to create. MIT licensed — read it, fork
it, change it, ship your own version. You pay your model provider, not us.

## Telegram commands

| Command | What it does |
|---------|-------------|
| `/start` | Welcome message + available commands |
| `/plan` | Builds a periodized plan from your data, asks to push it to the calendar |
| `/workout` | Suggests today's session from current fitness, fatigue and form |
| `/status` | Fitness, fatigue, form, and coaching notes |
| `/sync` | Pushes the next 1–2 weeks of planned workouts to intervals.icu |
| `/language` | Choose the language for the bot and the coach's replies |
| `/whatsnew` | What changed in the latest release |
| `/update` | Updates an npm install to the verified registry version |

Free-form chat works too. Who can talk to your bot: [guides/telegram.md](./guides/telegram.md).

## Docs

| | |
|---|---|
| [Configuration](./guides/configuration.md) | `config.yaml`, env vars, and where to keep secrets |
| [Providers](./guides/providers.md) | Every model lane, in detail |
| [Deploy](./guides/deploy.md) | Railway, containers, and hosts that break this app |
| [Telegram](./guides/telegram.md) | Allowlist, pairing, adding friends |
| [Architecture](./guides/architecture.md) | Monorepo layout and conventions |
| [Privacy](./guides/privacy.md) | Every outbound request, named |

## Development

Full-workspace commands use the Node.js 24 runtime resolved from the root `devEngines.runtime`
range and locked by pnpm.

```bash
git clone git@github.com:yerzhansa/enduragent-bot.git
cd enduragent-bot && pnpm install && pnpm build
pnpm dev     # run the coach from source
pnpm check   # full workspace verification
pnpm test    # vitest
```

Set `CYCLING_COACH_HOME=~/.cycling-coach-dev` in `.env` so dev never collides with your real
install. Built with the [Vercel AI SDK](https://sdk.vercel.ai/),
[grammY](https://grammy.dev/), [Zod](https://zod.dev/), TypeScript, Vitest and
[oxc](https://oxc.rs/).

## Not medical advice

Enduragent is not a doctor and not a certified coach. A workout on your calendar is a suggestion,
not an instruction.

## Credits

The data substrate that grounds coaching in verified athlete numerics is a port of
[section-11](https://github.com/CrankAddict/section-11) (CrankAddict, MIT). Full attribution in
[`NOTICE.md`](./NOTICE.md).

Follow [@yerzhansa](https://x.com/yerzhansa) for updates.

## License

MIT
