import { parseCoachingSections, type SectionType } from "./parseCoachingSections";

/**
 * The Dashboard's lead card opens with the two sections the whole-record
 * analysis leads with (SYSTEM_PROMPT_CAREER): "What Wins You Games", written
 * as one bullet per strength with a bold title, and "How Far You've Come".
 * This reads them back out of the text without rewording anything. The card
 * shows the strengths, and the progress text only when it has no measured
 * "then → now" tiles to show instead (leadSectionsShown). The rest of the
 * analysis, including what to fix, opens from the card.
 */
export interface CareerStrength {
  /** The bullet's bold title, with markdown emphasis and its trailing colon removed. */
  title: string;
  /** The sentences after the title, as markdown. */
  text: string;
}

export interface CareerLead {
  strengths: CareerStrength[];
  /** "How Far You've Come", as markdown. Empty when the analysis has no such section. */
  progress: string;
  /** Sections in the whole analysis. */
  sectionCount: number;
}

/** Most strengths the card shows; the prompt asks for two or three. */
export const CAREER_LEAD_MAX_STRENGTHS = 3;
/** A longer "title" is a sentence the model put in bold, not a title. */
const TITLE_MAX_LENGTH = 48;

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;
/** A bold lead, then any separator the model put between the title and the sentence. */
const BOLD_LEAD = /^\*\*\s*(.+?)\s*\*\*\s*[:.—–-]?\s*([\s\S]*)$/;

function stripEmphasis(value: string): string {
  return value.replace(/\*\*|__|`/g, "").replace(/\*(\S(?:[^*]*\S)?)\*/g, "$1");
}

/** One entry per bullet; a line that is not a bullet continues the entry above it. */
function splitItems(content: string): string[] {
  const lines = content.split("\n");
  if (!lines.some((line) => BULLET.test(line))) {
    // No list: each paragraph is an entry.
    return content
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
      .filter(Boolean);
  }
  const items: string[] = [];
  for (const line of lines) {
    if (BULLET.test(line)) items.push(line.replace(BULLET, "").trim());
    else if (line.trim() && items.length > 0) items[items.length - 1] += ` ${line.trim()}`;
  }
  return items;
}

function parseStrength(item: string): CareerStrength | null {
  const match = BOLD_LEAD.exec(item);
  if (!match) return null;
  const title = stripEmphasis(match[1]!)
    .replace(/[:.]\s*$/, "")
    .replace(/^["“']|["”']$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const text = match[2]!.trim();
  if (!title || title.length > TITLE_MAX_LENGTH || !text) return null;
  return { title, text };
}

/** Null when the analysis has neither lead section (an older or off-format analysis). */
export function extractCareerLead(text: string): CareerLead | null {
  const sections = parseCoachingSections(text);
  const strengthSection = sections.find((s) => s.type === "strengths");
  const progressSection = sections.find((s) => s.type === "progress");
  if (!strengthSection && !progressSection) return null;

  const strengths = strengthSection
    ? splitItems(strengthSection.content)
        .map(parseStrength)
        .filter((s): s is CareerStrength => s != null)
        .slice(0, CAREER_LEAD_MAX_STRENGTHS)
    : [];
  const progress = progressSection?.content.trim() ?? "";
  if (strengths.length === 0 && !progress) return null;

  return { strengths, progress, sectionCount: sections.length };
}

/**
 * Which sections of the analysis the card itself shows, given how many
 * measured "then → now" tiles it has. The strengths always; the progress text
 * only when there is no tile, so the card never carries both.
 */
export function leadSectionsShown(lead: CareerLead | null, tileCount: number): SectionType[] {
  if (!lead) return [];
  const shown: SectionType[] = [];
  if (lead.strengths.length > 0) shown.push("strengths");
  if (lead.progress && tileCount === 0) shown.push("progress");
  return shown;
}

/**
 * The analysis without the given sections, for the panel the card opens: what
 * the card already shows is not repeated there. Everything else is passed
 * through untouched.
 */
export function withoutSections(text: string, types: SectionType[]): string {
  if (types.length === 0) return text;
  return text
    .split(/^(?=##(?!#)\s)/m)
    .filter((part) => {
      if (!/^##(?!#)\s/.test(part)) return true;
      const type = parseCoachingSections(part)[0]?.type;
      return type == null || !types.includes(type);
    })
    .join("");
}

/** The slice of a drift row (careerAnalysis.CareerDriftRow) the card's "then → now" tile reads. */
export interface ProgressRow {
  label: string;
  unit: "pct" | "num";
  better: "higher" | "lower";
  early: number;
  recent: number;
  earlyCounts: [number, number];
  recentCounts: [number, number];
  countLabels: [string, string];
}

export interface ProgressTile {
  label: string;
  then: string;
  now: string;
  /** "▲ 8.2 points", "▼ 1.8 (fewer is better)". */
  change: string;
  /** "512 of 1,161 → 640 of 1,224 neutral exchanges"; for a plain ratio "498 openings / 66 kills → 611 / 104". */
  counts: string;
  /** Where the two values sit on the tile's track, 0–100. */
  thenAt: number;
  nowAt: number;
}

const count = (n: number) => Math.round(n).toLocaleString("en-US");
const clampPercent = (value: number) => Math.min(100, Math.max(0, Math.round(value * 10) / 10));

/**
 * A drift row as the text and positions of one tile. Rates sit on a 0–100%
 * track; plain numbers on a track from 0 to a little past the larger one.
 */
export function describeProgress(row: ProgressRow): ProgressTile {
  const rate = row.unit === "pct";
  const fmt = (v: number) => (rate ? `${(v * 100).toFixed(1)}%` : v.toFixed(1));
  // The change is taken from the two printed values, so "7.5 → 5.9" never reads "1.7".
  const printed = (v: number) => Math.round((rate ? v * 100 : v) * 10) / 10;
  const amount = Math.abs(printed(row.recent) - printed(row.early)).toFixed(1);
  const arrow = row.recent >= row.early ? "▲" : "▼";
  const unit = rate ? (amount === "1.0" ? " point" : " points") : "";
  const note = row.better === "lower" ? " (fewer is better)" : "";
  const scale = rate ? 1 : Math.max(row.early, row.recent) * 1.15 || 1;
  const counts = rate
    ? `${count(row.earlyCounts[0])} of ${count(row.earlyCounts[1])} → ${count(row.recentCounts[0])} of ${count(row.recentCounts[1])} ${row.countLabels[1]}`
    : `${count(row.earlyCounts[0])} ${row.countLabels[0]} / ${count(row.earlyCounts[1])} ${row.countLabels[1]} → ${count(row.recentCounts[0])} / ${count(row.recentCounts[1])}`;
  return {
    label: row.label.charAt(0).toUpperCase() + row.label.slice(1),
    then: fmt(row.early),
    now: fmt(row.recent),
    change: `${arrow} ${amount}${unit}${note}`,
    counts,
    thenAt: clampPercent((row.early / scale) * 100),
    nowAt: clampPercent((row.recent / scale) * 100),
  };
}
