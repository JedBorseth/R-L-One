import { isRecord, numOr, r2 } from "./common.ts";
import type {
  BaseInputs,
  OneTimeCharge,
  OneTimeInput,
  QuoteEngine,
  ToolingStatus,
} from "./types.ts";

/**
 * Plates, dies and tooling billed once, outside the unit price (docs/quoting.md, "Plates, dies and
 * tooling"). Some quote types have fields of their own for these; every type also takes a list of
 * them, which joins the engine's own charges.
 */

export const MAX_ONE_TIME_CHARGES = 6;
export const ONE_TIME_LABEL_MAX = 60;

export const toConfirmIf = (v: unknown): { readonly toConfirm?: true } =>
  v === true ? { toConfirm: true } : {};

/** In the order they are offered. */
export const TOOLING_STATUSES: ReadonlyArray<{
  readonly value: ToolingStatus;
  readonly label: string;
  /** On the customer's copy. */
  readonly printed: string;
}> = [
  { value: "estimated", label: "Estimated", printed: "estimated" },
  { value: "on_file", label: "On file", printed: "on file" },
  { value: "paid", label: "Already paid", printed: "already paid" },
  { value: "customer", label: "Customer supplies it", printed: "supplied by you" },
  { value: "shared", label: "Shared cost", printed: "your share" },
  { value: "one_time", label: "One-time", printed: "one-time charge" },
];

const statusInfo = (v: unknown) => TOOLING_STATUSES.find((s) => s.value === v);

export const toolingStatusIf = (v: unknown): { readonly status?: ToolingStatus } => {
  const found = statusInfo(v);
  return found ? { status: found.value } : {};
};

/** Nothing to charge or have made. */
export const isFreeTooling = (status: ToolingStatus | undefined): boolean =>
  status === "on_file" || status === "paid" || status === "customer";

/** On the customer's copy: "Cutting die (estimated)". The copy says every one is one-time. */
export const oneTimePrintedLabel = (
  c: Pick<OneTimeCharge, "label" | "status" | "paidOnOrder">,
): string => {
  const said = statusInfo(c.status);
  if (c.paidOnOrder !== undefined) return `${c.label} (already paid on order ${c.paidOnOrder})`;
  return said && said.value !== "one_time" ? `${c.label} (${said.printed})` : c.label;
};

/** For staff: "$250.00 one-time, estimated", "to be confirmed". */
export const oneTimeAmountText = (
  c: Pick<OneTimeCharge, "amount" | "toConfirm" | "status" | "paidOnOrder">,
): string => {
  if (c.paidOnOrder !== undefined) return `already paid on order ${c.paidOnOrder}: no charge`;
  const said = statusInfo(c.status);
  if (said && isFreeTooling(said.value)) return `${said.label.toLowerCase()}: no charge`;
  const amount = c.toConfirm ? "to be confirmed" : `$${r2(c.amount).toFixed(2)} one-time`;
  const extra = said && said.value !== "one_time" ? ` (${said.label.toLowerCase()})` : "";
  return `${amount}${extra}, billed separately`;
};

/** From its own words. Converting bills it as the charge item for that kind. */
export const oneTimeKind = (label: string): OneTimeCharge["kind"] =>
  /\b(freight|delivery|shipping)\b/i.test(label)
    ? "freight"
    : /plate/i.test(label)
      ? "plates"
      : /\bdie\b/i.test(label)
        ? "die"
        : /\bset[- ]?up\b/i.test(label)
          ? "setup"
          : "tooling";

/**
 * Its amount, "to be confirmed" when that is ticked, or $0 when it exists already; none when none
 * of these.
 */
export const oneTimeCharge = (
  charge: Pick<OneTimeCharge, "key" | "label" | "kind">,
  amount: number,
  toConfirm: boolean | undefined,
  status?: ToolingStatus,
): ReadonlyArray<OneTimeCharge> =>
  isFreeTooling(status)
    ? [{ ...charge, amount: 0, ...toolingStatusIf(status) }]
    : toConfirm
      ? [{ ...charge, amount: 0, toConfirm: true, ...toolingStatusIf(status) }]
      : amount > 0
        ? [{ ...charge, amount, ...toolingStatusIf(status) }]
        : [];

