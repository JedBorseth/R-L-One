import { expect, layer } from "@effect/vitest";
import { QuickBooksRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { QuickBooksHandlersOver } from "../src/quickbooks/handlers.ts";
import { INTUIT_REVOKE_URL, INTUIT_TOKEN_URL, Intuit } from "../src/quickbooks/Intuit.ts";
import { QuickBooksApp, type QuickBooksAppKeys } from "../src/quickbooks/QuickBooksApp.ts";
import { QuickBooksRepo } from "../src/quickbooks/QuickBooksRepo.ts";
import { decryptToken, encryptToken } from "../src/quickbooks/TokenCipher.ts";
import { asRoles, rolledBack, testLayer } from "./support.ts";

/**
 * The QuickBooks Online connection (docs/quickbooks.md), against a stand-in for Intuit's
 * servers (a fake `fetch`), so nothing here reaches Intuit. The connection is one row for the
 * whole company, so every test runs rolled back.
 */

const KEYS: QuickBooksAppKeys = {
  clientId: "ZZ-test-client",
  clientSecret: Redacted.make("zz-test-secret"),
  environment: "sandbox",
};
const ORIGIN = "https://rl-one.example";
const REALM = "9130000000000001";

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly authorization: string | null;
  readonly body: string;
}

/** What the stand-in Intuit has been sent, and how it answers. */
const intuit = {
  sent: [] as Array<Sent>,
  issued: 0,
  refuseRefresh: false,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const body = await request.text();
  const url = new URL(request.url);
  intuit.sent.push({
    url: request.url,
    method: request.method,
    authorization: request.headers.get("authorization"),
    body,
  });
  if (request.url === INTUIT_TOKEN_URL) {
    const params = new URLSearchParams(body);
    if (params.get("grant_type") === "refresh_token" && intuit.refuseRefresh) {
      return json({ error: "invalid_grant" }, 400);
    }
    intuit.issued += 1;
    return json({
      access_token: `access-${intuit.issued}`,
      refresh_token: `refresh-${intuit.issued}`,
      token_type: "bearer",
      expires_in: 3600,
      x_refresh_token_expires_in: 8_726_400,
    });
  }
  if (request.url === INTUIT_REVOKE_URL) return new Response(null, { status: 200 });
  if (url.pathname.endsWith(`/companyinfo/${REALM}`)) {
    return json({ CompanyInfo: { CompanyName: "ZZ Test Books", Country: "CA" } });
  }
  if (url.pathname.endsWith("/preferences")) {
    return json({
      Preferences: {
        CurrencyPrefs: { MultiCurrencyEnabled: true, HomeCurrency: { value: "CAD" } },
      },
    });
  }
  if (url.pathname.endsWith("/query")) {
    const statement = url.searchParams.get("query") ?? "";
    return statement.includes("count(*)")
      ? json({ QueryResponse: { totalCount: 42 } })
      : json({
          QueryResponse: {
            TaxCode: [
              { Id: "5", Name: "GST", Description: "GST 5%", Active: true },
              { Id: "7", Name: "Old PST", Active: false },
            ],
          },
        });
  }
  return json({ Fault: { Error: [{ Message: "Not found" }] } }, 404);
}) as typeof globalThis.fetch;

const FakeIntuit = Intuit.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fakeFetch)),
);

const withKeys = Effect.provideService(QuickBooksApp, { keys: KEYS });

const sentTo = (part: string) => intuit.sent.filter((s) => s.url.includes(part));

const reset = () => {
  intuit.sent = [];
  intuit.refuseRefresh = false;
};

/** Starts an approval and answers it as Intuit would, returning the URL it was sent to. */
const connect = Effect.gen(function* () {
  const repo = yield* QuickBooksRepo;
  const url = new URL(yield* repo.start(ORIGIN));
  const state = url.searchParams.get("state") ?? "";
  yield* repo.complete({ code: "zz-code", state, realmId: REALM });
  return url;
});

const Row = Schema.Struct({ accessToken: Schema.String, refreshToken: Schema.String });
const savedTokens = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT access_token AS "accessToken", refresh_token AS "refreshToken"
    FROM quickbooks_connection
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Row))), Effect.orDie);
  return rows[0] ?? null;
});

