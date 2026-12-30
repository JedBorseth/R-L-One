import { useAtomValue } from "@effect/atom-react";
import type { Quote, SpecComponentInput } from "@rl-one/domain";
import { isItemNo } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { PartPicker } from "@/components/stock/part-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { partsOfKindAtom } from "@/rpc/stock";

/** One component row in the convert dialog: an item, or a bought-in part. */
export interface ComponentRow {
  readonly key: string;
  readonly kind: "spec" | "part";
  readonly specNo: string;
  /** The bought-in part's id; 0 until one is chosen. */
  readonly partId: number;
  readonly qtyPerKit: string;
  readonly unitCost: string;
}

export const newComponentRow = (kind: ComponentRow["kind"] = "spec"): ComponentRow => ({
  key: crypto.randomUUID(),
  kind,
  specNo: "",
  partId: 0,
  qtyPerKit: "1",
  unitCost: "",
});

/**
 * What a kitted quote starts with: when it is a part of a multi-part quote, the items its other
 * parts became, with how many go in one. A part with no item yet is left to add.
 */
export const kitRowsOf = (quote: Pick<Quote, "quoteNo" | "set">): ReadonlyArray<ComponentRow> => {
  const perKit = quote.set?.parts.find((p) => p.quoteNo === quote.quoteNo)?.perSet ?? 1;
  const rows = (quote.set?.parts ?? []).flatMap((p) =>
    p.quoteNo === quote.quoteNo || p.specNo === null
      ? []
      : [{ ...newComponentRow(), specNo: p.specNo, qtyPerKit: String(p.perSet / perKit) }],
  );
  return rows.length > 0 ? rows : [newComponentRow()];
};

/**
 * The rows as the server takes them, skipping empty ones; or what is wrong with a row. A
 * bought-in part's supplier and buying terms are set on the item page afterwards.
 */
export const componentsOf = (
  rows: ReadonlyArray<ComponentRow>,
): { readonly components: Array<SpecComponentInput> } | { readonly error: string } => {
  const components: Array<SpecComponentInput> = [];
  for (const [index, row] of rows.entries()) {
    if (row.kind === "spec" ? row.specNo.trim() === "" : row.partId === 0) continue;
    const qtyPerKit = Number(row.qtyPerKit);
    if (!Number.isFinite(qtyPerKit) || qtyPerKit <= 0) {
      return { error: `Component ${index + 1}: enter how many go in one kit.` };
    }
    if (row.kind === "spec") {
      const specNo = row.specNo.trim().toUpperCase();
      if (!isItemNo(specNo)) {
        return { error: `Component ${index + 1}: enter an item number, like CPP1001.` };
      }
      components.push({ componentSpecNo: specNo, qtyPerKit });
      continue;
    }
    const unitCost = Number(row.unitCost);
    if (row.unitCost.trim() !== "" && (!Number.isFinite(unitCost) || unitCost < 0)) {
      return { error: `Component ${index + 1}: enter what one costs, or leave it empty.` };
    }
    components.push({
      componentPartId: row.partId,
      qtyPerKit,
      ...(row.unitCost.trim() === "" ? {} : { unitCost }),
    });
  }
  return { components };
};

/**
 * What goes into one kit (docs/quote-to-invoice-gaps.md 1.4): items made or stocked here and
 * bought-in parts, each with how many a kit takes. The kitted quote prices the labour only.
 */
export function KitComponentsField({
  rows,
  onChange,
  seesCosts,
}: {
  readonly rows: ReadonlyArray<ComponentRow>;
  readonly onChange: (rows: ReadonlyArray<ComponentRow>) => void;
  readonly seesCosts: boolean;
}) {
  const parts = AsyncResult.getOrElse(useAtomValue(partsOfKindAtom("other")), () => []);
  const update = (key: string, patch: Partial<ComponentRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div className="grid gap-2">
      {rows.map((row, index) => {
        const n = index + 1;
        return (
          <div key={row.key} className="grid gap-2">
            {row.kind === "part" && (
              <PartPicker
                id={`convert-component-${row.key}`}
                parts={parts}
                value={row.partId}
                onChange={(partId) => update(row.key, { partId })}
                placeholder={`Choose bought-in part ${n}…`}
              />
            )}
            <div className="grid grid-cols-[1fr_6rem_2.25rem] gap-2">
              {row.kind === "spec" ? (
                <Input
                  aria-label={`Component ${n} item`}
                  autoCapitalize="characters"
                  placeholder="Item number"
                  value={row.specNo}
                  onChange={(e) => update(row.key, { specNo: e.target.value })}
                  className="font-mono"
                />
              ) : (
                <Input
                  aria-label={`Component ${n} cost each`}
                  type="number"
                  min={0}
                  step="any"
                  placeholder="$ each"
                  value={row.unitCost}
                  disabled={!seesCosts}
                  onChange={(e) => update(row.key, { unitCost: e.target.value })}
                  className="tabular"
                />
              )}
              <Input
                aria-label={`Component ${n} per kit`}
                type="number"
                min={0}
                step="any"
                value={row.qtyPerKit}
                onChange={(e) => update(row.key, { qtyPerKit: e.target.value })}
                className="tabular"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove component ${n}`}
                onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
              >
                <Trash2Icon />
              </Button>
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...rows, newComponentRow()])}
        >
          <PlusIcon />
          Add item
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...rows, newComponentRow("part")])}
        >
          <PlusIcon />
          Add bought-in part
        </Button>
      </div>
    </div>
  );
}
