import type { Page } from "@playwright/test";
import type { Rpc } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { CARTON, customerNamed, millGrade, orderItem } from "./records.ts";
import { testCode } from "./test-codes.ts";

/**
 * Shared set-up for the printed-document tests: a staff RPC caller, made-up ZZ records, and
 * a stub for the browser's print dialog.
 */

export { testCode };

/** How lists name a board part numbered from its grade and size: "ZZ32C-30x60" → "ZZ32C · 30 × 60 in". */
export const boardName = (partNo: string) => partNo.replace(/-([\d.]+)x([\d.]+)$/, " · $1 × $2 in");

/**
 * A made-up ZZ board grade from a ZZ mill: its supplier material id, for a spec's board.
 * Kraft, unless `white` puts White in the grade.
 */
export const millBoard = async (rpc: Rpc, { white = false } = {}) =>
  (await millGrade(rpc, { flute: `C${white ? " White" : ""}` })).supplierMaterialId;

/**
 * Creates a made-up machine and returns its code. Machine codes are at most 6 characters, so
 * a fresh random one ("ZZ" + 4) can still clash with a machine an earlier run left behind:
 * on `AlreadyExists` it draws another code and tries again.
 */
export async function createTestMachine(
  rpc: Rpc,
  machine: { readonly description: string; readonly [field: string]: unknown },
): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const code = testCode("", 6);
    try {
      await rpc.createMachine({ ...machine, code });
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
  rpc: Rpc,
  design: Record<string, unknown> = {},
  {
    palletPrice,
    quantity = 1000,
  }: { readonly palletPrice?: number; readonly quantity?: number } = {},
) {
  const code = await customerNamed(rpc, "ZZ Print");
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ printed carton",
    ...CARTON,
    blankWidth16ths: 376,
    blankLength16ths: 1022,
    millScores16ths: [104, 168, 104],
    // Glue tab on the width panel; the closing length panel a caliper short.
    crossScores16ths: [30, 202, 295, 202, 293],
    palletQty: 250,
    ...design,
  });
  await rpc.setSpecQtyBreaks({ specNo: spec.specNo, breaks: [{ quantity: 100, priceEach: 1.5 }] });
  // Not part of the design: the order line takes it from the item as it is entered.
  if (palletPrice !== undefined)
    await rpc.setSpecPalletPrice({ specNo: spec.specNo, versionNo: 1, palletPrice });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await orderItem(rpc, spec.specNo, quantity, {
    price: 1.5,
    customerPo: `PO-${code}`,
    dueIn: 10,
  });
  const { woNo } = created;
  const machineCode = await createTestMachine(rpc, { description: "ZZ test press" });
  await rpc.addJobOperation({ woNo, seq: 10, machineCode });
  const { orderNo } = created.order;
  const { id: lineId, lineNo } = created.line;
  const ref = `${orderNo}/${lineNo}`;
  return { code, specNo: spec.specNo, orderNo, lineId, ref, woNo, machineCode };
}

/** Opens a job's sheet and reads its PDF. */
export async function jobSheet(page: Page, woNo: number) {
  await page.goto(`/production/${woNo}/print`);
  return downloadPdf(page);
}

/**
 * A live style of a fresh flute with the given components (OrderlineBOX PCKm003a): a two-piece
 * box is one component of quantity 2. Its name says nothing about pieces.
 */
export async function newStyle(
  rpc: Rpc,
  components: ReadonlyArray<{ readonly description: string; readonly quantity: number }>,
) {
  const suffix = testCode("", 6).slice(2);
  const flute = `ZZ${suffix}`;
  await rpc.upsertFlute({ code: flute, description: "ZZ e2e flute" });
  return rpc.createStyle({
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
