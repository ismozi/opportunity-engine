import { describe, expect, it } from "vitest";
import { TabMemory } from "../lib/tab-memory";

describe("tab navigation memory", () => {
  it("returns to the last filter/view/idea without details replacing their tab", () => {
    const tabs = new TabMemory();
    expect(tabs.href("/jobs")).toBe("/jobs");
    tabs.remember("/jobs", "filter=failed", 420);
    tabs.remember("/jobs/27", "", 10);
    tabs.remember("/pipeline", "view=table", 160);
    tabs.remember("/reels", "at=19", 0);
    expect(tabs.href("/jobs")).toBe("/jobs?filter=failed");
    expect(tabs.href("/pipeline")).toBe("/pipeline?view=table");
    expect(tabs.href("/reels")).toBe("/reels?at=19");
    expect(tabs.scroll("/jobs", "filter=failed")).toBe(420);
  });

  it("starts a changed filter at the top and never carries positions between tabs", () => {
    const tabs = new TabMemory();
    tabs.remember("/jobs", "filter=failed", 420);
    expect(tabs.scroll("/jobs", "filter=running")).toBe(0);
    expect(tabs.scroll("/pitches", "")).toBe(0);
    tabs.remember("/jobs", "", -10);
    expect(tabs.href("/jobs")).toBe("/jobs");
    expect(tabs.scroll("/jobs", "")).toBe(0);
  });
});
