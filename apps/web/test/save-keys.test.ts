import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveAnswered, saveKeyFor } from "../src/lib/save-keys.ts";

describe("the keys of unanswered saves", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => void vi.useRealTimers());

  it("keeps a key until the save is answered, then makes a new one", () => {
    const call = 'enterSalesOrder:{"customerCode":"ZZA"}';
    const first = saveKeyFor("enterSalesOrder", call);
    expect(first).toBeDefined();
    expect(saveKeyFor("enterSalesOrder", call)).toBe(first);
    saveAnswered(call);
    expect(saveKeyFor("enterSalesOrder", call)).not.toBe(first);
    saveAnswered(call);
  });

  it("gives each different call its own key, and none to a save that is safe to repeat", () => {
    const five = saveKeyFor("adjustStock", 'adjustStock:{"quantityDelta":5}');
    expect(saveKeyFor("adjustStock", 'adjustStock:{"quantityDelta":6}')).not.toBe(five);
    expect(saveKeyFor("updateCustomer", "updateCustomer:{}")).toBeUndefined();
    expect(saveKeyFor("adjustStock", undefined)).toBeUndefined();
  });

  it("takes the same call for a new one after an hour", () => {
    const call = 'splitPallet:{"palletId":1,"quantity":5}';
    const first = saveKeyFor("splitPallet", call);
    vi.advanceTimersByTime(61 * 60_000);
    expect(saveKeyFor("splitPallet", call)).not.toBe(first);
  });
});
