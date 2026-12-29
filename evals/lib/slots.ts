/**
 * How many sandboxes run at once on this machine, across every `pnpm evals` process. A sandbox
 * clones the repository, clones a database and runs an agent for minutes, and the machine is
 * shared with other work, so each run waits here for a slot before it is made.
 *
 * The limit is the number in `<slots folder>/limit` (so it can be changed while runs wait),
 * else `RL_EVAL_SLOTS`, else 2. A run also waits for `RL_EVAL_GATE`, a command that exits 0
 * when the machine has room (default: `~/.local/bin/devbox-check`, where there is one).
 *
 * Runs wait in a line (`<slots folder>/line`, one ticket file each), and only the run at the
 * head of it may take a slot. Without the line, a process that has just given a slot back
 * takes it again for its next run before any other process looks, and the others never start.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const dir = join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), "rl-eval-slots");

const limit = (): number => {
  try {
    const n = Number(readFileSync(join(dir, "limit"), "utf8").trim());
    if (Number.isInteger(n) && n > 0) return n;
  } catch {}
  return Math.max(1, Number(process.env.RL_EVAL_SLOTS ?? 2));
};

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const tryTake = (slot: string): boolean => {
  try {
    mkdirSync(slot);
  } catch {
    // Held: by a live process, or left behind by one that died.
    let owner = Number.NaN;
    try {
      owner = Number(readFileSync(join(slot, "pid"), "utf8"));
    } catch {}
    if (Number.isNaN(owner) || alive(owner)) return false;
    rmSync(slot, { recursive: true, force: true });
    return tryTake(slot);
  }
  writeFileSync(join(slot, "pid"), String(process.pid));
  return true;
};

const gate = (): string | null => {
  const fallback = join(homedir(), ".local/bin/devbox-check");
  return process.env.RL_EVAL_GATE ?? (existsSync(fallback) ? fallback : null);
};

const roomy = (): boolean => {
  const command = gate();
  return command === null || spawnSync("bash", ["-c", command], { stdio: "ignore" }).status === 0;
};

const line = join(dir, "line");

/** A ticket is `<when it joined, ms>-<pid>-<random>`; the oldest ticket of a live process is the head. */
const atHead = (ticket: string): boolean => {
  const waiting = readdirSync(line)
    .filter((name) => {
      if (alive(Number(name.split("-")[1]))) return true;
      rmSync(join(line, name), { force: true });
      return false;
    })
    .sort();
  return waiting[0] === ticket;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait for a slot and for room on the machine; returns the function that gives the slot back. */
export const takeSlot = async (what: string): Promise<() => void> => {
  mkdirSync(line, { recursive: true });
  const ticket = `${String(Date.now()).padStart(15, "0")}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  writeFileSync(join(line, ticket), what);
  const leave = () => rmSync(join(line, ticket), { force: true });
  let said = false;
  try {
    for (;;) {
      for (let i = 0; atHead(ticket) && i < limit(); i++) {
        const slot = join(dir, `slot-${i}`);
        if (!tryTake(slot)) continue;
        leave();
        // Hold the slot while waiting for room, so runs start in the order they asked.
        while (!roomy()) {
          if (!said) console.log(`(${what}: waiting for room on the machine)`);
          said = true;
          await sleep(15_000);
        }
        return () => rmSync(slot, { recursive: true, force: true });
      }
      if (!said)
        console.log(`(${what}: waiting for a free slot; ${limit()} at once on this machine)`);
      said = true;
      await sleep(3_000 + Math.random() * 2_000);
    }
  } finally {
    leave();
  }
};
