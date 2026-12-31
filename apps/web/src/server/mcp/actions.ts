import {
  canCall,
  isSave,
  type Permission,
  permissionNeeded,
  RPC_PERMISSIONS,
  type RpcName,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import apiReference from "../../../../../docs/api-phase-1.md?raw";
import { jsonResult, text } from "./result.ts";
import {
  annotationsFor,
  CONFIRM,
  type CustomTool,
  inputSchema,
  isRpcTool,
  type McpTool,
  make,
  PAGE,
  type RpcTool,
  rpcFor,
  type ToolContext,
} from "./tool.ts";

/*
 * Everything RL One can do that has no tool of its own (docs/mcp.md, "The rest of RL One").
 * A tool for each of its 700-odd RPCs would bury the ones used every day, so Claude looks the
 * rest up here and runs them by name. The backend checks each call as it does any other.
 */

/** Why a change is made on screen and not through Claude. */
const DELETES = "It deletes for good.";
const ACCESS = "It decides who may use RL One, or what it is connected to.";
const SIGN_OFF = "It is a person's sign-off.";
const OUTSIDE = "It reaches a customer or supplier directly.";
const LEDGER = "It is final in the accounts.";
const SWEEPING = "It changes many records at once and can't be undone.";
const EVERYONE = "It reaches everyone at once and can't be taken back.";
const DEVICE = "It belongs to the browser or device in use.";

/**
 * What Claude may not run, with why. Claude also reads emails and files written by people
 * outside RL, who could try to talk it into something, so what can't be put right afterwards
 * stays with a person at a screen. An RPC named `delete…` is always left out (`whyNot`).
 */
const ON_SCREEN_ONLY: { readonly [Name in RpcName]?: string } = {
  mergeCustomers: DELETES,
  archiveOldSpecs: SWEEPING,
  discardTimer: DELETES,

  setStaffRoles: ACCESS,
  setExpectedStaffRoles: ACCESS,
  setStaffDisabled: ACCESS,
  setStaffPreferences: ACCESS,
  setOperatorAccount: ACCESS,
  linkMyOperator: ACCESS,
  updateCompanySettings: ACCESS,
  startQuickBooksConnection: ACCESS,
  disconnectQuickBooks: ACCESS,

  decideQuote: SIGN_OFF,
  takeBackQuoteApproval: SIGN_OFF,
  approveDeliverToPrices: SIGN_OFF,
  decideOrderLinePriceChange: SIGN_OFF,
  createCreditOverride: SIGN_OFF,
  recordOrderPayment: SIGN_OFF,
  removeOrderPayment: SIGN_OFF,
  setCustomerReturnNoCredit: SIGN_OFF,
  settlePalletCollection: SIGN_OFF,
  updateQuotingSettings: "It sets which quotes need a sign-off.",

  emailQuote: OUTSIDE,
  emailProofOfDelivery: OUTSIDE,
  emailInvoices: OUTSIDE,
  emailOrderAcknowledgements: OUTSIDE,
  emailPurchaseOrders: OUTSIDE,
  emailPickupReady: OUTSIDE,
  emailSupplierRequest: OUTSIDE,
  emailPriceIncreaseLetter: OUTSIDE,
  createStatusLink: OUTSIDE,
  replaceStatusLink: OUTSIDE,
  declineCustomerRequest: OUTSIDE,
  recordDelivery: OUTSIDE,

  sendStaffAlert: EVERYONE,

  issueInvoices: LEDGER,
  markInvoicesPosted: LEDGER,
  markPurchaseInvoicesPosted: LEDGER,
  undoInvoicesPosted: LEDGER,
  undoPurchaseInvoicesPosted: LEDGER,
  markInvoicesExported: LEDGER,
  markPurchaseInvoicesExported: LEDGER,
  voidInvoice: LEDGER,
  amendIssuedInvoice: LEDGER,
  createCreditNote: LEDGER,
  createCreditOnAccount: LEDGER,
  createDeposit: LEDGER,
  moveDeposit: LEDGER,
  markInvoicesSent: LEDGER,
  setCreditReplacement: LEDGER,
  creditCustomerReturn: LEDGER,
  createAccountingYear: LEDGER,
  updateAccountingYear: LEDGER,
  createNextAccountingYear: LEDGER,
  closeAccountingPeriod: LEDGER,
  reopenAccountingPeriod: SIGN_OFF,
  setNumberSequence: LEDGER,

  postStocktake: SWEEPING,
  applySpecRecost: SWEEPING,
  applyItemPalletCharge: SWEEPING,

  uploadProofOfDelivery: DEVICE,
  getProofOfDelivery: "readProofOfDelivery shows it.",
  getPastReceipt: DEVICE,
  closeFloorNotice: DEVICE,
  subscribePush: DEVICE,
  unsubscribePush: DEVICE,
  sendTestPush: DEVICE,
  getPushSetup: DEVICE,
  setPageEditing: DEVICE,
  listPageEditors: DEVICE,
  setMyDashboard: DEVICE,
  setCompactView: DEVICE,
};

/** Why `rpc` is left to the screens, or undefined when Claude may run it. */
export const whyNot = (rpc: RpcName): string | undefined =>
  ON_SCREEN_ONLY[rpc] ?? (rpc.startsWith("delete") ? DELETES : undefined);

/** One RPC as the catalogue describes it. */
export interface Action {
  readonly name: RpcName;
  /** Its part of RL One: the heading it is under in the API reference. */
  readonly area: string;
  readonly what: string;
  readonly changes: boolean;
}

const isRpcName = (name: string): name is RpcName => name in RPC_PERMISSIONS;

/** Markdown as plain text: links by their words, code without its ticks. */
const plain = (markdown: string) =>
  markdown.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/`/g, "");

/**
 * Every staff RPC with what docs/api-phase-1.md says of it: its tables name each one, which a
 * server test checks, so an RPC added there is in the catalogue without anything more.
 */
const readReference = (markdown: string): ReadonlyMap<RpcName, Action> => {
  const actions = new Map<RpcName, Action>();
  let area = "";
  for (const line of markdown.split("\n")) {
    if (line.startsWith("### ")) area = plain(line.slice(4).replace(/: `.*$/, ""));
    const row = /^\| (`[^|]*`) \| (.*) \|$/.exec(line);
    if (row === null) continue;
    for (const [, name] of row[1]!.matchAll(/`(\w+)`/g)) {
      if (!isRpcName(name!)) continue;
      actions.set(name, { name, area, what: plain(row[2]!), changes: isSave(name) });
    }
  }
  return actions;
};

