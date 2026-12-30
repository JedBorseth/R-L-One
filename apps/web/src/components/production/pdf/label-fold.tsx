import { Text, View } from "@react-pdf/renderer";
import { MUTED_FOREGROUND, type Scale } from "./theme";

/**
 * The 4 × 6 label sheet that pallet labels and production tags share, and the blank flap at
 * its top that the floor folds over the load (components/production/pallet-labels.tsx,
 * `FOLD_FLAP`, `h-[1.5in]`): one flap and one fold line for both, so they fold the same way.
 */

/** The label, CSS pixels: 4 × 6 inches. */
export const LABEL = { width: 384, height: 576 };
/** The blank flap at the top, CSS pixels: 1.5 inches (about 2.5 on paper). */
export const FOLD_FLAP = 1.5 * 96;

/**
 * The flap: blank, then a dashed fold line with a small FOLD over it. `frame` sizes the flap
 * (it never moves); `s` the line and the word, which scale with the rest of the writing.
 */
export function LabelFold({ frame, s }: { readonly frame: Scale; readonly s: Scale }) {
  return (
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
  );
}
