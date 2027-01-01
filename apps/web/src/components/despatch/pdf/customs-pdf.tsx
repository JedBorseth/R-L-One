import { Text, View } from "@react-pdf/renderer";
import {
  type CompanySettings,
  type DespatchCustoms,
  type DespatchDetail,
  FREIGHT_TERMS_LABELS,
} from "@rl-one/domain";
import { bolLabel, palletCount, shipTo } from "@/components/despatch/bol-copy";
import { invoiceIn } from "@/components/despatch/model";
import { itemText } from "@/components/pdf/kit/item-text";
import { PageFooter, PdfPage } from "@/components/pdf/kit/page";
import { COLORS, LEADING } from "@/components/pdf/kit/theme";
import { companyAddressLines } from "@/lib/company-address";
import { countryName, TO_FILL_IN } from "@/lib/customs";
import {
  amount,
  formatDate,
  formatInteger,
  formatMoneyIn,
  formatNumber,
  price,
} from "@/lib/format";
import { BOL_FULL_SIZE, LinesTable, piece, scaled } from "./bol-pdf";
import { AddressBlock, type Fact, FactList, Letterhead, SectionHeading } from "./bol-pdf-parts";

/**
 * The commercial invoice for customs that prints after a cross-border BOL (docs/transport.md,
 * "Cross-border"): who sells what to whom, the tariff code, origin and value of each line, and
 * room to sign it. For the border only: it asks for no payment, and the customer's invoice, whose
 * number it carries, is another document. What nobody has set (an HS code, an origin, the importer's
 * tax number) leaves a blank to write in, and so do the terms of sale, which RL One doesn't keep.
 *
 * On pages of its own, at full size, so it never changes how the BOL before it fits.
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
  const setting = { ...BOL_FULL_SIZE, paged: true };
  const sc = scaled(setting);
  const { s, v, room } = sc;
  const tabular = { tnum: true } as const;
  const strong = { weight: 600, tnum: true } as const;
  const facts: ReadonlyArray<Fact> = [
    ["Country of export", "Canada"],
    ["Destination", countryName(customs.destinationCountry)],
    ["Terms of sale", TO_FILL_IN],
    ["Freight", FREIGHT_TERMS_LABELS[d.freightTerms]],
    ...(d.freight?.amount
      ? ([["Freight charged", formatMoneyIn(d.freight.amount, invoiceIn(d))]] as const)
      : []),
  ];
  const customerPos = [...new Set(d.lines.map((l) => l.customerPo.trim()).filter(Boolean))];
  const packing: ReadonlyArray<Fact> = [
    ...(customerPos.length > 0 ? ([["Customer PO", customerPos.join(", ")]] as const) : []),
    ["Pallets", formatInteger(palletCount(d))],
    ["Gross weight", d.grossWeight === null ? TO_FILL_IN : `${formatNumber(d.grossWeight)} lb`],
    ["Net weight", d.netWeight === null ? TO_FILL_IN : `${formatNumber(d.netWeight)} lb`],
  ];
  return (
    <PdfPage
      fontSize={s(12)}
      lineHeight={LEADING.snug}
      footer={<PageFooter label={`Commercial invoice, ${bolLabel(d)}`} />}
    >
      <Letterhead title="Commercial invoice" subtitle="For customs only: not a request for payment">
        <FactList
          size={12}
          align="right"
          width="content"
          facts={[
            ...(d.invoiceNo === null
              ? []
              : ([["Invoice no.", String(d.invoiceNo), { mono: true }]] as const)),
            ["BOL no.", String(d.despatchNo), { mono: true }],
            ["Date", formatDate(d.despatchDate)],
            ["Currency", customs.currencyCode],
          ]}
        />
      </Letterhead>
      <View style={{ marginTop: v(16), flexDirection: "row", gap: s(16) }}>
        <View style={{ flexGrow: 1, flexBasis: 0 }}>
          <SectionHeading>Exporter</SectionHeading>
          <Text style={{ fontWeight: 500 }}>{company?.name || "RL Packaging"}</Text>
          {company && (
            <>
              {companyAddressLines(company).map((line) => (
                <Text key={line}>{line}</Text>
              ))}
              {company.phone && <Text>Tel. {company.phone}</Text>}
            </>
          )}
        </View>
        <View style={{ flexGrow: 1, flexBasis: 0 }}>
          <SectionHeading>Sold to</SectionHeading>
          <AddressBlock address={d.invoiceAddress} />
          <Text>Importer's tax no. {customs.importerTaxNo || TO_FILL_IN}</Text>
        </View>
        <View style={{ flexGrow: 1, flexBasis: 0 }}>
          <SectionHeading>Ship to</SectionHeading>
          <AddressBlock address={shipTo(d)} />
        </View>
      </View>
      <View style={{ marginTop: v(16), flexDirection: "row", gap: s(16) }}>
        <View style={{ flexGrow: 1, flexBasis: 0 }}>
          <FactList size={12} facts={facts} />
        </View>
        <View style={{ flexGrow: 1, flexBasis: 0 }}>
          <FactList size={12} facts={packing} />
        </View>
      </View>
      <LinesTable
        sc={sc}
        setting={setting}
        columns={[
          {
            header: "Goods",
            cells: customs.lines.map((l) => [piece(sc, itemText(l.description), { weight: 500 })]),
          },
          {
            header: "HS code",
            cells: customs.lines.map((l) => [piece(sc, l.hsCode || TO_FILL_IN, tabular)]),
          },
          {
            header: "Origin",
            cells: customs.lines.map((l) => [
              piece(sc, l.originCountry === null ? TO_FILL_IN : countryName(l.originCountry)),
            ]),
          },
          {
            header: "Quantity (each)",
            align: "right",
            cells: customs.lines.map((l) => [piece(sc, formatNumber(l.quantity), tabular)]),
            footer: piece(sc, formatNumber(d.totalQuantity), strong),
          },
          {
            header: "Unit value",
            align: "right",
            cells: customs.lines.map((l) => [
              piece(sc, price(l.value === null ? null : l.value / l.quantity), tabular),
            ]),
          },
          {
            header: "Value",
            align: "right",
            cells: customs.lines.map((l) => [piece(sc, amount(l.value), tabular)]),
            footer: piece(
              sc,
              formatMoneyIn(customs.total, {
                currencyCode: customs.currencyCode,
                exchangeRate: null,
              }),
              strong,
            ),
          },
        ]}
        closing={
          <View style={{ marginTop: v(24) }}>
            <Text>I declare that the information on this invoice is true and correct.</Text>
            <View style={{ marginTop: v(12), flexDirection: "row", gap: s(16) }}>
              {["Name", "Signature", "Date"].map((label) => (
                <View
                  key={label}
                  style={{
                    flexGrow: 1,
                    flexBasis: 0,
                    paddingTop: room(28),
                    borderBottomWidth: s(1),
                    borderBottomColor: COLORS.foreground30,
                  }}
                >
                  <Text style={{ color: COLORS.muted, fontSize: s(10) }}>{label}</Text>
                </View>
              ))}
            </View>
          </View>
        }
      />
    </PdfPage>
  );
}
