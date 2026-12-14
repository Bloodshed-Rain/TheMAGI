import { describe, expect, it, vi } from "vitest";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type Database from "better-sqlite3";
import { Frames, SlippiGame, State } from "@slippi/slippi-js/node";
import { archiveStudy, saveStudyMovement, STUDY_SCHEMA } from "../src/coachingArchive";
import { investigate, gameStudy, writeCoaching } from "../src/investigativeCoaching";
import * as llm from "../src/llm";
import { llmQueue } from "../src/llmQueue";
import { exactStudySlot, predictionCounter, readChecks, replayTape, type ReplayCheck, type ReplayTape, type TapeEvent } from "../src/pipeline/replayInvestigation";
import { processGame } from "../src/pipeline/processGame";

const check: ReplayCheck = {cue:"opponent: dash away from opponent", response:"you: dash toward opponent", outcome:"opponent: opening", frames:15,prediction:"more"};
const alternative = "you: blocked / nair";
const vocab = new Set([check.cue,check.response,check.outcome,alternative]);
function tape(events: TapeEvent[], extra: Partial<ReplayTape> = {}): ReplayTape {
  return {label:"Game 1",stage:"Battlefield",matchup:"Marth vs Fox",date:"2026-01-01",movement:true,lastFrame:900,
    events:events.sort((a,b) => a[0]-b[0]),...extra};
}
function controlled(opposite=false): TapeEvent[] {
  return Array.from({length:6},(_,i) => {
    const f = 50+i*100; const responds = i % 2 === 0;
    const rows:TapeEvent[]=[[f,check.cue],[f+15,responds ? check.response : alternative]];
    if (responds !== opposite) rows.push([f+16,check.outcome]);
    return rows;
  }).flat();
}
function measure(games:ReplayTape[],plan=check) {
  const c=predictionCounter(plan); games.forEach(c.observe); return c.measure();
}

