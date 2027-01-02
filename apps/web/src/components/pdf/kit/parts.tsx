import { Text, View } from "@react-pdf/renderer";
import { type CompanySettings, printedPhone } from "@rl-one/domain";
import { Children, type ReactNode } from "react";
import type { AddressLike } from "@/components/print/print-page";
import { companyAddressLines, companyLetterhead } from "@/lib/company-address";
import type { Fit } from "./fit";
import { widest } from "./measure";
import { PageFooter, PdfLogo, PdfPage } from "./page";
import { TNUM } from "./text";
import {
  COLORS,
  FONT,
  type FontWeight,
  LEADING,
  LETTER,
  type PdfStyle,
  px,
  REM,
  textSize,
  u,
} from "./theme";
import { WRAP_ANYWHERE } from "./wrap";

/**
 * The parts of `components/print/print-page.tsx` the documents share, drawn with react-pdf: the
 * page, the letterhead, facts, section headings and addresses. Sized in CSS pixels as the HTML
 * was, through `u`, so they go on a `SheetPage`.
 */

/** A page set as `fit` says, its text `size` CSS px; its foot says "`label` · Page 2 of 3". */
export function SheetPage({
  fit,
  size = 12,
  leading = LEADING.normal,
  label,
  onePage = false,
  style = {},
  children,
}: {
  readonly fit: Fit;
  readonly size?: number;
  readonly leading?: number;
  readonly label?: string;
  readonly onePage?: boolean;
  readonly style?: PdfStyle;
  readonly children: ReactNode;
}) {
  return (
    <PdfPage
      fontSize={REM * fit.scale}
      bodySize={u(size)}
      lineHeight={leading}
      onePage={onePage}
      style={style}
      footer={label === undefined ? null : <PageFooter label={label} />}
    >
      {children}
    </PdfPage>
  );
}

export const capitals = (size: number, spacing: number): PdfStyle => ({
  letterSpacing: u(size * spacing),
  textTransform: "uppercase",
});

/** Small text under or beside the rest: `text-xs` is 12 px on a 16 px line. */
export const XS = textSize(u(12), 16 / 12);
export const MUTED = { color: COLORS.muted };

/** A document's name (`text-xl font-bold tracking-[0.08em] uppercase`) over its muted subtitle. */
export function DocTitle({
  title,
  subtitle,
  align = "right",
}: {
  readonly title: string;
  readonly subtitle?: string | null | undefined;
  readonly align?: "left" | "right";
}) {
  const style: PdfStyle = { ...textSize(u(20), 1.4), fontWeight: 700, ...capitals(20, 0.08) };
  return (
    <>
      <Text style={{ ...style, textAlign: align }}>{title}</Text>
      {subtitle ? <Text style={{ ...XS, ...MUTED, textAlign: align }}>{subtitle}</Text> : null}
    </>
  );
}

/** Two sides over a 2px rule: a letterhead's row. */
export const letterheadRow = (below: string): PdfStyle => ({
  flexDirection: "row",
  justifyContent: "space-between",
  alignItems: "flex-start",
  borderBottomWidth: u(2),
  borderBottomColor: COLORS.foreground,
  paddingBottom: below,
});

/** The logo and the sender on the left, the title and its facts on the right, a rule under them. */
export function PdfLetterhead({
  title,
  subtitle,
  company = null,
  from,
  below = u(12),
  gap = 16,
  children,
}: {
  readonly title: string;
  readonly subtitle?: string | null | undefined;
  /** Our name, address, phone and email under the logo; null prints the logo alone. */
  readonly company?: CompanySettings | null;
  /** Under the logo, in place of `company`. */
  readonly from?: ReactNode;
  /** The space over the rule. */
  readonly below?: string;
  /** The least space between the two sides, in CSS px. */
  readonly gap?: number;
  /** The facts. */
  readonly children?: ReactNode;
}) {
  const sender = companyLetterhead(company);
  const under =
    from ??
    (sender.lines.length === 0 ? null : (
      <View style={{ ...textSize(u(11), LEADING.snug), ...MUTED }}>
        <Text style={{ color: COLORS.foreground, fontWeight: 600 }}>{sender.name}</Text>
        {sender.lines.map((line) => (
          <Text key={line}>{line}</Text>
        ))}
      </View>
    ));
  return (
    <View style={letterheadRow(below)}>
      <View style={{ flexShrink: 0, marginRight: u(gap) }}>
        <PdfLogo height={u(56)} />
        {under ? <View style={{ marginTop: u(6) }}>{under}</View> : null}
      </View>
      <View style={{ alignItems: "flex-end", flexShrink: 1 }}>
        <DocTitle title={title} subtitle={subtitle} />
        {children}
      </View>
    </View>
  );
}

