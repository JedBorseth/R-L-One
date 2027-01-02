import { materialOptionLabel } from "@rl-one/domain";
import { useListed } from "@/components/customers/code-choices";
import { stockMaterialsAtom } from "@/rpc/stock";
import { PickList } from "./pick-list";

/** A searchable chooser of the board grades: there are too many to scroll through. */
export function GradePicker({
  id,
  value,
  onChange,
}: {
  readonly id: string;
  /** The material's id as text; "" for none chosen. */
  readonly value: string;
  readonly onChange: (id: string) => void;
}) {
  const materials = useListed(stockMaterialsAtom);
  return (
    <PickList
      id={id}
      rows={materials}
      picked={materials.find((m) => String(m.id) === value)}
      keyOf={(m) => m.id}
      searchText={(m) => `${materialOptionLabel(m)} ${m.id}`}
      onPick={(m) => onChange(String(m.id))}
      chosen={(m) => <span className="truncate">{materialOptionLabel(m)}</span>}
      placeholder="Choose the grade"
      searchPlaceholder="Search grade, e.g. 32 C…"
      none="No grade matches."
      listClass="min-w-72"
    >
      {materialOptionLabel}
    </PickList>
  );
}
