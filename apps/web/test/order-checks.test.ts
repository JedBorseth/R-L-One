import { describe, expect, it } from "vitest";
import { afterRunsText } from "../src/components/purchasing/order-checks.ts";

const line = (lineNo: number, jobRunOn: string | null) => ({ poNo: 7, lineNo, jobRunOn });

describe("the warning under a day set for several deliveries", () => {
  it("says nothing when every job runs on the day or after it, or has no day", () => {
    const lines = [line(1, "2033-03-04"), line(2, "2033-03-05"), line(3, null)];
    expect(afterRunsText("2033-03-04", lines)).toBeNull();
    // A date still being typed.
    expect(afterRunsText("", lines)).toBeNull();
  });

  it("names the job's day for one, and the lines that come too late for several", () => {
    expect(afterRunsText("2033-03-05", [line(1, "2033-03-04")])).toBe(
      "The job runs 03/04/33, before this.",
    );
    expect(afterRunsText("2033-03-05", [line(1, "2033-03-04"), line(2, "2033-03-08")])).toBe(
      "A job runs before this: PO 7/1 (03/04/33).",
    );
    const five = [5, 4, 3, 2, 1].map((n) => line(n, `2033-03-0${n}`));
    expect(afterRunsText("2033-03-09", five)).toBe(
      "5 jobs run before this: PO 7/1 (03/01/33), PO 7/2 (03/02/33), PO 7/3 (03/03/33) and 2 more.",
    );
  });
});
