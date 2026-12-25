import { describe, expect, it } from "vitest";
import ci from "../../../.github/workflows/ci.yml?raw";
import deploy from "../../../.github/workflows/deploy.yml?raw";

/** The jobs of a workflow file, by id, each with its own lines. */
const jobsOf = (workflow: string) =>
  new Map(
    workflow
      .replaceAll("\r\n", "\n")
      .split(/^jobs:\n/m)[1]
      ?.split(/^(?= {2}[\w-]+:$)/m)
      .flatMap((job): Array<[string, string]> => {
        const id = /^ {2}([\w-]+):$/m.exec(job)?.[1];
        return id ? [[id, job]] : [];
      }),
  );

/**
 * Anyone can download a public repository's artifacts, and GitHub masks secrets in logs only. So
 * a job that signs in to a deployed site must not upload what its browser tests recorded.
 */
describe.each([
  ["ci.yml", ci],
  ["deploy.yml", deploy],
])("%s", (_, workflow) => {
  const signingIn = [...jobsOf(workflow)].filter(([, job]) => job.includes("TEST_SIGN_IN_SECRET"));

  it("uploads nothing from a job that holds the test sign-in secret", () => {
    expect(signingIn.length).toBeGreaterThan(0);
    expect(
      signingIn.filter(([, job]) => job.includes("upload-artifact")).map(([id]) => id),
    ).toEqual([]);
  });
});
