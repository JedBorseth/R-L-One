import { Path, Svg, Text, View } from "@react-pdf/renderer";
import { type CollectionTrip, TRIP_STATUS_LABELS, type Trip, tripLabel } from "@rl-one/domain";
import type { ReactNode } from "react";
import { PdfFacts, PdfLetterhead, XS } from "@/components/pdf/kit/parts";
import { COLORS, gaps, type PdfStyle, u } from "@/components/pdf/kit/theme";
import { formatDate } from "@/lib/format";

/** What the transport sheets share beyond the kit; `tight` takes in their gaps and row padding. */

export const MEDIUM: PdfStyle = { fontWeight: 500 };
export const SEMIBOLD: PdfStyle = { fontWeight: 600 };

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The logo; the sheet's title and the trip it is for. */
export function TripLetterhead({
  title,
  subtitle,
  trip,
  leaves = trip.departAt,
  tight,
}: {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly trip: Pick<Trip | CollectionTrip, "tripNo" | "tripDate" | "truckName" | "status"> & {
    readonly driverName: string | null;
    readonly departAt: string | null;
  };
  readonly leaves?: string | null;
  readonly tight: boolean;
}) {
  return (
    <PdfLetterhead title={title} subtitle={subtitle} gap={0} below={gaps(tight)(12)}>
      <PdfFacts
        size={14}
        gap={tight ? 0 : 2}
        labels="flex-start"
        facts={[
          ["Trip", tripLabel(trip.tripNo), { mono: true }],
          ["Date", formatDate(trip.tripDate)],
          ["Truck", trip.truckName],
          ["Driver", trip.driverName ?? "—"],
          ["Leaves", leaves ?? "—"],
          ["Status", TRIP_STATUS_LABELS[trip.status]],
        ]}
      />
    </PdfLetterhead>
  );
}

/** A tick, drawn: Inter has no ✓, which the browser takes from another font. */
export function CheckMark() {
  return (
    <Svg viewBox="0 0 12 12" style={{ width: u(10), height: u(16), flexShrink: 0 }}>
      <Path d="M2 6.4 L4.8 9.2 L10 2.8" stroke={COLORS.foreground} strokeWidth={1.3} fill="none" />
    </Svg>
  );
}

/** A column `px` CSS pixels wide, or with a `grow` share of what the fixed ones leave. */
interface SheetColumn {
  readonly head?: ReactNode;
  readonly width: { readonly px: number } | { readonly grow: number };
  readonly right?: boolean;
  /** Its cells', not its heading's. */
  readonly style?: PdfStyle;
}

export interface SheetRow<K extends string> {
  readonly key: string | number;
  /** What each column prints; one left out is empty. */
  readonly cells: Partial<Record<K, ReactNode>>;
  /** The row's own columns, where it spans some of the table's. */
  readonly columns?: Partial<Record<K, SheetColumn>>;
}

/** A table at 12 px: headings over a dark rule, then rows over light ones, never split. */
export function SheetTable<K extends string>({
  columns,
  rows,
  heads = true,
  tight,
  above = 0,
}: {
  readonly columns: Partial<Record<K, SheetColumn>>;
  readonly rows: ReadonlyArray<SheetRow<K>>;
  readonly heads?: boolean;
  readonly tight: boolean;
  readonly above?: string | number;
}) {
  const row = (
    of: Partial<Record<K, SheetColumn>>,
    content: (key: K, column: SheetColumn) => ReactNode,
    head: boolean,
  ) =>
    (Object.keys(of) as ReadonlyArray<K>).map((key) => {
      const column = of[key];
      if (!column) return null;
      const { width, right, style } = column;
      const cell = content(key, column);
      return (
        <View
          key={key}
          style={{
            paddingHorizontal: u(4),
            paddingVertical: gaps(tight)(4),
            ...("px" in width
              ? { width: u(width.px), flexShrink: 0 }
              : { flexGrow: width.grow, flexBasis: 0, flexShrink: 1 }),
            ...(right ? { alignItems: "flex-end", textAlign: "right" } : {}),
            ...(head ? {} : style),
          }}
        >
          {typeof cell === "string" ? <Text>{cell}</Text> : cell}
        </View>
      );
    });
  const ruled = (ink: string): PdfStyle => ({
    flexDirection: "row",
    borderBottomWidth: u(1),
    borderBottomColor: ink,
  });
  return (
    <View style={{ ...XS, marginTop: above }}>
      {heads && (
        <View fixed style={{ ...ruled(COLORS.foreground), ...SEMIBOLD }}>
          {row(columns, (_, column) => column.head, true)}
        </View>
      )}
      {rows.map(({ key, cells, columns: own = columns }) => (
        <View key={key} wrap={false} style={ruled(COLORS.border)}>
          {row(own, (k) => cells[k], false)}
        </View>
      ))}
    </View>
  );
}

/** "3 drops · 12 pallets · 1,840 lb" under the table. */
export const TripSums = ({
  tight,
  parts,
}: {
  readonly tight: boolean;
  readonly parts: ReadonlyArray<string | false>;
}) => (
  <Text style={{ ...XS, marginTop: gaps(tight)(16) }}>{parts.filter(Boolean).join(" · ")}</Text>
);
