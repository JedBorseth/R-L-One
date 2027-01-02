import { Text, View } from "@react-pdf/renderer";
import {
  type CompanySettings,
  printedDescription,
  type SamplePackingSlip,
  sampleSubject,
} from "@rl-one/domain";
import {
  type Fact,
  FactList,
  Letterhead,
  SectionHeading,
  z,
} from "@/components/despatch/pdf/bol-pdf-parts";
import { type OnLayout, renderPdf } from "@/components/pdf/kit/layout";
import { PageFooter, PdfDocument, PdfPage } from "@/components/pdf/kit/page";
import { TNUM } from "@/components/pdf/kit/text";
import { COLORS, LEADING } from "@/components/pdf/kit/theme";
import { formatDimensions } from "@/components/specs/spec-format";
import { companyAddressLines } from "@/lib/company-address";
import { formatDate, qty } from "@/lib/format";
import { type PackingSlipInput, packingSlipTitle } from "./make-packing-slip-pdf";

/**
 * What goes in the parcel with a sample: who it is from and to, how it went, and what it is a
 * sample of. Not a BOL: nothing on it is invoiced. Pure: no hooks, no RPC. The fonts must be
 * registered first (components/pdf/kit/fonts.ts).
 */
export function PackingSlipPdf({
  slip,
  company,
  onLayout,
}: {
  readonly slip: SamplePackingSlip;
  readonly company: CompanySettings | null;
  readonly onLayout?: OnLayout | undefined;
}) {
  const { sample } = slip;
  const [shipTo = slip.customerName, ...shipToLines] = sample.sentTo
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const facts: ReadonlyArray<Fact> = [
    ["Sent", formatDate(sample.sentOn)],
    ["Customer", sample.customerCode ?? ""],
    ...(sample.sentVia ? [["Sent by", sample.sentVia] as const] : []),
    ...(sample.sentReference ? [["Tracking", sample.sentReference, { mono: true }] as const] : []),
  ];
  const title = packingSlipTitle(slip);
  const rows: ReadonlyArray<readonly [string, string]> = [
    ["Your part no.", sample.customerRef],
    ["Description", printedDescription(slip.description)],
    [
      "Size (L × W × D)",
      sample.length16ths > 0
        ? formatDimensions(sample.length16ths, sample.width16ths, sample.depth16ths)
        : "",
    ],
    ["Style", sample.styleNo ?? ""],
    ["Board", sample.grade ?? ""],
  ];
  return (
    <PdfDocument title={title} subject="Sample packing slip" onLayout={onLayout}>
      <PdfPage fontSize={z(14)} lineHeight={LEADING.snug} footer={<PageFooter label={title} />}>
        <Letterhead title="Packing slip" subtitle="Samples. No charge.">
          <FactList facts={facts} align="right" width="stretch" />
        </Letterhead>

        <View style={{ marginTop: z(20), flexDirection: "row", gap: z(24) }}>
          <View style={{ flexGrow: 1, flexBasis: 0 }}>
            <SectionHeading>Ship to</SectionHeading>
            <Text style={{ fontWeight: 500 }}>{shipTo}</Text>
            {shipToLines.map((line, i) => (
              <Text key={i}>{line}</Text>
            ))}
          </View>
          <View style={{ flexGrow: 1, flexBasis: 0 }}>
            <SectionHeading>From</SectionHeading>
            <Text style={{ fontWeight: 500 }}>{company?.name || "RL Packaging"}</Text>
            {(company ? companyAddressLines(company) : []).map((line) => (
              <Text key={line}>{line}</Text>
            ))}
            {company?.phone ? <Text>Tel. {company.phone}</Text> : null}
          </View>
        </View>

        <View style={{ marginTop: z(24) }}>
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              borderBottomWidth: z(2),
              borderBottomColor: COLORS.foreground,
              paddingBottom: z(4),
              fontWeight: 600,
            }}
          >
            <Text>
              Sample {sample.sampleNo} of {sampleSubject(sample)}
            </Text>
            <Text style={TNUM}>{sample.quantity > 0 ? `Qty ${qty(sample.quantity)}` : ""}</Text>
          </View>
          {rows
            .filter(([, value]) => value.trim() !== "")
            .map(([label, value]) => (
              <View
                key={label}
                wrap={false}
                style={{
                  flexDirection: "row",
                  borderBottomWidth: z(1),
                  borderBottomColor: COLORS.foreground20,
                  paddingVertical: z(6),
                }}
              >
                <Text style={{ width: z(150), color: COLORS.muted }}>{label}</Text>
                <Text style={{ flexGrow: 1, flexBasis: 0 }}>{value}</Text>
              </View>
            ))}
        </View>

        <Text style={{ marginTop: z(24) }}>
          Please check the sample and let us know whether you approve it, quoting{" "}
          {sampleSubject(sample)}.
        </Text>
      </PdfPage>
    </PdfDocument>
  );
}

export const packingSlipPdfFile = ({ slip, company }: PackingSlipInput) =>
  renderPdf((onLayout) => <PackingSlipPdf slip={slip} company={company} onLayout={onLayout} />);
