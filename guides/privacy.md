# Privacy

The full policy, covering both the website and the software, is at
<https://enduragent.icu/privacy.html>. This page names what the terminal app and the self-hosted
Telegram bot send.

Your training data stays on your machine, and no server of ours holds your training history.
The terminal app and the self-hosted Telegram bot send anonymous usage counts, such as app opened
or message sent ([listed below](#terminal-app-and-self-hosted-bot-usage-events)), never message
text, your Plan, your rides or keys; set `ENDURAGENT_TELEMETRY=0` or `DO_NOT_TRACK=1` to turn them
off, and they are always off on CI. Your prompt and the training numbers in it go to the model
provider you chose; your intervals.icu key goes to intervals.icu.

Access to a self-hosted Telegram bot is limited to an allowlist you control — see
[telegram.md](./telegram.md).

### Update checks & usage counting

As part of its background version-check behavior, Cycling Coach can make an HTTPS request to `ping.enduragent.icu`. That endpoint returns the latest published version (the same answer `registry.npmjs.org` gives) and records a pseudonymous installation count so the project can see roughly how many instances are running across install channels. The request contains no athlete data, message content, or credentials.

The request carries the binary name, its version, the install channel (`npm` or `docker`) and a
random installation ID kept in the data directory. The endpoint stores those four fields, a count,
and the time the request was received for up to three months so the project can estimate active
installations. Like any HTTPS service, its hosting provider can receive ordinary network metadata
such as an IP address and user agent.

The bot attempts telemetry on Telegram-mode startup and again every 24 hours, but a timestamp in the installation data directory limits it to at most once in any 24-hour period even across restarts. The timestamp is saved before the request, so a crash or an unreachable endpoint cannot retry telemetry for 24 hours. If the endpoint is unavailable or rate-limited, the bot silently falls back to `registry.npmjs.org` for the version result.

Set `CYCLING_COACH_NO_UPDATE_CHECK=1` to disable the automatic background checks (both the startup check and the daily re-check). The operator-initiated `/update` and `/whatsnew` commands never initiate telemetry; their version lookups use `registry.npmjs.org` and reuse a recent or already-running result. `/whatsnew` also reaches the GitHub Releases API for release notes. In managed container deploys, `/update` does not run npm; image hosts update by redeploying the container image.

### Terminal app and self-hosted bot usage events

An official release of the terminal app and of the self-hosted Telegram bot sends anonymous usage
events to `events.enduragent.icu`, which passes them on to PostHog in the US. The terminal app
tells you once, before its first event; the bot prints a usage line each time it starts, and its
welcome message tells each new chat. Set `ENDURAGENT_TELEMETRY=0` or `DO_NOT_TRACK=1` to turn them
off. They are always off on CI, and builds from source send nothing.

Each event carries a random install ID, a random session ID, the app version, the surface (`cli`
for the terminal app, with your OS: `macos`, `windows` or `linux`, its major version and your chip
type: `arm64` or `x64`; `telegram-self-hosted` for the bot, with no OS) and only the fields listed
here. A new session ID starts after 30 minutes without an event.

| Event | Sent by |
| --- | --- |
| `app_opened` | Terminal app, bot |
| `app_updated` (the version before the update) | Terminal app, bot: the first start after an update |
| `conversation_started` | Bot: a new chat, or `/start` |
| `message_sent` (a count, never the text) | Terminal app, bot |
| `coach_reply_finished` (provider, model, input and output tokens, cached tokens, the number of steps, duration, completed, stopped or failed, and for a failed reply what kind of failure: auth, billing, model, rate, network, data policy or other) | Terminal app, bot |
| `change_set_decided` (approved or rejected, and the number of workouts) | Terminal app, bot |
| `telegram_paired` | Bot: when `setup`, the bot's first start or `add-sender` adds a Telegram user to the allowlist |
| `telegram_command_used` (only `status`, `workout`, `plan`, `review`, `sync`, `feedback`, `start`, `language`, `version`, `whatsnew`, `update` or `other`) | Bot: an allowed user sends a command |

`telegram_command_used` never carries what follows the command, and any other command is sent
as `other`. Events never contain what you or the coach write, your Plan, rides
or other training data, keys, tokens, passwords, Telegram user IDs, your name or your email. Our
server derives your country from the IP address and then drops the IP.

### Feedback

Feedback is opt-in. Nothing is sent unless you write a note and send it: on Telegram, send
`/feedback` with a note. The bot POSTs the note to `feedback.enduragent.icu`. The coach model does
not receive it. The stored fields are the trimmed note, the channel (`telegram`), a random
submission UUID the bot generated, and the time the mailbox received it. Training data,
transcripts, credentials, intervals.icu athlete ids, ride files, the installation heartbeat UUID,
IP address, and user-agent are not stored. Notes are not used to train a model and are not written
to the heartbeat dataset. The operator deletes a note after reading, and in any case within twelve
months.
