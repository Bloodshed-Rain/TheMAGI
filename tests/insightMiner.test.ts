import { describe, it, expect, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import type Database from "better-sqlite3";
import path from "node:path";
import { processGame } from "../src/pipeline/processGame";
import { collectDecisions, habitDecision, type Decision } from "../src/pipeline/decisionEvents";
import { replayTape, type ReplayTape } from "../src/pipeline/replayInvestigation";
import { decisionHistory, matchedValue, trajectory, type Moment } from "../src/pipeline/decisionHistory";
import { mineInsights } from "../src/pipeline/insightMiner";
import { peerComparison } from "../src/pipeline/peerComparison";
import { evaluationArms } from "../src/coachingEvaluation";
import { claimFor, findingPlan, validateSelection, verifiedRead } from "../src/coachingContract";
import { archiveStudy, saveStudyMovement, STUDY_SCHEMA } from "../src/coachingArchive";
import { measureTarget, rememberFindings, trainingView } from "../src/coachingDevelopment";
import { investigate, writeCoaching } from "../src/investigativeCoaching";
import { llmQueue } from "../src/llmQueue";
import * as llm from "../src/llm";
import type { GameFrameEvents } from "../src/pipeline/frameEvents";

const player = "test#42";
const day = (i: number) => new Date(Date.UTC(2025, 1, i + 1)).toISOString();
function choice(i: number, option = "roll", cost = true, extra: Partial<Decision> = {}): Decision {
  return {
    slot: 0,
    family: "ledge",
    option,
    cost,
    state: { spacing: "close", percent: "under 40%" },
    snapshot: { distance: 12 },
    cueFrame: i * 200 + 10,
    frame: i * 200 + 15,
    ...extra,
  };
}
function tape(i: number, decisions: Decision[]): ReplayTape {
  return {
    player,
    opponent: "opp#" + (i % 3),
    label: "Replay #" + (i + 1),
    replayId: i + 1,
    stage: "Battlefield",
    matchup: "Marth vs Fox",
    date: day(i),
    lastFrame: 5000,
    events: [
      [1, "opponent: opening"],
      [6, "you: dash away from opponent"],
    ],
    movement: true,
    decisions,
  };
}
const history = (n = 12, reverseAt = n) =>
  Array.from({ length: n }, (_, i) =>
    tape(i, [
      choice(0, "roll", i < reverseAt),
      choice(1, "stand", i >= reverseAt),
      choice(2, "roll", i < reverseAt),
      choice(3, "stand", i >= reverseAt),
    ]),
  );
const data = history().flatMap(decisionHistory);
const main = mineInsights(data, { kind: "career", heldFrom: day(9) })[0]!;
const dbFor = () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE games(id INTEGER PRIMARY KEY,played_at,stage,player_character,opponent_character,player_tag,player_connect_code,opponent_tag,opponent_connect_code,events_version,replay_path,replay_hash);
    CREATE TABLE habit_instances(game_id,frame,is_player,situation,option,percent,cornered,pressured,punished);
    CREATE TABLE whiff_events(game_id,start_frame,whiffer_is_player,attack_label);
    CREATE TABLE shield_blocks(game_id,block_frame,defender_is_player,attack_label);
    CREATE TABLE conversions(game_id,start_frame,attacker_is_player);
    CREATE TABLE stock_deaths(game_id,end_frame,victim_is_player,died);
    ${STUDY_SCHEMA}`);
  return db as unknown as Database.Database;
};
function insert(db: Database.Database, id: number, date: string, code = player) {
  db.prepare("INSERT INTO games VALUES(?,?,'Battlefield','Marth','Fox','Display',?,'Opponent','opp#1',3,'x','y')").run(
    id,
    date,
    code,
  );
}
describe("decision evidence", () => {
  it("counts below-threshold samples only among graded deaths, never treating an unknown or a recovery failure as no DI", () => {
    const stocks = ["UNKNOWN", "FAILED_RECOVERY", "NO_DI", "GOOD_DI"].map((verdict) => ({
      died: true,
      verdict,
      finalHitFrame: 12,
      diStickX: 0,
      diStickY: 0,
      victimSlot: 0,
    }));
    const rows = collectDecisions(
      {
        habits: [],
        recoverySpans: [],
        shieldBlocks: [],
        throwDI: [],
        whiffs: [],
        conversions: [],
        stocks,
      } as unknown as GameFrameEvents,
      {},
      [0, 1],
      31,
    );
    expect(rows.map((d) => [d.family, d.cost])).toEqual([
      ["deathDI", true],
      ["deathDI", false],
    ]);
  });
  it("keeps getups separate from techs and never certifies an air dodge as a ledgedash", () => {
    const h = { playerSlot: 0 as const, frame: 8, percent: 50, cornered: false, pressured: true, punished: false };
    expect(habitDecision({ ...h, situation: "knockdown", option: "getup roll forward" }).family).toBe("getup");
    expect(habitDecision({ ...h, situation: "knockdown", option: "tech roll forward" }).family).toBe("tech");
    expect(habitDecision({ ...h, situation: "ledge", option: "ledgedash" }).option).toBe(
      "air dodge after leaving ledge",
    );
  });
  it("uses only ordered, known prior actions and drops history across stocks or simultaneous events", () => {
    const game = tape(1, [choice(0), choice(1)]);
    const [a, b] = decisionHistory(game);
    expect(a?.state.sequence).toBe("opponent: opening → you: dash away from opponent");
    expect(b?.state.feedback).toContain("was punished");
    game.events.push([6, "opponent: dash toward opponent"], [200, "stock loss"]);
    expect(decisionHistory(game)[0]?.state.prior).toBeUndefined();
    expect(decisionHistory(game)[1]?.state.previous).toBeUndefined();
    game.movement = false;
    expect(decisionHistory(game)[0]?.state.sequence).toBeUndefined();
  });
  it("requires an actual whiff, retreat, next dash and a complete same-stock outcome window", () => {
    const base = {
      habits: [],
      recoverySpans: [],
      shieldBlocks: [],
      throwDI: [],
      stocks: [],
      lastRecordedFrame: 95,
      whiffs: [{ whifferSlot: 0, startFrame: 10, vulnerableEndFrame: 20, attackLabel: "fair" }],
      dashes: [
        [20, 0, "dash away from opponent"],
        [50, 0, "dash toward opponent"],
      ],
      conversions: [{ startFrame: 95, attackerSlot: 1, endFrame: null }],
    } as unknown as GameFrameEvents;
    const run = (changes: Partial<GameFrameEvents> = {}) =>
      collectDecisions({ ...base, ...changes }, {}, [0, 1], 31).filter((d) => d.family === "movement");
    expect(run()).toMatchObject([{ frame: 50, cueFrame: 20, cost: true }]);
    expect(run({ lastRecordedFrame: 94 })).toEqual([]);
    expect(run({ whiffs: [] })).toEqual([]);
    expect(run({ dashes: base.dashes!.slice(1) })).toEqual([]);
    expect(run({ stocks: [{ endFrame: 25, died: true } as never] })).toEqual([]);
    expect(run({ conversions: [] })).toMatchObject([{ cost: false }]);
  });
  it("keeps live and archived observations identical from both seats in Slippi fixtures", () => {
    const db = dbFor();
    try {
      for (const i of [1, 2]) {
        const game = processGame(path.join(__dirname, "fixtures/game" + i + ".slp"), i);
        for (const slot of [0, 1] as const) {
          const id = i * 10 + slot;
          insert(db, id, day(id));
          saveStudyMovement(db, id, game.frameEvents, slot);
          // Re-indexing must not multiply a game's weight in later comparisons.
          saveStudyMovement(db, id, game.frameEvents, slot);
          const copies = [...archiveStudy(db, "career").tapes()].filter((t) => t.replayId === id);
          expect(copies).toHaveLength(1);
          const saved = copies[0]!;
          const live = replayTape(game, slot, "Game");
          expect(saved.decisions).toEqual(live.decisions);
          expect(saved.decisions?.some((d) => d.snapshot?.distance)).toBe(true);
          expect(saved.decisions?.some((d) => d.family === "opening" && d.option === "dash attack")).toBe(true);
          expect(saved.decisions?.every((d) => d.cueFrame <= d.frame)).toBe(true);
        }
      }
    } finally {
      db.close();
    }
  });
  it("accepts prior v3 habits with known fields only, excluding the reviewed day, unknown dates and other players", () => {
    const db = dbFor();
    try {
      for (const i of [1, 2, 3, 4]) {
        insert(db, i, i === 3 ? "unknown" : day(i), i === 4 ? "notme#1" : player);
        db.prepare("INSERT INTO habit_instances VALUES(?,10,1,'ledge','roll',77,0,1,1)").run(i);
      }
      const games = [...archiveStudy(db, "career", "", { player, before: day(2) }).tapes()];
      expect(games.map((g) => g.replayId)).toEqual([1]);
      expect(games[0]?.decisions?.[0]).toMatchObject({ slot: 0, cost: true, option: "roll" });
      expect(games[0]?.decisions?.[0]?.snapshot).toBeUndefined();
    } finally {
      db.close();
    }
  });
});
describe("ranking and validation", () => {
  it("does not mistake higher starting damage for a better decision or crowd a drill out of the report", () => {
    const openings = data.map(
      (m): Moment => ({
        ...m,
        family: "opening",
        option: m.cost ? "fair" : "fsmash",
        state: {},
      }),
    );
    expect(mineInsights(openings, { kind: "career" })).toEqual([]);
    const review = data.map(
      (m): Moment => ({
        ...m,
        family: "recovery",
        option: m.cost ? "low route" : "high route",
        stock: m.cost,
        state: { launch: "recovery started below stage height" },
      }),
    );
    const inputs = [...review, ...data];
    expect(mineInsights(inputs, { kind: "career" })[0]?.canTrain).toBe(true);
    expect(mineInsights(inputs, { kind: "career", practice: true }).map((f) => f.situation.family)).toEqual(["ledge"]);
  });
  it("checks a narrow character scope against the same opposing character only", () => {
    const mine = data.filter((m) => m.option === "roll");
    const other = mine.map((m) => ({ ...m, matchup: "Peach vs Fox", cost: false }));
    expect(mineInsights(mine, { kind: "character", reference: other })[0]?.comparison).toBe(
      "same option in reference games",
    );
    expect(
      mineInsights(mine, { kind: "character", reference: other.map((m) => ({ ...m, matchup: "Peach vs Falco" })) }),
    ).toEqual([]);
    expect(mineInsights(mine, { kind: "stage", reference: other })).toEqual([]);
  });
  it("requires a reviewed population, a verified bracket, distinct eligible peers and comparable situations", () => {
    const s = { ...main.situation, conditions: { spacing: "close" } };
    const codes = Array.from({ length: 30 }, (_, i) => "peer#" + i);
    const population = {
      source: "benchmark fixture",
      representativenessReviewed: true,
      bracketByPlayer: new Map([player, ...codes].map((c) => [c, "A"])),
      decisions: codes.flatMap((code) => data.map((m) => ({ ...m, player: code }))),
    };
    expect(peerComparison(population, player, s, "roll")).toMatchObject({ players: 30, meanPlayerCostPer100: 100 });
    expect(peerComparison({ ...population, representativenessReviewed: false }, player, s, "roll")).toBeUndefined();
    expect(peerComparison(population, player, { ...s, matchup: "Marth vs Sheik" }, "roll")).toBeUndefined();
    population.bracketByPlayer.set(codes[0]!, "B");
    expect(peerComparison(population, player, s, "roll")).toBeUndefined();
    expect(peerComparison(population, "unknown", s, "roll")).toBeUndefined();
  });
  it("separates holdout matches from every offline analysis input and checks evidence before prose", () => {
    const arms = evaluationArms({
      kind: "career",
      systemPrompt: "Original",
      userPrompt: "Data",
      moments: data,
      history: { goal: "control ledge", previouslySeen: [] },
    });
    expect(arms.map((a) => a.arm)).toEqual(["T0", "T1", "T2", "T3", "T4"]);
    expect(arms[0]?.systemPrompt).toBe("Original");
    expect(arms[1]?.systemPrompt).toContain("next decision");
    expect(arms[2]?.userPrompt).not.toContain("control ledge");
    expect(arms[3]?.userPrompt).toContain("control ledge");
    expect(arms[3]?.evidence?.hasMatchedEstimate).toBe(false);
    expect(arms[4]?.evidence).toMatchObject({
      everyExampleGrounded: true,
      hasMatchedEstimate: true,
      hasMeasurement: true,
    });
    expect(arms[4]?.userPrompt).not.toContain(day(9));
    expect(arms[4]?.followup?.now.n).toBe(12);
  });
  it("confirms in later games, rejects reversals and thin data, and never pools accounts", () => {
    expect(main).toMatchObject({
      option: "roll",
      alternative: "stand",
      confidence: "medium",
      canTrain: true,
      observation: { observed: { n: 24, costs: 24 }, comparison: { n: 24, costs: 0 } },
      holdout: { observed: { n: 6, costs: 6 } },
    });
    expect(main.value?.gapPer100).toBeGreaterThan(0);
    expect(mineInsights(history(12, 9).flatMap(decisionHistory), { kind: "career", heldFrom: day(9) })).toEqual([]);
    expect(mineInsights(data.slice(0, 2), { kind: "game" })).toEqual([]);
    expect(mineInsights([...data, { ...data[0]!, player: "other#1" }], { kind: "career" })).toEqual([]);
    expect(
      mineInsights(history(36).flatMap(decisionHistory), { kind: "career", heldFrom: day(16) })[0]?.confidence,
    ).toBe("high");
  });
  it("shows a separating cue as a replay question without starting or offering a substitution", async () => {
    const rows = data.map((m) => ({
      ...m,
      state: { ...m.state, facing: m.option === "roll" ? "opponent in front" : "opponent behind" },
    }));
    const findings = mineInsights(rows, { kind: "career", practice: true, heldFrom: day(9) });
    expect(findings).toHaveLength(1);
    const review = findings[0]!;
    expect(review).toMatchObject({
      confidence: "exploratory",
      canTrain: false,
      observation: {
        contextImbalance: {
          field: "facing",
          condition: "opponent in front",
          observed: { matches: 24, n: 24 },
          comparison: { matches: 0, n: 24 },
          sharedExamples: 0,
        },
      },
    });
    expect(review.value).toBeUndefined();
    expect(verifiedRead(review)).toContain("**opponent in front** in 24 of 24");
    expect(verifiedRead(review)).toContain("0 of 24");
    expect(verifiedRead(review)).not.toMatch(/Do instead|next 20/);
    expect(findingPlan(findings, "")?.primary_finding.replacement_behavior).toBeNull();
    const db = dbFor();
    try {
      rememberFindings(db, player, findings, day(11));
      expect(await trainingView(db, player)).toMatchObject({
        active: null,
        suggestions: [],
        review: { id: review.id },
      });
      await expect(trainingView(db, player, { type: "select", id: review.id })).rejects.toThrow("no longer available");
    } finally {
      db.close();
    }
  });
  it("keeps a comparison when both sides occur equally often for both choices", () => {
    const balanced = data.map((m, i) => ({
      ...m,
      state: { ...m.state, facing: i % 4 < 2 ? "opponent in front" : "opponent behind" },
    }));
    const f = mineInsights(balanced, { kind: "career", practice: true })[0]!;
    expect(f.canTrain).toBe(true);
    expect(f.value?.sharedCells).toBeGreaterThan(0);
    expect(f.observation.contextImbalance).toBeUndefined();
  });
  it("recovers a conditional reversal hidden by equal overall costs", () => {
    const rows = data.map((m, i) =>
      i % 4 >= 2 ? { ...m, state: { spacing: "far" }, cost: !m.cost } : { ...m, state: { spacing: "close" } },
    );
    const found = mineInsights(rows, { kind: "career" });
    expect(found.some((f) => f.situation.conditions.spacing === "close" && f.option === "roll")).toBe(true);
    expect(found.some((f) => f.situation.conditions.spacing === "far" && f.option === "stand")).toBe(true);
    expect(found.some((f) => !Object.keys(f.situation.conditions).length)).toBe(false);
  });
  it("rejects matched regret without overlapping cells or with reversed matched outcomes", () => {
    const rows = data.map((m) => (m.option === "roll" ? { ...m, stage: "FD" } : m));
    expect(matchedValue(rows, "roll", "stand")).toBeUndefined();
    const mixed = [...rows, ...data.slice(0, 20).map((m) => ({ ...m, cost: !m.cost }))];
    expect(matchedValue(mixed, "roll", "stand")?.gapPer100).toBeLessThan(0);
    expect(
      mineInsights(mixed, { kind: "career" }).some(
        (f) => f.option === "roll" && f.alternative === "stand" && !f.situation.conditions.stage,
      ),
    ).toBe(false);
  });
  it("finds a change in opponent response following a punished choice without confusing the actors", () => {
    const rows = data.map(
      (m, i): Moment => ({
        ...m,
        slot: 1,
        opponent: "stable#1",
        option: i % 2 ? "jump" : "roll",
        state: {
          previous: "previous ledge choice was roll",
          feedback: i % 2 ? "roll was punished" : "roll was not punished",
        },
      }),
    );
    const f = mineInsights(rows, { kind: "scout" });
    expect(f[0]).toMatchObject({ subject: "opponent", comparison: "opponent option share", canTrain: false });
    expect(f[0]?.observation.observed).toMatchObject({ n: 24, uses: 24 });
    expect(mineInsights(data, { kind: "scout" })).toEqual([]);
  });
  it("uses separate rolling game blocks, surfaces regression and excludes undated games", () => {
    const rows = data.map((m, i) => ({ ...m, cost: i < 16 || i >= 40 }));
    expect(trajectory(rows, "roll")?.direction).toBe("cost rebounded");
    expect(
      trajectory(
        rows.map((m) => ({ ...m, date: "" })),
        "roll",
      ),
    ).toBeUndefined();
    expect(trajectory(data, "roll")?.direction).toContain("flat");
  });
  it("accepts exact evidence only and hydrates the structured fallback when the planner fabricates numbers or IDs", () => {
    const valid = { primary_finding: claimFor(main), secondary_findings: [], protected_strength: main.id };
    expect(validateSelection(JSON.stringify(valid), [main])?.primary).toEqual(main);
    for (const changed of [
      { evidence_id: "invented" },
      { observed_n: 999 },
      { observed_costs: 999 },
      { comparison_n: 999 },
      { comparison_costs: 999 },
      { madeUp: 7 },
    ]) {
      const raw = JSON.stringify({ ...valid, primary_finding: { ...valid.primary_finding, ...changed } });
      expect(validateSelection(raw, [main])).toBeUndefined();
      expect(JSON.stringify(findingPlan([main], raw))).not.toContain("999");
    }
    expect(validateSelection(JSON.stringify({ ...valid, secondary_findings: ["missing"] }), [main])).toBeUndefined();
    expect(validateSelection(JSON.stringify({ ...valid, protected_strength: "missing" }), [main])).toBeUndefined();
  });
  it("retains ranked evidence on provider failure and renders only the verified intervention and links", async () => {
    const games = history(),
      source = { scope: "career", kind: "career" as const, player, tapes: () => games, total: games.length };
    const check = await investigate(source, async () => {
      throw new Error("no JSON");
    });
    expect(check.primary?.id).toEqual(main.id);
    const opts = { systemPrompt: "Report", userPrompt: "Record", config: { ...llm.LLM_DEFAULTS, modelId: "mock" } };
    vi.spyOn(llmQueue, "enqueue").mockImplementation(async (fn) => fn());
    vi.spyOn(llm, "callLLM").mockResolvedValue("invalid");
    vi.spyOn(llm, "callLLMStream").mockImplementation(async (request, emit) => {
      expect(request.userPrompt).toContain(main.id);
      const text =
        "## The Read\nLook for their position.\n## Fix This First\n999 of 1000 {{clip:555:444}}\n## Practice Plan\nReview.";
      emit(text);
      return text;
    });
    try {
      const chunks: string[] = [];
      const result = await writeCoaching(opts, source, (c) => chunks.push(c));
      expect(chunks.join("")).toBe(result);
      expect(result).toContain("24 of 24");
      expect(result).toContain("#/game/1?frame=10");
      expect(result).toContain("## Practice Plan");
      expect(result).not.toMatch(/999|555/);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
describe("prospective training", () => {
  it("uses exactly the next 20 comparable decisions, detecting substitution without improvement", () => {
    const future = data.map((m, i) => ({ ...m, option: "stand", cost: i % 2 === 0 }));
    const start = day(1);
    const result = measureTarget({ finding: main, started: start }, [
      ...future.reverse(),
      { ...data[0]!, date: day(3), matchup: "Marth vs Falco" },
    ]);
    expect(result.now).toEqual({ n: 20, costs: 10, uses: 0 });
    expect(result.through).toBe(day(6));
    expect(result.status).toContain("without a lower");
    expect(
      measureTarget(
        { finding: main, started: start },
        future.map((m) => ({ ...m, cost: false })),
      ).status,
    ).toBe("both measures fell");
  });
  it("freezes the start date across refreshes and persists scoped history and preferences", async () => {
    const db = dbFor();
    try {
      rememberFindings(db, player, [main], day(11));
      const started = (await trainingView(db, player))!.active!.started;
      const later = new Date(Date.parse(started) + 86400000).toISOString();
      insert(db, 1, later);
      insert(db, 2, later, "wrong#5");
      insert(db, 3, started);
      for (const id of [1, 2, 3])
        db.prepare("INSERT INTO coaching_decisions VALUES(?,?)").run(id, JSON.stringify([choice(1)]));
      rememberFindings(db, player, [main], later);
      const updated = await trainingView(db, player, {
        type: "preferences",
        value: { name: "Test", tone: "technical", goal: "Ledge choices" },
      });
      expect(updated?.progress?.now.n).toBe(1);
      expect(updated?.active?.started).toBe(started);
      expect((await trainingView(db, "other#10"))?.preferences.name).toBe("");
      expect((await trainingView(db, player, { type: "finish" }))?.past[0]?.now.n).toBe(1);
      expect((await trainingView(db, player))?.preferences.name).toBe("Test");
    } finally {
      db.close();
    }
  });
});