let actions: ReadonlyMap<RpcName, Action> | undefined;
/** The catalogue, read when it is first asked for. */
export const allActions = (): ReadonlyMap<RpcName, Action> =>
  (actions ??= readReference(apiReference));

/** Words staff use for what the code calls something else. */
const SAME: Readonly<Record<string, ReadonlyArray<string>>> = {
  bol: ["despatch"],
  shipment: ["despatch"],
  shipping: ["despatch"],
  ship: ["despatch"],
  shipped: ["despatch"],
  item: ["spec"],
  box: ["spec"],
  job: ["works order"],
  po: ["purchase order"],
  grn: ["goods receipt"],
  file: ["attachment"],
  upload: ["attachment"],
  die: ["tooling"],
  plate: ["tooling"],
  note: ["comment", "activity"],
  truck: ["trip"],
  customer: ["account"],
  inventory: ["stock"],
};

/** "createCustomerReturn" as "create customer return". */
const spaced = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

/** The actions that best match the words of `search`, best first. */
const rank = (found: ReadonlyArray<Action>, search: string): ReadonlyArray<Action> => {
  const words = [
    ...new Set(
      search
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 1)
        // "complaints" finds complaint; "address" stays as it is.
        .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)),
    ),
  ];
  if (words.length === 0) return found;
  const score = (action: Action): number => {
    const name = spaced(action.name);
    const rest = `${action.area} ${action.what}`.toLowerCase();
    let total = 0;
    for (const word of words) {
      const forms = [word, ...(SAME[word] ?? [])];
      if (forms.some((form) => name.includes(form))) total += 4;
      else if (forms.some((form) => rest.includes(form))) total += 1;
    }
    return total;
  };
  return found
    .map((action) => ({ action, points: score(action) }))
    .filter(({ points }) => points > 0)
    .sort((a, b) => b.points - a.points || a.action.name.length - b.action.name.length)
    .map(({ action }) => action);
};

/** How many actions a search answers with. */
const FOUND = 25;
/** The most actions given in full in one answer: a schema can be long. */
const IN_FULL = 5;
/** How much of what an action does a list shows. */
const GIST = 240;

/**
 * `name` as a tool, for its schema and to run it. A list gets a page's limit, and a day it
 * must be told is today, as the tools of their own have.
 */
const asTool = (name: RpcName): RpcTool => {
  const payload = rpcFor(name)!.payloadSchema as { readonly fields?: Record<string, unknown> };
  const fields = payload.fields ?? {};
  return make(
    name,
    {
      title: name,
      description: "",
      defaults: ({ today }) => ({
        ...("limit" in fields ? { limit: PAGE } : {}),
        ...("asOf" in fields ? { asOf: today } : {}),
      }),
    },
    isSave(name),
    { destructive: isSave(name), idempotent: !isSave(name) },
  );
};

const FindInput = Schema.Struct({
  search: Schema.optionalKey(Schema.String),
  names: Schema.optionalKey(
    Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(IN_FULL)),
  ),
  only: Schema.optionalKey(Schema.Literals(["lookups", "changes"])),
});

