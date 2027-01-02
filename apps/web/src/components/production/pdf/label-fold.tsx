import { Page, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { measure } from "./metrics";
import {
  LABEL_MARGIN,
  LABEL_PRINT_SCALE,
  MUTED_FOREGROUND,
  PAPER,
  SANS,
  type Scale,
  scaleOf,
} from "./theme";

/**
 * The 4 × 6 label that pallet labels and production tags share, one a letter page, with the blank
 * flap at its top that the floor folds over the load.
 */

export const LABEL = { width: 384, height: 576 };
/** About 2.5 inches on paper. */
const FOLD_FLAP = 1.5 * 96;

/** What never moves (the 4 × 6, its fold), whatever its words are scaled to. */
export const frame = scaleOf(LABEL_PRINT_SCALE);

/** How wide a line of the heaviest type sets at 1 px. */
export const heavy = (text: string) => Math.max(measure(text, 1, 800), 0.1);

export function LabelPage({ children }: { readonly children: ReactNode }) {
  return (
    <Page
      size="LETTER"
      style={{ padding: LABEL_MARGIN, alignItems: "center", backgroundColor: PAPER }}
    >
      {children}
    </Page>
  );
}

/** The label under its fold. */
export function FoldedLabel({
  s,
  color,
  probe,
  children,
}: {
  readonly s: Scale;
  readonly color: string;
  /** Fitting only: as tall as its words, so running over shows as a second page. */
  readonly probe: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View
      // One label a page, always. (Not on the Page: there, react-pdf makes the page only as tall
      // as what is on it, not letter.)
      wrap={probe}
      style={{
        width: frame(LABEL.width),
        ...(probe
          ? { minHeight: frame(LABEL.height) }
          : { height: frame(LABEL.height), overflow: "hidden" }),
        fontFamily: SANS,
        fontSize: s(11),
        lineHeight: 1.25,
        color,
      }}
    >
      <View
        style={{
          height: frame(FOLD_FLAP),
          flexShrink: 0,
          alignItems: "center",
          justifyContent: "flex-end",
          borderBottomWidth: s(1),
          borderBottomStyle: "dashed",
          borderBottomColor: MUTED_FOREGROUND,
          paddingBottom: s(2),
        }}
      >
        <Text
          style={{
            fontSize: s(8),
            letterSpacing: s(8 * 0.12),
            textTransform: "uppercase",
            color: MUTED_FOREGROUND,
          }}
        >
          Fold
        </Text>
      </View>
      {children}
    </View>
  );
}

export function Caption({
  s,
  center = false,
  children,
}: {
  readonly s: Scale;
  readonly center?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Text
      style={{
        fontSize: s(11),
        lineHeight: 1.25,
        fontWeight: 700,
        letterSpacing: s(11 * 0.06),
        textTransform: "uppercase",
        ...(center ? { textAlign: "center" } : {}),
      }}
    >
      {children}
    </Text>
  );
}
