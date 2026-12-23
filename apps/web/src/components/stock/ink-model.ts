import type { Ink, InkType } from "@rl-one/domain";
import type { Tone } from "@/components/app/page";

/** The units ink is stocked in. */
export const inkUnitOptions = [
  { value: "LB", label: "Pounds (LB)" },
  { value: "KG", label: "Kilograms (KG)" },
  { value: "LTR", label: "Litres (LTR)" },
] as const;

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
