import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc } from "./print-helpers.ts";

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
