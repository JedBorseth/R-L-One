import { useAtomValue } from "@effect/atom-react";
import type { Quote, SpecComponentInput } from "@rl-one/domain";
import { isItemNo } from "@rl-one/domain/literals";
import { isPickedPart, type KittingInputs, kittingPartCost } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { ItemNumberField } from "@/components/kits/item-number-field";
import { PartPicker } from "@/components/stock/part-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { queryIf } from "@/rpc/allowed";
import { kitPartCostsQuery } from "@/rpc/quote-workflow";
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
  /** The quote the part was priced on: its item fills in once that quote has become one. */
  readonly quoteNo?: number;
}

export const newComponentRow = (kind: ComponentRow["kind"] = "spec"): ComponentRow => ({
  key: crypto.randomUUID(),
  kind,
  specNo: "",
  partId: 0,
  qtyPerKit: "1",
  unitCost: "",
});

/** The items and bought-in parts the quote itself says go in the kit (`KittingInputs.parts`). */
const quotedRows = (quote: Pick<Quote, "quoteType" | "inputs">): ReadonlyArray<ComponentRow> => {
  if (quote.quoteType !== "kitting") return [];
  const parts = (quote.inputs as Partial<KittingInputs> | null)?.parts ?? [];
  return parts.filter(isPickedPart).map((p) => {
    const cost = kittingPartCost(p, 1) ?? undefined;
    return {
      ...newComponentRow(p.kind === "part" ? "part" : "spec"),
      ...(p.kind === "quote" && p.quoteNo ? { quoteNo: p.quoteNo } : {}),
      specNo: p.kind === "item" ? p.itemNo.trim().toUpperCase() : "",
      partId: p.kind === "part" ? p.partId : 0,
      qtyPerKit: String(p.per),
      unitCost: p.kind === "part" && cost !== undefined ? String(cost) : "",
    };
  });
};

/**
 * The quotes a kit's parts are still on, and the item each has become (null for none yet): the
 * rows of those that have one take its number.
 */
export const useQuotedParts = (
  rows: ReadonlyArray<ComponentRow>,
  onChange: (rows: ReadonlyArray<ComponentRow>) => void,
): ReadonlyArray<{ readonly quoteNo: number; readonly name: string }> => {
  const quoteNos = [...new Set(rows.flatMap((r) => (r.quoteNo ? [r.quoteNo] : [])))];
  const looked = useAtomValue(
    queryIf(quoteNos.length > 0, () => kitPartCostsQuery([], [], quoteNos)),
  );
  const found = AsyncResult.isSuccess(looked) ? (looked.value ?? []) : [];
  const itemOf = (row: ComponentRow) =>
    row.specNo === "" ? (found.find((f) => f.quoteNo === row.quoteNo)?.itemNo ?? null) : null;
  const fillable = rows.some((r) => r.quoteNo !== undefined && itemOf(r) !== null);
  useEffect(() => {
    if (!fillable) return;
    onChange(
      rows.map((r) => {
        const item = r.quoteNo === undefined ? null : itemOf(r);
        // Filled in once: a number cleared or changed after that is somebody's own.
        if (item === null) return r;
        const { quoteNo: _, ...rest } = r;
        return { ...rest, specNo: item };
      }),
    );
  });
  return found.flatMap((f) =>
    f.quoteNo !== null && f.itemNo === null && rows.some((r) => r.quoteNo === f.quoteNo)
      ? [{ quoteNo: f.quoteNo, name: f.name }]
      : [],
  );
};

/**
 * What a kitted quote starts with: what the quote says is in it, else, when it is a part of a
 * multi-part quote, the items its other parts became, with how many go in one. A part with no
 * item yet is left to add.
 */
