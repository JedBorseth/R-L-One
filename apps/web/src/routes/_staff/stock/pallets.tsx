import type { Code, StockPallet } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter } from "@/components/filters";
import { JobLink, PartLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { dateTime, money, price, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const PalletsSearch = Schema.Struct({
  part: Schema.optional(Schema.Number),
  location: Schema.optional(Schema.String),
  job: Schema.optional(Schema.Number),
  free: Schema.optional(Schema.Boolean),
  closed: Schema.optional(Schema.Boolean),
});

export const Route = createFileRoute("/_staff/stock/pallets")({
  validateSearch: Schema.toStandardSchemaV1(PalletsSearch),
  component: PalletsPage,
});

const columns: ReadonlyArray<Column<StockPallet>> = [
  { header: "Pallet", cell: (p) => <span className="font-mono">{p.id}</span> },
  { header: "Part", cell: (p) => <PartLink partId={p.partId}>{p.partNo}</PartLink> },
  { header: "Location", cell: (p) => text(p.locationCode) },
  { header: "Type", cell: (p) => text(p.palletTypeCode) },
  { header: "Reference", cell: (p) => text(p.reference) },
  { header: "Quantity", cell: (p) => qty(p.quantity), numeric: true },
  { header: "Unit cost", cell: (p) => price(p.unitCost), numeric: true },
  { header: "Value", cell: (p) => money(p.quantity * p.unitCost), numeric: true },
  { header: "Job", cell: (p) => (p.worksOrderNo ? <JobLink woNo={p.worksOrderNo} /> : "Free") },
  { header: "Created", cell: (p) => dateTime(p.createdAt) },
  { header: "Closed", cell: (p) => dateTime(p.closedAt) },
];

const positiveInt = (value: string) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

function PalletsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listPallets", {
    ...(search.part ? { partId: search.part } : {}),
    ...(search.job ? { worksOrderNo: search.job } : {}),
    ...(search.location ? { locationCode: search.location as typeof Code.Type } : {}),
    ...(search.free ? { freeOnly: true } : {}),
    ...(search.closed ? { includeClosed: true } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Pallets"
      description="Location Stock (PCKp046): every pallet by part, job and location."
    >
      <Section title="Pallets">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Location"
              placeholder="Location code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.location ?? ""}
              onChange={(location) => setSearch({ location: location || undefined })}
            />
            <SearchFilter
              label="Works order"
              placeholder="Job number"
              className="grid w-full gap-1.5 sm:w-36"
              value={search.job ? String(search.job) : ""}
              onChange={(job) => setSearch({ job: positiveInt(job) })}
            />
            <SearchFilter
              label="Part id"
              placeholder="Part id"
              className="grid w-full gap-1.5 sm:w-28"
              value={search.part ? String(search.part) : ""}
              onChange={(part) => setSearch({ part: positiveInt(part) })}
            />
            <CheckboxFilter
              label="Free only"
              checked={search.free ?? false}
              onChange={(free) => setSearch({ free: free || undefined })}
            />
            <CheckboxFilter
              label="Include closed"
              checked={search.closed ?? false}
              onChange={(closed) => setSearch({ closed: closed || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(pallets) => (
              <DataTable
                rows={pallets}
                columns={columns}
                rowKey={(p) => p.id}
                limit={LIMIT}
                empty="No pallets match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
