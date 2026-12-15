import { describe, expect, it } from "vitest";
import { despatchPalletCount, palletWeightHint } from "../src/components/despatch/pallet-weight.ts";
import { defaultCoordinatorFor, defaultLocationFor } from "../src/lib/my-defaults.ts";

const code = (c: string, attributes: Record<string, unknown> = {}, active = true) => ({
  code: c,
  active,
  attributes,
});

describe("default stock location", () => {
  const locations = [code("WHSE"), code("ZZBAY"), code("ZZOLD", {}, false)];
  const centres = [code("ZZA"), code("ZZB", { isDefault: true, locationCode: "WHSE" })];

  it("starts at the user's own location", () => {
    expect(defaultLocationFor("ZZBAY", centres, locations)).toBe("ZZBAY");
  });

  it("falls back to the default cost centre's, then to none", () => {
    expect(defaultLocationFor(null, centres, locations)).toBe("WHSE");
    // A retired location of the user's doesn't count.
    expect(defaultLocationFor("ZZOLD", centres, locations)).toBe("WHSE");
    expect(defaultLocationFor(undefined, [code("ZZA", { isDefault: true })], locations)).toBe(
      undefined,
    );
    expect(defaultLocationFor(null, [code("ZZA", { locationCode: "ZZBAY" })], locations)).toBe(
      undefined,
    );
  });
});

describe("default sales coordinator", () => {
  it("is the user's own while it is active", () => {
    const coordinators = [code("ZZ1"), code("ZZ2", {}, false)];
    expect(defaultCoordinatorFor("ZZ1", coordinators)).toBe("ZZ1");
    expect(defaultCoordinatorFor("ZZ2", coordinators)).toBe(undefined);
    expect(defaultCoordinatorFor(null, coordinators)).toBe(undefined);
  });
});

describe("pallet weight on a BOL", () => {
  it("counts the pallets as the server records them", () => {
    expect(despatchPalletCount(4, [{ pallets: 2 }], [1])).toBe(4);
    expect(despatchPalletCount(undefined, [{ pallets: 2 }, { pallets: 1 }], [1])).toBe(3);
    expect(despatchPalletCount(undefined, [], [1, undefined, 2])).toBe(3);
    expect(despatchPalletCount(undefined, [{ pallets: undefined }], [undefined])).toBe(undefined);
  });

  it("weighs one pallet type's pallets in pounds", () => {
    const types = [code("ZZP", { weightKg: 20 }), code("ZZN")];
    expect(palletWeightHint(4, ["ZZP", "ZZP"], types)).toEqual({
      pallets: 4,
      palletType: "ZZP",
      weightLb: 176,
    });
    // Mixed or unknown types, a type with no weight, or no count: no hint.
    expect(palletWeightHint(4, ["ZZP", "ZZN"], types)).toBe(null);
    expect(palletWeightHint(4, [null], types)).toBe(null);
    expect(palletWeightHint(4, ["ZZN"], types)).toBe(null);
    expect(palletWeightHint(undefined, ["ZZP"], types)).toBe(null);
  });
});
