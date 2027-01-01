import { Page, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { PdfLogo } from "@/components/pdf/kit/page";
import { printable } from "@/components/pdf/kit/printable";
import { COLORS, FONT, LEADING, LETTER, px, textSize } from "@/components/pdf/kit/theme";

/**
 * The page a printed report or list runs on, and the letterhead the sheet-style lists open
 * with (outstanding jobs, work-to lists, the balance list): the PDF counterparts of
 * the old print stylesheet, `Letterhead` and `FactList` in print-page.tsx. Reports run onto as many pages
 * as they need, at full size, numbered "<name> · Page n of m".
 */

export type Orientation = "portrait" | "landscape";

/** The page's size in points, half-inch margins all round. */
export const pageBox = (orientation: Orientation) => {
  const [width, height] =
    orientation === "landscape" ? [LETTER.height, LETTER.width] : [LETTER.width, LETTER.height];
  return {
    width,
    height,
    margin: LETTER.margin,
    contentWidth: width - 2 * LETTER.margin,
  };
};

/** The width inside a page's margins in CSS px, what a table is laid out in. */
export const contentPx = (orientation: Orientation) => pageBox(orientation).contentWidth / 0.75;

/** The body text of a printed screen (`text-sm leading-snug`). */
export const BODY = textSize(px(14), LEADING.snug);

/**
 * A letter page with half-inch margins and "<label> · Page n of m" at the foot of every page
 * (counted within this page, so several lists in one PDF each count their own).
 *
 * Pass the parts that start a new page (`break`) as the page's own children: react-pdf only
 * looks for a break inside a box it is splitting.
 */
export function ListPage({
  orientation,
  label,
  children,
}: {
  readonly orientation: Orientation;
  /** What the pages are of ("Outstanding orders"); the page count follows it. */
  readonly label: string;
  readonly children: ReactNode;
}) {
  const box = pageBox(orientation);
  return (
    <Page
      size={LETTER.size}
      orientation={orientation}
      style={{
        padding: box.margin,
        fontFamily: FONT.sans,
        color: COLORS.foreground,
        // Room for the footer under the last row.
        paddingBottom: box.margin + 4,
      }}
    >
      {/* No line height on the page or the footer: react-pdf grows a `render` text's line
          height on every pass (kit README, "Line height compounds"). */}
      <Text
        fixed
        style={{
          position: "absolute",
          left: box.margin,
          right: box.margin,
          top: box.height - 26,
          fontSize: 7.5,
          textAlign: "right",
          color: COLORS.muted,
        }}
        render={({ subPageNumber, subPageTotalPages }) =>
          `${printable(label)} · Page ${subPageNumber} of ${subPageTotalPages}`
        }
      />
      {children}
    </Page>
  );
}

/** The logo on the left; the title, subtitle and facts on the right, labels and values aligned. */
export function Letterhead({
  title,
  subtitle,
  facts,
}: {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly facts?: ReadonlyArray<readonly [string, string]> | undefined;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        borderBottomWidth: px(2),
        borderBottomColor: COLORS.foreground,
        paddingBottom: px(12),
      }}
    >
      <PdfLogo height={px(56)} />
      <View style={{ alignItems: "flex-end" }}>
        <Text
          style={{
            ...textSize(px(20), 1.4),
            fontWeight: 700,
            letterSpacing: px(20) * 0.08,
            textTransform: "uppercase",
          }}
        >
          {title}
        </Text>
        {subtitle && (
          <Text style={{ ...textSize(px(12), 1.333), color: COLORS.muted }}>{subtitle}</Text>
        )}
        {facts && facts.length > 0 && (
          <View style={{ marginTop: px(4), flexDirection: "row", ...textSize(px(14), 1.4286) }}>
            <View style={{ color: COLORS.muted, marginRight: px(12), alignItems: "flex-end" }}>
              {facts.map(([label]) => (
                <Text key={label} style={{ marginBottom: px(2), textAlign: "right" }}>
                  {label}
                </Text>
              ))}
            </View>
            <View style={{ alignItems: "flex-end" }}>
              {facts.map(([label, value]) => (
                <Text
                  key={label}
                  style={{ fontWeight: 500, marginBottom: px(2), textAlign: "right" }}
                >
                  {value}
                </Text>
              ))}
            </View>
          </View>
        )}
      </View>
    </View>
  );
}
