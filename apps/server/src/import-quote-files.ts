/**
 * `pnpm import:quote-files --snapshot <dir> [--customer <code>] [--bucket <name>] [--dry-run]`:
 * attach the old quote files to the quotes the quote import made (Trello card 115,
 * docs/quote-import.md, "Attaching the original files"). Each imported quote gets the file it
 * was read from, and the rest of its folder, as original quote files on its Documents tab (and
 * so does the item, once a quote is converted): copies kept in RL One, which still open if the folder on the shared drive moves.
 *
 * Files come from the snapshot the import read (`~/rl-quote-import/snapshot`, the copy of
 * `04 Quotes`), so every source path matches. A second run attaches nothing twice. Writes
 * `quote-files-report.csv` (every item) and `quote-files-to-do.csv` (items a person has to
 * finish: no source file, or files left in a folder shared with other items) beside the
 * snapshot, or in `--report`.
 *
 * The database is DATABASE_URL, or this checkout's database on the shared dev server; any
 * other host needs `--confirm-remote <host>` and `--bucket`, the R2 bucket that database's
 * files live in (`rl-one-files-staging` for staging, `rl-one-files` for production). The bucket
 * is written through Cloudflare's API with CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, or
 * the Alchemy profile's (`~/.alchemy/profiles/default/cloudflare.json`). Without `--bucket`,
 * on this machine's database, files are kept in their rows, as the demo seed keeps them.
 */

import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import { CurrentUser, staffUserWithRoles } from "@rl-one/domain";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import { Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AttachmentStore } from "./attachments/AttachmentStore.ts";
import { FileStorage } from "./files/FileStorage.ts";
import { historySession } from "./history/session.ts";
import { csvField, databaseFor, explain, fromCwd, Refused } from "./quote-import/cli.ts";
import {
  attachedKey,
  type ImportedItem,
  type ItemPlan,
  needsAPerson,
  planQuoteFiles,
  QUOTES_ROOT,
  type SnapshotFile,
} from "./quote-import/QuoteFiles.ts";
import { IMPORT_USER } from "./quote-import/QuoteImport.ts";

const importUser = staffUserWithRoles(IMPORT_USER, ["admin"]);

/** How many files go up at once. */
const CONCURRENCY = 4;

// ---------------------------------------------------------------------------------------
// The R2 bucket, through Cloudflare's API (this runs on a desktop, not in a Worker)

const CloudflareProfile = Schema.fromJsonString(
  Schema.Struct({
    values: Schema.Struct({ apiToken: Schema.String, accountId: Schema.String }),
  }),
);

const cloudflareCredentials = Effect.gen(function* () {
  const token = yield* Config.option(Config.Redacted("CLOUDFLARE_API_TOKEN"));
  const account = yield* Config.option(Config.String("CLOUDFLARE_ACCOUNT_ID"));
  if (Option.isSome(token) && Option.isSome(account))
    return { token: Redacted.value(token.value), accountId: account.value };
  const file = NodePath.join(NodeOs.homedir(), ".alchemy/profiles/default/cloudflare.json");
  if (!NodeFs.existsSync(file))
    return yield* new Refused({
      message: "Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID to write to the bucket",
    });
  const profile = yield* Schema.decodeUnknownEffect(CloudflareProfile)(
    NodeFs.readFileSync(file, "utf8"),
  ).pipe(Effect.mapError(() => new Refused({ message: `${file} has no Cloudflare API token` })));
  return { token: profile.values.apiToken, accountId: profile.values.accountId };
});

/**
 * `FileStorage` over Cloudflare's R2 object API. The upload checks a PDF's or picture's first
 * bytes right after storing it; those are answered from the bytes just sent.
 */
