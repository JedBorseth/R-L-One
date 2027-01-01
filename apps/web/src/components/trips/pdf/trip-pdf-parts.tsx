import { Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import type { PrintedAddress } from "@rl-one/domain";
import type { ReactNode } from "react";
import { PdfLogo } from "@/components/pdf/kit/page";
import { COLORS, FONT, LEADING, type PdfStyle, px, textSize } from "@/components/pdf/kit/theme";

/**
 * What the transport paperwork PDFs share: the letterhead, the facts beside it, addresses,
 * section headings and a plain table, drawn as the HTML print page drew them
 * (`components/print/print-page.tsx`). Pure: props in, react-pdf elements out.
 *
 * Sizes are the HTML sheet's CSS pixels, written `p(px)`: in rem, so a page set at
 * `BASE × scale` (`PdfPage fontSize`) shrinks everything on it while its margins stay half an
 * inch (components/pdf/kit/README.md).
 */

/** The sheet's body size (the HTML page's 14 px), and the size of a rem at scale 1. */
export const BASE = px(14);
/** The table's `text-xs` (12 px), the smallest body text on the sheets. */
export const SMALLEST_PT = px(12);

/** `cssPx` CSS pixels at the page's scale. */
export const p = (cssPx: number) => `${px(cssPx) / BASE}rem`;

/** How a sheet is set: `tight` takes in the gaps and the row padding. */
export const sheetStyles = (tight: boolean) => {
  const y = (cssPx: number) => p(tight ? cssPx / 2 : cssPx);
  return StyleSheet.create({
    gap: { marginTop: y(16) },
    xs: textSize(p(12), 16 / 12),
    muted: { color: COLORS.muted },
    medium: { fontWeight: 500 },
    semibold: { fontWeight: 600 },
    mono: { fontFamily: FONT.mono },
    right: { textAlign: "right" },
    letterhead: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      borderBottomWidth: p(2),
      borderBottomColor: COLORS.foreground,
      paddingBottom: y(12),
    },
    title: {
      ...textSize(p(20), 28 / 20),
      fontWeight: 700,
      letterSpacing: p(20 * 0.08),
      textTransform: "uppercase",
      textAlign: "right",
    },
    fact: { ...textSize(p(14), 20 / 14), marginBottom: tight ? 0 : p(2) },
    heading: {
      ...textSize(p(11), LEADING.normal),
      marginTop: y(16),
      marginBottom: p(4),
      fontWeight: 600,
      letterSpacing: p(11 * 0.06),
      textTransform: "uppercase",
      color: COLORS.muted,
    },
    headRow: {
      flexDirection: "row",
      borderBottomWidth: p(1),
      borderBottomColor: COLORS.foreground,
      fontWeight: 600,
    },
    row: { flexDirection: "row", borderBottomWidth: p(1), borderBottomColor: COLORS.border },
    cell: { paddingHorizontal: p(4), paddingVertical: y(4) },
    signatures: { flexDirection: "row", marginTop: y(24) },
    signature: {
      flex: 1,
      borderTopWidth: p(1),
      borderTopColor: COLORS.foreground,
      paddingTop: p(4),
    },
  });
};

export type SheetStyles = ReturnType<typeof sheetStyles>;

/** The logo on the left; the sheet's title, subtitle and facts on the right. */
export function Letterhead({
  s,
  title,
  subtitle,
  children,
}: {
  readonly s: SheetStyles;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly children?: ReactNode;
}) {
  return (
    <View style={s.letterhead}>
      <PdfLogo height={p(56)} />
      <View style={{ alignItems: "flex-end" }}>
        <Text style={s.title}>{title}</Text>
        {subtitle && <Text style={[s.xs, s.muted, s.right]}>{subtitle}</Text>}
        {children}
      </View>
    </View>
  );
}

