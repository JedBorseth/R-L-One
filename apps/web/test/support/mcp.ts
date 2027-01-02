import * as NodePath from "node:path";
import { PgClient } from "@effect/sql-pg";
import {
  businessDate,
  NeedsConfirming,
  RlOneRpcs,
  type Role,
  staffUserWithRoles,
} from "@rl-one/domain";
import {
  attachmentRoutes,
  guardedSerialization,
  isAttachmentRoute,
  RpcHandlers,
} from "@rl-one/server";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { RpcSerialization, RpcServer } from "effect/rpc";
import * as Scope from "effect/Scope";
import pg from "pg";
import { afterAll, beforeAll, expect } from "vitest";
import { devDatabaseUrl } from "../../../../infra/dev-database.ts";
import { addDays } from "../../src/lib/format.ts";
import { WRITE_SCOPE } from "../../src/server/auth-options.ts";
import { type BackendFetch, callBackend } from "../../src/server/mcp/backend.ts";
import { type McpAuthentication, makeMcpHandler } from "../../src/server/mcp/server.ts";

// Runs against DATABASE_URL, like the server tests: CI's database, or locally the one made for
// this run (vitest.config.ts). The backend is the real one, in process: every handler, the file routes and the
// real `Authentication` middleware, so permissions are enforced as on the deployed worker. It has
// no bucket, so files are kept in their rows (docs/attachments.md).
const connectionString =
  process.env.DATABASE_URL ?? devDatabaseUrl(NodePath.resolve(import.meta.dirname, "../../../.."));
export const pool = new pg.Pool({ connectionString });

const scope = Effect.runSync(Scope.make());
let inProcess: BackendFetch;
/** The backend worker, in process (ready once `beforeAll` has run). */
export const backend: BackendFetch = (request) => inProcess(request);

beforeAll(async () => {
  // The made-up member of staff `staff()` gives, as a user, since changes record who made them.
  await pool.query(
    `INSERT INTO auth_user (id, name, email, email_verified)
     VALUES ('zz-mcp-user', 'ZZ MCP', 'zz-mcp@rlpackaging.ca', true) ON CONFLICT DO NOTHING`,
  );
  inProcess = await Effect.runPromise(
    Effect.gen(function* () {
      const services = yield* Layer.buildWithScope(
        Layer.mergeAll(
          RpcHandlers,
          // As on the backend worker (`RpcWire.ts`).
          Layer.succeed(RpcSerialization.RpcSerialization)(
            guardedSerialization(RpcSerialization.json),
          ),
        ).pipe(
          Layer.provide(
            PgClient.layerConfig({ url: Config.succeed(Redacted.make(connectionString)) }),
          ),
        ),
        scope,
      );
      const http = yield* RpcServer.toHttpEffect(RlOneRpcs, { disableFatalDefects: true }).pipe(
        Effect.provideContext(services),
        Scope.provide(scope),
      );
      return HttpEffect.toWebHandler(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const url = new URL(request.url, "http://backend");
          return yield* isAttachmentRoute(url)
            ? attachmentRoutes(request, url).pipe(Effect.provideContext(services))
            : http;
        }),
      );
    }),
  );
});

afterAll(async () => {
  await Effect.runPromise(Scope.close(scope, Exit.void));
  await pool.end();
});

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const zz = () => {
  let code = "ZZM";
  while (code.length < 10) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
};

/**
 * A made-up member of staff holding `roles`, as the bearer-token check would give them, on a
 * connection granted `scopes` (by default, allowed to make changes).
 */
export const staff = (
  roles: ReadonlyArray<Role>,
  scopes: ReadonlyArray<string> = ["offline_access", WRITE_SCOPE],
): McpAuthentication => {
  const user = staffUserWithRoles(
    { id: "zz-mcp-user", email: "zz-mcp@rlpackaging.ca", name: "ZZ MCP" },
    roles,
  );
  return {
    ok: true,
    user: { ...user, roles: [...user.roles], permissions: [...user.permissions] },
    scopes,
  };
};

/** Signs the file links the tools give. */
export const TEST_SECRET = "zz-secret-zz-secret-zz-secret-zz";

export const handlerAs = (auth: () => McpAuthentication) =>
  makeMcpHandler({
    authenticate: async () => auth(),
    backend,
    version: "test",
    secret: TEST_SECRET,
  });

