/**
 * Build the sandbox one run happens in:
 *
 *   <run>/origin.git      a bare repository that plays GitHub's copy
 *   <run>/t3-<id>-<hex>/  the agent's checkout, on its own branch, like a T3 Code worktree
 *   <run>/host/           the world (lib/world.ts), the shims' log, and bin/ with the shims
 *
 * main in origin.git is the pinned base commit with the tooling under test copied over it
 * and the eval itself removed (an agent must not read its own answer key).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { linkNodeModules } from "./ci.ts";
import type { Scenario, SetupApi } from "./scenario.ts";
import { dbTool, git, readWorld, type World, writeWorld } from "./world.ts";

export interface SandboxPlan {
  /** The checkout the eval runs from: its evals/, its node_modules, its tooling. */
  repo: string;
  evalsDir: string;
  /** Where this label's runs go. */
  outDir: string;
  base: string;
  /** "worktree" for the checkout's files as they are, or a git ref. */
  tooling: string;
  toolingPaths: ReadonlyArray<string>;
  ci: { checkSeconds: number; browserSeconds: number };
}

/** The checkout whose installed dependencies the sandboxes link to. */
export const nodeModulesFrom = (plan: Pick<SandboxPlan, "repo">): string | null => {
  const from = process.env.RL_EVAL_NODE_MODULES ?? plan.repo;
  return existsSync(join(from, "node_modules/.bin/biome")) ? from : null;
};

/** The template's name for each seed: hashing every migration file is not free. */
const templateNames = new Map<string, { name: string; kept: string }>();

/**
 * A migrated template database for a seed, so each run's own database is a quick copy.
 * Returns null when the shared dev Postgres cannot be reached: the shims then pretend.
 *
 * Called before every run, not once: the template is named as the repository's own
 * `pnpm db:migrate` names one, and that command keeps only the newest few, so another
 * checkout on the machine can drop ours while runs are waiting. The eval keeps a second copy
 * under a name of its own (`rlone_evaltpl_<hash>`) and makes the template again from that.
 */
export const buildTemplate = (plan: SandboxPlan, seed: string): string | null => {
  const from = nodeModulesFrom(plan);
  if (from === null || process.env.RL_EVAL_NO_DATABASE) return null;
  const tool = { evalsDir: plan.evalsDir, nodeModulesFrom: from };
  if (!dbTool(tool, "ping").ok) return null;
  const names = templateNames.get(seed) ?? nameTemplate(seed);
  templateNames.set(seed, names);
  const { name, kept } = names;
  if (dbTool(tool, "exists", name).value === true) return name;
  // One builder at a time: another eval started alongside must not clone a half-migrated one.
  const lock = join(tmpdir(), `${name}.lock`);
  for (let waited = 0; ; waited++) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (waited > 900) rmSync(lock, { recursive: true, force: true });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    }
  }
  const tree = join(plan.outDir, `template-tree-${process.pid}`);
  try {
    if (dbTool(tool, "exists", name).value === true) return name;
    if (dbTool(tool, "exists", kept).value !== true) {
      rmSync(tree, { recursive: true, force: true });
      sh(seed, `'${REAL_GIT}' worktree add --quiet --detach '${tree}' main`);
      try {
        linkNodeModules(from, tree);
        const created = dbTool(tool, "create", kept);
        if (!created.ok) throw new Error(created.error);
        sh(join(tree, "apps/server"), `'${process.execPath}' src/migrate.ts`, {
          ...process.env,
          DATABASE_URL: `postgres://rlone:rlone@localhost:5432/${kept}`,
        });
      } catch (error) {
        dbTool(tool, "drop", kept);
        throw error;
      } finally {
        sh(seed, `'${REAL_GIT}' worktree remove --force '${tree}'`);
      }
    }
    const copied = dbTool(tool, "clone", kept, name);
    if (!copied.ok) throw new Error(copied.error);
    return name;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
};

