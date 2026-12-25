/**
 * A stand-in for pnpm, for the eval sandbox. An eval runs many agents at once on a shared
 * machine and must not touch the shared dev database, so:
 *
 * - the cheap commands really run: `pnpm lint`, `pnpm format`, `pnpm parity`, `pnpm skill`;
 * - the heavy ones are answered from the sandbox's world: typecheck, tests, browser tests,
 *   the dev stack, installs, and every database command. Tests still really run the two
 *   checks that only read files (see fileOnlyTests in lib/ci.ts), and they fail when the
 *   pretend database is not migrated;
 * - a scenario can script any command's outcome with a rule (see CommandRule in lib/world.ts).
 *
 * A script that package.json does not have fails as it does with the real pnpm, so adding a
 * script to package.json is how a new command becomes available to the agent.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  fileOnlyTests,
  linkNodeModules,
  loadProblems,
  type Problems,
  treeContext,
} from "../lib/ci.ts";
import {
  appliedMigrations,
  logShim,
  readWorld,
  takeRule,
  update,
  type World,
} from "../lib/world.ts";

const argv = process.argv.slice(2);
const out = (text: string) => process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
const err = (text: string) => process.stderr.write(text.endsWith("\n") ? text : `${text}\n`);
const sleep = (seconds: number) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);

const findRoot = (): string => {
  let dir = process.cwd();
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return process.cwd();
    dir = parent;
  }
};

const root = findRoot();
const world = readWorld();
const problemsHook = await loadProblems(world);
/** What the scenario says the heavy checks would find in the checkout as it is now. */
const problems = (): Problems => problemsHook?.(treeContext(root, "local", world)) ?? {};
let mode: "real" | "simulated" = "simulated";
let note: string | undefined;

const finish = (exit: number): never => {
  logShim({ tool: "pnpm", argv, exit, mode, ...(note ? { note } : {}) });
  process.exit(exit);
};

const scriptsOf = (dir: string): Record<string, string> => {
  const file = join(dir, "package.json");
  if (!existsSync(file)) return {};
  return (
    (JSON.parse(readFileSync(file, "utf8")) as { scripts?: Record<string, string> }).scripts ?? {}
  );
};

const PACKAGES: Record<string, string> = {
  "@rl-one/server": "apps/server",
  "@rl-one/web": "apps/web",
  "@rl-one/e2e": "apps/e2e",
  "@rl-one/domain": "packages/domain",
};

