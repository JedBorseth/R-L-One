import { type Ink, type InkType, inkPails } from "@rl-one/domain";
import type { Tone } from "@/components/app/page";
import { formatNumber } from "@/lib/format";

/** The units ink is stocked in: litres first, the default for a new ink. */
export const inkUnitOptions = [
  { value: "LTR", label: "Litres (LTR)" },
  { value: "LB", label: "Pounds (LB)" },
  { value: "KG", label: "Kilograms (KG)" },
] as const;

/** `qty` of an ink as a number of pails ("2.5"); null when it is not bought in pails. */
export const pailsText = (qty: number, pailSize: number): string | null => {
  const pails = inkPails(qty, pailSize);
  return pails === null ? null : formatNumber(pails);
};

/** "1 pail", "2.5 pails". */
export const pailsLabel = (pails: string) => `${pails} ${pails === "1" ? "pail" : "pails"}`;

export const inkTypeLabels: Record<InkType, string> = {
  stock: "Stock ink",
  customer: "Customer ink",
};

/** Where an ink stands: short for jobs, below its minimum, waiting on a PO, or fine. */
export const inkStatus = (ink: Ink): { readonly label: string; readonly tone: Tone } =>
  ink.shortForJobs
    ? { label: "To order for jobs", tone: "critical" }
    : ink.belowMin
      ? { label: "Below minimum", tone: "warning" }
      : ink.waitingForOrder
        ? { label: "On order for jobs", tone: "info" }
        : !ink.active
          ? { label: "Not in use", tone: "neutral" }
          : { label: "OK", tone: "success" };
