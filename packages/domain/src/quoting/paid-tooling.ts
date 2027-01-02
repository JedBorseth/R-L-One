import { isRecord, r2 } from "./common.ts";
import { isFreeTooling, oneTimeKind, readPaidFrom, toolingStatusIf } from "./one-time.ts";
import { dieProcessAt } from "./types/die-processes.ts";
import type { CalcResult, OneTimeCharge, ToolingStatus } from "./types.ts";

/**
 * Dies, plates and tooling an earlier order has paid for (docs/quoting.md, "Plates, dies and
 * tooling"). They are billed once, with the item's first order, so a requote or copy of an item
 * already ordered lists them as already paid, at no charge: the same rule repeat order goes by. An
 * order pays while it carries the charge and is not cancelled, or once the charge is invoiced; when
 * it stops, the quote bills it again.
 * Setting the status back to New charges for one again: the inputs keep which orders were counted
 * (`toolingPaidFrom`), so those are not counted a second time.
 *
 * Every quote type keeps them on its inputs, each in its own place, with the same `status` beside
 * the amount. These find them wherever they are.
 */

type Kind = OneTimeCharge["kind"];
type Json = Readonly<Record<string, unknown>>;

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
    const done: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      const list = (read: (t: Json) => unknown) =>
        Array.isArray(v) ? v.map((t) => (isRecord(t) ? read(t) : t)) : visit(v, within);
      done[key] =
        key === "die" && isRecord(v)
          ? at(v, "die", within)
          : key === "tooling"
            ? list((t) => at(t, kindOf(t.desc), within))
            : key === "oneTimeCharges"
              ? list((t) => at(t, kindOf(t.label), within, "amount"))
              : visit(v, within);
    }
    let tools: Json = done;
    if ("plateCost" in done) tools = at(tools, "plates", within, "plateCost");
    for (const die of ["die", "die2"]) {
      if (`${die}Cost` in done) {
        tools = at(tools, "die", within, `${die}Cost`, `${die}ToConfirm`, `${die}Status`);
      }
    }
    return tools;
  };
  const kindOf = (label: unknown): Kind => oneTimeKind(typeof label === "string" ? label : "");
  const at = (
    record: Json,
    kind: Kind,
    process: number | null,
    amountKey = "cost",
    toConfirmKey = "toConfirm",
    statusKey = "status",
  ): Json => {
    const toConfirm = record[toConfirmKey] === true;
    const typed = record[amountKey];
    const cost = typeof typed === "number" ? r2(typed) : 0;
    const { status } = toolingStatusIf(record[statusKey]);
    if (!toConfirm && !(cost > 0) && status !== "paid") return record;
    const next = decide({ kind, amount: toConfirm ? 0 : cost, status, toConfirm, process });
    if (next === undefined) return record;
    const { [statusKey]: _, ...rest } = record;
    return next === null ? rest : { ...rest, [statusKey]: next };
  };
  return visit(inputs, null);
};

/** An order of a quote's item. */
export interface ToolingOrder {
  readonly orderNo: number;
  readonly cancelled: boolean;
  /** Its lines for the item are cancelled, though others may not be. */
  readonly itemCancelled: boolean;
  /** The quantities the item is on it at. */
  readonly quantities: ReadonlyArray<number>;
  /** Its one-off charges. `value` is null in another currency than the quote's costs. */
  readonly charges: ReadonlyArray<{
    readonly description: string;
    readonly value: number | null;
    readonly invoiced: boolean;
  }>;
}

/** A quote whose item has been ordered. */
interface OrderedQuote {
  readonly quoteId: number;
  readonly inputs: unknown;
  /** Its stored `CalcResult`. */
  readonly results: unknown;
  /** Lowest number first. */
  readonly orders: ReadonlyArray<ToolingOrder>;
}

/** What one tool costs: two at the same cost are taken for the same. */
type Cost = Pick<Tool, "kind" | "amount" | "toConfirm">;

const sameCost = (a: Cost, b: Cost): boolean =>
  a.kind === b.kind && a.toConfirm === b.toConfirm && r2(a.amount) === r2(b.amount);

/** The one-time charges in a quote's stored results. */
export const storedOneTime = (results: unknown): ReadonlyArray<OneTimeCharge> => {
  const oneTime = isRecord(results) ? (results as Partial<CalcResult>).oneTime : undefined;
  return Array.isArray(oneTime) ? (oneTime as ReadonlyArray<OneTimeCharge>) : [];
};

/** The kinds a quote bills once, freight aside. */
export const billedKinds = (results: unknown): ReadonlySet<Kind> =>
  new Set(
    storedOneTime(results)
      .filter((c) => c.kind !== "freight" && (c.toConfirm || c.amount > 0))
      .map((c) => c.kind),
  );

