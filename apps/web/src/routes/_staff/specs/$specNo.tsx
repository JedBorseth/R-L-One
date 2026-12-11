import type {
  SalesOrderLine,
  SpecCharge,
  SpecDetail,
  SpecQtyBreak,
  SpecRouteOp,
  SpecSample,
  SpecVersionSummary,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import {
  CustomerLink,
  JobLink,
  OrderLink,
  PartLink,
  SpecLink,
  StyleLink,
} from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { date, dateTime, inches, label, money, price, qty, size, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/specs/$specNo")({
  validateSearch: Schema.toStandardSchemaV1(
    Schema.Struct({ version: Schema.optional(Schema.Number) }),
  ),
  component: SpecPage,
});

const yesNo = (value: boolean) => (value ? "Yes" : "No");

function SpecPage() {
  const params = Route.useParams();
  const search = Route.useSearch();
  const specNo = Number(params.specNo);
  if (!Number.isInteger(specNo) || specNo <= 0) {
    return (
      <Page title="Specification">
        <ErrorMessage message={`"${params.specNo}" is not a spec number.`} />
      </Page>
    );
  }
  return <SpecView specNo={specNo} version={search.version} />;
}

function SpecView({ specNo, version }: { specNo: number; version: number | undefined }) {
  const atom = RlOneClient.query("getSpec", {
    specNo,
    ...(version ? { versionNo: version } : {}),
  });

  return (
    <QueryView atom={atom}>
      {(spec) => (
        <Page
          title={
            <span className="flex flex-wrap items-center gap-2">
              Spec {spec.specNo}/{spec.versionNo}
              <StatusBadge status={spec.status} />
              {spec.archived && <StatusBadge status="inactive" className="ml-1" />}
              {spec.versionNo !== spec.latestVersion && (
                <span className="text-muted-foreground text-sm font-normal">
                  (latest is version {spec.latestVersion})
                </span>
              )}
            </span>
          }
          description={
            <span>
              <CustomerLink code={spec.customerCode} /> {spec.customerName}
              {spec.description ? ` · ${spec.description}` : ""}
            </span>
          }
        >
          <Tabs defaultValue="design">
            <TabsList className="flex-wrap">
              <TabsTrigger value="design">Design</TabsTrigger>
              <TabsTrigger value="breaks">Quantity breaks</TabsTrigger>
              <TabsTrigger value="route">Route</TabsTrigger>
              <TabsTrigger value="charges">Charges</TabsTrigger>
              <TabsTrigger value="versions">Versions</TabsTrigger>
              <TabsTrigger value="samples">Samples</TabsTrigger>
              <TabsTrigger value="orders">Orders</TabsTrigger>
            </TabsList>
            <TabsContent value="design" className="space-y-4">
              <Design spec={spec} />
            </TabsContent>
            <TabsContent value="breaks">
              <Section title="Quantity breaks" description="Cost snapshot, markup and price each.">
                <DataTable
                  rows={spec.qtyBreaks}
                  columns={breakColumns}
                  rowKey={(b) => b.seq}
                  empty="No quantity breaks."
                />
              </Section>
            </TabsContent>
            <TabsContent value="route">
              <Section title="Process route">
                <DataTable
                  rows={spec.route}
                  columns={routeColumns}
                  rowKey={(op) => op.seq}
                  empty="No route."
                />
              </Section>
            </TabsContent>
            <TabsContent value="charges">
              <Section title="Additional charges">
                <DataTable
                  rows={spec.charges}
                  columns={chargeColumns}
                  rowKey={(c) => c.id}
                  empty="No additional charges."
                />
              </Section>
            </TabsContent>
            <TabsContent value="versions">
              <Section title="Versions">
                <DataTable
                  rows={spec.versions}
                  columns={versionColumns(spec.specNo)}
                  rowKey={(v) => v.versionNo}
                />
              </Section>
            </TabsContent>
            <TabsContent value="samples">
              <Samples specNo={spec.specNo} />
            </TabsContent>
            <TabsContent value="orders">
              <Orders specNo={spec.specNo} />
            </TabsContent>
          </Tabs>
          <ReadOnlyNote />
        </Page>
      )}
    </QueryView>
  );
}

