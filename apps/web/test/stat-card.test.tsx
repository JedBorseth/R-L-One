import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { StatCard } from "../src/components/app/page.tsx";

it("says what a tile is compared with even when there is no change to give", () => {
  const none = "No sales in the same days last month";
  expect(renderToStaticMarkup(<StatCard label="ZZ" value="$0" deltaLabel={none} />)).toContain(
    none,
  );
});