/** The tooling a quote asked to be paid for, for the quantities ordered. */
const toolsOf = (q: OrderedQuote): ReadonlyArray<Cost> => {
  const billed = billedKinds(q.results);
  const inputs: Json = isRecord(q.inputs) ? q.inputs : {};
  const spread = Array.isArray(inputs.tooling);
  const processes = inputs.dieProcesses as Parameters<typeof dieProcessAt>[0] | undefined;
  const quantities = q.orders.flatMap((o) => o.quantities);
  const tools: Array<Cost> = [];
  mapTools(q.inputs, (tool) => {
    const used =
      !Array.isArray(processes) ||
      tool.kind !== "die" ||
      quantities.some((n) => (dieProcessAt(processes, n)?.fromQty ?? null) === tool.process);
    // A custom quote's tooling can be spread into its price: paid for, though never a charge.
    if (used && !isFreeTooling(tool.status) && (spread || billed.has(tool.kind))) {
      tools.push(tool);
    }
    return undefined;
  });
  return tools;
};

/** Whether `order` bills a one-time charge of this kind, or at this amount under other words. */
export const orderBills = (
  order: ToolingOrder,
  { kind, amount }: Pick<Cost, "kind" | "amount">,
): boolean =>
  order.charges.some(
    (c) =>
      (c.invoiced || !order.cancelled) &&
      (oneTimeKind(c.description) === kind || (amount > 0 && c.value === r2(amount))),
  );

/** The order that pays for a quote's tool, if one does. */
const payerOf = (q: OrderedQuote, tool: Cost): ToolingOrder | undefined =>
  billedKinds(q.results).has(tool.kind)
    ? q.orders.find((o) => orderBills(o, tool))
    : q.orders.find((o) => !o.itemCancelled);

/** An order that no longer pays for the tooling a quote had as already paid on it. */
interface ToolingBilledAgain {
  readonly orderNo: number;
  /** Cancelled, or else it no longer carries the charge. */
  readonly cancelled: boolean;
}

/** One charge that changed: its kind and its name ("Cutting die"). */
interface Changed {
  readonly kind: Kind;
  readonly label: string;
}

const changeOf = (changed: ReadonlyArray<Changed>) => ({
  kinds: new Set(changed.map((c) => c.kind)),
  labels: changed.map((c) => c.label),
});
type Change = Readonly<ReturnType<typeof changeOf>>;

interface SettledTooling<I> {
  readonly inputs: I;
  readonly results: unknown;
  /** No longer billed: `orderNo` pays. */
  readonly paid: (Change & { readonly orderNo: number }) | null;
  /** Billed again: `orderNo` no longer pays. */
  readonly again: (Change & ToolingBilledAgain) | null;
}

/** The quotes `inputs` has counted as paying; from before they were kept, all there are. */
const countedOf = (inputs: Json, quotes: ReadonlyArray<OrderedQuote>): ReadonlyArray<number> => {
  const counted = readPaidFrom(inputs.toolingPaidFrom);
  return counted.length === 0 && inputs.toolingPaidOn !== undefined
    ? quotes.map((q) => q.quoteId)
    : counted;
};

/** Takes the first of `list` at the same cost as `tool` off it. */
const take = <T extends Cost>(list: Array<T>, tool: Cost): T | undefined => {
  const i = list.findIndex((t) => sameCost(t, tool));
  return i < 0 ? undefined : list.splice(i, 1)[0];
};

/**
 * A quote with its tooling charged for by whether an order pays for it now, given the `quotes`
 * whose items have been ordered. What an order pays for is marked as already paid; a die or plate
 * at another amount is a new one, and stays to be billed. What an order stopped paying for is
 * billed again. With `results`, a quote already priced, its charges change with its inputs and its
 * prices stay as they are, so tooling spread into them stays too. Null when nothing changes.
 */
