import { Text, View } from "@react-pdf/renderer";
import { printedPhone } from "@rl-one/domain";
import type { ReactNode } from "react";
import { measureText, widest } from "./measure";
import { PdfLogo } from "./page";
import { COLORS, FONT, type FontWeight, LEADING, type PdfStyle, px, textSize } from "./theme";
import { WRAP_ANYWHERE } from "./wrap";

/**
 * The parts of `components/print/print-page.tsx` that the customer documents share, drawn
 * with react-pdf: the letterhead (logo, sender, title and facts), section headings and
 * addresses. Sized in CSS pixels as the HTML was, through a `Rem` (`remOf`), so a page shrunk
 * to fit shrinks them with it.
 */

/** CSS pixels to rem on a page whose `PdfPage` font size is `base` points at full size. */
export type Rem = (cssPx: number) => string;

/**
 * The `Rem` of a document whose body is `base` points: `remOf(9)(12)` is "1rem", the 12px
 * (9 pt) body. Give its `PdfPage` `fontSize = base × scale`.
 */
export const remOf =
  (base: number): Rem =>
  (cssPx) =>
    `${px(cssPx) / base}rem`;

/** The documents' body leading (preflight's 1.5, which their `text-[12px]` prints at). */
const LH = LEADING.normal;

/** RL Packaging's logo with the sender under it on the left; the title and facts on the right. */
export function PdfLetterhead({
  u,
  title,
  subtitle,
  from,
  children,
  style,
}: {
  readonly u: Rem;
  readonly title: string;
  readonly subtitle?: string | undefined;
  /** Under the logo (`PdfFromAddress`). */
  readonly from?: ReactNode;
  /** Under the title (`PdfFactList`). */
  readonly children?: ReactNode;
  readonly style?: PdfStyle;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        borderBottomWidth: u(2),
        borderBottomColor: COLORS.foreground,
        paddingBottom: u(12),
        ...style,
      }}
    >
      <View style={{ flexShrink: 0, marginRight: u(16) }}>
        {/* h-14 */}
        <PdfLogo height={u(56)} />
        {from ? <View style={{ marginTop: u(6) }}>{from}</View> : null}
      </View>
      <View style={{ alignItems: "flex-end", flexShrink: 1 }}>
        {/* text-xl font-bold tracking-[0.08em] uppercase: 20px on a 28px line. */}
        <Text
          style={{
            ...textSize(u(20), 1.4),
            fontWeight: 700,
            letterSpacing: u(1.6),
            textTransform: "uppercase",
            textAlign: "right",
          }}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ ...textSize(u(12), 16 / 12), color: COLORS.muted, textAlign: "right" }}>
            {subtitle}
          </Text>
        ) : null}
        {children}
      </View>
    </View>
  );
}

/** The sender's address under the logo: the name in the ink, the rest muted, 11px. */
export function PdfFromAddress({
  u,
  name,
  lines,
}: {
  readonly u: Rem;
  readonly name: string;
  readonly lines: ReadonlyArray<string>;
}) {
  return (
    <View style={{ ...textSize(u(11), LEADING.snug), color: COLORS.muted }}>
      <Text style={{ color: COLORS.foreground, fontWeight: 600 }}>{name}</Text>
      {lines.map((line) => (
        <Text key={line}>{line}</Text>
      ))}
    </View>
  );
}

/** One label and value of a `PdfFactList`. */
export interface PdfFact {
  readonly label: string;
  readonly value: string;
  /** Set in JetBrains Mono (document numbers). */
  readonly mono?: boolean;
  /** 500 when left out. */
  readonly weight?: FontWeight;
  /** Italic (Inter 500 only: `registerPdfItalic`). */
  readonly italic?: boolean;
  readonly color?: string;
}

/**
 * Label/value pairs in two right-aligned columns under the title, each as wide as its widest
 * entry, as the HTML `FactList` grid sets them; labels muted, values medium, 12px. A value
 * wider than `maxWidth` (CSS px) leaves wraps inside its column.
 */
