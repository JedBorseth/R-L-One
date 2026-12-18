import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type APIRequestContext, test as base, expect, type Page } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { createTestMachine, rpc, testCode } from "./print-helpers.ts";

/**
 * Nothing on a staff screen scrolls sideways at the sizes staff use: office laptops and
 * desktops (1280×720, 1366×768, 1920×1080, sidebar open and folded) and, for the shop floor and
 * driver screens, tablets and phones. The page itself never scrolls sideways; an element may
 * only when it is on `EXCEPTIONS` below and carries the matching `data-scroll-x`.
 *
 * Visits every sidebar screen (read from apps/web/src/components/app/nav.ts, so a new screen is
 * covered without a line here) and the main record pages, each with every one of its tabs.
 * Seeds one set of ZZ records per worker with long names, descriptions and references (`LONG`),
 * so the lists it visits have rows as wide as real ones, whatever else the database holds.
 *
 * `SWEEP_REPORT=<file>` writes every finding as JSON instead of failing: the work list.
 */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  "planning-board":
    "The planning board's days run on past the screen; the machine column stays put.",
  "quoting-rates-machines":
    "Fifteen rates a machine, each its own box, on a setup screen; the machine column stays put.",
};

const DESKTOP = [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
] as const;
const TABLET_AND_PHONE = [
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
] as const;
/** Full-screen pages without the sidebar, used on tablets and phones. */
const FULL_SCREEN = new Set(["/floor", "/driver"]);

interface Seed {
  readonly customer: string;
  readonly supplier: string;
  readonly quoteNo: number;
  readonly specNo: string;
  readonly orderNo: number;
  readonly woNo: number;
  readonly machineCode: string;
  readonly poNo: number;
  readonly despatchNo: number;
  readonly invoiceNo: number;
  readonly tripNo: number;
  readonly today: string;
}

/** Long text, as real records have: a name, a description, a reference. */
const LONG = {
  customer: "Corrugated Packaging and Point of Sale Display Solutions Incorporated",
  item: "Regular slotted carton, double wall, printed two colours both sides with handholes",
  supplier: "Paperboard and Containerboard Manufacturing Limited Partnership",
  board: "Kraft liner 200 lb test, recycled medium, wet strength, for export",
  note: "Call the buyer before the end of the month about next season's display range",
} as const;

/**
 * One ZZ job through every stage, its text as long as real records': customer, item, quote,
 * order, job, board PO, BOL, trip and invoice, plus a CRM task, a contact, a contact-log entry,
 * a sample request, a die and a plate.
 */