const cloudflareBucket = (bucket: string, credentials: { token: string; accountId: string }) => {
  const base = `https://api.cloudflare.com/client/v4/accounts/${credentials.accountId}/r2/buckets/${encodeURIComponent(bucket)}/objects/`;
  const headers = { authorization: `Bearer ${credentials.token}` };
  const sent = new Map<string, Uint8Array>();
  const call = (key: string, init: RequestInit, ok: ReadonlyArray<number> = [200]) =>
    Effect.tryPromise(async () => {
      for (let attempt = 1; ; attempt++) {
        const response = await fetch(`${base}${encodeURIComponent(key)}`, {
          ...init,
          headers: { ...headers, ...init.headers },
        });
        if (ok.includes(response.status) || response.status === 404) return response;
        if (attempt >= 4 || (response.status < 500 && response.status !== 429))
          throw new Error(`R2 ${init.method ?? "GET"} ${key}: ${response.status}`);
        await new Promise((r) => setTimeout(r, attempt * 2000));
      }
    }).pipe(Effect.orDie);
  return FileStorage.of({
    put: (key, body, size) =>
      Effect.gen(function* () {
        const bytes =
          body instanceof Uint8Array
            ? body
            : yield* Effect.promise(
                async () => new Uint8Array(await new Response(body).arrayBuffer()),
              );
        if (bytes.byteLength !== size) return yield* Effect.die(`${key}: not ${size} bytes`);
        const response = yield* call(key, {
          method: "PUT",
          body: bytes as Uint8Array<ArrayBuffer>,
          headers: { "content-type": "application/octet-stream" },
        });
        if (response.status !== 200) return yield* Effect.die(`R2 PUT ${key}: ${response.status}`);
        sent.set(key, bytes.slice(0, 64));
      }),
    get: (key) =>
      call(key, { method: "GET" }).pipe(
        Effect.flatMap((response) =>
          response.status === 404
            ? Effect.succeed(undefined)
            : Effect.promise(async () => {
                const bytes = new Uint8Array(await response.arrayBuffer());
                return {
                  size: bytes.byteLength,
                  body: new Blob([bytes as Uint8Array<ArrayBuffer>]).stream(),
                };
              }),
        ),
      ),
    head: (key, length) => {
      const known = sent.get(key);
      if (known) return Effect.succeed(known.slice(0, length));
      return call(key, { method: "GET" }).pipe(
        Effect.flatMap((response) =>
          response.status === 404
            ? Effect.succeed(new Uint8Array())
            : Effect.promise(async () =>
                new Uint8Array(await response.arrayBuffer()).slice(0, length),
              ),
        ),
      );
    },
    remove: (keys) =>
      Effect.forEach(keys, (key) => call(key, { method: "DELETE" }), { discard: true }).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            for (const k of keys) sent.delete(k);
          }),
        ),
      ),
  });
};

// ---------------------------------------------------------------------------------------
// The snapshot and the database

/** Every file under `root`, by its path under it with `/` between folders. */
const listSnapshot = (root: string): ReadonlyArray<SnapshotFile> =>
  NodeFs.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const full = NodePath.join(entry.parentPath, entry.name);
      return {
        path: NodePath.relative(root, full).split(NodePath.sep).join("/"),
        size: NodeFs.statSync(full).size,
      };
    });

const ItemRow = Schema.Struct({
  itemNo: Schema.String,
  quoteNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  sourceFile: Schema.String,
});
const AttachedRow = Schema.Struct({ itemNo: Schema.String, sourcePath: Schema.String });
const KeyRow = Schema.Struct({ storageKey: Schema.String });

const loadItems = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const items = yield* sql`
    -- The quotes nobody has made an item of yet, and the items: a converted quote's files went
    -- with it, so the item is where a file still missing belongs.
    SELECT coalesce(item_no, reference) AS "itemNo", quote_no AS "quoteNo",
           customer_code AS "customerCode", ai_source_file AS "sourceFile"
    FROM quotes
    WHERE ai_source_file LIKE ${`${QUOTES_ROOT}%`} AND spec_id IS NULL
      -- A copy nobody has checked names the same file; its files are on the original.
      AND NOT EXISTS (SELECT 1 FROM quotes o WHERE o.ai_source_file = quotes.ai_source_file
                      AND o.id < quotes.id AND quotes.title LIKE 'Copy of %')
    UNION ALL
    SELECT item_no, NULL, customer_code, ai_source_file FROM specs
    WHERE ai_source_file LIKE ${`${QUOTES_ROOT}%`}
    ORDER BY 3, 1
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(ItemRow))), Effect.orDie);
  const attached = yield* sql`
    SELECT coalesce(s.item_no, q.item_no, q.reference) AS "itemNo", a.source_path AS "sourcePath"
    FROM attachments a
    LEFT JOIN specs s ON s.id = a.spec_id
    LEFT JOIN quotes q ON q.id = a.quote_id AND q.spec_id IS NULL
    WHERE a.source_path IS NOT NULL AND num_nonnulls(s.id, q.id) = 1
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(AttachedRow))), Effect.orDie);
  return {
    items: items as ReadonlyArray<ImportedItem>,
    attached: new Set(attached.map((a) => attachedKey(a.itemNo, a.sourcePath))),
  };
});

