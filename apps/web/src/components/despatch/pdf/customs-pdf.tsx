import { Text, View } from "@react-pdf/renderer";
import {
  type CompanySettings,
  type DespatchCustoms,
  type DespatchDetail,
  FREIGHT_TERMS_LABELS,
} from "@rl-one/domain";
import { bolLabel, palletCount, shipTo } from "@/components/despatch/bol-copy";
import { invoiceIn } from "@/components/despatch/model";
import { fullTable } from "@/components/pdf/kit/fit-table";
import { itemText } from "@/components/pdf/kit/item-text";
import { figure, type LinesColumn, LinesTable, totalRow } from "@/components/pdf/kit/lines-table";
import {
  fact,
  MUTED,
  PdfAddress,
  PdfCompany,
  PdfFactList,
  PdfLetterhead,
  SheetPage,
  SideBySide,
} from "@/components/pdf/kit/parts";
import { COLORS, LEADING, u } from "@/components/pdf/kit/theme";
import { countryName, TO_FILL_IN } from "@/lib/customs";
import {
  amount,
  formatDate,
  formatInteger,
  formatMoneyIn,
  formatNumber,
  unitValue,
} from "@/lib/format";
import { BOL_LOOK, Section } from "./bol-pdf";

/** Its own pages, at full size, so it never changes how the BOL before it fits. */
const FIT = fullTable(3);

/**
 * The commercial invoice for customs that prints after a cross-border BOL (docs/transport.md,
 * "Cross-border"): who sells what to whom, the tariff code, origin and value of each line, and
 * room to sign it. For the border only: it asks for no payment, and the customer's invoice, whose
 * number it carries, is another document. What nobody has set (an HS code, an origin, the importer's
 * tax number) leaves a blank to write in, and so do the terms of sale, which RL One doesn't keep.
 */
export function CustomsPage({
  despatch: d,
  customs,
  company,
}: {
  readonly despatch: DespatchDetail;
  readonly customs: DespatchCustoms;
  readonly company: CompanySettings | null;
}) {
  const weight = (lb: number | null) => (lb === null ? TO_FILL_IN : `${formatNumber(lb)} lb`);
  const customerPos = new Set(d.lines.map((l) => l.customerPo.trim()).filter(Boolean));
  const columns: ReadonlyArray<LinesColumn<DespatchCustoms["lines"][number]>> = [
    { head: "Goods", cell: (l) => [{ text: itemText(l.description), weight: 500 }] },
    { head: "HS code", cell: (l) => [figure(l.hsCode || TO_FILL_IN)] },
    {
      head: "Origin",
      cell: (l) => [{ text: l.originCountry === null ? TO_FILL_IN : countryName(l.originCountry) }],
    },
    {
      head: "Quantity (each)",
      right: true,
      cell: (l) => [figure(formatNumber(l.quantity))],
      total: figure(formatNumber(d.totalQuantity), 600),
    },
    { head: "Unit value", right: true, cell: (l) => [figure(unitValue(l.unitValue))] },
    {
      head: "Value",
      right: true,
      cell: (l) => [figure(amount(l.value))],
      total: figure(
        formatMoneyIn(customs.total, { currencyCode: customs.currencyCode, exchangeRate: null }),
        600,
      ),
    },
  ];
  return (
    <SheetPage fit={FIT} leading={LEADING.snug} label={`Commercial invoice, ${bolLabel(d)}`}>
      <PdfLetterhead
        title="Commercial invoice"
        subtitle="For customs only: not a request for payment"
      >
        <PdfFactList
          width="content"
          facts={[
            ...fact("Invoice no.", d.invoiceNo === null ? "" : String(d.invoiceNo), { mono: true }),
            ["BOL no.", String(d.despatchNo), { mono: true }],
            ["Date", formatDate(d.despatchDate)],
            ["Currency", customs.currencyCode],
          ]}
        />
      </PdfLetterhead>
      <SideBySide gap={16} style={{ marginTop: u(16) }}>
        <Section heading="Exporter">
          <PdfCompany company={company} />
        </Section>
        <Section heading="Sold to">
          <PdfAddress address={d.invoiceAddress} />
          <Text>Importer's tax no. {customs.importerTaxNo || TO_FILL_IN}</Text>
        </Section>
        <Section heading="Ship to">
          <PdfAddress address={shipTo(d)} />
        </Section>
      </SideBySide>
      <SideBySide gap={16} style={{ marginTop: u(16) }}>
        <PdfFactList
          align="left"
          width="fill"
          facts={[
            ["Country of export", "Canada"],
            ["Destination", countryName(customs.destinationCountry)],
            ["Terms of sale", TO_FILL_IN],
            ["Freight", FREIGHT_TERMS_LABELS[d.freightTerms]],
            ...fact(
              "Freight charged",
              d.freight?.amount ? formatMoneyIn(d.freight.amount, invoiceIn(d)) : "",
            ),
          ]}
        />
        <PdfFactList
          align="left"
          width="fill"
          facts={[
            ...fact("Customer PO", [...customerPos].join(", ")),
            ["Pallets", formatInteger(palletCount(d))],
            ["Gross weight", weight(d.grossWeight)],
            ["Net weight", weight(d.netWeight)],
          ]}
        />
      </SideBySide>
      <LinesTable
        columns={columns}
        lines={customs.lines}
        look={BOL_LOOK}
        fit={FIT}
        headPad={u(4)}
        rowPad={u(6)}
        style={{ marginTop: u(16) }}
        sums={[totalRow(columns)]}
      >
        <View style={{ marginTop: u(24) }}>
          <Text>I declare that the information on this invoice is true and correct.</Text>
          <SideBySide gap={16} style={{ marginTop: u(12) }}>
            {["Name", "Signature", "Date"].map((label) => (
              <View
                key={label}
                style={{
                  paddingTop: u(28),
                  borderBottomWidth: u(1),
                  borderBottomColor: COLORS.foreground30,
                }}
              >
                <Text style={{ ...MUTED, fontSize: u(10) }}>{label}</Text>
              </View>
            ))}
          </SideBySide>
        </View>
      </LinesTable>
    </SheetPage>
  );
}
