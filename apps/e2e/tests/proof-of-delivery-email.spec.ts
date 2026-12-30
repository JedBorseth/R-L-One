import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { delivery, testDate } from "./transport-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

/** The first bytes of a JPEG: the server checks no more of a receipt. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3, 4]).toString("base64");

interface ProofEmailing {
  readonly customerOn: boolean;
  readonly hasCustomerCopy: boolean;
  readonly emails: ReadonlyArray<{ readonly automatic: boolean; readonly outcome: string }>;
}

const emailingOf = async (request: Parameters<typeof rpc>[0], despatchNo: number) =>
  (await rpc<{ proofEmailing: ProofEmailing }>(request, "getDespatch", { despatchNo }))
    .proofEmailing;

// The browser tests run without the mail keys (docs/email.md): the email path is all there, but
// nothing goes out, and each attempt says "Not sent: email isn't set up here".
test("a customer switched on is emailed our driver's proof of delivery, by itself or from the BOL", async ({
  page,
  request,
}) => {
  const driverCode = testCode().slice(0, 8);
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveDriver", { code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 5000,
    usualDriverCode: driverCode,
  });
  const date = testDate();
  const site = { name: "ZZ Dock", contactName: "ZZ Dana", contactEmail: "zz.dock@example.com" };
  const short = await delivery(request, date, { lat: 49.1, lng: -122.3 }, { site });
  const allGood = await delivery(request, date, { lat: 49.2, lng: -122.4 }, { site });
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: date,
    truckCode,
    despatchNos: [short.despatchNo, allGood.despatchNo],
  });
  const record = (despatchNo: number, outcome: string) =>
    rpc(request, "recordDelivery", {
      tripNo: trip.tripNo,
      despatchNo,
      outcome,
      receiverName: "ZZ Receiver",
      note: outcome === "delivered" ? "" : "ZZ one pallet short",
      location: null,
      capturedAt: new Date().toISOString(),
      receipt: JPEG,
      customerCopy: JPEG,
      idempotencyKey: `zz-pod-${despatchNo}-${testCode()}`,
    });

  try {
    // Off until someone switches it on, on the customer's edit sheet.
    await page.goto(`/customers/${short.code}?tab=details`);
    const details = page.getByRole("tabpanel", { name: "Details" });
    await expect(details).toContainText("Not emailed");
    await page.getByRole("button", { name: "Edit" }).click();
    const sheet = page.getByRole("dialog", { name: new RegExp(`Edit ${short.name}`) });
    await sheet.getByLabel("Email proof of delivery").check();
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toBeHidden();
    await expect(details).toContainText("Emailed when our driver delivers");
    expect(
      (await rpc<{ emailProofOfDelivery: boolean }>(request, "getCustomer", { code: short.code }))
        .emailProofOfDelivery,
    ).toBe(true);

    // Nothing to email before our driver delivers.
    await page.goto(`/despatches/${short.despatchNo}`);
    await expect(page.getByText(`delivery-${short.despatchNo}.jpg`)).toBeHidden();
    await expect(page.getByRole("button", { name: "Email proof of delivery" })).toBeHidden();

    // Short at the door: not emailed by itself.
    await record(short.despatchNo, "short");
    expect((await emailingOf(request, short.despatchNo)).emails).toEqual([]);

    // The office sends it once it has spoken to the customer.
    await page.reload();
    const emails = page.getByRole("region", { name: "Proof of delivery emails" });
    await expect(emails).toContainText("Goes to zz.dock@example.com");
    await emails.getByRole("button", { name: "Email proof of delivery" }).click();
    await expect(emails.getByRole("alert")).toContainText("Not sent: email isn't set up here");
    const log = emails.getByRole("list", { name: "Proof of delivery email log" });
    await expect(log).toContainText("Not emailed");
    await expect(log).toContainText("Sent by hand");

    // All good, to a customer switched on: it goes by itself once the delivery is saved.
    await rpc(request, "updateCustomer", { code: allGood.code, emailProofOfDelivery: true });
    await record(allGood.despatchNo, "delivered");
    await expect
      .poll(async () => (await emailingOf(request, allGood.despatchNo)).emails.length, {
        timeout: 30_000,
      })
      .toBe(1);
    await page.goto(`/despatches/${allGood.despatchNo}`);
    const automatic = page.getByRole("list", { name: "Proof of delivery email log" });
    await expect(automatic).toContainText("Automatic");
    await expect(automatic).toContainText("Not sent: email isn't set up here");

    // The order's status link names the BOL and opens the customer's copy, and no other's.
    const [order] = await rpc<ReadonlyArray<{ orderNo: number }>>(request, "listSalesOrders", {
      customerCode: allGood.code,
    });
    const { token } = await rpc<{ token: string }>(request, "createStatusLink", {
      orderNo: order!.orderNo,
    });
    await page.goto(`/s/${token}`);
    await expect(page.getByText(`BOL ${allGood.despatchNo}`)).toBeVisible();
    const link = page.getByRole("link", { name: /Proof of delivery/ });
    const proof = await request.get((await link.getAttribute("href"))!);
    expect(proof.headers()["content-type"]).toBe("image/jpeg");
    expect((await proof.body()).toString("base64")).toBe(JPEG);
    expect((await request.get(`/s/${token}/proof/${short.despatchNo}`)).status()).toBe(404);
  } finally {
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});