export const settleTooling = <I>(
  quote: { readonly inputs: I; readonly results?: unknown },
  quotes: ReadonlyArray<OrderedQuote>,
): SettledTooling<I> | null => {
  if (!isRecord(quote.inputs)) return null;
  const { results } = quote;
  const charges = [...storedOneTime(results)];
  /** Swaps a stored charge for `to`'s; its name, or null when the results have none to swap. */
  const swap = (
    find: (c: OneTimeCharge) => boolean,
    to: (c: OneTimeCharge) => OneTimeCharge,
  ): string | null => {
    const i = charges.findIndex(find);
    const charge = charges[i];
    if (charge === undefined) return null;
    charges[i] = to(charge);
    return charge.label;
  };
  const costs = quotes.map((q) => {
    const tools = toolsOf(q).map((t) => ({ ...t, payer: payerOf(q, t) }));
    return {
      quoteId: q.quoteId,
      orders: q.orders,
      paid: tools.flatMap(({ payer, ...t }) => (payer ? [{ ...t, payer }] : [])),
      unpaid: tools.filter((t) => !t.payer),
    };
  });

  // What an order stopped paying for.
  let inputs: Json = quote.inputs;
  const counted = countedOf(inputs, quotes);
  const before = costs.filter((q) => counted.includes(q.quoteId));
  const still = before.flatMap((q) => q.paid);
  const stopped = before.flatMap((q) => q.unpaid.map((t) => ({ ...t, by: q.orders })));
  const again: Array<Changed & ToolingBilledAgain> = [];
  const kept: Array<number> = [];
  if (stopped.length > 0) {
    const next = mapTools(inputs, (tool) => {
      if (tool.status !== "paid") return undefined;
      const payer = take(still, tool)?.payer;
      if (payer !== undefined) {
        kept.push(payer.orderNo);
        return undefined;
      }
      const by = take(stopped, tool)?.by;
      if (by === undefined) return undefined;
      const label = swap(
        (c) => c.status === "paid" && c.kind === tool.kind,
        ({ status: _, paidOnOrder: __, ...c }) => ({
          ...c,
          amount: tool.amount,
          ...(tool.toConfirm ? { toConfirm: true as const } : {}),
        }),
      );
      const { orderNo, cancelled } = by.find((o) => o.cancelled) ?? by[0]!;
      again.push({ kind: tool.kind, label: label ?? tool.kind, orderNo, cancelled });
      return null;
    }) as Json;
    if (again[0]) {
      const { toolingPaidOn: _, toolingPaidFrom: __, ...rest } = next;
      const from = before.filter((q) => q.paid.length > 0).map((q) => q.quoteId);
      inputs = {
        ...rest,
        ...(kept.length === 0 ? {} : { toolingPaidOn: Math.min(...kept) }),
        ...(from.length === 0 ? {} : { toolingPaidFrom: from }),
        toolingBilledAgain: { orderNo: again[0].orderNo, cancelled: again[0].cancelled },
      };
    }
  }

  // What an order pays for that the quote has not counted yet.
  const known = countedOf(inputs, quotes);
  const fresh = costs.filter((q) => !known.includes(q.quoteId) && q.paid.length > 0);
  const paying = fresh.flatMap((q) => q.paid);
  const paid: Array<Changed> = [];
  let paidOn = typeof inputs.toolingPaidOn === "number" ? inputs.toolingPaidOn : 0;
  const marked = mapTools(inputs, (tool) => {
    if (tool.kind === "freight" || isFreeTooling(tool.status)) return undefined;
    const found = paying.find((t) => sameCost(t, tool));
    if (found === undefined) return undefined;
    const orderNo = paidOn || found.payer.orderNo;
    const label =
      results === undefined
        ? tool.kind
        : swap(
            (c) =>
              !isFreeTooling(c.status) && sameCost({ ...c, toConfirm: c.toConfirm === true }, tool),
            ({ toConfirm: _, ...c }) => ({ ...c, amount: 0, status: "paid", paidOnOrder: orderNo }),
          );
    // Spread into the price: still in it.
    if (label === null) return undefined;
    take(paying, tool);
    paidOn = orderNo;
    paid.push({ kind: tool.kind, label });
    return "paid";
  }) as Json;
  if (paid.length > 0) {
    const { toolingBilledAgain: _, ...rest } = marked;
    inputs = {
      ...rest,
      toolingPaidOn: paidOn,
      toolingPaidFrom: [...known, ...fresh.map((q) => q.quoteId)],
    };
  }

  if (paid.length === 0 && !again[0]) return null;
  return {
    inputs: inputs as I,
    results: isRecord(results) ? { ...results, oneTime: charges } : results,
    paid: paid.length === 0 ? null : { ...changeOf(paid), orderNo: paidOn },
    again: again[0]
      ? { ...changeOf(again), orderNo: again[0].orderNo, cancelled: again[0].cancelled }
      : null,
  };
};

/** Whether an order could change what `quote` charges for tooling: it bills some, or had some paid. */
export const mayNeedSettling = (quote: {
  readonly inputs: unknown;
  readonly results: unknown;
}): boolean =>
  billedKinds(quote.results).size > 0 ||
  (isRecord(quote.inputs) && quote.inputs.toolingPaidOn !== undefined);

/** `inputs` charging again for what another customer's order paid for. */
export const withToolingUnpaid = <I>(inputs: I): I => {
  if (!isRecord(inputs)) return inputs;
  const {
    toolingPaidOn: _,
    toolingPaidFrom: __,
    toolingBilledAgain: ___,
    ...rest
  } = mapTools(inputs, (tool) => (tool.status === "paid" ? null : undefined)) as Json;
  return rest as I;
};
