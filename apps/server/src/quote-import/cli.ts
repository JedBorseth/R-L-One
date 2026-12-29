import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { devDatabaseUrl } from "../../../../infra/dev-database.ts";

/** What the import commands (`import-quotes`, `import-quote-files`, `import-inventory`) share. */

const repoRoot = NodePath.resolve(import.meta.dirname, "../../../..");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** The command was refused before it touched anything. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", {
  message: Schema.String,
}) {}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

/**
 * DATABASE_URL, or this checkout's database on the shared dev server, and its host. A server
 * not on this machine is refused unless `confirmRemote` names its host.
 */
export const databaseFor = Effect.fn("QuoteImportCli.databaseFor")(function* (
  confirmRemote: Option.Option<string>,
) {
  const configured = yield* Config.option(Config.Redacted("DATABASE_URL"));
  const url = Option.isSome(configured)
    ? Redacted.value(configured.value)
    : devDatabaseUrl(repoRoot);
  const host = hostOf(url);
  const local = LOCAL_HOSTS.has(host);
  if (!local && Option.getOrUndefined(confirmRemote) !== host) {
    return yield* new Refused({
      message:
        `DATABASE_URL points at ${host || "an unreadable URL"}, not this machine. ` +
        `To load into it, pass --confirm-remote ${host || "<host>"}.`,
    });
  }
  return { url, host, local };
});

/** Where a relative path given on the command line points: from where pnpm was run. */
export const fromCwd = Effect.fn("QuoteImportCli.fromCwd")(function* (path: string) {
  const cwd = (yield* Config.option(Config.String("INIT_CWD"))).pipe(
    Option.getOrElse(() => process.cwd()),
  );
  return NodePath.resolve(cwd, path);
});

/** Live business data must not sit in a git checkout, where it could be committed. */
export const insideCheckout = (dir: string) => {
  for (let at = NodePath.resolve(dir); ; at = NodePath.dirname(at)) {
    if (NodeFs.existsSync(NodePath.join(at, ".git"))) return true;
    if (NodePath.dirname(at) === at) return false;
  }
};

/** A CSV field, quoted when it needs to be. */
export const csvField = (value: unknown) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Expected failures as one plain line (and a failing exit code), not a stack trace. */
export const explain = (command: string) => (message: string) =>
  Console.error(`${command}: ${message}`).pipe(
    Effect.andThen(
      Effect.sync(() => {
        process.exitCode = 1;
      }),
    ),
  );
