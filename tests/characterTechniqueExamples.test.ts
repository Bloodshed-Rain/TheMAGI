import { describe, it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readCharacterTechniqueExamples } from "../src/characterTechniqueReplayQuery";
import { validateTechniqueKey } from "../src/characterTechniqueExamples";

describe("character replay examples", () => {
  it("rejects invalid stat keys before constructing a query", () => {
    for (const key of ["x') OR 1=1 --", "a.b", "", null]) expect(() => validateTechniqueKey(key)).toThrow();
    expect(validateTechniqueKey("kenCombos")).toBe("kenCombos");
  });
  it("filters by your character and count, and keeps saved clips separate from game counts", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`CREATE TABLE games(id INTEGER PRIMARY KEY,replay_path TEXT,opponent_tag TEXT,opponent_character TEXT,player_character TEXT,played_at TEXT);
      CREATE TABLE character_signature_stats(game_id INTEGER,signature_json TEXT);
      CREATE TABLE conversions(id INTEGER, game_id INTEGER, attacker_is_player INTEGER,start_frame INTEGER,end_frame INTEGER,moves_json TEXT,did_kill INTEGER);
      CREATE TABLE highlights(id INTEGER,game_id INTEGER,character TEXT,type TEXT,start_frame INTEGER,timestamp TEXT);
      INSERT INTO games VALUES(1,'/missing/game.slp','One','Fox','Marth','2026-01-01'),(2,'/missing/game2.slp','Two','Marth','Fox','2026-01-02'),(3,'/missing/game3.slp','Three','Fox','Marth','2026-01-03');
      INSERT INTO character_signature_stats VALUES(1,'{"kenCombos":3,"chainGrabs":2}'),(2,'{"kenCombos":9}'),(3,'{"kenCombos":0}');
      INSERT INTO conversions VALUES(11,1,1,600,750,'[{"frame":600,"moveId":14},{"frame":630,"moveId":14},{"frame":660,"moveId":17}]',1);
      INSERT INTO highlights VALUES(1,1,'Marth','ken-combo',600,'0:10'),(2,1,'Fox','ken-combo',700,'0:11'),(3,1,'Marth','big-combo',800,'0:13');`);
      const rows = readCharacterTechniqueExamples(db, "Marth", "kenCombos");
      expect(rows).toHaveLength(1);
      expect(rows[0]!.count).toBe(3);
      expect(rows[0]!.moments).toHaveLength(1);
      expect(rows[0]!.moments[0]!.startFrame).toBe(540);
      expect(rows[0]!.replayAvailable).toBe(false);
      expect(readCharacterTechniqueExamples(db, "Marth", "chainGrabs")[0]!.moments).toEqual([]);
      expect(readCharacterTechniqueExamples(db, "Marth", "neverRecorded")).toEqual([]);
    } finally {
      db.close();
    }
  });
  it("cuts clips for stats beyond the named combos, and falls back to highlights only where frames decide", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`CREATE TABLE games(id INTEGER PRIMARY KEY,replay_path TEXT,opponent_tag TEXT,opponent_character TEXT,player_character TEXT,played_at TEXT);
      CREATE TABLE character_signature_stats(game_id INTEGER,signature_json TEXT);
      CREATE TABLE conversions(id INTEGER, game_id INTEGER, attacker_is_player INTEGER,start_frame INTEGER,end_frame INTEGER,moves_json TEXT,did_kill INTEGER);
      CREATE TABLE highlights(id INTEGER,game_id INTEGER,character TEXT,type TEXT,start_frame INTEGER,timestamp TEXT);
      INSERT INTO games VALUES(1,'/missing/puff.slp','One','Fox','Puff','2026-02-01'),(2,'/missing/link.slp','Two','Marth','Link','2026-02-02');
      INSERT INTO character_signature_stats VALUES(1,'{"restKills":1,"restAttempts":1,"bairStrings":1,"longestBairString":4}'),(2,'{"dairSpikeKills":1,"upSmashKills":1,"boomerangCount":2}');
      INSERT INTO conversions VALUES
        (21,1,1,300,520,'[{"frame":300,"moveId":15,"damage":10},{"frame":330,"moveId":15,"damage":9},{"frame":360,"moveId":15,"damage":9},{"frame":390,"moveId":15,"damage":8}]',0),
        (22,1,1,900,960,'[{"frame":900,"moveId":16,"damage":12},{"frame":930,"moveId":21,"damage":28}]',1),
        (23,1,0,1200,1260,'[{"frame":1200,"moveId":21,"damage":28}]',1),
        (31,2,1,400,470,'[{"frame":400,"moveId":19,"damage":8},{"frame":440,"moveId":11,"damage":16}]',1),
        (32,2,1,800,830,'[{"frame":800,"moveId":17,"damage":22}]',1);
      INSERT INTO highlights VALUES(5,2,'Link','spike-kill',800,'0:13');`);
      const puff = (key: string) => readCharacterTechniqueExamples(db, "Puff", key)[0]!.moments;
      expect(puff("restKills")).toEqual([{ id: -22, startFrame: 870, endFrame: 1020, timestamp: "0:15" }]);
      expect(puff("restAttempts")).toHaveLength(1);
      expect(puff("bairStrings")).toEqual([{ id: -21, startFrame: 240, endFrame: 480, timestamp: "0:05" }]);
      // The game's longest string was four back airs: the clip is the combo that reached four.
      expect(puff("longestBairString").map((m) => m.id)).toEqual([-21]);

      const link = (key: string) => readCharacterTechniqueExamples(db, "Link", key)[0]!.moments;
      expect(link("upSmashKills").map((m) => m.id)).toEqual([-31]);
      expect(link("boomerangCount").map((m) => m.id)).toEqual([-31]);
      // A down air kill is only a spike with the victim offstage and dying off the bottom. The
      // hit list cannot show that, so the clip comes from the saved highlight, not from conversion 32.
      expect(link("dairSpikeKills")).toEqual([{ id: 5, startFrame: 740, endFrame: 920, timestamp: "0:13" }]);
    } finally {
      db.close();
    }
  });
});
