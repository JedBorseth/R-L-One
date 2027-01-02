import type { OrderItem, OrderLinePreview } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import { useCallback, useEffect, useRef, useState } from "react";
import { isDate } from "@/components/orders/order-figures";
import { capital } from "@/components/orders/parts";
import { describeError } from "@/lib/errors";
import { todayIso } from "@/lib/format";
import { useSendForBoardDecision } from "@/lib/order-entry-settings";
import { useProposedDueDate } from "@/lib/proposed-due-date";
import {
  awaitsPrice,
  type ChargeDraft,
  chargeInput,
  chargeProblem,
  type LineDraft,
  lineInput,
  lineProblem,
  newLine,
  parseNumber,
  parseQuantity,
  quotedChargeValue,
} from "./line-draft";

const quoted = (charge: OrderItem["quoteCharges"][number]) => ({
  price: charge.value,
  amounts: charge.amounts,
});

/** The empty line waiting for its item: it becomes a line once one is picked. */
export interface BlankLine {
  readonly quantity: string;
  /** Null follows the due date proposed. */
  readonly dueOn: string | null;
}

/** An item not approved yet, as somebody who can't approve it puts it on an order. */
export interface PendingItem {
  readonly specNo: string;
  /** Its number with the version, as shown. */
  readonly number: string;
  readonly description: string;
}

/** A line kept until its item is approved; it can't be saved before. */
export interface WaitingLine extends PendingItem {
  readonly key: number;
  readonly quantity: string;
  /** Null follows the due date proposed. */
  readonly dueOn: string | null;
}

const EMPTY: BlankLine = { quantity: "", dueOn: null };

/**
 * The lines and charges being entered, for a new order and for adding to one: their drafts,
 * the price the server gave each line, and what still stops them being saved.
 *
 * A new line is due on `requiredBy`: the date typed for the whole order, or on a saved order what
 * the rest of it is due. Until there is one it is `orderDate` (today when there is none) plus the
 * sales lead time, on a day the plant works. A line keeps following both until someone types a due
 * date of its own.
 *
 * `blank` is the empty line under them, ready to type: `startBlank` opens with one.
 */
