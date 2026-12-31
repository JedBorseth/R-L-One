import { plantInstant, plantMinute } from "@rl-one/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 2:48 p.m. at the plant on New Year's Eve; 1:48 p.m. on a device set to US Pacific time. */
const at = new Date("2026-12-31T21:48:00Z");

describe.each(["America/Los_Angeles", "UTC", "America/Vancouver"])(
  "on a device set to %s",
  (zone) => {
    const before = process.env.TZ;
    // The formatters are made as the module loads, so it is loaded again in each zone.
    beforeEach(() => {
      process.env.TZ = zone;
      vi.resetModules();
    });
    afterEach(() => {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
      vi.useRealTimers();
    });

    it("shows the plant's time", async () => {
      const { dateTime, timeOfDay, timeAgo } = await import("../src/lib/format.ts");
      expect(dateTime(at)).toBe("12/31/26 2:48 p.m.");
      expect(timeOfDay(at)).toBe("2:48 p.m.");
      expect(timeAgo(at, new Date("2027-01-05T00:00:00Z"))).toBe("12/31/26 2:48 p.m.");
      // 11:30 p.m. at the plant: already the next day in UTC.
      expect(dateTime(new Date("2027-01-01T06:30:00Z"))).toBe("12/31/26 11:30 p.m.");
    });

    it("fills a time box with the plant's time, and reads what is typed as the plant's", () => {
      expect(plantMinute(at)).toBe("2026-12-31T14:48");
      expect(plantInstant("2026-12-31T14:48")).toEqual(at);
    });

    it("books an earlier day's work at the plant's midday", async () => {
      vi.useFakeTimers({ now: at, toFake: ["Date"] });
      const { madeOnPayload } = await import("../src/components/production/made-on.ts");
      expect(madeOnPayload("2026-12-30").bookedAt).toEqual(new Date("2026-12-30T19:00:00Z"));
      expect(madeOnPayload("2026-12-31")).toEqual({});
    });
  },
);
