import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { createTestMachine } from "./print-helpers.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Reverse scores on an item, and a machine's most reverse tools (OrderlineBOX `maxrevtools`,
 * WIPm002): the job's route warns when the machine takes fewer.
 */
test("marks an item's reverse scores and warns when a machine takes fewer reverse tools", async ({
  page,
  request,
}) => {
  const machine = await createTestMachine(request, {
    description: "ZZ reverse slotter",
    maxReverseTools: 1,
  });
  const code = testCode(8);
  await rpc(request, "createCustomer", { code, name: `ZZ Reverse ${code}` });
  // Four cross score lines along a 63 7/8" blank.
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ reverse carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 377,
    blankLength16ths: 1022,
    crossScores16ths: [26, 203, 296, 203, 294],
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });

  await page.goto(`/specs/${spec.specNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog");
  const reverse = sheet.getByRole("group", { name: "Reverse scores" });
  await expect(reverse.getByRole("checkbox")).toHaveCount(4);
  await reverse.getByRole("checkbox", { name: /^Line 1 at 1\.625″/ }).click();
  await reverse.getByRole("checkbox", { name: /^Line 3 at / }).click();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId("reverse-scores")).toHaveText("Reverse scores: lines 1, 3");

  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 1000, price: 1.5, dueOn: businessDaysFromToday(15) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode: machine });

  await page.goto(`/production/${woNo}`);
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: `It needs 2 reverse scoring tools; ${machine} takes 1.` }),
  ).toBeVisible();
});
