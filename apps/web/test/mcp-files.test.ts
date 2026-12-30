import { describe, expect, it } from "vitest";
import {
  answerFileLink,
  FILE_LINK_MINUTES,
  FILE_LINK_PATH,
  type FileLinkClaims,
  signFileLink,
} from "../src/server/mcp/file-links.ts";
import {
  backend,
  callTool,
  handlerAs,
  pool,
  rpc,
  staff,
  TEST_SECRET,
  toolJson,
  zz,
} from "./support/mcp.ts";
import { makeTestAuth, signInStaff } from "./support/oauth.ts";

const customer = async () => {
  const code = zz();
  await pool.query("INSERT INTO customers (code, name) VALUES ($1, 'ZZ MCP Customer')", [code]);
  return code;
};

/** Uses a file link the way curl does. */
const use = (url: string, init?: RequestInit) =>
  answerFileLink(new Request(url, init), url.slice(url.lastIndexOf("/") + 1), {
    secret: TEST_SECRET,
    pool,
    admins: [],
    backend,
  });

const pdf = new TextEncoder().encode("%PDF-1.4 ZZ drawing");
const send = (url: string) =>
  use(url, {
    method: "POST",
    body: pdf,
    headers: { "content-length": String(pdf.byteLength) },
  });

/** A made-up member of staff who really has a sales role, and a connection as them. */
const salesperson = async () => {
  const email = `zz-mcp-files-${zz().toLowerCase()}@rlpackaging.ca`;
  const { userId } = await signInStaff(makeTestAuth(pool), pool, email, ["sales"]);
  const handler = handlerAs(() => {
    const auth = staff(["sales"]);
    return auth.ok ? { ...auth, user: { ...auth.user, id: userId, email } } : auth;
  });
  return { userId, handler };
};

describe("file links", () => {
  it("upload a file as the person, then download it", async () => {
    const { handler } = await salesperson();
    const code = await customer();
    const record = { kind: "customer", key: code };
    const link = await toolJson(handler, "createUploadLink", {
      ...record,
      fileName: "ZZ drawing.pdf",
      note: "ZZ from their email",
    });
    expect(link.url).toContain(`http://localhost${FILE_LINK_PATH}/`);
    // The link says which record: nothing else on the address changes that.
    const sent = await send(link.url);
    expect(sent.status, await sent.clone().text()).toBe(201);
    const [file] = await toolJson(handler, "listAttachments", record);
    expect(file).toMatchObject({ fileName: "ZZ drawing.pdf", note: "ZZ from their email" });

    const history = await toolJson(handler, "listRecordHistory", record);
    expect(history.entries[0]).toMatchObject({ label: "ZZ drawing.pdf", viaAi: true });

    const opened = await toolJson(handler, "readFile", { id: file.id });
    const downloaded = await use(opened.downloadUrl);
    expect(downloaded.headers.get("cache-control")).toContain("no-store");
    expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(pdf);

    // Each link does its one thing.
    expect((await send(opened.downloadUrl)).status).toBe(405);
    expect((await use(link.url)).status).toBe(405);
  });

  it("stop when they run out, are changed, or the person loses the role", async () => {
    const { userId } = await salesperson();
    const key = await customer();
    const claims: FileLinkClaims = { upload: { kind: "customer", key, fileName: "ZZ.pdf" } };
    const link = async (secret: string, now?: number) =>
      `http://localhost${FILE_LINK_PATH}/${await signFileLink(secret, userId, claims, now)}`;

    const old = Date.now() - (FILE_LINK_MINUTES + 1) * 60_000;
    expect((await send(await link(TEST_SECRET, old))).status).toBe(404);
    expect((await send(await link("zz-another-secret"))).status).toBe(404);

    // Somebody edits the record inside a good link, keeping its signature.
    const [payload, signature] = (await link(TEST_SECRET)).split("/").at(-1)!.split(".");
    const other = Buffer.from(payload!, "base64url")
      .toString()
      .replace(key, await customer());
    const forged = `${Buffer.from(other).toString("base64url")}.${signature}`;
    expect((await send(`http://localhost${FILE_LINK_PATH}/${forged}`)).status).toBe(404);

    const good = await link(TEST_SECRET);
    await pool.query("DELETE FROM staff_roles WHERE user_id = $1", [userId]);
    expect((await send(good)).status).toBe(403);
    const { rows } = await pool.query("SELECT 1 FROM attachments WHERE customer_code = $1", [key]);
    expect(rows).toEqual([]);
  });
});

describe("the file tools", () => {
  const sales = handlerAs(() => staff(["sales"]));

  it("show Claude a picture", async () => {
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const { id } = await toolJson(sales, "addFile", {
      kind: "customer",
      key: await customer(),
      fileName: "ZZ damage.png",
      base64: png,
    });
    const { result } = await rpc(sales, "tools/call", { name: "readFile", arguments: { id } });
    expect(result?.content).toEqual([
      { type: "text", text: "ZZ damage.png" },
      { type: "image", data: png, mimeType: "image/png" },
    ]);
  });

  it("say why a file is refused", async () => {
    const record = { kind: "customer", key: await customer() };
    const program = await callTool(sales, "addFile", { ...record, fileName: "ZZ.exe", text: "ZZ" });
    expect(program).toEqual({ isError: true, text: expect.stringMatching(/^ValidationFailed: ./) });
    const nobody = { ...record, key: zz(), fileName: "ZZ.txt" };
    expect((await callTool(sales, "createUploadLink", nobody)).text).toContain("NotFound");
  });
});
