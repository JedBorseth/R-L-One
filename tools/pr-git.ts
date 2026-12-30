/**
 * What git can tell about a pull request and `main`, for tools/pr.ts: what conflicts, and
 * whether browser tests that passed on an earlier commit still speak for this one.
 *
 * Every function takes the repository's folder, so tools/pr-git.test.ts can run them on a small
 * made-up repository.
 */
import { spawnSync } from "node:child_process";

const MIGRATIONS = "apps/server/migrations/";

/** Files the browser tests never read: a change to one cannot make them pass or fail. */
export const UNTESTED_BY_BROWSER = /^(docs\/|skills\/|evals\/|data\/parity\.json$|[^/]+\.md$)/;

/** Files a command writes from other files, so a conflict in one is settled by writing it again. */
export const GENERATED = [
  "docs/parity.md",
  "skills/rl-one/help/index.md",
  "apps/web/src/routeTree.gen.ts",
];

export const gitIn = (cwd: string, ...argv: Array<string>) => {
  const result = spawnSync("git", argv, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return {
    ok: result.status === 0,
    code: result.status,
    out: (result.stdout ?? "").trim(),
    err: (result.stderr ?? "").trim(),
  };
};

const must = (cwd: string, ...argv: Array<string>): string => {
  const result = gitIn(cwd, ...argv);
  if (!result.ok) throw new Error(`git ${argv.join(" ")}: ${result.err || result.out}`);
  return result.out;
};

const lines = (text: string) => text.split("\n").filter((line) => line !== "");

export const isAncestor = (cwd: string, older: string, newer: string): boolean =>
  gitIn(cwd, "merge-base", "--is-ancestor", older, newer).ok;

/** Merge two commits without touching the checkout. */
export const tryMerge = (
  cwd: string,
  ours: string,
  theirs: string,
): { tree: string; conflicts: Array<string> } => {
  const merged = gitIn(
    cwd,
    "merge-tree",
    "--write-tree",
    "--name-only",
    "--no-messages",
    ours,
    theirs,
  );
  // 0 is a clean merge and 1 a conflict; anything else is git failing.
  if (merged.code !== 0 && merged.code !== 1) throw new Error(`git merge-tree: ${merged.err}`);
  const [tree = "", ...conflicts] = lines(merged.out);
  return { tree, conflicts: [...new Set(conflicts)] };
};

const blobAt = (cwd: string, tree: string, file: string): string | null => {
  const found = gitIn(cwd, "rev-parse", "--verify", "--quiet", `${tree}:${file}`);
  return found.ok ? found.out : null;
};

/**
 * Whether `branch` was built on top of the version of a file that `other` has: that exact version
 * is in the branch's own history of it. True when main got the file from a pull request this
 * branch already contains, which a squash merge hides from git, so git reports a conflict that
 * isn't one.
 */
export const builtOn = (cwd: string, branch: string, other: string, file: string): boolean => {
  const theirs = blobAt(cwd, other, file);
  const base = gitIn(cwd, "merge-base", branch, other);
  if (theirs === null || !base.ok) return false;
  const history = must(
    cwd,
    "log",
    "--full-history",
    "-m",
    "--raw",
    "--no-abbrev",
    "--no-renames",
    "--format=",
    `${base.out}..${branch}`,
    "--",
    file,
  );
  return lines(history).some((line) => line.split(/\s+/)[3] === theirs);
};

/** Conflicts between a branch and main, less the ones `pnpm pr update` settles by itself. */
export const conflictsToSettle = (cwd: string, branch: string, main: string): Array<string> =>
  tryMerge(cwd, branch, main).conflicts.filter(
    (file) => !GENERATED.includes(file) && !builtOn(cwd, branch, main, file),
  );

/**
 * App code that `branch` and another open branch each changed in the same place. Not what git
 * reports for the two: that includes conflicts the other one has with main, in files this
 * branch never touched.
 */
export const clashesWith = (
  cwd: string,
  branch: string,
  other: string,
  main: string,
): Array<string> => {
  const base = must(cwd, "merge-base", branch, main);
  const mine = new Set(lines(must(cwd, "diff", "--name-only", "--no-renames", base, branch)));
  return tryMerge(cwd, branch, other).conflicts.filter(
    (file) =>
      mine.has(file) &&
      !UNTESTED_BY_BROWSER.test(file) &&
      !GENERATED.includes(file) &&
      !builtOn(cwd, other, branch, file),
  );
};

const migrationBlobs = (cwd: string, tree: string): Map<string, string> =>
  new Map(
    lines(must(cwd, "ls-tree", tree, MIGRATIONS)).map((line) => {
      const [info = "", path = ""] = line.split("\t");
      return [path, info.split(" ")[2] ?? ""] as const;
    }),
  );

/**
 * What would land that the browser tests did not see when they passed on `tested`: the files that
 * differ between `head` merged with main, and `tested` merged with main by git alone. An empty
 * list means the update only did what cannot change a browser test:
 *
 * - merged main without a conflict in the app's code;
 * - settled a conflict in a file those tests never read (docs, the parity tracker, help pages);
 * - renamed a migration so it sorts last, its contents untouched, or dropped the old name of one
 *   that main now has under another;
 * - kept the tested version of a file that was built on top of main's (`builtOn`).
 *
 * null when `head` itself conflicts with main.
 */
export const notSeenByBrowserTests = (
  cwd: string,
  tested: string,
  head: string,
  main: string,
): Array<string> | null => {
  const lands = tryMerge(cwd, head, main);
  if (lands.conflicts.length > 0) return null;
  const before = tryMerge(cwd, tested, main);
  const differ = lines(
    must(cwd, "diff", "--name-only", "--no-renames", before.tree, lands.tree),
  ).filter((file) => !UNTESTED_BY_BROWSER.test(file));
  if (differ.length === 0) return [];

  const oldMigrations = migrationBlobs(cwd, before.tree);
  const newMigrations = migrationBlobs(cwd, lands.tree);
  const contents = (names: Map<string, string>) => new Set(names.values());
  return differ.filter((file) => {
    if (file.startsWith(MIGRATIONS)) {
      const was = oldMigrations.get(file);
      const is = newMigrations.get(file);
      if (was === undefined) return is === undefined || !contents(oldMigrations).has(is);
      return is !== undefined || !contents(newMigrations).has(was);
    }
    return !(
      before.conflicts.includes(file) &&
      blobAt(cwd, lands.tree, file) === blobAt(cwd, tested, file) &&
      builtOn(cwd, tested, main, file)
    );
  });
};

/** This branch's migrations that main already has under another name, contents and all. */
export const migrationsMainHas = (cwd: string, tree: string, main: string): Array<string> => {
  const theirs = migrationBlobs(cwd, main);
  const contents = new Set(theirs.values());
  return [...migrationBlobs(cwd, tree)]
    .filter(([path, blob]) => !theirs.has(path) && contents.has(blob))
    .map(([path]) => path);
};
