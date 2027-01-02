import { type APIRequestContext, expect, type Page } from "@playwright/test";

/** The shop floor's tablet, `/floor?machine=…`. */

/** The machine's jobs for today, and any left from earlier days. */
export const toRun = (page: Page) => page.getByRole("region", { name: "To run now" });

/** The clock that runs on the machine, with its buttons. */
export const runningTimer = (page: Page) => page.getByRole("region", { name: "Running timer" });

/** Presses a job in the list of jobs to run, and returns what opens. */
export async function openOnTablet(page: Page, woNo: number) {
  await toRun(page)
    .getByRole("button")
    .filter({ hasText: String(woNo) })
    .first()
    .click();
  const job = page.getByRole("article", { name: `Job ${woNo}` });
  await expect(job).toBeVisible();
  return job;
}

/** Puts a CAD on an item's documents, as a file called `fileName`. */
export async function attachCad(request: APIRequestContext, specNo: string, fileName: string) {
  const upload = await request.post(
    `/files/attachments?kind=spec&key=${specNo}&fileName=${fileName}`,
    {
      data: Buffer.from("%PDF-1.4\n% ZZ test CAD\n"),
      headers: { "content-type": "application/pdf" },
    },
  );
  expect(upload.status(), await upload.text()).toBeLessThan(300);
}
