import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";
import { testDate } from "./transport-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * A customer pickup from ready to signed for on screen, and a short one followed from the BOL
 * to its invoice until someone says nothing more is needed (docs/transport.md, "Deliveries with
 * a problem"). ZZ data only.
 */
test("a pickup is marked ready, signed for short, and warned about until it is dealt with", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 250 });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  const { despatchNo, invoiceNo } = await rpc<{ despatchNo: number; invoiceNo: number }>(
    request,
    "createDespatch",
    {
      customerCode: code,
      deliveryMethod: "pickup",
      lines: [{ salesOrderLineId: line!.salesOrderLineId, quantity: 250 }],
    },
  );

  // Ready: marking it emails nobody. Someone sends the message, or copies it.
  await page.goto(`/despatches/${despatchNo}`);
  const pickup = page.getByRole("region", { name: "Customer pickup" });
  await pickup.getByRole("button", { name: "Ready for pickup" }).click({ timeout: 30_000 });
  const message = page.getByRole("dialog", { name: /^Tell .+ it is ready$/ });
  await expect(message.getByLabel("Message")).toHaveValue(
    new RegExp(`is ready for pickup[\\s\\S]*Please quote BOL ${despatchNo}`),
  );
  await expect(message.getByRole("button", { name: "Copy message" })).toBeVisible();
  await message.getByRole("textbox", { name: "To", exact: true }).fill("zz.dock@example.com");
  await message.getByRole("button", { name: "Send email" }).click();
  // The browser tests have no mail keys (docs/email.md): the attempt is kept, and says so.
  await expect(message.getByRole("alert")).toContainText("Not sent: email isn't set up here");
  await message.getByRole("button", { name: "Cancel" }).click();
  await expect(message).toBeHidden();
  await expect(pickup).toContainText("Ready for pickup since");
  await expect(pickup.getByRole("list", { name: "Emails" })).toContainText(
    "Email not sent: zz.dock@example.com",
  );

  // The customer signs on the screen for a load that is 50 short.
  await page.getByRole("button", { name: "Record delivery" }).click();
  const form = page.getByRole("dialog", { name: `Record the delivery of BOL ${despatchNo}` });
  await form.getByRole("radio", { name: "Short" }).click();
  await form.getByLabel("Received by").fill("ZZ Picker");
  await form.getByRole("button", { name: "Save delivery" }).click();
  await expect(form.getByRole("alert")).toContainText("Say what was wrong with the load.");
  await form.getByLabel("What was wrong").fill("ZZ one bundle missing");
  await form.getByRole("spinbutton", { name: / delivered$/ }).fill("200");
  const pad = form.getByLabel(/^Customer's signature: sign/);
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  if (!box) throw new Error("no signature pad");
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 30, { steps: 5 });
  await page.mouse.move(box.x + 160, box.y + box.height - 30, { steps: 5 });
  await page.mouse.up();
  await form.getByRole("button", { name: "Save delivery" }).click();
  await expect(form).toBeHidden();
  const record = page.getByRole("region", { name: "Delivery", exact: true });
  await expect(record).toContainText("Received by ZZ Picker");
  await expect(record).toContainText("200 of 250 arrived");
  await expect(page.getByText(`delivery-${despatchNo}.jpg`)).toBeVisible();
  await expect(pickup).toBeHidden();

  // It waits with the other deliveries to deal with, and its invoice says so.
  await page.goto(`/despatches?customer=${code}&problem=open`);
  await expect(page.getByRole("row").filter({ hasText: String(despatchNo) })).toContainText(
    "ZZ one bundle missing",
    { timeout: 30_000 },
  );
  await page.goto(`/invoices/${invoiceNo}`);
  const warning = page.getByRole("note", { name: "Delivery warning" });
  await expect(warning).toContainText(
    `BOL ${despatchNo} was delivered short: ZZ one bundle missing`,
    { timeout: 30_000 },
  );
  await warning.getByRole("link", { name: `BOL ${despatchNo}` }).click();

  const problem = page.getByRole("region", { name: "Delivery problem" });
  // The customer complains of it: the complaint starts with what the delivery record says.
  await problem.getByRole("button", { name: "Raise complaint" }).click({ timeout: 30_000 });
  const raise = page.getByRole("dialog", { name: "Raise a complaint" });
  await expect(raise.getByLabel("BOL")).toHaveValue(String(despatchNo));
  await expect(raise.getByLabel("Notes")).toHaveValue("Short: ZZ one bundle missing");
  await raise.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(raise).toBeHidden();
  // The invoice isn't issued yet, so it is lowered to what was counted at the door.
  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  const edit = page.getByRole("dialog", { name: `Edit invoice ${invoiceNo}` });
  await edit.getByRole("button", { name: "Bill what arrived" }).click();
  await expect(edit.getByLabel("Quantity, line 1")).toHaveValue("200");
  await expect(edit.getByLabel("Why the quantity billed changed")).toHaveValue(
    /ZZ one bundle missing/,
  );
  await edit.getByRole("button", { name: "Save invoice" }).click();
  await expect(edit).toBeHidden();
  await expect(warning).toBeHidden();
  await page.goto(`/despatches/${despatchNo}`);
  await expect(problem).toContainText("lowered", { timeout: 30_000 });

  // Billed in full after all, it waits again, until someone says nothing more is needed.
  const invoice = await rpc<{ lines: ReadonlyArray<{ id: number }> }>(request, "getInvoice", {
    invoiceNo,
  });
  await rpc(request, "updatePendingInvoice", {
    invoiceNo,
    lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 250 }],
    quantityReason: "ZZ the bundle turned up",
  });
  await page.reload();
  await problem.getByRole("button", { name: "Nothing more needed…" }).click({ timeout: 30_000 });
  const close = page.getByRole("dialog", { name: `Nothing more needed for BOL ${despatchNo}?` });
  await close.getByLabel("Why no return or credit is needed").fill("ZZ bundle sent since");
  await close.getByRole("button", { name: "Close the problem" }).click();
  await expect(problem).toContainText("nothing more needed (ZZ bundle sent since)");
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(invoiceNo), {
    timeout: 30_000,
  });
  await expect(warning).toBeHidden();
});

