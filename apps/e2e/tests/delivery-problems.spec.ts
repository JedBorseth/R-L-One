import { businessToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { closeWith } from "./records.ts";
import { isRefused, openDialog, press, rowWith, says, signOn } from "./screen.ts";
import { readyToShip, shipLine } from "./shipping-helpers.ts";
import { testDate, tripWith } from "./transport-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * A customer pickup from ready to signed for on screen, and a short one followed from the BOL
 * to its invoice until someone says nothing more is needed (docs/transport.md, "Deliveries with
 * a problem"). ZZ data only.
 */
test("a pickup is marked ready, signed for short, and warned about until it is dealt with", async ({
  page,
  rpc,
}) => {
  const { code, lineId } = await readyToShip(rpc, 250);
  const pickedUp = { deliveryMethod: "pickup" } as const;
  const { despatchNo, invoiceNo } = await shipLine(rpc, code, lineId, 250, pickedUp);

  // Ready: marking it emails nobody. Someone sends the message, or copies it.
  await page.goto(`/despatches/${despatchNo}`);
  const pickup = page.getByRole("region", { name: "Customer pickup" });
  await press(pickup, "Ready for pickup", { timeout: 30_000 });
  const message = page.getByRole("dialog", { name: /^Tell .+ it is ready$/ });
  await expect(message.getByLabel("Message")).toHaveValue(
    new RegExp(`is ready for pickup[\\s\\S]*Please quote BOL ${despatchNo}`),
  );
  await expect(message.getByRole("button", { name: "Copy message" })).toBeVisible();
  await message.getByRole("textbox", { name: "To", exact: true }).fill("zz.dock@example.com");
  await press(message, "Send email");
  // The browser tests have no mail keys (docs/email.md): the attempt is kept, and says so.
  await expect(message.getByRole("alert")).toContainText("Not sent: email isn't set up here");
  await closeWith(message, "Cancel");
  await expect(pickup).toContainText("Ready for pickup since");
  await says(pickup.getByRole("list", { name: "Emails" }), "Email not sent: zz.dock@example.com");

  // The customer signs on the screen for a load that is 50 short.
  await press(page, "Record delivery");
  const form = page.getByRole("dialog", { name: `Record the delivery of BOL ${despatchNo}` });
  await form.getByRole("radio", { name: "Short" }).click();
  await form.getByLabel("Received by").fill("ZZ Picker");
  await isRefused(form, "Save delivery", "Say what was wrong with the load.");
  await form.getByLabel("What was wrong").fill("ZZ one bundle missing");
  await form.getByRole("spinbutton", { name: / delivered$/ }).fill("200");
  await signOn(form.getByLabel(/^Customer's signature: sign/));
  await closeWith(form, "Save delivery");
  const record = page.getByRole("region", { name: "Delivery", exact: true });
  await says(record, "Received by ZZ Picker", "200 of 250 arrived");
  await expect(page.getByText(`delivery-${despatchNo}.jpg`)).toBeVisible();
  await expect(pickup).toBeHidden();

  // It waits with the other deliveries to deal with, and its invoice says so.
  await page.goto(`/despatches?customer=${code}&problem=open`);
  await expect(rowWith(page, String(despatchNo))).toContainText("ZZ one bundle missing");
  await page.goto(`/invoices/${invoiceNo}`);
  const warning = page.getByRole("note", { name: "Delivery warning" });
  await says(warning, `BOL ${despatchNo} was delivered short: ZZ one bundle missing`);
  await warning.getByRole("link", { name: `BOL ${despatchNo}` }).click();

  const problem = page.getByRole("region", { name: "Delivery problem" });
  // The customer complains of it: the complaint starts with what the delivery record says.
  await press(problem, "Raise complaint", { timeout: 30_000 });
  const raise = page.getByRole("dialog", { name: "Raise a complaint" });
  await expect(raise.getByLabel("BOL")).toHaveValue(String(despatchNo));
  await expect(raise.getByLabel("Notes")).toHaveValue("Short: ZZ one bundle missing");
  await raise.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(raise).toBeHidden();
  // The invoice isn't issued yet, so it is lowered to what was counted at the door.
  await page.goto(`/invoices/${invoiceNo}`);
  await press(page, "Edit", { exact: true, timeout: 30_000 });
  const edit = page.getByRole("dialog", { name: `Edit invoice ${invoiceNo}` });
  await press(edit, "Bill what arrived");
  await expect(edit.getByLabel("Quantity, line 1")).toHaveValue("200");
  await expect(edit.getByLabel("Why the quantity billed changed")).toHaveValue(
    /ZZ one bundle missing/,
  );
  await closeWith(edit, "Save invoice");
  await expect(warning).toBeHidden();
  await page.goto(`/despatches/${despatchNo}`);
  await expect(problem).toContainText("lowered");

  // Billed in full after all, it waits again, until someone says nothing more is needed.
  const invoice = await rpc.getInvoice({ invoiceNo });
  await rpc.updatePendingInvoice({
    invoiceNo,
    lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 250 }],
    quantityReason: "ZZ the bundle turned up",
  });
  await page.reload();
  await press(problem, "Nothing more needed…", { timeout: 30_000 });
  const close = page.getByRole("dialog", { name: `Nothing more needed for BOL ${despatchNo}?` });
  await close.getByLabel("Why no return or credit is needed").fill("ZZ bundle sent since");
  await press(close, "Close the problem");
  await expect(problem).toContainText("nothing more needed (ZZ bundle sent since)");
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(invoiceNo));
  await expect(warning).toBeHidden();
});

test("a load that came back is warned about on its invoice, and its order says it is owed", async ({
  page,
  rpc,
  newTruckAndDriver,
}) => {
  const { code, orderNo, lineId, ref } = await readyToShip(rpc);
  // It ships today, as on-time shipping counts nothing later. A load that came back waits for a trip
  // on every day after it did, so it comes back later than any day another test plans (`testDate`).
  const today = businessToday();
  const date = testDate().replace(/^\d{4}/, "2096");
  const onOurTruck = { despatchDate: today, deliveryMethod: "own_truck" } as const;
  const bol = await shipLine(rpc, code, lineId, 1000, onOurTruck);
  const { despatchNo, invoiceNo } = bol;
  const { truckCode } = await newTruckAndDriver({ maxWeightLb: 5000 });
  const attempt = { despatchNo, location: null, capturedAt: `${date}T20:00:00.000Z` };
  const first = await tripWith(rpc, date, truckCode, bol);
  await rpc.recordNotDelivered({
    ...attempt,
    tripNo: first,
    reason: "ZZ customer closed",
    idempotencyKey: `zz-back-${despatchNo}`,
  });

  // Nobody bills it by mistake: the invoice names the load and says what happened.
  await page.goto(`/invoices/${invoiceNo}`);
  const warning = page.getByRole("note", { name: "Delivery warning" });
  await expect(warning).toContainText(
    `BOL ${despatchNo} was not delivered and waits for another trip: ZZ customer closed`,
  );
  const issue = await openDialog(page, "Issue", undefined, { exact: true });
  await expect(issue).toContainText(`BOL ${despatchNo} was not delivered`);
  await press(issue, "Cancel");

  // Everything shipped and nothing arrived: the order says that, not that it is complete.
  await page.goto(`/orders/${orderNo}`);
  const owed = page.getByRole("note", { name: "Not all delivered" });
  await expect(owed).toContainText(
    `BOL ${despatchNo} was not delivered: 0 of 1,000 delivered, 1,000 outstanding.`,
  );
  await says(page.getByRole("heading", { level: 1 }), "Shipped, not all delivered");
  await expect(page.getByText("100% shipped, 1,000 not delivered")).toBeVisible();
  // So does the order book.
  const listed = rowWith(page, String(orderNo));
  await page.goto(`/orders?view=all&rep=all&q=${orderNo}`);
  await expect(listed).toContainText("Shipped, not all delivered");
  await page.goto(`/orders/${orderNo}`);
  await expect(owed).toBeVisible();

  // Delivered on its next trip, it is complete and there is nothing to warn of.
  const second = await tripWith(rpc, date, truckCode, bol);
  // Until then, wherever it reads late or not delivered says why, and when it goes again.
  const [year, month, day] = date.split("-");
  const goesAgain = `Going again ${month}/${day}/${year!.slice(2)} on RT-${second}`;
  const why = `Came back: ZZ customer closed. ${goesAgain}`;
  await page.reload();
  await expect(rowWith(page, "1,000 not delivered")).toContainText(why);
  await page.goto(`/despatches/${despatchNo}`);
  await expect(page.getByRole("region", { name: "Not delivered" })).toContainText(goesAgain);
  const late = rowWith(page, ref);
  await page.goto(`/despatches?view=lines&customer=${code}`);
  await expect(late).toContainText("Late");
  /** At a laptop's widths, sidebar open: the row says when it was due, how late it is and why. */
  const reads = async (...headings: ReadonlyArray<string>) => {
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const heading of headings) {
        await expect(page.getByRole("columnheader", { name: heading, exact: true })).toBeVisible();
      }
      await expect(late.locator('td[data-col="Due"]')).toBeVisible();
      await expect(late.locator('td[data-col="Off by"]')).toHaveText(/^\d+ days( late)?$/);
      // In a column of its own or, where there is no room for that, the result's tooltip.
      await expect(
        late
          .getByText(why)
          .or(late.locator(`[title*="${why}"]`))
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
    await expect(share).toContainText(`${says}, counted as`);
    await page.goto(`/reports/on-time-shipping?customer=${code}&from=${today}&to=${to}`);
    await expect(share).toHaveText(says);
  }
  await reads("Due", "Delivered", "Off by", "Result");
  // Dates that haven't started have no percentage, with nothing shipped on them to count either.
  const ahead = `customer=${code}&from=2099-01-01&to=2099-01-31`;
  const notStarted = "These dates haven't started yet, so there is no on-time figure.";
  for (const path of ["/despatches?view=lines&", "/reports/on-time-shipping?"]) {
    await page.goto(`${path}${ahead}`);
    await expect(share).toHaveText(notStarted);
  }
  await page.goto(`/orders/${orderNo}`);

  await rpc.recordDelivery({
    ...attempt,
    tripNo: second,
    outcome: "delivered",
    receiverName: "ZZ Receiver",
    note: "",
    receipt: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3, 4]).toString("base64"),
    idempotencyKey: `zz-again-${despatchNo}`,
  });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Complete");
  await expect(owed).toBeHidden();
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(invoiceNo));
  await expect(warning).toBeHidden();
});
