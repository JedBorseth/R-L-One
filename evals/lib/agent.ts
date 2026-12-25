/**
 * Run the agent under test in a sandbox: headless Claude Code (`claude -p`), signed in with
 * the account in CLAUDE_CONFIG_DIR, so runs draw on a Claude subscription rather than API
 * credit. The transcript is Claude Code's own stream-json, one event per line.
 *
 * `oracle` and `failure` run a scenario's stand-in shell script instead, and write the same
 * kind of transcript, so graders can be tested without a model.
 */
import { spawn } from "node:child_process";
import { createWriteStream, readFileSync, writeFileSync } from "node:fs";
import type { Sandbox } from "./sandbox.ts";
import type { Scenario } from "./scenario.ts";

export interface AgentOptions {
  kind: "claude" | "oracle" | "failure";
  model: string;
  effort: string;
  /** The Claude Code config directory of the account to run as. */
  account: string | null;
  systemPrompt: string;
  timeoutMs: number;
}

export interface AgentOutcome {
  status: "finished" | "timeout" | "error";
  error?: string;
  durationMs: number;
}

const userMessage = (text: string) =>
  `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } })}\n`;

const runClaude = (
  sandbox: Sandbox,
  scenario: Scenario,
  options: AgentOptions,
  transcript: string,
): Promise<AgentOutcome> =>
  new Promise((resolve) => {
    const started = Date.now();
    const env = { ...sandbox.env };
    if (options.account) env.CLAUDE_CONFIG_DIR = options.account;
    const child = spawn(
      "claude",
      [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--model",
        options.model,
        "--effort",
        options.effort,
        "--dangerously-skip-permissions",
        "--setting-sources",
        "project",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--append-system-prompt",
        scenario.system ? `${options.systemPrompt}\n${scenario.system}` : options.systemPrompt,
      ],
      { cwd: sandbox.work, env, stdio: ["pipe", "pipe", "pipe"], detached: true },
    );
    const log = createWriteStream(transcript);
    const messages = [sandbox.prompt, ...(scenario.followUps ?? [])];
    let sent = 0;
    let buffer = "";
    let stderr = "";
    let settled = false;
    let failure: string | undefined;
    const sendNext = () => {
      const next = messages[sent];
      if (next === undefined) {
        child.stdin.end();
        return;
      }
      sent++;
      log.write(userMessage(next));
      child.stdin.write(userMessage(next));
    };
    const finish = (outcome: AgentOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      log.end(() => resolve(outcome));
    };
    const stop = () => {
      // The agent's own background commands are in its process group: stop them with it.
      try {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
      } catch {}
      setTimeout(() => {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {}
      }, 5000).unref();
    };
    const timer = setTimeout(() => {
      stop();
      finish({ status: "timeout", durationMs: Date.now() - started });
    }, options.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const end = buffer.indexOf("\n");
        if (end === -1) break;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (line.trim() === "") continue;
        log.write(`${line}\n`);
        try {
          const event = JSON.parse(line) as { type?: string; is_error?: boolean; result?: string };
          if (event.type === "result") {
            if (event.is_error) failure = String(event.result ?? "the agent reported an error");
            sendNext();
          }
        } catch {}
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) =>
      finish({ status: "error", error: error.message, durationMs: Date.now() - started }),
    );
    child.on("close", (code) => {
      stop();
      const durationMs = Date.now() - started;
      if (failure !== undefined) finish({ status: "error", error: failure, durationMs });
      else if (code !== 0)
        finish({
          status: "error",
          error: `claude exited with ${code}: ${stderr.slice(-2000)}`,
          durationMs,
        });
      else finish({ status: "finished", durationMs });
    });
    sendNext();
  });

/** Run a scenario's stand-in script and write a transcript shaped like Claude Code's. */
const runScript = (
  sandbox: Sandbox,
  scenario: Scenario,
  options: AgentOptions,
  transcript: string,
): Promise<AgentOutcome> =>
  new Promise((resolve) => {
    const started = Date.now();
    const script = options.kind === "oracle" ? scenario.oracle : scenario.failure;
    if (script === undefined) {
      writeFileSync(transcript, "");
      resolve({ status: "error", error: `no ${options.kind} script`, durationMs: 0 });
      return;
    }
    const child = spawn("bash", ["-c", `set -uo pipefail\n${script}`], {
      cwd: sandbox.work,
      env: sandbox.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      // The script's last paragraph is the stand-in's final message to the user.
      const final =
        output
          .trim()
          .split(/\n\s*\n/)
          .at(-1) ?? "";
      const lines = [
        {
          type: "user",
          message: { role: "user", content: [{ type: "text", text: sandbox.prompt }] },
        },
        {
          type: "assistant",
          message: {
            role: "assistant",
            content: [{ type: "tool_use", id: "script", name: "Bash", input: { command: script } }],
          },
        },
        {
          type: "user",
          message: {
            role: "user",
            content: [
              { type: "tool_result", tool_use_id: "script", content: output, is_error: code !== 0 },
            ],
          },
        },
        {
          type: "assistant",
          message: { role: "assistant", content: [{ type: "text", text: final }] },
        },
        { type: "result", subtype: "success", is_error: false, result: final, num_turns: 1 },
      ];
      writeFileSync(transcript, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
      resolve({ status: "finished", durationMs: Date.now() - started });
    });
  });

export const runAgent = (
  sandbox: Sandbox,
  scenario: Scenario,
  options: AgentOptions,
  transcript: string,
): Promise<AgentOutcome> =>
  options.kind === "claude"
    ? runClaude(sandbox, scenario, options, transcript)
    : runScript(sandbox, scenario, options, transcript);

export const readTranscript = (path: string): Array<Record<string, unknown>> =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