const DIE_NOT_SAID = "Die cut, and nothing says what the ";

/**
 * A die nobody charged for or said is on file is a cost left out. `piece` tells two dies apart
 * ("long pieces' "), and `how` is where the quote takes it.
 */
export const dieNotSaid = (
  piece = "",
  how = "type its cost, tick To be confirmed, or say it is on file",
): string => `${DIE_NOT_SAID}${piece}die costs: ${how}.`;

export const isDieNotSaid = (warning: string): boolean => warning.startsWith(DIE_NOT_SAID);

/** Drops one `dieNotSaid` for each die listed, which says it. */
const withoutDiesListed = (
  warnings: ReadonlyArray<string>,
  listed: ReadonlyArray<OneTimeCharge>,
): ReadonlyArray<string> => {
  let dies = listed.filter((c) => c.kind === "die").length;
  return dies === 0 ? warnings : warnings.filter((w) => !isDieNotSaid(w) || dies-- <= 0);
};

const readOneTime = (raw: unknown): ReadonlyArray<OneTimeInput> =>
  Array.isArray(raw)
    ? raw
        .filter(isRecord)
        .slice(0, MAX_ONE_TIME_CHARGES)
        .map((c) => ({
          label: typeof c.label === "string" ? c.label.slice(0, ONE_TIME_LABEL_MAX) : "",
          amount: Math.max(0, numOr(c.amount, 0)),
          ...toConfirmIf(c.toConfirm),
          ...toolingStatusIf(c.status),
        }))
    : [];

/** An unnamed row is "Tooling"; an empty one is nothing. */
const asCharges = (list: ReadonlyArray<OneTimeInput>): ReadonlyArray<OneTimeCharge> =>
  list.flatMap((c, i) => {
    const label = c.label.trim() || "Tooling";
    return oneTimeCharge(
      { key: `extra${i}`, label, kind: oneTimeKind(label) },
      r2(c.amount),
      c.toConfirm,
      c.status,
    );
  });

export const readPaidFrom = (v: unknown): ReadonlyArray<number> =>
  Array.isArray(v) ? v.filter((id): id is number => typeof id === "number" && id > 0) : [];

export const withOneTimeCharges = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const stored: Record<string, unknown> = isRecord(raw) ? raw : {};
    const { toolingPaidOn, toolingBilledAgain: again } = stored;
    const list = readOneTime(stored.oneTimeCharges);
    const from = readPaidFrom(stored.toolingPaidFrom);
    return {
      ...inputs,
      ...(list.length === 0 ? {} : { oneTimeCharges: list }),
      ...(typeof toolingPaidOn === "number" && toolingPaidOn > 0 ? { toolingPaidOn } : {}),
      ...(from.length === 0 ? {} : { toolingPaidFrom: from }),
      ...(isRecord(again) && typeof again.orderNo === "number"
        ? { toolingBilledAgain: { orderNo: again.orderNo, cancelled: again.cancelled === true } }
        : {}),
    };
  },
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const extra = asCharges(inputs.oneTimeCharges ?? []);
    const orderNo = inputs.toolingPaidOn;
    return {
      ...result,
      warnings: withoutDiesListed(result.warnings, extra),
      oneTime: [...result.oneTime, ...extra].map((c) =>
        c.status === "paid" && orderNo !== undefined ? { ...c, paidOnOrder: orderNo } : c,
      ),
    };
  },
});

/**
 * Those every break needs, and those of the process that break is made with
 * (`OneTimeCharge.quantities`). All of them when the break is not known.
 */
export const oneTimeForQty = (
  charges: ReadonlyArray<OneTimeCharge>,
  qty: number | undefined,
): ReadonlyArray<OneTimeCharge> =>
  qty === undefined
    ? charges
    : charges.filter((c) => c.quantities === undefined || c.quantities.includes(qty));
