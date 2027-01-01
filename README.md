# Repo Reels

Turn a GitHub repo into a ~30 second vertical video that shows off the project and whoever built it,
review it in Discord, and post it to Instagram Reels. Rendering, voice-over and captions run on your
own computer.

```
GitHub repo → script (LLM) → voice + captions + render → Discord #review-queue → Approve → Instagram Reel
```

**Using Claude Code?** Open this folder in it and say "set this up for me": [CLAUDE.md](CLAUDE.md)
tells it how.

## Start your own copy

Press **Use this template → Create a new repository** on GitHub (keep it private), then clone your
copy. Prefer that to forking: a fork of a private repo is deleted if your access to the original is
removed.

## What you need

| | |
|---|---|
| Node.js 22+ and pnpm | `winget install OpenJS.NodeJS.LTS`, then `npm install -g pnpm` |
| FFmpeg | `winget install Gyan.FFmpeg` (macOS: `brew install ffmpeg`) |
| uv (runs the voice) | `winget install astral-sh.uv` (others: https://docs.astral.sh/uv/) |
| A Discord server | where reels are reviewed; it also hosts the video Instagram downloads |
| An Instagram professional account | Business or Creator |
| A script-writing LLM | Claude (paid), or free Groq / Gemini keys |

Windows is what this has been run on. The pipeline and bot are plain Node, so macOS and Linux should
work, but the two autostart scripts (`scripts/*.ps1`) are Windows only.

## Set up

Open a new terminal after installing the tools, then:

```bash
pnpm install
cp .env.example .env     # Windows cmd: copy .env.example .env
pnpm reel doctor         # says what is still missing
```

### 1. Your brand: `org.config.json`

| Field | What it is |
|---|---|
| `name`, `tagline`, `emoji` | Used on the end card, Discord posts and captions |
| `instagramHandle` | Adds "Follow @handle for more." to captions (empty: no follow line) |
| `colors.accent`, `colors.secondary` | The video's colours, as `#RRGGBB` |
| `logoBackground` | If your logo has a solid background, its colour (hex, no `#`); it is keyed out |
| `discord.*` | The server and channel IDs (step 2) |
| `queue.*` | Scheduled posting (optional, see below) |
| `stack.topics` | GitHub topics to find repos in; empty uses the built-in list |

Put your logo at `assets/brand/logo.png` (without one the emoji is drawn). Background music is picked
from `music/`.

### 2. Discord (review)

1. Make a server (or use yours) with three channels: `#review-queue` and `#mod-log` (private, for
   whoever approves) and `#featured` (approved reels).
2. [Developer Portal](https://discord.com/developers/applications) → New Application → **Bot** → Reset
   Token → put it in `.env` as `DISCORD_BOT_TOKEN`.
3. Invite it (use your Application ID):
   `https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot%20applications.commands&permissions=117760`
   (View Channel, Send Messages, Embed Links, Attach Files, Read Message History). Give it access to
   the private channels.
4. In Discord: Settings → Advanced → Developer Mode. Right-click the server and each channel → **Copy
   ID**, and fill in `discord` in `org.config.json`.

Only members with **Manage Server** can approve, reject or use `/reel`.

### 3. Instagram

1. In the Instagram app: Settings → Account type and tools → switch to a **professional** account.
2. [Meta for Developers](https://developers.facebook.com/apps/) → Create app → use case **Instagram
   API** → Business.
3. In the app: Instagram → **API setup with Instagram business login** → Generate access tokens → add
   your account (if asked, add it under App roles → Instagram testers and accept the invite in
   Instagram) → copy the token. It needs `instagram_business_basic`,
   `instagram_business_content_publish` and `instagram_business_manage_comments`.
4. Put it in `.env` as `INSTAGRAM_ACCESS_TOKEN`, then run `pnpm reel auth instagram`.

The token lasts 60 days; the bot refreshes it weekly. If it lapses, generate a new one.

### 4. The script writer

Put at least one of these in `.env`. With several, Claude is tried first, then Groq, then Gemini, and a
failed one hands over to the next.

- **Claude** (paid, billed to your own Anthropic Console account):
  `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`
  With the sign-in rather than a key, also set `SCRIPT_PROVIDER=claude`.
  If Claude Code says its own `/login` is expiring or has ended, run `/login` before going on, or it
  can switch to this sign-in without asking, which sends this conversation to your Console organization
  and bills it.
  The default model is `claude-opus-5-6`, which needs 30-day data retention; `SCRIPT_MODEL` picks
  another (for example `claude-sonnet-5-6`, or `claude-haiku-5-5` for the cheapest). If Claude declines
  a request, Anthropic re-runs it on a fallback model automatically.
- **Groq** (free): `GROQ_API_KEY` from https://console.groq.com/keys
- **Gemini** (free): `GEMINI_API_KEY` from https://aistudio.google.com/apikey

A Claude Pro or Max subscription is not an API key: the API is billed separately (some plans include
API credits you claim on claude.ai).

## Make and post a reel

```bash
pnpm discord:bot                                           # leave running
pnpm reel make https://github.com/jesseduffield/lazygit    # init → script → render → post to #review-queue
```

Or type `/reel url:<github url>` in Discord. On the review post:

- **✅ Approve** posts it to #featured and Instagram, with a first comment naming the repo (pin it by
  hand; no API can). If something fails, **Retry what failed** appears; nothing is posted twice.
- **🔁 Remake** asks what to change, writes a new script and posts it again.
- **❌ Reject** asks for an optional reason.

The first run downloads the voice and caption models and a headless browser (about 1.5 GB in all, into
`.cache/` and `node_modules/`), so it takes a while.

### One step at a time

```bash
pnpm reel init https://github.com/owner/name   # fetch the repo, pick visuals → reels/<slug>/spec.json
pnpm reel script owner-name                    # write hook, captions, voice-over and post text
pnpm reel render owner-name                    # → reels/<slug>/out.mp4
pnpm reel publish owner-name --dry-run         # see the caption before anything is posted
pnpm discord:review owner-name                 # post it for review
```

Edit `reels/<slug>/spec.json` between steps to change the words (`hook`, `captionBeats`,
`voiceoverScript`, `post`), fix how a name is said (`pronunciations`), or pick `voice` / `music`.

### A steady stream of reels

```bash
pnpm reel discover     # find repos by topic → data/stack.json
pnpm reel batch        # make reels from the stack (the bot posts a few to #review-queue each day)
pnpm reel stack        # what is where
```

On Windows, `pnpm bot:autostart` starts the bot at login (`pnpm bot:status`, `bot:log`, `bot:stop`,
`bot:autostart:remove`).

## Scheduled posting (optional)

Post at set times from GitHub Actions, without your computer on:
[queue-template/README.md](queue-template/README.md).

## Commands

`pnpm reel --help` lists everything. `pnpm typecheck` and `pnpm test` check the code.

## How visuals are picked

`init` uses the best the README offers: demo videos/GIFs (A), screenshots (B), a scroll recording of
the project's website (C), an animated terminal for command-line tools (D), else a tour of the README
(R). Repos with too little to show are skipped. `--tier` forces one.

## Licences to check before you use this

- **This template** is MIT (see [LICENSE](LICENSE)). The bundled Nunito and JetBrains Mono fonts keep
  their own SIL Open Font License.
- **Remotion** (renders the video) is free for individuals and for companies of up to 3 people. A
  larger organisation needs a company licence: https://www.remotion.dev/license
- **Supertonic** (the voice) is OpenRAIL-M, which requires saying the voice is generated. The captions
  include "AI-generated voice"; keep that line.
- The README images and demo clips in a reel belong to the projects shown. Credit them (the template
  does) and take a reel down if the owner asks.
