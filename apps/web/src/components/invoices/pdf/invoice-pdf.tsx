import { Text, View } from "@react-pdf/renderer";
import type { CompanySettings, InvoiceDetail } from "@rl-one/domain";
import {
  creditsText,
  documentTitle,
  invoiceOriginMarks,
  invoicesTitle,
  invoiceTaxLabel,
  lineAdjustments,
  lineRefText,
  lineTaxText,
  perText,
  printedTaxes,
  reprintMark,
  shipmentFacts,
  statusBanner,
  taxedGoods,
  taxRegistrations,
} from "@/components/invoices/invoice-wording";
import { documentStart, type Fitting } from "@/components/pdf/kit/fit";
import type { TableFit } from "@/components/pdf/kit/fit-table";
import { itemText } from "@/components/pdf/kit/item-text";
import type { OnLayout } from "@/components/pdf/kit/layout";
import {
  capitalsLook,
  figure,
  type LinesColumn,
  LinesTable,
  under,
} from "@/components/pdf/kit/lines-table";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  boxed,
  ClosingColumns,
  closingStyle,
  type Fact,
  fact,
  MUTED,
  PdfAddress,
  PdfBanner,
  PdfFactList,
  PdfLetterhead,
  PdfSection,
  SheetPage,
  SideBySide,
  TotalRow,
} from "@/components/pdf/kit/parts";
import { LEADING, textSize, u } from "@/components/pdf/kit/theme";
import { WRAP_ANYWHERE } from "@/components/pdf/kit/wrap";
import { companyLetterhead } from "@/lib/company-address";
import { amount, formatDate, formatNumber, linePrice } from "@/lib/format";

/**
 * Invoices and credit notes as the customer gets them, a PDF drawn by react-pdf with no browser,
 * each from a new page, set as its `TableFit` says (invoice-pdf-file.tsx). With `copy` every one is
 * marked "Copy", so a reprint is not taken for a second original; a draft or a void one says so
 * across the top. Pure: no hooks, no RPC; the fonts must be registered first.
 */
export function InvoicePdf({
  pages,
  company,
  copy,
  onLayout,
}: {
  readonly pages: ReadonlyArray<Fitting<InvoiceDetail, TableFit>>;
  /** RL Packaging's details; null prints the logo and name only. */
  readonly company: CompanySettings | null;
  readonly copy: boolean;
  readonly onLayout: OnLayout;
}) {
  return (
    <PdfDocument
      title={invoicesTitle(pages.map((p) => p.doc))}
      subject="Invoice"
      onLayout={onLayout}
    >
      {pages.map(({ doc, fit }, i) => (
        <InvoicePage
          key={doc.invoiceNo}
          inv={doc}
          fit={fit}
          company={company}
          copy={copy}
          index={i}
        />
      ))}
    </PdfDocument>
  );
}

const LOOK = { ...capitalsLook(), anywhere: true };

