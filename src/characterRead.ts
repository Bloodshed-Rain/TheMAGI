// "The read" on a character page: the shape SYSTEM_PROMPT_CHARACTER_BLURB asks
// the model for, and the parser that reads it back. Shared by the main process
// (cache scope) and the renderer (rendering), so both agree on one format.

/** coaching_analyses.scope for stored reads. Bump the suffix when the format below changes. */
export const CHARACTER_READ_CACHE_SCOPE = "character-read-v3";

/** The character page's sections, in page order. `id` is what the model writes in [brackets]. */
export const CHARACTER_SECTIONS = [
  { id: "neutral", title: "Neutral", linkLabel: "See neutral" },
  { id: "punish", title: "Punish", linkLabel: "See punish" },
  { id: "pressure", title: "Under pressure", linkLabel: "See under pressure" },
  { id: "offstage", title: "Off stage", linkLabel: "See off stage" },
  { id: "deaths", title: "Stocks lost", linkLabel: "See stocks lost" },
  { id: "matchups", title: "Stages and matchups", linkLabel: "See stages and matchups" },
] as const;

export type CharacterSectionId = (typeof CHARACTER_SECTIONS)[number]["id"];

export interface CharacterReadPoint {
  text: string;
  /** The page section the point is about; null when the model named none or one that does not exist. */
  section: CharacterSectionId | null;
}

export interface CharacterRead {
  /** The opening sentences. */
  read: string;
  fixFirst: CharacterReadPoint | null;
  alsoFix: CharacterReadPoint | null;
  keepDoing: CharacterReadPoint | null;
}

const LABELS = [
  { key: "read", pattern: "READ" },
  { key: "fixFirst", pattern: "FIX\\s+FIRST" },
  { key: "alsoFix", pattern: "ALSO\\s+FIX" },
  { key: "keepDoing", pattern: "KEEP\\s+DOING" },
] as const;

type LabelKey = (typeof LABELS)[number]["key"];

/** A label at the start of a line, an optional [area], then a colon. Tolerates bold markers and a dash for the colon. */
const LINE_LABEL = new RegExp(
  `^[\\s>*#-]*(${LABELS.map((l) => l.pattern).join("|")})\\s*\\**\\s*(?:\\[\\s*([a-z ]+?)\\s*\\])?\\s*\\**\\s*[:—–-]\\s*`,
  "gim",
);

function sectionFor(tag: string | undefined): CharacterSectionId | null {
  if (!tag) return null;
  const id = tag.toLowerCase().replace(/\s+/g, "");
  return CHARACTER_SECTIONS.find((s) => s.id === id)?.id ?? null;
}

function clean(value: string): string {
  return value.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
}

/** "none", "none.", "n/a": the model's way of saying a part has nothing to report. */
function isNone(value: string): boolean {
  return /^(none|n\/a|nothing)\.?$/i.test(value);
}

/**
 * Read the four labelled parts out of a stored character read. Returns null
 * when the text has no READ line (an older, free-text read): the caller then
 * shows the text as written instead of guessing at its structure.
 */
export function parseCharacterRead(text: string): CharacterRead | null {
  const matches = [...text.matchAll(LINE_LABEL)];
  const parts = new Map<LabelKey, CharacterReadPoint>();
  matches.forEach((match, i) => {
    const label = LABELS.find((l) => new RegExp(`^${l.pattern}$`, "i").test(match[1]!.trim()));
    if (!label || parts.has(label.key)) return;
    const start = match.index! + match[0].length;
    const end = i + 1 < matches.length ? matches[i + 1]!.index! : text.length;
    const body = clean(text.slice(start, end));
    if (!body || isNone(body)) return;
    parts.set(label.key, { text: body, section: sectionFor(match[2]) });
  });

  const read = parts.get("read");
  if (!read) return null;
  return {
    read: read.text,
    fixFirst: parts.get("fixFirst") ?? null,
    alsoFix: parts.get("alsoFix") ?? null,
    keepDoing: parts.get("keepDoing") ?? null,
  };
}