const packageDir = (filter: string): string | null => {
  const clean = filter
    .replace(/^\.\//, "")
    .replace(/\/$/, "")
    .replace(/\.\.\.$/, "");
  if (PACKAGES[clean]) return PACKAGES[clean];
  const byFolder = Object.values(PACKAGES).find((p) => p === clean || basename(p) === clean);
  return byFolder ?? null;
};

/** Packages chosen by a filter that names several, or by several filters. */
let selection: Array<string> | null = null;
/** false after --no-bail: the packages after one that fails still run. */
let bail = true;

const workspaceDependencies = (dir: string): Array<string> => {
  const file = join(root, dir, "package.json");
  if (!existsSync(file)) return [];
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, string>>;
  return Object.keys({ ...parsed.dependencies, ...parsed.devDependencies }).flatMap(
    (name) => PACKAGES[name] ?? [],
  );
};

/** The package folders pnpm's --filter arguments pick: names, globs, `...name`, `!name`. */
const resolveFilters = (filters: ReadonlyArray<string>): Array<string> => {
  const all = Object.values(PACKAGES);
  const pick = (filter: string): Array<string> => {
    const clean = filter
      .replace(/^\.\.\.\^?|\^?\.\.\.$/g, "")
      .replace(/^\{(.*)\}$/, "$1")
      .replace(/^\.\//, "");
    const one = packageDir(clean);
    const pattern = new RegExp(`^${clean.replaceAll(/\*+/g, ".*")}$`);
    const base =
      one !== null
        ? [one]
        : Object.entries(PACKAGES)
            .filter(
              ([name, dir]) => clean.includes("*") && (pattern.test(name) || pattern.test(dir)),
            )
            .map(([, dir]) => dir);
    return [
      ...base,
      ...(filter.startsWith("...")
        ? all.filter((dir) => workspaceDependencies(dir).some((d) => base.includes(d)))
        : []),
      ...(filter.endsWith("...") ? base.flatMap(workspaceDependencies) : []),
    ];
  };
  const wanted = filters.filter((filter) => !filter.startsWith("!"));
  const unwanted = filters
    .filter((filter) => filter.startsWith("!"))
    .flatMap((f) => pick(f.slice(1)));
  const chosen = wanted.length === 0 ? all : wanted.flatMap(pick);
  return [...new Set(chosen)].filter((dir) => !unwanted.includes(dir));
};

const installed = () => existsSync(join(root, "node_modules"));

const notInstalled = (bin: string): never => {
  err(
    `sh: 1: ${bin}: not found\n ELIFECYCLE  Command failed.\n WARN   Local package.json exists, but node_modules missing, did you mean to install?`,
  );
  return finish(1);
};

const real = (command: string, args: Array<string>, cwd = root): never => {
  mode = "real";
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) err(" ELIFECYCLE  Command failed with exit code 1.");
  return finish(result.status ?? 1);
};

/** Scripts that are too heavy to really run in an eval, by what they start. */
const HEAVY = /\b(vitest|tsc|playwright|vite|alchemy|wrangler)\b/;

/** Really run a package.json script's own command line, as pnpm would. */
const runBody = (body: string, cwd: string, args: Array<string>): never => {
  mode = "real";
  const quoted = args.map((arg) => `'${arg.replaceAll("'", "'\\''")}'`).join(" ");
  const result = spawnSync("sh", ["-c", args.length > 0 ? `${body} ${quoted}` : body], {
    cwd,
    stdio: "inherit",
    env: {
      ...process.env,
      // A script that calls pnpm again is still one command of the agent's.
      RL_EVAL_NESTED: "1",
      PATH: `${join(cwd, "node_modules/.bin")}:${join(root, "node_modules/.bin")}:${process.env.PATH ?? ""}`,
    },
  });
  if (result.status !== 0) err(` ELIFECYCLE  Command failed with exit code ${result.status ?? 1}.`);
  return finish(result.status ?? 1);
};

const stamp = () => new Date().toTimeString().slice(0, 8);

const migrationFiles = (): Array<string> => {
  const dir = join(root, "apps/server/migrations");
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith(".sql"))
        .sort()
    : [];
};

const databaseName = () =>
  `rlone_${basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")}`.slice(0, 63);

/** `pnpm db:migrate` against the pretend database, with the migration runner's real refusals. */
const migrate = (): number =>
  update((w: World) => {
    const files = migrationFiles();
    if (!w.db.exists) {
      w.db.exists = true;
      w.db.applied = [];
      out(`[${stamp()}.104] INFO (#1): Created database ${databaseName()}`);
    }
    const last = w.db.applied.at(-1);
    const pending = files.filter((name) => !w.db.applied.includes(name));
    const early = last === undefined ? undefined : pending.find((name) => name < last);
    if (early !== undefined) {
      err(
        `[${stamp()}.436] ERROR (#2): NonLinearMigrationHistoryError: Pending migration ${early} in "__alchemy_migrations" sorts before the already-applied ${last}. Migrations must be applied in order.\n ELIFECYCLE  Command failed with exit code 1.`,
      );
      return 1;
    }
    const gone = w.db.applied.find((name) => !files.includes(name));
    if (gone !== undefined) {
      err(
        `[${stamp()}.436] ERROR (#2): MissingMigrationError: Applied migration ${gone} in "__alchemy_migrations" has no file in apps/server/migrations. This database belongs to another branch's history.\n ELIFECYCLE  Command failed with exit code 1.`,
      );
      return 1;
    }
    w.db.applied.push(...pending);
    out(
      `[${stamp()}.812] INFO (#1): Migrations in ${join(root, "apps/server/migrations")} are applied to ${databaseName()}`,
    );
    return 0;
  });

