/**
 * `pnpm import:items-to-quotes [--items A,B] [--dry-run] [--report <dir>]`: make the items the quote import
 * loaded before 2026-12-29 the unchecked quotes it loads now (docs/quote-import.md, "Items
 * loaded before they were quotes"). An item a person has checked or put to use stays an item.
 * Prints what moved, and writes `items-to-quotes.csv` in `--report` (default: where pnpm ran).
 *
 * The database is DATABASE_URL, or this checkout's database on the shared dev server. Any
 * other server than this machine's is refused unless `--confirm-remote <host>` names it.
 */

import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import { CurrentUser, staffUserWithRoles } from "@rl-one/domain";
import * as Console from "effect/Console";
import { Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { historySession } from "./history/session.ts";
import { csvField, databaseFor, explain, fromCwd } from "./quote-import/cli.ts";
import { ItemsToQuotes, type MovedItem } from "./quote-import/ItemsToQuotes.ts";
import { IMPORT_USER } from "./quote-import/QuoteImport.ts";
import { SharedLive } from "./shared/index.ts";

const countBy = (rows: ReadonlyArray<MovedItem>, key: (r: MovedItem) => string) => {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(key(r), (counts.get(key(r)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `  ${k.padEnd(48)}${n}`);
};

const itemsToQuotes = Command.make(
  "import-items-to-quotes",
  {
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Move each item, report, and roll it back"),
      Flag.withDefault(false),
    ),
    items: Flag.String("items").pipe(
      Flag.withDescription("Only these item numbers, separated by commas: try a few first"),
      Flag.optional,
    ),
    report: Flag.Directory("report", { mustExist: true }).pipe(
      Flag.withDescription("Where to write items-to-quotes.csv"),
      Flag.optional,
    ),
    confirmRemote: Flag.String("confirm-remote").pipe(
      Flag.withDescription("Allow a database not on this machine: give its host name"),
      Flag.optional,
    ),
  },
  Effect.fn("itemsToQuotes")(function* ({ dryRun, items, report, confirmRemote }) {
    const { url, host } = yield* databaseFor(confirmRemote);
    const dir = yield* fromCwd(Option.getOrElse(report, () => "."));
    const itemNos = Option.getOrUndefined(items)
      ?.split(",")
      .map((n) => n.trim().toUpperCase())
      .filter((n) => n !== "");
    const results = yield* ItemsToQuotes.use((s) =>
      s.run({ dryRun, ...(itemNos?.length ? { itemNos } : {}) }),
    ).pipe(
      Effect.provideService(CurrentUser, staffUserWithRoles(IMPORT_USER, ["admin"])),
      Effect.provide(
        ItemsToQuotes.layer.pipe(
          Layer.provide(SharedLive),
          Layer.provide(
            PgClient.layer({
              url: Redacted.make(url),
              startupParameters: historySession(IMPORT_USER.id),
            }),
          ),
        ),
      ),
    );
    const file = NodePath.join(dir, "items-to-quotes.csv");
    const rows = results.map((r) =>
      [r.itemNo, r.customerCode, r.outcome, r.detail].map(csvField).join(","),
    );
    NodeFs.writeFileSync(file, `${["item_no,customer,outcome,detail", ...rows].join("\n")}\n`);
    yield* Console.log(
      [
        dryRun ? `\nDRY RUN against ${host}: everything was rolled back.` : `\nMoved in ${host}.`,
        `\n${results.length} items from the old quotes`,
        ...countBy(results, (r) => r.outcome),
        "\nQuotes by type (custom: its style, size or board was not all read)",
        ...countBy(
          results.filter((r) => r.outcome === "moved"),
          (r) => r.detail,
        ),
        ...results
          .filter((r) => r.outcome !== "moved")
          .slice(0, 20)
          .map((r) => `  ${r.outcome} ${r.itemNo}: ${r.detail}`),
        `\nEvery item: ${file}`,
      ].join("\n"),
    );
  }),
).pipe(Command.withDescription("Make the items the quote import loaded into unchecked quotes"));

itemsToQuotes.pipe(
  Command.run({ version: "1.0.0" }),
  Effect.catchTag("Refused", (e) => explain("import-items-to-quotes")(e.message)),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
