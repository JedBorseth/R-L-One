import type { APIRequestContext, Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { testCode } from "./test-codes.ts";

/**
 * Shared set-up for the printed-document tests: a staff RPC caller, made-up ZZ records, and
 * a stub for the browser's print dialog.
 */

export { testCode };

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
export async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/**
 * Creates a made-up machine and returns its code. Machine codes are at most 6 characters, so
 * a fresh random one ("ZZ" + 4) can still clash with a machine an earlier run left behind:
 * on `AlreadyExists` it draws another code and tries again.
 */
export async function createTestMachine(
  request: APIRequestContext,
  machine: { readonly description: string; readonly [field: string]: unknown },
): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const code = testCode("", 6);
    try {
      await rpc(request, "createMachine", { ...machine, code });
      return code;
    } catch (error) {
      const clash = error instanceof Error && error.message.includes('"AlreadyExists"');
      if (!clash || attempt >= 5) throw error;
    }
  }
}

/**
 * A ZZ customer with an approved 18 5/16 x 12 1/2 x 10 1/2 inch spec (with scores) and an
 * order line for 1,000, which raises a works order with one operation on a made-up machine.
 */
export async function newJob(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Print ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ printed carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 376,
    blankLength16ths: 1006,
    millScores16ths: [104, 168, 104],
    crossScores16ths: [30, 295, 202, 295, 184],
    palletQty: 250,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{
    order: { orderNo: number };
    line: { worksOrderNo: number | null };
  }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
    customerPo: `PO-${code}`,
  });
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  const machineCode = await createTestMachine(request, { description: "ZZ test press" });
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode });
  return { code, specNo: spec.specNo, orderNo: created.order.orderNo, woNo, machineCode };
}

/** Replaces `window.print` so a test can press Print; `printCount` reads how often it ran. */
export async function stubPrint(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __prints: number; print: () => void };
    w.__prints = 0;
    w.print = () => {
      w.__prints += 1;
    };
  });
}

export const printCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { __prints: number }).__prints);