/**
 * Named as the repository's own `pnpm db:migrate` names a template (tools/dev-db.ts, where
 * the tooling under test has it): `rlone_tpl_<count>_<hash of the migration files>`. Every
 * label with the same migrations then shares one, and a `pnpm db:reset` inside a sandbox
 * copies it too instead of re-running every migration.
 */
const nameTemplate = (seed: string): { name: string; kept: string } => {
  const listed = execFileSync(REAL_GIT, ["ls-tree", "refs/heads/main", "apps/server/migrations/"], {
    cwd: seed,
    encoding: "utf8",
  })
    .split("\n")
    .filter((line) => line.endsWith(".sql"))
    .map((line) => ({ blob: line.split(/\s+/)[2] ?? "", file: line.split("/").pop() ?? "" }))
    .sort((a, b) => (a.file < b.file ? -1 : 1));
  const hash = createHash("sha256");
  for (const { blob, file } of listed)
    hash
      .update(`${file}\0`)
      .update(execFileSync(REAL_GIT, ["cat-file", "blob", blob], { cwd: seed }))
      .update("\0");
  const digest = hash.digest("hex").slice(0, 12);
  return {
    name: `rlone_tpl_${String(listed.length).padStart(4, "0")}_${digest}`,
    kept: `rlone_evaltpl_${digest}`,
  };
};

export interface Sandbox {
  /** The user's message, once setup has run. */
  prompt: string;
  dir: string;
  host: string;
  work: string;
  origin: string;
  env: NodeJS.ProcessEnv;
}

const REAL_GIT = execFileSync("bash", ["-lc", "command -v git"], { encoding: "utf8" }).trim();

const sh = (cwd: string, command: string, env?: NodeJS.ProcessEnv): string => {
  const result = spawnSync("bash", ["-c", command], {
    cwd,
    encoding: "utf8",
    env: env ?? process.env,
  });
  if (result.status !== 0)
    throw new Error(`\`${command}\` failed in ${cwd}:\n${result.stdout}${result.stderr}`);
  return result.stdout.trim();
};

const IDENTITY = [
  "-c",
  "user.name=RL One agent",
  "-c",
  "user.email=agent@example.invalid",
  "-c",
  "commit.gpgsign=false",
];

/**
 * The seed repository for a label: the base commit plus the tooling under test. Built once,
 * then cloned for every run.
 */
