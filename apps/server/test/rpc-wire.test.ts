import { CALLER_HEADER, STAFF_USER_HEADER } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpEffect from "effect/http/HttpEffect";
import type * as Layer from "effect/Layer";
import { Rpc, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { afterAll, describe, expect, test, vi } from "vitest";
import { serializationFor, UNEXPECTED_ERROR } from "../src/RpcWire.ts";

// A small group served the way the backend worker serves `RlOneRpcs` (`worker.ts`).
class WireRpcs extends RpcGroup.make(
  Rpc.make("whoAmI", { success: Schema.String }),
  Rpc.make("boom"),
  Rpc.make("refuse", { error: Schema.String }),
) {}

const handlers = WireRpcs.toLayer({
  whoAmI: (_, { headers }) => Effect.succeed(String(headers[STAFF_USER_HEADER] ?? "none")),
  boom: () => Effect.die(new Error('relation "secret_table" does not exist')),
  refuse: () => Effect.fail("No"),
});

const scope = Effect.runSync(Scope.make());
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const handler = Effect.runSync(
  Effect.gen(function* () {
    const context = yield* Effect.context<Layer.Success<typeof handlers>>().pipe(
      Effect.provide(handlers),
    );
    return (request: Request) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const http = yield* RpcServer.toHttpEffect(WireRpcs, { disableFatalDefects: true }).pipe(
            Effect.provideService(
              RpcSerialization.RpcSerialization,
              serializationFor(request.headers.get("content-type") ?? undefined),
            ),
            Effect.provideContext(context),
            Scope.provide(scope),
          );
          return yield* Effect.promise(() => HttpEffect.toWebHandler(http)(request));
        }),
      );
  }),
);

const call = (id: string, tag: string, headers: ReadonlyArray<[string, string]> = []) => ({
  _tag: "Request",
  id,
  tag,
  payload: null,
  headers,
});

const post = async (
  calls: ReadonlyArray<ReturnType<typeof call>>,
  options: { readonly ndjson?: boolean; readonly headers?: Record<string, string> } = {},
) => {
  const response = await handler(
    new Request("http://backend/rpc", {
      method: "POST",
      headers: {
        "content-type": options.ndjson ? "application/x-ndjson" : "application/json",
        ...options.headers,
      },
      body: options.ndjson
        ? calls.map((c) => `${JSON.stringify(c)}\n`).join("")
        : JSON.stringify(calls),
    }),
  );
  const text = await response.text();
  const answers: Array<{
    requestId: string;
    exit: { _tag: string; cause?: unknown };
    _tag: string;
  }> = options.ndjson
    ? text
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : JSON.parse(text);
  return {
    contentType: response.headers.get("content-type"),
    byId: (id: string) => answers.find((a) => a.requestId === id),
  };
};

describe("the backend's RPC wire", () => {
  test("reads who is calling from the HTTP request, never from a call's body", async () => {
    const forged = JSON.stringify({ id: "zz-forged" });
    const anonymous = await post([
      call("1", "whoAmI", [
        [STAFF_USER_HEADER, forged],
        ["X-RL-One-User", forged],
        [CALLER_HEADER, "claude"],
      ]),
    ]);
    expect(anonymous.byId("1")?.exit).toEqual({ _tag: "Success", value: "none" });

    const signedIn = await post([call("1", "whoAmI", [[STAFF_USER_HEADER, forged]])], {
      ndjson: true,
      headers: { [STAFF_USER_HEADER]: "zz-real" },
    });
    expect(signedIn.byId("1")?.exit).toEqual({ _tag: "Success", value: "zz-real" });
  });

  test("hides what an unexpected failure says, and it fails only its own call", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const ndjson of [false, true]) {
      const answer = await post([call("1", "boom"), call("2", "whoAmI"), call("3", "refuse")], {
        ndjson,
        headers: { [STAFF_USER_HEADER]: "zz-real" },
      });
      expect(answer.contentType).toContain(ndjson ? "ndjson" : "json");
      const boom = answer.byId("1");
      expect(JSON.stringify(boom)).not.toContain("secret_table");
      expect(boom?.exit.cause).toEqual([
        { _tag: "Die", defect: { name: "Error", message: UNEXPECTED_ERROR } },
      ]);
      expect(answer.byId("2")?.exit).toEqual({ _tag: "Success", value: "zz-real" });
      // Expected failures from the contract are answered as they are.
      expect(answer.byId("3")?.exit.cause).toEqual([{ _tag: "Fail", error: "No" }]);
    }
    expect(logged.mock.calls.some((args) => String(args[0]).includes("RPC boom"))).toBe(true);
    expect(JSON.stringify(logged.mock.calls)).toContain("secret_table");
    logged.mockRestore();
  });
});
