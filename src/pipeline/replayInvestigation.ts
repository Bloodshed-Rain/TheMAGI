import { Frames, State, type FramesType } from "@slippi/slippi-js/node";
import { matchPlayerSlot } from "./playerIdentity.js";
import { frameToTimestamp } from "./helpers.js";
import { habitDecision, observedOption, type Decision } from "./decisionEvents.js";
import type { GameResult, PlayerSlot } from "./types.js";

/** Frame, then an observed event relative to the coached seat. Equal frames have no implied order. */
export type TapeEvent = [number, string];
export interface ReplayTape {
  /** Decision slots are relative to the coached seat (zero) on both paths. */
  decisions?: Decision[];
  player?: string;
  opponent?: string;
  playerName?: string;
  replayId?: number;
  label: string;
  date: string | null;
  matchup: string;
  stage: string;
  lastFrame: number;
  movement: boolean;
  events: TapeEvent[];
}

export interface ReplayCheck {
  alternative?: string;
  matchup?: string;
  stage?: string;
  cue: string;
  response: string;
  outcome: string;
  frames: 15 | 30 | 60;
  prediction: "more" | "less";
}

/** Only label a dash on entry, with measured horizontal displacement toward/away
 * from the opponent's previous X. Neither a stick input nor an inferred intention. */
export function readDashes(frames: FramesType, last: number, ports: [number, number]): [number, PlayerSlot, string][] {
  const dashes: [number, PlayerSlot, string][] = [];
  for (let f = Frames.FIRST_PLAYABLE + 1; f <= last; f++) {
    for (const slot of [0, 1] as const) {
      const port = ports[slot];
      const now = frames[f]?.players[port]?.post;
      if (now?.actionStateId !== State.DASH) continue;
      const before = frames[f - 1]?.players[port]?.post;
      const otherX = frames[f - 1]?.players[ports[slot === 0 ? 1 : 0]]?.post?.positionX;
      if (
        before?.actionStateId == null ||
        before.actionStateId === State.DASH ||
        now.positionX == null ||
        before.positionX == null ||
        otherX == null
      )
        continue;
      const direction = (now.positionX - before.positionX) * (otherX - before.positionX);
      if (direction !== 0) dashes.push([f, slot, direction > 0 ? "dash toward opponent" : "dash away from opponent"]);
    }
  }
  return dashes;
}

export function replayTape(result: GameResult, slot: PlayerSlot, label: string): ReplayTape {
  const e = result.frameEvents;
  const events: TapeEvent[] = [];
  const add = (f: number, who: PlayerSlot, action: string) =>
    events.push([f, (who === slot ? "you: " : "opponent: ") + action]);
  for (const [f, who, action] of e.dashes ?? []) add(f, who, action);
  for (const h of e.habits) add(h.frame, h.playerSlot, studyHabitLabel(h.situation, h.option));
  for (const w of e.whiffs) add(w.startFrame, w.whifferSlot, "whiff / " + w.attackLabel);
  for (const b of e.shieldBlocks) add(b.blockFrame, b.defenderSlot, "blocked / " + b.attackLabel);
  for (const c of e.conversions) add(c.startFrame, c.attackerSlot, "opening");
  for (const s of e.stocks) if (s.died && s.endFrame != null) events.push([s.endFrame, "stock loss"]);
  const players = result.gameSummary.players;
  const other = players[slot === 0 ? 1 : 0];
  return {
    label,
    date: result.startAt,
    stage: result.gameSummary.stage,
    player: players[slot].connectCode?.trim().toLowerCase(),
    playerName: players[slot].tag,
    opponent: other.connectCode?.trim().toLowerCase(),
    decisions: relativeDecisions(e.decisions ?? e.habits.map(habitDecision), slot),
    matchup: players[slot].character + " vs " + players[slot === 0 ? 1 : 0].character,
    lastFrame: e.lastRecordedFrame ?? -Infinity,
    movement: e.dashes != null,
    events: events.sort((a, b) => a[0] - b[0]),
  };
}

export function studyHabitLabel(situation: string, option: string) {
  return situation + " / " + observedOption(situation, option);
}

export function relativeDecisions(rows: Decision[], slot: number): Decision[] {
  return rows.map((d) => ({ ...d, slot: d.slot === slot ? 0 : 1 }));
}

export function exactStudySlot(result: GameResult, target: string): PlayerSlot | null {
  return matchPlayerSlot(result.gameSummary, target);
}

export function gameTapes(games: GameResult[], target: string): ReplayTape[] {
  return games.flatMap((game) => {
    const slot = exactStudySlot(game, target);
    return slot == null ? [] : [replayTape(game, slot, "Game " + game.gameSummary.gameNumber)];
  });
}