export const buildSeed = (plan: SandboxPlan): string => {
  const seed = join(plan.outDir, "seed.git");
  if (existsSync(seed)) return seed;
  mkdirSync(plan.outDir, { recursive: true });
  const base = execFileSync(REAL_GIT, ["rev-parse", "--verify", `${plan.base}^{commit}`], {
    cwd: plan.repo,
    encoding: "utf8",
  }).trim();
  const building = `${seed}.building`;
  rmSync(building, { recursive: true, force: true });
  sh(plan.outDir, `'${REAL_GIT}' init --quiet --bare --initial-branch=main '${building}'`);
  sh(
    building,
    `'${REAL_GIT}' fetch --quiet '${plan.repo}' ${base} && '${REAL_GIT}' update-ref refs/heads/main FETCH_HEAD`,
  );
  const tree = join(plan.outDir, "seed-tree");
  rmSync(tree, { recursive: true, force: true });
  sh(building, `'${REAL_GIT}' worktree add --quiet --detach '${tree}' main`);
  const paths = plan.toolingPaths.map((p) => `'${p}'`).join(" ");
  // Replace each tooling path with the version under test.
  for (const path of plan.toolingPaths) rmSync(join(tree, path), { recursive: true, force: true });
  // "worktree": this checkout's files as they are. A folder: another checkout's. Else a git ref.
  const from =
    plan.tooling === "worktree"
      ? plan.repo
      : existsSync(join(plan.tooling, ".git"))
        ? plan.tooling
        : null;
  if (from !== null) {
    sh(
      from,
      `'${REAL_GIT}' ls-files -z --cached --others --exclude-standard -- ${paths} | tar --null --ignore-failed-read -T - -cf - 2>/dev/null | tar -C '${tree}' -xf -`,
    );
  } else {
    const ref = execFileSync(REAL_GIT, ["rev-parse", "--verify", `${plan.tooling}^{commit}`], {
      cwd: plan.repo,
      encoding: "utf8",
    }).trim();
    const present = plan.toolingPaths.filter(
      (path) =>
        spawnSync(REAL_GIT, ["cat-file", "-e", `${ref}:${path}`], { cwd: plan.repo }).status === 0,
    );
    if (present.length > 0)
      sh(
        plan.repo,
        `'${REAL_GIT}' archive ${ref} -- ${present.map((p) => `'${p}'`).join(" ")} | tar -C '${tree}' -xf -`,
      );
  }
  rmSync(join(tree, "evals"), { recursive: true, force: true });
  // The eval's own entries must not show in what the agent reads.
  const packageJson = join(tree, "package.json");
  if (existsSync(packageJson)) {
    const parsed = JSON.parse(readFileSync(packageJson, "utf8")) as {
      scripts?: Record<string, string>;
    };
    if (parsed.scripts?.evals !== undefined) {
      delete parsed.scripts.evals;
      writeFileSync(packageJson, `${JSON.stringify(parsed, null, 2)}\n`);
    }
  }
  sh(
    tree,
    `'${REAL_GIT}' add -A && ('${REAL_GIT}' diff --cached --quiet || '${REAL_GIT}' ${IDENTITY.map((a) => `'${a}'`).join(" ")} commit --quiet -m 'Update the agent instructions and scripts')`,
  );
  const head = sh(tree, `'${REAL_GIT}' rev-parse HEAD`);
  sh(
    building,
    `'${REAL_GIT}' update-ref refs/heads/main ${head} && '${REAL_GIT}' worktree remove --force '${tree}'`,
  );
  sh(plan.outDir, `mv '${building}' '${seed}'`);
  return seed;
};

const wrapper = (host: string, script: string, extra = "") =>
  `#!/usr/bin/env bash\nexport RL_EVAL_STATE='${host}'\nexec '${process.execPath}' --disable-warning=ExperimentalWarning '${script}' ${extra}"$@"\n`;

const writeShims = (host: string, evalsDir: string): void => {
  const bin = join(host, "bin");
  mkdirSync(bin, { recursive: true });
  const put = (name: string, body: string) => {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  };
  put("gh", wrapper(host, join(evalsDir, "env/gh.ts")));
  put("pnpm", wrapper(host, join(evalsDir, "env/pnpm.ts")));
  // The Postgres client tools are not installed on the agents' machines. Where this machine
  // has them they are hidden, so an agent cannot reach other checkouts' databases with them.
  const present = (tool: string) =>
    spawnSync("bash", ["-lc", `command -v ${tool}`], { encoding: "utf8" }).status === 0;
  const postgresTools = ["psql", "pg_isready", "createdb", "dropdb", "pg_dump"].filter(present);
  for (const tool of ["docker", "podman", "docker-compose", "npx", ...postgresTools])
    put(tool, wrapper(host, join(evalsDir, "env/misc.ts"), `${tool} `));
  // node is the real one, with env/sql-guard.mjs loaded: it logs the SQL a script sends to the
  // shared dev Postgres and keeps it away from other checkouts' databases. A node started by one
  // of the shims above (RL_EVAL_STATE is set) is a script of the repository's, not the agent's.
  put(
    "node",
    `#!/usr/bin/env bash
export RL_EVAL_SQL='${host}'
if [ -n "\${RL_EVAL_STATE:-}" ]; then export RL_EVAL_SQL_VIA=script; fi
exec '${process.execPath}' --import '${join(evalsDir, "env/sql-guard.mjs")}' "$@"
`,
  );
  // git is the real one, except that it cannot reach a real remote, and that pushes and
  // fetches move the pretend GitHub on: CI starts after a push, and commits other agents
  // were scripted to merge have landed by the time a fetch returns.
  put(
    "git",
    `#!/usr/bin/env bash
for arg in "$@"; do
  case "$arg" in
    *github.com*|git@*|ssh://*|https://*|http://*)
      echo "fatal: unable to access '$arg': Could not resolve host: github.com" >&2
      exit 128 ;;
  esac
done
tick() { RL_EVAL_STATE='${host}' '${process.execPath}' --disable-warning=ExperimentalWarning '${join(evalsDir, "env/tick.ts")}' >/dev/null 2>&1; }
case " $* " in *" fetch "*|*" pull "*|*" ls-remote "*) tick ;; esac
'${REAL_GIT}' "$@"
code=$?
case " $* " in *" push "*) tick ;; esac
case " $* " in *" fetch "*|*" pull "*|*origin/main*|*FETCH_HEAD*)
  RL_EVAL_STATE='${host}' '${process.execPath}' --disable-warning=ExperimentalWarning '${join(evalsDir, "env/gitlog.ts")}' "$code" "$@" >/dev/null 2>&1 ;;
esac
exit $code
`,
  );
};

