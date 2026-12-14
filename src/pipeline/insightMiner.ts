import { createHash } from "node:crypto";
import { peerComparison, type PeerPopulation } from "./peerComparison.js";
import { decisionCosts, type State, type Family } from "./decisionEvents.js";
import {
  count,
  example,
  frequency,
  gameKey,
  groupBy,
  matchedValue,
  matches,
  rate,
  trajectory,
  type Moment,
  type Situation,
} from "./decisionHistory.js";

export const REVIEW_WINDOW = 20;
export const familyNames: Record<Family, string> = {
  ledge: "at ledge catch",
  tech: "on a successful tech",
  getup: "getting up after a missed tech",
  oos: "at the start of shieldstun",
  block: "after the last block in a shield string",
  recovery: "during recovery",
  edgeguard: "during an edgeguard",
  whiff: "on misses in the recorded opportunity window",
  whiffResponse: "when the opponent misses in range",
  opening: "at the start of a conversion",
  throw: "at throw release",
  movement: "after a miss and a dash away, on the next dash",
  deathDI: "only on recorded deaths with graded DI",
};

export type CoachingKind = "game" | "set" | "career" | "character" | "stage" | "opponent" | "scout" | "day" | "oracle";

type Comparison =
  | "another option"
  | "same option elsewhere"
  | "opponent option share"
  | "same option in reference games";
interface Candidate {
  situation: Situation;
  comparison: Comparison;
  option: string;
  alternative: string;
  score: number;
  base: Moment[];
  rows: Moment[];
  trainA: Moment[];
  trainB: Moment[];
  heldA: Moment[];
  heldB: Moment[];
  comparator: string;
}
export interface MiningOptions {
  practice?: boolean;
  estimateValues?: boolean;
  peers?: PeerPopulation;
  kind: CoachingKind;
  heldFrom?: string;
  reference?: Moment[];
  previouslySeen?: string[];
  question?: string;
  goal?: string;
}

const idOf = (s: Situation, option: string) =>
  createHash("sha256")
    .update(JSON.stringify([s, option]))
    .digest("hex")
    .slice(0, 12);
const questions: Record<string, string> = {
  ledge: "At ledge catch, which option is the opponent already positioned to cover?",
  tech: "Before landing, which direction is the opponent moving?",
  getup: "After the missed tech, where is the opponent waiting?",
  oos: "When the hit meets your shield, which side is the attacker on?",
  movement: "After your retreat, how much space is left before the next dash?",
};
function action(family: Family, option: string) {
  if (family === "ledge" && option === "stand") return "a neutral getup from ledge";
  if (family === "ledge" && option === "roll") return "a roll from ledge";
  if (family === "ledge" && option === "jump") return "a ledge jump";
  return option;
}
function bySituation(m: Moment) {
  // Throw direction and recovery height define separate opportunities.
  return JSON.stringify([
    m.slot,
    m.matchup,
    m.family,
    m.state.direction,
    m.family === "ledge" ? null : m.state.launch,
    m.slot === 1 ? m.opponent : "",
  ]);
}

function diff(a: Moment[], b: Moment[], option: string, policy: boolean) {
  const value = (rows: Moment[]) => (policy ? frequency(rows, option).uses / rows.length : rate(count(rows)));
  return value(a) - value(b);
}

