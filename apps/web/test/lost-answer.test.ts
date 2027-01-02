import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { unfinishedSave } from "@/components/quotes/lost-answer";

describe("unfinishedSave", () => {
  it("says a save with no answer may have gone through", () => {
    for (const error of [
      { _tag: "RpcClientError", reason: {} },
      new TypeError("Failed to fetch"),
    ]) {
      const { lost, message } = unfinishedSave(Exit.fail(error));
      expect(lost).toBe(true);
      expect(message).toContain("may have gone through");
      expect(message).toContain("won't make a second one");
    }
  });

  it("passes a refusal on as it is", () => {
    const refused = { _tag: "InvalidState", entity: "Quote", key: "ZZ1", message: "ZZ refused" };
    expect(unfinishedSave(Exit.fail(refused))).toEqual({ lost: false, message: "ZZ refused." });
  });
});
