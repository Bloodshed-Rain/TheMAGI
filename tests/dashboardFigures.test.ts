import { describe, it, expect } from "vitest";
import { DASHBOARD_FORM_WINDOW, compareWindows, describeChange } from "../src/renderer/dashboardFigures";
import { extractFixFirst } from "../src/renderer/utils/careerFixFirst";

const fill = (n: number, value: number) => Array.from({ length: n }, () => value);

describe("compareWindows", () => {
  it("averages the newest window and the full window before it", () => {
    const values = [...fill(20, 0.5), ...fill(20, 0.4)];
    const result = compareWindows(values);
    expect(result.current).toBeCloseTo(0.5);
    expect(result.previous).toBeCloseTo(0.4);
    expect(result.series).toHaveLength(DASHBOARD_FORM_WINDOW);
  });

  it("returns the newest window oldest first for the sparkline", () => {
    const result = compareWindows([0.3, 0.2, 0.1], 3);
    expect(result.series).toEqual([0.1, 0.2, 0.3]);
  });

  it("does not compare against a partial earlier window", () => {
    const result = compareWindows([...fill(20, 0.5), ...fill(19, 0.1)]);
    expect(result.current).toBeCloseTo(0.5);
    expect(result.previous).toBeNull();
  });

  it("leaves a game without the figure out of the mean instead of counting it as zero", () => {
    const result = compareWindows([0.6, null, undefined, 0.4], 4);
    expect(result.current).toBeCloseTo(0.5);
    expect(result.series).toEqual([0.4, 0.6]);
  });

  it("has no current figure when no game in the window has one", () => {
    expect(compareWindows([null, null], 2).current).toBeNull();
    expect(compareWindows([]).current).toBeNull();
  });
});

describe("describeChange", () => {
  it("reports a rate change in percentage points", () => {
    expect(describeChange({ current: 0.446, previous: 0.484 }, "rate")).toEqual({
      label: "▼ Down 3.8 points",
      tone: "bad",
    });
    expect(describeChange({ current: 0.49, previous: 0.383 }, "rate")).toEqual({
      label: "▲ Up 10.7 points",
      tone: "good",
    });
  });

  it("reports a plain number change without a unit", () => {
    expect(describeChange({ current: 17.8, previous: 20.3 }, "number")).toEqual({ label: "▼ Down 2.5", tone: "bad" });
  });

  it("calls a change that prints as 0.0 level, in either direction", () => {
    expect(describeChange({ current: 0.4504, previous: 0.45 }, "rate").label).toBe("Level with the 20 before");
    expect(describeChange({ current: 0.4496, previous: 0.45 }, "rate").tone).toBe("neutral");
  });

  it("uses the singular for exactly one point", () => {
    expect(describeChange({ current: 0.51, previous: 0.5 }, "rate").label).toBe("▲ Up 1.0 point");
  });

  it("says so when there is no earlier window or no figure", () => {
    expect(describeChange({ current: 0.5, previous: null }, "rate")).toEqual({
      label: "No earlier 20 games to compare",
      tone: "neutral",
    });
    expect(describeChange({ current: null, previous: 0.5 }, "rate").label).toBe("Not measured in these games");
  });
});

describe("extractFixFirst", () => {
  const analysis = [
    "## The Read",
    "You win when you get the first hit.",
    "",
    "## Only the Full Record Shows",
    "A habit that persists.",
    "",
    "## Fix This First",
    "**Pattern:** You roll in from the ledge 212 of 304 times. It holds in every matchup with 10 or more games.",
    "**Why it costs you:** 131 of those 212 rolls were punished, and 53.6% of them against Fox.",
    "**Do instead:** Ledgedash or getup attack when they wait at roll distance.",
    "",
    "## Keep Doing",
    "Edgeguards.",
  ].join("\n");

  it("reads the three labelled parts without rewording them", () => {
    const summary = extractFixFirst(analysis);
    expect(summary).toEqual({
      title: "You roll in from the ledge 212 of 304 times.",
      pattern: "It holds in every matchup with 10 or more games.",
      cost: "131 of those 212 rolls were punished, and 53.6% of them against Fox.",
      instead: "Ledgedash or getup attack when they wait at roll distance.",
      otherSections: 3,
    });
  });

  it("does not end the title at a decimal point", () => {
    const summary = extractFixFirst("## Fix This First\n**Pattern:** You convert 43.5% of openings. That is low.");
    expect(summary?.title).toBe("You convert 43.5% of openings.");
    expect(summary?.pattern).toBe("That is low.");
  });

  it("accepts the colon outside the bold markers and the parts on one line", () => {
    const summary = extractFixFirst(
      "## Fix This First\n**Pattern**: Rolls in. / **Why it costs you**: Punished. / **Do instead**: Jump.",
    );
    expect(summary).toMatchObject({ title: "Rolls in.", cost: "Punished.", instead: "Jump." });
  });

  it("leads with the first sentence when the section has no labels", () => {
    const summary = extractFixFirst("## Fix This First\nYou roll in too often. Stop it.");
    expect(summary).toMatchObject({ title: "You roll in too often.", pattern: "Stop it.", cost: "", instead: "" });
  });

  it("returns null when the analysis has no Fix This First section", () => {
    expect(extractFixFirst("## The Read\nNothing to fix.")).toBeNull();
    expect(extractFixFirst("")).toBeNull();
    expect(extractFixFirst("## Fix This First\n")).toBeNull();
  });
});
