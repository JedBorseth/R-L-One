import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf, pdfSaying, squashed } from "./pdf-text.ts";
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
  const pdf = await downloadPdf(page);
  const sheet = squashed(pdf.text);
  expect(pdf.pages).toHaveLength(1);
  expect(pdf.fileName).toBe(`Job sheet ${woNo}.pdf`);
  expect(sheet).toContain("BOXDOCKET");
  expect(sheet).toContain(squashed(`ZZ Print ${code}`));
  expect(sheet).toContain(`PO-${code}`);
  // 18.3125" x 12.5" x 10.5" in decimal inches, with millimetres under the sizes.
  expect(sheet).toContain("18.3125″");
  expect(sheet).toContain(squashed("465 × 318 × 267 mm"));
  // Blank and scores.
  expect(sheet).toContain(squashed("23.5″ × 63.875″"));
  // Mill scores read top to bottom as drawn: the blank is turned, glue flap on the right.
  expect(sheet).toContain(squashed("6.5 – 10.5 – 6.5″"));
  expect(sheet).toContain(squashed("Cross scores as drawn (panels, glue flap)"));
  expect(sheet).toContain(squashed("18.3125 – 12.625 – 18.4375 – 12.625 – 1.875″"));
  // The glue tab is on the width panel, so nothing asks for the spec to be checked.
  expect(sheet).not.toContain(squashed("its glue tab is on a length panel"));
  expect(sheet).toContain(squashed("165 – 267 – 165 mm"));
  expect(sheet).toContain(squashed(`${machineCode} ZZ test press`));
  // A box docket draws the finished box and its slotted blank, to scale.
  expect(sheet).toContain(squashed("Finished box"));
  expect(sheet).toContain(squashed("Flute direction"));
  // A tiny sixteenths-to-decimals chart in the footer, 1/16 to 15/16 in lowest terms.
  expect(sheet).toContain(squashed("1/16 .0625 1/8 .125"));
  expect(sheet).toContain(squashed("15/16 .9375"));
  // Addresses stay on screen; an empty notes box is left out.
  expect(sheet).not.toContain("Deliverto");
  expect(sheet).toContain(squashed("Good qty"));

  // Another docket layout for the same job.
  await page.getByRole("combobox", { name: "Docket layout" }).click();
  await page.getByRole("option", { name: "Pad / die cut docket" }).click();
  // A job that is not die cut prints it as a pad docket.
  await expect(page).toHaveURL(/docket=pad_die_cut/);
  await pdfSaying(page, "PAD DOCKET");
  await page.getByRole("combobox", { name: "Docket layout" }).click();
  await page.getByRole("option", { name: "Partition docket" }).click();
  const partition = await pdfSaying(page, "PARTITION DOCKET");
  expect(squashed(partition.text)).toContain(squashed("Strip (L × H)"));
  await page.getByRole("combobox", { name: "Docket layout" }).click();
  await page.getByRole("option", { name: "Laminated docket" }).click();
  // Laminated without an inner sleeve on the spec: one page, and it says so.
  const laminated = await pdfSaying(page, "LAMINATED DOCKET");
  expect(squashed(laminated.text)).toContain(squashed("Laminate, side on"));
  expect(squashed(laminated.text)).toContain(squashed("Inner (not on the item)"));
  expect(laminated.pages).toHaveLength(1);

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
  const pdf = await downloadPdf(page);
  expect(pdf.pages).toHaveLength(2);
  const outer = squashed(pdf.pages[0] ?? "");
  const sleeve = squashed(pdf.pages[1] ?? "");
  expect(outer).toContain(squashed("LAMINATED · OUTER BOX"));
  expect(sleeve).toContain(squashed("LAMINATED · INNER SLEEVE"));
  expect(outer).toContain(squashed("Inner sleeve on the back"));
  // The sleeve is drawn mirrored, as it lies on the back of the outer: glue tab on the left.
  expect(sleeve).toContain(squashed("INNER SLEEVE · MIRRORED"));

  // Exactly the outer's cross scores, mirrored on the sleeve's page, and the outer's blank
  // length; as tall as the outer's depth score (10.5").
  expect(outer).toContain(squashed("18.3125 – 12.625 – 18.4375 – 12.625 – 1.875″"));
  expect(sleeve).toContain(squashed("1.875 – 12.625 – 18.4375 – 12.625 – 18.3125″"));
  expect(sleeve).toContain(squashed("10.5″ × 63.875″"));
  expect(sleeve).toContain(squashed("Blank length and every cross score, glue tab on the left"));

  // Each page lists the steps for its own piece.
  expect(sleeve).toContain(sleeveMachine);
  expect(sleeve).not.toContain(machineCode);
  expect(outer).toContain(machineCode);
  expect(outer).not.toContain(sleeveMachine);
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
  const pdf = await downloadPdf(page);
  const sheet = squashed(pdf.text);
  expect(sheet).toContain(squashed("Pieces per box 2"));
  expect(sheet).toContain(squashed("Pieces to make 2,000"));
  expect(sheet).toContain(
    squashed("Each box is 2 of the piece drawn below, glued at the corners."),
  );
  // Two pieces a box, one up: 1,000 boxes take 2,000 sheets.
  expect(sheet).toContain(squashed("Sheets needed 2,000"));
  // Kraft board says so beside the product and on the board.
  expect(sheet).toContain(squashed("· Kraft"));
  expect(sheet).toContain(squashed("Liner KRAFT"));
  // Room on the board box to write in the sheets as they come in.
  expect(sheet).toContain(squashed("Sheets received"));
  // A short docket is stretched to the page's height and still prints on one page.
  expect(pdf.pages).toHaveLength(1);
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
  const band = squashed((await downloadPdf(page)).text);
  expect(band).toContain(squashed("COMPONENT 2"));
  expect(band).toContain(squashed("Blank (W × L) 12″ × 20″"));
  expect(band).toContain(squashed("Number out (W × L) 2 × 1"));
  expect(band).toContain(squashed("Sheet (W × L) 24″ × 20″"));
  // Two ends a box, two up: 1,000 boxes take 2,000 ends on 1,000 sheets.
  expect(band).toContain(squashed("Pieces to make 2,000"));
  expect(band).toContain(squashed("Sheets 1,000"));
  // 1,000 sheets of 24" x 20": 3,333 ft².
  expect(band).toContain(squashed("MSF 3.33 MSF"));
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
  expect(squashed((await downloadPdf(page)).text)).toContain(
    squashed("Check the item: its glue tab is on a length panel."),
  );
});