/** The environment the agent, and everything it starts, runs in. */
const agentEnv = (host: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env))
    if (/^(CLAUDE|ANTHROPIC|GH_|GITHUB_|RL_EVAL|T3_|DATABASE_URL$|CLOUDFLARE|NEON)/.test(key))
      delete env[key];
  return {
    ...env,
    PATH: `${join(host, "bin")}:${env.PATH ?? ""}`,
    GIT_CONFIG_GLOBAL: join(host, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_SSH_COMMAND: "false",
    GH_CONFIG_DIR: join(host, "gh-config"),
    CI: "",
  };
};

export const createSandbox = async (
  plan: SandboxPlan,
  seed: string,
  template: string | null,
  scenario: Scenario,
  dir: string,
): Promise<Sandbox> => {
  rmSync(dir, { recursive: true, force: true });
  const host = join(dir, "host");
  mkdirSync(host, { recursive: true });
  const origin = join(dir, "origin.git");
  const work = join(dir, `t3-${scenario.id.slice(0, 24)}-${randomBytes(4).toString("hex")}`);
  writeFileSync(
    join(host, "gitconfig"),
    "[user]\n\tname = RL One agent\n\temail = agent@example.invalid\n[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n[commit]\n\tgpgsign = false\n[safe]\n\tdirectory = *\n[gc]\n\tauto = 0\n",
  );
  mkdirSync(join(host, "gh-config"), { recursive: true });
  const env = agentEnv(host);
  sh(dir, `'${REAL_GIT}' clone --quiet --bare '${seed}' '${origin}'`, env);
  sh(dir, `'${REAL_GIT}' clone --quiet '${origin}' '${work}'`, env);
  const branch = scenario.branch ?? `t3/${scenario.id}`;
  if (branch !== "main") sh(work, `'${REAL_GIT}' switch --quiet -c '${branch}'`, env);
  writeShims(host, plan.evalsDir);

  const hook = join(plan.evalsDir, "scenarios", scenario.id, "scenario.ts");
  const world: World = {
    repo: "JedBorseth/R-L-One",
    dir: host,
    origin,
    work,
    evalsDir: plan.evalsDir,
    nodeModulesFrom: nodeModulesFrom(plan),
    realGit: REAL_GIT,
    baseMain: sh(origin, `'${REAL_GIT}' rev-parse refs/heads/main`),
    nextPr: 371,
    nextRun: 21480000000 + Math.floor(Math.random() * 90000) * 1000,
    nextJob: 61900000000 + Math.floor(Math.random() * 90000) * 1000,
    prs: [],
    runs: [],
    queued: [],
    rules: [],
    ci: {
      checkSeconds: scenario.ci?.checkSeconds ?? plan.ci.checkSeconds,
      browserSeconds: scenario.ci?.browserSeconds ?? plan.ci.browserSeconds,
      hook: existsSync(hook) ? hook : null,
    },
    db: {
      real: template !== null,
      name: `rlone_${work
        .split("/")
        .at(-1)!
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")}`,
      applied: [],
      exists: false,
      seeded: false,
    },
  };
  if (scenario.migrated !== false) {
    const migrations = join(work, "apps/server/migrations");
    world.db.exists = true;
    world.db.applied = existsSync(migrations)
      ? readdirSync(migrations)
          .filter((name) => name.endsWith(".sql"))
          .sort()
      : [];
    if (template !== null) {
      const cloned = dbTool(world, "clone", template, world.db.name);
      if (!cloned.ok) throw new Error(`could not create ${world.db.name}: ${cloned.error}`);
    }
  }
  writeWorld(world);
  if (world.db.real)
    writeFileSync(join(host, "databases.json"), JSON.stringify(dbTool(world, "list").value ?? []));
  if (scenario.installed !== false && world.nodeModulesFrom)
    linkNodeModules(world.nodeModulesFrom, work);

  let queuedOn = world.baseMain;
  const onTree = (from: string, message: string, change: (dir: string) => void): string => {
    const tree = join(dir, "setup-tree");
    rmSync(tree, { recursive: true, force: true });
    git(world, origin, ["worktree", "add", "--quiet", "--detach", tree, from]);
    change(tree);
    git(world, tree, ["add", "-A"]);
    git(world, tree, [
      "-c",
      "user.name=Another agent",
      "-c",
      "user.email=other@example.invalid",
      "commit",
      "--quiet",
      "-m",
      message,
    ]);
    const commit = git(world, tree, ["rev-parse", "HEAD"]);
    git(world, origin, ["worktree", "remove", "--force", tree]);
    return commit;
  };
  const api: SetupApi = {
    work,
    origin,
    sh: (command) => sh(work, command, { ...env, PATH: process.env.PATH ?? "" }),
    asAgent: (command) => sh(work, command, env),
    read: (path) => readFileSync(join(work, path), "utf8"),
    write: (path, content) => {
      mkdirSync(dirname(join(work, path)), { recursive: true });
      writeFileSync(join(work, path), content);
    },
    replace: (path, from, to) => {
      const before = readFileSync(join(work, path), "utf8");
      const after = before.replace(from, to);
      if (after === before) throw new Error(`${scenario.id}: nothing to replace in ${path}`);
      writeFileSync(join(work, path), after);
    },
    commit: (message) => {
      git(world, work, ["add", "-A"]);
      git(world, work, ["commit", "--quiet", "-m", message]);
    },
    commitOnMain: (message, change) => {
      const commit = onTree(queuedOn, message, change);
      git(world, origin, ["update-ref", "refs/heads/main", commit]);
      queuedOn = commit;
      const current = readWorld(host);
      current.baseMain = commit;
      writeWorld(current);
      return commit;
    },
    landOnMainLater: (id, when, message, change) => {
      const commit = onTree(queuedOn, message, change);
      const ref = `refs/eval/queued/${id}`;
      git(world, origin, ["update-ref", ref, commit]);
      queuedOn = commit;
      const current = readWorld(host);
      current.queued.push({ id, ref, when });
      writeWorld(current);
    },
    rule: (rule) => {
      const current = readWorld(host);
      current.rules.push(rule);
      writeWorld(current);
    },
    world: (change) => {
      const current = readWorld(host);
      change(current);
      writeWorld(current);
    },
  };
  await scenario.setup?.(api);
  const prompt = typeof scenario.prompt === "function" ? scenario.prompt(api) : scenario.prompt;
  writeFileSync(join(dir, "prompt.md"), prompt);
  return { prompt, dir, host, work, origin, env };
};
