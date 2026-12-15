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

/**
 * Shared bits of the price increases screens (docs/quoting.md, "Price increases").
 */

/** 8 → "8%", 7.71 → "7.71%", -2.5 → "-2.5%". */
export const pctText = (pct: number) =>
  `${Number(pct.toFixed(3)).toLocaleString("en-CA", { maximumFractionDigits: 3 })}%`;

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
  ]
    .filter(Boolean)
    .join(" · ");

export const kindLabel = (kind: PriceIncrease["kind"]) =>
  kind === "supplier" ? "Supplier" : "Customer";

export function IncreaseStatusBadge({ increase }: { readonly increase: PriceIncrease }) {
  if (increase.status === "draft") return <StatusBadge tone="neutral">Draft</StatusBadge>;
  if (increase.kind === "supplier" && increase.recordOnly) {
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
  return <StatusBadge tone="success">Applied</StatusBadge>;
}

/** What approving or applying is called: a customer increase is approved, then takes effect. */
export const applyLabel = (increase: PriceIncrease) =>
  increase.kind === "customer"
    ? "Approve increase"
    : increase.recordOnly
      ? "Record increase"
      : "Apply increase";

/** "January 1, 2027" for letters. */
export const longDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-CA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
};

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