async function seed(request: APIRequestContext): Promise<Seed> {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ ${code} ${LONG.customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ ${LONG.item}`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    palletQty: 250,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ order: { orderNo: number }; line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    {
      specNo: spec.specNo,
      quantity: 1000,
      price: 1.5,
      dueOn: businessDaysFromToday(10),
      customerPo: `ZZ-PO-${code}-SPRING-DISPLAYS`,
    },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  const machineCode = await createTestMachine(request, {
    description: "ZZ sweep flexo folder gluer, four colour",
  });
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode });
  const job = { code, specNo: spec.specNo, orderNo: created.order.orderNo, woNo, machineCode };
  const quote = await rpc<{ quoteNo: number }>(request, "createQuote", {
    quoteType: "partition",
    customerCode: job.code,
    title: `ZZ sweep ${job.code} ${LONG.item}`,
  });
  const taskType = testCode();
  await rpc(request, "upsertReferenceCode", {
    kind: "crm_task_type",
    code: taskType,
    description: `ZZ follow up ${taskType}`,
  });
  await rpc(request, "createCrmTask", {
    customerCode: job.code,
    taskTypeCode: taskType,
    dueOn: businessDaysFromToday(3),
    specNo: job.specNo,
    notes: `ZZ ${LONG.note}`,
  });
  await rpc(request, "createContact", {
    customerCode: job.code,
    forename: "ZZ Alexandrina",
    surname: `Featherstonehaugh-Montgomery ${code}`,
  });
  await rpc(request, "logCustomerActivity", {
    customerCode: job.code,
    occurredOn: businessToday(),
    notes: `ZZ ${LONG.note}`,
  });
  await rpc(request, "createSpecSample", {
    specNo: job.specNo,
    quantity: 2,
    requestedBy: "ZZ Alexandrina Featherstonehaugh-Montgomery",
  });
  for (const kind of ["die", "plate"] as const) {
    await rpc(request, "createTooling", {
      kind,
      number: `ZZ${testCode().slice(-6)}`,
      description: `ZZ ${LONG.item}`,
      location: "ZZ Tooling store, back wall, rack 14, shelf B",
    });
  }
  const { operations } = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(
    request,
    "getWorksOrder",
    { woNo: job.woNo },
  );
  const [first] = operations;
  if (first) {
    await rpc(request, "planOperation", {
      operationId: first.id,
      plannedOn: businessToday(),
      pushLater: false,
    });
  }
  const mill = testCode();
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill} ${LONG.supplier}` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} C`,
    description: `ZZ ${LONG.board}`,
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const sheet = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  const po = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode: mill,
    lines: [
      {
        partId: sheet.id,
        quantity: 500,
        price: 100,
        priceBasis: "per_msf",
        worksOrderNo: job.woNo,
        dueOn: businessDaysFromToday(3),
      },
    ],
  });
  await rpc(request, "bookToStock", {
    woNo: job.woNo,
    quantity: 400,
    pallets: [{ quantity: 400 }],
  });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: job.code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const today = businessToday();
  const despatch = await rpc<{ despatchNo: number; invoiceNo: number }>(request, "createDespatch", {
    customerCode: job.code,
    despatchDate: today,
    deliveryMethod: "own_truck",
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 400 }],
  });
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode} tractor and 53 ft dry van trailer`,
    floorSpots: 10,
    maxWeightLb: 5000,
  });
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: today,
    truckCode,
    despatchNos: [despatch.despatchNo],
  });
  return {
    customer: job.code,
    supplier: mill,
    quoteNo: quote.quoteNo,
    specNo: job.specNo,
    orderNo: job.orderNo,
    woNo: job.woNo,
    machineCode: job.machineCode,
    poNo: po.poNo,
    despatchNo: despatch.despatchNo,
    invoiceNo: despatch.invoiceNo,
    tripNo: trip.tripNo,
    today,
  };
}

const test = base.extend<object, { records: Seed }>({
  records: [
    async ({ browser }, use) => {
      const context = await browser.newContext({ storageState: STAFF_STATE });
      const records = await seed(context.request);
      await context.close();
      await use(records);
    },
    { scope: "worker", timeout: 120_000 },
  ],
});
test.use({ storageState: STAFF_STATE });

/** Every sidebar screen, from nav.ts. */
const sidebarScreens = (): ReadonlyArray<string> => {
  const nav = readFileSync(
    resolve(import.meta.dirname, "../../web/src/components/app/nav.ts"),
    "utf8",
  );
  return [...nav.matchAll(/\bto: "(\/[^"]*)"/g)].map((m) => m[1] as string);
};

/** The main record pages, whose tabs are each visited too. */
const recordPages = (r: Seed): ReadonlyArray<string> => [
  `/customers/${r.customer}`,
  `/suppliers/${r.supplier}`,
  `/quotes/${r.quoteNo}`,
  `/specs/${r.specNo}`,
  `/orders/${r.orderNo}`,
  `/production/${r.woNo}`,
  `/purchasing/${r.poNo}`,
  `/despatches/${r.despatchNo}`,
  `/invoices/${r.invoiceNo}`,
  `/trips?date=${r.today}&trip=${r.tripNo}`,
  `/floor?machine=${r.machineCode}`,
  "/orders/new",
];

interface Finding {
  readonly path: string;
  readonly size: string;
  /** "page" for the page itself, else a description of the element that scrolls. */
  readonly what: string;
  readonly by: number;
}

/**
 * What scrolls sideways now: the page (with the elements that stick out past the window, to
 * say why) and every element that shows a sideways scroll bar and isn't an exception.
 */
