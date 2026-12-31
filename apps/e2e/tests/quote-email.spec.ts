import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  newCustomer,
  newQuote,
  openQuote,
  openQuoteTab,
  rpc,
  sendButton,
} from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

interface QuoteRead {
  readonly status: string;
  readonly sends: ReadonlyArray<unknown>;
  readonly emails: ReadonlyArray<{
    readonly outcome: string;
    readonly subject: string;
    readonly recipients: ReadonlyArray<string>;
  }>;
}

// The browser tests run without the mail keys (docs/email.md), as `alchemy dev` does: the email
// path is all there, but nothing goes out and nothing is recorded on the quote.
test("emails a quote from orders@, and says so when email isn't set up here", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  await rpc(request, "updateCustomer", { code: customer.code, email: "zz.office@example.com" });
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  const { inputs } = await rpc<{ inputs: object }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { ...inputs, oneTimeCharges: [{ label: "ZZ cutting die", amount: 450 }] },
  });
  await openQuote(page, quote);

  await sendButton(page).click();
  const send = page.getByRole("dialog", { name: `Send quote ${quote.reference}` });
  // Recording a send you made yourself stays the first choice, with Copy quote text.
  await expect(send.getByRole("tab", { name: "I sent it myself" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(send.getByRole("button", { name: "Copy quote text" })).toBeVisible();

  await send.getByRole("tab", { name: "Email from orders@" }).click();
  await expect(send.getByRole("button", { name: "Copy quote text" })).toHaveCount(0);
  await expect(send).toContainText("It goes from orders@rlpackaging.ca");
  await expect(send).toContainText("replies come to you");
  // No contact is picked: the customer's own email is often accounts payable, so it is not used.
  const to = send.getByRole("textbox", { name: "To", exact: true });
  await expect(to).toHaveValue("");
  await expect(send.getByRole("note").filter({ hasText: "No contact is picked" })).toBeVisible();
  await to.fill("zz.buyer@example.com");
  await expect(send.getByRole("textbox", { name: "Subject" })).toHaveValue(
    `Quote ${quote.reference}`,
  );
  // The message is the quote text, ready to change.
  const message = send.getByRole("textbox", { name: "Message" });
  await expect(message).toHaveValue(new RegExp(`^Quote ${quote.reference}`));
  await expect(message).toHaveValue(/Prices in CAD, valid until/);
  await expect(message).toHaveValue(/One-time charges[^\n]*\nZZ cutting die: \$450\.00/);
  await message.fill(`${await message.inputValue()}\n\nZZ thanks for asking`);
  // The customer's copy goes too, as the PDF the print page shows.
  await expect(send).toContainText("The customer's copy goes with it as a PDF.");
  await send.getByRole("button", { name: "Send email" }).click();

  // The browser makes the PDF first; the server takes it (a PDF, under the cap) and then sends.
  const notSent = send.getByRole("alert");
  await expect(notSent).toContainText("Not sent: email isn't set up here", { timeout: 30_000 });
  await expect(notSent).toContainText("Nothing was recorded on the quote");
  await send.getByRole("button", { name: "Cancel" }).click();
  await expect(send).toHaveCount(0);

  // Still a draft, still to send; the attempt is in the sent log.
  await expect(sendButton(page)).toBeVisible();
  await openQuoteTab(page, "History");
  const log = page.getByRole("list", { name: "Sent log" });
  await expect(log).toContainText("Email not sent: zz.buyer@example.com");
  await expect(log).toContainText("Not sent: email isn't set up here");

  const read = await rpc<QuoteRead>(request, "getQuote", { quoteNo: quote.quoteNo });
  expect(read.status).toBe("draft");
  expect(read.sends).toEqual([]);
  expect(read.emails).toEqual([
    expect.objectContaining({
      outcome: "logged",
      subject: `Quote ${quote.reference}`,
      recipients: ["zz.buyer@example.com"],
    }),
  ]);
});
