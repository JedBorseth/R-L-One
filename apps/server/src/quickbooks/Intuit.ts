import type { QuickBooksCompany, QuickBooksEnvironment } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { QuickBooksAppKeys } from "./QuickBooksApp.ts";

/** Intuit's sign-in and token addresses (the same for sandbox and production). */
export const INTUIT_AUTHORIZE_URL = "https://appcenter.intuit.com/connect/oauth2";
export const INTUIT_TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
export const INTUIT_REVOKE_URL = "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";
/** The one scope RL One asks for: the books, not payments or payroll. */
export const QUICKBOOKS_SCOPE = "com.intuit.quickbooks.accounting";
/** The QuickBooks API version RL One is written against. */
const MINOR_VERSION = "75";

export const apiBaseUrl = (environment: QuickBooksEnvironment) =>
  environment === "production"
    ? "https://quickbooks.api.intuit.com"
    : "https://sandbox-quickbooks.api.intuit.com";

/** A fresh pair of tokens from Intuit. */
export interface IntuitTokens {
  readonly accessToken: string;
  readonly accessTokenExpiresAt: Date;
  readonly refreshToken: string;
  readonly refreshTokenExpiresAt: Date;
}

/**
 * Intuit refused or could not be reached. `revoked` means the connection is gone for good
 * (the refresh token was refused, or the company disconnected the app): connect again.
 */
export class IntuitError extends Schema.TaggedError<IntuitError>()("IntuitError", {
  message: Schema.String,
  revoked: Schema.Boolean,
}) {}

const TokenResponse = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  /** Seconds: an hour. */
  expires_in: Schema.Number,
  /** Seconds: up to 100 days. */
  x_refresh_token_expires_in: Schema.Number,
});

const CompanyInfoResponse = Schema.Struct({
  CompanyInfo: Schema.Struct({
    CompanyName: Schema.String,
    Country: Schema.optionalKey(Schema.String),
  }),
});

const PreferencesResponse = Schema.Struct({
  Preferences: Schema.Struct({
    CurrencyPrefs: Schema.optionalKey(
      Schema.Struct({
        MultiCurrencyEnabled: Schema.optionalKey(Schema.Boolean),
        HomeCurrency: Schema.optionalKey(Schema.Struct({ value: Schema.String })),
      }),
    ),
  }),
});

const CountResponse = Schema.Struct({
  QueryResponse: Schema.Struct({ totalCount: Schema.optionalKey(Schema.Number) }),
});

const TaxCodeResponse = Schema.Struct({
  QueryResponse: Schema.Struct({
    TaxCode: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          Id: Schema.String,
          Name: Schema.String,
          Description: Schema.optionalKey(Schema.String),
          Active: Schema.optionalKey(Schema.Boolean),
        }),
      ),
    ),
  }),
});

/** Where a connection reaches: the company and the access token. */
export interface IntuitSession {
  readonly environment: QuickBooksEnvironment;
  readonly realmId: string;
  readonly accessToken: string;
}

