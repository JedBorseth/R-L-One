/**
 * Name database migrations so they run in the right order.
 *
 * A migration's file name starts with a timestamp, and a deploy refuses one that sorts before
 * a migration it has already applied. The names on `main` run ahead of the calendar, and other
 * branches add their own while yours is open, so the time on the clock is the wrong stamp.
 *
 *   pnpm migration new <name>   create apps/server/migrations/<stamp>_<name>.sql with a stamp
 *                               that sorts after main's newest, after this checkout's, and
 *                               after those in open pull requests
 *   pnpm migration check        this branch's new migrations (uncommitted ones too) sort after
 *                               everything on origin/main, and none shares a stamp
 *   pnpm migration restamp      rename this branch's new migrations so they sort after
 *                               origin/main's newest again, keeping their order (run it after
 *                               main gains a later migration, then `pnpm db:reset`)
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = "apps/server/migrations";
const args = process.argv.slice(2);
const say = (text = "") => process.stdout.write(`${text}\n`);

const run = (bin: string, argv: Array<string>) => {
  const result = spawnSync(bin, argv, { encoding: "utf8" });
  return { ok: result.status === 0, out: (result.stdout ?? "").trim() };
};
const git = (...argv: Array<string>) => run("git", argv);

const stampOf = (name: string) => /^(\d{14})_/.exec(name)?.[1] ?? "";
const base = (path: string) => path.split("/").pop() ?? path;

const onDisk = () =>
  existsSync(DIR)
    ? readdirSync(DIR)
        .filter((name) => name.endsWith(".sql"))
        .sort()
    : [];

/** Migrations on origin/main, freshly fetched when the remote can be reached. */
const onMain = (): Array<string> => {
  git("fetch", "--quiet", "origin", "main");
  const listed = git("ls-tree", "--name-only", "origin/main", `${DIR}/`);
  return listed.ok
    ? listed.out
        .split("\n")
        .filter((path) => path.endsWith(".sql"))
        .map(base)
        .sort()
    : [];
};

/** Migrations that open pull requests add: another branch may be about to land a later one. */
const inOpenPullRequests = (): Array<string> => {
  const listed = run("gh", [
    "pr",
    "list",
    "--state",
    "open",
    "--limit",
    "100",
    "--json",
    "number,files",
  ]);
  if (!listed.ok) return [];
  try {
    return (JSON.parse(listed.out) as Array<{ files?: Array<{ path: string }> }>)
      .flatMap((pr) => pr.files ?? [])
      .map((file) => file.path)
      .filter((path) => path.startsWith(`${DIR}/`) && path.endsWith(".sql"))
      .map(base);
  } catch {
    return [];
  }
};

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const format = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
const parse = (stamp: string) =>
  new Date(
    Date.UTC(
      Number(stamp.slice(0, 4)),
      Number(stamp.slice(4, 6)) - 1,
      Number(stamp.slice(6, 8)),
      Number(stamp.slice(8, 10)),
      Number(stamp.slice(10, 12)),
      Number(stamp.slice(12, 14)),
    ),
  );

/**
 * A stamp after every one given: an hour past the newest (or now, if that is later), with the
 * minutes and seconds of the clock, so two branches naming a migration in the same hour do
 * not pick the same stamp.
 */
const stampAfter = (names: Array<string>, offsetSeconds = 0): string => {
  const newest = names
    .map(stampOf)
    .filter((stamp) => stamp !== "")
    .sort()
    .at(-1);
  const now = new Date();
  const next = newest ? parse(newest) : now;
  if (newest) {
    next.setUTCHours(
      next.getUTCHours() + 1,
      now.getUTCMinutes(),
      now.getUTCSeconds() + offsetSeconds,
    );
    if (next < now) return format(new Date(now.getTime() + offsetSeconds * 1000));
  }
  return format(next);
};

/** This branch's new migrations: files here that origin/main does not have. */
const mine = (main: Array<string>) => onDisk().filter((name) => !main.includes(name));

