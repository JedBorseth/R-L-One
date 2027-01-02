#!/usr/bin/env bash
# split.sh [onto]: the split of the contract again on `onto` (trim/all): the hand-written files of the branch checked out here,
# merged three ways, then the codemod over everything else. Run in the worktree of the split; makes one commit.
set -euo pipefail
onto="${1:-trim/all}"; h="$(cd "$(dirname "$0")" && pwd -P)"
cd "$(git rev-parse --show-toplevel)"
[[ -z "$(git status --porcelain)" ]] || { echo "uncommitted changes"; exit 1; }
from="$(git rev-parse HEAD)"; base="$(git merge-base HEAD "$onto")"; branch="$(git branch --show-current)"
hand=(apps/web/src/rpc-client.ts apps/web/src/rpc/codes.ts apps/web/src/rpc/complaints.ts apps/web/src/lib/prefetch-routes.ts apps/web/src/lib/page-reads apps/web/test docs)
git checkout -q --detach "$onto"
git diff --binary "$base" "$from" -- "${hand[@]}" > "$(git rev-parse --git-dir)/split.patch"
git apply --3way --index "$(git rev-parse --git-dir)/split.patch" || { echo "settle these by hand, then run the codemod:"; git diff --name-only --diff-filter=U; exit 1; }
node "$h/codemods/split-contract.mjs"
git add -A; git commit -q --no-verify -m "Each page loads only its own part of the contract"
git checkout -q -B "$branch"; git log --oneline -2; git diff --shortstat "$onto"
