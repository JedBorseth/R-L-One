import { QUEUE_PERMISSIONS, ROLES } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  DASHBOARD_IDS,
  DASHBOARDS,
  dashboardsFor,
  pickDashboard,
  ROLE_DASHBOARD,
} from "../src/components/dashboard/views.ts";

describe("dashboards", () => {
  it("gives someone with several roles a dashboard for each, in role order", () => {
    expect(dashboardsFor({ roles: ["sales", "production"] })).toEqual(["sales", "production"]);
    expect(dashboardsFor({ roles: ["sales", "readonly"] })).toEqual(["sales", "overview"]);
  });

  it("lets admins and managers open every dashboard, starting on the overview", () => {
    expect(dashboardsFor({ roles: ["admin"] })).toEqual(DASHBOARD_IDS);
    expect(dashboardsFor({ roles: ["manager"] })[0]).toBe("overview");
  });

  it("shows an admin previewing a role exactly that role's dashboard", () => {
    expect(dashboardsFor({ roles: ["admin"], previewRole: "estimating" })).toEqual(["estimating"]);
  });

  it("falls back to the first dashboard when the one asked for isn't the user's", () => {
    expect(pickDashboard(["sales", "production"], "production")).toBe("production");
    expect(pickDashboard(["sales"], "accounts")).toBe("sales");
    expect(pickDashboard(["sales"], undefined)).toBe("sales");
  });

  it("gives every role but the driver and the outside designer a dashboard, and every queue a place", () => {
    for (const role of ROLES) {
      expect(ROLE_DASHBOARD[role] === null).toBe(role === "driver" || role === "designer");
    }
    const shown = new Set(DASHBOARD_IDS.flatMap((id) => DASHBOARDS[id].queues));
    expect([...shown].sort()).toEqual(Object.keys(QUEUE_PERMISSIONS).sort());
  });
});
