import { describe, expect, it } from "vitest";
import { allPages } from "../src/lib/all-pages.ts";

/** A list of `total` rows, served two at a time; records the offsets asked for. */
const served = (total: number) => {
  const rows = Array.from({ length: total }, (_, i) => `ZZ${i + 1}`);
  const asked: Array<number> = [];
  const fetchPage = async (offset: number) => {
    asked.push(offset);
    return rows.slice(offset, offset + 2);
  };
  return { rows, asked, fetchPage };
};

describe("every page of a list", () => {
  it("asks for pages until one comes back short", async () => {
    const list = served(5);
    expect(await allPages(list.fetchPage, 2, (r) => r)).toEqual(list.rows);
    expect(list.asked).toEqual([0, 2, 4]);
  });

  it("asks once more when the last page is full, and stops on the empty one", async () => {
    const list = served(4);
    expect(await allPages(list.fetchPage, 2, (r) => r)).toEqual(list.rows);
    expect(list.asked).toEqual([0, 2, 4]);
  });

  it("lists a row once when it shows on two pages", async () => {
    const pages = [["ZZ1", "ZZ2"], ["ZZ2", "ZZ3"], ["ZZ4"]];
    const rows = await allPages(
      async (offset) => pages[offset / 2] ?? [],
      2,
      (r) => r,
    );
    expect(rows).toEqual(["ZZ1", "ZZ2", "ZZ3", "ZZ4"]);
  });

  it("fails when a page fails", async () => {
    const fetchPage = async (offset: number) => {
      if (offset > 0) throw new Error("page failed");
      return ["ZZ1", "ZZ2"];
    };
    await expect(allPages(fetchPage, 2, (r) => r)).rejects.toThrow("page failed");
  });
});