/** Intuit's OAuth endpoints and the few QuickBooks reads the connect screen needs. */
export class Intuit extends Context.Service<Intuit>()("rl-one/quickbooks/Intuit", {
  make: Effect.gen(function* () {
    const client = (yield* HttpClient.HttpClient).pipe(
      HttpClient.mapRequest(HttpClientRequest.acceptJson),
    );

    /** What to fail with when `what` went wrong; connecting again wouldn't help. */
    const failed = (what: string) => (error: { readonly message: string }) =>
      new IntuitError({ message: `${what}: ${error.message}`, revoked: false });

    /** Sends `request`; a non-2xx answer becomes an `IntuitError` with Intuit's reason. */
    const send = <A, I>(
      what: string,
      request: HttpClientRequest.HttpClientRequest,
      schema: Schema.Codec<A, I>,
    ) =>
      Effect.gen(function* () {
        const response = yield* client
          .execute(request)
          .pipe(
            Effect.timeout("20 seconds"),
            Effect.mapError(failed(`Couldn't reach QuickBooks to ${what}`)),
          );
        if (response.status < 200 || response.status >= 300) {
          const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
          const reason = body.match(
            /"(?:error_description|error|Message|Detail)"\s*:\s*"([^"]+)"/,
          )?.[1];
          return yield* new IntuitError({
            message: `QuickBooks refused to ${what} (${response.status}${reason ? `: ${reason}` : ""})`,
            revoked: body.includes("invalid_grant") || response.status === 401,
          });
        }
        return yield* HttpClientResponse.schemaBodyJson(schema)(response).pipe(
          Effect.mapError(failed(`QuickBooks's answer to ${what} wasn't what RL One expected`)),
        );
      });

    const tokens = (what: string, keys: QuickBooksAppKeys, params: Record<string, string>) =>
      send(
        what,
        HttpClientRequest.post(INTUIT_TOKEN_URL).pipe(
          HttpClientRequest.basicAuth(keys.clientId, keys.clientSecret),
          HttpClientRequest.bodyUrlParams(params),
        ),
        TokenResponse,
      ).pipe(
        Effect.map((t): IntuitTokens => {
          const now = Date.now();
          return {
            accessToken: t.access_token,
            accessTokenExpiresAt: new Date(now + t.expires_in * 1000),
            refreshToken: t.refresh_token,
            refreshTokenExpiresAt: new Date(now + t.x_refresh_token_expires_in * 1000),
          };
        }),
      );

    const api = (session: IntuitSession, path: string, params: Record<string, string> = {}) =>
      HttpClientRequest.get(
        `${apiBaseUrl(session.environment)}/v3/company/${encodeURIComponent(session.realmId)}${path}`,
      ).pipe(
        HttpClientRequest.bearerToken(session.accessToken),
        HttpClientRequest.setUrlParams({ ...params, minorversion: MINOR_VERSION }),
      );

    const query = <A, I>(
      what: string,
      session: IntuitSession,
      statement: string,
      schema: Schema.Codec<A, I>,
    ) => send(what, api(session, "/query", { query: statement }), schema);

    return {
      /** Trades the code Intuit sent back to the callback for tokens. */
      exchangeCode: (keys: QuickBooksAppKeys, code: string, redirectUri: string) =>
        tokens("finish connecting", keys, {
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
        }),
      /** Renews the tokens. Intuit may hand back a new refresh token: keep whichever it sends. */
      refresh: (keys: QuickBooksAppKeys, refreshToken: string) =>
        tokens("renew the connection", keys, {
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
      /** Tells Intuit to drop the connection. */
      revoke: (keys: QuickBooksAppKeys, token: string) =>
        send(
          "disconnect",
          HttpClientRequest.post(INTUIT_REVOKE_URL).pipe(
            HttpClientRequest.basicAuth(keys.clientId, keys.clientSecret),
            HttpClientRequest.bodyJsonUnsafe({ token }),
          ),
          Schema.Unknown,
        ).pipe(Effect.asVoid),
      company: (session: IntuitSession) =>
        Effect.all(
          [
            send(
              "read the company",
              api(session, `/companyinfo/${encodeURIComponent(session.realmId)}`),
              CompanyInfoResponse,
            ),
            send("read the company's settings", api(session, "/preferences"), PreferencesResponse),
          ],
          { concurrency: 2 },
        ).pipe(
          Effect.map(
            ([info, prefs]): QuickBooksCompany => ({
              realmId: session.realmId,
              name: info.CompanyInfo.CompanyName,
              country: info.CompanyInfo.Country ?? null,
              homeCurrency: prefs.Preferences.CurrencyPrefs?.HomeCurrency?.value ?? null,
              multiCurrency: prefs.Preferences.CurrencyPrefs?.MultiCurrencyEnabled ?? false,
            }),
          ),
        ),
      customerCount: (session: IntuitSession) =>
        query("count customers", session, "select count(*) from Customer", CountResponse).pipe(
          Effect.map((r) => r.QueryResponse.totalCount ?? 0),
        ),
      taxCodes: (session: IntuitSession) =>
        query(
          "read tax codes",
          session,
          "select * from TaxCode maxresults 1000",
          TaxCodeResponse,
        ).pipe(
          Effect.map((r) =>
            (r.QueryResponse.TaxCode ?? []).map((t) => ({
              id: t.Id,
              name: t.Name,
              description: t.Description ?? "",
              active: t.Active ?? true,
            })),
          ),
        ),
    };
  }),
}) {
  /** Over any `HttpClient`. */
  static readonly layer = Layer.effect(Intuit, Intuit.make);

  /** Over the runtime's `fetch` (Workers and Node alike). */
  static readonly layerLive = Intuit.layer.pipe(Layer.provide(FetchHttpClient.layer));
}

/** Intuit's approval page for `state`, sending the browser back to `redirectUri`. */
export const authorizeUrl = (keys: QuickBooksAppKeys, state: string, redirectUri: string) => {
  const url = new URL(INTUIT_AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: keys.clientId,
    response_type: "code",
    scope: QUICKBOOKS_SCOPE,
    redirect_uri: redirectUri,
    state,
  }).toString();
  return url.toString();
};
