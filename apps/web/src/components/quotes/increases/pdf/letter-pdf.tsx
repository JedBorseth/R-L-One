import { Text, View } from "@react-pdf/renderer";
import type { CompanySettings, PriceIncreaseLetter, PriceIncreaseLetterItem } from "@rl-one/domain";
import type { Fitting } from "@/components/pdf/kit/fit";
import type { TableFit } from "@/components/pdf/kit/fit-table";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { figure, type LinesColumn, LinesTable, PLAIN_LOOK } from "@/components/pdf/kit/lines-table";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  BANNER_TEXT,
  boxed,
  MUTED,
  PdfAddress,
  PdfFacts,
  PdfLetterhead,
  PdfSection,
  SheetPage,
} from "@/components/pdf/kit/parts";
import { TNUM, timesSigns } from "@/components/pdf/kit/text";
import { gaps, LEADING, textSize, u } from "@/components/pdf/kit/theme";
import {
  COMPANY,
  letterHeading,
  longDate,
  paragraphs,
  priceText,
  quantityText,
} from "@/components/quotes/increases/letter-wording";

/** Headings of one line stand at the foot of those of two. */
const LOOK = { ...PLAIN_LOOK, head: { ...PLAIN_LOOK.head, alignItems: "flex-end" } } as const;

interface Sender {
  /** Who signs: the user printing. */
  readonly signedBy: string;
  /** The date the letters are dated (ISO; today when printed). */
  readonly printedOn: string;
  /** Our address, phone and email under the logo; null prints the logo alone. */
  readonly company: CompanySettings | null;
}

/**
 * The letters that tell customers about a price increase, a PDF drawn by react-pdf with no browser,
 * each from a new page, set as its `TableFit` says (letter-pdf-file.tsx): the % and the date it
 * starts, and each of their prices before and after. The words are letter-wording.ts's. Pure: no
 * hooks, no RPC; the fonts must be registered first.
 */
export function IncreaseLettersPdf({
  pages,
  onLayout,
  ...sender
}: Sender & {
  readonly pages: ReadonlyArray<Fitting<PriceIncreaseLetter, TableFit>>;
  readonly onLayout: OnLayout;
}) {
  const first = pages[0]?.doc;
  const title =
    pages.length === 1 && first
      ? `${first.increaseName}: ${first.customerName}`
      : first
        ? `${first.increaseName}: letters`
        : "Price increase letters";
  return (
    <PdfDocument title={title} onLayout={onLayout}>
      {pages.map(({ doc, fit }) => (
        <LetterPage key={doc.customerCode} letter={doc} fit={fit} {...sender} />
      ))}
    </PdfDocument>
  );
}

function LetterPage({
  letter,
  fit,
  signedBy,
  printedOn,
  company,
}: Sender & { readonly letter: PriceIncreaseLetter; readonly fit: TableFit }) {
  const g = gaps(fit.tight);
  const signOff = (
    <View wrap={false} style={{ marginTop: g(20), ...textSize(u(13), LEADING.normal) }}>
      <Text>Sincerely,</Text>
      <Text style={{ marginTop: g(24), fontWeight: 500 }}>{signedBy}</Text>
      <Text>{COMPANY}</Text>
    </View>
  );
  return (
    <SheetPage fit={fit} label={`Price adjustment · ${letter.customerCode}`}>
      <PdfLetterhead below={g(12)} title="Price adjustment" company={company}>
        <PdfFacts
          facts={[
            ["Date", longDate(printedOn)],
            ["Account", letter.customerCode],
            ["Effective", longDate(letter.effectiveDate)],
          ]}
        />
      </PdfLetterhead>
      {letter.status === "draft" ? (
        <Text
          style={{
            ...boxed(),
            ...BANNER_TEXT,
            marginTop: g(20),
            borderRadius: u(4),
            paddingVertical: g(6),
          }}
        >
          Draft: not approved yet
        </Text>
      ) : null}
      <PdfSection heading="To" above={g(20)}>
        <PdfAddress address={letter.address} />
      </PdfSection>
      {/* `text-[13px] leading-relaxed space-y-3`. */}
      <View style={{ marginTop: g(20), ...textSize(u(13), fit.tight ? 1.45 : LEADING.relaxed) }}>
        <Text style={{ fontWeight: 600 }}>{letterHeading(letter)}</Text>
        {["Hello,", ...paragraphs(letter)].map((p) => (
          <Text key={p} style={{ marginTop: g(12) }}>
            {p}
          </Text>
        ))}
      </View>
      {letter.items.length > 0 ? (
        <LinesTable
          columns={priceColumns(letter)}
          lines={letter.items}
          look={LOOK}
          fit={fit}
          headPad={g(4)}
          rowPad={g(4)}
          style={{ marginTop: g(20), ...TNUM }}
        >
          <Text style={{ ...textSize(u(11), LEADING.normal), marginTop: g(20), ...MUTED }}>
            Prices in {letter.currencyCode}, before taxes.
          </Text>
          {signOff}
        </LinesTable>
      ) : (
        signOff
      )}
    </SheetPage>
  );
}

const priceColumns = ({
  items,
  effectiveDate,
}: PriceIncreaseLetter): ReadonlyArray<LinesColumn<PriceIncreaseLetterItem>> => [
  {
    head: "Part",
    nowrap: 0,
    cell: (i) => [
      { text: i.partNo, mono: true, tnum: true },
      { text: i.customerRef ? `Your ref ${i.customerRef}` : "", muted: true, tnum: true },
    ],
  },
  { head: "Description", cell: (i) => [figure(timesSigns(i.description))] },
  { head: "Quantity", nowrap: 0, cell: (i) => [figure(quantityText(i, items))] },
  {
    head: "Current price",
    right: true,
    nowrap: 0,
    cell: (i) => [figure(priceText(i, i.oldPrice))],
  },
  {
    head: `From ${longDate(effectiveDate)}`,
    right: true,
    nowrap: 0,
    cell: (i) => [figure(priceText(i, i.newPrice), 600)],
  },
];
