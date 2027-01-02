import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { ValidationFailed } from "./Common.ts";

/**
 * RL Packaging's QuickBooks Online company (docs/quickbooks.md). An admin connects it on Setup >
 * QuickBooks: Intuit asks them to approve and sends them back to `/quickbooks/callback`. RL One
 * then keeps the connection alive itself.
 */

/** Below the site's origin. */
export const QUICKBOOKS_CALLBACK_PATH = "/quickbooks/callback";

/** `sandbox` is Intuit's developer company; `production`, the real books. */
export const QuickBooksEnvironment = Schema.Literals(["sandbox", "production"]);
export type QuickBooksEnvironment = typeof QuickBooksEnvironment.Type;

/** As last read from QuickBooks. */
export const QuickBooksCompany = Schema.Struct({
  /** Intuit's id for the company ("realm"). */
  realmId: Schema.String,
  name: Schema.String,
  /** "CA". */
  country: Schema.NullOr(Schema.String),
  homeCurrency: Schema.NullOr(Schema.String),
  multiCurrency: Schema.Boolean,
});
export type QuickBooksCompany = typeof QuickBooksCompany.Type;

/** A sales tax code set up in QuickBooks. */
export const QuickBooksTaxCode = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  active: Schema.Boolean,
});

export const QuickBooksStatus = Schema.Struct({
  /** False until the app's keys are set on this deploy (docs/quickbooks.md, "Keys"). */
  configured: Schema.Boolean,
  /** Which the keys reach. Null when not configured. */
  environment: Schema.NullOr(QuickBooksEnvironment),
  connection: Schema.NullOr(
    Schema.Struct({
      company: QuickBooksCompany,
      environment: QuickBooksEnvironment,
      connectedAt: Schema.Date,
      connectedBy: Schema.NullOr(Schema.String),
      /**
       * When RL One must next renew the connection by. Intuit drops one left unused for 100 days;
       * RL One renews it every day, so this only nears while that fails.
       */
      expiresAt: Schema.Date,
      lastUsedAt: Schema.NullOr(Schema.Date),
      /** Why the last renewal or call failed, until one works again. */
      lastError: Schema.NullOr(Schema.String),
    }),
  ),
});
export type QuickBooksStatus = typeof QuickBooksStatus.Type;

/** Read live: proof the connection works. */
export const QuickBooksCheck = Schema.Struct({
  company: QuickBooksCompany,
  customerCount: Schema.Int,
  taxCodes: Schema.Array(QuickBooksTaxCode),
  checkedAt: Schema.Date,
});
export type QuickBooksCheck = typeof QuickBooksCheck.Type;

export class QuickBooksRpcs extends RpcGroup.make(
  Rpc.make("getQuickBooksStatus", { success: QuickBooksStatus }),
  /** Intuit's approval page, for the browser to go to. */
  Rpc.make("startQuickBooksConnection", {
    payload: {
      /**
       * The site's own origin, as the browser sees it. Intuit only sends people back to an address
       * registered on the app, so a wrong one fails there.
       */
      origin: Schema.String.check(Schema.isPattern(/^https?:\/\/[^/?#]+$/)),
    },
    success: Schema.Struct({ url: Schema.String }),
    error: ValidationFailed,
  }),
  Rpc.make("checkQuickBooksConnection", {
    success: QuickBooksCheck,
    error: ValidationFailed,
  }),
  /** Tells Intuit to drop RL One's access as well. */
  Rpc.make("disconnectQuickBooks", { success: QuickBooksStatus }),
).middleware(Authentication) {}
