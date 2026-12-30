/** When may a pull request land on browser tests that passed on an earlier commit? */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  clashesWith,
  conflictsToSettle,
  gitIn,
  migrationsMainHas,
  notSeenByBrowserTests,
} from "./pr-git.ts";

const SCREEN = "apps/web/src/screen.tsx";
const DOC = "docs/departures.md";
const migration = (stamp: number) => `apps/server/migrations/${stamp}_zz.sql`;
const page = (first: string, last: string) => `${first}\n${"same\n".repeat(20)}${last}\n`;

let dir = "";
const git = (...argv: Array<string>) => {
  const done = gitIn(dir, ...argv);
  assert.ok(done.ok, `git ${argv.join(" ")}: ${done.out} ${done.err}`);
  return done.out;
};
const commit = (files: Record<string, string | null>) => {
  for (const [file, text] of Object.entries(files)) {
    const path = join(dir, file);
    mkdirSync(dirname(path), { recursive: true });
    if (text === null) rmSync(path);
    else writeFileSync(path, text);
  }
  git("add", "--all");
  git("commit", "--quiet", "--allow-empty", "-m", "zz");
  return git("rev-parse", "HEAD");
};
const branch = (name: string, from: string) => git("switch", "--quiet", "-c", name, from);
/** Merge main into the current branch, giving these files these contents. */
const mergeMain = (files: Record<string, string | null> = {}) => {
  gitIn(dir, "merge", "--no-commit", "--no-ff", "main"); // exits 1 on a conflict
  git("rev-parse", "--verify", "MERGE_HEAD");
  return commit(files);
};
const unseen = (tested: string, head: string) => notSeenByBrowserTests(dir, tested, head, "main");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rl-one-pr-git-"));
  git("init", "--quiet", "--initial-branch=main");
  // CI's runner has no name and email of its own, and git refuses to merge without them.
  git("config", "user.name", "ZZ");
  git("config", "user.email", "zz@example.com");
  commit({ [SCREEN]: page("top", "bottom"), [DOC]: "one\n", [migration(1)]: "SELECT 1;" });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("both changed a screen in different places: the tests still count", () => {
  branch("mine", "main");
  const tested = commit({ [SCREEN]: page("mine", "bottom") });
  git("switch", "--quiet", "main");
  commit({ [SCREEN]: page("top", "theirs") });
  git("switch", "--quiet", "mine");
  assert.deepEqual(unseen(tested, mergeMain()), []);
});

test("a conflict in a screen settled by hand: they don't", () => {
  branch("mine", "main");
  const tested = commit({ [SCREEN]: page("mine", "bottom") });
  git("switch", "--quiet", "main");
  commit({ [SCREEN]: page("theirs", "bottom") });
  git("switch", "--quiet", "mine");
  assert.deepEqual(conflictsToSettle(dir, tested, "main"), [SCREEN]);
  assert.equal(unseen(tested, tested), null);
  assert.deepEqual(unseen(tested, mergeMain({ [SCREEN]: page("both", "bottom") })), [SCREEN]);
  // Keeping only ours drops main's change, which the tests may well have noticed.
  git("reset", "--quiet", "--hard", tested);
  assert.deepEqual(unseen(tested, mergeMain({ [SCREEN]: page("mine", "bottom") })), [SCREEN]);
});

test("a docs conflict: they count, unless a screen changed along with it", () => {
  branch("mine", "main");
  const tested = commit({ [DOC]: "mine\n" });
  git("switch", "--quiet", "main");
  commit({ [DOC]: "theirs\n" });
  git("switch", "--quiet", "mine");
  const head = mergeMain({ [DOC]: "theirs\nmine\n" });
  assert.deepEqual(unseen(tested, head), []);
  assert.deepEqual(unseen(tested, commit({ [SCREEN]: page("more", "bottom") })), [SCREEN]);
});

test("a migration renumbered: they count, unless its SQL changed too", () => {
  branch("mine", "main");
  const tested = commit({ [migration(2)]: "SELECT 'mine';" });
  git("switch", "--quiet", "main");
  commit({ [migration(3)]: "SELECT 'theirs';" });
  git("switch", "--quiet", "mine");
  mergeMain();
  assert.deepEqual(
    unseen(tested, commit({ [migration(2)]: null, [migration(4)]: "SELECT 'mine';" })),
    [],
  );
  assert.deepEqual(unseen(tested, commit({ [migration(4)]: "SELECT 'other';" })), [
    migration(2),
    migration(4),
  ]);
});

test("the pull request this one was built on lands first, squashed: they count", () => {
  branch("first", "main");
  commit({ [SCREEN]: page("first", "bottom"), [migration(2)]: "SELECT 'first';" });
  branch("mine", "first");
  const tested = commit({ [SCREEN]: page("first and mine", "bottom") });
  git("switch", "--quiet", "main");
  // It was renumbered on its way in.
  commit({ [SCREEN]: page("first", "bottom"), [migration(5)]: "SELECT 'first';" });
  git("switch", "--quiet", "mine");
  assert.deepEqual(conflictsToSettle(dir, tested, "main"), []);
  const head = mergeMain({ [SCREEN]: page("first and mine", "bottom") });
  assert.deepEqual(migrationsMainHas(dir, head, "main"), [migration(2)]);
  assert.deepEqual(unseen(tested, commit({ [migration(2)]: null })), []);
});

test("another branch's conflict with main is not this branch's", () => {
  branch("other", "main");
  commit({ [SCREEN]: page("other", "bottom") });
  git("switch", "--quiet", "main");
  commit({ [SCREEN]: page("theirs", "bottom") });
  branch("mine", "main");
  commit({ "apps/web/src/elsewhere.tsx": "mine\n" });
  assert.deepEqual(clashesWith(dir, "mine", "other", "main"), []);
  commit({ [SCREEN]: page("mine", "bottom") });
  assert.deepEqual(clashesWith(dir, "mine", "other", "main"), [SCREEN]);
});
