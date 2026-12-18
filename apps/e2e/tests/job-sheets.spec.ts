import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  createTestMachine,
  millBoard,
  newJob,
  newStyle,
  printCount,
  rpc,
  stubPrint,
} from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

test("prints a job sheet in inches and millimetres and records the print", async ({
  page,
  request,
}) => {
  const { code, woNo, machineCode } = await newJob(request);
  await stubPrint(page);
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  await page.getByRole("link", { name: "Print job sheet" }).click();

  await expect(page).toHaveURL(new RegExp(`/production/${woNo}/print$`));
  const sheet = page.getByRole("article", { name: `Job sheet ${woNo}` });
  await expect(sheet.getByText("Box docket")).toBeVisible();
  await expect(sheet).toContainText(`ZZ Print ${code}`);
  await expect(sheet).toContainText(`PO-${code}`);
  await expect(sheet.getByRole("img", { name: `Barcode ${woNo}` })).toBeVisible();
  // The docket stays in the plant: no logo.
  await expect(sheet.getByRole("img", { name: "R&L Packaging" })).toHaveCount(0);
  // 18.3125" x 12.5" x 10.5" in decimal inches, with millimetres under the sizes.
  await expect(sheet).toContainText("18.3125″");
  await expect(sheet).toContainText("465 × 318 × 267 mm");
  // Blank and scores.
  await expect(sheet).toContainText("23.5″ × 63.875″");
  // Mill scores read top to bottom as drawn: the blank is turned, glue flap on the right.
  await expect(sheet).toContainText("6.5 – 10.5 – 6.5″");
  await expect(sheet).toContainText("Cross scores (panels, glue flap)");
  await expect(sheet).toContainText("18.3125 – 12.625 – 18.4375 – 12.625 – 1.875″");
  // The glue tab is on the width panel, so nothing asks for the spec to be checked.
  await expect(sheet).not.toContainText("its glue tab is on a length panel");
  await expect(sheet).toContainText("165 – 267 – 165 mm");
  await expect(sheet.getByRole("row").filter({ hasText: machineCode })).toContainText(
    "ZZ test press",
  );
  // A box docket draws the finished box and its slotted blank, to scale.
  await expect(sheet.getByRole("img", { name: "Finished box" })).toBeVisible();
  await expect(sheet.getByRole("img", { name: /^Blank, printed side up/ })).toBeVisible();
  await expect(sheet.getByText("Flute direction").first()).toBeVisible();
  // A tiny sixteenths-to-decimals chart in the footer, 1/16 to 15/16 in lowest terms.
  const chart = sheet.getByRole("table", { name: "Sixteenths of an inch as decimals" });
  await expect(chart).toBeVisible();
  await expect(chart.getByRole("cell")).toHaveCount(15);
  await expect(chart.getByRole("cell").nth(1)).toHaveText("1/8.125");
  await expect(chart.getByRole("cell").nth(14)).toHaveText("15/16.9375");
  // Planning figures and addresses stay on screen; an empty notes box is left out.
  await expect(sheet).not.toContainText("Run/h");
  await expect(sheet).not.toContainText("Deliver to");
  await expect(sheet.getByRole("columnheader", { name: "Good qty" })).toBeVisible();

  // Another docket layout for the same job.
  await page.getByRole("combobox", { name: "Docket layout" }).click();
  await page.getByRole("option", { name: "Pad / die cut docket" }).click();
  // A job that is not die cut prints it as a pad docket.
  await expect(sheet.getByText("Pad docket")).toBeVisible();
  await expect(page).toHaveURL(/docket=pad_die_cut/);
  await page.getByRole("combobox", { name: "Docket layout" }).click();
  await page.getByRole("option", { name: "Partition docket" }).click();
  await expect(sheet.getByRole("img", { name: /^Partition strip/ })).toBeVisible();
  await page.getByRole("combobox", { name: "Docket layout" }).click();
  await page.getByRole("option", { name: "Laminated docket" }).click();
  // Laminated without an inner sleeve on the spec: one page, and it says so.
  await expect(sheet.getByText("Laminated docket")).toBeVisible();
  await expect(sheet.getByRole("img", { name: "Laminate, side on" })).toContainText(
    "Inner (not on the item)",
  );
  await expect(page.getByRole("article", { name: `Job sheet ${woNo}, inner sleeve` })).toHaveCount(
    0,
  );

  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect(page.getByText(`Job sheet for job ${woNo} marked printed`)).toBeVisible();
  expect(await printCount(page)).toBe(1);

  await page.goto(`/production/${woNo}`);
  await expect(page.getByText(/Printed .*\d/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Reprint job sheet" })).toBeVisible();
});

test("prints a laminated box on two pages, the sleeve cut to the outer's scores", async ({
  page,
  request,
}) => {
  const { woNo, machineCode } = await newJob(request, { innerSleeve: true });
  const sleeveMachine = await createTestMachine(request, { description: "ZZ sleeve cutter" });
  await rpc(request, "addJobOperation", {
    woNo,
    seq: 5,
    machineCode: sleeveMachine,
    piece: "inner",
  });
  await page.goto(`/production/${woNo}/print`);

  // The spec's inner sleeve makes it a laminated docket: the outer, then the sleeve.
  const outer = page.getByRole("article", { name: `Job sheet ${woNo}`, exact: true });
  const sleeve = page.getByRole("article", { name: `Job sheet ${woNo}, inner sleeve` });
  await expect(outer.getByText("Laminated · Outer box")).toBeVisible();
  await expect(sleeve.getByText("Laminated · Inner sleeve")).toBeVisible();
  await expect(
    outer.getByRole("img", {
      name: "Outer blank, printed side up, inner sleeve glued to the back",
    }),
  ).toBeVisible();
  // The sleeve is drawn mirrored, as it lies on the back of the outer: glue tab on the left.
  await expect(
    sleeve.getByRole("img", {
      name: "Inner sleeve, flat, mirrored: as it lies on the outer's back",
    }),
  ).toContainText("INNER SLEEVE · MIRRORED");

  // Exactly the outer's cross scores, mirrored on the sleeve's page, and the outer's blank
  // length; as tall as the outer's depth score (10.5").
  await expect(outer).toContainText("18.3125 – 12.625 – 18.4375 – 12.625 – 1.875″");
  await expect(sleeve).toContainText("1.875 – 12.625 – 18.4375 – 12.625 – 18.3125″");
  await expect(sleeve).toContainText("10.5″ × 63.875″");
  await expect(sleeve).toContainText("Blank length and every cross score, glue tab on the left");

  // Each page lists the steps for its own piece.
  await expect(sleeve.getByRole("row").filter({ hasText: sleeveMachine })).toBeVisible();
  await expect(sleeve.getByRole("row").filter({ hasText: machineCode })).toHaveCount(0);
  await expect(outer.getByRole("row").filter({ hasText: machineCode })).toBeVisible();
  await expect(outer.getByRole("row").filter({ hasText: sleeveMachine })).toHaveCount(0);
});

test("a two-piece box draws one piece and makes two for each box", async ({ page, request }) => {
  // Two-piece from its style's components (one half box, two a box), not from its words.
  const style = await newStyle(request, [{ description: "Half box", quantity: 2 }]);
  const { woNo } = await newJob(request, {
    description: "ZZ shipper",
    styleId: style.id,
    blankWidth16ths: 360,
    blankLength16ths: 475,
    millScores16ths: [98, 164, 98],
    crossScores16ths: [23, 194, 258],
    supplierMaterialId: await millBoard(request),
  });
  await page.goto(`/production/${woNo}/print`);
  const sheet = page.getByRole("article", { name: `Job sheet ${woNo}` });
  const band = sheet.getByRole("region", { name: "Two piece" });
  await expect(band).toContainText("Pieces per box2");
  await expect(band).toContainText("Pieces to make2,000");
  await expect(
    sheet.getByRole("img", { name: "One piece, printed side up: make 2 for each box" }),
  ).toBeVisible();
  // Two pieces a box, one up: 1,000 boxes take 2,000 sheets.
  await expect(sheet).toContainText("Sheets needed2,000");
  // Kraft board says so beside the product and on the board.
  await expect(sheet).toContainText("· Kraft");
  await expect(sheet).toContainText("LinerKraft");
  // Room on the board box to write in the sheets as they come in.
  await expect(sheet.getByText("Sheets received")).toBeVisible();
  // A short docket is stretched to the page's height and still prints on one page.
  await page.emulateMedia({ media: "print" });
  const pdf = await page.pdf({ format: "Letter", preferCSSPageSize: true, printBackground: true });
  expect(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
});

test("a second component's blank and its sheets print on the job sheet", async ({
  page,
  request,
}) => {
  // A tube and two ends: component 2 has a blank of its own (OrderlineBOX dimwidth2).
  const style = await newStyle(request, [
    { description: "Tube", quantity: 1 },
    { description: "End", quantity: 2 },
  ]);
  const { woNo } = await newJob(request, {
    styleId: style.id,
    blank2Width16ths: 192,
    blank2Length16ths: 320,
    numberOutDeckle2: 2,
  });
  await page.goto(`/production/${woNo}/print`);
  const sheet = page.getByRole("article", { name: `Job sheet ${woNo}` });
  const band = sheet.getByRole("region", { name: "Component 2" });
  await expect(band).toContainText("Blank (W × L)12″ × 20″", { timeout: 30_000 });
  await expect(band).toContainText("Number out (W × L)2 × 1");
  await expect(band).toContainText("Sheet (W × L)24″ × 20″");
  // Two ends a box, two up: 1,000 boxes take 2,000 ends on 1,000 sheets.
  await expect(band).toContainText("Pieces to make2,000");
  await expect(band).toContainText("Sheets1,000");
  // 1,000 sheets of 24" x 20": 3,333 ft².
  await expect(band).toContainText("MSF3.33 MSF");
});

test("an item with its glue tab on a length panel is flagged on the docket", async ({
  page,
  request,
}) => {
  const { woNo } = await newJob(request, {
    blankLength16ths: 1006,
    crossScores16ths: [30, 295, 202, 295, 184],
  });
  await page.goto(`/production/${woNo}/print`);
  const sheet = page.getByRole("article", { name: `Job sheet ${woNo}` });
  await expect(sheet).toContainText("Check the item: its glue tab is on a length panel.");
});

test("prints several job sheets in one run", async ({ page, request }) => {
  const first = await newJob(request);
  const second = await newJob(request);
  await stubPrint(page);
  await page.goto(`/production/print?wos=${first.woNo},${second.woNo}`);
  await expect(page.getByRole("heading", { name: "2 job sheets" })).toBeVisible();
  await expect(page.getByRole("article", { name: `Job sheet ${first.woNo}` })).toBeVisible();
  await expect(page.getByRole("article", { name: `Job sheet ${second.woNo}` })).toBeVisible();
  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect(page.getByText("2 job sheets marked printed")).toBeVisible();
});

test("a die-cut, printed job says so in its title and names its die, plate and where they are kept", async ({
  page,
  request,
}) => {
  const { code, specNo, woNo } = await newJob(request, {
    dieCut: true,
    dieRef: `D-${code6()}`,
    printed: true,
    printMethod: "flexo",
    printRef: `P-${code6()}`,
    colours: ["Black", "PMS 286"],
    supplierMaterialId: await millBoard(request, { white: true }),
  });
  const spec = await rpc<{ dieRef: string; printRef: string }>(request, "getSpec", { specNo });

  // Record where the die is kept from the spec's Tooling panel; the plate is left unrecorded.
  await page.goto(`/specs/${specNo}`);
  const tooling = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Tooling", exact: true }) });
  await expect(tooling).toContainText(spec.dieRef);
  await tooling.getByRole("button", { name: `Set where die ${spec.dieRef} is kept` }).click();
  await page.getByLabel("Location").fill(`Die rack ${code.slice(-2)}`);
  await page.getByRole("button", { name: "Save location" }).click();
  await expect(
    page.getByText(`${spec.dieRef} is kept at Die rack ${code.slice(-2)}`),
  ).toBeVisible();
  await expect(tooling).toContainText(`Die rack ${code.slice(-2)}`);

  await page.goto(`/production/${woNo}/print`);
  const sheet = page.getByRole("article", { name: `Job sheet ${woNo}` });
  await expect(sheet.getByText("Die cut docket")).toBeVisible();
  const die = sheet.getByRole("region", { name: "Die cut" });
  await expect(die).toContainText(spec.dieRef);
  await expect(die).toContainText(`Die rack ${code.slice(-2)}`);
  await expect(die).toContainText("0.5″ perimeter all round");
  // White board says so beside the product and on the board.
  await expect(sheet).toContainText("· White");
  await expect(sheet).toContainText("LinerWhite");
  const printed = sheet.getByRole("region", { name: "Printed" });
  await expect(printed).toContainText(spec.printRef);
  await expect(printed).toContainText("Location not recorded");
  await expect(printed).toContainText("Black, PMS 286");
  await expect(printed).toContainText("See the CAD for the print");
  // The finished box says printed in its caption only; the blank is stamped PRINTED.
  await expect(sheet.getByRole("img", { name: "Finished box · printed" })).not.toContainText(
    "PRINTED",
  );
  const blank = sheet.getByRole("img", { name: "Die-cut blank, 0.5″ perimeter all round" });
  await expect(blank).toContainText("PRINTED");
  await expect(blank).toContainText("0.5″ perimeter all round");

  // Before printing, the box drawing can give way to SEE CAD.
  await page.getByLabel("SEE CAD instead of the box drawing").check();
  await expect(sheet.getByRole("img", { name: "Finished box: see the CAD" })).toContainText(
    "SEE CAD",
  );
  await expect(sheet.getByRole("img", { name: "Finished box · printed" })).toHaveCount(0);
  await page.getByLabel("SEE CAD instead of the box drawing").uncheck();

  // On a box docket the title still says die cut.
  await page.getByRole("combobox", { name: "Docket layout" }).click();
  await page.getByRole("option", { name: "Box docket" }).click();
  await expect(sheet.getByText("Die cut · Box docket")).toBeVisible();
});

test("a long job sheet still prints on one page", async ({ page, request }) => {
  const { woNo, machineCode } = await newJob(request, {
    dieCut: true,
    dieRef: `D-${code6()}`,
    printed: true,
    printMethod: "flexo",
    printRef: `P-${code6()}`,
    colours: ["Black", "PMS 286", "PMS 021"],
  });
  // Far more than fits: long notes and a long route.
  const paragraph =
    "Check every pallet against the sample before strapping, keep the print face up and away from the forks, and call the office before running if the board is warped. ";
  await rpc(request, "updateWorksOrder", {
    woNo,
    jobNotes: paragraph.repeat(6),
    specialRequirements: paragraph.repeat(6),
  });
  for (let seq = 20; seq <= 120; seq += 10) {
    await rpc(request, "addJobOperation", { woNo, seq, machineCode });
  }

  await page.goto(`/production/${woNo}/print`);
  const sheet = page.getByRole("article", { name: `Job sheet ${woNo}` });
  await expect(sheet.getByText("Die cut docket")).toBeVisible();
  await expect(sheet.getByRole("row").filter({ hasText: machineCode })).toHaveCount(12);
  await page.emulateMedia({ media: "print" });
  const pdf = await page.pdf({ format: "Letter", preferCSSPageSize: true, printBackground: true });
  // Each page of the PDF is one `/Type /Page` object.
  expect(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
});

const code6 = () => Math.random().toString(36).slice(2, 8).toUpperCase();