const measure = (page: Page, exceptions: ReadonlyArray<string>) =>
  page.evaluate((allowed) => {
    const out: Array<{ what: string; by: number }> = [];
    const label = (el: Element): string => {
      const own =
        el.getAttribute("data-scroll-x") ??
        el.getAttribute("aria-label") ??
        el.getAttribute("data-testid") ??
        el.getAttribute("data-slot") ??
        el.getAttribute("role") ??
        el.firstElementChild?.getAttribute("data-slot") ??
        el.firstElementChild?.getAttribute("role");
      const heads = [...el.querySelectorAll("th")]
        .slice(0, 4)
        .map((th) => th.textContent?.trim())
        .filter(Boolean);
      const section = el.closest("section, [role=dialog], [role=tabpanel]");
      const title = section?.querySelector("h2, h3, [data-slot=dialog-title]")?.textContent?.trim();
      return [
        el.tagName.toLowerCase(),
        own && `"${own}"`,
        heads.length > 0 && `cols ${heads.join("|")}`,
        title && `in "${title.slice(0, 40)}"`,
      ]
        .filter(Boolean)
        .join(" ");
    };
    const root = document.scrollingElement ?? document.documentElement;
    const pageBy = root.scrollWidth - root.clientWidth;
    if (pageBy > 1) {
      // The deepest elements past the right edge: what pushes the page wide.
      const wide = [...document.body.querySelectorAll("*")].filter((el) => {
        const box = el.getBoundingClientRect();
        if (box.width === 0 || box.right <= root.clientWidth + 1) return false;
        return ![...el.children].some(
          (c) => c.getBoundingClientRect().right > root.clientWidth + 1,
        );
      });
      out.push({
        what: `page (${wide
          .slice(0, 3)
          .map((el) => label(el))
          .join("; ")})`,
        by: pageBy,
      });
    }
    for (const el of document.body.querySelectorAll("*")) {
      const style = getComputedStyle(el);
      if (style.overflowX !== "auto" && style.overflowX !== "scroll") continue;
      const by = el.scrollWidth - el.clientWidth;
      if (by <= 1 || el.clientWidth === 0) continue;
      if (style.visibility === "hidden") continue;
      const name = el.getAttribute("data-scroll-x");
      if (name && allowed.includes(name)) continue;
      out.push({ what: label(el), by });
    }
    return out;
  }, exceptions);

/**
 * Lets layout settle after a resize or a click: a few frames, for a list that leaves out a tier
 * of columns a frame (`fit.ts`).
 */
const settle = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 5; i++) await new Promise((done) => requestAnimationFrame(done));
  });

/**
 * What still scrolls sideways once the page has stopped changing. A list that is still fitting
 * itself (rows arriving, the sidebar sliding, a scroll bar coming) can be a few pixels over for
 * a moment: anything found is measured again until two readings agree, for up to two seconds.
 * A page that fits is measured once.
 */
async function steady(page: Page) {
  let found = await measure(page, Object.keys(EXCEPTIONS));
  const until = Date.now() + 2000;
  while (found.length > 0 && Date.now() < until) {
    await page.waitForTimeout(150);
    await settle(page);
    const again = await measure(page, Object.keys(EXCEPTIONS));
    if (JSON.stringify(again) === JSON.stringify(found)) break;
    found = again;
  }
  return found;
}

async function loaded(page: Page) {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
}

async function setSidebar(page: Page, open: boolean) {
  const sidebar = page.locator('[data-slot="sidebar"][data-state]').first();
  if ((await sidebar.count()) === 0) return;
  const want = open ? "expanded" : "collapsed";
  // Retried: a click before the page hydrates does nothing.
  await expect(async () => {
    if ((await sidebar.getAttribute("data-state")) !== want) {
      await page.locator('[data-sidebar="trigger"]').first().click();
    }
    await expect(sidebar).toHaveAttribute("data-state", want, { timeout: 1000 });
  }).toPass();
  // The sidebar slides: wait for its width to settle.
  await page.waitForTimeout(250);
}

/** Measures what is on screen at every size: the sidebar open, then folded. */
async function measureSizes(
  page: Page,
  where: string,
  findings: Array<Finding>,
  { fullScreen = false, sidebar = true } = {},
) {
  const sizes = fullScreen ? [...DESKTOP, ...TABLET_AND_PHONE] : DESKTOP;
  for (const open of fullScreen || !sidebar ? [true] : [true, false]) {
    if (!fullScreen) await setSidebar(page, open);
    for (const size of sizes) {
      await page.setViewportSize(size);
      await settle(page);
      const label = fullScreen
        ? `${size.width}×${size.height}`
        : `${size.width}×${size.height} sidebar ${open ? "open" : "folded"}`;
      for (const f of await steady(page)) findings.push({ path: where, size: label, ...f });
    }
  }
  await page.setViewportSize(DESKTOP[0]);
}

