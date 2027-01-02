#!/usr/bin/env bash
# remote.sh types | check | look '<route regex>' | e2e  (any of them together): runs them on GitHub's machines, for what is
# in your checkout now, committed or not, and prints only what failed or differs.
#   remote.sh types                    lint and typecheck of every package only (2 minutes, no waiting for a turn)
#   remote.sh check                    lint, typecheck of every package, every test, the demo data (about 8 minutes)
#   remote.sh look '^/(orders|returns)'  the pages that match, drawn by your code and by the code before the trim
#   remote.sh check look '^/orders'    both at once
#   ROLES=sales remote.sh look .       the same pages signed in with that role (or roles: a,b), not as an admin
#   remote.sh waves '^/orders/'        how many round trips those pages need, before the trim and now
#   remote.sh e2e                      every browser test; FILES="a.spec.ts b.spec.ts" remote.sh e2e only those
#   remote.sh start '/,/orders'        how long those pages take to open from nothing, before the trim and now
#   NAMES=format,index remote.sh start /orders   of those script files, the time by function (unminified builds)
#   remote.sh trips .                  how many trips to the database, one after another, each page's reads take (now)
#   remote.sh seed                     do both servers save the same? the demo data, loaded through each one's handlers
#   remote.sh size                     how much script each page loads, before the trim and now (5 minutes)
#   remote.sh follow <commit>          reads the answer of a run pushed earlier, when its runner here was stopped or gave up
# Run it in the background: it waits. Nothing in your checkout or on your branch changes.
set -uo pipefail
harness="$(cd "$(dirname "$0")" && pwd -P)"; home="$(dirname "$harness")"
cd "$(git rev-parse --show-toplevel)" || exit 1
want=""; only="."; ALL="${ALL:-}"; follow=""; [[ "${1:-}" == follow ]] && { follow="$(git rev-parse "${2:?which commit}" 2>/dev/null || echo "$2")"; want="[follow]"; shift 2; }
while [[ $# -gt 0 ]]; do case "$1" in types|check|e2e|size|seed) want+="[$1]";; look|waves|start|trips) [[ "$1$ALL" == look1 ]] && want+="[look-all]" || want+="[$1]"; shift; only="${1:?look needs a route regex}";; *) echo "what is '$1'?"; exit 2;; esac; shift; done
[[ -n "$want" ]] || { sed -n 2,16p "$0"; exit 2; }
name="$(git branch --show-current)"; name="${name#trim/}"; name="${NAME:-${name//\//-}}"; branch="look/$name"; every=15
# Short, so it neither waits for the long ones nor stops one of the same branch.
[[ "$want" == "[types]" ]] && { branch+="-types"; MAX_RUNS=99; every=5; }
# A newer run of the same name stops the older one: the long browser suite goes by its own.
[[ "$want" == "[e2e]" ]] && branch+="-e2e${FILES:+-few}"
[[ "$want" == "[size]" ]] && { branch+="-size"; MAX_RUNS=99; }
[[ "$want" == "[seed]" ]] && { branch+="-seed"; MAX_RUNS=99; }
[[ "$want" == "[start]" ]] && branch+="-start${NAMES:+-names}"
[[ "$want" == "[trips]" ]] && branch+="-trips"
if [[ -z "$follow" ]]; then
# The commit before the trim that your branch starts from: main as of the last merge of it.
was="$(git merge-base HEAD origin/main)"
tmp="$(mktemp -d)"; export GIT_INDEX_FILE="$tmp/index"
git read-tree HEAD && git add -A . || exit 1
put() { git update-index --add --cacheinfo "$1,$(git hash-object -w "$2"),$3"; }
for f in "$harness"/*.mjs "$harness"/trips.ts "$harness"/*.sh; do put 100755 "$f" ".trim/harness/$(basename "$f")"; done
printf %s "$only" >"$tmp/only"; printf %s "$was" >"$tmp/base"
[[ -n "${FILES:-}" ]] && { printf %s "$FILES" >"$tmp/files"; put 100644 "$tmp/files" .trim/files; want+="[few]"; }
[[ -n "${ROLES:-}" ]] && { printf %s "$ROLES" >"$tmp/roles"; put 100644 "$tmp/roles" .trim/roles; }
[[ -n "${NAMES:-}" ]] && { printf %s "$NAMES" >"$tmp/names"; put 100644 "$tmp/names" .trim/names; }
put 100644 "$tmp/only" .trim/only; put 100644 "$tmp/base" .trim/base; put 100644 "$harness/remote-workflow.yml" .github/workflows/trim-check.yml
commit="$(git commit-tree "$(git write-tree)" -p HEAD -m "Checks: $name $want")" || exit 1
unset GIT_INDEX_FILE; rm -r "$tmp"
fi
# Every agent and thread shares one hourly number of requests to GitHub. Asking for what has not changed since (its ETag) is
# free, and a refusal is waited out, never taken for an answer.
etag=""; said_no=""
ask() { # ask <path> <jq>: the answer, in $answer; empty when nothing changed
  local out; out="$(gh api -i "$1" ${etag:+-H "If-None-Match: $etag"} --jq "$2" 2>/dev/null)"; answer=""
  case "$(head -1 <<<"$out")" in
    *" 200"*) etag="$(sed -nE 's/^[Ee][Tt][Aa][Gg]: *//p' <<<"$out" | tr -d '\r' | head -1)"; answer="$(tr -d '\r' <<<"$out" | sed '1,/^$/d')";;
    *" 403"*|*" 429"*) [[ -n "$said_no" ]] || echo "remote: GitHub takes no more requests this hour: waiting"; said_no=1; sleep 120;;
  esac
}
runs='repos/{owner}/{repo}/actions/workflows/trim-check.yml/runs?per_page=40'
# At most MAX_RUNS long ones at a time, so the other pull requests' checks are not kept waiting.
if [[ -z "$follow" ]] && (( ${MAX_RUNS:-4} < 99 )); then
  n=""; for _ in $(seq 60); do
    ask "$runs" '[.workflow_runs[]|select(.status!="completed" and (.head_branch|test("-(types|size|seed)$")|not))]|length'; n="${answer:-$n}"
    (( ${n:-0} < ${MAX_RUNS:-4} )) && break; [[ -n "${said:-}" ]] || { echo "remote: $n runs are going, waiting for one to end"; said=1; }; sleep 30
  done
