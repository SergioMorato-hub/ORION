import { describe, expect, it } from "vitest";
import { DEFAULT_DASHBOARD_LAYOUT, dashboardLayoutSchema } from "./users.schemas.js";

describe("dashboardLayoutSchema", () => {
  it("accepts the complete default dashboard layout", () => {
    expect(dashboardLayoutSchema.parse(DEFAULT_DASHBOARD_LAYOUT)).toEqual(DEFAULT_DASHBOARD_LAYOUT);
  });

  it("rejects missing, duplicated, or unsupported widgets", () => {
    expect(dashboardLayoutSchema.safeParse({
      ...DEFAULT_DASHBOARD_LAYOUT,
      order: DEFAULT_DASHBOARD_LAYOUT.order.slice(1),
    }).success).toBe(false);
    expect(dashboardLayoutSchema.safeParse({
      ...DEFAULT_DASHBOARD_LAYOUT,
      order: [...DEFAULT_DASHBOARD_LAYOUT.order.slice(1), "habits"],
    }).success).toBe(false);
    expect(dashboardLayoutSchema.safeParse({
      ...DEFAULT_DASHBOARD_LAYOUT,
      order: [...DEFAULT_DASHBOARD_LAYOUT.order.slice(1), "unknown"],
    }).success).toBe(false);
  });

  it("rejects unsupported sizes and fields", () => {
    expect(dashboardLayoutSchema.safeParse({
      ...DEFAULT_DASHBOARD_LAYOUT,
      sizes: { ...DEFAULT_DASHBOARD_LAYOUT.sizes, habits: "huge" },
    }).success).toBe(false);
    expect(dashboardLayoutSchema.safeParse({
      ...DEFAULT_DASHBOARD_LAYOUT,
      unexpected: true,
    }).success).toBe(false);
  });
});