/** A label and its value: `mono` for document numbers; 500 when no weight is given. */
export type Fact = readonly [
  label: string,
  value: string,
  look?:
    | undefined
    | {
        readonly mono?: boolean;
        readonly weight?: FontWeight;
        /** Inter 500 only (`registerPdfItalic`). */
        readonly italic?: boolean;
        readonly color?: string;
      },
];

const factStyle = ([, , look = {}]: Fact): PdfStyle => ({
  fontWeight: look.weight ?? 500,
  ...(look.mono ? { fontFamily: FONT.mono } : {}),
  ...(look.italic ? { fontStyle: "italic" } : {}),
  ...(look.color ? { color: look.color } : {}),
});

/** A new fact, when there is a value for it: spread it into a list of facts. */
export const fact = (
  label: string,
  value: string | null | undefined,
  look?: Fact[2],
): ReadonlyArray<Fact> => (value ? [[label, value, look]] : []);

/**
 * Label/value pairs in two columns under a title, as wide as their text. The 14 px list keeps its
 * `gap` under the last row too, as its HTML did.
 */
export function PdfFacts({
  facts,
  size = 12,
  gap = 2,
  labels = "flex-end",
}: {
  readonly facts: ReadonlyArray<Fact>;
  readonly size?: 12 | 14;
  readonly gap?: number;
  /** Which side of their column the labels sit. */
  readonly labels?: "flex-start" | "flex-end";
}) {
  const line = (i: number): PdfStyle => ({
    ...textSize(u(size), size === 14 ? 20 / 14 : LEADING.normal),
    marginBottom: size === 12 && i === facts.length - 1 ? 0 : u(gap),
  });
  return (
    <View style={{ marginTop: u(4), flexDirection: "row" }}>
      <View style={{ marginRight: u(12), alignItems: labels }}>
        {facts.map(([label], i) => (
          <Text key={label} style={{ ...line(i), ...MUTED }}>
            {label}
          </Text>
        ))}
      </View>
      <View style={{ alignItems: "flex-end" }}>
        {facts.map((f, i) => (
          <Text key={f[0]} style={{ ...line(i), ...factStyle(f), textAlign: "right" }}>
            {f[1]}
          </Text>
        ))}
      </View>
    </View>
  );
}

/**
 * Label/value pairs, each label column as wide as its widest label (`FactList`), and the values:
 *
 * - `content`: as wide as the widest.
 * - `capped`: the same in whole CSS pixels, but the list no wider than 352 px: a longer value
 *   wraps, anywhere in a long word.
 * - `fill`: the rest of the width, and wrap in it.
 * - `stretch`: as `fill`, but never wrap; the list spans its parent.
 */