async function open(page: Page, path: string) {
  await page.setViewportSize(DESKTOP[0]);
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await loaded(page);
}

/** Measures `path`, and each tab of the page's tab list as a screen of its own. */
async function sweep(page: Page, path: string, findings: Array<Finding>) {
  const fullScreen = FULL_SCREEN.has(new URL(path, "http://x").pathname);
  await open(page, path);
  const tabs = page.locator('main [role="tablist"], [data-slot="sidebar-inset"] [role="tablist"]');
  const tabNames =
    (await tabs.count()) > 0
      ? await tabs.first().getByRole("tab").allTextContents()
      : ([] as Array<string>);
  await measureSizes(page, path, findings, { fullScreen });
  for (const [i, name] of tabNames.entries()) {
    if (i === 0) continue;
    await tabs.first().getByRole("tab").nth(i).click();
    await loaded(page);
    const where = `${path} [${name.trim().replace(/\s*\d[\d,]*$/, "")}]`;
    await measureSizes(page, where, findings, { fullScreen });
  }
}

/** Dialogs, side sheets and the command menu with a table or a long form. */
const overlays = (
  r: Seed,
): ReadonlyArray<{
  readonly name: string;
  readonly path: string;
  readonly show: (page: Page) => Promise<unknown>;
}> => [
  {
    name: "command menu",
    path: "/",
    show: async (page) => {
      await expect(async () => {
        await page.keyboard.press("Control+k");
        await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1000 });
      }).toPass();
    },
  },
  {
    name: "invoice side sheet",
    path: `/invoices?invoice=${r.invoiceNo}`,
    show: (page) => expect(page.getByRole("dialog")).toBeVisible(),
  },
  {
    name: "new manual invoice",
    path: "/invoices",
    show: async (page) => {
      await page.getByRole("button", { name: "New manual invoice" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  {
    name: "edit customer",
    path: `/customers/${r.customer}`,
    show: async (page) => {
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  {
    name: "stock part side sheet",
    path: `/stock?q=${r.specNo}`,
    show: async (page) => {
      await page.getByRole("row").filter({ hasText: r.specNo }).first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
];

/** Screens per test, so CI's shards share them out. */
const PER_TEST = 12;
const screens = sidebarScreens();
const groups: Array<ReadonlyArray<string>> = [];
for (let i = 0; i < screens.length; i += PER_TEST) groups.push(screens.slice(i, i + PER_TEST));

const report = process.env.SWEEP_REPORT;

/** Fails on what scrolls sideways, or with SWEEP_REPORT writes it down. */
const finish = (name: string, findings: ReadonlyArray<Finding>) => {
  if (report) {
    writeFileSync(`${report}.${name.replace(/\W+/g, "-")}.json`, JSON.stringify(findings, null, 1));
    return;
  }
  expect(findings, "scrolls sideways").toEqual([]);
};

for (const group of groups) {
  const name = `${group[0]} and the next ${group.length - 1} screens`;
  test(`${name} do not scroll sideways`, async ({ page }) => {
    test.setTimeout(group.length * 45_000);
    const findings: Array<Finding> = [];
    for (const path of group) await test.step(path, () => sweep(page, path, findings));
    finish(name, findings);
  });
}

for (const [i, half] of [
  [0, 6],
  [6, 12],
].entries()) {
  test(`record pages and their tabs, part ${i + 1}, do not scroll sideways`, async ({
    page,
    records,
  }) => {
    const paths = recordPages(records).slice(...half);
    test.setTimeout(paths.length * 90_000);
    const findings: Array<Finding> = [];
    for (const path of paths) await test.step(path, () => sweep(page, path, findings));
    finish(`records ${i + 1}`, findings);
  });
}

test("dialogs, side sheets and the command menu do not scroll sideways", async ({
  page,
  records,
}) => {
  const all = overlays(records);
  test.setTimeout(all.length * 45_000);
  const findings: Array<Finding> = [];
  for (const overlay of all) {
    await test.step(overlay.name, async () => {
      await open(page, overlay.path);
      await overlay.show(page);
      await loaded(page);
      await measureSizes(page, `${overlay.path} (${overlay.name})`, findings, { sidebar: false });
    });
  }
  finish("overlays", findings);
});
