import { describe, expect, it } from "vitest";
import { emailedFile } from "../src/server/emailed-file.ts";

/** The public link to a file too big to attach (docs/email.md): nothing but the file gets out. */
describe("emailed file links", () => {
  const TOKEN = "a".repeat(43);

  it("streams the file, kept by no cache and told to no other site", async () => {
    const asked: Array<string> = [];
    const answer = await emailedFile(async (request) => {
      asked.push(new URL(request.url).pathname);
      return new Response("%PDF-ZZ", { headers: { "content-type": "application/pdf" } });
    }, TOKEN);
    expect(asked).toEqual([`/emailed-files/${TOKEN}`]);
    expect(await answer.text()).toBe("%PDF-ZZ");
    expect(answer.headers.get("content-type")).toBe("application/pdf");
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
    expect(answer.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("says one thing of any link that doesn't open, and asks nothing for a made-up one", async () => {
    let asked = 0;
    const backend = async () => {
      asked += 1;
      return new Response("Invoice 1 has expired", { status: 404 });
    };
    const expired = await emailedFile(backend, TOKEN);
    const madeUp = await emailedFile(backend, "../rpc");
    expect(asked).toBe(1);
    expect([expired.status, madeUp.status]).toEqual([404, 404]);
    expect(await expired.text()).toBe(await madeUp.text());
  });
});
