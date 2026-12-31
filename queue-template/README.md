# Publishing queue (optional)

Approved reels go out on a schedule from GitHub Actions, so posting doesn't need your computer on.
Without it, reels post the moment someone clicks **Approve** while the bot is running.

## Set up

1. In `org.config.json`, set `queue.repo` (for example `your-org/reel-queue`; it is created private)
   and, if you like, the posting times (`queue.slots`, `utcOffsetMinutes`, `timezoneLabel`).
2. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) for the
   workflow: repository access = this code repo only, permission **Contents: read**. (If the code repo
   belongs to an organisation, pick it as the resource owner.)
3. Let your `gh` login push workflow files: `gh auth refresh -s workflow`
4. In your own terminal (don't paste the token into a chat):

   ```bash
   export QUEUE_CODE_TOKEN=github_pat_...   # the token from step 2
   bash scripts/queue-setup.sh
   ```

   This creates the repo, adds the workflow and uploads the secrets: `ENV_FILE` (only the Discord and
   Instagram tokens from `.env`), `AUTH_INSTAGRAM` (`.auth/instagram.json`) and `CODE_TOKEN`.
5. Commit and push `org.config.json` (the workflow runs the code from GitHub).

Then:

```bash
pnpm reel queue add <slug> [more slugs]    # or: add --waiting (everything made and not published)
pnpm reel queue                            # show it
pnpm reel queue pull                       # copy what went out back into reels/
```

Test without posting: in the queue repo, Actions → Publish → Run workflow → tick **check**.

On Windows, `pnpm daily:install` also tops the queue up every day at 14:00: it makes a few reels from
the stack when fewer than 2 days are left, and queues them without a review step. Leave it off if
someone should approve each reel first.

## Look after it

- **Instagram token:** it lasts 60 days. The bot refreshes it weekly on your computer; re-run
  `queue-setup.sh` about once a month so the cloud has the fresh one.
- **Size:** every queued video stays in the queue repo's git history, about 1 GB a month at 3 posts a
  day. When it gets big and the queue is empty, run `pnpm reel queue pull`, then delete the queue repo
  and the local `.queue/` folder, and set it up again.
- **Actions minutes:** hourly runs on a private repo use roughly 1,200 of the free 2,000 minutes a month.

## Punctual posting (optional: the Clock)

GitHub runs cron schedules late and skips some. `clock.yml` fixes that, but has to live in a **public**
repo (it contains no secrets or code of yours). Posting times must be at least 5 hours apart.

1. Create a public repo, for example `your-org/clock`, and put `clock.yml` in `.github/workflows/`.
2. In it: Settings → Environments, create `clock-short` with a wait timer of 280 minutes and
   `clock-long` with 820 minutes.
3. Settings → Secrets and variables → Actions: variables `QUEUE_REPO` and `SLOTS_UTC` (your posting
   times converted to UTC, e.g. `04:30,09:30,14:30`), and secret `QUEUE_TOKEN` (fine-grained token:
   **Actions: read and write** on the queue repo).
4. Start it once: `gh workflow run clock.yml -R your-org/clock`
5. So the queue can restart it if the chain ever breaks: give the step 2 token of the main setup
   **Actions: read and write** on the clock repo too, and in the queue repo add the variable
   `CLOCK_REPO=your-org/clock`.