/** A test that starts with no connection, whatever the database holds. */
const fresh = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  rolledBack(
    Effect.gen(function* () {
      reset();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM quickbooks_connection`;
      return yield* effect;
    }),
  );

layer(
  testLayer(
    QuickBooksHandlersOver.pipe(
      Layer.provideMerge(QuickBooksRepo.layer),
      Layer.provide(FakeIntuit),
    ),
  ),
)("QuickBooks", (it) => {
  it.effect("says it isn't set up until the deploy has the app's keys", () =>
    fresh(
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(QuickBooksRpcs);
        expect(yield* client.getQuickBooksStatus()).toEqual({
          configured: false,
          environment: null,
          connection: null,
        });
        const refused = yield* client
          .startQuickBooksConnection({ origin: ORIGIN })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("ValidationFailed");
        expect(refused.message).toContain("isn't set up");
      }),
    ),
  );

  it.effect("connects through Intuit's approval page and keeps the tokens encrypted", () =>
    fresh(
      Effect.gen(function* () {
        const url = yield* connect;
        expect(`${url.origin}${url.pathname}`).toBe("https://appcenter.intuit.com/connect/oauth2");
        expect(url.searchParams.get("client_id")).toBe(KEYS.clientId);
        expect(url.searchParams.get("scope")).toBe("com.intuit.quickbooks.accounting");
        expect(url.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/quickbooks/callback`);

        // The code is traded with the app's keys and the same redirect address.
        const [exchange] = sentTo(INTUIT_TOKEN_URL);
        expect(exchange?.authorization).toBe(`Basic ${btoa("ZZ-test-client:zz-test-secret")}`);
        const form = new URLSearchParams(exchange?.body);
        expect(form.get("grant_type")).toBe("authorization_code");
        expect(form.get("code")).toBe("zz-code");
        expect(form.get("redirect_uri")).toBe(`${ORIGIN}/quickbooks/callback`);

        const status = yield* (yield* QuickBooksRepo).status;
        expect(status.configured).toBe(true);
        expect(status.connection).toMatchObject({
          environment: "sandbox",
          company: {
            realmId: REALM,
            name: "ZZ Test Books",
            country: "CA",
            homeCurrency: "CAD",
            multiCurrency: true,
          },
          connectedBy: "ZZ Test",
          lastError: null,
        });

        const saved = yield* savedTokens;
        expect(saved?.accessToken).not.toContain("access-");
        expect(saved?.refreshToken).not.toContain("refresh-");
        expect(yield* decryptToken(KEYS.clientSecret, saved?.refreshToken ?? "")).toMatch(
          /^refresh-\d+$/,
        );
      }).pipe(withKeys),
    ),
  );

  it.effect("refuses an approval it didn't start, and uses each one once", () =>
    fresh(
      Effect.gen(function* () {
        const repo = yield* QuickBooksRepo;
        const made = yield* repo
          .complete({ code: "zz-code", state: "not-ours", realmId: REALM })
          .pipe(Effect.flip);
        expect(made.message).toContain("expired");

        const url = new URL(yield* repo.start(ORIGIN));
        const state = url.searchParams.get("state") ?? "";
        yield* repo.complete({ code: "zz-code", state, realmId: REALM });
        const again = yield* repo
          .complete({ code: "zz-code", state, realmId: REALM })
          .pipe(Effect.flip);
        expect(again.message).toContain("expired");
      }).pipe(withKeys),
    ),
  );

  it.effect("checks the company with the saved token, renewing it once it runs out", () =>
    fresh(
      Effect.gen(function* () {
        yield* connect;
        const repo = yield* QuickBooksRepo;
        const sql = yield* SqlClient.SqlClient;

        const check = yield* repo.check;
        expect(check.customerCount).toBe(42);
        expect(check.taxCodes.map((t) => t.name)).toEqual(["GST", "Old PST"]);
        expect(sentTo(INTUIT_TOKEN_URL)).toHaveLength(1);
        const lastIssued = intuit.issued;
        const [read] = sentTo("/query");
        expect(read?.authorization).toBe(`Bearer access-${lastIssued}`);

        yield* sql`UPDATE quickbooks_connection SET access_token_expires_at = now() - interval '1 minute'`;
        intuit.sent = [];
        yield* repo.check;
        const [renewal] = sentTo(INTUIT_TOKEN_URL);
        const form = new URLSearchParams(renewal?.body);
        expect(form.get("grant_type")).toBe("refresh_token");
        expect(form.get("refresh_token")).toBe(`refresh-${lastIssued}`);
        expect(sentTo("/query")[0]?.authorization).toBe(`Bearer access-${lastIssued + 1}`);
        const saved = yield* savedTokens;
        expect(yield* decryptToken(KEYS.clientSecret, saved?.refreshToken ?? "")).toBe(
          `refresh-${lastIssued + 1}`,
        );
      }).pipe(withKeys),
    ),
  );

  it.effect("asks to connect again when Intuit refuses the renewal", () =>
    fresh(
      Effect.gen(function* () {
        yield* connect;
        const repo = yield* QuickBooksRepo;
        intuit.refuseRefresh = true;
        yield* repo.keepAlive;
        const status = yield* repo.status;
        expect(status.connection?.lastError).toContain("connect it again");

        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE quickbooks_connection SET access_token_expires_at = now()`;
        const refused = yield* repo.check.pipe(Effect.flip);
        expect(refused.message).toContain("connect it again");
      }).pipe(withKeys),
    ),
  );

  it.effect("disconnects here and at Intuit", () =>
    fresh(
      Effect.gen(function* () {
        yield* connect;
        const client = yield* RpcTest.makeClient(QuickBooksRpcs);
        const after = yield* client.disconnectQuickBooks();
        expect(after.connection).toBeNull();
        const [revoke] = sentTo(INTUIT_REVOKE_URL);
        expect(JSON.parse(revoke?.body ?? "{}")).toEqual({ token: `refresh-${intuit.issued}` });
      }).pipe(withKeys),
    ),
  );

  it.effect("lets only admins connect or disconnect", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(QuickBooksRpcs);
      const start = yield* client
        .startQuickBooksConnection({ origin: ORIGIN })
        .pipe(asRoles(["accounts"]), Effect.flip);
      expect(start).toMatchObject({ _tag: "Forbidden", permission: "users.manage" });
      const status = yield* client.getQuickBooksStatus().pipe(asRoles(["accounts"]));
      expect(status.configured).toBe(false);
    }),
  );

  it.effect("can't read tokens sealed with other keys", () =>
    Effect.gen(function* () {
      const sealed = yield* encryptToken(KEYS.clientSecret, "zz-token");
      expect(yield* decryptToken(KEYS.clientSecret, sealed)).toBe("zz-token");
      expect(yield* decryptToken(Redacted.make("other"), sealed)).toBeNull();
      expect(yield* decryptToken(KEYS.clientSecret, "plain")).toBeNull();
    }),
  );
});