/**
 * Refuses a bucket that doesn't hold this database's files: a file put in the wrong stage's
 * bucket would never open. Checks one file the database names, when it names any.
 */
const checkBucket = (storage: FileStorage["Service"], bucket: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql`
      SELECT storage_key AS "storageKey" FROM attachments
      WHERE storage_key IS NOT NULL ORDER BY id DESC LIMIT 1
    `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(KeyRow))), Effect.orDie);
    if (!row) return;
    const start = yield* storage.head(row.storageKey, 1);
    if (start.byteLength === 0)
      return yield* new Refused({
        message: `${bucket} doesn't hold this database's files: is it the right stage's bucket?`,
      });
  });

// ---------------------------------------------------------------------------------------
// The run

interface ItemResult {
  readonly plan: ItemPlan;
  readonly attached: number;
  readonly failed: ReadonlyArray<string>;
}

const attachAll = (snapshot: string, plans: ReadonlyArray<ItemPlan>, dryRun: boolean) =>
  Effect.gen(function* () {
    const store = yield* AttachmentStore;
    let done = 0;
    const total = plans.reduce((n, p) => n + p.attach.length, 0);
    return yield* Effect.forEach(
      plans,
      (plan) =>
        Effect.gen(function* () {
          if (dryRun) return { plan, attached: plan.attach.length, failed: [] } as ItemResult;
          const failed: Array<string> = [];
          let attached = 0;
          yield* Effect.forEach(
            plan.attach,
            (file) =>
              Effect.gen(function* () {
                const body = new Uint8Array(
                  NodeFs.readFileSync(NodePath.join(snapshot, file.path)),
                );
                yield* store.upload({
                  ...(plan.item.quoteNo === null
                    ? { kind: "spec", key: plan.item.itemNo }
                    : { kind: "quote", key: String(plan.item.quoteNo) }),
                  fileName: file.fileName,
                  size: body.byteLength,
                  body,
                  sourcePath: file.sourcePath,
                });
                attached += 1;
              }).pipe(
                Effect.catchCause((cause) =>
                  Effect.sync(() => {
                    failed.push(`${file.fileName}: ${String(cause).split("\n")[0]}`);
                  }),
                ),
                Effect.tap(() =>
                  Effect.sync(() => {
                    done += 1;
                    if (done % 50 === 0 || done === total)
                      console.log(`  ${done} of ${total} files`);
                  }),
                ),
              ),
            { concurrency: CONCURRENCY, discard: true },
          );
          return { plan, attached, failed } as ItemResult;
        }),
      { concurrency: 1 },
    );
  });

const writeReports = (dir: string, results: ReadonlyArray<ItemResult>) => {
  const header = "item_no,customer,outcome,attached_now,attached_before,detail,source_file";
  const row = (r: ItemResult) =>
    [
      r.plan.item.itemNo,
      r.plan.item.customerCode,
      r.failed.length > 0 && r.plan.outcome === "attached" ? "partly attached" : r.plan.outcome,
      r.attached,
      r.plan.alreadyAttached,
      [r.plan.detail, ...r.failed.map((f) => `failed ${f}`)].filter(Boolean).join("; "),
      r.plan.item.sourceFile,
    ]
      .map(csvField)
      .join(",");
  const report = NodePath.join(dir, "quote-files-report.csv");
  const toDo = NodePath.join(dir, "quote-files-to-do.csv");
  NodeFs.writeFileSync(report, `${[header, ...results.map(row)].join("\n")}\n`);
  NodeFs.writeFileSync(
    toDo,
    `${[header, ...results.filter((r) => needsAPerson(r.plan) || r.failed.length > 0).map(row)].join("\n")}\n`,
  );
  return { report, toDo };
};

