import type { SupplierMaterial } from "@rl-one/domain";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { shownIf } from "@/components/customers/shown-if";
import { type Column, DataTable } from "@/components/data-table";
import { moneyIn } from "@/components/money-in";
import { OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { type RateFor, useCadRates } from "@/lib/cad-rates";
import { money, qty } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { supplierMaterialsAtom } from "@/rpc/estimating";

const SupplierPriceDialog = openedLater(() =>
  import("@/components/estimating/supplier-price-dialog").then((m) => m.SupplierPriceDialog),
);

/** An area band, as a heading: "0–1,000 ft²". */
const bandLabel = (b: { readonly fromFt2: number; readonly toFt2: number }) =>
  `${qty(b.fromFt2)}–${qty(b.toFt2)} ft²`;

/** Every area band the grades are priced in, smallest first: a column each. */
const bandsOf = (rows: ReadonlyArray<SupplierMaterial>) => {
  const bands = new Map(rows.flatMap((m) => m.bands).map((b) => [bandLabel(b), b]));
  return [...bands].sort(([, a], [, b]) => a.fromFt2 - b.fromFt2 || a.toFt2 - b.toFt2);
};

const priceColumns = (
  rows: ReadonlyArray<SupplierMaterial>,
  onEdit: ((price: SupplierMaterial) => void) | undefined,
  buying: RateFor,
): ReadonlyArray<Column<SupplierMaterial>> => [
  { header: "Grade", cell: (m) => m.grade, sort: (m) => m.grade },
  { header: "Supplier ref", priority: 2, cell: (m) => <OneLine text={m.supplierRef} /> },
  { header: "Currency", priority: 3, cell: (m) => m.currencyCode, sort: (m) => m.currencyCode },
  { header: "Contract", priority: 2, cell: (m) => (m.contractPrices ? "Contract prices" : "—") },
  {
    header: "Transport",
    cell: (m) => moneyIn(m.transportCost, buying(m), money),
    numeric: true,
    sort: (m) => m.transportCost,
  },
  ...bandsOf(rows).map(([label]): Column<SupplierMaterial> => {
    const priceOf = (m: SupplierMaterial) =>
      m.bands.find((b) => bandLabel(b) === label)?.pricePerMsf;
    return {
      header: label,
      priority: 1,
      numeric: true,
      cell: (m) => moneyIn(priceOf(m), buying(m), money),
      sort: priceOf,
    };
  }),
  {
    header: "Status",
    cell: (m) => <StatusBadge status={m.active ? "active" : "inactive"} />,
    sort: (m) => (m.active ? "Active" : "Inactive"),
  },
  ...shownIf<Column<SupplierMaterial>>(onEdit !== undefined, {
    header: "",
    cell: (m) => (
      <Button variant="ghost" size="sm" onClick={() => onEdit?.(m)}>
        Edit
      </Button>
    ),
    className: "text-right",
  }),
];

/** Board grades this supplier sells, with their area price bands. */
export function BoardPrices({ code }: { readonly code: string }) {
  const atom = supplierMaterialsAtom({ supplierCode: code, includeInactive: true });
  // undefined: closed; null: adding a grade; a row: editing it.
  const [editing, setEditing] = useState<SupplierMaterial | null | undefined>(undefined);
  const { buying } = useCadRates();
  const canEdit = useAccess().canCall("upsertSupplierMaterial");
  return (
    <Panel
      title="Board prices"
      description="Grades this supplier sells, with its price per MSF in each area band"
      action={
        canEdit && (
          <Button variant="outline" size="sm" onClick={() => setEditing(null)}>
            <PlusIcon />
            Add grade price
          </Button>
        )
      }
    >
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={priceColumns(rows, canEdit ? setEditing : undefined, buying)}
            rowKey={(m) => m.id}
            onRowClick={canEdit ? setEditing : undefined}
            empty="No board grades from this supplier."
          />
        )}
      </QueryView>
      <SupplierPriceDialog
        open={editing !== undefined}
        price={editing ?? null}
        supplierCode={code}
        onOpenChange={(open) => {
          if (!open) setEditing(undefined);
        }}
      />
    </Panel>
  );
}
