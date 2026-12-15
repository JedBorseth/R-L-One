import { describe, expect, it } from "vitest";
import { countDoubt } from "../src/components/floor/count-check.ts";

const job = { woNo: 10001, plannedQty: 10_000, bookedQty: 0, goodQty: 0, scrapQty: 0 };

describe("a count typed on the tablet", () => {
  it("passes when it is near what is planned", () => {
    expect(countDoubt(job)).toBeNull();
    expect(countDoubt({ ...job, goodQty: 10_200, scrapQty: 50 })).toBeNull();
  });

  it("is doubted when it is the job's number, even where that would pass for a quantity", () => {
    expect(countDoubt({ ...job, goodQty: 10_001 })).toContain("10001 is this job's number");
    expect(countDoubt({ ...job, scrapQty: 10_001 })).toContain("10001 is this job's number");
  });

  it("is doubted when it takes the job far past what is planned", () => {
    expect(countDoubt({ ...job, bookedQty: 9000, goodQty: 6001 })).toContain("10,000 planned");
    expect(countDoubt({ ...job, plannedQty: 0, goodQty: 6001 })).toBeNull();
  });
});
