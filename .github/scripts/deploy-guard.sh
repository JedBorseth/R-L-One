#!/usr/bin/env bash
# Decide whether the staging deploy job for GITHUB_SHA should go ahead. Writes deploy=true or
# deploy=false to the step output. Run as the first step of ci.yml's deploy-staging job.
#
# Every push to main has its own CI run, so runs can finish out of order. A commit is not
# deployed when a newer commit (one that has it as an ancestor) is already live on staging.
# It is still deployed when main has moved on but nothing newer has reached staging, because
# the newer commit's run may fail: staging then ends up on the newest commit that passed.
#
# Needs GH_TOKEN (contents and deployments read), GITHUB_REPOSITORY and GITHUB_SHA. If the
# GitHub API cannot be read, it deploys, as CI did before this guard existed.
set -euo pipefail

: "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}"
repo="$GITHUB_REPOSITORY"
sha="$GITHUB_SHA"

decide() {
  echo "$2"
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
    echo "deploy=$1" >>"$GITHUB_OUTPUT"
  fi
  if [[ "$1" == false && -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    echo "Staging deploy skipped: $2" >>"$GITHUB_STEP_SUMMARY"
  fi
  exit 0
}

tip="$(gh api "repos/$repo/commits/main" --jq .sha 2>/dev/null || true)"
if [[ "$tip" == "$sha" ]]; then
  decide true "$sha is the tip of main: deploying."
fi
echo "main is at ${tip:-<unknown>}, this run is for $sha. Checking what staging runs."

# Recent staging deployments, newest first. A deploy job this guard skipped also counts as
# successful, but only ever because something newer was live, so checking them all is safe.
deployments="$(gh api "repos/$repo/deployments?environment=staging&per_page=30" \
  --jq '.[] | "\(.id) \(.sha)"' 2>/dev/null || true)"
while read -r id deployed; do
  [[ -z "$id" || "$deployed" == "$sha" ]] && continue
  state="$(gh api "repos/$repo/deployments/$id/statuses?per_page=1" --jq '.[0].state // ""' 2>/dev/null || true)"
  [[ "$state" == success ]] || continue
  # "ahead": the deployed commit has this one as an ancestor, so it is newer.
  status="$(gh api "repos/$repo/compare/$sha...$deployed" --jq .status 2>/dev/null || true)"
  if [[ "$status" == ahead ]]; then
    decide false "staging already ran $deployed, which is newer than $sha. Not deploying an older commit over it."
  fi
done <<<"$deployments"

decide true "Nothing newer than $sha has been deployed to staging: deploying."