const importQuoteFiles = Command.make(
  "import-quote-files",
  {
    snapshot: Flag.Directory("snapshot", { mustExist: true }).pipe(
      Flag.withDescription("The copy of 04 Quotes the quote import read (rclone's snapshot)"),
    ),
    customer: Flag.String("customer").pipe(
      Flag.withDescription("Only this customer's items (an account code): try one first"),
      Flag.optional,
    ),
    bucket: Flag.String("bucket").pipe(
      Flag.withDescription("The R2 bucket this database's files live in"),
      Flag.optional,
    ),
    report: Flag.Directory("report").pipe(
      Flag.withDescription("Where to write the reports (default: beside the snapshot)"),
      Flag.optional,
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Match and report, attach nothing"),
      Flag.withDefault(false),
    ),
    confirmRemote: Flag.String("confirm-remote").pipe(
      Flag.withDescription("Allow a database not on this machine: give its host name"),
      Flag.optional,
    ),
  },
  Effect.fn("importQuoteFiles")(function* ({
    snapshot,
    customer,
    bucket,
    report,
    dryRun,
    confirmRemote,
  }) {
    const { url, host, local } = yield* databaseFor(confirmRemote);
    const bucketName = Option.getOrUndefined(bucket);
    if (!local && bucketName === undefined && !dryRun)
      return yield* new Refused({
        message: `${host} keeps its files in R2: name its bucket with --bucket`,
      });
    const root = yield* fromCwd(snapshot);
    const reportDir = Option.isSome(report) ? yield* fromCwd(report.value) : NodePath.dirname(root);
    const only = Option.getOrUndefined(customer)?.toUpperCase();

    const storage =
      bucketName === undefined
        ? undefined
        : cloudflareBucket(bucketName, yield* cloudflareCredentials);
    const database = PgClient.layer({
      url: Redacted.make(url),
      startupParameters: historySession(IMPORT_USER.id),
    });
    const services = Layer.mergeAll(
      AttachmentStore.layer,
      storage ? Layer.succeed(FileStorage, storage) : Layer.empty,
    ).pipe(Layer.provideMerge(database));

    const results = yield* Effect.gen(function* () {
      if (storage && bucketName) yield* checkBucket(storage, bucketName);
      const sql = yield* SqlClient.SqlClient;
      if (!dryRun)
        yield* sql`
          INSERT INTO auth_user (id, name, email, email_verified)
          VALUES (${IMPORT_USER.id}, ${IMPORT_USER.name}, ${IMPORT_USER.email}, false)
          ON CONFLICT (id) DO NOTHING
        `.pipe(Effect.orDie);
      const { items, attached } = yield* loadItems;
      yield* Console.log(`${items.length} imported quotes and items in ${host}; reading ${root}…`);
      // Every item is planned, so a folder shared with another customer's item is seen.
      const plans = planQuoteFiles(items, listSnapshot(root), attached).filter(
        (p) => only === undefined || p.item.customerCode === only,
      );
      if (only !== undefined && plans.length === 0)
        return yield* new Refused({ message: `${only} has nothing from the quote import` });
      return yield* attachAll(root, plans, dryRun);
    }).pipe(Effect.provideService(CurrentUser, importUser), Effect.provide(services));

    const files = writeReports(reportDir, results);
    const count = (f: (r: ItemResult) => boolean) => results.filter(f).length;
    yield* Console.log(
      [
        "",
        dryRun
          ? `DRY RUN against ${host}: nothing was attached.`
          : `Attached in ${host}${bucketName ? ` (bucket ${bucketName})` : ""}.`,
        `${results.length} items${only ? ` of ${only}` : ""}`,
        `  quote attached, whole folder        ${count((r) => r.plan.outcome === "attached" && r.failed.length === 0)}`,
        `  quote attached, some files left     ${count((r) => r.plan.outcome === "partly attached" || (r.plan.outcome === "attached" && r.failed.length > 0))}`,
        `  no source file                      ${count((r) => r.plan.outcome === "no source file")}`,
        `${results.reduce((n, r) => n + r.attached, 0)} files ${dryRun ? "to attach" : "attached"}, ` +
          `${results.reduce((n, r) => n + r.plan.alreadyAttached, 0)} attached before, ` +
          `${results.reduce((n, r) => n + r.failed.length, 0)} failed`,
        "",
        `Every item: ${files.report}`,
        `For a person to finish: ${files.toDo}`,
      ].join("\n"),
    );
  }),
).pipe(Command.withDescription("Attach the old quote files to the quotes imported from them"));

importQuoteFiles.pipe(
  Command.run({ version: "1.0.0" }),
  Effect.catchTag("Refused", (e) => explain("import-quote-files")(e.message)),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