function slices(base: Moment[]) {
  const groups = new Map<string, { conditions: State; rows: Moment[] }>();
  const add = (m: Moment, conditions: State) => {
    const key = JSON.stringify(conditions);
    let group = groups.get(key);
    if (!group) {
      group = { conditions, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(m);
  };
  for (const m of base) {
    const required: State = {};
    if (m.state.direction) required.direction = m.state.direction;
    if (m.state.launch && m.family !== "ledge") required.launch = m.state.launch;
    add(m, required);
    for (const [k, v] of Object.entries(m.state)) {
      if (k === "direction" || (k === "launch" && m.family !== "ledge")) continue;
      add(m, { ...required, [k]: v });
    }
    for (const [a, b] of [
      ["spacing", "corner"],
      ["distance", "percent"],
      ["prior", "distance"],
      ["stage", "edge"],
      ["stocks", "spacing"],
      ["blocked", "facing"],
    ] as const) {
      if (m.state[a] && m.state[b]) add(m, { ...required, [a]: m.state[a], [b]: m.state[b] });
    }
  }
  return groups.values();
}

const reviewOnly = new Set<Family>([
  "opening",
  "whiff",
  "whiffResponse",
  "throw",
  "deathDI",
  "recovery",
  "edgeguard",
  "block",
]);
const comparable = (m: Moment, conditions: State) => Object.keys(conditions).every((k) => m.state[k] != null);
function candidates(
  base: Moment[],
  opts: MiningOptions,
  reference: Moment[],
  out: Candidate[],
  screen: { tested: number },
) {
  const first = base[0]!;
  const policy = first.slot === 1;
  if (
    (opts.kind === "scout" && !policy) ||
    (policy &&
      ((!first.opponent && opts.kind !== "game") ||
        !["game", "set", "scout", "opponent", "oracle"].includes(opts.kind)))
  )
    return;
  const min = opts.kind === "game" || opts.kind === "set" || opts.kind === "day" ? 2 : 4;
  const training = (m: Moment) => !opts.heldFrom || (!!m.date && m.date < opts.heldFrom);
  const held = (m: Moment) => !!opts.heldFrom && m.date >= opts.heldFrom;
  const baseOptions = groupBy(base, (m) => m.option);
  for (const { conditions, rows } of slices(base)) {
    if (rows.length < min) continue;
    if (
      rows.length === base.length &&
      Object.keys(conditions).some((k) => (k !== "launch" || first.family === "ledge") && k !== "direction")
    )
      continue;
    const situation = { matchup: first.matchup, family: first.family, slot: first.slot, conditions };
    const options = groupBy(rows, (m) => m.option);
    for (const [option, uses] of options) {
      // Missing attack entries can be the definition of a missed conversion.
      // Keep them in the denominator, never recommend them as a choice.
      if (uses.length < min || option === "no classified route" || option === "no recorded attack in scan") continue;
      function compare(a: Moment[], b: Moment[], comparison: Comparison, alternative: string, comparator: string) {
        // Raw damage thresholds favor heavy starters by construction. Ask
        // where the SAME starter stops converting instead of suggesting that
        // every lower-damage opener could be replaced with a smash attack.
        if (first.family === "opening" && alternative) return;
        if (opts.practice && (!alternative || reviewOnly.has(first.family))) return;
        const trainA = a.filter(training),
          trainB = b.filter(training);
        if (Math.min(trainA.length, trainB.length) < min) return;
        const gap = diff(trainA, trainB, option, policy);
        if (gap < (min === 2 ? 0.3 : 0.15)) return;
        const costs = count(trainA.filter((m) => m.option === option)).costs;
        if (!policy && costs < 2) return;
        screen.tested++;
        const heldA = a.filter(held),
          heldB = b.filter(held);
        if (Math.min(heldA.length, heldB.length) >= 2 && diff(heldA, heldB, option, policy) <= 0) return;
        const effective = 2 / (1 / trainA.length + 1 / trainB.length);
        const games = new Set(trainA.map(gameKey)).size;
        const days = new Set(trainA.filter((m) => m.date).map((m) => m.date.slice(0, 10))).size;
        const opponents = new Set(trainA.map((m) => m.opponent).filter(Boolean)).size;
        const support = effective / (effective + 8);
        const novelty = opts.previouslySeen?.includes(idOf(situation, option)) ? 0.65 : 1;
        const sequence = conditions.sequence || conditions.feedback || first.family === "movement";
        const importance = policy ? trainA.filter((m) => m.option === option).length : costs;
        const question = (opts.question ?? "") + " " + (opts.goal ?? "");
        const relevance =
          question &&
          [first.family, first.matchup.split(" vs ")[1], option, ...Object.values(conditions)].some(
            (x) => x && question.toLowerCase().includes(x.toLowerCase()),
          )
            ? 1.6
            : 1;
        const severity =
          1 +
          trainA.filter((m) => m.stock).length / trainA.length +
          trainA.reduce((n, m) => n + Math.min(m.damage ?? 0, 80), 0) / (80 * trainA.length);
        const score =
          gap *
          Math.sqrt(importance) *
          severity *
          support *
          Math.min(1, 0.4 + games / 6) *
          Math.min(1, 0.6 + days / 5) *
          (opponents >= 2 || policy ? 1 : 0.8) *
          novelty *
          relevance *
          (sequence ? 1.6 : Object.keys(conditions).length ? 1.3 : 1) *
          (reviewOnly.has(first.family) ? 0.65 : 1) *
          (comparison === "another option" ? 1.15 : 1);
        out.push({
          situation,
          comparison,
          option,
          alternative,
          score,
          base,
          rows,
          trainA,
          trainB,
          heldA,
          heldB,
          comparator,
        });
        if (out.length > 256) {
          out.sort((a, b) => b.score - a.score);
          out.length = 128;
        }
      }
      if (policy) {
        if (rows.length === base.length) continue;
        // Explicitly contrast the same previous option after punishment vs escape.
        const others = base.filter(
          (m) =>
            comparable(m, conditions) &&
            !matches(m, situation) &&
            (!conditions.feedback || m.state.previous === rows[0]!.state.previous),
        );
        compare(
          rows,
          others,
          "opponent option share",
          "",
          conditions.feedback ? "same previous option with opposite punish result" : "other observed contexts",
        );
      } else {
        for (const [other, alternatives] of options) {
          if (
            other === option ||
            other === "no classified route" ||
            other === "no recorded attack in scan" ||
            alternatives.length < min
          )
            continue;
          compare(uses, alternatives, "another option", other, other);
        }
        if (rows.length < base.length) {
          const other = (baseOptions.get(option) ?? []).filter(
            (m) => comparable(m, conditions) && !matches(m, situation),
          );
          compare(uses, other, "same option elsewhere", "", "other observed contexts in this matchup");
        }
        if (reference.length) {
          const other = reference.filter(
            (m) => m.option === option && Object.entries(conditions).every(([k, v]) => m.state[k] === v),
          );
          compare(
            uses,
            other,
            "same option in reference games",
            "",
            opts.kind === "character"
              ? "other characters vs the same opposing character"
              : opts.kind === "stage"
                ? "other stages"
                : opts.kind === "opponent"
                  ? "other opponents"
                  : "earlier games",
          );
        }
      }
    }
  }
}

// Holdout confirmation is at game level. An individual replay cannot earn
// high confidence by producing many correlated events. Bonferroni covers the
// family of screened predictions, including redundant candidates.
function signCheck(c: Candidate, tests: number) {
  const a = groupBy(c.heldA, gameKey),
    b = groupBy(c.heldB, gameKey);
  let positive = 0,
    negative = 0;
  for (const [game, rows] of a) {
    const other = b.get(game);
    if (!other) continue;
    const gap = diff(rows, other, c.option, c.situation.slot === 1);
    if (gap > 0) positive++;
    else if (gap < 0) negative++;
  }
  const n = positive + negative;
  let tail = 1;
  if (n && positive > negative) {
    // One-sided binomial sign-test tail, evaluated in log space.
    let term = -n * Math.LN2;
    tail = Math.exp(term);
    for (let i = 1; i <= negative; i++) {
      term += Math.log((n - i + 1) / i);
      tail += Math.exp(term);
    }
  }
  return { positive, negative, adjustedP: Math.min(1, tail * tests) };
}

// A cheaper option can simply belong to another situation. Screen the
// distributions at the cue, before turning a difference into a drill.
function separatingCue(a: Moment[], b: Moment[]) {
  let strongest:
    | {
        field: string;
        condition: string;
        observed: { matches: number; n: number };
        comparison: { matches: number; n: number };
        sharedExamples: number;
      }
    | undefined;
  let largest = 0;
  for (const field of [
    "facing",
    "distance",
    "edge",
    "spacing",
    "corner",
    "percent",
    "opponentPercent",
    "stocks",
    "stage",
    "jumps",
  ]) {
    const known = (rows: Moment[]) => rows.filter((m) => m.state[field]);
    const x = known(a),
      y = known(b);
    if (x.length < 0.8 * a.length || y.length < 0.8 * b.length) continue;
    const groups = (rows: Moment[]) => groupBy(rows, (m) => m.state[field]!);
    const left = groups(x),
      right = groups(y);
    let sharedExamples = 0;
    for (const [condition, rows] of left) sharedExamples += Math.min(rows.length, right.get(condition)?.length ?? 0);
    for (const condition of new Set([...left.keys(), ...right.keys()])) {
      const observed = { matches: left.get(condition)?.length ?? 0, n: x.length };
      const comparison = { matches: right.get(condition)?.length ?? 0, n: y.length };
      const gap = Math.abs(observed.matches / x.length - comparison.matches / y.length);
      if (gap <= largest + 1e-9 || gap < 0.6) continue;
      largest = gap;
      strongest = { field, condition, observed, comparison, sharedExamples };
    }
  }
  return strongest;
}

function evidence(c: Candidate, tests: number, all: Moment[], opts: MiningOptions) {
  const { situation: s, option, alternative } = c;
  const a = [...c.trainA, ...c.heldA],
    b = [...c.trainB, ...c.heldB];
  const policy = s.slot === 1;
  const counts = (x: Moment[]) => (policy ? frequency(x, option) : count(x));
  if (diff(a, b, option, policy) <= 0) return;
  const games = new Set(a.map(gameKey)).size;
  const days = new Set(a.map((m) => m.date.slice(0, 10)).filter(Boolean)).size;
  const opponents = new Set(a.map((m) => m.opponent).filter(Boolean)).size;
  const held = signCheck(c, tests);
  const minHeld = Math.min(c.heldA.length, c.heldB.length);
  if (held.negative > held.positive && held.negative >= 2) return;
  const heldGames = Math.min(new Set(c.heldA.map(gameKey)).size, new Set(c.heldB.map(gameKey)).size);
  const overlappingOpponents = new Set(b.map((m) => m.opponent).filter(Boolean));
  const commonOpponents = new Set(a.map((m) => m.opponent).filter((code) => overlappingOpponents.has(code))).size;
  const contextImbalance = alternative ? separatingCue(a, b) : undefined;
  const confounded =
    !!contextImbalance || (!!alternative && opponents > 0 && overlappingOpponents.size > 0 && !commonOpponents);
  const confidence = confounded
    ? "exploratory"
    : held.adjustedP < 0.05 && days >= 3
      ? "high"
      : minHeld >= 4 && heldGames >= 2 && games >= 4 && days >= 2 && Math.min(c.trainA.length, c.trainB.length) >= 8
        ? "medium"
        : "exploratory";
  const value = alternative && opts.estimateValues !== false ? matchedValue(c.rows, option, alternative) : undefined;
  if (value && value.gapPer100 <= 0) return;
  const conditions = Object.values(s.conditions).join(", ");
  const cue = [s.matchup, familyNames[s.family], conditions].filter(Boolean).join(" · ");
  const selected = c.rows.filter((m) => m.option === option);
  const times = trajectory(c.rows, option);
  const matchups = groupBy(
    all.filter(
      (m) =>
        m.matchup !== s.matchup &&
        m.matchup.split(" vs ")[0] === s.matchup.split(" vs ")[0] &&
        matches(m, { ...s, matchup: m.matchup }),
    ),
    (m) => m.matchup,
  );
  const transfer =
    !policy && times
      ? [...matchups]
          .flatMap(([matchup, rows]) => {
            const trend = trajectory(rows, option);
            return trend ? [{ matchup, trend }] : [];
          })
          .slice(0, 2)
      : [];
  const samples = (rows: Moment[]) => {
    const main = rows.find((m) => (policy ? m.option === option : m.cost));
    const counter = rows.find((m) => (policy ? m.option !== option : !m.cost));
    return [main, counter].flatMap((m) => (m ? [example(m)] : []));
  };
  const canTrain =
    !policy &&
    !confounded &&
    !!alternative &&
    !reviewOnly.has(s.family) &&
    (s.family !== "ledge" || !["drop", "air dodge after leaving ledge", "regrab"].includes(alternative));
  const question = questions[s.family] ?? "Before the decision, what commitment can you see from the opponent?";
  const hypothesis = contextImbalance
    ? "The starting situations differ. That difference could explain the apparent cost gap."
    : s.family === "deathDI"
      ? "Only deaths are graded. Check the input timing in replay. Survival with a different input is unknown."
      : policy
        ? "The preceding situation may help anticipate their next option. Check for a different response."
        : "The cue may help distinguish when this option is costly. The opponent or spacing could also explain the gap.";
  const experiment = contextImbalance
    ? question + " Compare the two responses with the same starting conditions before changing your play."
    : policy
      ? "Pause before their choice. Predict " + option + " and check what they actually do."
      : canTrain
        ? question +
          " Recreate the situation with a partner. When available, try " +
          action(s.family, alternative) +
          " in place of " +
          action(s.family, option) +
          " and see what they can punish."
        : "Pause before the decision. Find what differs between the costly example and the comparison before changing your play.";
  return {
    id: idOf(s, option),
    situation: s,
    cue,
    option,
    alternative,
    comparison: c.comparison,
    comparator: c.comparator,
    subject: policy ? "opponent" : "player",
    observation: {
      metric: policy ? "opponent option share" : decisionCosts[s.family],
      observed: counts(a),
      comparison: counts(b),
      knownOpponentsInBothGroups: commonOpponents,
      contextImbalance,
      allOptions: frequency(c.rows, option),
      wholeMatchup: frequency(c.base, option),
      optionCost: count(selected),
      games,
      days,
      distinctKnownOpponents: opponents,
    },
    hypothesis,
    confidence,
    experiment,
    canTrain,
    question,
    holdout: opts.heldFrom
      ? { from: opts.heldFrom, observed: counts(c.heldA), comparison: counts(c.heldB), ...held }
      : null,
    peers: peerComparison(opts.peers, a[0]!.player, s, option),
    value: confounded ? undefined : value,
    times,
    transfer,
    examples: samples(a),
    comparisonExamples: samples(b),
    review: {
      opportunities: REVIEW_WINDOW,
      behavior: option + " share",
      guardrail: decisionCosts[s.family] + " across all options",
    },
  } as const;
}

export type Finding = NonNullable<ReturnType<typeof evidence>>;

export function mineInsights(all: Moment[], opts: MiningOptions) {
  if (new Set(all.map((m) => m.player)).size > 1) return [];
  const ranked: Candidate[] = [];
  const screen = { tested: 0 };
  const reference = groupBy(opts.reference ?? [], (m) =>
    opts.kind === "character" ? bySituation({ ...m, matchup: m.matchup.split(" vs ")[1] ?? "" }) : bySituation(m),
  );
  for (const base of groupBy(all, bySituation).values()) {
    const m = base[0]!;
    const key =
      opts.kind === "character" ? bySituation({ ...m, matchup: m.matchup.split(" vs ")[1] ?? "" }) : bySituation(m);
    candidates(base, opts, reference.get(key) ?? [], ranked, screen);
  }
  ranked.sort((a, b) => b.score - a.score);
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const covered = new Set<string>();
  const training = ranked.filter((c) => c.alternative && !reviewOnly.has(c.situation.family));
  // Reserve room for the strongest usable drill, even if the largest
  // effects only describe outcomes. Keep question-led Oracle ranking intact.
  if (opts.kind !== "oracle" && !opts.practice) {
    for (const c of training) {
      const f = evidence(c, screen.tested, all, opts);
      if (!f?.canTrain) continue;
      findings.push(f);
      seen.add(JSON.stringify([c.situation.slot, c.situation.family, c.situation.matchup, c.option]));
      covered.add(JSON.stringify([c.situation.slot, c.situation.family, c.situation.matchup, c.alternative]));
      break;
    }
  }
  let review: Finding | undefined;
  for (const c of ranked) {
    const key = JSON.stringify([c.situation.slot, c.situation.family, c.situation.matchup, c.option]);
    const contrast = JSON.stringify([c.situation.slot, c.situation.family, c.situation.matchup, c.alternative]);
    if (seen.has(key) || (c.alternative && covered.has(contrast))) continue;
    const f = evidence(c, screen.tested, all, opts);
    if (!f) continue;
    if (opts.practice && !f.canTrain) {
      if (f.observation.contextImbalance) review ??= f;
      continue;
    }
    seen.add(key);
    covered.add(contrast);
    findings.push(f);
    if (findings.length >= 6) break;
  }
  if (review && !findings.some((f) => f.id === review.id)) findings.push(review);
  return findings;
}
