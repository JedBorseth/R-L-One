import type { Dispatch, SetStateAction } from "react";
import { Labelled } from "@/components/field-box";
import { Input } from "@/components/ui/input";
import type { PrintRange } from "./print-search";

export type TypedRange = Record<keyof PrintRange, string>;

export const typedRange = (range: PrintRange): TypedRange => ({
  fromNo: range.fromNo?.toString() ?? "",
  toNo: range.toNo?.toString() ?? "",
  from: range.from ?? "",
  to: range.to ?? "",
});

/** Numbers from/to and dates from/to, for a print run of invoices or order acknowledgements. */
export const RangeBoxes = ({
  id,
  document,
  dated,
  typed,
  onType,
}: {
  readonly id: string;
  /** As its number's labels say it: "invoice". */
  readonly document: string;
  /** As its dates' labels say it: "Dated". */
  readonly dated: string;
  readonly typed: TypedRange;
  readonly onType: Dispatch<SetStateAction<TypedRange>>;
}) => {
  const type = (key: keyof TypedRange, text: string) =>
    onType((current) => ({ ...current, [key]: text }));
  return (
    <>
      {(
        [
          ["from", "fromNo", "From"],
          ["to", "toNo", "To"],
        ] as const
      ).map(([end, key, label]) => (
        <Labelled key={end} tight id={`${id}-${end}-no`} label={`${label} ${document} no.`}>
          <Input
            reads="text"
            id={`${id}-${end}-no`}
            inputMode="numeric"
            value={typed[key]}
            onChange={(e) => type(key, e.target.value)}
          />
        </Labelled>
      ))}
      {(["from", "to"] as const).map((end) => (
        <Labelled key={end} tight id={`${id}-${end}-date`} label={`${dated} ${end}`}>
          <Input
            id={`${id}-${end}-date`}
            type="date"
            data-shows-only
            value={typed[end]}
            onChange={(e) => type(end, e.target.value)}
          />
        </Labelled>
      ))}
    </>
  );
};
