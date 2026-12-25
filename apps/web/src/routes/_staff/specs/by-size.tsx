import type { SpecSizeMatch } from "@rl-one/domain";
import { SPEC_SIZE_TOLERANCE_16THS } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { CustomerCodeQuery, typedCustomerCode } from "@/components/customer-code-query";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter } from "@/components/filters";
import { CustomerLink, SpecLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { BoardCell } from "@/components/specs/spec-format";
import { StatusBadge } from "@/components/status-badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { inches, size, text } from "@/lib/format";
import { boolean, searchParams, string } from "@/lib/search-params";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;
/** In inches, as the screen writes it. */
const DEFAULT_TOLERANCE = String(SPEC_SIZE_TOLERANCE_16THS / 16);

/** A size as typed. A URL typed by hand (`?w=12.5`) carries a bare number, read as its text. */
const sizeText = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? String(value) : string(value);

const bySizeSearch = searchParams({
  l: sizeText,
  w: sizeText,
  d: sizeText,
  tol: sizeText,
  customer: string,
  archived: boolean,
});

export const Route = createFileRoute("/_staff/specs/by-size")({
  validateSearch: bySizeSearch,
  component: BySizePage,
});

/**
 * Inches as typed by staff, to sixteenths: "18", "18.3125", "18 5/16", "18-5/16", "5/16".
 * Null when it doesn't read as a non-negative size.
 */
function parseInches(input: string | number | undefined): number | null {
  const value = input === undefined ? undefined : String(input).trim();
  if (!value) return null;
  const mixed = value.match(/^(\d+)(?:[\s-]+(\d+)\/(\d+))?"?$/);
  const fraction = value.match(/^(\d+)\/(\d+)"?$/);
  const decimal = value.match(/^(\d*\.\d+|\d+\.?)"?$/);
  let result: number | null = null;
  if (fraction) {
    const den = Number(fraction[2]);
    result = den > 0 ? Number(fraction[1]) / den : null;
  } else if (mixed) {
    const den = mixed[3] ? Number(mixed[3]) : 1;
    result = den > 0 ? Number(mixed[1]) + (mixed[2] ? Number(mixed[2]) / den : 0) : null;
  } else if (decimal) {
    result = Number(decimal[1]);
  }
  return result === null || !Number.isFinite(result) ? null : Math.round(result * 16);
}

const columns: ReadonlyArray<Column<SpecSizeMatch>> = [
  { header: "Difference", cell: (m) => inches(m.difference16ths), numeric: true },
  { header: "Item", cell: (m) => <SpecLink specNo={m.spec.specNo} /> },
  { header: "Customer", cell: (m) => <CustomerLink code={m.spec.customerCode} /> },
  { header: "Customer ref", cell: (m) => text(m.spec.customerRef) },
  { header: "Description", cell: (m) => text(m.spec.description), className: "max-w-xs truncate" },
  { header: "Style", cell: (m) => text(m.spec.styleNo) },
  {
    header: "Board",
    cell: (m) => <BoardCell grade={m.spec.grade} flute={m.spec.fluteCode} />,
  },
  {
    header: "Size (L × W × D)",
    cell: (m) => size(m.spec.length16ths, m.spec.width16ths, m.spec.depth16ths),
  },
  { header: "Status", cell: (m) => <StatusBadge kind="spec" status={m.spec.status} /> },
];

function SizeInput({
  label,
  placeholder = "18.3125",
  value,
  onChange,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const invalid = value.trim() !== "" && parseInches(value) === null;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="w-32"
        placeholder={placeholder}
        value={value}
        aria-invalid={invalid}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function BySizePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const l = parseInches(search.l);
  const w = parseInches(search.w);
  const d = parseInches(search.d);
  const tolerance = parseInches(search.tol);

  return (
    <Page
      title="Search items by size"
      description="Items of any customer close to a size. Type inches as decimals, like 18.3125. Fractions, like 18 5/16, work too."
    >
      <Section
        title="Size"
        description={
          `Finds items whose length, width and depth are each within the tolerance of the size you ` +
          `type, closest first. Left blank, the tolerance is ${DEFAULT_TOLERANCE} inch: 8 × 6 × 3 ` +
          `finds 8 × 6.75 × 3, but not 8 × 8 × 3. Type 0 for an exact match.`
        }
      >
        <div className="space-y-4">
          <FilterBar>
            <SizeInput
              label="Length"
              value={search.l ?? ""}
              onChange={(v) => setSearch({ l: v || undefined })}
            />
            <SizeInput
              label="Width"
              value={search.w ?? ""}
              onChange={(v) => setSearch({ w: v || undefined })}
            />
            <SizeInput
              label="Depth"
              value={search.d ?? ""}
              onChange={(v) => setSearch({ d: v || undefined })}
            />
            <SizeInput
              label={`Tolerance (default ${DEFAULT_TOLERANCE})`}
              placeholder={DEFAULT_TOLERANCE}
              value={search.tol ?? ""}
              onChange={(v) => setSearch({ tol: v || undefined })}
            />
            <SearchFilter
              label="Customer code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.customer ?? ""}
              onChange={(customer) => setSearch({ customer: customer || undefined })}
            />
            <CheckboxFilter
              label="Include archived"
              checked={search.archived ?? false}
              onChange={(archived) => setSearch({ archived: archived || undefined })}
            />
          </FilterBar>
          {l === null || w === null || d === null ? (
            <p className="text-muted-foreground text-sm">
              Enter a length, width and depth to search.
            </p>
          ) : (
            <Matches
              l={l}
              w={w}
              d={d}
              tolerance={tolerance}
              customer={search.customer}
              archived={search.archived ?? false}
            />
          )}
        </div>
      </Section>
    </Page>
  );
}

function Matches({
  l,
  w,
  d,
  tolerance,
  customer,
  archived,
}: {
  l: number;
  w: number;
  d: number;
  tolerance: number | null;
  customer: string | undefined;
  archived: boolean;
}) {
  const atom = RlOneClient.query("searchSpecsBySize", {
    length16ths: l,
    width16ths: w,
    depth16ths: d,
    ...(tolerance !== null ? { tolerance16ths: tolerance } : {}),
    ...(customer ? { customerCode: typedCustomerCode(customer) } : {}),
    ...(archived ? { includeArchived: true } : {}),
    limit: LIMIT,
  });
  return (
    <CustomerCodeQuery customer={customer}>
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(m) => m.spec.specNo}
            limit={LIMIT}
            empty="No items within the tolerance."
          />
        )}
      </QueryView>
    </CustomerCodeQuery>
  );
}
