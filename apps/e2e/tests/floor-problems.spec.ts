import { signIn } from "./auth.ts";
import { expect, test } from "./fixtures.ts";
import { jobForToday } from "./jobs.ts";
import { testCode } from "./print-helpers.ts";
import { panelNamed, photo, press, says } from "./screen.ts";
import { runningTimer, toRun } from "./tablet.ts";

/**
 * Problems from the shop floor (Trello card 118): with a machine's problems off its tablet is
 * unchanged; turned on (Setup › Machines), with a buyer set for board problems, the operator
 * reports a board problem with a photo without typing the job number, the buyer is alerted on
 * the bell, answers "OK to run" from the alert, the operator sees it on the tablet, and the photo
 * opens from the job's page.
 */
test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });
test.describe.configure({ timeout: 180_000 });

test("an operator reports a board problem with a photo and the buyer answers it", async ({
  page,
  context,
  browser,
  rpc,
}) => {
  test.slow();
  const { woNo, machineCode, operationId, operatorCode } = await jobForToday(rpc);

  // A buyer, signed in once so they can be picked.
  const buyerEmail = `zz-e2e-buyer-${testCode("", 8).toLowerCase()}@rlpackaging.ca`;
  const buyerContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const buyer = await buyerContext.newPage();
  await signIn(buyer.request, buyerEmail, ["purchasing"]);

  try {
    // Off: the job on the machine's tablet has no Problem button.
    await page.goto(`/floor?machine=${machineCode}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode);
    await toRun(page).getByText(String(woNo)).first().click();
    const tablet = page.getByRole("article", { name: `Job ${woNo}` });
    await expect(tablet.getByRole("region", { name: "What to make" })).toBeVisible();
    await expect(tablet.getByRole("region", { name: "Problems", exact: true })).toHaveCount(0);

    // A manager turns it on for this machine and sets the buyer for board problems.
    const setup = await context.newPage();
    await setup.goto("/setup/machines");
    const toggle = setup
      .getByRole("list", { name: "Machines that take problem reports" })
      .getByRole("switch", { name: new RegExp(machineCode) });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await press(setup, "Change who Board alerts");
    const who = setup.getByRole("dialog", { name: "Board problems" });
    await who.getByRole("combobox", { name: "Add a person" }).fill(buyerEmail);
    await press(who, "Add", { exact: true });
    await expect(who.getByRole("list", { name: "People alerted" })).toBeVisible();
    await press(who, "Save");
    await expect(who).toHaveCount(0);
    await expect(
      setup.getByRole("table", { name: "Who each kind of problem alerts" }).getByRole("row", {
        name: /Board/,
      }),
    ).toContainText(buyerEmail.split("@")[0]!);
    await setup.close();

    // The operator taps Problem while the run is on the clock: the job is filled in already.
    await rpc.startTimer({ machineCode, operationId, kind: "run", operatorCode });
    const clock = runningTimer(page);
    await expect(clock.getByRole("heading")).toHaveText("Run");
    const problems = tablet.getByRole("region", { name: "Problems", exact: true });
    await press(problems, "Problem", { exact: true, timeout: 30_000 });
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(String(woNo));
    await press(dialog, /^Board/);
    await press(dialog, "Stopped", { exact: true });
    await dialog.getByLabel("Photo of the problem").setInputFiles(photo("problem.png"));
    await expect(dialog.getByRole("img", { name: "What will be sent" })).toBeVisible();
    await press(dialog, "Send to the office");
    // The machine stopped: the run's clock is not left counting the breakdown.
    const down = page.getByRole("dialog", { name: "Why is the machine down?" });
    await expect(down).toContainText("The problem is sent.");
    await press(down, "No reason");
    await expect(dialog).toHaveCount(0);
    await expect(clock.getByRole("heading")).toContainText("Downtime");
    // The photo is the problem's, not a drawing to run the job from.
    await expect(tablet.getByRole("region", { name: "CAD and drawings" })).toHaveCount(0);
    const reported = problems.getByRole("list", { name: "Problems reported" });
    await says(reported, "Sent", "Board · Machine stopped");

    // The buyer is alerted on the bell, and the alert opens the problem to answer.
    await buyer.goto("/");
    const bell = buyer.getByRole("button", { name: "Notifications (1 unread)" });
    await expect(bell).toBeVisible();
    await bell.click();
    const alerts = buyer.getByRole("list", { name: "Notifications" });
    await says(alerts.getByRole("button").first(), `Problem reported on Job ${woNo}`);
    await expect(alerts.getByRole("button").first()).toContainText("Board · machine stopped");
    await alerts.getByRole("button").first().click();
    await expect(buyer).toHaveURL(/\/floor-problems/);
    const answer = buyer.getByRole("dialog", { name: "Board · Machine stopped" });
    await expect(answer.getByRole("img", { name: "What the operator saw" })).toBeVisible();
    await press(answer, "OK to run");
    await press(answer, "Seen", { exact: true });
    await expect(answer).toHaveCount(0);

    // The operator sees it was seen, by whom, and the reply.
    await says(reported, "Seen", "OK to run");

    // The problem and its photo are on the job's page.
    await page.goto(`/production/${woNo}`);
    const onJob = panelNamed(page, "Problems from the shop floor");
    await expect(onJob.getByRole("cell", { name: "Board", exact: true })).toBeVisible();
    await expect(onJob.getByRole("cell", { name: "Machine stopped", exact: true })).toBeVisible();
    const sent = onJob.getByRole("link", { name: "Photo" });
    const href = await sent.getAttribute("href");
    expect(href).toBeTruthy();
    const opened = await page.request.get(href!);
    expect(opened.status()).toBe(200);
    expect(opened.headers()["content-type"]).toContain("image/png");
  } finally {
    // Leave the setup as other tests expect it.
    await rpc.setFloorProblemsOn({ machineCode, on: false });
    await rpc.setFloorProblemRecipients({ type: "board", emails: [], roles: [] });
    await buyerContext.close();
  }
});