test("prints several job sheets in one run", async ({ page, request }) => {
  const first = await newJob(request);
  const second = await newJob(request);
  await stubPrint(page);
  await page.goto(`/production/print?wos=${first.woNo},${second.woNo}`);
  await expect(page.getByRole("heading", { name: "2 job sheets" })).toBeVisible();
  // One docket a page, in the order picked.
  const pdf = await downloadPdf(page);
  expect(pdf.pages).toHaveLength(2);
  expect(squashed(pdf.pages[0] ?? "")).toContain(`Jobno.${first.woNo}`);
  expect(squashed(pdf.pages[1] ?? "")).toContain(`Jobno.${second.woNo}`);
  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect(page.getByText("2 job sheets marked printed")).toBeVisible();
});

test("several job sheets print grouped by docket type, or one type on its own", async ({
  page,
  request,
}) => {
  const pad = await newJob(request, { dieCut: true });
  const box = await newJob(request);
  await page.goto(`/production/print?wos=${pad.woNo},${box.woNo}`);
  // Boxes first, whatever order they were picked in.
  const all = await downloadPdf(page);
  expect(squashed(all.pages[0] ?? "")).toContain(`Jobno.${box.woNo}`);
  expect(squashed(all.pages[1] ?? "")).toContain(`Jobno.${pad.woNo}`);

  await page.getByRole("combobox", { name: "Dockets to print" }).click();
  await page.getByRole("option", { name: "Pad / die cut dockets (1)" }).click();
  await expect(page.getByRole("heading", { name: "Pad / die cut dockets" })).toBeVisible();
  const pads = await pdfSaying(page, `Jobno.${pad.woNo}`);
  expect(pads.pages).toHaveLength(1);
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
  const sheet = squashed((await downloadPdf(page)).text);
  expect(sheet).toContain("DIECUTDOCKET");
  expect(sheet).toContain(spec.dieRef);
  expect(sheet).toContain(squashed(`Die rack ${code.slice(-2)}`));
  expect(sheet).toContain(squashed("0.5″ perimeter all round"));
  // White board says so beside the product (this item has no style or flute to say first) and on
  // the board.
  expect(sheet).toContain(squashed("ZZ printed carton White"));
  expect(sheet).toContain(squashed("Liner WHITE"));
  expect(sheet).toContain(spec.printRef);
  expect(sheet).toContain(squashed("Location not recorded"));
  expect(sheet).toContain(squashed("Black, PMS 286"));
  expect(sheet).toContain(squashed("See the CAD for the print"));
  // The finished box says printed in its caption; the blank is stamped PRINTED.
  expect(sheet).toContain(squashed("Finished box · printed"));
  expect(sheet).toContain(squashed(`Die ${spec.dieRef} inside the perimeter`));
  expect(sheet).toContain("PRINTED");

  // Before printing, the box drawing can give way to SEE CAD.
  await page.getByLabel("SEE CAD instead of the box drawing").check();
  const seeCad = squashed((await pdfSaying(page, "Finished box: see the CAD")).text);
  expect(seeCad).toContain("SEECAD");
  expect(seeCad).not.toContain(squashed("Finished box · printed"));
  await page.getByLabel("SEE CAD instead of the box drawing").uncheck();

  // On a box docket the title still says die cut.
  await page.getByRole("combobox", { name: "Docket layout" }).click();
  await page.getByRole("option", { name: "Box docket" }).click();
  await pdfSaying(page, "DIE CUT · BOX DOCKET");
});

