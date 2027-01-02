import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { XIcon } from "lucide-react";
import { useId } from "react";
import { useListed } from "@/components/customers/code-choices";
import { Labelled } from "@/components/field-box";
import { Button } from "@/components/ui/button";
import { queryIf } from "@/rpc/allowed";
import { partDetailAtom, stockPartsAtom } from "@/rpc/stock";
import { PartPicker, type PickablePart } from "./part-picker";

/**
 * A list filter on one part, chosen by part number or description; `undefined` is any part.
 * The value stays the part's id, so links that filter by `?part=` keep working.
 */
export function PartFilter({
  value,
  onChange,
  label = "Part",
}: {
  readonly value: number | undefined;
  readonly onChange: (partId: number | undefined) => void;
  readonly label?: string;
}) {
  const id = useId();
  const listed = useListed(stockPartsAtom);
  // A part past the first page of the list is looked up on its own, so its number still shows.
  const missing = value !== undefined && !listed.some((p) => p.id === value);
  const extra = useAtomValue(queryIf(missing, () => partDetailAtom(value ?? 0)));
  const found = AsyncResult.isSuccess(extra) ? extra.value : null;
  const parts: ReadonlyArray<PickablePart> = found ? [found, ...listed] : listed;
  return (
    <Labelled tight id={id} label={label} className="w-full sm:w-72">
      <div className="flex gap-1">
        <PartPicker
          id={id}
          parts={parts}
          value={value ?? 0}
          onChange={(partId) => onChange(partId > 0 ? partId : undefined)}
          placeholder="Any part"
        />
        {value !== undefined && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Clear the ${label.toLowerCase()} filter`}
            onClick={() => onChange(undefined)}
          >
            <XIcon />
          </Button>
        )}
      </div>
    </Labelled>
  );
}
