import {
  MAX_SUPPLIER_REQUEST_ITEMS,
  type SupplierRequest,
  type SupplierRequestItemInput,
} from "@rl-one/domain";
import { PlusIcon, XIcon } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseQuantityList } from "@/lib/quantity";

/**
 * A supplier quote request's kit list (OrderlineBOX `PCKt001dk`) as typed: each item an item
 * number or a description (or both), with up to eight quantities of its own.
 */
export interface ItemDraft {
  readonly key: number;
  readonly specNo: string;
  readonly description: string;
  readonly quantities: string;
  /** The unit its quantities are in; each (EAC) for a new item. */
  readonly unitCode: string;
}

/** Up to eight quantities an item. */
const MAX_BREAKS = 8;

let nextKey = 1;
export const blankItem = (): ItemDraft => ({
  key: nextKey++,
  specNo: "",
  description: "",
  quantities: "",
  unitCode: "EAC",
});

/** A saved request's items, to edit. */
export const draftsOf = (request: SupplierRequest): Array<ItemDraft> =>
  request.items.map((item) => {
    const breaks = request.breaks.filter((b) => b.itemSeq === item.seq);
    return {
      key: nextKey++,
      specNo: item.specNo ?? "",
      description: item.description,
      quantities: breaks.map((b) => String(b.quantity)).join(", "),
      unitCode: breaks[0]?.unitCode ?? "EAC",
    };
  });

/** The quantities typed ("1,000, 5,000", "2.5 5" thousand); null when any can't be read. */
const quantitiesOf = (text: string): ReadonlyArray<number> | null => {
  if (text.trim() === "") return [];
  const whole = parseQuantityList(text);
  if (whole) return whole;
  const parts = text
    .trim()
    .split(/\s*[,;]?\s+|\s*\/\s*/)
    .filter((part) => part !== "");
  const values = parts.map((part) => (/^\d+(\.\d+)?$/.test(part) ? Number(part) : 0));
  return values.every((v) => v > 0) ? values : null;
};

/** The items to send, or what is wrong with them. */
export const itemsToSend = (
  drafts: ReadonlyArray<ItemDraft>,
): { readonly items: Array<SupplierRequestItemInput> } | { readonly error: string } => {
  const items: Array<SupplierRequestItemInput> = [];
  for (const [index, draft] of drafts.entries()) {
    const which = drafts.length === 1 ? "" : ` for item ${index + 1}`;
    const specNo = draft.specNo.trim().toUpperCase();
    const description = draft.description.trim();
    if (!specNo && !description) {
      return {
        error:
          drafts.length === 1
            ? "Say what is to be priced."
            : `Say what item ${index + 1} is: an item number or a description.`,
      };
    }
    const quantities = quantitiesOf(draft.quantities);
    if (quantities === null) {
      return {
        error: `“${draft.quantities.trim()}” can't be read as quantities${which}: put a space between them, like 1,000 5,000.`,
      };
    }
    if (quantities.length === 0) return { error: `Enter at least one quantity${which}.` };
    if (quantities.length > MAX_BREAKS) {
      return { error: `Enter at most ${MAX_BREAKS} quantities${which}.` };
    }
    items.push({
      ...(specNo ? { specNo } : {}),
      ...(description ? { description } : {}),
      breaks: quantities.map((quantity) => ({ quantity, unitCode: draft.unitCode })),
    });
  }
  return { items };
};

/** The rows of the kit list, with a button to add another item. */
export function RequestItemsEditor({
  items,
  onChange,
}: {
  readonly items: ReadonlyArray<ItemDraft>;
  readonly onChange: (items: Array<ItemDraft>) => void;
}) {
  const id = useId();
  const set = (key: number, patch: Partial<ItemDraft>) =>
    onChange(items.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  return (
    <div className="grid gap-3">
      {items.map((item, index) => {
        const field = `${id}-${item.key}`;
        return (
          <fieldset
            key={item.key}
            className={items.length > 1 ? "grid gap-3 rounded-lg border p-3" : "grid gap-3"}
          >
            <legend className={items.length > 1 ? "px-1 text-sm font-medium" : "sr-only"}>
              Item {index + 1}
            </legend>
            {items.length > 1 && (
              <div className="-mt-2 flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove item ${index + 1}`}
                  onClick={() => onChange(items.filter((i) => i.key !== item.key))}
                >
                  <XIcon />
                  Remove
                </Button>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
              <div className="grid gap-1.5">
                <Label htmlFor={`${field}-spec`}>Item number</Label>
                <Input
                  id={`${field}-spec`}
                  placeholder="Optional"
                  value={item.specNo}
                  onChange={(e) => set(item.key, { specNo: e.target.value })}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${field}-description`}>Description</Label>
                <Input
                  id={`${field}-description`}
                  placeholder="The item's own, if left blank"
                  value={item.description}
                  onChange={(e) => set(item.key, { description: e.target.value })}
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${field}-quantities`}>
                Quantities{item.unitCode !== "EAC" ? ` (${item.unitCode})` : ""}
              </Label>
              <Input
                id={`${field}-quantities`}
                placeholder="1000, 5000, 10000"
                value={item.quantities}
                onChange={(e) => set(item.key, { quantities: e.target.value })}
              />
            </div>
          </fieldset>
        );
      })}
      {items.length < MAX_SUPPLIER_REQUEST_ITEMS && (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onChange([...items, blankItem()])}
          >
            <PlusIcon />
            Add item
          </Button>
        </div>
      )}
    </div>
  );
}