fi
if [[ -n "$follow" ]]; then commit="$follow"; branch="$(git ls-remote origin 'refs/heads/look/*' | sed -n "s|^$commit\trefs/heads/||p" | head -1)"
else git push -q --no-verify -f origin "$commit:refs/heads/$branch" 2>&1 | grep -v '^remote:' ; echo "remote: $want of $name pushed as ${commit:0:9}"; fi
id=""; etag=""; for _ in $(seq 20); do sleep 6; ask "repos/{owner}/{repo}/actions/runs?head_sha=$commit&per_page=1" '.workflow_runs[0].id // empty'; id="$answer"; [[ -n "$id" ]] && break; done
[[ -n "$id" ]] || { echo "remote: GitHub started nothing for $commit (later: remote.sh follow $commit)"; exit 1; }
state=""; etag=""; until [[ "$state" == completed ]]; do sleep "$every"; ask "repos/{owner}/{repo}/actions/runs/$id" .status; state="${answer:-$state}"; done
jobs=""; etag=""; until [[ -n "$jobs" ]]; do ask "repos/{owner}/{repo}/actions/runs/$id/jobs?per_page=50" '.jobs[]|[.id,.name,.conclusion]|@tsv'; jobs="$answer"; [[ -n "$jobs" ]] || sleep 5; done
# A newer gh refuses to print a log that holds colours, unless told to.
colours=""; gh api --help 2>/dev/null | grep -q -- --allow-escape-sequences && colours=--allow-escape-sequences
bad=0
while IFS=$'\t' read -r job title result; do
  [[ "$result" == skipped ]] && continue
  log=""; for _ in $(seq 12); do log="$(gh api $colours "repos/{owner}/{repo}/actions/jobs/$job/logs" 2>/dev/null | sed -E 's/^[0-9T:.-]+Z //; s/\x1b\[[0-9;]*m//g')"; [[ -n "$log" ]] && break; sleep 60; done
  echo "── $title: $result"
  [[ -n "$log" ]] || { echo "remote: its log could not be read, so this says nothing (gh run view $id --log --job $job)"; bad=1; continue; }
  if [[ "$title" == look* ]]; then
    out="$(sed -n '/^=====LOOK=====$/,/^=====END=====$/p' <<<"$log" | sed '1d;$d')"; [[ -n "$out" ]] && head -c ${SHOW:-24000} <<<"$out" || tail -60 <<<"$log"
    [[ "$out" == *"Nothing differs."* ]] || bad=1
  elif [[ "$result" != success ]]; then
    bad=1; grep -nE 'error|Error|FAIL|✗|×|✘|failed|AssertionError|expected|##\[error\]' <<<"$log" | grep -vE '0 errors|node_modules/.*\.js' | cut -c1-260 | head -90
  fi
done <<<"$jobs"
[[ -n "$branch" ]] && git push -q --no-verify origin --delete "$branch" 2>/dev/null
echo "remote: $([[ $bad == 0 ]] && echo "all good" || echo "see above") (gh run view $id)"; exit $bad