export function readChecks(
  text: string,
  vocabulary: Set<string>,
  matchups = new Set<string>(),
  stages = new Set<string>(),
): ReplayCheck[] {
  let data: unknown;
  try {
    data = JSON.parse(
      text
        .trim()
        .replace(/^\x60\x60\x60(?:json)?\s*/i, "")
        .replace(/\s*\x60\x60\x60$/, ""),
    );
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data
    .slice(0, 2)
    .filter(
      (c): c is ReplayCheck =>
        c &&
        typeof c === "object" &&
        [c.cue, c.response, c.outcome].every((v) => vocabulary.has(v)) &&
        [15, 30, 60].includes(c.frames) &&
        ["more", "less"].includes(c.prediction) &&
        (c.alternative == null || (vocabulary.has(c.alternative) && c.alternative !== c.response)) &&
        (c.matchup == null || matchups.has(c.matchup)) &&
        (c.stage == null || stages.has(c.stage)),
    )
    .map(({ cue, response, outcome, frames, prediction, alternative, matchup, stage }) => ({
      cue,
      response,
      outcome,
      frames,
      prediction,
      ...(alternative ? { alternative } : {}),
      ...(matchup ? { matchup } : {}),
      ...(stage ? { stage } : {}),
    }));
}

/** Each cue gets two successive windows of equal length. Using a fixed outcome
 * window for both cohorts avoids giving one response more time to produce a hit. */
export function predictionCounter(check: ReplayCheck) {
  const withResponse = { windows: 0, outcomes: 0 };
  const withoutResponse = { windows: 0, outcomes: 0 };
  const examples = new Map<string, { moment: string; replayId?: number; frame: number }[]>();
  const perGame: { game: string; withN: number; withOutcomes: number; withoutN: number; withoutOutcomes: number }[] =
    [];
  const gamesByGroup = { withResponse: 0, withoutResponse: 0 };
  const byMatchup = new Map<string, [number, number, number, number]>();
  let eligibleGames = 0;
  let gamesWithCue = 0;
  const needsMovement = [check.cue, check.response, check.outcome, check.alternative ?? ""].some((e) =>
    e.includes(": dash "),
  );
  function observe(game: ReplayTape) {
    if (needsMovement && !game.movement) return;
    if ((check.matchup && check.matchup !== game.matchup) || (check.stage && check.stage !== game.stage)) return;
    eligibleGames++;
    let lastEnd = -Infinity;
    let sawResponse = false,
      sawAlternative = false;
    const gameCounts = [0, 0, 0, 0];
    const breakdown = byMatchup.get(game.matchup) ?? [0, 0, 0, 0];
    for (let i = 0; i < game.events.length; i++) {
      const [frame, label] = game.events[i]!;
      if (label !== check.cue || frame <= lastEnd) continue;
      const middle = frame + check.frames;
      const end = middle + check.frames;
      if (end > game.lastFrame) break;
      let response: number | null = null,
        outcome: number | null = null;
      let boundary = false,
        alternative: number | null = null;
      // Include all same-frame events so a stock boundary cannot be hidden by sort order.
      let j = i;
      while (j > 0 && game.events[j - 1]![0] === frame) j--;
      for (; j < game.events.length; j++) {
        const [at, event] = game.events[j]!;
        if (at > end) break;
        if (event === "stock loss") {
          boundary = true;
          break;
        }
        if (at > frame && at <= middle && event === check.response) response ??= at;
        if (at > frame && at <= middle && event === check.alternative) alternative ??= at;
        if (at > middle && event === check.outcome) outcome ??= at;
      }
      if (boundary) continue;
      lastEnd = end;
      if (check.alternative && (response != null) === (alternative != null)) continue;
      const cohort = response != null ? withResponse : withoutResponse;
      if (response != null) sawResponse = true;
      else sawAlternative = true;
      cohort.windows++;
      if (outcome != null) cohort.outcomes++;
      const index = response != null ? 0 : 2;
      breakdown[index]!++;
      gameCounts[index]!++;
      if (outcome != null) breakdown[index + 1]!++;
      if (outcome != null) gameCounts[index + 1]!++;
      const exampleKey =
        (response != null ? "response" : alternative != null ? "alternative" : "no recorded response") +
        (outcome != null ? ", outcome" : ", no recorded outcome");
      const bucket = examples.get(exampleKey) ?? [];
      if (bucket.length < 2)
        bucket.push({
          moment: `${game.label} [${frameToTimestamp(frame)}] cue f${frame}, response ${response ?? "absent"}${alternative != null ? ", alternative f" + alternative : ""}, outcome ${outcome ?? "absent"} (${game.matchup}, ${game.stage})`,
          frame,
          ...(game.replayId == null ? {} : { replayId: game.replayId }),
        });
      examples.set(exampleKey, bucket);
    }
    if (sawResponse || sawAlternative) {
      gamesWithCue++;
      byMatchup.set(game.matchup, breakdown);
      if (sawResponse) gamesByGroup.withResponse++;
      if (sawAlternative) gamesByGroup.withoutResponse++;
      if (perGame.length < 20)
        perGame.push({
          game: game.label,
          withN: gameCounts[0]!,
          withOutcomes: gameCounts[1]!,
          withoutN: gameCounts[2]!,
          withoutOutcomes: gameCounts[3]!,
        });
    }
  }
  function measure() {
    const gap = withResponse.outcomes * withoutResponse.windows - withoutResponse.outcomes * withResponse.windows;
    const direction = check.prediction === "more" ? gap : -gap;
    const result =
      Math.min(withResponse.windows, withoutResponse.windows) < 3
        ? "too few comparisons"
        : direction > 0
          ? "matches predicted direction in this sample"
          : direction < 0
            ? "opposite direction"
            : "no difference";
    return {
      check,
      result,
      eligibleGames,
      gamesWithCue,
      gamesByGroup,
      withResponse,
      withoutResponse,
      examples: Object.fromEntries(examples),
      firstGamesWithCue: perGame,
      matchups: [...byMatchup]
        .sort((a, b) => b[1][0] + b[1][2] - (a[1][0] + a[1][2]))
        .slice(0, 5)
        .map(([matchup, [withN, withHits, withoutN, withoutHits]]) => ({
          matchup,
          withN,
          withHits,
          withoutN,
          withoutHits,
        })),
    };
  }
  return { observe, measure };
}
