// The Dashboard's lead card ("Your Melee career so far") reads its two
// sections back out of the whole-record analysis. Nothing is reworded, and a
// section that is not in the expected shape is left for the full analysis
// instead of being shown half-parsed.

import { describe, it, expect } from "vitest";
import {
  describeProgress,
  extractCareerLead,
  leadSectionsShown,
  withoutSections,
  type ProgressRow,
} from "../src/renderer/utils/careerLead";
import { parseCoachingSections } from "../src/renderer/utils/parseCoachingSections";
import { SYSTEM_PROMPT_CAREER } from "../src/pipeline/prompt";

const analysis = [
  "## What Wins You Games",
  "- **First-Hit Machine:** You win the first hit 5,912 of 11,204 times. In your wins that climbs to 58%.",
  "- **Ledge Lockdown:** You took the stock on 212 of 498 opponent recoveries.",
  "- **Hard to Kill:** You make it back on 1,340 of 1,702 recoveries.",
  "",
  "## How Far You've Come",
  "You roll in from the ledge less: 61 of 98 early, 38 of 104 now.",
  "",
  "## The Read",
  "You are a first-hit player.",
  "",
  "## Fix This First",
  "**Pattern:** You roll in. **Why it costs you:** Punished. **Do instead:** Jump.",
  "",
  "## Practice Plan",
  "Drills.",
].join("\n");

describe("extractCareerLead", () => {
  it("POSITIVE: reads each strength's title and sentence, and the progress text, without rewording", () => {
    expect(extractCareerLead(analysis)).toEqual({
      strengths: [
        {
          title: "First-Hit Machine",
          text: "You win the first hit 5,912 of 11,204 times. In your wins that climbs to 58%.",
        },
        { title: "Ledge Lockdown", text: "You took the stock on 212 of 498 opponent recoveries." },
        { title: "Hard to Kill", text: "You make it back on 1,340 of 1,702 recoveries." },
      ],
      progress: "You roll in from the ledge less: 61 of 98 early, 38 of 104 now.",
      sectionCount: 5,
    });
  });

  it("POSITIVE: accepts the shapes models actually write for a titled bullet", () => {
    const variants = [
      "- **Ledge Lockdown**: You took the stock.",
      "* **Ledge Lockdown** — You took the stock.",
      "1. **Ledge Lockdown.** You took the stock.",
      '- **"Ledge Lockdown":** You took the stock.',
      "**Ledge Lockdown:** You took the stock.",
      "- **Ledge Lockdown:** You took\n  the stock.",
    ];
    for (const variant of variants) {
      const lead = extractCareerLead(`## What Wins You Games\n${variant}`);
      expect(lead?.strengths, variant).toEqual([{ title: "Ledge Lockdown", text: "You took the stock." }]);
    }
  });

  it("NEGATIVE: shows three strengths at most", () => {
    const five = Array.from({ length: 5 }, (_, i) => `- **Strength ${i + 1}:** Text.`).join("\n");
    expect(extractCareerLead(`## What Wins You Games\n${five}`)?.strengths).toHaveLength(3);
  });

  it("NEGATIVE: a bullet with no title, a bold sentence posing as a title, or a title with no sentence is skipped", () => {
    const text = [
      "## What Wins You Games",
      "- You win the first hit a lot.",
      "- **You win the first hit of an exchange far more often than you lose it:** yes.",
      "- **Empty Title:**",
      "- **Real One:** Kept.",
    ].join("\n");
    expect(extractCareerLead(text)?.strengths).toEqual([{ title: "Real One", text: "Kept." }]);
  });

  it("NEGATIVE: an analysis without either lead section has no lead", () => {
    expect(extractCareerLead("## The Read\nText.\n## Fix This First\n**Pattern:** x")).toBeNull();
    expect(extractCareerLead("")).toBeNull();
    expect(extractCareerLead("## What Wins You Games\n")).toBeNull();
  });

  it("NEGATIVE: what to fix never reaches the lead", () => {
    const lead = extractCareerLead(analysis)!;
    const shown = JSON.stringify(lead);
    expect(shown).not.toContain("Punished");
    expect(shown).not.toContain("You roll in.");
  });
});

