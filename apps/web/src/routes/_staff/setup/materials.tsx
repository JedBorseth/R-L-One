import {
  boardTestLabel,
  boardTypeLabels,
  type Material,
  type SupplierMaterial,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { ListPlusIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { combinationLine } from "@/components/estimating/board-combination";
import { MaterialDialog } from "@/components/estimating/material-dialog";
import { StandardGradesDialog } from "@/components/estimating/standard-grades-dialog";
import { SupplierPriceDialog } from "@/components/estimating/supplier-price-dialog";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { SupplierLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { CutText } from "@/components/setup/cut-text";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { money, qty, text } from "@/lib/format";
import { boolean, number, searchParams, string } from "@/lib/search-params";
import { flutesAtom, materialsAtom, supplierMaterialsAtom } from "@/rpc/estimating";

const materialsSearch = searchParams({
  q: string,
  flute: string,
  inactive: boolean,
  /** Supplier prices of one grade. */
  material: number,
  supplier: string,
});

export const Route = createFileRoute("/_staff/setup/materials")({
  validateSearch: materialsSearch,
  component: MaterialsPage,
});

/** Price bands as "0–5,000 ft²: 650.00 · …" (per MSF). */
const bandsText = (bands: SupplierMaterial["bands"]) =>
  bands.length === 0
    ? "—"
    : bands
        .map((b) => `${qty(b.fromFt2)}–${qty(b.toFt2)} ft²: ${money(b.pricePerMsf)}`)
        .join(" · ");

/**
 * The supplier price columns. The transport cost and prices are costs, shown only with
 * `seeCosts`; Edit only with `onEdit` (staff who can change supplier prices).
 */
const supplierColumns = (
  onEdit: ((price: SupplierMaterial) => void) | null,
  seeCosts: boolean,
): ReadonlyArray<Column<SupplierMaterial>> => [
  { header: "Grade", cell: (m) => m.grade, sort: (m) => m.grade },
  {
    header: "Supplier",
    cell: (m) => <SupplierLink code={m.supplierCode} />,
    sort: (m) => m.supplierCode,
  },
  {
    header: "Supplier ref",
    cell: (m) => text(m.supplierRef),
    sort: (m) => m.supplierRef,
    priority: 2,
  },
  {
    header: "Currency",
    cell: (m) => m.currencyCode,
    sort: (m) => m.currencyCode,
    priority: 1,
  },
  {
    header: "Contract",
    cell: (m) => (m.contractPrices ? "Contract prices" : "—"),
    sort: (m) => (m.contractPrices ? 0 : 1),
    priority: 3,
  },
  ...(seeCosts
    ? [
        {
          header: "Transport",
          cell: (m: SupplierMaterial) => money(m.transportCost),
          sort: (m: SupplierMaterial) => m.transportCost,
          numeric: true,
        },
        {
          header: "Price per MSF by area",
          cell: (m: SupplierMaterial) => (
            <CutText className="max-w-sm text-xs">{bandsText(m.bands)}</CutText>
          ),
          sort: (m: SupplierMaterial) => m.bands[0]?.pricePerMsf,
        },
      ]
    : []),
  {
    header: "Status",
    cell: (m) => <StatusBadge status={m.active ? "live" : "inactive"} />,
    sort: (m) => (m.active ? 0 : 1),
  },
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

/** Which dialog is open: a grade (new or existing) or a supplier price (new or existing). */
type Editing =
  | { readonly kind: "material"; readonly material: Material | null }
  | { readonly kind: "standard" }
  | { readonly kind: "price"; readonly price: SupplierMaterial | null }
  | null;

function MaterialsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const [editing, setEditing] = useState<Editing>(null);
  const access = useAccess();
  const seeCosts = access.can("costs.view");
  const canEditGrade = access.canCall("updateMaterial");
  const canEditPrice = access.canCall("upsertSupplierMaterial");
  const closeDialog = (open: boolean) => {
    if (!open) setEditing(null);
  };

  const gradesAtom = materialsAtom({
    ...(search.q ? { search: search.q } : {}),
    ...(search.flute ? { fluteCode: search.flute } : {}),
    ...(search.inactive ? { includeInactive: true } : {}),
  });
  const supplierCode = search.supplier?.trim().toUpperCase();
  const pricesAtom = supplierMaterialsAtom({
    ...(search.material ? { materialId: search.material } : {}),
    ...(supplierCode && /^[A-Z0-9]{1,10}$/.test(supplierCode) ? { supplierCode } : {}),
    ...(search.inactive ? { includeInactive: true } : {}),
  });

  const materialColumns: ReadonlyArray<Column<Material>> = [
    { header: "Grade", cell: (m) => m.grade, sort: (m) => m.grade },
    { header: "Flute", cell: (m) => text(m.fluteCode), sort: (m) => m.fluteCode },
    { header: "Test", cell: (m) => text(boardTestLabel(m)), sort: boardTestLabel },
    {
      header: "Board type",
      cell: (m) => boardTypeLabels[m.boardType],
      sort: (m) => boardTypeLabels[m.boardType],
      priority: 2,
    },
    {
      header: "Description",
      cell: (m) => text(m.description),
      sort: (m) => m.description,
      wrap: true,
    },
    {
      header: "Linerboard combination",
      cell: (m) => <CutText className="max-w-80">{combinationLine(m.boardCombination)}</CutText>,
      sort: (m) => combinationLine(m.boardCombination),
      priority: 3,
    },
    {
      header: "lbs / MSF",
      cell: (m) => qty(m.lbsPerMsf),
      sort: (m) => m.lbsPerMsf || null,
      numeric: true,
    },
    {
      header: "Status",
      cell: (m) => <StatusBadge status={m.active ? "live" : "inactive"} />,
      sort: (m) => (m.active ? 0 : 1),
    },
    {
      header: "",
      cell: (m) => (
        <div className="flex justify-end gap-2">
          {canEditGrade && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditing({ kind: "material", material: m })}
            >
              Edit
            </Button>
          )}
          <Button
            variant={search.material === m.id ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setSearch({ material: search.material === m.id ? undefined : m.id })}
          >
            {search.material === m.id ? "Showing prices" : "Prices"}
          </Button>
        </div>
      ),
      className: "text-right",
    },
  ];

  return (
    <Page
      title="Board grades"
      description="Board grades with their ECT or burst test, and what each supplier charges for them."
      actions={
        <>
          {access.canCall("addStandardMaterials") && (
            <Button variant="outline" onClick={() => setEditing({ kind: "standard" })}>
              <ListPlusIcon />
              Add standard grades
            </Button>
          )}
          {access.canCall("createMaterial") && (
            <Button onClick={() => setEditing({ kind: "material", material: null })}>
              <PlusIcon />
              New board grade
            </Button>
          )}
        </>
      }
    >
      <Section title="Grades">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Search"
              placeholder="Grade or description"
              value={search.q ?? ""}
              onChange={(q) => setSearch({ q: q || undefined })}
            />
            <QueryView atom={flutesAtom} loading={null}>
              {(flutes) => (
                <SelectFilter
                  label="Flute"
                  value={search.flute}
                  options={flutes.map(
                    (f) => [f.code, `${f.code} ${f.description}`.trim()] as const,
                  )}
                  onChange={(flute) => setSearch({ flute })}
                />
              )}
            </QueryView>
            <CheckboxFilter
              label="Include inactive"
              checked={search.inactive ?? false}
              onChange={(inactive) => setSearch({ inactive: inactive || undefined })}
            />
          </FilterBar>
          <QueryView atom={gradesAtom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={materialColumns}
                rowKey={(m) => m.id}
                onRowClick={
                  canEditGrade
                    ? (material) => setEditing({ kind: "material", material })
                    : undefined
                }
                empty="No board grades yet."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <Section
        title="Supplier prices"
        description={
          search.material
            ? "Prices of the selected grade. Click its Prices button again to show every grade."
            : "Up to 10 area bands per grade and supplier, price per 1000 ft²."
        }
        actions={
          canEditPrice && (
            <Button variant="outline" onClick={() => setEditing({ kind: "price", price: null })}>
              <PlusIcon />
              Add supplier price
            </Button>
          )
        }
      >
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Supplier code"
              placeholder="e.g. ZZMILL"
              value={search.supplier ?? ""}
              onChange={(supplier) => setSearch({ supplier: supplier || undefined })}
            />
          </FilterBar>
          <QueryView atom={pricesAtom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={supplierColumns(
                  canEditPrice ? (price) => setEditing({ kind: "price", price }) : null,
                  seeCosts,
                )}
                rowKey={(m) => m.id}
                onRowClick={
                  canEditPrice ? (price) => setEditing({ kind: "price", price }) : undefined
                }
                empty="No supplier prices."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <MaterialDialog
        open={editing?.kind === "material"}
        material={editing?.kind === "material" ? editing.material : null}
        onOpenChange={closeDialog}
      />
      <StandardGradesDialog open={editing?.kind === "standard"} onOpenChange={closeDialog} />
      <SupplierPriceDialog
        open={editing?.kind === "price"}
        price={editing?.kind === "price" ? editing.price : null}
        materialId={search.material}
        onOpenChange={closeDialog}
      />
    </Page>
  );
}
