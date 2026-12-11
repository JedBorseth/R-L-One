import type { Material, SupplierMaterial } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { SupplierLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { money, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const MaterialsSearch = Schema.Struct({
  q: Schema.optional(Schema.String),
  flute: Schema.optional(Schema.String),
  inactive: Schema.optional(Schema.Boolean),
  /** Supplier prices of one grade. */
  material: Schema.optional(Schema.Number),
  supplier: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/setup/materials")({
  validateSearch: Schema.toStandardSchemaV1(MaterialsSearch),
  component: MaterialsPage,
});

/** Price bands as "0–5,000 ft²: 650.00 · …" (per MSF). */
const bandsText = (bands: SupplierMaterial["bands"]) =>
  bands.length === 0
    ? "—"
    : bands
        .map((b) => `${qty(b.fromFt2)}–${qty(b.toFt2)} ft²: ${money(b.pricePerMsf)}`)
        .join(" · ");

const supplierColumns: ReadonlyArray<Column<SupplierMaterial>> = [
  { header: "Grade", cell: (m) => m.grade },
  { header: "Supplier", cell: (m) => <SupplierLink code={m.supplierCode} /> },
  { header: "Supplier ref", cell: (m) => text(m.supplierRef) },
  { header: "Currency", cell: (m) => m.currencyCode },
  { header: "Transport", cell: (m) => money(m.transportCost), numeric: true },
  {
    header: "Price per MSF by area",
    cell: (m) => bandsText(m.bands),
    className: "max-w-md whitespace-normal text-xs",
  },
  { header: "Status", cell: (m) => <StatusBadge status={m.active ? "live" : "inactive"} /> },
];

function MaterialsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const flutesAtom = RlOneClient.query("listFlutes", {});
  const materialsAtom = RlOneClient.query("listMaterials", {
    ...(search.q ? { search: search.q } : {}),
    ...(search.flute ? { fluteCode: search.flute } : {}),
    ...(search.inactive ? { includeInactive: true } : {}),
  });
  const supplierCode = search.supplier?.trim().toUpperCase();
  const pricesAtom = RlOneClient.query("listSupplierMaterials", {
    ...(search.material ? { materialId: search.material } : {}),
    ...(supplierCode && /^[A-Z0-9]{1,10}$/.test(supplierCode) ? { supplierCode } : {}),
    ...(search.inactive ? { includeInactive: true } : {}),
  });

  const materialColumns: ReadonlyArray<Column<Material>> = [
    { header: "Grade", cell: (m) => m.grade },
    { header: "Flute", cell: (m) => text(m.fluteCode) },
    { header: "Description", cell: (m) => text(m.description) },
    { header: "lbs / MSF", cell: (m) => qty(m.lbsPerMsf), numeric: true },
    { header: "Status", cell: (m) => <StatusBadge status={m.active ? "live" : "inactive"} /> },
    {
      header: "",
      cell: (m) => (
        <Button
          variant={search.material === m.id ? "secondary" : "ghost"}
          size="sm"
          onClick={() => setSearch({ material: search.material === m.id ? undefined : m.id })}
        >
          {search.material === m.id ? "Showing prices" : "Prices"}
        </Button>
      ),
      className: "text-right",
    },
  ];

  return (
    <Page
      title="Board grades"
      description="Board grades and what each supplier charges for them (Material Prices, PCKm001)."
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
          <QueryView atom={materialsAtom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={materialColumns}
                rowKey={(m) => m.id}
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
                columns={supplierColumns}
                rowKey={(m) => m.id}
                empty="No supplier prices."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <ReadOnlyNote />
    </Page>
  );
}