describe("what the card shows and what the opened analysis keeps", () => {
  const lead = extractCareerLead(analysis);

  it("POSITIVE: with measured tiles the card shows the strengths and leaves the progress text for the analysis", () => {
    expect(leadSectionsShown(lead, 3)).toEqual(["strengths"]);
    const rest = withoutSections(analysis, leadSectionsShown(lead, 3));
    expect(parseCoachingSections(rest).map((s) => s.heading)).toEqual([
      "How Far You've Come",
      "The Read",
      "Fix This First",
      "Practice Plan",
    ]);
  });

  it("POSITIVE: with no tile the card shows the progress text too, and the analysis does not repeat it", () => {
    expect(leadSectionsShown(lead, 0)).toEqual(["strengths", "progress"]);
    const rest = withoutSections(analysis, leadSectionsShown(lead, 0));
    expect(parseCoachingSections(rest).map((s) => s.heading)).toEqual(["The Read", "Fix This First", "Practice Plan"]);
  });

  it("NEGATIVE: the sections that stay are passed through unchanged", () => {
    const rest = withoutSections(analysis, ["strengths", "progress"]);
    expect(rest).toBe(analysis.slice(analysis.indexOf("## The Read")));
    expect(withoutSections(analysis, [])).toBe(analysis);
  });

  it("NEGATIVE: strengths the card could not read stay in the analysis", () => {
    const unreadable = "## What Wins You Games\nYou are good at many things.\n\n## How Far You've Come\nBetter.";
    const parsed = extractCareerLead(unreadable);
    expect(parsed?.strengths).toEqual([]);
    expect(leadSectionsShown(parsed, 2)).toEqual([]);
    expect(leadSectionsShown(null, 0)).toEqual([]);
  });
});

describe("the two headings are the ones the career prompt asks for", () => {
  it("POSITIVE: both lead headings are in the prompt, first, and classified as their own section types", () => {
    const wins = SYSTEM_PROMPT_CAREER.indexOf("## What Wins You Games");
    const far = SYSTEM_PROMPT_CAREER.indexOf("## How Far You've Come");
    const read = SYSTEM_PROMPT_CAREER.indexOf("## The Read");
    const fix = SYSTEM_PROMPT_CAREER.indexOf("## Fix This First");
    expect(wins).toBeGreaterThan(-1);
    expect(far).toBeGreaterThan(wins);
    expect(read).toBeGreaterThan(far);
    expect(fix).toBeGreaterThan(read);
    expect(parseCoachingSections("## What Wins You Games\na\n## How Far You've Come\nb").map((s) => s.type)).toEqual([
      "strengths",
      "progress",
    ]);
  });

  it("POSITIVE: the prompt asks for the bullet shape the card reads", () => {
    expect(SYSTEM_PROMPT_CAREER).toContain("- **Short Title:** one or two sentences.");
    expect(SYSTEM_PROMPT_CAREER).toContain("never the name of a technique the data does not establish");
    expect(SYSTEM_PROMPT_CAREER).toContain("Only real improvements");
  });

  it("NEGATIVE: other headings are not mistaken for the lead sections", () => {
    const types = parseCoachingSections("## The Read\na\n## Keep Doing\nb\n## Fix This First\nc").map((s) => s.type);
    expect(types).toEqual(["read", "keep", "fix-first"]);
  });
});

describe("describeProgress", () => {
  const rate: ProgressRow = {
    label: "neutral win rate",
    unit: "pct",
    better: "higher",
    early: 0.441,
    recent: 0.5229,
    earlyCounts: [512, 1161],
    recentCounts: [640, 1224],
    countLabels: ["neutral exchanges won", "neutral exchanges"],
  };
  const ratio: ProgressRow = {
    label: "openings per kill",
    unit: "num",
    better: "lower",
    early: 7.5455,
    recent: 5.875,
    earlyCounts: [498, 66],
    recentCounts: [611, 104],
    countLabels: ["openings", "kills"],
  };

  it("POSITIVE: a rate reads as percentages with the points gained and the totals behind both", () => {
    expect(describeProgress(rate)).toEqual({
      label: "Neutral win rate",
      then: "44.1%",
      now: "52.3%",
      change: "▲ 8.2 points",
      counts: "512 of 1,161 → 640 of 1,224 neutral exchanges",
      thenAt: 44.1,
      nowAt: 52.3,
    });
  });

  it("POSITIVE: a number where fewer is better says so, and the change matches the two printed values", () => {
    const tile = describeProgress(ratio);
    expect(tile).toMatchObject({
      then: "7.5",
      now: "5.9",
      change: "▼ 1.6 (fewer is better)",
      counts: "498 openings / 66 kills → 611 / 104",
    });
    expect(tile.thenAt).toBeGreaterThan(tile.nowAt);
    expect(tile.thenAt).toBeLessThanOrEqual(100);
  });

  it("NEGATIVE: one point is singular, and the track positions stay on the track", () => {
    expect(describeProgress({ ...rate, early: 0.5, recent: 0.51 }).change).toBe("▲ 1.0 point");
    const edge = describeProgress({ ...rate, early: 0, recent: 1 });
    expect([edge.thenAt, edge.nowAt]).toEqual([0, 100]);
  });
});
