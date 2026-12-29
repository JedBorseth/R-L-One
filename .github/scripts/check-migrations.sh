#!/usr/bin/env bash
# Check that a branch only adds migrations, and that each new one sorts after every migration
# on the base branch. A deploy refuses a migration that sorts before one already applied
# (NonLinearMigrationHistoryError), and CI migrates a fresh database so it never sees that.
#
# Usage: check-migrations.sh [base]   (default origin/main; run `git fetch origin` first)
# CI runs it on pull requests with base HEAD^1, the base branch's tip in the merge commit.
set -euo pipefail

base="${1:-origin/main}"
dir="apps/server/migrations"
export LC_ALL=C

fork="$(git merge-base "$base" HEAD)"
latest="$(git ls-tree --name-only "$base" "$dir/" | xargs -rn1 basename | sort | tail -1)"

failed=0
while IFS=$'\t' read -r status path; do
  [[ -z "$status" ]] && continue
  name="$(basename "$path")"
  case "$status" in
    A)
      # Compare the timestamps alone: an equal one leaves the order to the rest of the name.
      if [[ -n "$latest" && ! "${name:0:14}" > "${latest:0:14}" ]]; then
        echo "::error file=$path::$name must sort after $latest, the newest migration on $base, with a later timestamp. Run: pnpm migration restamp"
        failed=1
      fi
      ;;
    *)
      echo "::error file=$path::$name is already on $base and must not be edited, renamed or deleted (status $status). Add a new migration instead."
      failed=1
      ;;
  esac
done < <(git diff --no-renames --name-status "$fork" HEAD -- "$dir/")

if [[ "$failed" == 0 ]]; then
  echo "Migrations OK: nothing on $base changed, and new files sort after ${latest:-nothing}."
fi
exit "$failed"
