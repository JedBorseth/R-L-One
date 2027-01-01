import { numOr, r2 } from "./common.ts";
import type {
  BaseInputs,
  OneTimeCharge,
  OneTimeInput,
  QuoteEngine,
  ToolingStatus,
} from "./types.ts";

/**
 * Plates, dies and tooling billed once (docs/quoting.md, "Plates, dies and tooling"). The quote
 * types that need them have fields of their own (plates where it prints, the die where it is
 * die cut, a custom quote's tooling). Any other job can need one too, so every quote type takes
 * a list of them, which joins the engine's own one-time charges and so prints and converts the
 * same way. None of it is in the unit price.
 */

export const MAX_ONE_TIME_CHARGES = 6;
export const ONE_TIME_LABEL_MAX = 60;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `{ toConfirm: true }` when a stored flag says so, else nothing. */
export const toConfirmIf = (v: unknown): { readonly toConfirm?: true } =>
  v === true ? { toConfirm: true } : {};

/** The statuses a charge can carry, in the order they are offered, and what each prints. */
export const TOOLING_STATUSES: ReadonlyArray<{
  readonly value: ToolingStatus;
  readonly label: string;
  /** After the charge's name on the customer's copy. */
  readonly printed: string;
}> = [
  { value: "estimated", label: "Estimated", printed: "estimated" },
  { value: "on_file", label: "On file", printed: "on file" },
  { value: "paid", label: "Already paid", printed: "already paid" },
  { value: "customer", label: "Customer supplies it", printed: "supplied by you" },
  { value: "shared", label: "Shared cost", printed: "your share" },
  { value: "one_time", label: "One-time", printed: "one-time charge" },
];

/** `{ status }` when a stored one is known, else nothing. */
export const toolingStatusIf = (v: unknown): { readonly status?: ToolingStatus } => {
  const found = TOOLING_STATUSES.find((s) => s.value === v);
  return found ? { status: found.value } : {};
};

/** Tooling that exists already, RL's or the customer's: nothing to charge or have made. */
export const isFreeTooling = (status: ToolingStatus | undefined): boolean =>
  status === "on_file" || status === "paid" || status === "customer";

/**
 * A charge's name as the customer's copy prints it: "Cutting die (estimated)". The copy says every
 * one of them is one-time.
 */
export const oneTimePrintedLabel = (
  c: Pick<OneTimeCharge, "label" | "status" | "paidOnOrder">,
): string => {
  const said = TOOLING_STATUSES.find((s) => s.value === c.status);
  if (c.paidOnOrder !== undefined) return `${c.label} (already paid on order ${c.paidOnOrder})`;
  return said && said.value !== "one_time" ? `${c.label} (${said.printed})` : c.label;
};

/** What a charge comes to, for staff: "$250.00 one-time, estimated", "to be confirmed". */
export const oneTimeAmountText = (
  c: Pick<OneTimeCharge, "amount" | "toConfirm" | "status" | "paidOnOrder">,
): string => {
  if (c.paidOnOrder !== undefined) return `already paid on order ${c.paidOnOrder}: no charge`;
  const said = TOOLING_STATUSES.find((s) => s.value === c.status);
  if (said && isFreeTooling(said.value)) return `${said.label.toLowerCase()}: no charge`;
  const amount = c.toConfirm ? "to be confirmed" : `$${r2(c.amount).toFixed(2)} one-time`;
  const extra = said && said.value !== "one_time" ? ` (${said.label.toLowerCase()})` : "";
  return `${amount}${extra}, billed separately`;
};

/**
 * What a one-time charge is, from its own words: "Print plates", "Cutting die", "Freight",
 * "Set-up", anything else tooling. Converting bills it as the charge item for that kind.
 */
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
 * A field's one-time charge: its amount, "to be confirmed" when that is ticked, or $0 for
 * tooling already on file or the customer's own; none when none of these.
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
 * A die the customer is not charged for, and nobody said is on file, is a cost left out. `piece`
 * tells two dies apart ("long pieces' "), and `how` is where the quote takes it.
 */
export const dieNotSaid = (
  piece = "",
  how = "type its cost, tick To be confirmed, or say it is on file",
): string => `${DIE_NOT_SAID}${piece}die costs: ${how}.`;

/** Whether a quote's warning is `dieNotSaid`'s. */
export const isDieNotSaid = (warning: string): boolean => warning.startsWith(DIE_NOT_SAID);

/** `warnings` without one `dieNotSaid` for each die in the list of charges, which says it. */
const withoutDiesListed = (
  warnings: ReadonlyArray<string>,
  listed: ReadonlyArray<OneTimeCharge>,
): ReadonlyArray<string> => {
  let dies = listed.filter((c) => c.kind === "die").length;
  return dies === 0 ? warnings : warnings.filter((w) => !isDieNotSaid(w) || dies-- <= 0);
};

/** Tolerant read of a stored list. */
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

/** The list as the result's charges. An unnamed row is "Tooling"; an empty one is nothing. */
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

/** `charges` naming the order that paid for the ones already paid (`paid-tooling.ts`). */
const namingOrder = (
  charges: ReadonlyArray<OneTimeCharge>,
  orderNo: number | undefined,
): ReadonlyArray<OneTimeCharge> =>
  orderNo === undefined
    ? charges
    : charges.map((c) => (c.status === "paid" ? { ...c, paidOnOrder: orderNo } : c));

/** Tolerant read of `BaseInputs.toolingPaidFrom`. */
export const readPaidFrom = (v: unknown): ReadonlyArray<number> =>
  Array.isArray(v) ? v.filter((id): id is number => typeof id === "number" && id > 0) : [];

/** Tolerant read of `BaseInputs.toolingBilledAgain`. */
const readBilledAgain = (v: unknown): Pick<BaseInputs, "toolingBilledAgain"> =>
  isRecord(v) && typeof v.orderNo === "number"
    ? { toolingBilledAgain: { orderNo: v.orderNo, cancelled: v.cancelled === true } }
    : {};

/** `engine` with the list of one-time charges every quote type takes. */
export const withOneTimeCharges = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const { oneTimeCharges, toolingPaidOn, toolingPaidFrom, toolingBilledAgain } = isRecord(raw)
      ? raw
      : {};
    const list = readOneTime(oneTimeCharges);
    const from = readPaidFrom(toolingPaidFrom);
    return {
      ...inputs,
      ...(list.length === 0 ? {} : { oneTimeCharges: list }),
      ...(typeof toolingPaidOn === "number" && toolingPaidOn > 0 ? { toolingPaidOn } : {}),
      ...(from.length === 0 ? {} : { toolingPaidFrom: from }),
      ...readBilledAgain(toolingBilledAgain),
    };
  },
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const extra = asCharges(inputs.oneTimeCharges ?? []);
    return {
      ...result,
      warnings: withoutDiesListed(result.warnings, extra),
      oneTime: namingOrder([...result.oneTime, ...extra], inputs.toolingPaidOn),
    };
  },
});

/**
 * The charges an order at break `qty` pays: those every break needs, and those of the process
 * that break is made with (`OneTimeCharge.quantities`). All of them when the break is not known.
 */
export const oneTimeForQty = (
  charges: ReadonlyArray<OneTimeCharge>,
  qty: number | undefined,
): ReadonlyArray<OneTimeCharge> =>
  qty === undefined
    ? charges
    : charges.filter((c) => c.quantities === undefined || c.quantities.includes(qty));
