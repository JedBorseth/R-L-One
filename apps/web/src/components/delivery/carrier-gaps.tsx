import type { DeliveryMethod, FreightTerms } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";

/** How a BOL goes, as it would be saved now: the customer's usual ways where nothing was typed. */
export interface CarrierFacts {
  readonly deliveryMethod: DeliveryMethod;
  readonly freightTerms: FreightTerms;
  readonly haulier: string;
  readonly freightBillTo: string;
}

/** What a carrier or whoever pays the freight would look for on the BOL and not find, and the box. */
const gapsOf = (d: CarrierFacts): ReadonlyArray<readonly [gap: string, fix: string]> => {
  const thirdParty = d.freightTerms === "third_party";
  if (d.deliveryMethod !== "carrier") {
    return thirdParty
      ? [["Freight is billed to a third party, but no carrier takes it.", "Change one of them"]]
      : [];
  }
  return [
    ...(d.haulier.trim() === ""
      ? [["No carrier is named, so the BOL prints without one.", "Fill in Carrier"] as const]
      : []),
    ...(thirdParty && d.freightBillTo.trim() === ""
      ? [
          [
            "Freight is billed to a third party, but the BOL doesn't say who.",
            "Fill in Bill freight to",
          ] as const,
        ]
      : []),
  ];
};

/** `where`: the screen that has those boxes, when this one doesn't. */
export const carrierGaps = (d: CarrierFacts, where = ""): ReadonlyArray<string> =>
  gapsOf(d).map(([gap, fix]) => `${gap} ${fix}${where && ` ${where}`}.`);

/** Says what is missing before it is saved; it can be saved all the same. */
export function CarrierGapsWarning({
  facts,
  where,
}: {
  readonly facts: CarrierFacts | null;
  readonly where?: string;
}) {
  const gaps = facts === null ? [] : carrierGaps(facts, where);
  if (gaps.length === 0) return null;
  return (
    <div
      role="status"
      aria-label="Missing from the BOL"
      className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <ul className="grid gap-1">
        {gaps.map((gap) => (
          <li key={gap}>{gap}</li>
        ))}
      </ul>
    </div>
  );
}
