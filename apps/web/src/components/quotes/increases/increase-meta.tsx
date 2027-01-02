import type {
  PriceIncrease,
  PriceIncreaseCustomer,
  PriceIncreaseProductType,
  PriceIncreaseRounding,
  PriceIncreaseSpecStatus,
} from "@rl-one/domain";
import { type ComponentProps, type ReactNode, useId } from "react";
import { StatusBadge } from "@/components/app/page";
import { QField } from "@/components/quotes/fields";
import { Input } from "@/components/ui/input";

export const differs = (a: number, b: number) => Math.abs(a - b) > 1e-9;

export const needsReason = (c: PriceIncreaseCustomer, defaultPct: number) =>
  differs(c.pct, defaultPct) && c.reason.trim() === "";

type Options<T> = ReadonlyArray<{ readonly value: T; readonly label: string }>;

/** OrderlineBOX PCKs005. */
export const roundingOptions: Options<PriceIncreaseRounding> = [
  { value: "none", label: "None" },
  { value: "nearest", label: "To the nearest dollar" },
  { value: "up", label: "Up to the next dollar" },
  { value: "down", label: "Down to the dollar" },
];

export const productTypeOptions: Options<PriceIncreaseProductType> = [
  { value: "all", label: "All products" },
  { value: "corrugated", label: "Corrugated only" },
  { value: "non_corrugated", label: "Non-corrugated only" },
];

export const specStatusOptions: Options<PriceIncreaseSpecStatus> = [
  { value: "current", label: "Live and approved" },
  { value: "live", label: "Live only" },
  { value: "pending", label: "Pending only" },
];

export const labelIn = <T,>(options: Options<T>, value: T) =>
  options.find((o) => o.value === value)!.label;

/** With its dates as typed. */
export type CustomerIncreaseDraft = Omit<PriceIncrease, "effectiveDate" | "raisedBefore"> & {
  readonly effectiveDate: string;
  readonly raisedBefore: string | null;
};

export interface DraftProps {
  readonly draft: CustomerIncreaseDraft;
  readonly set: <K extends keyof CustomerIncreaseDraft>(
    key: K,
    value: CustomerIncreaseDraft[K],
  ) => void;
  readonly readOnly: boolean;
}

export const limitsText = (i: CustomerIncreaseDraft) =>
  [
    i.styleNo && `style ${i.styleNo}`,
    i.productType !== "all" && labelIn(productTypeOptions, i.productType).toLowerCase(),
    i.specStatus !== "current" && labelIn(specStatusOptions, i.specStatus).toLowerCase(),
    i.stockedOnly && "with stock",
    i.raisedBefore && `raised before ${i.raisedBefore}`,
    i.excludeItems.length > 3
      ? `not ${i.excludeItems.length} items left out`
      : i.excludeItems.length > 0 && `not ${i.excludeItems.join(", ")}`,
    i.excludeGrades.length > 0 && `not made from ${i.excludeGrades.join(", ")}`,
  ]
    .filter(Boolean)
    .join(" · ");

export const kindLabel = (kind: PriceIncrease["kind"]) =>
  kind === "supplier" ? "Supplier" : "Customer";

export function IncreaseStatusBadge({ increase }: { readonly increase: PriceIncrease }) {
  const { status, recordOnly, kind, inEffect, bookPending } = increase;
  if (status === "draft") return <StatusBadge tone="neutral">Draft</StatusBadge>;
  if (recordOnly) return <StatusBadge tone="info">Recorded</StatusBadge>;
  const waits = kind === "customer" ? !inEffect : bookPending;
  const [started, waiting] =
    kind === "customer" ? ["In effect", "Approved"] : ["Applied", "Waiting"];
  return <StatusBadge tone={waits ? "info" : "success"}>{waits ? waiting : started}</StatusBadge>;
}

export const applyVerb = ({ recordOnly, kind }: PriceIncrease) =>
  recordOnly ? "Record" : kind === "customer" ? "Approve" : "Apply";

export function LabelledField({
  children,
  ...field
}: Omit<ComponentProps<typeof QField>, "htmlFor" | "children"> & {
  readonly children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <QField {...field} htmlFor={id}>
      {children(id)}
    </QField>
  );
}

export function LabelledInput({
  label,
  fieldClass,
  onValue,
  ...input
}: {
  readonly label: string;
  readonly fieldClass?: string;
  readonly onValue: (value: string) => void;
} & Omit<ComponentProps<typeof Input>, "id" | "onChange" | "className">) {
  return (
    <LabelledField label={label} className={fieldClass}>
      {(id) => (
        <Input id={id} className="h-9" onChange={(e) => onValue(e.target.value)} {...input} />
      )}
    </LabelledField>
  );
}
