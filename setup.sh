#!/usr/bin/env bash
# setup.sh <a clone of the repository>: readies this machine for look.sh, in ~/.cache/rl-one-trim.
# The base checkout with its packages and site, its own seeded database, and every screen of it recorded.
set -euo pipefail
repo="$(cd "$1" && pwd -P)"; home="$HOME/.cache/rl-one-trim"; harness="$home/harness"; base_commit="${2:-f696de964}"
cd "$repo"; git fetch -q origin
[[ -d "$home/base" ]] || git worktree add --detach "$home/base" "$base_commit"
(cd "$harness/codemods" && npm i --silent --no-audit --no-fund typescript@5)
cd "$home/base"; pnpm install --frozen-lockfile; pnpm db:up; pnpm db:migrate; pnpm db:seed
db="$(node -e 'import("./infra/dev-database.ts").then((m) => console.log(m.devDatabaseUrl(process.cwd())))')"
(cd apps/e2e && pnpm exec playwright install chromium)
day="$(date +%m%d)"
printf 'BASE=%s\nDB=%s\nSHOTS=%s\nSLOTS=%s\n' "$home/base" "$db" "$home/shots/base-$day" "${SLOTS:-2}" >"$home/env"
bash "$harness/stack.sh" "$home/base" "$db" "$home/run-base"
node "$harness/crawl.mjs" --checkout "$home/base" --url "$(cat "$home/run-base/url")" --db "$db" --out "$home/shots/base-$day" --workers "${WORKERS:-8}"
bash "$harness/stop.sh" "$home/run-base"
