#!/usr/bin/env bash
# Set up (or update) the publishing queue: the private repo named in org.config.json, its workflow,
# variables and secrets. Re-run after changing a token. Prints names only, never values.
#   QUEUE_CODE_TOKEN=github_pat_... bash scripts/queue-setup.sh
# See queue-template/README.md.
set -euo pipefail
cd "$(dirname "$0")/.."

die() { echo "$*" >&2; exit 1; }

queue=$(node -p "require('./org.config.json').queue.repo" | tr -d '\r')
[ -n "$queue" ] || die "Set queue.repo in org.config.json first (e.g. your-org/reel-queue)."
[ -n "${QUEUE_CODE_TOKEN:-}" ] || die "Set QUEUE_CODE_TOKEN to a fine-grained token that can read this repo (queue-template/README.md, step 2)."
[ -f .env ] || die "No .env here (copy .env.example and fill it in)."
[ -f .auth/instagram.json ] || die "Not signed in to Instagram yet. Run: pnpm reel auth instagram"
for key in DISCORD_BOT_TOKEN INSTAGRAM_ACCESS_TOKEN; do
  grep -qE "^$key=.+" .env || die "$key is missing from .env."
done
code=$(gh repo view --json nameWithOwner --jq .nameWithOwner 2>/dev/null || true)
[ -n "$code" ] || die "This folder has no GitHub repo yet; push it first."

gh repo view "$queue" >/dev/null 2>&1 || gh repo create "$queue" --private

work=$(mktemp -d)
env_file=$(mktemp)
trap 'rm -rf "$work" "$env_file"' EXIT

git clone --quiet "https://github.com/$queue.git" "$work/q"
mkdir -p "$work/q/.github/workflows" "$work/q/reels"
cp queue-template/publish.yml "$work/q/.github/workflows/publish.yml"
[ -f "$work/q/schedule.json" ] || printf '{\n  "items": []\n}\n' > "$work/q/schedule.json"
[ -f "$work/q/README.md" ] || printf '# Publishing queue (private)\n\nManaged by `%s`: see queue-template/README.md there.\n' "$code" > "$work/q/README.md"
git -C "$work/q" add -A
if ! git -C "$work/q" diff --cached --quiet; then
  git -C "$work/q" commit --quiet -m "Queue workflow"
  git -C "$work/q" push --quiet origin HEAD
fi

gh variable set CODE_REPO --repo "$queue" --body "$code"
# Only what publishing needs from .env.
grep -E '^(DISCORD_BOT_TOKEN|INSTAGRAM_ACCESS_TOKEN)=' .env | tr -d '\r' > "$env_file"
gh secret set ENV_FILE --repo "$queue" < "$env_file"
printf '%s' "$QUEUE_CODE_TOKEN" | gh secret set CODE_TOKEN --repo "$queue"
gh secret set AUTH_INSTAGRAM --repo "$queue" < .auth/instagram.json

echo
echo "Queue ready: https://github.com/$queue"
gh secret list --repo "$queue"