export function PdfFactList({
  u,
  facts,
  maxWidth = 352,
}: {
  readonly u: Rem;
  readonly facts: ReadonlyArray<PdfFact>;
  readonly maxWidth?: number;
}) {
  const size = px(12);
  const gap = 12;
  // In CSS px, measured at full size: the rem scales them with the page.
  const toPx = (points: number) => points / 0.75;
  const labelWidth =
    Math.ceil(
      toPx(
        widest(
          facts.map((f) => f.label),
          { family: FONT.sans, weight: 400, size },
        ),
      ),
    ) + 1;
  const valueWidth = Math.min(
    maxWidth - labelWidth - gap,
    Math.ceil(
      toPx(
        facts.reduce(
          (w, f) =>
            Math.max(
              w,
              measureText(f.value, {
                family: f.mono ? FONT.mono : FONT.sans,
                weight: f.weight ?? 500,
                size,
              }),
            ),
          0,
        ),
      ),
    ) + 2,
  );
  return (
    <View style={{ marginTop: u(4), ...textSize(u(12), LH) }}>
      {facts.map((f, i) => (
        <View
          key={f.label}
          style={{
            flexDirection: "row",
            justifyContent: "flex-end",
            marginTop: i === 0 ? 0 : u(2),
          }}
        >
          <Text style={{ width: u(labelWidth), textAlign: "right", color: COLORS.muted }}>
            {f.label}
          </Text>
          <Text
            {...WRAP_ANYWHERE}
            style={{
              width: u(valueWidth),
              marginLeft: u(gap),
              textAlign: "right",
              fontWeight: f.weight ?? 500,
              ...(f.mono ? { fontFamily: FONT.mono } : {}),
              ...(f.italic ? { fontStyle: "italic" } : {}),
              ...(f.color ? { color: f.color } : {}),
            }}
          >
            {f.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** `SectionHeading`: small muted capitals over a block. */
export function PdfSectionHeading({ u, children }: { readonly u: Rem; readonly children: string }) {
  return (
    <Text
      style={{
        ...textSize(u(11), LH),
        color: COLORS.muted,
        marginBottom: u(4),
        fontWeight: 600,
        letterSpacing: u(0.66),
        textTransform: "uppercase",
      }}
    >
      {children}
    </Text>
  );
}

/** An address as `AddressBlock` prints one. */
export interface PdfAddress {
  readonly name: string;
  readonly lines: ReadonlyArray<string>;
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
  readonly country?: string;
  readonly phone?: string;
  readonly contactName?: string;
}

/** An address as printed: name, lines, "City BC V2T 1A1", the country when not Canada. */
export function PdfAddressBlock({
  address,
  empty = "—",
}: {
  readonly address: PdfAddress | null;
  readonly empty?: string;
}) {
  if (!address) return <Text style={{ color: COLORS.muted }}>{empty}</Text>;
  const place = [address.city, address.region].filter(Boolean).join(" ");
  // The HTML joins with two spaces, which a browser shows as one.
  const last = [place, address.postcode].filter(Boolean).join(" ");
  return (
    <View>
      <Text {...WRAP_ANYWHERE} style={{ fontWeight: 500 }}>
        {address.name}
      </Text>
      {address.lines.filter(Boolean).map((line) => (
        <Text key={line} {...WRAP_ANYWHERE}>
          {line}
        </Text>
      ))}
      {last ? <Text>{last}</Text> : null}
      {address.country && address.country !== "CA" ? <Text>{address.country}</Text> : null}
      {address.contactName ? (
        <Text style={{ color: COLORS.muted }}>Contact: {address.contactName}</Text>
      ) : null}
      {printedPhone(address.phone) ? (
        <Text style={{ color: COLORS.muted }}>Tel. {address.phone}</Text>
      ) : null}
    </View>
  );
}
