import { describe, expect, it } from "vitest";
import { approvalKey, quoteStanding } from "../src/components/quotes/editor/badges";

const draft = {
  status: "draft",
  approvalStatus: "none",
  needsApproval: true,
  rebuildsItem: false,
  specNo: null,
  replacedBy: null,
} as const;

describe("where a quote stands on approval", () => {
  it("holds a draft that needs approval, but not one that may keep its item's prices", () => {
    expect(quoteStanding(draft).label).toBe("Draft, needs approval");
    expect(quoteStanding({ ...draft, rebuildsItem: true }).label).toBe("Draft");
    expect(approvalKey({ ...draft, rebuildsItem: true })).toBeNull();
  });

  it("says how far a rebuild's approval has come once somebody asks for it", () => {
    const asked = { ...draft, rebuildsItem: true, approvalStatus: "submitted" } as const;
    expect(quoteStanding(asked).label).toBe("Awaiting approval");
  });
});
