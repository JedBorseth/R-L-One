import {
  type CurrentUser,
  QUICKBOOKS_CALLBACK_PATH,
  type QuickBooksCheck,
  QuickBooksCompany,
  QuickBooksEnvironment,
  type QuickBooksStatus,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import {
  authorizeUrl,
  Intuit,
  IntuitError,
  type IntuitSession,
  type IntuitTokens,
} from "./Intuit.ts";
import { QuickBooksApp, type QuickBooksAppKeys } from "./QuickBooksApp.ts";
import { decryptToken, encryptToken } from "./TokenCipher.ts";

/** How long an approval started on Setup > QuickBooks stays open. */
const STATE_MINUTES = 15;
/** An access token this close to its end is renewed first rather than used. */
const ACCESS_TOKEN_MARGIN_MS = 5 * 60_000;

const NOT_SET_UP =
  "QuickBooks isn't set up on this site yet: its Intuit app keys are missing (docs/quickbooks.md).";
const NOT_CONNECTED = "QuickBooks isn't connected. An admin connects it on Setup > QuickBooks.";
const RECONNECT =
  "QuickBooks no longer accepts RL One's connection. An admin needs to connect it again on Setup > QuickBooks.";

const ConnectionRow = Schema.Struct({
  realmId: Schema.String,
  environment: QuickBooksEnvironment,
  company: QuickBooksCompany,
  accessToken: Schema.String,
  accessTokenExpiresAt: Schema.Date,
  refreshToken: Schema.String,
  refreshTokenExpiresAt: Schema.Date,
  connectedAt: Schema.Date,
  connectedBy: Schema.NullOr(Schema.String),
  lastUsedAt: Schema.NullOr(Schema.Date),
  lastError: Schema.NullOr(Schema.String),
});
type ConnectionRow = typeof ConnectionRow.Type;
const decodeConnection = Schema.decodeUnknownEffect(Schema.Array(ConnectionRow));

const StateRow = Schema.Struct({ redirectUri: Schema.String });
const decodeState = Schema.decodeUnknownEffect(Schema.Array(StateRow));

const SELECT_CONNECTION = `
  SELECT c.realm_id AS "realmId", c.environment, c.company,
         c.access_token AS "accessToken", c.access_token_expires_at AS "accessTokenExpiresAt",
         c.refresh_token AS "refreshToken", c.refresh_token_expires_at AS "refreshTokenExpiresAt",
         c.connected_at AS "connectedAt", COALESCE(u.name, u.email) AS "connectedBy",
         c.last_used_at AS "lastUsedAt", c.last_error AS "lastError"
  FROM quickbooks_connection c LEFT JOIN auth_user u ON u.id = c.connected_by`;

const randomState = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");

/** What Intuit sent back to `/quickbooks/callback`. */
export interface QuickBooksCallback {
  readonly code: string;
  readonly state: string;
  readonly realmId: string;
}

/**
 * The QuickBooks Online connection (`quickbooks_connection`, docs/quickbooks.md): connecting
 * through Intuit's approval page, keeping the tokens fresh, and reaching the company with them.
 */
export class QuickBooksRepo extends Context.Service<
  QuickBooksRepo,
  {
    readonly status: Effect.Effect<QuickBooksStatus>;
    /** Opens an approval for the signed-in admin; the browser goes to the address returned. */
    readonly start: (origin: string) => Effect.Effect<string, ValidationFailed, CurrentUser>;
    /** Finishes the approval Intuit sent back, replacing any connection there was. */
    readonly complete: (
      callback: QuickBooksCallback,
    ) => Effect.Effect<void, ValidationFailed, CurrentUser>;
    /** Reads the company, its customers and tax codes now, renewing the tokens if they need it. */
    readonly check: Effect.Effect<QuickBooksCheck, ValidationFailed>;
    /** Drops the connection here and at Intuit. */
    readonly disconnect: Effect.Effect<void>;
    /**
     * Renews the tokens whatever their age, so the connection never reaches Intuit's 100 days
     * unused (the backend's daily job). Does nothing when not connected; a failure is kept in
     * `last_error` and logged.
     */
    readonly keepAlive: Effect.Effect<void>;
  }
>()("rl-one/quickbooks/QuickBooksRepo") {
  static readonly layer = Layer.effect(
    QuickBooksRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const intuit = yield* Intuit;

      const appKeys = Effect.gen(function* () {
        return (yield* QuickBooksApp).keys;
      });
      const requireKeys = Effect.gen(function* () {
        const keys = yield* appKeys;
        if (keys === null) return yield* new ValidationFailed({ message: NOT_SET_UP });
        return keys;
      });

      const connection = (lock: boolean) =>
        sql`${sql.literal(SELECT_CONNECTION)} ${sql.literal(lock ? "FOR UPDATE OF c" : "")}`.pipe(
          Effect.flatMap(decodeConnection),
          Effect.map((rows) => rows[0] ?? null),
          Effect.orDie,
        );

      const recordError = (message: string | null) =>
        sql`
          UPDATE quickbooks_connection SET last_error = ${message}, updated_at = now()
        `.pipe(Effect.orDie);

      const saveTokens = (keys: QuickBooksAppKeys, tokens: IntuitTokens) =>
        Effect.gen(function* () {
          const access = yield* encryptToken(keys.clientSecret, tokens.accessToken);
          const refresh = yield* encryptToken(keys.clientSecret, tokens.refreshToken);
          yield* sql`
            UPDATE quickbooks_connection
            SET access_token = ${access}, access_token_expires_at = ${tokens.accessTokenExpiresAt},
                refresh_token = ${refresh},
                refresh_token_expires_at = ${tokens.refreshTokenExpiresAt},
                last_used_at = now(), last_error = NULL, updated_at = now()
          `.pipe(Effect.orDie);
        });

      /**
       * A usable access token: the saved one while it has time left, else renewed first. The
       * row is locked while renewing, so two calls never both spend the same refresh token.
       * A refusal is kept in `last_error` (after the transaction, so it is not rolled back).
       */
      const session = (keys: QuickBooksAppKeys, force: boolean) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const row = yield* connection(true);
              if (row === null) return yield* new ValidationFailed({ message: NOT_CONNECTED });
              const base = { environment: row.environment, realmId: row.realmId };
              if (
                !force &&
                row.accessTokenExpiresAt.getTime() - Date.now() > ACCESS_TOKEN_MARGIN_MS
              ) {
                const accessToken = yield* decryptToken(keys.clientSecret, row.accessToken);
                if (accessToken !== null) return { ...base, accessToken } satisfies IntuitSession;
              }
              const refreshToken = yield* decryptToken(keys.clientSecret, row.refreshToken);
              if (refreshToken === null) {
                return yield* new IntuitError({
                  message:
                    "RL One can't read its saved QuickBooks connection: the Intuit app keys have changed since it was made. Connect again.",
                  revoked: true,
                });
              }
              const tokens = yield* intuit.refresh(keys, refreshToken);
              yield* saveTokens(keys, tokens);
              return { ...base, accessToken: tokens.accessToken } satisfies IntuitSession;
            }),
          )
          .pipe(
            Effect.catchTag("SqlError", Effect.die),
            Effect.catchTag("IntuitError", (error) =>
              recordError(error.revoked ? `${RECONNECT} (${error.message})` : error.message).pipe(
                Effect.andThen(
                  Effect.fail(
                    new ValidationFailed({ message: error.revoked ? RECONNECT : error.message }),
                  ),
                ),
              ),
            ),
          );

      const status = Effect.gen(function* () {
        const keys = yield* appKeys;
        const row = yield* connection(false);
        return {
          configured: keys !== null,
          environment: keys?.environment ?? null,
          connection:
            row === null
              ? null
              : {
                  company: row.company,
                  environment: row.environment,
                  connectedAt: row.connectedAt,
                  connectedBy: row.connectedBy,
                  expiresAt: row.refreshTokenExpiresAt,
                  lastUsedAt: row.lastUsedAt,
                  lastError: row.lastError,
                },
        } satisfies QuickBooksStatus;
      }).pipe(Effect.withSpan("QuickBooksRepo.status"));

      const start = Effect.fn("QuickBooksRepo.start")(function* (origin: string) {
        const keys = yield* requireKeys;
        const by = yield* actorId;
        const state = randomState();
        const redirectUri = `${origin.replace(/\/+$/, "")}${QUICKBOOKS_CALLBACK_PATH}`;
        yield* sql`
          DELETE FROM quickbooks_oauth_states
          WHERE created_at < now() - make_interval(mins => ${STATE_MINUTES})
        `.pipe(Effect.orDie);
        yield* sql`
          INSERT INTO quickbooks_oauth_states (state, redirect_uri, created_by)
          VALUES (${state}, ${redirectUri}, ${by})
        `.pipe(Effect.orDie);
        return authorizeUrl(keys, state, redirectUri);
      });

      const complete = Effect.fn("QuickBooksRepo.complete")(function* (
        callback: QuickBooksCallback,
      ) {
        const keys = yield* requireKeys;
        const by = yield* actorId;
        const [opened] = yield* sql`
          DELETE FROM quickbooks_oauth_states
          WHERE state = ${callback.state} AND created_by = ${by}
            AND created_at >= now() - make_interval(mins => ${STATE_MINUTES})
          RETURNING redirect_uri AS "redirectUri"
        `.pipe(Effect.flatMap(decodeState), Effect.orDie);
        if (opened === undefined) {
          return yield* new ValidationFailed({
            message:
              "That QuickBooks approval has expired or was started by someone else. Press Connect again.",
          });
        }
        const failed = (error: IntuitError) => new ValidationFailed({ message: error.message });
        const tokens = yield* intuit
          .exchangeCode(keys, callback.code, opened.redirectUri)
          .pipe(Effect.mapError(failed));
        const company = yield* intuit
          .company({
            environment: keys.environment,
            realmId: callback.realmId,
            accessToken: tokens.accessToken,
          })
          .pipe(Effect.mapError(failed));
        const access = yield* encryptToken(keys.clientSecret, tokens.accessToken);
        const refresh = yield* encryptToken(keys.clientSecret, tokens.refreshToken);
        yield* sql`
          INSERT INTO quickbooks_connection (id, realm_id, environment, company, access_token,
                                             access_token_expires_at, refresh_token,
                                             refresh_token_expires_at, connected_at, connected_by,
                                             last_used_at, last_error, updated_at)
          VALUES (true, ${callback.realmId}, ${keys.environment}, ${JSON.stringify(company)}::jsonb,
                  ${access}, ${tokens.accessTokenExpiresAt}, ${refresh},
                  ${tokens.refreshTokenExpiresAt}, now(), ${by}, now(), NULL, now())
          ON CONFLICT (id) DO UPDATE SET
            realm_id = excluded.realm_id, environment = excluded.environment,
            company = excluded.company, access_token = excluded.access_token,
            access_token_expires_at = excluded.access_token_expires_at,
            refresh_token = excluded.refresh_token,
            refresh_token_expires_at = excluded.refresh_token_expires_at,
            connected_at = excluded.connected_at, connected_by = excluded.connected_by,
            last_used_at = excluded.last_used_at, last_error = NULL, updated_at = now()
        `.pipe(Effect.orDie);
        yield* Effect.logInfo(`QuickBooks company ${company.name} (${keys.environment}) connected`);
      });

      const check = Effect.gen(function* () {
        const keys = yield* requireKeys;
        const current = yield* session(keys, false);
        const read = Effect.all(
          [intuit.company(current), intuit.customerCount(current), intuit.taxCodes(current)],
          { concurrency: 3 },
        );
        const [company, customerCount, taxCodes] = yield* read.pipe(
          Effect.catchTag("IntuitError", (error) =>
            recordError(error.message).pipe(
              Effect.andThen(Effect.fail(new ValidationFailed({ message: error.message }))),
            ),
          ),
        );
        yield* sql`
          UPDATE quickbooks_connection
          SET company = ${JSON.stringify(company)}::jsonb, last_used_at = now(), last_error = NULL,
              updated_at = now()
        `.pipe(Effect.orDie);
        return {
          company,
          customerCount,
          taxCodes,
          checkedAt: new Date(),
        } satisfies QuickBooksCheck;
      }).pipe(Effect.withSpan("QuickBooksRepo.check"));

      const disconnect = Effect.gen(function* () {
        const row = yield* connection(false);
        if (row === null) return;
        const keys = yield* appKeys;
        if (keys !== null) {
          const token = yield* decryptToken(keys.clientSecret, row.refreshToken);
          if (token !== null) {
            // Intuit may already have dropped it; the connection is forgotten here either way.
            yield* intuit
              .revoke(keys, token)
              .pipe(
                Effect.catchTag("IntuitError", (error) =>
                  Effect.logWarning(
                    `QuickBooks disconnect not confirmed by Intuit: ${error.message}`,
                  ),
                ),
              );
          }
        }
        yield* sql`DELETE FROM quickbooks_connection`.pipe(Effect.orDie);
        yield* Effect.logInfo(`QuickBooks company ${row.company.name} disconnected`);
      }).pipe(Effect.withSpan("QuickBooksRepo.disconnect"));

      const keepAlive = Effect.gen(function* () {
        const keys = yield* appKeys;
        if (keys === null || (yield* connection(false)) === null) return;
        yield* session(keys, true).pipe(
          Effect.catchTag("ValidationFailed", (error) =>
            Effect.logWarning(`QuickBooks connection not renewed: ${error.message}`),
          ),
        );
      }).pipe(Effect.withSpan("QuickBooksRepo.keepAlive"));

      return QuickBooksRepo.of({ status, start, complete, check, disconnect, keepAlive });
    }),
  );

  /** Over the live Intuit. */
  static readonly layerLive = QuickBooksRepo.layer.pipe(Layer.provide(Intuit.layerLive));
}
