import type { APIRequestContext, Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { testCode } from "./test-codes.ts";

/**
 * Shared set-up for the printed-document tests: a staff RPC caller, made-up ZZ records, and
 * a stub for the browser's print dialog.
 */

export { testCode };

/** How lists name a board part numbered from its grade and size: "ZZ32C-30x60" → "ZZ32C · 30 × 60 in". */
export const boardName = (partNo: string) => partNo.replace(/-([\d.]+)x([\d.]+)$/, " · $1 × $2 in");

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
 * A made-up ZZ board grade from a ZZ mill: its supplier material id, for a spec's board.
 * Kraft, unless `white` puts White in the grade.
 */
export async function millBoard(request: APIRequestContext, { white = false } = {}) {
  const mill = testCode();
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} C${white ? " White" : ""}`,
    description: "ZZ e2e board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  return price.id;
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
 * A ZZ customer with an approved 18.3125 x 12.5 x 10.5 inch spec (with scores) and an
 * order line for 1,000, which raises a works order with one operation on a made-up machine.
 * `design` adds spec fields, e.g. a die or a print plate.
 */
export async function newJob(
  request: APIRequestContext,
  design: Record<string, unknown> = {},
  { palletPrice }: { readonly palletPrice?: number } = {},
) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Print ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ printed carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 376,
    blankLength16ths: 1022,
    millScores16ths: [104, 168, 104],
    // Glue tab on the width panel; the closing length panel a caliper short.
    crossScores16ths: [30, 202, 295, 202, 293],
    palletQty: 250,
    ...design,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  // Not part of the design: the order line takes it from the item as it is entered.
  if (palletPrice !== undefined)
    await rpc(request, "setSpecPalletPrice", { specNo: spec.specNo, versionNo: 1, palletPrice });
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

/**
 * A live style of a fresh flute with the given components (OrderlineBOX PCKm003a): a two-piece
 * box is one component of quantity 2. Its name says nothing about pieces.
 */
export async function newStyle(
  request: APIRequestContext,
  components: ReadonlyArray<{ readonly description: string; readonly quantity: number }>,
) {
  const suffix = testCode("", 6).slice(2);
  const flute = `ZZ${suffix}`;
  await rpc(request, "upsertFlute", { code: flute, description: "ZZ e2e flute" });
  return rpc<{ id: number; styleNo: string }>(request, "createStyle", {
    styleNo: `ZZ${suffix}`,
    fluteCode: flute,
    description: "ZZ shipper",
    components,
  });
}

/**
 * Replaces printing so a test can press Print; `printCount` reads how often it ran. A page
 * prints itself (`window.print`), or prints the PDF it shows through the PDF's frame, or opens
 * the PDF in a tab of its own to print from there when the browser shows no PDF viewer
 * (components/pdf/kit/viewer.tsx): each counts as one print.
 */
export async function stubPrint(page: Page) {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const w = window as unknown as { __prints: number; print: () => void };
    w.__prints = 0;
    w.print = () => {
      w.__prints += 1;
    };
    const frameWindow = Object.getOwnPropertyDescriptor(
      HTMLIFrameElement.prototype,
      "contentWindow",
    );
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
      configurable: true,
      get(this: HTMLIFrameElement) {
        const real = frameWindow?.get?.call(this) as Window | null;
        if (!real || !this.src.startsWith("blob:")) return real;
        return {
          focus: () => {},
          print: () => {
            w.__prints += 1;
          },
        };
      },
    });
    const open = window.open.bind(window);
    window.open = (url?: string | URL, ...rest: Array<string | undefined>) => {
      if (String(url ?? "").startsWith("blob:")) {
        w.__prints += 1;
        return null;
      }
      return open(url, ...rest);
    };
  });
}

export const printCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { __prints: number }).__prints);
