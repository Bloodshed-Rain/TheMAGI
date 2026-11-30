import { parseCoachingSections } from "./parseCoachingSections";

/**
 * The Dashboard's lead card shows one section of the whole-record analysis:
 * "Fix This First". The career prompt (SYSTEM_PROMPT_CAREER) writes it as
 * **Pattern:** / **Why it costs you:** / **Do instead:**. This reads those
 * three parts back out of the text without rewording any of them.
 */
export interface FixFirstSummary {
  /** The first sentence of the pattern, with markdown emphasis removed. */
  title: string;
  /** The rest of the pattern, as markdown. Empty when the pattern is one sentence. */
  pattern: string;
  /** "Why it costs you", as markdown. Empty when the analysis did not include it. */
  cost: string;
  /** "Do instead", as markdown. Empty when the analysis did not include it. */
  instead: string;
  /** Sections in the analysis besides this one. */
  otherSections: number;
}

const FIELD_LABELS = [
  { key: "pattern", pattern: /pattern/i },
  { key: "cost", pattern: /why\s+it\s+costs?\s+you/i },
  { key: "instead", pattern: /do\s+instead/i },
] as const;

type FieldKey = (typeof FIELD_LABELS)[number]["key"];

/** Matches a bold field label with its colon inside or outside the asterisks. */
const FIELD_MARKER = /\*\*\s*(pattern|why\s+it\s+costs?\s+you|do\s+instead)\s*:?\s*\*\*\s*:?/gi;

function tidy(value: string): string {
  return value
    .replace(/^[\s/|·—–-]+/, "")
    .replace(/[\s/|—–-]+$/, "")
    .replace(/\n\s*[-*]\s*$/, "")
    .trim();
}

function stripEmphasis(value: string): string {
  return value.replace(/\*\*|__|`/g, "").replace(/\*(\S(?:[^*]*\S)?)\*/g, "$1");
}

/** Split after the first sentence. A period inside a number ("53.6%") is not a sentence end. */
function splitFirstSentence(value: string): [string, string] {
  const match = /[.!?](?=\s+["“(]?[A-Z0-9])/.exec(value);
  if (!match) return [value, ""];
  const end = match.index + 1;
  return [value.slice(0, end), value.slice(end).trim()];
}

export function extractFixFirst(text: string): FixFirstSummary | null {
  const sections = parseCoachingSections(text);
  const section = sections.find((s) => s.type === "fix-first");
  if (!section) return null;

  const fields: Record<FieldKey, string> = { pattern: "", cost: "", instead: "" };
  const markers = [...section.content.matchAll(FIELD_MARKER)];
  markers.forEach((marker, i) => {
    const label = marker[1]!;
    const field = FIELD_LABELS.find((f) => f.pattern.test(label));
    if (!field) return;
    const start = marker.index! + marker[0].length;
    const end = i + 1 < markers.length ? markers[i + 1]!.index! : section.content.length;
    fields[field.key] = tidy(section.content.slice(start, end));
  });

  // Without a labelled pattern the section is free text: its first sentence leads.
  const lead = fields.pattern || tidy(section.content);
  if (!lead) return null;
  const [first, rest] = splitFirstSentence(lead);
  const title = stripEmphasis(first).replace(/\s+/g, " ").trim();
  if (!title) return null;

  return {
    title,
    pattern: rest,
    cost: fields.cost,
    instead: fields.instead,
    otherSections: sections.length - 1,
  };
}