const check = (): number => {
  const main = onMain();
  const newest = main.at(-1) ?? "";
  let bad = 0;
  // Committed changes: main's own rule, which also catches an edited or deleted migration.
  const committed = run("bash", [".github/scripts/check-migrations.sh", "origin/main"]);
  if (!committed.ok) {
    say(committed.out);
    bad++;
  }
  const added = mine(main);
  for (const name of added) {
    if (stampOf(name) === "") {
      say(`${name}: the name must start with a 14-digit timestamp and an underscore.`);
      bad++;
    } else if (stampOf(name) <= stampOf(newest) && !committed.out.includes(name)) {
      say(`${name} must sort after ${newest}, the newest migration on main.`);
      bad++;
    }
  }
  const all = [...main, ...added];
  for (const name of added)
    if (all.some((other) => other !== name && stampOf(other) === stampOf(name))) {
      say(`${name} shares its timestamp with another migration.`);
      bad++;
    }
  const open = inOpenPullRequests().filter((name) => !added.includes(name) && !main.includes(name));
  const later = open.filter((name) => added.some((own) => stampOf(name) >= stampOf(own)));
  if (bad > 0) {
    say(
      "Fix: pnpm migration restamp   (then pnpm db:reset, because this checkout's database applied the old name)",
    );
    return 1;
  }
  say(
    added.length === 0
      ? `No new migrations here. Newest on main: ${newest || "none"}.`
      : `OK: ${added.join(", ")} sort${added.length === 1 ? "s" : ""} after ${newest || "nothing"}, the newest on main.`,
  );
  if (later.length > 0) {
    say(
      `Note: open pull requests add ${later.join(", ")}, which sort${later.length === 1 ? "s" : ""} after yours.`,
    );
    say("Whichever merges second must restamp: `pnpm pr merge` checks this again before merging.");
  }
  return 0;
};

const create = (): number => {
  const name = (args[1] ?? "")
    .toLowerCase()
    .replace(/\.sql$/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  if (name === "") {
    say("Usage: pnpm migration new <name>     e.g. pnpm migration new job_notes");
    return 1;
  }
  const main = onMain();
  const stamp = stampAfter([...main, ...onDisk(), ...inOpenPullRequests()]);
  const path = join(DIR, `${stamp}_${name}.sql`);
  writeFileSync(
    path,
    "-- What this migration does, and what it does to rows that already exist.\n" +
      "-- A migration that creates a table ends with: SELECT track_live_changes();\n",
    { flag: "wx" },
  );
  say(`Created ${path}`);
  say(
    `It sorts after ${main.at(-1) ?? "nothing"}, the newest migration on main. Do not rename it to today's date:`,
  );
  say(
    "names on main run ahead of the calendar, and a migration that sorts before main's newest fails CI and the deploy.",
  );
  say("Next: write the SQL, then `pnpm db:migrate` and test against the local database.");
  return 0;
};

const restamp = (): number => {
  const main = onMain();
  const newest = main.at(-1) ?? "";
  const added = mine(main);
  if (added.length === 0) {
    say("This branch adds no migrations.");
    return 0;
  }
  const taken = [...main, ...inOpenPullRequests().filter((name) => !added.includes(name))];
  const clash = (name: string) =>
    stampOf(name) <= stampOf(newest) || taken.some((other) => stampOf(other) === stampOf(name));
  if (!added.some(clash)) {
    say(
      `Nothing to do: ${added.join(", ")} already sort${added.length === 1 ? "s" : ""} after ${newest}.`,
    );
    return 0;
  }
  // Rename all of them, in order, so they keep running in the order they were written.
  const done: Array<string> = [];
  added.forEach((name, index) => {
    const next = `${stampAfter([...taken, ...done], index)}_${name.slice(15)}`;
    const tracked = git("ls-files", "--error-unmatch", join(DIR, name)).ok;
    if (tracked) git("mv", join(DIR, name), join(DIR, next));
    else renameSync(join(DIR, name), join(DIR, next));
    done.push(next);
    say(`${name} -> ${next}`);
  });
  const mentions = run("git", [
    "grep",
    "-l",
    "-F",
    "-e",
    ...added.flatMap((name, i) => (i === 0 ? [name] : ["-e", name])),
    "--",
    ".",
    `:!${DIR}`,
  ]);
  if (mentions.ok && mentions.out !== "")
    say(`These files still mention the old name: ${mentions.out.split("\n").join(", ")}`);
  say("Next: `pnpm db:reset` (this checkout's database applied the old name and will refuse to");
  say("migrate), rerun the tests that use the migration, commit and push.");
  return 0;
};

switch (args[0]) {
  case "new":
    process.exit(create());
    break;
  case "check":
    process.exit(check());
    break;
  case "restamp":
    process.exit(restamp());
    break;
  default:
    say("Usage: pnpm migration new <name> | check | restamp");
    process.exit(args[0] === undefined || args[0] === "help" ? 0 : 1);
}