function Design({ spec: s }: { spec: SpecDetail }) {
  return (
    <>
      <Section title="Product">
        <DetailList
          items={[
            ["Customer ref", text(s.customerRef)],
            ["Alternate ref", text(s.altRef)],
            ["Description", text(s.description)],
            ["Classification", text(s.classificationCode)],
            [
              "Style",
              s.styleId ? <StyleLink styleId={s.styleId}>Style {s.styleId}</StyleLink> : "—",
            ],
            ["Size (L × W × D)", size(s.length16ths, s.width16ths, s.depth16ths)],
            ["Joint", label(s.joint)],
            ["Closure", label(s.closure)],
            ["Glue flap", inches(s.glueFlap16ths)],
            ["Delivery address", s.deliveryAddressId ? `#${s.deliveryAddressId}` : "—"],
            ["Contact", s.contactId ? `#${s.contactId}` : "—"],
            ["Price unit", s.priceUnitCode],
          ]}
        />
      </Section>
      <Section title="Board and blank">
        <DetailList
          items={[
            ["Supplier material", s.supplierMaterialId ? `#${s.supplierMaterialId}` : "—"],
            [
              "Stock board",
              s.stockBoardPartId ? (
                <PartLink partId={s.stockBoardPartId}>Part {s.stockBoardPartId}</PartLink>
              ) : (
                "—"
              ),
            ],
            ["Blank (W × L)", `${inches(s.blankWidth16ths)} × ${inches(s.blankLength16ths)}`],
            ["Number out (deckle × chop)", `${s.numberOutDeckle} × ${s.numberOutChop}`],
            ["Trim (deckle / chop)", `${inches(s.trimDeckle16ths)} / ${inches(s.trimChop16ths)}`],
            ["Die cut", s.dieCut ? `Yes${s.dieRef ? ` (${s.dieRef})` : ""}` : "No"],
          ]}
        />
      </Section>
      <Section title="Print, packing and supply">
        <DetailList
          items={[
            ["Printed", yesNo(s.printed)],
            ["Print method", label(s.printMethod)],
            ["Print ref", text(s.printRef)],
            ["Colours", s.colours.length ? s.colours.join(", ") : "—"],
            ["Pallet", `${text(s.palletTypeCode)}${s.palletQty ? ` × ${qty(s.palletQty)}` : ""}`],
            ["Bundled", s.bundled ? `Yes, ${qty(s.bundleQty)} per bundle` : "No"],
            ["Bought in", s.boughtIn ? label(s.boughtInType) : "No"],
            ["Version reason", text(s.versionReason)],
            ["Lost reason", text(s.lostReasonCode)],
            ["Created", dateTime(s.createdAt)],
            ["Updated", dateTime(s.updatedAt)],
          ]}
        />
      </Section>
      <Section title="Notes">
        <DetailList
          items={[
            ["Job notes", text(s.jobNotes)],
            ["Special requirements", text(s.specialRequirements)],
            ["External notes (on the quotation)", text(s.externalNotes)],
          ]}
        />
      </Section>
    </>
  );
}

const breakColumns: ReadonlyArray<Column<SpecQtyBreak>> = [
  { header: "Quantity", cell: (b) => qty(b.quantity), numeric: true },
  { header: "Cost / 1000", cell: (b) => money(b.totalCostPer1000), numeric: true },
  {
    header: "Markup %",
    cell: (b) => (b.markupPct == null ? "—" : qty(b.markupPct)),
    numeric: true,
  },
  { header: "Price each", cell: (b) => price(b.priceEach), numeric: true },
  { header: "Price fixed", cell: (b) => (b.priceFixed ? "Yes" : "") },
];