export function useEntryLines(
  orderDate?: string,
  {
    requiredBy,
    startBlank = true,
  }: {
    readonly requiredBy?: string | null | undefined;
    readonly startBlank?: boolean;
  } = {},
) {
  const nextKey = useRef(1);
  const [lines, setLines] = useState<ReadonlyArray<LineDraft>>([]);
  const [blank, setBlank] = useState<BlankLine | null>(startBlank ? EMPTY : null);
  const [waiting, setWaiting] = useState<ReadonlyArray<WaitingLine>>([]);
  const [charges, setCharges] = useState<ReadonlyArray<ChargeDraft>>([]);
  const [prices, setPrices] = useState<Readonly<Record<number, OrderLinePreview | null>>>({});
  /** Lines whose price could not be fetched. */
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set());
  /** Problems show once someone has tried to save. */
  const [checked, setChecked] = useState(false);
  const [refused, setRefused] = useState<{
    readonly key: number;
    readonly message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const boardDecision = useSendForBoardDecision();
  const base = orderDate !== undefined && isDate(orderDate) ? orderDate : todayIso();
  // The sales lead time (PCKs014) from the order date; the order date itself until it is known.
  const leadDue = useProposedDueDate(base) ?? base;
  const proposedDue = requiredBy && isDate(requiredBy) ? requiredBy : leadDue;
  /** Lines whose due date is still the proposed one, so it follows the order's dates. */
  const proposed = useRef(new Set<number>());

  useEffect(() => {
    if (proposed.current.size === 0) return;
    setLines((prev) =>
      prev.map((l) =>
        proposed.current.has(l.key) && l.dueOn !== proposedDue ? { ...l, dueOn: proposedDue } : l,
      ),
    );
  }, [proposedDue]);

  /** `draft` is what the line starts with, for one copied from an earlier order. */
  const add = (item: OrderItem, draft: Partial<LineDraft> = {}) => {
    const key = nextKey.current++;
    if (draft.dueOn === undefined) proposed.current.add(key);
    setLines((prev) => [
      ...prev,
      { ...newLine(key, item, boardDecision), dueOn: proposedDue, ...draft },
    ]);
    const charged = item.quoteCharges.map(
      (charge): ChargeDraft => ({
        key: nextKey.current++,
        lineKey: key,
        chargeType: charge.chargeType ?? "",
        description: charge.description,
        value: String(quotedChargeValue(quoted(charge), parseQuantity(draft.quantity ?? ""))),
        recurring: false,
        quoted: quoted(charge),
      }),
    );
    setCharges((prev) => [...prev, ...charged]);
    return key;
  };
  /** Shows the empty line, keeping what is typed on one already there. */
  const addBlank = () => setBlank((prev) => prev ?? EMPTY);
  const updateBlank = (patch: Partial<BlankLine>) =>
    setBlank((prev) => ({ ...(prev ?? EMPTY), ...patch }));
  const removeBlank = () => setBlank(null);
  /** Puts an item on the empty line, which becomes a line of the order; returns its key. */
  const fillBlank = (item: OrderItem) => {
    const { quantity, dueOn: typed } = blank ?? EMPTY;
    setBlank(null);
    return add(item, { quantity, ...(typed === null ? {} : { dueOn: typed }) });
  };
  /** Puts an item that isn't approved yet on the empty line, or on one of its own. */
  const wait = (item: PendingItem) => {
    const { quantity, dueOn } = blank ?? EMPTY;
    setBlank(null);
    setWaiting((prev) => [...prev, { ...item, key: nextKey.current++, quantity, dueOn }]);
  };
  const updateWaiting = (key: number, patch: Partial<Pick<WaitingLine, "quantity" | "dueOn">>) =>
    setWaiting((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeWaiting = (key: number) => setWaiting((prev) => prev.filter((l) => l.key !== key));
  /** Its item was approved: the waiting line becomes a line of the order. */
  const approved = (line: WaitingLine, item: OrderItem) => {
    removeWaiting(line.key);
    return add(item, {
      quantity: line.quantity,
      ...(line.dueOn === null ? {} : { dueOn: line.dueOn }),
    });
  };
  const update = (key: number, patch: Partial<LineDraft>) => {
    if (patch.dueOn !== undefined) proposed.current.delete(key);
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    // The line's quoted charges follow its quantity, until staff type over them.
    if (patch.quantity !== undefined) {
      const quantity = parseQuantity(patch.quantity);
      setCharges((prev) =>
        prev.map((c) =>
          c.lineKey === key && c.quoted && !c.edited
            ? { ...c, value: String(quotedChargeValue(c.quoted, quantity)) }
            : c,
        ),
      );
    }
    setRefused((prev) => (prev?.key === key ? null : prev));
  };
  const remove = (key: number) => {
    proposed.current.delete(key);
    setLines((prev) => prev.filter((l) => l.key !== key));
    setCharges((prev) => prev.filter((c) => c.lineKey !== key));
    setRefused((prev) => (prev?.key === key ? null : prev));
  };
  const priced = useCallback((key: number, preview: OrderLinePreview | null, lost: boolean) => {
    setPrices((prev) => (prev[key] === preview ? prev : { ...prev, [key]: preview }));
    setFailed((prev) => {
      if (prev.has(key) === lost) return prev;
      const next = new Set(prev);
      if (lost) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const addCharge = (
    charge: Partial<Pick<ChargeDraft, "chargeType" | "description" | "value">> = {},
  ) =>
    setCharges((prev) => [
      ...prev,
      {
        key: nextKey.current++,
        lineKey: null,
        chargeType: "",
        description: "",
        value: "",
        recurring: false,
        ...charge,
      },
    ]);
  const updateCharge = (key: number, patch: Partial<ChargeDraft>) =>
    setCharges((prev) =>
      prev.map((c) =>
        c.key === key
          ? { ...c, ...patch, ...(patch.value !== undefined ? { edited: true } : {}) }
          : c,
      ),
    );
  const removeCharge = (key: number) => setCharges((prev) => prev.filter((c) => c.key !== key));

  const priceOf = (key: number) => prices[key] ?? null;
  const problemOf = (line: LineDraft) =>
    refused?.key === line.key
      ? refused.message
      : checked
        ? lineProblem(line, priceOf(line.key))
        : null;

  /** Something is typed on the empty line, so it isn't one to leave out without a word. */
  const blankTyped = blank !== null && (blank.quantity.trim() !== "" || blank.dueOn !== null);
  const blankProblem = checked && blankTyped ? "Pick an item, or remove this line" : null;

  /** The lines and charges to save, or null with the problems now on show. */
  const collect = () => {
    setChecked(true);
    setError(null);
    const bad = lines.find((l) => lineProblem(l, priceOf(l.key)) !== null);
    if (bad) showLine(bad.key);
    const [first, ...rest] = lines.map((l) => {
      const price = priceOf(l.key);
      return price === null || lineProblem(l, price) !== null ? null : lineInput(l, price);
    });
    const held = waiting[0];
    if (held) {
      setError(
        `Item ${held.number} waits for approval. Ask for it, or remove its line to enter the rest now.`,
      );
    }
    if (
      held ||
      !first ||
      rest.includes(null) ||
      blankTyped ||
      charges.some((c) => chargeProblem(c) !== null)
    ) {
      return null;
    }
    // A quoted charge whose break charges nothing at this quantity is left off.
    const due = charges.filter(
      (c) => !(c.quoted && !c.edited && (parseNumber(c.value) ?? 0) === 0),
    );
    return {
      lines: [first, ...rest.filter((l) => l !== null)] as const,
      charges: due.map(chargeInput),
    };
  };

  /** Puts a failed save's reason on the line that caused it, else on the form. */
  const fail = (exit: Exit.Exit<unknown, unknown>) => {
    if (Exit.isSuccess(exit)) return;
    const reason = Cause.squash(exit.cause);
    const line = reason as { readonly _tag?: string; readonly line: number; message: string };
    const draft = line._tag === "OrderLineRefused" ? lines[line.line - 1] : undefined;
    if (draft) {
      setRefused({ key: draft.key, message: capital(line.message) });
      setError(`Line ${line.line} was refused. Nothing has been saved.`);
      showLine(draft.key);
    } else {
      setError(capital(describeError(reason)));
    }
  };

  /** Lines already on the order for the items entered, whose break these lines move. */
  const otherLines = [
    ...new Map(
      lines.flatMap((l) => (priceOf(l.key)?.otherLines ?? []).map((o) => [o.lineId, o] as const)),
    ).values(),
  ];

  /** A price is being worked out for what was just typed: saving waits for it. */
  const pricing = lines.some((l) => !failed.has(l.key) && awaitsPrice(l, priceOf(l.key)));
  const goods = lines.reduce((sum, l) => sum + (priceOf(l.key)?.lineValue ?? 0), 0);
  // Parsed as saving parses it, so "1,500" counts as 1,500 here too.
  const chargesValue = charges.reduce((sum, c) => sum + (parseNumber(c.value) ?? 0), 0);

  return {
    lines,
    blank,
    waiting,
    blankProblem,
    /** Something typed would be lost by leaving. */
    dirty: lines.length > 0 || waiting.length > 0 || blankTyped,
    charges,
    /** The due date a new line starts with. */
    proposedDue,
    checked,
    error,
    pricing,
    otherLines,
    goods,
    chargesValue,
    add,
    addBlank,
    updateBlank,
    removeBlank,
    fillBlank,
    wait,
    updateWaiting,
    removeWaiting,
    approved,
    update,
    remove,
    priced,
    addCharge,
    updateCharge,
    removeCharge,
    priceOf,
    problemOf,
    collect,
    fail,
  };
}
export type EntryLines = ReturnType<typeof useEntryLines>;

export const lineElementId = (key: number) => `order-entry-line-${key}`;

const showLine = (key: number) =>
  document.getElementById(lineElementId(key))?.scrollIntoView({ block: "center" });
