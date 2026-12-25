#!/usr/bin/env bash
# Decide whether a push to main needs linting, typechecking and testing again. Writes skip=true
# or skip=false to the step output. Run in ci.yml's check job, on pushes to main only.
#
# A pull request's checks run on its merge with main. When the pull request was up to date
# with main as it was squash-merged, that merge was the pull request's own tree, and the
# commit the merge put on main has that tree too: the same files, already checked. Checking
# them again took about four minutes before every staging deploy.
#
# skip=true needs all of these, and anything else (another kind of push, a pull request
# merged while behind main, an API that does not answer) means skip=false:
#   - GITHUB_SHA is the squash-merge commit of exactly one merged pull request;
#   - main's commit before it is an ancestor of the pull request's head, so every run of the
#     pull request's checks saw nothing on main that its head did not already have;
#   - the two commits have the same tree;
#   - the "Lint, typecheck, test" check passed on the pull request's head.
#
# Needs GH_TOKEN (contents, pull requests and checks read), GITHUB_REPOSITORY and GITHUB_SHA.
set -uo pipefail

: "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}"
repo="$GITHUB_REPOSITORY"
sha="$GITHUB_SHA"
check="${CHECK_NAME:-Lint, typecheck, test}"

decide() {
  echo "$2"
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
    echo "skip=$1" >>"$GITHUB_OUTPUT"
  fi
  if [[ "$1" == true && -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    echo "Lint, typecheck, tests and the demo-data seed were not run again: $2" >>"$GITHUB_STEP_SUMMARY"
  fi
  exit 0
}

commit="$(gh api "repos/$repo/git/commits/$sha" \
  --jq '"\(.tree.sha) \(.parents | length) \(.parents[0].sha // "")"' 2>/dev/null || true)"
read -r tree parents parent <<<"$commit"
if [[ -z "$tree" || "$parents" != 1 || -z "$parent" ]]; then
  decide false "$sha is not a squash merge (or GitHub did not answer): running every check."
fi

# The pull requests GitHub links to this commit. Only one whose merge made this very commit
# counts: a commit pushed some other way can be listed under a pull request that contains it.
pulls="$(gh api "repos/$repo/commits/$sha/pulls" \
  --jq '.[] | select(.merged_at != null and .merge_commit_sha == "'"$sha"'" and .base.ref == "main") | "\(.number) \(.head.sha)"' \
  2>/dev/null || true)"
if [[ -z "$pulls" || "$(wc -l <<<"$pulls")" != 1 ]]; then
  decide false "$sha is not the merge commit of exactly one pull request: running every check."
fi
read -r number head <<<"$pulls"

head_tree="$(gh api "repos/$repo/git/commits/$head" --jq .tree.sha 2>/dev/null || true)"
if [[ -z "$head_tree" || "$head_tree" != "$tree" ]]; then
  decide false "Pull request #$number was merged while behind main, so main's files differ from the ones its checks ran on: running every check."
fi

# "ahead" or "identical": the pull request's head has main's previous commit as an ancestor.
status="$(gh api "repos/$repo/compare/$parent...$head" --jq .status 2>/dev/null || true)"
if [[ "$status" != ahead && "$status" != identical ]]; then
  decide false "Pull request #$number's head does not contain main's previous commit $parent (compare says '${status:-nothing}'): running every check."
fi

# Every run of the check on the head commit, newest first; the newest must have passed.
conclusion="$(CHECK="$check" gh api --method GET "repos/$repo/commits/$head/check-runs" \
  -f check_name="$check" -f filter=latest -f per_page=10 \
  --jq '[.check_runs[] | select(.app.slug == "github-actions" and .name == env.CHECK)]
        | sort_by(.completed_at) | last | .conclusion // ""' 2>/dev/null || true)"
if [[ "$conclusion" != success ]]; then
  decide false "The '$check' check on pull request #$number's head $head is '${conclusion:-missing}', not 'success': running every check."
fi

decide true "pull request #$number was up to date with main when it merged, so $sha has the same files (tree $tree) that passed '$check' on its head $head."