test("a load that came back is warned about on its invoice, and its order says it is owed", async ({
  page,
  request,
}) => {
  const { code, orderNo, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 1000 });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  // It ships today, as on-time shipping counts nothing later. A load that came back waits for a trip
  // on every day after it did, so it comes back later than any day another test plans (`testDate`).
  const today = businessToday();
  const date = testDate().replace(/^\d{4}/, "2096");
  const { despatchNo, invoiceNo } = await rpc<{ despatchNo: number; invoiceNo: number }>(
    request,
    "createDespatch",
    {
      customerCode: code,
      despatchDate: today,
      deliveryMethod: "own_truck",
      lines: [{ salesOrderLineId: line!.salesOrderLineId, quantity: 1000 }],
    },
  );
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveDriver", { code: truckCode, name: `ZZ Driver ${truckCode}` });
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 5000,
    usualDriverCode: truckCode,
  });
  const newTrip = () =>
    rpc<{ tripNo: number }>(request, "createTrip", {
      tripDate: date,
      truckCode,
      despatchNos: [despatchNo],
    });
  const attempt = { despatchNo, location: null, capturedAt: `${date}T20:00:00.000Z` };
  try {
    const first = await newTrip();
    await rpc(request, "recordNotDelivered", {
      ...attempt,
      tripNo: first.tripNo,
      reason: "ZZ customer closed",
      idempotencyKey: `zz-back-${despatchNo}`,
    });

    // Nobody bills it by mistake: the invoice names the load and says what happened.
    await page.goto(`/invoices/${invoiceNo}`);
    const warning = page.getByRole("note", { name: "Delivery warning" });
    await expect(warning).toContainText(
      `BOL ${despatchNo} was not delivered and waits for another trip: ZZ customer closed`,
      { timeout: 30_000 },
    );
    await page.getByRole("button", { name: "Issue", exact: true }).click();
    const issue = page.getByRole("dialog");
    await expect(issue).toContainText(`BOL ${despatchNo} was not delivered`);
    await issue.getByRole("button", { name: "Cancel" }).click();

    // Everything shipped and nothing arrived: the order says that, not that it is complete.
    await page.goto(`/orders/${orderNo}`);
    const owed = page.getByRole("note", { name: "Not all delivered" });
    await expect(owed).toContainText(
      `BOL ${despatchNo} was not delivered: 0 of 1,000 delivered, 1,000 outstanding.`,
      { timeout: 30_000 },
    );
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Shipped, not all delivered",
    );
    await expect(page.getByText("100% shipped, 1,000 not delivered")).toBeVisible();
    // So does the order book.
    const listed = page.getByRole("row").filter({ hasText: String(orderNo) });
    await page.goto(`/orders?view=all&rep=all&q=${orderNo}`);
    await expect(listed).toContainText("Shipped, not all delivered", { timeout: 30_000 });
    await page.goto(`/orders/${orderNo}`);
    await expect(owed).toBeVisible({ timeout: 30_000 });

    // Delivered on its next trip, it is complete and there is nothing to warn of.
    const second = await newTrip();
    // Until then, wherever it reads late or not delivered says why, and when it goes again.
    const [year, month, day] = date.split("-");
    const goesAgain = `Going again ${month}/${day}/${year!.slice(2)} on RT-${second.tripNo}`;
    const why = `Came back: ZZ customer closed. ${goesAgain}`;
    await page.reload();
    await expect(page.getByRole("row").filter({ hasText: "1,000 not delivered" })).toContainText(
      why,
      { timeout: 30_000 },
    );
    await page.goto(`/despatches/${despatchNo}`);
    await expect(page.getByRole("region", { name: "Not delivered" })).toContainText(goesAgain, {
      timeout: 30_000,
    });
    const late = page.getByRole("row").filter({ hasText: `${orderNo}/1` });
    await page.goto(`/despatches?view=lines&customer=${code}`);
    await expect(late).toContainText("Late", { timeout: 30_000 });
    /** At a laptop's widths, sidebar open: the row says when it was due, how late it is and why. */
    const reads = async (...headings: ReadonlyArray<string>) => {
      for (const width of [1280, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        for (const heading of headings) {
          await expect(
            page.getByRole("columnheader", { name: heading, exact: true }),
          ).toBeVisible();
        }
        await expect(late.locator('td[data-col="Due"]')).toBeVisible();
        await expect(late.locator('td[data-col="Off by"]')).toHaveText(/^\d+ days( late)?$/);
        // In a column of its own or, where there is no room for that, the result's tooltip.
        await expect(
          late
            .getByText(why)
            .or(late.locator(`td[title*="${why}"]`))
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
        const over = await page
          .locator("[data-table-frame] [data-fit]")
          .evaluate((box) => box.scrollWidth - box.clientWidth);
        expect(over).toBeLessThanOrEqual(1);
      }
    };
    await reads("Due", "Off by", "On time");
    // For the same dates, the list and the On-time shipping report have the same share. A To date
    // still to come counts up to today, and both say so.
    const share = page.getByTestId("on-time-share");
    for (const [to, says] of [
      [today, "0% · 0 of 1 on or before due"],
      [date, "0% · 0 of 1 on or before due, up to today"],
    ] as const) {
      await page.goto(`/despatches?view=lines&customer=${code}&from=${today}&to=${to}`);
      await expect(share).toContainText(`${says}, counted as`, { timeout: 30_000 });
      await page.goto(`/reports/on-time-shipping?customer=${code}&from=${today}&to=${to}`);
      await expect(share).toHaveText(says, { timeout: 30_000 });
    }
    await reads("Due", "Delivered", "Off by", "Result");
    // Dates that haven't started have no percentage, with nothing shipped on them to count either.
    const ahead = `customer=${code}&from=2099-01-01&to=2099-01-31`;
    const notStarted = "These dates haven't started yet, so there is no on-time figure.";
    for (const path of ["/despatches?view=lines&", "/reports/on-time-shipping?"]) {
      await page.goto(`${path}${ahead}`);
      await expect(share).toHaveText(notStarted, { timeout: 30_000 });
    }
    await page.goto(`/orders/${orderNo}`);

    await rpc(request, "recordDelivery", {
      ...attempt,
      tripNo: second.tripNo,
      outcome: "delivered",
      receiverName: "ZZ Receiver",
      note: "",
      receipt: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3, 4]).toString("base64"),
      idempotencyKey: `zz-again-${despatchNo}`,
    });
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Complete", {
      timeout: 30_000,
    });
    await expect(owed).toBeHidden();
    await page.goto(`/invoices/${invoiceNo}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(String(invoiceNo), {
      timeout: 30_000,
    });
    await expect(warning).toBeHidden();
  } finally {
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});