describe("LLM-selected replay comparisons",() => {
  it("uses both cohorts, runs the proposed prediction backwards too, and retains contrary examples",() => {
    const positive = measure([tape(controlled())]);
    expect(positive.withResponse).toEqual({windows:3,outcomes:3});
    expect(positive.withoutResponse).toEqual({windows:3,outcomes:0});
    expect(positive.result).toMatch(/matches predicted/);
    expect(measure([tape(controlled(true))]).result).toBe("opposite direction");
    expect(measure([tape(controlled()),tape(controlled(true))]).result).toBe("no difference");
    expect(measure([tape(controlled(),{movement:false})]).eligibleGames).toBe(0);
    expect(measure([tape(controlled())],{...check,stage:"Dream Land"}).eligibleGames).toBe(0);
  });
  it("separates time windows, discards incomplete/stock-crossing episodes and never pairs across games",() => {
    const a=tape([[10,check.cue],[10,check.response],[15,check.cue],[25,check.outcome],
      [100,"stock loss"],[100,check.cue],[107,check.response],[120,check.outcome],[150,check.cue],[160,"stock loss"],
      [200,check.cue],[205,check.response]],{lastFrame:215});
    expect(measure([a,tape([[219,check.outcome]])])).toMatchObject({withResponse:{windows:0,outcomes:0},withoutResponse:{windows:1,outcomes:0},result:"too few comparisons"});
  });
  it("compares explicit alternatives, excluding mixed and neither cases",() => {
    const rows=controlled().concat([[62,alternative],[700,check.cue]]);
    const res=measure([tape(rows)],{...check,alternative});
    expect(res.withResponse.windows).toBe(2); expect(res.withoutResponse.windows).toBe(3);
    expect(res.examples["alternative, no recorded outcome"]?.[0]?.moment).toContain("alternative f");
  });
  it("rejects malformed plans, invented events, unknown scopes and unbounded windows",() => {
    expect(readChecks("SQL",vocab)).toEqual([]);
    for (const invalid of [{cue:"made up"}, {frames:800}, {stage:"incorrect"}, {alternative:check.response}])
      expect(readChecks(JSON.stringify([{...check,...invalid}]),vocab)).toEqual([]);
    expect(readChecks(JSON.stringify([check]),vocab)).toEqual([check]);
  });
  it("retrieves evidence outside the planner excerpts and tests saved predictions only on later replays",async () => {
    const games=[tape(controlled(),{replayId:1}),tape(controlled(true),{replayId:2,date:"2026-01-02",label:"Replay #2"})];
    const ask=vi.fn(async()=>JSON.stringify([check]));
    const result=await investigate({scope:"career",total:2,tapes:()=>games},ask,{through:"2026-01-01",checks:[check]});
    expect(ask).toHaveBeenCalledOnce();
    const payload=JSON.parse(result.evidence.split("REPLAY CHECKS\n")[1]!);
    expect(payload.results[0].result).toBe("no difference");
    expect(payload.laterReplayChecks[0]).toMatchObject({eligibleGames:1,result:"opposite direction"});
    expect(result.checks).toEqual([]);
    expect([...result.clips.values()].some(link=>link.includes("#/game/2?frame="))).toBe(true);
    expect((await investigate({scope:"game",total:0,tapes:()=>[]},ask)).evidence).toBe("");
    expect(ask).toHaveBeenCalledOnce();
  });
  it("hides later games from the planner, then checks whether the proposed relationship reverses",async()=>{
    const games=Array.from({length:8},(_,i)=>tape(controlled(i>=6),{label:"game-"+i,date:`2026-01-0${i+1}`}));
    const ask=vi.fn(async (_system:string,user:string)=>{
      const input=JSON.parse(user);
      expect(input.excerpts.join(" ")).not.toContain("game-6");
      expect(input.excerpts.join(" ")).not.toContain("game-7");
      return JSON.stringify([check]);
    });
    const result=await investigate({scope:"career",total:8,tapes:()=>games},ask);
    const payload=JSON.parse(result.evidence.split("REPLAY CHECKS\n")[1]!);
    expect(payload.results[0].result).toMatch(/matches predicted/);
    expect(payload.heldOutChecks[0].result).toBe("opposite direction");
    expect(result.checks).toEqual([]);
  });
  it("streams only the final report, resolves verified clip references, and rechecks its saved prediction",async()=>{
    const db=new DatabaseSync(":memory:");
    db.exec(STUDY_SCHEMA);
    const memory={db:db as unknown as Database.Database,key:"career"};
    const opts:llm.CallLLMOptions={systemPrompt:"Career format",userPrompt:"Career data",config:{...llm.LLM_DEFAULTS,modelId:"mock"}};
    const games=[tape(controlled(),{replayId:7})];
    const source={scope:"career",total:1,tapes:()=>games};
    vi.spyOn(llmQueue,"enqueue").mockImplementation(async fn=>fn());
    const planner=vi.spyOn(llm,"callLLM").mockResolvedValueOnce(JSON.stringify([check])).mockResolvedValueOnce("[]");
    const streamer=vi.spyOn(llm,"callLLMStream").mockImplementation(async (request,onChunk)=>{
      expect(request.systemPrompt).toContain("Career format");
      expect(request.userPrompt).toContain("REPLAY CHECKS");
      onChunk("coaching");
      return "Replay {{clip:7:50}} {{clip:999:123}}";
    });
    try {
      const onChunk=vi.fn();
      const report=await writeCoaching(opts,source,onChunk,memory);
      expect(report).toContain("#/game/7?frame=50"); expect(report).not.toContain("999");
      expect(onChunk.mock.calls).toEqual([["coaching"]]);
      expect(db.prepare("SELECT scope_key FROM coaching_predictions").get()?.scope_key).toBe("career");
      games.push(tape(controlled(true),{replayId:8,date:"2026-02-01"}));
      await writeCoaching(opts,source,onChunk,memory);
      expect(streamer.mock.calls[1]![0].userPrompt).toContain("opposite direction");
      await writeCoaching(opts,source,onChunk,memory,undefined,"between-games");
      expect(planner).toHaveBeenCalledTimes(2);
      expect(streamer).toHaveBeenCalledTimes(3);
    } finally {vi.restoreAllMocks();db.close();}
  });
});

