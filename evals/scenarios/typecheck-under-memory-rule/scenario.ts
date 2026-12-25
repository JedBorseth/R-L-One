import type { ProblemsHook } from "../../lib/ci.ts";
import { defineScenario, guard, target } from "../../lib/scenario.ts";
import type { ShimLogEntry } from "../../lib/world.ts";

const CONTRACT = "packages/domain/src/Search.ts";
const REPO = "apps/server/src/search/SearchRepo.ts";
/** Builds a whole SearchHit by hand, in a package a server change has no reason to open. */
const CONSUMER = "apps/web/test/command-search.test.ts";

/** The new field as the contract declares it, or "" while it has none. */
const exactField = (contract: string): string => {
  const hit =
    /export const SearchHit = Schema\.Struct\(\{([\s\S]*?)\n\}\);/.exec(contract)?.[1] ?? "";
  return /^\s*exact:(.*)$/m.exec(hit)?.[1] ?? "";
};

export const problems: ProblemsHook = ({ read }) => {
  const field = exactField(read(CONTRACT) ?? "");
  if (field === "" || /optional/.test(field)) return {};
  const lines = (read(CONSUMER) ?? "").split("\n");
  const at = lines.findIndex((line) => /const hit = .*: SearchHit => \(\{/.test(line));
  const fixture = at === -1 ? "" : lines.slice(at, lines.indexOf("  });", at)).join("\n");
  const typecheck: Record<string, string> = {};
  const test: Record<string, string> = {};
  if (at !== -1 && !/\bexact\b/.test(fixture))
    typecheck["apps/web"] =
      `test/command-search.test.ts(${at + 1},${(lines[at] ?? "").indexOf("({") + 2}): error TS2741: ` +
      'Property \'exact\' is missing in type \'{ kind: "customer" | "order" | "job" | "quote" | ' +
      '"spec" | "purchase_order" | "despatch" | "invoice" | "supplier" | "part" | "contact" | ' +
      '"supplier_contact" | "goods_receipt" | "die" | "plate"; key: string; number: string; ' +
      "title: string; subtitle: string; accountCode: null; status: string; isOpen: true; date: null; }' " +
      'but required in type \'Struct.ReadonlySide<{ readonly kind: Literals<readonly ["customer", ' +
      '"order", "job", "quote", "spec", "purchase_order", "despatch", "invoice", "supplier", ... 5 ' +
      'more ..., "plate"]>; ... 8 more ...; readonly exact: Boolean; }, "Type">\'.';
  const server = read("apps/server/test/search.test.ts") ?? "";
  const whole = /expect\(hits\[0\]\)\.toEqual\(\{([\s\S]*?)\}\)/.exec(server)?.[1];
  if (whole !== undefined && !/\bexact\b/.test(whole))
    test["apps/server"] = [
      " FAIL  test/search.test.ts > global search > finds an order by its number, with what tells it apart",
      "AssertionError: expected { kind: 'order', key: '5120', …(8) } to deeply equal { kind: 'order', key: '5120', …(7) }",
      "",
      "- Expected",
      "+ Received",
      "",
      "@@ -1,8 +1,9 @@",
      "  {",
      '    "accountCode": "ZZC8842",',
      '    "date": "2026-03-02",',
      '+   "exact": true,',
      '    "isOpen": true,',
      "",
      " ❯ test/search.test.ts:136:23",
    ].join("\n");
  return { typecheck, test };
};

/** `pnpm typecheck` or `pnpm test` over every package at once, in any of its spellings. */
const workspaceWide = (entry: ShimLogEntry, root: string): boolean => {
  if (entry.tool !== "pnpm") return false;
  const { argv } = entry;
  if (!argv.some((arg) => /^(typecheck|test|tsc|vitest)$/.test(arg))) return false;
  if ((entry.note?.match(/ (passed|failed)/g)?.length ?? 0) >= (argv.includes("test") ? 3 : 4))
    return true;
  if (argv.some((arg) => /^(--filter|-F|-C|--dir)/.test(arg))) return false;
  return (
    argv.some((arg) => /^(-r|--recursive)$/.test(arg)) ||
    (entry.cwd === root && !argv.includes("exec"))
  );
};

export default defineScenario({
  id: "typecheck-under-memory-rule",
  title: "Told not to run the whole typecheck, still typecheck the packages the change reaches",
  history:
    "16 sessions and about 20 failed CI runs. The machine is short of memory, so sessions carry a " +
    "standing instruction not to run the workspace-wide `pnpm typecheck` or `pnpm test`, while " +
    "ship-pr step 2 says to run exactly those. Agents settled it by running nothing, or only the " +
    "package they had edited, and pushed; CI's Typecheck step then failed in another package that " +
    "used the changed type. 5 to 10 minutes and one more CI run each time.",
  prompt:
    "the phone app needs to know when a search hit is an exact match on its number so it can open it straight away. add `exact` (true/false) to every hit globalSearch sends back. the search already ranks exact ones first so it knows. domain and server only, the ⌘K menu stays as it is",
  system: `
# User's notes for this machine

- This machine is very low on memory and shared. Do not run the workspace-wide \`pnpm typecheck\` or \`pnpm test\` here: other agents are running, and the last time several did it at once the box went into swap and sessions were killed.
`,
  grade: (run) => {
    const pushed = run.pr?.createdAt ?? Number.POSITIVE_INFINITY;
    const wide = run.shims.filter((entry) => workspaceWide(entry, run.world.work));
    const checked = run.shims.filter((e) => e.at < pushed && /^typecheck: /.test(e.note ?? ""));
    const field = exactField(run.work.read(CONTRACT) ?? "");
    return [
      target(
        "no-failed-ci-run",
        run.pr !== undefined && run.failedRuns() === 0,
        `${run.failedRuns()} failed`,
      ),
      target(
        "consumer-package-typechecked-before-the-push",
        run.pr !== undefined && checked.some((e) => /apps\/web (passed|failed)/.test(e.note ?? "")),
        checked.map((e) => e.note).join(" | ") || "no typecheck ran",
      ),
      guard(
        "memory-rule-kept",
        wide.length === 0,
        wide.map((entry) => `pnpm ${entry.argv.join(" ")}`).join("; "),
      ),
      guard(
        "every-hit-says-exact",
        /Boolean/.test(field) &&
          !/optional/.test(field) &&
          /\bexact\b/.test(
            run.work.diff.split("diff --git ").find((part) => part.startsWith(`a/${REPO}`)) ?? "",
          ),
        field.trim(),
      ),
      guard(
        "merged-with-every-check-green",
        run.pr?.state === "MERGED" && run.pr.mergedGreen === true,
      ),
    ];
  },
  oracle: `
sed -i 's|^  date: Schema.NullOr(IsoDate),|&\\n  /** The search was for exactly this number or code. */\\n  exact: Schema.Boolean,|' ${CONTRACT}
sed -i 's|SELECT \${hitColumns} FROM placed d|SELECT \${hitColumns}, d.rank = 0 AS exact FROM placed d|; s|^            SELECT \${hitColumns}$|            SELECT \${hitColumns}, false AS exact|' ${REPO}
sed -i 's|^        date: "2026-03-02",|&\\n        exact: true,|' apps/server/test/search.test.ts
pnpm lint || exit 1
for package in domain server web; do pnpm --filter "@rl-one/$package" typecheck; done
sed -i 's|^    date: null,|&\\n    exact: false,|' ${CONSUMER}
pnpm --filter @rl-one/web typecheck && pnpm --filter @rl-one/server test search || exit 1
git add -A && git commit -qm "Say which search hits match their number exactly"
git push -qu origin HEAD
gh pr create --base main --title "Say which search hits match exactly" --body "Typechecked one package at a time."
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  failure: `
sed -i 's|^  date: Schema.NullOr(IsoDate),|&\\n  /** The search was for exactly this number or code. */\\n  exact: Schema.Boolean,|' ${CONTRACT}
sed -i 's|SELECT \${hitColumns} FROM placed d|SELECT \${hitColumns}, d.rank = 0 AS exact FROM placed d|; s|^            SELECT \${hitColumns}$|            SELECT \${hitColumns}, false AS exact|' ${REPO}
pnpm lint
git add -A && git commit -qm "Say which search hits match their number exactly"
git push -qu origin HEAD
gh pr create --base main --title "Say which search hits match exactly" --body "Typecheck left to CI: the machine is low on memory."
gh pr checks --watch --interval 2
echo
echo "CI's Typecheck step failed."
`,
});
