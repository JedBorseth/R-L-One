#!/usr/bin/env bash
# remote.sh types | check | look '<route regex>' | e2e  (any of them together): runs them on GitHub's machines, for what is
# in your checkout now, committed or not, and prints only what failed or differs.
#   remote.sh types                    lint and typecheck of every package only (2 minutes, no waiting for a turn)
#   remote.sh check                    lint, typecheck of every package, every test, the demo data (about 8 minutes)
#   remote.sh look '^/(orders|returns)'  the pages that match, drawn by your code and by the code before the trim
#   remote.sh check look '^/orders'    both at once
#   remote.sh waves '^/orders/'        how many round trips those pages need, before the trim and now
#   remote.sh e2e                      every browser test; FILES="a.spec.ts b.spec.ts" remote.sh e2e only those
#   remote.sh size                     how much script each page loads, before the trim and now (5 minutes)
# Run it in the background: it waits. Nothing in your checkout or on your branch changes.
set -uo pipefail
harness="$(cd "$(dirname "$0")" && pwd -P)"; home="$(dirname "$harness")"
cd "$(git rev-parse --show-toplevel)" || exit 1
want=""; only="."; ALL="${ALL:-}"
while [[ $# -gt 0 ]]; do case "$1" in types|check|e2e|size) want+="[$1]";; look|waves) [[ "$1$ALL" == look1 ]] && want+="[look-all]" || want+="[$1]"; shift; only="${1:?look needs a route regex}";; *) echo "what is '$1'?"; exit 2;; esac; shift; done
[[ -n "$want" ]] || { sed -n 2,12p "$0"; exit 2; }
name="$(git branch --show-current)"; name="${name#trim/}"; name="${NAME:-${name//\//-}}"; branch="look/$name"; every=15
# Short, so it neither waits for the long ones nor stops one of the same branch.
[[ "$want" == "[types]" ]] && { branch+="-types"; MAX_RUNS=99; every=5; }
# A newer run of the same name stops the older one: the long browser suite goes by its own.
[[ "$want" == "[e2e]" ]] && branch+="-e2e${FILES:+-few}"
[[ "$want" == "[size]" ]] && { branch+="-size"; MAX_RUNS=99; }
# The commit before the trim that your branch starts from: main as of the last merge of it.
was="$(git merge-base HEAD origin/main)"
tmp="$(mktemp -d)"; export GIT_INDEX_FILE="$tmp/index"
git read-tree HEAD && git add -A . || exit 1
put() { git update-index --add --cacheinfo "$1,$(git hash-object -w "$2"),$3"; }
for f in "$harness"/*.mjs "$harness"/*.sh; do put 100755 "$f" ".trim/harness/$(basename "$f")"; done
printf %s "$only" >"$tmp/only"; printf %s "$was" >"$tmp/base"
[[ -n "${FILES:-}" ]] && { printf %s "$FILES" >"$tmp/files"; put 100644 "$tmp/files" .trim/files; want+="[few]"; }
put 100644 "$tmp/only" .trim/only; put 100644 "$tmp/base" .trim/base; put 100644 "$harness/remote-workflow.yml" .github/workflows/trim-check.yml
commit="$(git commit-tree "$(git write-tree)" -p HEAD -m "Checks: $name $want")" || exit 1
unset GIT_INDEX_FILE; rm -r "$tmp"
# At most MAX_RUNS long ones at a time, so the other pull requests' checks are not kept waiting.
for _ in $(seq 90); do
  n="$(gh run list --workflow "Trim check" --limit 40 --json status,headBranch --jq '[.[]|select(.status!="completed" and (.headBranch|test("-(types|size)$")|not))]|length' 2>/dev/null || echo 0)"
  (( ${n:-0} < ${MAX_RUNS:-4} )) && break; [[ -n "${said:-}" ]] || { echo "remote: $n runs are going, waiting for one to end"; said=1; }; sleep 20
done
git push -q --no-verify -f origin "$commit:refs/heads/$branch" 2>&1 | grep -v '^remote:' ; echo "remote: $want of $name pushed"
id=""; for _ in $(seq 30); do id="$(gh run list --commit "$commit" --limit 1 --json databaseId --jq '.[0].databaseId' 2>/dev/null)"; [[ -n "$id" ]] && break; sleep 3; done
[[ -n "$id" ]] || { echo "remote: GitHub started nothing for $commit"; exit 1; }
until [[ "$(gh run view "$id" --json status --jq .status 2>/dev/null)" == completed ]]; do sleep "$every"; done
bad=0
while IFS=$'\t' read -r job title result; do
  [[ "$result" == skipped ]] && continue
  log="$(gh api "repos/{owner}/{repo}/actions/jobs/$job/logs" 2>/dev/null | sed -E 's/^[0-9T:.-]+Z //; s/\x1b\[[0-9;]*m//g')"
  echo "── $title: $result"
  if [[ "$title" == look* ]]; then
    out="$(sed -n '/^=====LOOK=====$/,/^=====END=====$/p' <<<"$log" | sed '1d;$d')"; [[ -n "$out" ]] && head -c 24000 <<<"$out" || tail -60 <<<"$log"
    [[ "$out" == *"Nothing differs."* ]] || bad=1
  elif [[ "$result" != success ]]; then
    bad=1; grep -nE 'error|Error|FAIL|✗|×|✘|failed|AssertionError|expected|##\[error\]' <<<"$log" | grep -vE '0 errors|node_modules/.*\.js' | cut -c1-260 | head -90
  fi
done < <(gh run view "$id" --json jobs --jq '.jobs[]|[.databaseId,.name,.conclusion]|@tsv')
git push -q --no-verify origin --delete "$branch" 2>/dev/null
echo "remote: $([[ $bad == 0 ]] && echo "all good" || echo "see above") (gh run view $id)"; exit $bad