export const kitRowsOf = (
  quote: Pick<Quote, "quoteNo" | "set" | "quoteType" | "inputs">,
): ReadonlyArray<ComponentRow> => {
  const quoted = quotedRows(quote);
  if (quoted.length > 0) return quoted;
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
    if (row.quoteNo !== undefined && row.specNo.trim() === "") {
      return {
        error: `Component ${index + 1} is still a quote: convert that one first, or pick another item or remove the row.`,
      };
    }
    if (row.kind === "spec" ? row.specNo.trim() === "" : row.partId === 0) continue;
    const qtyPerKit = Number(row.qtyPerKit);
    if (!Number.isFinite(qtyPerKit) || qtyPerKit <= 0) {
      return { error: `Component ${index + 1}: enter how many go in one kit.` };
    }
    if (row.kind === "spec") {
      const specNo = row.specNo.trim().toUpperCase();
      if (!isItemNo(specNo)) {
        return {
          error: `Component ${index + 1}: pick the item, or type its number, like CPP1001.`,
        };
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
 * What to do about pieces that are not items yet: a kit is ordered with items, so each has to be
 * made one first. Names the parts of a multi-part quote that still wait.
 */
export function PiecesNotMade({
  quote,
  quoted,
  onLeave,
}: {
  readonly quote: Pick<Quote, "quoteNo" | "set" | "customerCode">;
  /** The parts the kit was priced on that are still quotes (`useQuotedParts`). */
  readonly quoted: ReadonlyArray<{ readonly quoteNo: number; readonly name: string }>;
  readonly onLeave: () => void;
}) {
  const waiting = [
    ...(quote.set?.parts ?? []).filter((p) => p.quoteNo !== quote.quoteNo && p.specNo === null),
    ...quoted.map((q) => ({ quoteNo: q.quoteNo, reference: `for ${q.name}` })),
  ];
  const link = "font-medium underline underline-offset-4";
  if (waiting.length > 0) {
    return (
      <p className="text-warning-ink text-xs">
        Not items yet:{" "}
        {waiting.map((p, i) => (
          <span key={p.quoteNo}>
            {i > 0 && ", "}
            <Link
              to="/quotes/$quoteNo"
              params={{ quoteNo: String(p.quoteNo) }}
              onClick={onLeave}
              className={link}
            >
              quote {p.reference}
            </Link>
          </span>
        ))}
        . Convert each one first, without its order, then come back: they will be listed here.
      </p>
    );
  }
  return (
    <p className="text-muted-foreground text-xs">
      A piece that isn't an item yet has to be one first.{" "}
      <Link
        to="/quotes/new"
        search={quote.customerCode === null ? {} : { customer: quote.customerCode }}
        onClick={onLeave}
        className={link}
      >
        Quote it on its own
      </Link>
      , convert that quote with the order unticked and approve the item, then come back and search
      for it here. Or untick this order, and list the components on the kit's item later.
    </p>
  );
}

/**
 * What goes into one kit (docs/quote-to-invoice-gaps.md 1.4): items made or stocked here and
 * bought-in parts, each with how many a kit takes. It starts from what the quote was priced on.
 */
export function KitComponentsField({
  rows,
  customerCode,
  onChange,
  seesCosts,
}: {
  readonly rows: ReadonlyArray<ComponentRow>;
  /** Whose items a kit takes; null while the quote has no customer. */
  readonly customerCode: string | null;
  readonly onChange: (rows: ReadonlyArray<ComponentRow>) => void;
  readonly seesCosts: boolean;
}) {
  const parts = AsyncResult.getOrElse(useAtomValue(partsOfKindAtom("other")), () => []);
  const update = (key: string, patch: Partial<ComponentRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  /** The line just added: the cursor goes to it, for its name to be typed. */
  const [added, setAdded] = useState<string | null>(null);
  const add = (row: ComponentRow) => {
    setAdded(row.key);
    onChange([...rows, row]);
  };
  return (
    <div className="grid gap-2">
      {rows.map((row, index) => {
        const n = index + 1;
        return (
          <div key={row.key} className="grid gap-2">
            {row.kind === "part" && (
              <PartPicker
                startOpen={row.key === added}
                id={`convert-component-${row.key}`}
                parts={parts}
                value={row.partId}
                onChange={(partId) => update(row.key, { partId })}
                placeholder={`Choose bought-in part ${n}…`}
              />
            )}
            <div className="grid grid-cols-[1fr_6rem_2.25rem] gap-2">
              {row.kind === "spec" ? (
                <ItemNumberField
                  autoFocus={row.key === added}
                  label={`Component ${n} item`}
                  value={row.specNo}
                  customerCode={customerCode}
                  onChange={(specNo) => update(row.key, { specNo })}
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
        <Button type="button" variant="outline" size="sm" onClick={() => add(newComponentRow())}>
          <PlusIcon />
          Add item
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => add(newComponentRow("part"))}
        >
          <PlusIcon />
          Add bought-in part
        </Button>
      </div>
    </div>
  );
}
