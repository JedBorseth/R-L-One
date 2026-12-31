import { Text, View } from "@react-pdf/renderer";
import { printedPhone } from "@rl-one/domain";
import type { ReactNode } from "react";
import { measureText } from "@/components/pdf/kit/measure";
import { PdfLogo } from "@/components/pdf/kit/page";
import { COLORS, FONT, LEADING, px } from "@/components/pdf/kit/theme";
import type { AddressLike } from "@/components/print/print-page";

/**
 * The pieces of the print sheet (components/print/print-page.tsx) the BOLs and the draft BOL
 * are made of, drawn with react-pdf: the letterhead, fact lists, section headings and
 * addresses. Pure: props in, PDF elements out.
 *
 * Sizes are the HTML's, in CSS pixels, through `z(px, k)`: the points they print at, times the
 * scale `k` a document is set at to fit its page (1 is full size).
 */

/** A size in CSS pixels as points, at scale `k`. */
export const z = (cssPx: number, k = 1) => px(cssPx) * k;

/** `border-foreground/40` and `/50` on white, for the receipt's boxes and writing lines. */
export const FOREGROUND_40 = "#a3a2a1";
export const FOREGROUND_50 = "#8d8b8a";

/**
 * The letterhead: the logo (`h-14`) on the left; the title (`text-xl` bold, spaced capitals),
 * a muted subtitle (`text-xs`) and the facts under it on the right; a 2px rule under it all.
 * `squeeze` keeps that share of the space above the rule (a tightened document).
 */
export function Letterhead({
  title,
  subtitle,
  children,
  k = 1,
  squeeze = 1,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly children?: ReactNode;
  readonly k?: number;
  readonly squeeze?: number;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: z(16, k),
        borderBottomWidth: z(2, k),
        borderBottomColor: COLORS.foreground,
        paddingBottom: z(12, k) * squeeze,
      }}
    >
      <PdfLogo height={z(56, k)} />
      <View style={{ alignItems: "flex-end" }}>
        <DocTitle title={title} k={k} />
        {subtitle && <Subtitle k={k}>{subtitle}</Subtitle>}
        {children}
      </View>
    </View>
  );
}

/** A document's name: `text-xl font-bold tracking-[0.08em] uppercase`. */
export function DocTitle({ title, k = 1 }: { readonly title: string; readonly k?: number }) {
  const size = z(20, k);
  return (
    <Text
      style={{
        fontSize: size,
        lineHeight: 28 / 20,
        fontWeight: 700,
        letterSpacing: size * 0.08,
        textTransform: "uppercase",
      }}
    >
      {title}
    </Text>
  );
}

/** `text-muted-foreground text-xs` under a title. */
export function Subtitle({ children, k = 1 }: { readonly children: string; readonly k?: number }) {
  return (
    <Text style={{ fontSize: z(12, k), lineHeight: 16 / 12, color: COLORS.muted }}>{children}</Text>
  );
}

/** A label and its value; `mono` sets the value in the monospace face (document numbers). */
export type Fact = readonly [label: string, value: string, options?: { readonly mono?: boolean }];

/**
 * Label/value pairs in two columns (`FactList`: labels muted, values medium, `gap-x-3
 * gap-y-0.5`). The label column is as wide as its widest label, as CSS sizes an `auto` column.
 *
 * - `content`: the list is as wide as its widest row (beside the barcode in the BOL's letterhead).
 * - `fill`: the values take the rest of the width and wrap in it (the shipping box).
 * - `stretch`: as `fill`, but the values never wrap; the list spans its parent (the draft's
 *   letterhead, under a wider subtitle).
 */
export function FactList({
  facts,
  size = 14,
  align = "left",
  width = "fill",
  k = 1,
}: {
  readonly facts: ReadonlyArray<Fact>;
  /** Font size in CSS pixels: `text-sm` (14) or `text-[12px]`. */
  readonly size?: number;
  readonly align?: "left" | "right";
  readonly width?: "content" | "fill" | "stretch";
  readonly k?: number;
}) {
  const fontSize = z(size, k);
  const labelWidth =
    Math.max(
      ...facts.map(([label]) =>
        measureText(label, { family: FONT.sans, weight: 400, size: fontSize }),
      ),
    ) + 0.5;
  const valueWidth =
    Math.max(
      ...facts.map(([, value, o]) =>
        measureText(value, {
          family: o?.mono ? FONT.mono : FONT.sans,
          weight: 500,
          size: fontSize,
        }),
      ),
    ) + 0.5;
  const gap = z(12, k);
  return (
    <View
      style={{
        marginTop: z(4, k),
        fontSize,
        lineHeight: LEADING.snug,
        ...(width === "content" ? { width: labelWidth + gap + valueWidth } : {}),
        ...(width === "stretch" ? ({ alignSelf: "stretch" } as const) : {}),
      }}
    >
      {facts.map(([label, value, o], i) => (
        <View
          key={label}
          style={{ flexDirection: "row", gap, marginTop: i === 0 ? 0 : z(2, k) }}
          wrap={false}
        >
          <Text style={{ width: labelWidth, color: COLORS.muted, textAlign: align }}>{label}</Text>
          <Text
            style={{
              fontWeight: 500,
              textAlign: align,
              ...(o?.mono ? { fontFamily: FONT.mono } : {}),
              ...(width === "content" ? { width: valueWidth } : {}),
              ...(width === "stretch" ? { flexGrow: 1, flexShrink: 0, flexBasis: valueWidth } : {}),
              ...(width === "fill" ? { flexGrow: 1, flexBasis: 0 } : {}),
            }}
          >
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** `text-muted-foreground mb-1 text-[11px] font-semibold tracking-[0.06em] uppercase`. */
export function SectionHeading({
  children,
  k = 1,
}: {
  readonly children: string;
  readonly k?: number;
}) {
  const size = z(11, k);
  return (
    <Text
      style={{
        color: COLORS.muted,
        marginBottom: z(4, k),
        fontSize: size,
        lineHeight: LEADING.snug,
        fontWeight: 600,
        letterSpacing: size * 0.06,
        textTransform: "uppercase",
      }}
    >
      {children}
    </Text>
  );
}

/** An address as printed: name, lines, "City BC V2T 1A1", the country when not Canada. */
export function AddressBlock({
  address,
  empty = "—",
}: {
  readonly address: AddressLike | null;
  readonly empty?: string;
}) {
  if (!address) return <Text style={{ color: COLORS.muted }}>{empty}</Text>;
  const place = [address.city, address.region].filter(Boolean).join(" ");
  // The HTML joins with two spaces, which a browser shows as one; react-pdf would keep both.
  const last = [place, address.postcode].filter(Boolean).join(" ");
  return (
    <View>
      <Text style={{ fontWeight: 500 }}>{address.name}</Text>
      {address.lines.filter(Boolean).map((line) => (
        <Text key={line}>{line}</Text>
      ))}
      {last && <Text>{last}</Text>}
      {address.country && address.country !== "CA" && <Text>{address.country}</Text>}
      {address.contactName && (
        <Text style={{ color: COLORS.muted }}>Contact: {address.contactName}</Text>
      )}
      {printedPhone(address.phone) && (
        <Text style={{ color: COLORS.muted }}>Tel. {address.phone}</Text>
      )}
    </View>
  );
}
