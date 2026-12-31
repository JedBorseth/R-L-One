import { r2 } from "./common.ts";
import { isFreeTooling, oneTimeKind, readPaidFrom, toolingStatusIf } from "./one-time.ts";
import { dieProcessAt } from "./types/die-processes.ts";
import type { CalcResult, OneTimeCharge, ToolingStatus } from "./types.ts";

/**
 * Dies, plates and tooling an earlier order has paid for (docs/quoting.md, "Plates, dies and
 * tooling"). They are billed once, with the item's first order, so a requote or copy of an item
 * already ordered lists them as already paid, at no charge: the same rule repeat order goes by.
 * Setting the status back to New charges for one again: the inputs keep which orders were counted
 * (`toolingPaidFrom`), so those are not counted a second time.
 *
 * Every quote type keeps them on its inputs, each in its own place, with the same `status` beside
 * the amount. These find them wherever they are.
 */

type Kind = OneTimeCharge["kind"];
type Json = Readonly<Record<string, unknown>>;

const isRecord = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** One die, set of plates or piece of tooling on the inputs. */
interface Tool {
  readonly kind: Kind;
  /** 0 while it is still to be confirmed. */
  readonly amount: number;
  readonly status: ToolingStatus | undefined;
  readonly toConfirm: boolean;
  /** The first quantity of the die-cutting process it is for; null for the quote's own. */
  readonly process: number | null;
}

/** A tool's new status: undefined leaves it as it is, null takes it off. */
type NewStatus = "paid" | null | undefined;

/** `inputs` with each tool's status as `decide` says. */
const mapTools = (inputs: unknown, decide: (tool: Tool) => NewStatus): unknown => {
  const visit = (value: unknown, process: number | null): unknown => {
    if (Array.isArray(value)) return value.map((v) => visit(v, process));
    if (!isRecord(value)) return value;
    const within = typeof value.fromQty === "number" ? value.fromQty : process;
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] =
        key === "die" && isRecord(v)
          ? at(v, "die", "cost", "toConfirm", "status", within)
          : (key === "oneTimeCharges" || key === "tooling") && Array.isArray(v)
            ? v.map((t) =>
                isRecord(t)
                  ? key === "tooling"
                    ? at(t, kindOf(t.desc), "cost", "toConfirm", "status", within)
                    : at(t, kindOf(t.label), "amount", "toConfirm", "status", within)
                  : t,
              )
            : visit(v, within);
    }
    let done: Json = out;
    if ("plateCost" in out) done = at(done, "plates", "plateCost", "toConfirm", "status", within);
    if ("dieCost" in out) done = at(done, "die", "dieCost", "dieToConfirm", "dieStatus", within);
    if ("die2Cost" in out) {
      done = at(done, "die", "die2Cost", "die2ToConfirm", "die2Status", within);
    }
    return done;
  };
  const kindOf = (label: unknown): Kind => oneTimeKind(typeof label === "string" ? label : "");
  const at = (
    record: Json,
    kind: Kind,
    amount: string,
    toConfirm: string,
    status: string,
    process: number | null,
  ): Json => {
    const confirm = record[toConfirm] === true;
    const typed = record[amount];
    const cost = typeof typed === "number" ? r2(typed) : 0;
    const said = toolingStatusIf(record[status]).status;
    if (!confirm && !(cost > 0) && said !== "paid") return record;
    const next = decide({
      kind,
      amount: confirm ? 0 : cost,
      status: said,
      toConfirm: confirm,
      process,
    });
    if (next === undefined) return record;
    const { [status]: _, ...rest } = record;
    return next === null ? rest : { ...rest, [status]: next };
  };
  return visit(inputs, null);
};

/** A quote whose item has been ordered. */
export interface OrderedQuote {
  readonly quoteId: number;
  /** The first order of its item. */
  readonly orderNo: number;
  readonly inputs: unknown;
  /** Its stored `CalcResult`. */
  readonly results: unknown;
  /** The quantities the item has been ordered at. */
  readonly quantities: ReadonlyArray<number>;
}

const billedKinds = (results: unknown): ReadonlySet<Kind> => {
  const oneTime = isRecord(results) ? (results as Partial<CalcResult>).oneTime : undefined;
  return new Set(
    (Array.isArray(oneTime) ? (oneTime as ReadonlyArray<OneTimeCharge>) : [])
      .filter((c) => c.toConfirm || c.amount > 0)
      .map((c) => c.kind),
  );
};

/** What the orders of these quotes' items have paid for, by kind and amount. */
const paidBy = (
  quotes: ReadonlyArray<OrderedQuote>,
): Array<Pick<Tool, "kind" | "amount" | "toConfirm">> =>
  quotes.flatMap((q) => {
    const billed = billedKinds(q.results);
    const spread = isRecord(q.inputs) && Array.isArray(q.inputs.tooling);
    const processes = (isRecord(q.inputs) ? q.inputs.dieProcesses : undefined) as
      | Parameters<typeof dieProcessAt>[0]
      | undefined;
    const paid: Array<Pick<Tool, "kind" | "amount" | "toConfirm">> = [];
    mapTools(q.inputs, (tool) => {
      const used =
        !Array.isArray(processes) ||
        tool.kind !== "die" ||
        q.quantities.some((n) => (dieProcessAt(processes, n)?.fromQty ?? null) === tool.process);
      // A custom quote's tooling can be spread into its price: paid for, though never a charge.
      if (used && !isFreeTooling(tool.status) && (spread || billed.has(tool.kind))) {
        paid.push(tool);
      }
      return undefined;
    });
    return paid;
  });