test("a die cut several out prints its die and sheet size, not a perimeter in each piece", async ({
  page,
  request,
}) => {
  const dieRef = `D-${code6()}`;
  const { woNo } = await newJob(request, {
    dieCut: true,
    dieRef,
    blankWidth16ths: 192,
    blankLength16ths: 320,
    numberOutDeckle: 2,
    numberOutChop: 2,
    dieWidth16ths: 384,
    dieLength16ths: 640,
    trimDeckle16ths: 16,
    trimChop16ths: 16,
    sheetDeckle16ths: 400,
    sheetChop16ths: 656,
    supplierMaterialId: await millBoard(request),
  });
  await page.goto(`/production/${woNo}/print`);
  const pdf = await downloadPdf(page);
  expect(pdf.pages).toHaveLength(1);
  const sheet = squashed(pdf.text);
  expect(sheet).toContain(squashed(`${dieRef}, 4 out`));
  expect(sheet).toContain(squashed("24″ × 40″"));
  expect(sheet).toContain(squashed("Sheet size (1″ trim)"));
  expect(sheet).toContain(squashed("25″ × 41″"));
  expect(sheet).toContain(squashed("One piece"));
  expect(sheet).toContain(squashed("Die 40″"));
  expect(sheet).toContain(squashed("Sheet 41″"));
  expect(sheet).not.toContain("perimeter");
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
  const pdf = await downloadPdf(page);
  const sheet = squashed(pdf.text);
  expect(sheet).toContain("DIECUTDOCKET");
  // Every step of the route, and the check that nobody has said what the machine can do, all
  // on the one page.
  expect(sheet).toContain(squashed(`nothing is filled in for what ${machineCode} can do`));
  expect(sheet.split(machineCode).length - 1).toBe(12 + 1);
  expect(pdf.pages).toHaveLength(1);
});

const code6 = () => Math.random().toString(36).slice(2, 8).toUpperCase();

test("a die-cut job on a machine nobody has set up is checked before it is made", async ({
  page,
  request,
}) => {
  const { woNo, machineCode } = await newJob(request, { dieCut: true });
  const check = page.getByRole("note", { name: `Check job ${woNo}` });
  for (const path of [`/production/${woNo}`, `/production/${woNo}/print`]) {
    await page.goto(path);
    await expect(check).toContainText(
      `nothing is filled in for what ${machineCode} can do (Setup, Machines)`,
      { timeout: 30_000 },
    );
  }
  const pdf = await downloadPdf(page);
  expect(squashed(pdf.text)).toContain(squashed("nothing is filled in for what"));
  expect(pdf.pages).toHaveLength(1);
  // A die cutter on the route settles it.
  const dieCutter = await createTestMachine(request, {
    description: "ZZ die cutter",
    capabilities: ["die_cutter"],
  });
  await rpc(request, "addJobOperation", { woNo, seq: 20, machineCode: dieCutter });
  await page.goto(`/production/${woNo}/print`);
  await pdfSaying(page, dieCutter);
  await expect(check).toHaveCount(0);
});

test("a piece bought cut to size has nothing to run, on its sheet and its job", async ({
  page,
  request,
}) => {
  const { specNo } = await newJob(request, { jobNotes: "Bought cut to size: no machine step" });
  // Its next job copies the item, which has no steps.
  const { line } = await rpc<{ line: { worksOrderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 500,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  const cut = "Nothing to run: it arrives cut to size.";
  await page.goto(`/production/${line.worksOrderNo}`);
  await expect(page.getByText(cut)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Set the steps" })).toHaveCount(0);
  await expect(page.getByText(/no route|no steps/)).toHaveCount(0);
  await page.goto(`/production/${line.worksOrderNo}/print`);
  await expect(page.getByRole("note").filter({ hasText: cut })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: "Set its steps" })).toHaveCount(0);
  await pdfSaying(page, cut);
});
