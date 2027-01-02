import { expect, test } from "./fixtures.ts";
import { createTestMachine } from "./print-helpers.ts";
import { testCode } from "./quotes-helpers.ts";
import { CARTON, closeWith, orderItem } from "./records.ts";
import { openDialog } from "./screen.ts";

/**
 * Reverse scores on an item, and a machine's most reverse tools (OrderlineBOX `maxrevtools`,
 * WIPm002): the job's route warns when the machine takes fewer.
 */
test("marks an item's reverse scores and warns when a machine takes fewer reverse tools", async ({
  page,
  rpc,
}) => {
  const machine = await createTestMachine(rpc, {
    description: "ZZ reverse slotter",
    maxReverseTools: 1,
  });
  const code = testCode(8);
  await rpc.createCustomer({ code, name: `ZZ Reverse ${code}` });
  // Four cross score lines along a 63 7/8" blank.
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ reverse carton",
    ...CARTON,
    blankWidth16ths: 377,
    blankLength16ths: 1022,
    crossScores16ths: [26, 203, 296, 203, 294],
  });
  await rpc.setSpecQtyBreaks({ specNo: spec.specNo, breaks: [{ quantity: 100, priceEach: 1.5 }] });

  await page.goto(`/specs/${spec.specNo}`);
  const sheet = await openDialog(page, "Edit", undefined, { exact: true });
  const reverse = sheet.getByRole("group", { name: "Reverse scores" });
  await expect(reverse.getByRole("checkbox")).toHaveCount(4);
  await reverse.getByRole("checkbox", { name: /^Line 1 at 1\.625″/ }).click();
  await reverse.getByRole("checkbox", { name: /^Line 3 at / }).click();
  await closeWith(sheet, "Save");
  await expect(page.getByTestId("reverse-scores")).toHaveText("Reverse scores: lines 1, 3");

  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const { woNo } = await orderItem(rpc, spec.specNo, 1000, { price: 1.5, dueIn: 15 });
  await rpc.addJobOperation({ woNo, seq: 10, machineCode: machine });

  await page.goto(`/production/${woNo}`);
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: `It needs 2 reverse scoring tools; ${machine} takes 1.` }),
  ).toBeVisible();
});