const RunInput = Schema.Struct({
  name: Schema.String,
  input: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});

const signedIn = (permissions: ReadonlyArray<Permission>) => permissions.length > 0;

/** Runs the action `name` if it is one of the kind asked for, or says why not. */
const runAction = (
  { name, input }: typeof RunInput.Type,
  context: ToolContext,
  changes: boolean,
) => {
  if (!isRpcName(name)) {
    return Effect.succeed(
      text(`RL One has nothing called ${name}. Find its name with findActions.`, true),
    );
  }
  const reason = whyNot(name);
  if (reason !== undefined) {
    return Effect.succeed(
      text(`${name} can't be run from here. ${reason} The person does it on its screen.`, true),
    );
  }
  if (isSave(name) !== changes) {
    return Effect.succeed(
      text(
        changes
          ? `${name} changes nothing: call it with runLookup.`
          : `${name} changes RL One: tell the person what it will change, then call it with runChange.`,
        true,
      ),
    );
  }
  return context.run(asTool(name), input ?? {});
};

/** The tools that reach the rest of RL One; `own` are those with a tool of their own. */
export const actionTools = (own: ReadonlyArray<McpTool>): ReadonlyArray<CustomTool> => {
  const ownTool = new Map(own.filter(isRpcTool).map((tool) => [tool.rpc, tool.name]));

  const describe = (action: Action, full: boolean) => {
    const tool = ownTool.get(action.name);
    return {
      name: action.name,
      area: action.area,
      kind: action.changes ? "change" : "lookup",
      what:
        full || action.what.length <= GIST ? action.what : `${action.what.slice(0, GIST).trim()}…`,
      ...(tool === undefined ? {} : { hasTool: tool }),
      ...(full ? { input: inputSchema(asTool(action.name)) } : {}),
    };
  };

  return [
    {
      name: "findActions",
      title: "Find what else RL One can do",
      description:
        "RL One can do far more than its named tools: this finds the rest, by what it does. Look " +
        "here before saying that something can't be done. search is a few words (receive goods, " +
        "roll stock, price increase); only narrows it to lookups or changes. A list gives each " +
        "action's name, area, what it does and whether it is a lookup or a change. Then ask " +
        `again with names (up to ${IN_FULL}) for all of what it does and its input schema, and ` +
        "run it with runLookup or runChange. hasTool names a tool that does the same: use that " +
        "instead. Only what the person's roles allow is listed.",
      writes: false,
      annotations: annotationsFor("Find what else RL One can do", false, {
        destructive: false,
        idempotent: true,
      }),
      offeredTo: signedIn,
      input: FindInput,
      run: ({ search, names, only }: typeof FindInput.Type, { permissions }: ToolContext) => {
        if (names !== undefined) {
          return Effect.succeed(
            jsonResult(
              names.map((name) => {
                const action = isRpcName(name) ? allActions().get(name) : undefined;
                if (action === undefined) return { name, notFound: true };
                const reason = whyNot(action.name);
                if (reason !== undefined) return { name, onScreenOnly: reason };
                if (!canCall(permissions, action.name)) {
                  return { name, needsPermission: permissionNeeded(action.name) };
                }
                return describe(action, true);
              }),
            ),
          );
        }
        const offered = [...allActions().values()].filter(
          (action) =>
            canCall(permissions, action.name) &&
            whyNot(action.name) === undefined &&
            (only === undefined || action.changes === (only === "changes")),
        );
        const found = rank(offered, search ?? "");
        return Effect.succeed(
          jsonResult({
            found: found.length,
            actions: found.slice(0, FOUND).map((action) => describe(action, false)),
          }),
        );
      },
    },
    {
      name: "runLookup",
      title: "Look something else up",
      description:
        "Runs a lookup that has no tool of its own, by its name from findActions, with input as " +
        "its schema says. It changes nothing. Lists give 50 rows unless input has a limit.",
      writes: false,
      annotations: annotationsFor("Look something else up", false, {
        destructive: false,
        idempotent: true,
      }),
      offeredTo: signedIn,
      input: RunInput,
      run: (args: typeof RunInput.Type, context: ToolContext) => runAction(args, context, false),
    },
    {
      name: "runChange",
      title: "Make another change",
      description:
        "Makes a change that has no tool of its own, by its name from findActions, with input as " +
        "its schema says. Always read the action in full there first (names), and read the record " +
        "it changes. Where there is a preview for it, run that first. An update replaces what " +
        "a list or text field held, so send all of it. What is left out: deleting, sending to " +
        "customers, issuing or crediting invoices, approvals and staff access." +
        CONFIRM,
      writes: true,
      annotations: annotationsFor("Make another change", true, {
        destructive: true,
        idempotent: false,
      }),
      offeredTo: signedIn,
      input: RunInput,
      run: (args: typeof RunInput.Type, context: ToolContext) => runAction(args, context, true),
    },
  ];
};
