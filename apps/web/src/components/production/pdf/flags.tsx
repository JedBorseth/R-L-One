import { Text, View } from "@react-pdf/renderer";
import type { ItemFlag } from "@rl-one/domain";
import { FLAG_DOT, INK, type Scale } from "./theme";

/** The item's flags with their names (`ItemFlags variant="print"`): dots ringed in black. */
export function Flags({
  s,
  flags,
  size,
}: {
  readonly s: Scale;
  readonly flags: ReadonlyArray<ItemFlag>;
  /** Type size, CSS pixels. */
  readonly size: number;
}) {
  if (flags.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: s(12), rowGap: s(2) }}>
      {flags.map((f) => (
        <View key={f.id} style={{ flexDirection: "row", alignItems: "center", gap: s(4) }}>
          <View
            style={{
              width: s(10),
              height: s(10),
              borderRadius: s(5),
              backgroundColor: FLAG_DOT[f.colour] ?? "#a1a1aa",
              borderWidth: s(1),
              borderColor: INK,
            }}
          />
          <Text style={{ fontSize: s(size), fontWeight: 600 }}>{f.name}</Text>
        </View>
      ))}
    </View>
  );
}
