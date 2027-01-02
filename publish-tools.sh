#!/usr/bin/env bash
# publish-tools.sh: pushes this folder to origin's temporary branch trim/tools (run from a checkout).
set -euo pipefail
h="$(cd "$(dirname "$0")" && pwd -P)"; export GIT_INDEX_FILE="$(mktemp -u)"
cd "$(git rev-parse --show-toplevel)"
for f in $(cd "$h" && ls *.mjs *.ts *.sh *.md *.yml codemods/*.mjs | grep -v '^_'); do
  mode=100644; [[ -x "$h/$f" ]] && mode=100755
  git update-index --add --cacheinfo "$mode,$(git hash-object -w "$h/$f"),$f"
done
tree="$(git write-tree)"; parent="$(git ls-remote origin refs/heads/trim/tools | cut -f1)"
commit="$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "Tools for the trim: temporary, deleted when it is done")"
git push -q origin "$commit:refs/heads/trim/tools"; echo "trim/tools $commit"
