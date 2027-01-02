#!/usr/bin/env bash
# setup.sh <a clone of the repository> <the commit before the trim>: readies this Linux machine for look.sh,
# in ~/.cache/rl-one-trim: that commit checked out with its packages and built site, and a seeded database.
set -euo pipefail
repo="$(cd "$1" && pwd -P)"; commit="$2"; home="$HOME/.cache/rl-one-trim"; harness="$home/harness"
cd "$repo"; git fetch -q origin
if [[ -d "$home/base" ]]; then git -C "$home/base" checkout -q --detach "$commit"; else git worktree add --detach "$home/base" "$commit"; fi
(cd "$harness/codemods" && npm i --silent --no-audit --no-fund typescript@5)
cd "$home/base"; pnpm install --frozen-lockfile; pnpm db:up; pnpm db:migrate
db="${DB:-$(node -e 'import("./infra/dev-database.ts").then((m) => console.log(m.devDatabaseUrl(process.cwd())))')}"
[[ -n "${DB:-}" ]] || pnpm db:seed
(cd apps/e2e && pnpm exec playwright install chromium)
printf 'BASE=%s\nDB=%s\nSLOTS=%s\nHEAVY=%s\n' "$home/base" "$db" "${SLOTS:-2}" "${HEAVY:-2}" >"$home/env"
bash "$harness/stop.sh" "$home/run-base"; mkdir -p "$home/run-base"
bash "$harness/stack.sh" "$home/base" "$db" "$home/run-base"
