import { CHARACTER_STAT_LABELS } from "./characterStatLabels";

export const GAME_RESULT_TYPES = new Set(["four-stock", "jv5", "jv4", "comeback", "last-stock-win"]);

export interface HighlightFilter {
  id: string;
  label: string;
  group: string;
  character?: string;
  type?: string;
  stat?: string;
}

// Only merge a character stat with a highlight when both use the same rule.
// E.g. Peach has a stat for all down smash KOs and a highlight for early ones.
const moments: Record<string, [string, string, string?][]> = {
  Universal: [
    ["zero-to-death", "Zero-to-Death"],
    ["high-damage", "Huge Conversion (80%+, no KO)"],
    ["spike-kill", "Offstage Dair KO off the Bottom"],
  ],
  "Game results": [
    ["four-stock", "4-Stock"],
    ["jv4", "JV4"],
    ["jv5", "JV5"],
    ["comeback", "Comeback (2+ stocks behind)"],
  ],
  Marth: [
    ["ken-combo", "Ken Combo", "kenCombos"],
    ["early-fsmash-kill", "F-Smash KO below 80%"],
  ],
  Roy: [["roy-counter", "Roy Counter", "counterCount"]],
  Fox: [
    ["shine-spike", "Offstage Shine KO", "shineSpikeKills"],
    ["waveshine-upsmash", "Shine → Up Smash KO"],
    ["upthrow-upair", "Up Throw to Up Air KO", "upthrowUpairKills"],
  ],
  Falco: [
    ["pillar-combo", "Pillar Combo", "pillarCombos"],
    ["shine-spike", "Offstage Shine KO"],
  ],
  Falcon: [
    ["stomp-knee", "Stomp → Knee KO"],
    ["upair-knee", "Up Air → Knee KO"],
    ["sacred-combo", "Sacred Combo"],
  ],
  Puff: [["rest-kill", "Rest Kill", "restKills"]],
  Sheik: [
    ["tech-chase-kill", "Throw Opener → Tech Chase KO"],
    ["fair-gimp", "Offstage Fair KO below 60%"],
  ],
  Peach: [["dsmash-kill", "Down Smash KO below 50%"]],
  ICs: [["wobble", "8+ Pummels in One Conversion", "wobbles"]],
  Ganon: [
    ["ganon-stomp", "Stomp KO", "stompKills"],
    ["gerudo-kill", "Gerudo Dragon KO", "sideBKills"],
  ],
  Luigi: [["shoryuken", "Shoryuken KO", "shoryukenKills"]],
  Ness: [["backthrow-kill", "Back Throw KO", "backThrowKills"]],
  "G&W": [["judgement-kill", "Judgement KO", "judgementKills"]],
  "Older imports": [
    ["last-stock-win", "Last-Stock Win"],
    ["dair-kill", "Dair Kill"],
    ["shine-kill", "Shine Kill"],
  ],
};

export const FILTER_CHARACTERS = Object.keys(CHARACTER_STAT_LABELS).sort();
export const HIGHLIGHT_GROUPS = ["Universal", "Game results", ...FILTER_CHARACTERS, "Older imports"];
export const HIGHLIGHT_FILTERS: HighlightFilter[] = HIGHLIGHT_GROUPS.flatMap((group) => {
  const stats = CHARACTER_STAT_LABELS[group];
  const scope = stats ? { character: group } : {};
  const options: HighlightFilter[] = (moments[group] ?? []).map(([type, label, stat]) => ({
    id: type === "shine-spike" ? group + "/" + type : type,
    group,
    label,
    type,
    ...scope,
    ...(stat ? { stat } : {}),
  }));
  for (const [stat, { label }] of Object.entries(stats ?? {})) {
    if (options.some((option) => option.stat === stat)) continue;
    options.push({ id: group + "/" + stat, group, label, stat, ...scope });
  }
  return options;
});

export function highlightFilter(id?: string): HighlightFilter | undefined {
  if (!id || id === "all") return;
  const option = HIGHLIGHT_FILTERS.find((item) => item.id === id);
  if (!option) throw new Error("Unknown highlight filter.");
  return option;
}
