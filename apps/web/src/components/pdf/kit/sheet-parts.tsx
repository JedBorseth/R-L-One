import { Text, View } from "@react-pdf/renderer";
import { printedPhone } from "@rl-one/domain";
import type { ReactNode } from "react";
import type { AddressLike } from "@/components/print/print-page";
import { PdfLogo } from "./page";
import { COLORS, LEADING, px, textSize } from "./theme";

/**
 * The pieces of `components/print/print-page.tsx` that the letter-style documents share (the
 * purchase order, the price increase letter, and the others as they move to PDF): the
 * letterhead with the logo and the document's title, the label/value facts under it, section
 * headings and addresses. Sizes are the HTML's Tailwind classes in points (`px`).
 *
 * Everything is sized in rem through `r`, so a document shrunk to fit (its `PdfPage` set at
 * `base × scale`) shrinks these with it.
 */

/** Points to rem on a page whose `fontSize` is `base × scale`. */
export type Rem = (points: number) => string;

/** `r` for a document whose full-size body text is `base` points. */
export const remOf =
  (base: number): Rem =>
  (points) =>
    `${points / base}rem`;

/**
 * RL Packaging's logo on the left (`h-14`), the document's title on the right
 * (`text-xl font-bold tracking-[0.08em] uppercase`) and, under it, its facts; a rule under all
 * of it (`border-b-2 pb-3`).
 */
export function PdfLetterhead({
  r,
  gap = r,
  title,
  from,
  children,
}: {
  readonly r: Rem;
  /** Units for the space under it, which a tightened page closes up. */
  readonly gap?: Rem;
  readonly title: string;
  /** Under the logo: the sender's address and contact details. */
  readonly from?: ReactNode;
  /** Usually `PdfFacts`. */
  readonly children?: ReactNode;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        borderBottomWidth: r(px(2)),
        borderBottomColor: COLORS.foreground,
        paddingBottom: gap(px(12)),
      }}
    >
      <View style={{ flexShrink: 0 }}>
        <PdfLogo height={r(px(56))} />
        {from ? <View style={{ marginTop: r(px(6)) }}>{from}</View> : null}
      </View>
      <View style={{ marginLeft: r(px(16)), alignItems: "flex-end" }}>
        <Text
          style={{
            ...textSize(r(px(20)), 1.4),
            fontWeight: 700,
            letterSpacing: r(px(20) * 0.08),
            textTransform: "uppercase",
            textAlign: "right",
          }}
        >
          {title}
        </Text>
        {children}
      </View>
    </View>
  );
}

/**
 * Label/value pairs in two columns, each as wide as its widest entry
 * (`grid-cols-[auto_1fr] gap-x-3 gap-y-0.5`), both right-aligned as they are under the
 * letterhead's title.
 */
export function PdfFacts({
  r,
  size,
  facts,
}: {
  readonly r: Rem;
  /** Points. */
  readonly size: number;
  readonly facts: ReadonlyArray<readonly [string, ReactNode]>;
}) {
  const line = (i: number) => ({
    ...textSize(r(size), LEADING.normal),
    marginTop: i === 0 ? 0 : r(px(2)),
  });
  return (
    <View style={{ marginTop: r(px(4)), flexDirection: "row" }}>
      <View style={{ alignItems: "flex-end", marginRight: r(px(12)) }}>
        {facts.map(([label], i) => (
          <Text key={label} style={{ ...line(i), color: COLORS.muted }}>
            {label}
          </Text>
        ))}
      </View>
      <View style={{ alignItems: "flex-end" }}>
        {facts.map(([label, value], i) => (
          <Text key={label} style={{ ...line(i), fontWeight: 500 }}>
            {value}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** `text-muted-foreground mb-1 text-[11px] font-semibold tracking-[0.06em] uppercase`. */
export function PdfSectionHeading({ r, children }: { readonly r: Rem; readonly children: string }) {
  return (
    <Text
      style={{
        ...textSize(r(px(11)), LEADING.normal),
        color: COLORS.muted,
        marginBottom: r(px(4)),
        fontWeight: 600,
        letterSpacing: r(px(11) * 0.06),
        textTransform: "uppercase",
      }}
    >
      {children}
    </Text>
  );
}

/**
 * An address as printed: name, lines, "City BC V2T 1A1", the country when not Canada, then the
 * contact and phone. Set in the size and leading of the text around it.
 */
export function PdfAddress({
  address,
  muted = false,
}: {
  readonly address: AddressLike;
  /** The whole block in the muted colour (the sender's address under the logo). */
  readonly muted?: boolean;
}) {
  const place = [address.city, address.region].filter(Boolean).join(" ");
  // print-page.tsx puts two spaces before the postcode, which HTML shows as one.
  const last = [place, address.postcode].filter(Boolean).join(" ");
  const quiet = { color: COLORS.muted };
  return (
    <View style={muted ? quiet : {}}>
      <Text style={{ fontWeight: 500 }}>{address.name}</Text>
      {address.lines.filter(Boolean).map((line, i) => (
        // Two lines of an address may read alike: their place is their identity.
        <Text key={i}>{line}</Text>
      ))}
      {last ? <Text>{last}</Text> : null}
      {address.country && address.country !== "CA" ? <Text>{address.country}</Text> : null}
      {address.contactName ? <Text style={quiet}>Contact: {address.contactName}</Text> : null}
      {printedPhone(address.phone) ? <Text style={quiet}>Tel. {address.phone}</Text> : null}
    </View>
  );
}
