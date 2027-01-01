import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, rpc, stubPrint } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * What OrderlineBOX's Despatch History (SOPe018) does with its list besides showing it: Print,
 * Export and Batch Reprint. Every record is a made-up ZZ one.
 */
test("shipping history exports and prints its lines, and prints their BOLs in one run", async ({
  page,
}) => {
  // An order line for 1,000 at $1.50, due in 10 working days, shipped in two parts: 400 after
  // it was due and 100 today.
  const { code, woNo } = await newJob(page.request);
  await rpc(page.request, "bookToStock", { woNo, quantity: 1000 });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    page.request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const late = await rpc<{ despatchNo: number }>(page.request, "createDespatch", {
    customerCode: code,
    despatchDate: businessDaysFromToday(12),
    netWeight: 400,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 400 }],
  });
  const early = await rpc<{ despatchNo: number }>(page.request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 100 }],
  });
  // It goes on our own truck, so it counts as early only once it is known to have arrived.
  await rpc(page.request, "setProofOnFile", { despatchNos: [early.despatchNo], onFile: true });
  const [first, second] = [late.despatchNo, early.despatchNo].sort((a, b) => a - b);

  await stubPrint(page);
  await page.goto(`/despatches?view=lines&customer=${code}`);
  const rows = page.getByRole("row").filter({ hasText: `PO-${code}` });
  await expect(rows).toHaveCount(2, { timeout: 30_000 });

  // Export: every field of both lines, as a file Excel opens.
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/^shipped-lines-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile((await file.path()) ?? "", "utf8");
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  expect(lines).toHaveLength(3);
  expect(lines[0]).toBe(
    "Shipped,Due,BOL,Order,Line,Customer PO,Customer,Customer name,Customer ref,Item,Description,Style,Quantity,Value,Currency,Weight (lb),On time,Days late,Why",
  );
  const lateLine = lines.find((l) => l.includes(`,${late.despatchNo},`));
  expect(lateLine).toContain(`PO-${code},${code},ZZ Print ${code},`);
  // 400 shipped, worth $600 Canadian, the BOL's whole 400 lb, after the due date.
  expect(lateLine).toMatch(/,400,600,CAD,400,Late,\d+,On no trip yet$/);
  expect(lines.find((l) => l.includes(`,${early.despatchNo},`))).toMatch(
    /,100,150,CAD,,Early,-\d+,$/,
  );

  // Print: the list as it stands, as a PDF.
  await page.getByRole("button", { name: "Print list" }).click();
  const pdf = await downloadPdf(page);
  expect(pdf.text).toContain(`PO-${code}`);
  expect(pdf.text).toContain(String(late.despatchNo));
  expect(pdf.text).toContain(String(early.despatchNo));
  await page.keyboard.press("Escape");

  // Batch reprint: both BOLs in one run, lowest number first, a page each.
  await page.getByRole("link", { name: "Print 2 BOLs" }).click();
  await expect(page).toHaveURL(/\/despatches\/print\?nos=/);
  await expect(page.getByRole("heading", { name: "2 BOLs to print", level: 1 })).toBeVisible();
  const run = await downloadPdf(page);
  expect(run.fileName).toBe(`2 BOLs ${first}-${second}.pdf`);
  // One PDF, each BOL from a new page, in order.
  expect(run.pages).toHaveLength(2);
  expect(run.pages[0]).toContain(`BOL no. ${first}`);
  expect(run.pages[1]).toContain(`BOL no. ${second}`);
  expect(run.pages[0]).toContain(`PO-${code}`);
  await expect(page.getByRole("button", { name: "Print 2 BOLs" })).toBeEnabled({
    timeout: 30_000,
  });

  // A cancelled BOL shipped nothing, so the run leaves it out and says so.
  await rpc(page.request, "cancelDespatch", { despatchNo: early.despatchNo, reason: "ZZ test" });
  await page.goto(`/despatches/print?nos=${late.despatchNo},${early.despatchNo}`);
  await expect(page.getByRole("heading", { name: "1 BOL to print", level: 1 })).toBeVisible();
  await expect(page.getByTestId("cancelled-left-out")).toContainText(`BOL ${early.despatchNo}`);
  const left = await downloadPdf(page);
  expect(left.pages).toHaveLength(1);
  expect(left.text).toContain(`BOL no. ${late.despatchNo}`);
});