/** Label and value pairs in two right-aligned columns (`FactList`). */
export function FactList({
  s,
  facts,
}: {
  readonly s: SheetStyles;
  readonly facts: ReadonlyArray<readonly [string, ReactNode]>;
}) {
  return (
    <View style={{ flexDirection: "row", marginTop: p(4) }}>
      <View style={{ marginRight: p(12) }}>
        {facts.map(([label]) => (
          <Text key={label} style={[s.fact, s.muted]}>
            {label}
          </Text>
        ))}
      </View>
      <View style={{ alignItems: "flex-end" }}>
        {facts.map(([label, value]) => (
          <Text key={label} style={[s.fact, s.medium, s.right]}>
            {value}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** A heading over a section, never left alone at the foot of a page. */
export function SectionHeading({
  s,
  children,
}: {
  readonly s: SheetStyles;
  readonly children: string;
}) {
  return (
    <Text minPresenceAhead={48} style={s.heading}>
      {children}
    </Text>
  );
}

/** An address as printed: name, lines, "City BC  V2T 1A1", country when not Canada. */
export function AddressBlock({
  s,
  address,
}: {
  readonly s: SheetStyles;
  readonly address: PrintedAddress | null;
}) {
  if (!address) return <Text style={s.muted}>—</Text>;
  const place = [address.city, address.region].filter(Boolean).join(" ");
  const last = [place, address.postcode].filter(Boolean).join("  ");
  return (
    <View>
      <Text style={s.medium}>{address.name}</Text>
      {address.lines.filter(Boolean).map((line) => (
        <Text key={line}>{line}</Text>
      ))}
      {last && <Text>{last}</Text>}
      {address.country && address.country !== "CA" && <Text>{address.country}</Text>}
      {address.contactName && <Text style={s.muted}>Contact: {address.contactName}</Text>}
      {address.phone && <Text style={s.muted}>Tel. {address.phone}</Text>}
    </View>
  );
}

/** A tick, drawn: Inter has no ✓, which the browser takes from another font. */
export function CheckMark() {
  return (
    <Svg viewBox="0 0 12 12" style={{ width: p(10), height: p(16), flexShrink: 0 }}>
      <Path d="M2 6.4 L4.8 9.2 L10 2.8" stroke={COLORS.foreground} strokeWidth={1.3} fill="none" />
    </Svg>
  );
}

/**
 * A column's width: `px` CSS pixels, or a `grow` share of what the fixed columns leave. A cell
 * that spans the shared columns of a row takes `grow: 1` and is that row's only shared cell.
 */
export type ColumnWidth = { readonly px: number } | { readonly grow: number };

const widthStyle = (width: ColumnWidth): PdfStyle =>
  "px" in width
    ? { width: p(width.px), flexShrink: 0 }
    : { flexGrow: width.grow, flexBasis: 0, flexShrink: 1 };

/** The column headings, under a dark rule; repeated at the top of each page while measuring. */
export function HeadRow({
  s,
  children,
}: {
  readonly s: SheetStyles;
  readonly children: ReactNode;
}) {
  return (
    <View fixed style={s.headRow}>
      {children}
    </View>
  );
}

/** A row under a light rule, never split across pages. */
export function Row({ s, children }: { readonly s: SheetStyles; readonly children: ReactNode }) {
  return (
    <View wrap={false} style={s.row}>
      {children}
    </View>
  );
}

/** A table cell (`px-1 py-1`, top-aligned). */
export function Cell({
  s,
  width,
  right,
  style,
  children,
}: {
  readonly s: SheetStyles;
  readonly width: ColumnWidth;
  readonly right?: boolean;
  readonly style?: PdfStyle | ReadonlyArray<PdfStyle>;
  readonly children?: ReactNode;
}) {
  const extra = style === undefined ? [] : Array.isArray(style) ? style : [style as PdfStyle];
  return (
    <View
      style={[
        s.cell,
        widthStyle(width),
        right ? { alignItems: "flex-end", textAlign: "right" } : {},
        ...extra,
      ]}
    >
      {typeof children === "string" || typeof children === "number" ? (
        <Text>{children}</Text>
      ) : (
        children
      )}
    </View>
  );
}
