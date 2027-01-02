import { expect, type Rpc, test } from "./fixtures.ts";
import { bookedJob } from "./jobs.ts";
import { openPage, rowLinking, rowWith, says } from "./screen.ts";

/** `bookedJob`, with 50 scrap too (damaged by R&L) and half an hour down for machine issues. */
const bookedLosses = (rpc: Rpc) =>
  bookedJob(rpc, "ZZ Losses", {
    scrapQty: 50,
    wasteReasonCode: "RL",
    downHours: 0.5,
    downtimeReasonCode: "MACHINE",
  });

test("downtime lists down hours by reason, with their cost only for those who see costs", async ({
  page,
  rpc,
  pageAs,
}) => {
  const { woNo, machineCode } = await bookedLosses(rpc);
  await openPage(page, `/reports/downtime?machine=${machineCode}`, "Downtime");
  await expect(rowLinking(page, woNo)).toContainText("Machine issues");
  const row = rowLinking(page, woNo);
  await expect(page.getByRole("columnheader", { name: "Customer PO" })).toBeVisible();
  await expect(row).toContainText("0.50");
  // Half an hour of a crew of 2 at 80 an hour.
  await expect(row).toContainText("$80.00");
  await expect(page.getByRole("button", { name: "Download CSV" })).toBeEnabled();

  // Production planners book and plan, but see no costs.
  const planner = await pageAs(["production"]);
  await planner.goto(`/reports/downtime?machine=${machineCode}`);
  await expect(rowLinking(planner, woNo)).toContainText("0.50");
  await expect(planner.getByRole("columnheader", { name: "Cost" })).toHaveCount(0);
  await expect(planner.getByText("$80.00")).toHaveCount(0);
});

test("waste shows each machine's scrap rate and the scrap by reason", async ({ page, rpc }) => {
  const { woNo, machineCode } = await bookedLosses(rpc);
  await openPage(page, `/reports/waste?machine=${machineCode}`, "Waste");
  // 50 scrap of 550 made.
  const machine = rowWith(page.getByRole("table", { name: "Scrap by machine" }), machineCode);
  await expect(machine.first()).toContainText("9.1%");
  await expect(rowLinking(page, woNo)).toContainText("Damaged by R&L");
});

test("OEE by machine multiplies availability, performance and quality", async ({ page, rpc }) => {
  const { machineCode } = await bookedLosses(rpc);
  await openPage(page, `/reports/oee?machine=${machineCode}`, "OEE by machine");
  const row = rowWith(page.getByRole("table", { name: "OEE by machine" }), "ZZ Losses press");
  // 550 at 1000 an hour is 0.55 h against 0.6 h run; 500 good of 550.
  await says(row, "91.7%", "90.9%");
  await expect(page.getByText(/Plant OEE/)).toBeVisible();
});
