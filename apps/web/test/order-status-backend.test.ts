import { STAFF_USER_HEADER } from "@rl-one/domain";
import { describe, expect, it, vi } from "vitest";
import type { BackendFetch } from "../src/server/mcp/backend.ts";
import { countOrderStatusView, readOrderStatus } from "../src/server/order-status-backend.ts";

const token = "Z".repeat(43);
const view = {
  scope: "order",
  orders: [
    {
      orderNo: 900001,
      customerPo: "ZZ-PO-1",
      orderDate: "2033-02-01",
      status: "open",
      lines: [
        {
          lineNo: 1,
          description: "ZZ carton",
          customerPartNo: "ZZ-PART-1",
          quantity: 1000,
          despatchedQty: 400,
          progress: "part_shipped",
          eta: "2033-03-04",
          callOffs: [],
          shipments: [
            {
              despatchNo: 900002,
              date: "2033-02-20",
              quantity: 400,
              deliveredOn: "2033-02-21",
              receivedBy: "ZZ Receiver",
              hasProof: true,
              carrier: "ZZ Freight",
              proNumber: "ZZ-PRO-1",
            },
          ],
        },
      ],
    },
  ],
  requests: false,
  asOf: "2033-02-21",
};

/** A backend that answers every call with `exit`, keeping the calls it got. */
const answering = (exit: object) => {
  const calls: Array<{ request: Request; body: string }> = [];
  const backend: BackendFetch = async (request) => {
    const body = await request.clone().text();
    calls.push({ request, body });
    const message = [JSON.parse(body)].flat()[0] as { id: string };
    return Response.json([{ _tag: "Exit", requestId: message.id, exit }]);
  };
  return { backend, calls };
};

describe("the order-status page's read", () => {
  it("gives the backend's view as plain JSON, asking as nobody", async () => {
    const { backend, calls } = answering({ _tag: "Success", value: view });
    const page = await readOrderStatus(backend, token, "4 seconds");
    expect(page).toEqual({ state: "open", view });
    if (page.state === "open") {
      expect(Object.getPrototypeOf(page.view.orders[0])).toBe(Object.prototype);
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]!.request.headers.get(STAFF_USER_HEADER)).toBeNull();
    // The token is in the body, never in an address.
    expect(calls[0]!.request.url).not.toContain(token);
    expect(calls[0]!.body).toContain(token);
  });

  it("says a token opens nothing", async () => {
    const { backend } = answering({
      _tag: "Failure",
      cause: [{ _tag: "Fail", error: { _tag: "StatusLinkInvalid" } }],
    });
    expect(await readOrderStatus(backend, token, "4 seconds")).toEqual({ state: "invalid" });
  });

  it("says so when the backend is down, broken or too slow, and never logs the token", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const backends: ReadonlyArray<BackendFetch> = [
      () => Promise.reject(new Error("down")),
      async () => new Response("broken", { status: 500 }),
      answering({ _tag: "Failure", cause: [{ _tag: "Die", defect: "boom" }] }).backend,
      () => new Promise(() => {}),
    ];
    for (const backend of backends) {
      expect(await readOrderStatus(backend, token, "50 millis")).toEqual({ state: "unavailable" });
    }
    expect(logged).toHaveBeenCalledTimes(backends.length);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(token);
    logged.mockRestore();
  });

  it("never fails when a view can't be counted", async () => {
    await expect(
      countOrderStatusView(() => Promise.reject(new Error("down")), token),
    ).resolves.toBeUndefined();
  });
});
