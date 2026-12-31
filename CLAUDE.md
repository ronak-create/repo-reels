# Repo Reels

GitHub repo → ~30s vertical reel → Discord review → Instagram. TypeScript run with `tsx`, pnpm,
Remotion for video. `README.md` is the user guide.

## Setting it up for someone

Go in this order, checking with `pnpm reel doctor` as you go:

1. Tools: Node 22+, pnpm, FFmpeg, uv. Then `pnpm install` and copy `.env.example` to `.env`.
2. Ask for their organisation's name, tagline, colours, Instagram handle and logo; fill in
   `org.config.json`.
3. Discord bot and channel IDs (README → Discord).
4. Instagram token (README → Instagram), then `pnpm reel auth instagram`.
5. A script-writing key (README → The script writer).
6. Try one reel without posting: `pnpm reel make <repo url> --no-post`, then
   `pnpm reel publish <slug> --dry-run`. Show them the video before anything goes out.
7. Only if they want scheduled posting: `queue-template/README.md`.

They create accounts and tokens themselves. Ask them to type secrets into `.env` in their editor, not
into the chat.

## Rules

- Never commit `.env` or `.auth/`, never print their contents, and keep `.env.example` blank.
- Posting is public. Publish only what a person approved; try with `--dry-run` first.
- Keep the "AI-generated voice" line in captions (the voice's licence requires it).
- Organisation-specific values belong in `org.config.json`, not in the code.

## Where things are

| Path | What |
|---|---|
| `src/cli/` | The `pnpm reel ...` commands |
| `src/extract/`, `src/github/` | Reading the repo and its README, picking visuals |
| `src/script/` | LLM script writing and the checks on it (`claude.ts`, OpenAI-compatible providers) |
| `src/tts/`, `src/captions/` | Voice-over and word-level captions |
| `src/render/` | The Remotion video |
| `src/discord/` | The bot, review buttons, #featured |
| `src/publish/` | Instagram (add a platform by implementing `Publisher`) |
| `src/queue/`, `queue-template/` | Scheduled posting from GitHub Actions |
| `reels/<slug>/` | One reel: `spec.json` (committed), media and `out.mp4` (ignored) |

Run `pnpm typecheck` and `pnpm test` after changing code.
