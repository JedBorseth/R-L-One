#!/usr/bin/env bash
# take-main.sh <files that must be settled by hand, if any>: merges origin/main into the trimmed branch.
# A file only the codemods changed takes main's version and the codemods run on it again.
set -euo pipefail
h="$(cd "$(dirname "$0")" && pwd -P)"
git fetch -q origin main
base="$(git merge-base HEAD origin/main)"
mapfile -t files < <(git diff --name-only --diff-filter=AM "$base" origin/main -- 'apps/*/src/*.ts' 'apps/*/src/*.tsx' 'packages/domain/src/*.ts')
git merge --no-commit --no-ff origin/main >/dev/null 2>&1 || true
for f in "${files[@]}"; do git checkout -q origin/main -- "$f"; done
node "$h/codemods/server.mjs" $(printf '%s\n' "${files[@]}" | grep '^apps/server/' || echo apps/server/src/shared/rows.ts)
web="$(printf '%s\n' "${files[@]}" | grep '^apps/web/' || true)"
if [[ -n "$web" ]]; then node "$h/codemods/web.mjs" $web; node "$h/codemods/web2.mjs" $web; fi
node "$h/codemods/unused.mjs" "${files[@]}"
git diff --name-only --diff-filter=U
