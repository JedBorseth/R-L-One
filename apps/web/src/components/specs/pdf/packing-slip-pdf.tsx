import { Text, View } from "@react-pdf/renderer";
import { printedDescription, sampleSubject } from "@rl-one/domain";
import { Section } from "@/components/despatch/pdf/bol-pdf";
import { FULL_SIZE } from "@/components/pdf/kit/fit";
import { type OnLayout, renderPdf } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  fact,
  MUTED,
  PdfCompany,
  PdfFactList,
  PdfLetterhead,
  SheetPage,
  SideBySide,
} from "@/components/pdf/kit/parts";
import { TNUM } from "@/components/pdf/kit/text";
import { COLORS, LEADING, u } from "@/components/pdf/kit/theme";
import { formatDimensions } from "@/components/specs/spec-format";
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
}: PackingSlipInput & { readonly onLayout: OnLayout }) {
  const { sample } = slip;
  const [shipTo = slip.customerName, ...shipToLines] = sample.sentTo
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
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
      <SheetPage fit={FULL_SIZE} size={14} leading={LEADING.snug} label={title}>
        <PdfLetterhead title="Packing slip" subtitle="Samples. No charge.">
          <PdfFactList
            size={14}
            width="stretch"
            facts={[
              ["Sent", formatDate(sample.sentOn)],
              ["Customer", sample.customerCode ?? ""],
              ...fact("Sent by", sample.sentVia),
              ...fact("Tracking", sample.sentReference, { mono: true }),
            ]}
          />
        </PdfLetterhead>
        <SideBySide gap={24} style={{ marginTop: u(20) }}>
          <Section heading="Ship to">
            <Text style={{ fontWeight: 500 }}>{shipTo}</Text>
            {shipToLines.map((line, i) => (
              <Text key={i}>{line}</Text>
            ))}
          </Section>
          <Section heading="From">
            <PdfCompany company={company} />
          </Section>
        </SideBySide>
        <View style={{ marginTop: u(24) }}>
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              borderBottomWidth: u(2),
              borderBottomColor: COLORS.foreground,
              paddingBottom: u(4),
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
                  borderBottomWidth: u(1),
                  borderBottomColor: COLORS.foreground20,
                  paddingVertical: u(6),
                }}
              >
                <Text style={{ width: u(150), ...MUTED }}>{label}</Text>
                <Text style={{ flexGrow: 1, flexBasis: 0 }}>{value}</Text>
              </View>
            ))}
        </View>

        <Text style={{ marginTop: u(24) }}>
          Please check the sample and let us know whether you approve it, quoting{" "}
          {sampleSubject(sample)}.
        </Text>
      </SheetPage>
    </PdfDocument>
  );
}

export const packingSlipPdfFile = ({ slip, company }: PackingSlipInput) =>
  renderPdf((onLayout) => <PackingSlipPdf slip={slip} company={company} onLayout={onLayout} />);