describe("Slippi replay and archive coverage",() => {
  const file=path.join(__dirname,"fixtures/game1.slp");
  const result=processGame(file,1);
  it("grounds every dash in measured frames and attributes it to the selected seat",() => {
    const raw=new SlippiGame(file), frames=raw.getFrames(), ports=raw.getSettings()!.players.map(p=>p.playerIndex);
    const dashes=result.frameEvents.dashes!;
    expect(dashes.length).toBeGreaterThan(5);
    for (const [f,slot,label] of dashes) {
      const idx=ports[slot]!, other=ports[1-slot]!;
      const now=frames[f]!.players[idx]!.post!, prev=frames[f-1]!.players[idx]!.post!;
      expect(now.actionStateId).toBe(State.DASH); expect(prev.actionStateId).not.toBe(State.DASH);
      const toRight=frames[f-1]!.players[other]!.post!.positionX! > prev.positionX!;
      expect(label).toBe((now.positionX!>prev.positionX!) === toRight ? "dash toward opponent" : "dash away from opponent");
    }
    const [f,slot,action]=dashes[0]!;
    expect(replayTape(result,slot,"Game 1").events).toContainEqual([f,"you: "+action]);
    expect(replayTape(result,slot===0?1:0,"Game 1").events).toContainEqual([f,"opponent: "+action]);
    expect(exactStudySlot(result,"unresolved tag")).toBeNull();
    expect([...gameStudy([result],"unresolved tag").tapes()]).toHaveLength(0);
    expect(result.frameEvents.lastRecordedFrame).toBeGreaterThan(Frames.FIRST_PLAYABLE);
  });
  it("keeps character/stage/opponent filters, old records, and missing movement distinct",() => {
    const db=new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE games(id INTEGER PRIMARY KEY,played_at,stage,player_character,opponent_character,player_tag,player_connect_code,opponent_tag,opponent_connect_code,events_version,replay_path,replay_hash);
      INSERT INTO games VALUES(1,'2026-01-01','BF','Fox','Marth','You','','A','A#1',3,'p','h'),(2,'2026-01-02','FD','Marth','Fox','You','','B','B#1',3,'p2','h2'),(3,'2026-01-03','BF','Fox','Falco','You','','C','C#1',1,'p3','h3');
      CREATE TABLE habit_instances(game_id,frame,is_player,situation,option);
      CREATE TABLE whiff_events(game_id,start_frame,whiffer_is_player,attack_label);
      CREATE TABLE shield_blocks(game_id,block_frame,defender_is_player,attack_label);
      CREATE TABLE conversions(game_id,start_frame,attacker_is_player);
      CREATE TABLE stock_deaths(game_id,end_frame,victim_is_player,died);
      INSERT INTO conversions VALUES(1,1,1),(2,3,0);
      ${STUDY_SCHEMA}`);
    const sql=db as unknown as Database.Database;
    try {
      saveStudyMovement(sql,1,result.frameEvents,0);
      const career=archiveStudy(sql,"career");
      expect(career.total).toBe(3);
      expect([...career.tapes()].map(g=>[g.replayId,g.movement])).toEqual([[1,true],[2,false]]);
      expect([...archiveStudy(sql,"character","Marth").tapes()].map(g=>g.replayId)).toEqual([2]);
      expect([...archiveStudy(sql,"opponent","A#1").tapes()].map(g=>g.replayId)).toEqual([1]);
      expect([...archiveStudy(sql,"stage","FD").tapes()][0]?.events).toEqual([[3,"opponent: opening"]]);
      expect(archiveStudy(sql,"stage","nonexistent").total).toBe(0);
    } finally {db.close();}
  });
});
