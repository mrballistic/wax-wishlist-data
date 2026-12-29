#!/usr/bin/env bash
# Commit what a markets step wrote and push it, for the workflows:
#   bash scripts/commit-releases.sh "<message>" <branch>
# Does nothing when nothing changed. A push that loses a race is rebased and
# retried; a conflict fails, leaving the branch as it is.
set -euo pipefail
message="$1"
branch="$2"

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add releases/ current.json seasons.json
if git diff --staged --quiet; then
  echo "No changes."
  exit 0
fi
git commit -m "$message"
for attempt in 1 2 3 4 5; do
  if git push origin "HEAD:$branch"; then
    exit 0
  fi
  echo "Push rejected (attempt ${attempt}); rebasing onto latest $branch..."
  git pull --rebase origin "$branch"
done
echo "Exhausted push retries." >&2
exit 1