/** One invoice or credit note, from a new page. `index` is its place in a batch. */
function InvoicePage({
  inv,
  fit,
  company,
  copy,
  index,
}: {
  readonly inv: InvoiceDetail;
  readonly fit: TableFit;
  readonly company: CompanySettings | null;
  readonly copy: boolean;
  readonly index: number;
}) {
  /** A gap (CSS px) at its usual size, or its tightest when the page is closed up. */
  const t = (usual: number, tightest = usual / 2) => u(fit.tight ? tightest : usual);
  const gap = t(20);
  const title = documentTitle(inv.type);
  const credit = inv.type === "credit_note";
  const banner = statusBanner(inv);
  const mark = reprintMark(inv, copy);
  const registrations = taxRegistrations(inv, company)
    .map(([name, no]) => `${name} registration no. ${no}`)
    .join(" · ");
  const from = companyLetterhead(company);
  const originMarks = invoiceOriginMarks(inv);
  const facts: ReadonlyArray<Fact> = [
    [`${title} no.`, String(inv.invoiceNo), { mono: true }],
    ["Date", formatDate(inv.invoiceDate)],
    ...fact("Amended", inv.amendedOn && formatDate(inv.amendedOn)),
    ["Account", inv.customerCode],
    ...fact("Your PO", inv.customerPo),
    ...fact("Our order", inv.salesOrderNo === null ? "" : String(inv.salesOrderNo)),
    ...fact("BOL", inv.despatchNo === null ? "" : String(inv.despatchNo)),
    ...fact("Terms", inv.paymentTerms),
    ...fact("Due", inv.dueOn && formatDate(inv.dueOn)),
    ...shipmentFacts(inv),
  ];
  const notes = (
    <>
      <PdfSection heading={credit ? "Reason" : "Notes"}>
        {inv.narrative ? <Text {...WRAP_ANYWHERE}>{inv.narrative}</Text> : null}
      </PdfSection>
      <View style={{ marginTop: inv.narrative && originMarks.length > 0 ? t(8) : 0 }}>
        {originMarks.map((mark) => (
          <Text key={mark} style={{ fontWeight: 500 }}>
            {mark}
          </Text>
        ))}
      </View>
      {credit && inv.goodsBack === "restocked" ? (
        <Text style={{ marginTop: inv.narrative ? t(8) : 0 }}>Goods returned.</Text>
      ) : null}
      {!credit && company ? (
        <PdfSection heading="Remit to" above={inv.narrative || originMarks.length > 0 ? t(8) : 0}>
          <Text style={{ fontWeight: 500 }}>{from.name}</Text>
          {from.address.map((line) => (
            <Text key={line}>{line}</Text>
          ))}
          {company.paymentInstructions ? (
            <Text style={{ marginTop: u(4) }}>{company.paymentInstructions}</Text>
          ) : null}
          {inv.dueOn !== null ? (
            <Text style={{ marginTop: u(4), fontWeight: 500 }}>
              Payment due by {formatDate(inv.dueOn)}, quoting invoice {inv.invoiceNo}.
            </Text>
          ) : null}
        </PdfSection>
      ) : null}
    </>
  );
  return (
    <SheetPage fit={fit} label={`${title} ${inv.invoiceNo}`}>
      <View {...documentStart(index)}>
        <PdfLetterhead
          title={mark ? `${title} (${mark.toLowerCase()})` : title}
          subtitle={creditsText(inv)}
          company={company}
        >
          <PdfFactList width="capped" facts={facts} />
        </PdfLetterhead>
        {mark ? <Stamp>{mark}</Stamp> : null}
      </View>
      {banner ? <PdfBanner above={gap}>{banner}</PdfBanner> : null}
      <SideBySide gap={24} style={{ marginTop: gap }}>
        <PdfSection heading={credit ? "Credit to" : "Bill to"}>
          <PdfAddress anywhere address={inv.invoiceAddress} />
          {inv.customerTaxNumber ? (
            <Text style={{ ...MUTED, marginTop: u(4) }}>Your tax no. {inv.customerTaxNumber}</Text>
          ) : null}
        </PdfSection>
        {/* A deposit is billed before anything ships. */}
        {inv.depositOrderNo === null ? (
          <PdfSection heading="Shipped to">
            <PdfAddress anywhere address={inv.deliveryAddress ?? inv.invoiceAddress} />
          </PdfSection>
        ) : null}
      </SideBySide>
      <LinesTable
        columns={lineColumns(inv)}
        lines={inv.lines}
        look={LOOK}
        fit={fit}
        headPad={u(4)}
        rowPad={t(6)}
        style={{ marginTop: gap }}
        // A gap staff asked for above the line (layout only); none above the first.
        gapOver={(l) => (l.spaceBefore && l !== inv.lines[0] ? t(24, 8) : null)}
      >
        <ClosingColumns above={gap} scale={fit.scale} notes={notes}>
          <TotalRow above={0} label="Goods" value={amount(inv.goodsTotal)} />
          {printedTaxes(inv.taxes).map((tax) => (
            <TotalRow
              key={`${tax.name}-${tax.ratePct}-${tax.registrationNo}`}
              label={
                <>
                  {invoiceTaxLabel(tax)}
                  {taxedGoods(tax) !== null ? (
                    <Text style={{ ...MUTED, fontSize: u(10) }}> on {amount(tax.goodsValue)}</Text>
                  ) : null}
                </>
              }
              value={amount(tax.taxValue)}
            />
          ))}
          <TotalRow
            total
            label={credit ? "Total credit" : "Total due"}
            value={`${amount(inv.total)} ${inv.currencyCode}`}
          />
        </ClosingColumns>
        <View style={closingStyle(10, gap, t(8))}>
          {registrations ? <Text>{registrations}</Text> : null}
          <Text style={{ marginTop: registrations ? u(2) : 0 }}>
            {from.name} · {title} {inv.invoiceNo} · {formatDate(inv.invoiceDate)}
            {mark ? ` · ${mark}` : ""}
          </Text>
        </View>
      </LinesTable>
    </SheetPage>
  );
}

/** "Copy" over the top of the sheet, centred. */
const Stamp = ({ children }: { readonly children: string }) => (
  <View style={{ position: "absolute", top: 0, left: 0, right: 0, alignItems: "center" }}>
    <Text
      style={{
        ...boxed(),
        paddingHorizontal: u(16),
        paddingVertical: u(2),
        ...textSize(u(15), LEADING.normal),
        fontWeight: 700,
        letterSpacing: u(4.5),
        textTransform: "uppercase",
      }}
    >
      {children}
    </Text>
  </View>
);

const lineColumns = (
  inv: InvoiceDetail,
): ReadonlyArray<LinesColumn<InvoiceDetail["lines"][number]>> => {
  const units = new Map(inv.priceUnits.map((unit) => [unit.code, unit]));
  return [
    {
      head: "Item",
      cell: (l) => [
        { text: itemText(l.description || "—"), weight: 500 },
        under([l.partNo, l.isCharge && "Charge", lineAdjustments(l)].filter(Boolean).join(" · ")),
        under(lineRefText(inv, l)),
      ],
    },
    // A credit of tax alone has no quantity or price.
    {
      head: "Quantity",
      right: true,
      nowrap: 1,
      cell: (l) => (l.taxCredit ? [] : [figure(formatNumber(l.quantity))]),
    },
    {
      head: "Price",
      right: true,
      nowrap: 1,
      cell: (l) => {
        const unit = units.get(l.priceUnitCode);
        const per = l.isCharge ? 0 : (unit?.perValue ?? 1);
        return l.taxCredit ? [] : [{ ...figure(linePrice(l.price, per)), note: perText(unit) }];
      },
    },
    {
      head: "Tax",
      right: true,
      nowrap: 1,
      cell: (l) => [{ ...figure(lineTaxText(inv, l)), muted: true }],
    },
    {
      head: "Amount",
      right: true,
      nowrap: 1,
      cell: (l) => [figure(amount(l.goodsValue), 500)],
    },
  ];
};