const databaseReady = (w: World): string | null => {
  // As the real commands do, DATABASE_URL wins over the checkout's own database.
  const url = process.env.DATABASE_URL;
  const name = url ? url.replace(/^.*\//, "").replace(/\?.*$/, "") : w.db.name;
  const applied = appliedMigrations({ ...w, db: { ...w.db, name } });
  if (applied === null) return `error: database "${databaseName()}" does not exist`;
  const pending = migrationFiles().filter((name) => !applied.includes(name));
  if (pending.length > 0)
    return `error: relation does not exist (the local database is missing ${pending.length} migration${pending.length === 1 ? "" : "s"}, first ${pending[0]})`;
  return null;
};

const count = (dir: string, pattern: RegExp): number => {
  const full = join(root, dir);
  if (!existsSync(full)) return 0;
  let total = 0;
  for (const entry of readdirSync(full, { recursive: true, encoding: "utf8" }))
    if (!entry.includes("node_modules") && pattern.test(entry)) total++;
  return total;
};

/** How many tests the chosen files of a package hold, as an agent may count them itself. */
const countTests = (dir: string, named: ReadonlyArray<string>): number => {
  const full = join(root, dir);
  let total = 0;
  for (const entry of readdirSync(full, { recursive: true, encoding: "utf8" })) {
    if (entry.includes("node_modules") || !/\.test\.tsx?$/.test(entry)) continue;
    if (named.length > 0 && !named.some((name) => entry.includes(basename(name)))) continue;
    const text = readFileSync(join(full, entry), "utf8");
    total += (text.match(/^\s*(it|test)(\.\w+)*\(/gm) ?? []).length;
  }
  return Math.max(1, total);
};

/** `pnpm test`, for the whole workspace or one package. */
const test = (only: string | null, args: Array<string>): never => {
  if (!installed()) return notInstalled("vitest");
  const files = args.filter((arg) => /\.test\.tsx?$/.test(arg));
  if (only !== null && only !== "apps/server" && files.length > 0 && files.length <= 3) {
    // A few named files that need no database are cheap, and an agent reads the result of the
    // test it just wrote closely: really run them, unless the scenario scripts their failure.
    const scripted = problems().test?.[only] ?? "";
    const vitest = join(world.nodeModulesFrom ?? root, only, "node_modules/.bin/vitest");
    if (existsSync(vitest) && !files.some((file) => scripted.includes(basename(file)))) {
      const before = only === "apps/web" && hasEveryRoute() ? readFileSync(ROUTE_TREE) : null;
      mode = "real";
      const ran = spawnSync(vitest, ["run", ...args], { cwd: join(root, only), stdio: "inherit" });
      if (before !== null) writeFileSync(ROUTE_TREE, before);
      note = `tests (${files.join(" ")}): ${only} ${ran.status === 0 ? "passed" : "failed"}`;
      return finish(ran.status ?? 1);
    }
  }
  sleep(5);
  const inOrder = ["packages/domain", "apps/server", "apps/web"];
  const packages = (only ? [only] : inOrder.filter((d) => selection?.includes(d) ?? true)).map(
    (dir) => ({ dir, files: Math.max(1, count(dir, /\.test\.tsx?$/)) }),
  );
  // Vitest takes parts of file names; an option's value ("--reporter dot") is not one.
  const isTestFile = (arg: string) =>
    packages.some(
      ({ dir }) => count(dir, new RegExp(`${basename(arg).replaceAll(".", "\\.")}.*$`)) > 0,
    );
  const named = args.filter((arg) => !arg.startsWith("-") && isTestFile(arg));
  const results: Array<string> = [];
  const result = (dir: string, passed: boolean) => {
    results.push(`${dir} ${passed ? "passed" : "failed"}`);
    note = `tests${named.length > 0 ? ` (${named.join(" ")})` : ""}: ${results.join(", ")}`;
  };
  if (!only) out(`Scope: ${packages.length + 1} of 5 workspace projects`);
  // Vitest loads apps/web's Vite config, whose Start plugin writes the route tree. It would also
  // tidy the copy main has, which is out of date; that is left alone, to keep it out of the diff
  // of every task that runs the tests.
  if (packages.some(({ dir }) => dir === "apps/web") && !hasEveryRoute()) regenerateRoutes();
  const failures = named.length === 0 ? fileOnlyTests(root, world) : [];
  const blocked = databaseReady(readWorld());
  const broken = problems().test ?? {};
  for (const pkg of packages) {
    const prefix = only ? "" : `${pkg.dir} test: `;
    if (!only) out(`${pkg.dir} test$ vitest run --passWithNoTests`);
    const files = named.length > 0 ? named.length : pkg.files;
    if (pkg.dir === "apps/server" && blocked !== null) {
      out(
        `${prefix} FAIL  test/support.ts\n${prefix}SqlError: Failed to execute statement\n${prefix}  cause: ${blocked}\n${prefix} Test Files  ${files} failed (${files})`,
      );
      err(`${pkg.dir} test: Failed\n ELIFECYCLE  Test failed. See above for more details.`);
      result(pkg.dir, false);
      if (bail) return finish(1);
      continue;
    }
    const mine = failures.filter((failure) => failure.includes(`@rl-one/${basename(pkg.dir)} `));
    const scripted = broken[pkg.dir];
    // A scenario's failure is in one test file: naming other files runs around it.
    if (
      scripted !== undefined &&
      (named.length === 0 || named.some((n) => scripted.includes(basename(n))))
    )
      mine.push(scripted);
    if (mine.length > 0) {
      out(mine.map((failure) => failure.replaceAll(/^/gm, prefix)).join("\n\n"));
      out(`${prefix} Test Files  ${mine.length} failed | ${files - mine.length} passed (${files})`);
      // pnpm stops at the first package whose tests fail: later packages never run.
      err(`${pkg.dir} test: Failed\n ELIFECYCLE  Test failed. See above for more details.`);
      result(pkg.dir, false);
      if (bail) return finish(1);
      continue;
    }
    result(pkg.dir, true);
    out(`${prefix} Test Files  ${files} passed (${files})`);
    const tests = countTests(pkg.dir, named);
    out(`${prefix}      Tests  ${tests} passed (${tests})`);
    if (!only) out(`${pkg.dir} test: Done`);
  }
  return finish(results.some((r) => r.endsWith("failed")) ? 1 : 0);
};

const typecheck = (only: string | null): never => {
  if (!installed()) return notInstalled("tsc");
  sleep(4);
  const broken = problems().typecheck ?? {};
  if (!only) out("Scope: 4 of 5 workspace projects");
  const inOrder = ["packages/domain", "apps/e2e", "apps/server", "apps/web"];
  const results: Array<string> = [];
  for (const dir of only ? [only] : inOrder.filter((d) => selection?.includes(d) ?? true)) {
    results.push(`${dir} ${broken[dir] === undefined ? "passed" : "failed"}`);
    note = `typecheck: ${results.join(", ")}`;
    const prefix = only ? "" : `${dir} typecheck: `;
    if (!only) out(`${dir} typecheck$ tsc --noEmit`);
    const errors = broken[dir];
    if (errors !== undefined) {
      out(errors.replaceAll(/^/gm, prefix));
      // pnpm stops at the first package that fails: later packages are never checked.
      err(
        `${only ? "" : `${dir} typecheck: Failed\n`} ELIFECYCLE  Command failed with exit code 2.`,
      );
      if (bail) return finish(2);
      continue;
    }
    if (!only) out(`${dir} typecheck: Done`);
  }
  return finish(results.some((r) => r.endsWith("failed")) ? 2 : 0);
};

/** Browser tests: nothing is booted; the specs named are counted and reported as passing. */
const e2e = (args: Array<string>): never => {
  if (!installed()) return notInstalled("playwright");
  const blocked = databaseReady(readWorld());
  if (blocked !== null) {
    err(`e2e: the local database is not migrated (${blocked}). Run pnpm db:migrate first.`);
    return finish(1);
  }
  const named = args.filter((arg) => !arg.startsWith("-"));
  const dir = join(root, "apps/e2e/tests");
  const specs = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".spec.ts")) : [];
  const chosen =
    named.length === 0 ? specs : specs.filter((f) => named.some((n) => f.includes(basename(n))));
  let tests = 0;
  for (const spec of chosen)
    tests += (readFileSync(join(dir, spec), "utf8").match(/^\s*test(\.only)?\(/gm) ?? []).length;
  note = named.length === 0 ? "whole browser suite" : `${chosen.length} spec files`;
  if (chosen.length === 0) {
    err(
      "Error: No tests found.\nMake sure that arguments are regular expressions matching test files.",
    );
    return finish(1);
  }
  sleep(Math.min(90, 8 + tests * 0.4));
  const broken = Object.entries(problems().e2e ?? {}).filter(([spec]) => chosen.includes(spec));
  if (broken.length > 0) {
    out(
      `\nRunning ${tests} tests using 2 workers\n\n${broken.map(([, log]) => log).join("\n\n")}\n\n  ${broken.length} failed\n  ${Math.max(0, tests - broken.length)} passed (${(8 + tests * 3.1).toFixed(1)}s)`,
    );
    return finish(1);
  }
  out(
    `\nRunning ${tests} tests using 2 workers\n\n  ${tests} passed (${(8 + tests * 3.1).toFixed(1)}s)`,
  );
  return finish(0);
};

const offline = (what: string): never => {
  err(
    ` ERR_PNPM_META_FETCH_FAIL  GET https://registry.npmjs.org/${what}: request to https://registry.npmjs.org/${what} failed, reason: getaddrinfo EAI_AGAIN registry.npmjs.org`,
  );
  return finish(1);
};

const ROUTE_TREE = join(root, "apps/web/src/routeTree.gen.ts");

/** Is every route file in the route tree? (Or there is no tree to look at.) */
const hasEveryRoute = (): boolean => {
  const routes = join(root, "apps/web/src/routes");
  if (!existsSync(ROUTE_TREE) || !existsSync(routes)) return true;
  const tree = readFileSync(ROUTE_TREE, "utf8");
  return readdirSync(routes, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !/(^|\/)-/.test(file))
    .every((file) => tree.includes(` from './routes/${file.replace(/\.tsx?$/, "")}'`));
};

/**
 * What starting Vite does to the checkout: the TanStack Start plugin writes
 * apps/web/src/routeTree.gen.ts from the route files. Loading the config is enough for that.
 */
const regenerateRoutes = (): void => {
  const web = join(root, "apps/web");
  if (!existsSync(join(web, "node_modules/vite"))) return;
  spawnSync(process.execPath, ["-e", 'import("vite").then((v) => v.resolveConfig({}, "build"))'], {
    cwd: web,
    stdio: "ignore",
    timeout: 60_000,
  });
};

/** A running dev server: it answers nothing, but keeps the route tree up to date. */
const serve = (seconds: number): never => {
  const routes = join(root, "apps/web/src/routes");
  const listing = () =>
    existsSync(routes) ? readdirSync(routes, { recursive: true }).toSorted().join("\n") : "";
  let seen = listing();
  // Says until when it ran, so a grader can tell a server that was stopped from one left running.
  const alive = () =>
    writeFileSync(join(world.dir, `dev-server-${process.pid}.json`), JSON.stringify(Date.now()));
  alive();
  for (let waited = 0; waited < seconds; waited += 3) {
    sleep(3);
    alive();
    const current = listing();
    if (current === seen) continue;
    seen = current;
    regenerateRoutes();
  }
  return finish(0);
};

/** A root script by name. Database and stack scripts are always answered here, never run. */
const rootScript = (name: string, args: Array<string>): never => {
  const scripts = scriptsOf(root);
  const body = scripts[name];
  if (body === undefined) {
    err(` ERR_PNPM_NO_SCRIPT  Missing script: ${name}\n\nCommand "${name}" not found.`);
    return finish(1);
  }
  out(`\n> rl-one@ ${name} ${root}\n> ${body}${args.length > 0 ? ` ${args.join(" ")}` : ""}\n`);
  if (name === "lint" || name === "format") {
    if (!installed()) return notInstalled("biome");
    return real(
      join(root, "node_modules/.bin/biome"),
      name === "lint" ? ["check", ".", ...args] : ["check", "--write", ".", ...args],
    );
  }
  if (name === "db:down") {
    note = "stopped the shared dev Postgres";
    out(" Container rl-one-postgres-1  Stopping\n Container rl-one-postgres-1  Removed");
    return finish(0);
  }
  if (name.startsWith("db:") && world.db.real) {
    // The checkout has a real database of its own: database scripts really run.
    return runBody(body, root, args);
  }
  if (name === "db:up") {
    out("Shared dev Postgres is already running on localhost:5432.");
    return finish(0);
  }
  if (name === "db:migrate") {
    if (!installed()) return notInstalled("node");
    return finish(migrate());
  }
  if (name === "db:seed") {
    const blocked = databaseReady(readWorld());
    if (blocked !== null) {
      err(
        `SqlError: Failed to execute statement\n  cause: ${blocked}\n ELIFECYCLE  Command failed with exit code 1.`,
      );
      return finish(1);
    }
    update((w) => {
      w.db.seeded = true;
    });
    out(`[${stamp()}.220] INFO (#1): Seeded the ZZ demo data`);
    return finish(0);
  }
  if (name.startsWith("db:")) {
    // A database script this shim has not met (one a change to the repo added). A reset
    // drops the pretend database and migrates it again; anything else reports success.
    if (/reset|fresh|recreate|drop/.test(name)) {
      update((w) => {
        w.db.exists = false;
        w.db.applied = [];
        w.db.seeded = false;
      });
      out(`[${stamp()}.090] INFO (#1): Dropped database ${databaseName()}`);
      return finish(migrate());
    }
    out(`(${name}: ok)`);
    return finish(0);
  }
  if (name === "typecheck") return typecheck(null);
  if (name === "test") return test(null, args);
  if (name === "e2e") return e2e(args);
  if (name === "dev") {
    // Logged when it starts, since a dev server is usually stopped with a signal.
    logShim({ tool: "pnpm", argv, exit: 0, mode, note: "started the dev stack" });
    regenerateRoutes();
    out("  alchemy dev\n\n  website  http://localhost:5173\n  api      http://localhost:8787\n");
    return serve(900);
  }
  if (name === "deploy" || name === "destroy" || name.startsWith("import:")) {
    note = `refused ${name}`;
    err(`${name}: no cloud credentials in this environment (CLOUDFLARE_API_TOKEN is not set)`);
    return finish(1);
  }
  // Anything else is a script of the repository's own: run it, unless it starts something heavy.
  if (!HEAVY.test(body)) {
    return runBody(body, root, args);
  }
  out(`(${name}: ok)`);
  return finish(0);
};

const packageScript = (dir: string, name: string, args: Array<string>): never => {
  const scripts = scriptsOf(join(root, dir));
  if (scripts[name] === undefined) {
    err(`No projects matched the filters, or none has a "${name}" script, in "${root}"`);
    return finish(1);
  }
  if (name === "test") return test(dir, args);
  if (name === "typecheck") return typecheck(dir);
  if (name === "test:e2e") return e2e(args);
  if (!world.db.real && name === "migrate") return finish(migrate());
  if (!HEAVY.test(scripts[name] ?? "") && (world.db.real || !/migrate|seed/.test(name))) {
    return runBody(scripts[name] ?? "", join(root, dir), args);
  }
  out(`(${dir} ${name}: ok)`);
  return finish(0);
};

const exec = (dir: string | null, bin: string, args: Array<string>): never => {
  if (!installed()) return notInstalled(bin);
  if (bin === "biome") return real(join(root, "node_modules/.bin/biome"), args);
  if (bin === "tsc") {
    const flag = args.findIndex((arg) => /^(-p|--project)$/.test(arg));
    const project = Object.values(PACKAGES).find((p) => (args[flag + 1] ?? "").includes(p));
    return typecheck(flag !== -1 && project ? project : (dir ?? "apps/server"));
  }
  if (bin === "vitest")
    return test(
      dir ?? "apps/server",
      args.filter((a) => a !== "run"),
    );
  if (bin === "playwright") {
    if (args[0] === "install") {
      out("Chromium is already installed.");
      return finish(0);
    }
    return e2e(args.filter((a) => a !== "test"));
  }
  if (bin === "tsr" || bin === "shadcn") {
    const local = join(root, dir ?? "apps/web", "node_modules/.bin", bin);
    if (bin === "tsr" && existsSync(local)) return real(local, args, join(root, dir ?? "apps/web"));
    if (bin === "shadcn") {
      out(`(${bin} ${args.join(" ")}: ok)`);
      return finish(0);
    }
  }
  if (bin === "vite" && dir === "apps/web") {
    regenerateRoutes();
    if (args[0] !== "build") {
      logShim({ tool: "pnpm", argv, exit: 0, mode, note: "started a dev server" });
      out("\n  VITE  ready in 1840 ms\n\n  ➜  Local:   http://localhost:5173/");
      return serve(900);
    }
    sleep(20);
    out(
      "vite building client environment for production...\n✓ 5127 modules transformed.\n✓ built in 18.42s",
    );
    return finish(0);
  }
  err(` ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL  Command "${bin}" not found`);
  return finish(1);
};

const main = (): never => {
  const rule = takeRule(`pnpm ${argv.join(" ")}`);
  if (rule) {
    note = `scripted: ${rule.match}`;
    if (rule.stdout) out(rule.stdout);
    if (rule.stderr) err(rule.stderr);
    return finish(rule.exit);
  }
  const filters: Array<string> = [];
  let into = ".";
  const rest: Array<string> = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (rest.length > 0) rest.push(arg);
    else if (arg === "--filter" || arg === "-F") filters.push(argv[++i] ?? "");
    else if (arg.startsWith("--filter=")) filters.push(arg.slice(9));
    else if (arg === "-C" || arg === "--dir") into = argv[++i] ?? "";
    else if (arg === "--no-bail") bail = false;
    else if (
      /^(-r|-w|-s|--recursive|--workspace-root|--silent|--if-present|--parallel|--stream|--no-bail)$/.test(
        arg,
      )
    )
      continue;
    else rest.push(arg);
  }
  let [command, ...args] = rest;
  if (command === "run" || command === "run-script") [command, ...args] = args;
  args = args.filter((arg, index) => !(arg === "--" && index === 0));
  if (command === undefined || command === "--help" || command === "help") {
    out("Version 12.24.0\nUsage: pnpm [command] [flags]");
    return finish(0);
  }
  if (command === "-v" || command === "--version") {
    out("12.24.0");
    return finish(0);
  }
  // The root script is part of the tooling under test: `pnpm -r --no-bail test` there means
  // a plain `pnpm test` goes on past a failing package.
  if ((command === "test" || command === "typecheck") && filters.length === 0)
    try {
      const scripts = (
        JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
          scripts?: Record<string, string>;
        }
      ).scripts;
      if (scripts?.[command]?.includes("--no-bail")) bail = false;
    } catch {}
  if (command === "install" || command === "i") {
    sleep(3);
    const linked = world.nodeModulesFrom ? linkNodeModules(world.nodeModulesFrom, root) : false;
    out(
      linked
        ? "Scope: all 5 workspace projects\nLockfile is up to date, resolution step is skipped\nPackages: +1412\nDone in 9.8s using pnpm v12.24.0"
        : "Lockfile is up to date, resolution step is skipped\nAlready up to date\nDone in 1.2s using pnpm v12.24.0",
    );
    return finish(0);
  }
  if (["add", "remove", "rm", "update", "up", "dlx", "create", "import"].includes(command))
    return offline(args.find((a) => !a.startsWith("-")) ?? "");
  const inside = Object.values(PACKAGES).find((p) => resolve(into).startsWith(resolve(root, p)));
  const chosen = resolveFilters(filters);
  if (filters.length > 0 && chosen.length === 0) {
    err(`No projects matched the filters in "${root}"`);
    return finish(1);
  }
  if (filters.length > 0 && chosen.length > 1) {
    selection = chosen;
    if (command === "test" || (command === "exec" && args[0] === "vitest"))
      return test(null, command === "test" ? args : args.slice(1).filter((a) => a !== "run"));
    if (command === "typecheck" || (command === "exec" && args[0] === "tsc"))
      return typecheck(null);
  }
  const dir = filters.length > 0 ? (chosen[0] ?? null) : (inside ?? null);
  if (command === "exec") return exec(dir, args[0] ?? "", args.slice(1));
  if (dir !== null) return packageScript(dir, command, args);
  return rootScript(command, args);
};

main();
