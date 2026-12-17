import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { ValidationFailed } from "./Common.ts";

/**
 * The link between RL One and RL Packaging's QuickBooks Online company (docs/quickbooks.md).
 * An admin connects it on Setup > QuickBooks: RL One sends them to Intuit to approve, and
 * Intuit sends them back to `/quickbooks/callback`. RL One then keeps the connection alive
 * itself. What is sent over it (invoices, customers) and read back (balances) comes later.
 */

/** Where the browser comes back to after approving on Intuit's page, below the site's origin. */
export const QUICKBOOKS_CALLBACK_PATH = "/quickbooks/callback";

/** Intuit's two kinds of company: the developer sandbox, or the real books. */
export const QuickBooksEnvironment = Schema.Literals(["sandbox", "production"]);
export type QuickBooksEnvironment = typeof QuickBooksEnvironment.Type;

/** The connected company, as RL One last read it from QuickBooks. */
export const QuickBooksCompany = Schema.Struct({
  /** Intuit's id for the company ("realm"). */
  realmId: Schema.String,
  name: Schema.String,
  /** The country QuickBooks is set up for, "CA". */
  country: Schema.NullOr(Schema.String),
  homeCurrency: Schema.NullOr(Schema.String),
  multiCurrency: Schema.Boolean,
});
export type QuickBooksCompany = typeof QuickBooksCompany.Type;

/** A sales tax code set up in QuickBooks, which invoice lines will need to name. */
export const QuickBooksTaxCode = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  active: Schema.Boolean,
});
export type QuickBooksTaxCode = typeof QuickBooksTaxCode.Type;

export const QuickBooksStatus = Schema.Struct({
  /** False until the app's keys are set on this deploy (docs/quickbooks.md, "Keys"). */
  configured: Schema.Boolean,
  /** Which kind of company the keys reach. Null when not configured. */
  environment: Schema.NullOr(QuickBooksEnvironment),
  /** Null when no company is connected. */
  connection: Schema.NullOr(
    Schema.Struct({
      company: QuickBooksCompany,
      environment: QuickBooksEnvironment,
      connectedAt: Schema.Date,
      connectedBy: Schema.NullOr(Schema.String),
      /**
       * When RL One must next use or renew the connection by. Intuit drops one left unused
       * for 100 days; RL One renews it every day, so this only nears while that fails.
       */
      expiresAt: Schema.Date,
      /** When RL One last reached QuickBooks with it. */
      lastUsedAt: Schema.NullOr(Schema.Date),
      /** Why the last renewal or call failed, until one works again. */
      lastError: Schema.NullOr(Schema.String),
    }),
  ),
});
export type QuickBooksStatus = typeof QuickBooksStatus.Type;

/** What the connected company holds, read live: proof the connection works. */
export const QuickBooksCheck = Schema.Struct({
  company: QuickBooksCompany,
  customerCount: Schema.Int,
  taxCodes: Schema.Array(QuickBooksTaxCode),
  checkedAt: Schema.Date,
});
export type QuickBooksCheck = typeof QuickBooksCheck.Type;

export const StartQuickBooksConnectionPayload = Schema.Struct({
  /**
   * The site's own origin ("https://rl-one.example"), as the browser sees it. Intuit only
   * sends people back to an address registered on the app, so a wrong one fails there.
   */
  origin: Schema.String.check(Schema.isPattern(/^https?:\/\/[^/?#]+$/)),
});
export type StartQuickBooksConnectionPayload = typeof StartQuickBooksConnectionPayload.Type;

export class QuickBooksRpcs extends RpcGroup.make(
  Rpc.make("getQuickBooksStatus", { success: QuickBooksStatus }),
  /** The address of Intuit's approval page, for the browser to go to. */
  Rpc.make("startQuickBooksConnection", {
    payload: StartQuickBooksConnectionPayload,
    success: Schema.Struct({ url: Schema.String }),
    error: ValidationFailed,
  }),
  /** Reads the company, its customer count and its tax codes from QuickBooks now. */
  Rpc.make("checkQuickBooksConnection", {
    success: QuickBooksCheck,
    error: ValidationFailed,
  }),
  /** Tells Intuit to drop RL One's access, and forgets the connection. */
  Rpc.make("disconnectQuickBooks", { success: QuickBooksStatus }),
).middleware(Authentication) {}