const routeColumns: ReadonlyArray<Column<SpecRouteOp>> = [
  { header: "Seq", cell: (op) => op.seq, numeric: true },
  { header: "Machine", cell: (op) => <span className="font-mono">{op.machineCode}</span> },
  { header: "Operation", cell: (op) => text(op.operationCode) },
  { header: "Setup (min)", cell: (op) => op.setupMinutes, numeric: true },
  { header: "Run speed (/h)", cell: (op) => qty(op.runSpeed), numeric: true },
  { header: "Operators", cell: (op) => op.operators, numeric: true },
  { header: "Outside process", cell: (op) => text(op.outsideProcessCode) },
];

const chargeColumns: ReadonlyArray<Column<SpecCharge>> = [
  { header: "Description", cell: (c) => c.description },
  { header: "Unit", cell: (c) => c.unitCode },
  { header: "Price", cell: (c) => price(c.price), numeric: true },
];

const versionColumns = (specNo: number): ReadonlyArray<Column<SpecVersionSummary>> => [
  {
    header: "Version",
    cell: (v) => <SpecLink specNo={specNo} versionNo={v.versionNo} />,
  },
  { header: "Status", cell: (v) => <StatusBadge status={v.status} /> },
  { header: "Reason", cell: (v) => text(v.versionReason) },
  { header: "Created", cell: (v) => dateTime(v.createdAt) },
];

const sampleColumns: ReadonlyArray<Column<SpecSample>> = [
  { header: "Sample", cell: (s) => s.sampleNo, numeric: true },
  { header: "Version", cell: (s) => s.versionNo, numeric: true },
  { header: "Requested", cell: (s) => `${date(s.requestedOn)} · ${text(s.requestedBy)}` },
  { header: "Due", cell: (s) => date(s.dueOn) },
  { header: "Qty", cell: (s) => qty(s.quantity), numeric: true },
  { header: "Notes", cell: (s) => text(s.notes), className: "max-w-xs whitespace-normal" },
  { header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
  {
    header: "Reply",
    cell: (s) =>
      s.repliedOn ? `${date(s.repliedOn)} · ${text(s.repliedBy)}: ${text(s.replyNotes)}` : "—",
    className: "max-w-xs whitespace-normal",
  },
];

function Samples({ specNo }: { specNo: number }) {
  const atom = RlOneClient.query("listSpecSamples", { specNo });
  return (
    <Section title="Samples">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable rows={rows} columns={sampleColumns} rowKey={(s) => s.id} empty="No samples." />
        )}
      </QueryView>
    </Section>
  );
}

const orderColumns: ReadonlyArray<Column<SalesOrderLine>> = [
  {
    header: "Order / line",
    cell: (l) => (
      <OrderLink orderNo={l.orderNo}>
        {l.orderNo}/{l.lineNo}
      </OrderLink>
    ),
  },
  { header: "Version", cell: (l) => l.versionNo ?? "—", numeric: true },
  { header: "Ordered", cell: (l) => date(l.orderDate) },
  { header: "Customer PO", cell: (l) => text(l.customerPo) },
  { header: "Qty", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Price", cell: (l) => `${price(l.price)} ${l.priceUnitCode}`, numeric: true },
  { header: "Value", cell: (l) => money(l.lineValue), numeric: true },
  { header: "Due", cell: (l) => date(l.dueOn) },
  { header: "Despatched", cell: (l) => qty(l.despatchedQty), numeric: true },
  { header: "Job", cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—") },
  { header: "Status", cell: (l) => <StatusBadge status={l.status} /> },
];

function Orders({ specNo }: { specNo: number }) {
  const atom = RlOneClient.query("listOrderLines", { specNo, limit: 200 });
  return (
    <Section title="Order history" description="Every order line of this spec, any version.">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={orderColumns}
            rowKey={(l) => l.id}
            limit={200}
            empty="Never ordered."
          />
        )}
      </QueryView>
    </Section>
  );
}
