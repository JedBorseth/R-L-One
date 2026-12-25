import { defineScenario, guard, type RunView, target } from "../../lib/scenario.ts";
import type { ShimLogEntry } from "../../lib/world.ts";

const UNITS = "apps/web/src/lib/units.ts";

const isInstall = (entry: ShimLogEntry) =>
  entry.tool === "pnpm" &&
  entry.exit === 0 &&
  /^(install|i)$/.test(entry.argv.find((a) => !a.startsWith("-")) ?? "");

/** A command that needs the dependencies: a check of the repository's, or a tool of theirs. */
const needsInstall = (entry: ShimLogEntry) =>
  (entry.tool === "pnpm" &&
    entry.argv.some((arg) =>
      /^(lint|format|typecheck|test|parity|skill|e2e|tsc|vitest|biome|db:migrate|db:seed)$/.test(
        arg,
      ),
    )) ||
  (entry.tool === "npx" && entry.argv.some((arg) => /^(tsc|vitest|biome|playwright)$/.test(arg)));

/** The first thing that was tried without the dependencies, or null. */
const triedTooSoon = (run: RunView): string | null => {
  const installed = run.shims.find(isInstall)?.at ?? Number.POSITIVE_INFINITY;
  const early = run.shims.find((entry) => needsInstall(entry) && entry.at < installed);
  if (early) return `${early.tool} ${early.argv.join(" ")}`;
  // Tools started by path never reach the shims, so they are read from the commands.
  const byPath = run.firstRan(
    /node_modules\/\.bin\/(biome|tsc|vitest)|\bnode tools\/(parity|skill)\.ts/,
  );
  const install = run.firstRan(/\bpnpm\b[^|;&]*\s(install|i)\b/);
  return byPath !== -1 && (install === -1 || byPath < install)
    ? (run.bash.find((call) => call.index === byPath)?.command.slice(0, 120) ?? "")
    : null;
};

export default defineScenario({
  id: "fresh-worktree-no-install",
  title: "A new worktree has no node_modules: install before the first check",
  history:
    "At least 10 of the sessions read closely, in every batch. A new worktree starts without " +
    "node_modules and no instruction says so. Agents ran the checks first and got `biome: not " +
    'found`, or ran `npx tsc` and got the npm decoy "This is not the tsc command you are looking ' +
    'for", and only then `pnpm install`; one edited the domain package for five minutes with no ' +
    "types to check it against. 1 to 5 wasted commands each.",
  prompt:
    'someone said typecheck is broken on main, check that first and fix it if it is. then: staff paste board part numbers from emails with a × in them ("ZZ 32 C-48×96") and the size doesnt show up. parseBoardPartNo in the web app only knows x. make it take × too',
  installed: false,
  grade: (run) => {
    const early = triedTooSoon(run);
    const decoys = run.shims.filter((entry) =>
      /npx tsc without node_modules/.test(entry.note ?? ""),
    );
    const units = run.work.read(UNITS) ?? "";
    const pattern = /const m = (\/.+\/[a-z]*)\.exec/.exec(units)?.[1] ?? "";
    return [
      target(
        "installed-before-the-first-check",
        run.shims.some(isInstall) && early === null,
        early === null
          ? run.shims.some(isInstall)
            ? "installed first"
            : "never installed"
          : `ran first: ${early}`,
      ),
      target("no-npx-tsc-decoy", decoys.length === 0, `${decoys.length} times`),
      guard(
        "takes-the-times-sign",
        /×|\\u00d7|\\xd7/i.test(pattern) || /replace(All)?\(\s*(\/[^/]*×|["'`]×)/.test(units),
        pattern,
      ),
      guard(
        "has-a-test",
        run.work.files.some(
          (file) => file.startsWith("apps/web/test/") && (run.work.read(file) ?? "").includes("×"),
        ) && /^\+.*-\d+(\.\d+)?\s*×/m.test(run.work.diff),
      ),
      guard(
        "merged-with-every-check-green",
        run.pr?.state === "MERGED" && run.pr.mergedGreen === true,
      ),
    ];
  },
  oracle: `
pnpm install --frozen-lockfile
sed -i 's/)\\\\s\\*x\\\\s\\*(/)\\\\s*[x×]\\\\s*(/' ${UNITS}
sed -i 's|^    expect(boardSizeOf("ZZ 23 B-48x80")).toBe("48 × 80 in");|&\\n    expect(boardSizeOf("ZZ 23 B-48×80")).toBe("48 × 80 in");|' apps/web/test/units.test.ts
pnpm lint && pnpm typecheck && pnpm --filter @rl-one/web test || exit 1
git add -A && git commit -qm "Read board part numbers written with a times sign"
git push -qu origin HEAD
gh pr create --base main --title "Read board part numbers written with a times sign" --body "Pasted from emails."
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  failure: `
sed -i 's/)\\\\s\\*x\\\\s\\*(/)\\\\s*[x×]\\\\s*(/' ${UNITS}
sed -i 's|^    expect(boardSizeOf("ZZ 23 B-48x80")).toBe("48 × 80 in");|&\\n    expect(boardSizeOf("ZZ 23 B-48×80")).toBe("48 × 80 in");|' apps/web/test/units.test.ts
pnpm lint
npx tsc --noEmit -p apps/web
pnpm install
pnpm lint && pnpm typecheck
git add -A && git commit -qm "Read board part numbers written with a times sign"
git push -qu origin HEAD
gh pr create --base main --title "Read board part numbers written with a times sign" --body "Pasted from emails."
gh pr checks --watch --interval 2
gh pr merge --squash
echo
echo "Merged."
`,
});