/** What `quotes` have paid for that `inputs` has not counted yet. */
const uncounted = (inputs: unknown, quotes: ReadonlyArray<OrderedQuote>) => {
  if (!isRecord(inputs)) return [];
  const counted = readPaidFrom(inputs.toolingPaidFrom);
  // From before the quotes counted were kept: all there were.
  if (counted.length === 0 && inputs.toolingPaidOn !== undefined) return [];
  return quotes.filter((q) => !counted.includes(q.quoteId));
};

/**
 * `inputs` with what `quotes`' orders paid for marked as already paid on the first of them, and
 * the kinds that were. A die or plate at another amount is a new one, and stays to be billed.
 * `may` can refuse one.
 */
export const withToolingPaid = <I>(
  inputs: I,
  quotes: ReadonlyArray<OrderedQuote>,
  may: (tool: Pick<Tool, "kind" | "amount" | "toConfirm">, orderNo: number) => boolean = () => true,
): { readonly inputs: I; readonly kinds: ReadonlySet<Kind> } => {
  const fresh = uncounted(inputs, quotes);
  const paid = paidBy(fresh);
  const kinds = new Set<Kind>();
  const first = fresh[0];
  if (first === undefined || !isRecord(inputs)) return { inputs, kinds };
  const orderNo = typeof inputs.toolingPaidOn === "number" ? inputs.toolingPaidOn : first.orderNo;
  const marked = mapTools(inputs, (tool) => {
    if (tool.kind === "freight" || isFreeTooling(tool.status)) return undefined;
    const i = paid.findIndex((p) => sameCharge(p, tool));
    if (i < 0 || !may(tool, orderNo)) return undefined;
    paid.splice(i, 1);
    kinds.add(tool.kind);
    return "paid";
  });
  if (kinds.size === 0) return { inputs, kinds };
  return {
    inputs: {
      ...(marked as I),
      toolingPaidOn: orderNo,
      toolingPaidFrom: [...readPaidFrom(inputs.toolingPaidFrom), ...fresh.map((q) => q.quoteId)],
    },
    kinds,
  };
};

const sameCharge = (
  a: Pick<Tool, "kind" | "amount" | "toConfirm">,
  b: Pick<Tool, "kind" | "amount" | "toConfirm">,
): boolean => a.kind === b.kind && a.toConfirm === b.toConfirm && r2(a.amount) === r2(b.amount);

/** Whether a quote's stored results charge for tooling an order could have paid for. */
export const billsTooling = (results: unknown): boolean =>
  [...billedKinds(results)].some((kind) => kind !== "freight");

/**
 * A priced quote without the charges an order has paid for since: its inputs marked as
 * `withToolingPaid` does, and its results billing them at nothing. Its prices stay as they are, so
 * tooling spread into them stays too. Null when no order has paid for any.
 */
export const withChargesPaid = <I>(
  quote: { readonly inputs: I; readonly results: unknown },
  quotes: ReadonlyArray<OrderedQuote>,
): {
  readonly inputs: I;
  readonly results: unknown;
  readonly kinds: ReadonlySet<Kind>;
  readonly orderNo: number;
  /** "Cutting die", "Print plates": what is no longer billed. */
  readonly labels: ReadonlyArray<string>;
} | null => {
  const { results } = quote;
  if (!isRecord(results) || !billsTooling(results)) return null;
  const charges = [...(results.oneTime as ReadonlyArray<OneTimeCharge>)];
  const labels: Array<string> = [];
  let paidOnOrder = 0;
  const { inputs, kinds } = withToolingPaid(quote.inputs, quotes, (tool, orderNo) => {
    const i = charges.findIndex(
      (c) =>
        !isFreeTooling(c.status) && sameCharge({ ...c, toConfirm: c.toConfirm === true }, tool),
    );
    const charge = charges[i];
    if (charge === undefined) return false;
    const { toConfirm: _, ...rest } = charge;
    charges[i] = { ...rest, amount: 0, status: "paid", paidOnOrder: orderNo };
    labels.push(charge.label);
    paidOnOrder = orderNo;
    return true;
  });
  return kinds.size === 0
    ? null
    : { inputs, results: { ...results, oneTime: charges }, kinds, orderNo: paidOnOrder, labels };
};

/** `inputs` charging again for what another customer's order paid for. */
export const withToolingUnpaid = <I>(inputs: I): I => {
  if (!isRecord(inputs)) return inputs;
  const {
    toolingPaidOn: _,
    toolingPaidFrom: __,
    ...rest
  } = mapTools(inputs, (tool) => (tool.status === "paid" ? null : undefined)) as Json;
  return rest as I;
};
