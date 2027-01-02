import { Page, Text } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { PageFooter } from "@/components/pdf/kit/page";
import { COLORS, FONT, LEADING, LETTER, px, REM, textSize } from "@/components/pdf/kit/theme";

/**
 * The page a printed report or list runs on, at full size over as many pages as it needs, and the
 * heading the reports open with.
 */

export type Orientation = "portrait" | "landscape";

/** The width inside a page's margins in CSS px, what a table is laid out in. */
export const contentPx = (orientation: Orientation) =>
  ((orientation === "landscape" ? LETTER.height : LETTER.width) - 2 * LETTER.margin) / px(1);

/** The body text of a printed screen (`text-sm leading-snug`). */
export const BODY = textSize(px(14), LEADING.snug);
export const SMALL = textSize(px(12), 1.333);
const TEXT = textSize(px(14), 1.4286);
export const MUTED = { color: COLORS.muted };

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
  return (
    <Page
      size={LETTER.size}
      orientation={orientation}
      style={{
        padding: LETTER.margin,
        fontFamily: FONT.sans,
        fontSize: REM,
        color: COLORS.foreground,
        // Room for the footer under the last row.
        paddingBottom: LETTER.margin + 4,
      }}
    >
      {/* No line height on the page or the footer: react-pdf grows a `render` text's line
          height on every pass (kit README, "Line height compounds"). */}
      <PageFooter
        label={label}
        always
        top={(orientation === "landscape" ? LETTER.width : LETTER.height) - 26}
      />
      {children}
    </Page>
  );
}

/** The page heading as it printed: "Reports", the report's name, the line under it. */
export const ReportHeading = ({
  eyebrow,
  gap = 0,
  title,
  description,
}: {
  readonly eyebrow: string;
  /** Under the eyebrow, in CSS px. */
  readonly gap?: number;
  readonly title: ReactNode;
  readonly description?: string | undefined;
}) => (
  <>
    {eyebrow !== "" && (
      <Text style={{ ...SMALL, ...MUTED, fontWeight: 500, marginBottom: px(gap) }}>{eyebrow}</Text>
    )}
    <Text style={{ ...textSize(px(24), 1.333), fontWeight: 600, letterSpacing: px(24) * -0.02 }}>
      {title}
    </Text>
    {description && <Text style={{ ...TEXT, ...MUTED, marginTop: px(4) }}>{description}</Text>}
  </>
);

/** Over one of a report's tables; `below` is the space under it, in CSS px. */
export const TableHeading = ({
  above = 0,
  below,
  children,
}: {
  readonly above?: number;
  readonly below: number;
  readonly children: ReactNode;
}) => (
  <Text
    {...(above > 0 ? { minPresenceAhead: px(80) } : {})}
    style={{ ...TEXT, fontWeight: 600, marginTop: px(above), marginBottom: px(below) }}
  >
    {children}
  </Text>
);

/** In place of a table with no rows. */
export const EmptyTable = ({ children }: { readonly children: string }) => (
  <Text style={{ ...TEXT, ...MUTED, textAlign: "center", paddingVertical: px(24) }}>
    {children}
  </Text>
);
