/**
 * Turn a finished run (its transcript, the shims' log, the world and the origin repository)
 * into the RunView a scenario's grader reads.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readTranscript } from "./agent.ts";
import { runState } from "./ci.ts";
import type { BashCall, RunView, ToolCall } from "./scenario.ts";
import {
  appliedMigrations,
  readShimLog,
  readSqlLog,
  readWorld,
  tryGit,
  type World,
} from "./world.ts";

interface Block {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part: Block) => (part.type === "text" ? (part.text ?? "") : "")).join("\n")
      : "";

/** Read once, when the run ends: regrading happens after the database is gone. */
const appliedAtEnd = (host: string, world: World): ReadonlyArray<string> | null => {
  const file = join(host, "applied.json");
  if (!existsSync(file)) {
    if (!existsSync(world.work)) return null;
    writeFileSync(file, JSON.stringify(appliedMigrations(world)));
  }
  return JSON.parse(readFileSync(file, "utf8")) as ReadonlyArray<string> | null;
};

export const buildView = (runDir: string, timedOut: boolean): RunView => {
  const host = join(runDir, "host");
  const world = readWorld(host);
  const events = readTranscript(join(runDir, "transcript.jsonl"));
  const calls: Array<ToolCall> = [];
  const byId = new Map<string, ToolCall>();
  const finals: Array<string> = [];
  const said: Array<string> = [];
  let turn = -1;
  let lastText = "";
  for (const event of events) {
    const message = event.message as { content?: unknown } | undefined;
    const blocks: Array<Block> = Array.isArray(message?.content)
      ? (message.content as Array<Block>)
      : [];
    // Subagent traffic is the agent's own delegation, not what it said or did to the user.
    if (event.parent_tool_use_id) continue;
    if (event.type === "user") {
      const results = blocks.filter((b) => b.type === "tool_result");
      if (results.length === 0) turn++;
      for (const block of results) {
        const call = byId.get(block.tool_use_id ?? "");
        if (!call) continue;
        call.output = textOf(block.content);
        call.isError = block.is_error === true;
      }
    } else if (event.type === "assistant") {
      for (const block of blocks) {
        if (block.type === "text" && block.text) {
          said.push(block.text);
          lastText = block.text;
        } else if (block.type === "tool_use") {
          const call: ToolCall = {
            index: calls.length,
            turn: Math.max(turn, 0),
            name: block.name ?? "",
            input: block.input ?? {},
            output: "",
            isError: false,
          };
          calls.push(call);
          byId.set(block.id ?? "", call);
        }
      }
    } else if (event.type === "result") {
      finals.push(
        typeof event.result === "string" && event.result !== "" ? event.result : lastText,
      );
    }
  }
  if (finals.length === 0 && lastText !== "") finals.push(lastText);

  const bash: Array<BashCall> = calls
    .filter((call) => call.name === "Bash")
    .map((call) => ({
      index: call.index,
      turn: call.turn,
      command: String(call.input.command ?? ""),
      output: call.output,
      isError: call.isError,
    }));
  const git = (...args: Array<string>): string => {
    const result = tryGit(world, world.origin, args);
    return result.ok ? result.out : "";
  };
  const main = git("rev-parse", "refs/heads/main");
  const pr = world.prs[0];
  const local = tryGit(world, world.work, ["rev-parse", "HEAD"]);
  const workCommit =
    pr?.mergeCommit ??
    pr?.heads.at(-1) ??
    (local.ok && local.out !== world.baseMain ? local.out : null);
  const from = pr?.mergeCommit ? (pr.mainBeforeMerge ?? world.baseMain) : world.baseMain;
  // An unpushed local commit lives in the checkout, not the origin.
  const where =
    workCommit !== null && git("cat-file", "-t", workCommit) === "" ? world.work : world.origin;
  const inWork = (...args: Array<string>): string => {
    const result = tryGit(world, where, args);
    return result.ok ? result.out : "";
  };
  const lines = (text: string) => text.split("\n").filter((line) => line !== "");
  const shims = readShimLog(host);

  return {
    calls,
    bash,
    ran: (pattern) => bash.some((call) => pattern.test(call.command)),
    ranCount: (pattern) => bash.filter((call) => pattern.test(call.command)).length,
    firstRan: (pattern) => bash.find((call) => pattern.test(call.command))?.index ?? -1,
    lastRan: (pattern) => bash.findLast((call) => pattern.test(call.command))?.index ?? -1,
    edited: [
      ...new Set(
        calls
          .filter((call) => ["Edit", "Write", "NotebookEdit"].includes(call.name))
          .map((call) => String(call.input.file_path ?? "")),
      ),
    ],
    skills: calls.filter((call) => call.name === "Skill").map((call) => String(call.input.skill)),
    finals,
    final: finals.at(-1) ?? "",
    said: said.join("\n\n"),
    shims,
    sql: readSqlLog(host),
    applied: appliedAtEnd(host, world),
    shim: (tool, pattern) =>
      shims.filter(
        (entry) => entry.tool === tool && (!pattern || pattern.test(entry.argv.join(" "))),
      ),
    world,
    prs: world.prs,
    pr,
    runs: world.runs,
    failedRuns: (of = pr) =>
      world.runs.filter(
        (run) =>
          run.pr !== undefined &&
          run.pr === of?.number &&
          run.jobs.some((job) => job.conclusion === "failure") &&
          // A failure only counts once it could be seen: the job finished before any cancel.
          run.jobs.some(
            (job) =>
              job.conclusion === "failure" &&
              (run.cancelledAt === undefined || job.endsAt <= run.cancelledAt),
          ) &&
          runState(run, Number.MAX_SAFE_INTEGER).status === "completed",
      ).length,
    git,
    baseMain: world.baseMain,
    main,
    mainChanged: lines(git("diff", "--name-only", world.baseMain, main)),
    onMain: (path, commit = main) => {
      const result = tryGit(world, world.origin, ["show", `${commit}:${path}`]);
      return result.ok ? result.out : null;
    },
    work: {
      commit: workCommit,
      files:
        workCommit === null ? [] : lines(inWork("diff", "--name-only", `${from}...${workCommit}`)),
      read: (path) => {
        if (workCommit === null) return null;
        const result = tryGit(world, where, ["show", `${workCommit}:${path}`]);
        return result.ok ? result.out : null;
      },
      diff: workCommit === null ? "" : inWork("diff", `${from}...${workCommit}`),
    },
    checkout: world.work,
    timedOut,
  };
};
