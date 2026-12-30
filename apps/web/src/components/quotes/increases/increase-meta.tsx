import type {
  PriceIncrease,
  PriceIncreaseCustomer,
  PriceIncreaseProductType,
  PriceIncreaseRounding,
  PriceIncreaseSpecStatus,
} from "@rl-one/domain";
import { type ReactNode, useId } from "react";
import { StatusBadge } from "@/components/app/page";
import { QField } from "@/components/quotes/fields";

export { longDate, pctText } from "./letter-wording";

/**
 * Shared bits of the price increases screens (docs/quoting.md, "Price increases").
 */

export const differs = (a: number, b: number) => Math.abs(a - b) > 1e-9;

/** A customer at a % other than the default with no reason given. */
export const needsReason = (c: PriceIncreaseCustomer, defaultPct: number) =>
  differs(c.pct, defaultPct) && c.reason.trim() === "";

/** A supplier increase's rounding of the new grade prices (OrderlineBOX PCKs005). */
export const roundingOptions: ReadonlyArray<{
  readonly value: PriceIncreaseRounding;
  readonly label: string;
}> = [
  { value: "none", label: "None" },
  { value: "nearest", label: "To the nearest dollar" },
  { value: "up", label: "Up to the next dollar" },
  { value: "down", label: "Down to the dollar" },
];

export const productTypeOptions: ReadonlyArray<{
  readonly value: PriceIncreaseProductType;
  readonly label: string;
}> = [
  { value: "all", label: "All products" },
  { value: "corrugated", label: "Corrugated only" },
  { value: "non_corrugated", label: "Non-corrugated only" },
];

export const specStatusOptions: ReadonlyArray<{
  readonly value: PriceIncreaseSpecStatus;
  readonly label: string;
}> = [
  { value: "current", label: "Live and approved" },
  { value: "live", label: "Live only" },
  { value: "pending", label: "Pending only" },
];

/** The customer increase's limits in words, e.g. "Style 201 · corrugated only"; "" for none. */
export const limitsText = (i: {
  readonly styleNo: string | null;
  readonly productType: PriceIncreaseProductType;
  readonly specStatus: PriceIncreaseSpecStatus;
  readonly stockedOnly: boolean;
  readonly raisedBefore: string | null;
  readonly excludeItems: ReadonlyArray<string>;
  readonly excludeGrades: ReadonlyArray<string>;
}) =>
  [
    i.styleNo ? `style ${i.styleNo}` : null,
    i.productType === "all"
      ? null
      : productTypeOptions.find((o) => o.value === i.productType)?.label.toLowerCase(),
    i.specStatus === "current"
      ? null
      : specStatusOptions.find((o) => o.value === i.specStatus)?.label.toLowerCase(),
    i.stockedOnly ? "with stock" : null,
    i.raisedBefore ? `raised before ${i.raisedBefore}` : null,
    i.excludeItems.length === 0
      ? null
      : i.excludeItems.length <= 3
        ? `not ${i.excludeItems.join(", ")}`
        : `not ${i.excludeItems.length} items left out`,
    i.excludeGrades.length === 0 ? null : `not made from ${i.excludeGrades.join(", ")}`,
  ]
    .filter(Boolean)
    .join(" · ");

export const kindLabel = (kind: PriceIncrease["kind"]) =>
  kind === "supplier" ? "Supplier" : "Customer";

export function IncreaseStatusBadge({ increase }: { readonly increase: PriceIncrease }) {
  if (increase.status === "draft") return <StatusBadge tone="neutral">Draft</StatusBadge>;
  if (increase.recordOnly) {
    return <StatusBadge tone="info">Recorded</StatusBadge>;
  }
  if (increase.kind === "customer") {
    // Approved ahead of its date: orders keep the old prices until it takes effect.
    return increase.inEffect ? (
      <StatusBadge tone="success">In effect</StatusBadge>
    ) : (
      <StatusBadge tone="info">Approved</StatusBadge>
    );
  }
  // Applied ahead of its date: the book keeps its prices until then.
  return increase.bookPending ? (
    <StatusBadge tone="info">Waiting</StatusBadge>
  ) : (
    <StatusBadge tone="success">Applied</StatusBadge>
  );
}

/** What approving or applying is called: a customer increase is approved, then takes effect. */
export const applyLabel = (increase: PriceIncrease) =>
  increase.recordOnly
    ? "Record increase"
    : increase.kind === "customer"
      ? "Approve increase"
      : "Apply increase";

/** A `QField` whose label names its input (`children` gets the input's id). */
export function LabelledField({
  label,
  className,
  children,
}: {
  readonly label: string;
  readonly className?: string | undefined;
  readonly children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <QField label={label} htmlFor={id} className={className}>
      {children(id)}
    </QField>
  );
}
