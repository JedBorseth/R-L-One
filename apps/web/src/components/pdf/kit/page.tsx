import { Document, Page, Path, Svg, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { WORDMARK } from "@/components/app/brand";
import { MARK_DARK, MARK_RED } from "@/components/app/brand-mark";
import { layoutCallback, type OnLayout } from "./layout";
import { printable } from "./printable";
import { COLORS, FONT, LETTER, type PdfStyle } from "./theme";

/**
 * The frame of every PDF: the document with RL One's metadata, the letter page with
 * half-inch margins, the "Page n of m" footer and the logo. Pure: props in, react-pdf
 * elements out.
 */

/**
 * A PDF. `title` is what a viewer shows and what a download is named by default. `onLayout`
 * is given react-pdf's laid-out pages once they are set (layout.ts), for fitting.
 */
export function PdfDocument({
  title,
  subject,
  unbranded = false,
  onLayout,
  children,
}: {
  readonly title: string;
  readonly subject?: string;
  /**
   * For a document shipped on a customer's behalf (a blind BOL): nothing in the file says R&L
   * Packaging or RL One made it. react-pdf names itself unless the names are given, so they are
   * given as "". Keep R&L's name out of `title` too.
   */
  readonly unbranded?: boolean;
  readonly onLayout?: OnLayout | undefined;
  readonly children: ReactNode;
}) {
  return (
    <Document
      title={title}
      {...(subject === undefined ? {} : { subject })}
      author={unbranded ? "" : "RL Packaging"}
      creator={unbranded ? "" : "RL One"}
      producer={unbranded ? "" : "RL One"}
      language="en-CA"
      {...(onLayout ? { onRender: layoutCallback(onLayout) } : {})}
    >
      {children}
    </Document>
  );
}

/**
 * A letter page with half-inch margins, set in Inter.
 *
 * - `fontSize` is the page's body size in points and the size of a `rem` on it: a document
 *   that writes every size in rem shrinks as a whole when it is given `size × scale`, while
 *   the margins stay half an inch (fit.ts).
 * - `lineHeight` goes on a box inside the page with the font size, never on the page itself:
 *   react-pdf drops a page's `fixed` footer text when the page has a line height.
 * - `onePage` keeps the contents on this page (`wrap={false}` on the contents: on the page
 *   itself it shrinks the page). Contents too tall then run off the bottom, which fit.ts
 *   reports as an overflow.
 * - `footer` is drawn on every page this one runs onto (`PageFooter`).
 */
export function PdfPage({
  fontSize,
  bodySize = fontSize,
  lineHeight,
  footer,
  onePage = false,
  style,
  children,
}: {
  readonly fontSize: number;
  /** The text's size, when it isn't `fontSize` (`SheetPage`). */
  readonly bodySize?: number | string;
  readonly lineHeight: number;
  readonly footer?: ReactNode;
  readonly onePage?: boolean;
  readonly style?: PdfStyle;
  readonly children: ReactNode;
}) {
  return (
    <Page
      size={LETTER.size}
      style={{
        padding: LETTER.margin,
        fontFamily: FONT.sans,
        fontSize,
        color: COLORS.foreground,
        ...style,
      }}
    >
      {footer}
      <View style={{ fontSize: bodySize, lineHeight }} wrap={!onePage}>
        {children}
      </View>
    </Page>
  );
}

/**
 * "Quote ZZQ1004 · Page 2 of 3" at the right of the bottom margin, on every page of a
 * `PdfPage` that runs over a page; nothing on one of a single page unless `always`. Pages are
 * counted within the `PdfPage`, so each document of a several-document PDF counts its own.
 * Its size is fixed in points: a page shrunk to fit keeps a readable footer.
 */
export function PageFooter({
  label,
  always = false,
  top = LETTER.height - 28,
}: {
  /** What the pages are of ("Quote ZZQ1004"); the page count follows it. */
  readonly label: string;
  readonly always?: boolean;
  readonly top?: number;
}) {
  return (
    <Text
      fixed
      style={{
        position: "absolute",
        left: LETTER.margin,
        right: LETTER.margin,
        // From the top: react-pdf misplaces `render` text that is set from the bottom.
        top,
        fontSize: 7.5,
        textAlign: "right",
        color: COLORS.muted,
      }}
      render={({ subPageNumber, subPageTotalPages }) =>
        always || subPageTotalPages > 1
          ? `${printable(label)} · Page ${subPageNumber} of ${subPageTotalPages}`
          : ""
      }
    />
  );
}

/** The logo's artwork box (brand.tsx's `viewBox`). */
const LOGO_BOX = { x: 51.5, y: 48.5, width: 417.5, height: 155 };

/**
 * R&L Packaging's logo, arrow and "R&L packaging", the same paths as `BrandLogo`; the black
 * parts in the document's ink. `height` in points (or rem); the width follows the artwork.
 */
export function PdfLogo({ height }: { readonly height: number | string }) {
  const ratio = LOGO_BOX.width / LOGO_BOX.height;
  const width =
    typeof height === "number"
      ? height * ratio
      : height.replace(/^(-?[\d.]+)/, (n) => String(Number(n) * ratio));
  return (
    <Svg
      viewBox={`${LOGO_BOX.x} ${LOGO_BOX.y} ${LOGO_BOX.width} ${LOGO_BOX.height}`}
      style={{ height, width }}
    >
      <Path fill={COLORS.foreground} d={MARK_DARK} />
      <Path fill={COLORS.logoRed} d={MARK_RED} />
      <Path fill={COLORS.foreground} d={WORDMARK} />
    </Svg>
  );
}