export function PdfFactList({
  facts,
  size = 12,
  width,
  align = "right",
  scale = 1,
}: {
  readonly facts: ReadonlyArray<Fact>;
  /** CSS pixels. */
  readonly size?: number;
  readonly width: "content" | "capped" | "fill" | "stretch";
  readonly align?: "left" | "right";
  /** The page's, which the half point of slack on a column does not shrink with. */
  readonly scale?: number;
}) {
  const capped = width === "capped";
  const inPx = (column: 0 | 1, slack: number) => {
    const widestPx =
      Math.max(
        ...facts.map((f) =>
          widest([f[column]], {
            family: column === 1 && f[2]?.mono ? FONT.mono : FONT.sans,
            weight: column === 1 ? (f[2]?.weight ?? 500) : 400,
            size: px(size),
          }),
        ),
      ) / px(1);
    return capped ? Math.ceil(widestPx) + slack : widestPx + 0.5 / px(scale);
  };
  const labelWidth = inPx(0, 1);
  const valueWidth = capped ? Math.min(352 - labelWidth - 12, inPx(1, 2)) : inPx(1, 2);
  const values: PdfStyle = {
    content: { width: u(valueWidth) },
    capped: { width: u(valueWidth) },
    fill: { flexGrow: 1, flexBasis: 0 },
    stretch: { flexGrow: 1, flexShrink: 0, flexBasis: u(valueWidth) },
  }[width];
  return (
    <View
      style={{
        marginTop: u(4),
        ...textSize(u(size), capped ? LEADING.normal : LEADING.snug),
        ...(width === "stretch" ? { alignSelf: "stretch" } : {}),
      }}
    >
      {facts.map((f, i) => (
        <View
          key={f[0]}
          wrap={false}
          style={{ flexDirection: "row", marginTop: i === 0 ? 0 : u(2) }}
        >
          <Text style={{ width: u(labelWidth), ...MUTED, textAlign: align }}>{f[0]}</Text>
          <Text
            {...(capped ? WRAP_ANYWHERE : {})}
            style={{ marginLeft: u(12), textAlign: align, ...factStyle(f), ...values }}
          >
            {f[1]}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** Small muted capitals over a block (`text-[11px] font-semibold tracking-[0.06em] uppercase`). */
export function PdfSectionHeading({
  leading = LEADING.normal,
  above = 0,
  children,
}: {
  readonly leading?: number | undefined;
  /** The space over it; with some, it never stands alone at the foot of a page. */
  readonly above?: number | string;
  readonly children: string;
}) {
  return (
    <Text
      {...(above === 0 ? {} : { minPresenceAhead: 48 })}
      style={{
        ...textSize(u(11), leading),
        ...MUTED,
        marginTop: above,
        marginBottom: u(4),
        fontWeight: 600,
        ...capitals(11, 0.06),
      }}
    >
      {children}
    </Text>
  );
}

/** A heading with its words under it; nothing when there are none. */
export function PdfSection({
  heading,
  leading,
  above = 0,
  children,
}: {
  readonly heading: string;
  readonly leading?: number;
  readonly above?: number | string;
  readonly children: ReactNode;
}) {
  return children ? (
    <View style={{ marginTop: above }}>
      <PdfSectionHeading leading={leading}>{heading}</PdfSectionHeading>
      {children}
    </View>
  ) : null;
}

/** An address as printed: name, lines, "City BC V2T 1A1", the country when not Canada. */
export function PdfAddress({
  address,
  anywhere = false,
  driver = false,
}: {
  readonly address: AddressLike | null;
  /** Long words in it may break (wrap.ts). */
  readonly anywhere?: boolean;
  /** As the transport sheets have it: the postcode set apart, and a phone number cut short too. */
  readonly driver?: boolean;
}) {
  if (!address) return <Text style={MUTED}>—</Text>;
  const wrap = anywhere ? WRAP_ANYWHERE : {};
  const town = [address.city, address.region].filter(Boolean).join(" ");
  const place = [town, address.postcode].filter(Boolean).join(driver ? "  " : " ");
  const phone = driver ? address.phone : printedPhone(address.phone);
  return (
    <View>
      <Text {...wrap} style={{ fontWeight: 500 }}>
        {address.name}
      </Text>
      {address.lines.filter(Boolean).map((line, i) => (
        // Two lines of an address may read alike: their place is their identity.
        <Text key={i} {...wrap}>
          {line}
        </Text>
      ))}
      {place ? <Text>{place}</Text> : null}
      {address.country && address.country !== "CA" ? <Text>{address.country}</Text> : null}
      {address.contactName ? <Text style={MUTED}>Contact: {address.contactName}</Text> : null}
      {phone ? <Text style={MUTED}>Tel. {address.phone}</Text> : null}
    </View>
  );
}

/** Who ships it: our name, address and phone (Setup › Company). */
export const PdfCompany = ({ company }: { readonly company: CompanySettings | null }) => (
  <>
    <Text style={{ fontWeight: 500 }}>{company?.name || "RL Packaging"}</Text>
    {(company ? companyAddressLines(company) : []).map((line) => (
      <Text key={line}>{line}</Text>
    ))}
    {company?.phone ? <Text>Tel. {company.phone}</Text> : null}
  </>
);

/** Its children side by side in equal columns, `gap` CSS px apart. */
export function SideBySide({
  gap,
  style = {},
  children,
}: {
  readonly gap: number;
  readonly style?: PdfStyle;
  readonly children: ReactNode;
}) {
  return (
    <View style={{ flexDirection: "row", ...style }}>
      {Children.map(children, (child, i) => (
        <View style={{ flexGrow: 1, flexBasis: 0, marginLeft: i === 0 ? 0 : u(gap) }}>{child}</View>
      ))}
    </View>
  );
}

/** Lines to sign on, `gap` CSS px apart, each with its label under it. */
export const SignOff = ({
  labels,
  ...row
}: {
  readonly labels: ReadonlyArray<string>;
  readonly gap: number;
  readonly style: PdfStyle;
}) => (
  <SideBySide {...row}>
    {labels.map((label) => (
      <View
        key={label}
        style={{ borderTopWidth: u(1), borderTopColor: COLORS.foreground, paddingTop: u(4) }}
      >
        <Text>{label}</Text>
      </View>
    ))}
  </SideBySide>
);

/** A box across the page. */
export const boxed = (border = 2): PdfStyle => ({
  borderWidth: u(border),
  borderColor: COLORS.foreground,
  borderRadius: u(6),
  paddingHorizontal: u(12),
  paddingVertical: u(6),
});

export const BANNER_TEXT: PdfStyle = {
  ...textSize(u(13), LEADING.normal),
  textAlign: "center",
  fontWeight: 600,
  ...capitals(13, 0.04),
};

/** Words across the page, boxed: "Void", "Cancelled". */
export const PdfBanner = ({
  above,
  children,
}: {
  readonly above: string;
  readonly children: string;
}) => (
  <View style={{ ...boxed(), marginTop: above }}>
    <Text style={BANNER_TEXT}>{children}</Text>
  </View>
);

/** The small muted words that close a document, under a light rule. */
export const closingStyle = (size: number, above: string, pad: string): PdfStyle => ({
  marginTop: above,
  borderTopWidth: u(1),
  borderTopColor: COLORS.foreground30,
  paddingTop: pad,
  ...MUTED,
  ...textSize(u(size), LEADING.normal),
});

/** What goes under the lines: the notes on the left, the totals in a column on the right. */
export const ClosingColumns = ({
  above,
  scale,
  notes,
  children,
}: {
  readonly above: string;
  readonly scale: number;
  readonly notes: ReactNode;
  readonly children: ReactNode;
}) => (
  <View style={{ flexDirection: "row", alignItems: "flex-start", marginTop: above }}>
    <View
      style={{
        maxWidth: u((LETTER.contentWidth * 0.55) / scale / px(1)),
        flexShrink: 1,
        marginRight: u(32),
      }}
    >
      {notes}
    </View>
    <View style={{ marginLeft: "auto", width: u(288), flexShrink: 0 }}>{children}</View>
  </View>
);

/** A label and its figure in the totals; `total` is the last one, bold under a rule. */
export const TotalRow = ({
  label,
  value,
  above = 4,
  total = false,
}: {
  readonly label: ReactNode;
  readonly value: string;
  /** The space over it, in CSS px. */
  readonly above?: number;
  readonly total?: boolean;
}) => (
  <View
    style={{
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-end",
      marginTop: u(above),
      ...(total
        ? { borderTopWidth: u(2), borderTopColor: COLORS.foreground, paddingTop: u(4) }
        : {}),
    }}
  >
    <Text style={{ fontWeight: total ? 600 : 400 }}>{label}</Text>
    <Text
      style={{
        marginLeft: u(16),
        // Not on words: a tabular space is wider.
        ...(/\d/.test(value) ? TNUM : {}),
        ...(total ? { ...textSize(u(14), LEADING.normal), fontWeight: 700 } : {}),
      }}
    >
      {value}
    </Text>
  </View>
);