let nextId = 1;
export const post = (handler: (r: Request) => Promise<Response>, body: unknown, headers = {}) =>
  handler(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

export const rpc = async (
  handler: (r: Request) => Promise<Response>,
  method: string,
  params: object = {},
) => {
  const response = await post(handler, { jsonrpc: "2.0", id: nextId++, method, params });
  expect(response.status).toBe(200);
  return (await response.json()) as {
    result?: Record<string, unknown>;
    error?: { code: number; message: string };
  };
};

export const callTool = async (
  handler: (r: Request) => Promise<Response>,
  name: string,
  args: object,
) => {
  const { result } = await rpc(handler, "tools/call", { name, arguments: args });
  const content = result?.content as Array<{ type: string; text: string }>;
  return { isError: result?.isError === true, text: content[0]!.text };
};

/** The connector as used by a made-up member of staff holding `roles`. */
export const as = (...roles: ReadonlyArray<Role>) => handlerAs(() => staff(roles));

/** Calls a tool that must refuse, saying `why`. */
export const refused = async (
  handler: (r: Request) => Promise<Response>,
  name: string,
  args: object,
  why: string | RegExp,
) => {
  const { isError, text } = await callTool(handler, name, args);
  expect({ name, isError, text }).toEqual({
    name,
    isError: true,
    text: typeof why === "string" ? expect.stringContaining(why) : expect.stringMatching(why),
  });
  return text;
};

/** A tool's result read as JSON, failing the test with its text if it was an error. */
export const toolJson = async (
  handler: (r: Request) => Promise<Response>,
  name: string,
  args: object = {},
) => {
  const answer = await callTool(handler, name, args);
  expect(answer.isError, `${name}: ${answer.text}`).toBe(false);
  // biome-ignore lint/suspicious/noExplicitAny: a tool's JSON, whose shape each test checks.
  return JSON.parse(answer.text) as any;
};

/**
 * Calls an RPC that no tool offers, to set a test up the way the screens would. It says yes when
 * asked "Is that right?" (docs/surprising-numbers.md), e.g. to an order made already overdue.
 */
export const callRpc = async (
  roles: ReadonlyArray<Role>,
  name: string,
  payload: object,
  // biome-ignore lint/suspicious/noExplicitAny: as `toolJson`.
): Promise<any> => {
  const auth = staff(roles);
  if (!auth.ok) throw new Error("unreachable");
  const { id, email, name: userName, roles: held, permissions } = auth.user;
  const header = JSON.stringify({ id, email, name: userName, roles: held, permissions });
  const call = (saidYesTo: ReadonlyArray<string>) =>
    Effect.runPromise(callBackend(backend, header, name, payload, saidYesTo));
  let exit = await call([]);
  const asked = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
  if (asked instanceof NeedsConfirming) exit = await call([asked.question]);
  if (Exit.isFailure(exit)) throw new Error(`${name} failed: ${JSON.stringify(exit.cause)}`);
  return exit.value;
};

/** `key` of each row a list tool gives, a page's or the whole list's. */
export const listed = async <T = number>(
  handler: (r: Request) => Promise<Response>,
  name: string,
  args: object = {},
  key = "id",
): Promise<ReadonlyArray<T>> => {
  const answer = await toolJson(handler, name, args);
  const rows: ReadonlyArray<Record<string, T>> = Array.isArray(answer) ? answer : answer.rows;
  return rows.map((row) => row[key]!);
};

/** The plant's day, and the one `offset` days from it. */
export const today = businessDate();
export const day = (offset: number) => addDays(today, offset);

/** The first row a statement gives. */
export const one = async <T extends pg.QueryResultRow = { id: number }>(
  sql: string,
  values: ReadonlyArray<unknown> = [],
): Promise<T> => (await pool.query<T>(sql, [...values])).rows[0]!;

/** Adds a row, its columns as the keys of `row`, and gives its `key`. */
export const insert = async <T = number>(table: string, row: object, key = "id"): Promise<T> => {
  const columns = Object.keys(row);
  const places = columns.map((_, i) => `$${i + 1}`).join();
  const made = await one<Record<string, T>>(
    `INSERT INTO ${table} (${columns.join()}) VALUES (${places}) RETURNING ${key}`,
    Object.values(row),
  );
  return made[key]!;
};

export const newCustomer = (columns: object = {}) =>
  insert<string>("customers", { code: zz(), name: "ZZ MCP Customer", ...columns }, "code");
export const newSupplier = (columns: object = {}) =>
  insert<string>("suppliers", { code: zz(), name: "ZZ MCP Supplier", ...columns }, "code");

/** The next document number of a series, as the backend draws it. */
export const nextNo = async (series: "sales_order" | "job" | "purchase") =>
  (await one<{ no: number }>("SELECT next_number($1) AS no", [series])).no;

/** A customer's approved item, a 12 × 10 × 8 box, and the finished part made to it. */
export const newItem = async (customerCode: string, version: object = {}) => {
  const specNo = `ZZS${zz().slice(3)}`;
  const specId = await insert("specs", { item_no: specNo, customer_code: customerCode });
  const versionId = await insert("spec_versions", {
    spec_id: specId,
    version_no: 1,
    status: "approved",
    description: "ZZ MCP box",
    length_16ths: 192,
    width_16ths: 160,
    depth_16ths: 128,
    blank_width_16ths: 293,
    blank_length_16ths: 736,
    ...version,
  });
  const partId = await insert("parts", {
    part_no: zz(),
    kind: "finished",
    description: "ZZ MCP box",
    spec_version_id: versionId,
    customer_code: customerCode,
  });
  return { specNo, versionId, partId };
};

/** A grade of board no other test has. */
export const newGrade = async () => {
  const grade = `ZZG${zz().slice(3)}`;
  const materialId = await insert("materials", { grade, description: "ZZ MCP board" });
  return { grade, materialId };
};

/**
 * A machine with two crew, 1,000 an hour and 30 minutes' set-up. Its code is at most six
 * characters, so "ZZ" and four random ones sometimes land on one already there: draw again.
 */
export const newMachine = async (): Promise<string> => {
  const code = `ZZ${zz().slice(4, 8)}`;
  const added = await pool.query(
    `INSERT INTO machines (code, description, operators, run_speed, setup_minutes)
     VALUES ($1, 'ZZ MCP machine', 2, 1000, 30) ON CONFLICT (code) DO NOTHING`,
    [code],
  );
  return added.rowCount === 0 ? newMachine() : code;
};
