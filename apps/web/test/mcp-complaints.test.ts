import { describe, expect, it } from "vitest";
import { as, callTool, newCustomer, refused, toolJson } from "./support/mcp.ts";

const sales = as("sales");
const aReason = async () =>
  (await toolJson(sales, "listReferenceCodes", { kind: "complaint_reason" }))[0].code;

describe("a complaint that came by email", () => {
  it("goes from the sender's address to a complaint with the email and a comment on it", async () => {
    const code = await newCustomer();
    const domain = `${code.toLowerCase()}.example`;
    await toolJson(sales, "createContact", {
      customerCode: code,
      surname: "ZZ Buyer",
      email: `buyer@${domain}`,
    });

    // Somebody else at the same company wrote: the domain is enough to find the customer.
    const found = await toolJson(sales, "globalSearch", { query: domain });
    expect(JSON.stringify(found)).toContain(code);

    const complaint = await toolJson(sales, "createComplaint", {
      customerCode: code,
      reasonCode: await aReason(),
      notes: "ZZ 200 boxes crushed on arrival. Wants them replaced.",
    });
    const record = { kind: "complaint", key: String(complaint.complaintNo) };

    const email = `From: orders@${domain}\nSubject: ZZ crushed boxes\n\n200 of them, déjà vu.`;
    const file = await toolJson(sales, "addFile", {
      ...record,
      fileName: "ZZ crushed boxes.txt",
      text: email,
    });
    await toolJson(sales, "addComment", { ...record, body: "ZZ calling them", mentions: [] });

    const files = await toolJson(sales, "listAttachments", record);
    expect(files).toEqual([expect.objectContaining({ id: file.id, uploadedBy: "ZZ MCP" })]);
    expect((await callTool(sales, "readFile", { id: file.id })).text).toContain(email);
    const comments = await toolJson(sales, "listComments", record);
    expect(comments).toEqual([expect.objectContaining({ body: "ZZ calling them" })]);

    const history = await toolJson(sales, "listRecordHistory", record);
    // The file is sent over plain HTTP, not RPC, and still says who and how.
    const added = { action: "insert", actorName: "ZZ MCP", viaAi: true };
    expect(history.entries).toEqual([
      expect.objectContaining({ ...added, table: "comments" }),
      expect.objectContaining({ ...added, table: "attachments", label: "ZZ crushed boxes.txt" }),
      expect.objectContaining({ ...added, table: "complaints" }),
    ]);

    const { rows } = await toolJson(sales, "listComplaints", { customerCode: code });
    expect(rows).toEqual([expect.objectContaining({ complaintNo: complaint.complaintNo })]);
  });

  it("is refused to staff whose roles don't take orders, and so is its file", async () => {
    const code = await newCustomer();
    const args = { customerCode: code, reasonCode: await aReason() };
    const { complaintNo } = await toolJson(sales, "createComplaint", args);

    const floor = as("shopfloor");
    await refused(floor, "createComplaint", args, '"orders.edit"');

    // The shop floor is offered addFile, for photos on jobs: the record's own rule still holds.
    const record = { kind: "complaint", key: String(complaintNo) };
    const file = { ...record, fileName: "ZZ.txt" };
    await refused(floor, "addFile", { ...file, text: "ZZ" }, "Forbidden");
    await refused(floor, "createUploadLink", file, "Forbidden");
    expect(await toolJson(sales, "listAttachments", record)).toEqual([]);
  });
});
