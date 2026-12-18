import type { SupplierMaterial } from "@rl-one/domain";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { SupplierPriceDialog } from "@/components/estimating/supplier-price-dialog";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { money, qty, text } from "@/lib/format";
import { supplierMaterialsAtom } from "@/rpc/estimating";

const priceColumns = (
  onEdit: ((price: SupplierMaterial) => void) | undefined,
): ReadonlyArray<Column<SupplierMaterial>> => [
  { header: "Grade", cell: (m) => m.grade },
  { header: "Supplier ref", priority: 2, cell: (m) => text(m.supplierRef) },
  { header: "Currency", priority: 3, cell: (m) => m.currencyCode },
  { header: "Contract", priority: 2, cell: (m) => (m.contractPrices ? "Contract prices" : "—") },
  { header: "Transport", cell: (m) => money(m.transportCost), numeric: true },
  {
    header: "Price per MSF by ft² band",
    cell: (m) =>
      m.bands.length === 0
        ? "—"
        : m.bands
            .map((b) => `${qty(b.fromFt2)}–${qty(b.toFt2)}: ${money(b.pricePerMsf)}`)
            .join(" · "),
    className: "max-w-lg whitespace-normal text-xs",
  },
  { header: "", cell: (m) => (m.active ? null : <StatusBadge status="inactive" />) },
  ...(onEdit
    ? [
        {
          header: "",
          cell: (m: SupplierMaterial) => (
            <Button variant="ghost" size="sm" onClick={() => onEdit(m)}>
              Edit
            </Button>
          ),
          className: "text-right",
        },
      ]
    : []),
];

/** Board grades this supplier sells, with their area price bands. */
export function BoardPrices({ code }: { readonly code: string }) {
  const atom = supplierMaterialsAtom({ supplierCode: code, includeInactive: true });
  // undefined: closed; null: adding a grade; a row: editing it.
  const [editing, setEditing] = useState<SupplierMaterial | null | undefined>(undefined);
  const canEdit = useAccess().canCall("upsertSupplierMaterial");
  return (
    <Panel
      title="Board prices"
      description="Grades this supplier sells, with area price bands"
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
            columns={priceColumns(canEdit ? setEditing : undefined)}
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
