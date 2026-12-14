import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import type { GameFrameEvents } from "./pipeline/types.js";
import type { ReplayTape, TapeEvent } from "./pipeline/replayInvestigation.js";
import { relativeDecisions, studyHabitLabel } from "./pipeline/replayInvestigation.js";
import { habitDecision, type Decision } from "./pipeline/decisionEvents.js";
import type { HabitSituation } from "./pipeline/frameEvents.js";
import type { BackfillCandidate } from "./db.js";

export const STUDY_SCHEMA = `
  CREATE TABLE IF NOT EXISTS coaching_decisions (
    game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
    records TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS coaching_development (
    player TEXT PRIMARY KEY, data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS coaching_movement (
    game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
    last_frame INTEGER NOT NULL, dashes_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS coaching_predictions (
    scope_key TEXT PRIMARY KEY, through_date TEXT NOT NULL, checks_json TEXT NOT NULL
  );`;

export function saveStudyMovement(db: Database.Database, gameId: number, e: GameFrameEvents, slot: number) {
  if (e.decisions) {
    db.prepare("INSERT OR REPLACE INTO coaching_decisions(game_id,records) VALUES(?,?)").run(
      gameId,
      JSON.stringify(relativeDecisions(e.decisions, slot)),
    );
  }
  if (!e.dashes || e.lastRecordedFrame == null) return;
  const events: TapeEvent[] = e.dashes.map(([f, who, action]) => [f, (who === slot ? "you: " : "opponent: ") + action]);
  db.prepare("INSERT OR REPLACE INTO coaching_movement(game_id,last_frame,dashes_json) VALUES(?,?,?)").run(
    gameId,
    e.lastRecordedFrame,
    JSON.stringify(events),
  );
}

export type ArchiveScope = "character" | "stage" | "opponent" | "career" | "day";
export interface StudySource {
  kind?: ArchiveScope | "game" | "set" | "scout" | "oracle";
  player?: string;
  reference?: () => Iterable<ReplayTape>;
  scope: string;
  total: number;
  tapes: () => Iterable<ReplayTape>;
}

/** Project old event tables as the same chronological evidence used for a newly
 * parsed game. Non-indexed movement is unknown. The last observed event is a
 * conservative lower bound for the end of an older replay. */
export function archiveStudy(
  db: Database.Database,
  scope: ArchiveScope,
  value = "",
  reference?: { player: string; before?: string; after?: string; exclude?: number[] },
): StudySource & { revision: string; missing: BackfillCandidate[] } {
  const filters = {
    character: "g.player_character = ?",
    stage: "g.stage = ?",
    opponent: "(g.opponent_tag = ? OR g.opponent_connect_code = ?)",
    career: "1",
    day: "date(g.played_at,'localtime') = ?",
  };
  const args = scope === "career" ? [] : scope === "opponent" ? [value, value] : [value];
  if (reference) {
    args.push(reference.player, reference.before ?? "", reference.after ?? "", JSON.stringify(reference.exclude ?? []));
  }
  const games = db
    .prepare(
      `SELECT g.id,g.played_at date,g.player_character || ' vs ' || g.opponent_character matchup,
     g.stage,g.events_version version,m.game_id motion,d.game_id detailed,g.replay_path replayPath,g.replay_hash replayHash,
     lower(trim(g.player_connect_code)) player,lower(trim(g.opponent_connect_code)) opponent,g.player_tag playerName,
     COALESCE(NULLIF(g.player_connect_code,''),g.player_tag) playerTag FROM games g LEFT JOIN coaching_movement m ON m.game_id=g.id
     LEFT JOIN coaching_decisions d ON d.game_id=g.id
     WHERE ${filters[scope]} ${reference ? "AND lower(trim(g.player_connect_code)) = ? AND julianday(g.played_at)<julianday(coalesce(nullif(?,''),'9999-12-31')) AND julianday(g.played_at)>julianday(coalesce(nullif(?,''),'1900-01-01')) AND g.id NOT IN (SELECT value FROM json_each(?))" : ""}
     ORDER BY julianday(g.played_at),g.id`,
    )
    .all(...args) as (BackfillCandidate & {
    player: string;
    opponent: string;
    playerName: string;
    detailed: number | null;
    date: string | null;
    matchup: string;
    stage: string;
    version: number | null;
    motion: number | null;
  })[];
  const player = games[0]?.player && games.every((g) => g.player === games[0]!.player) ? games[0].player : "";
  const ids = "game_id IN (SELECT value FROM json_each(@ids))";
  const events = db.prepare(`
    SELECT game_id id,frame,is_player actor,option action,situation FROM habit_instances WHERE ${ids}
    UNION ALL SELECT game_id,start_frame,whiffer_is_player,'whiff / ' || attack_label,NULL FROM whiff_events WHERE ${ids}
    UNION ALL SELECT game_id,block_frame,defender_is_player,'blocked / ' || attack_label,NULL FROM shield_blocks WHERE ${ids}
    UNION ALL SELECT game_id,start_frame,attacker_is_player,'opening',NULL FROM conversions WHERE ${ids}
    UNION ALL SELECT game_id,end_frame,NULL,'stock loss',NULL FROM stock_deaths WHERE died=1 AND end_frame IS NOT NULL AND ${ids}
  `);
  const motion = db.prepare(`SELECT game_id id,last_frame,dashes_json FROM coaching_movement WHERE ${ids}`);
  const decisions = db.prepare(`SELECT game_id id,records FROM coaching_decisions WHERE ${ids}`);
  const hasLegacy =
    games.some((g) => g.detailed == null) &&
    db.prepare("SELECT 1 FROM pragma_table_info('habit_instances') WHERE name='punished'").get();
  const legacy = hasLegacy
    ? db.prepare(
        `SELECT game_id id,frame,is_player,situation,option,percent,cornered,pressured,punished FROM habit_instances WHERE ${ids} ORDER BY game_id,frame`,
      )
    : null;
  const missing = games.filter((g) => g.motion == null || g.detailed == null || (g.version ?? 0) < 3);
  const take = Math.min(4, missing.length);
  return {
    missing: Array.from(
      { length: take },
      (_, i) => missing[Math.round((i * (missing.length - 1)) / Math.max(1, take - 1))]!,
    ),
    revision: createHash("sha256")
      .update(JSON.stringify(games.map((g) => [g.id, g.version, !!g.motion, !!g.detailed, g.player, g.replayHash])))
      .digest("hex")
      .slice(0, 16),
    kind: scope,
    player,
    ...(player && scope !== "career" && !reference
      ? {
          reference: () =>
            archiveStudy(db, "career", "", {
              player,
              exclude: games.map((g) => g.id),
              ...(scope === "day" ? { before: games[0]!.date ?? "" } : {}),
            }).tapes(),
        }
      : {}),
    scope: scope + (value ? " " + value : ""),
    total: games.length,
    *tapes() {
      for (let i = 0; i < games.length; i += 48) {
        const batch = games.slice(i, i + 48);
        // v3 corrected the stage boundary used by several event detectors.
        const eligible = batch.filter((g) => (g.version ?? 0) >= 3);
        if (!eligible.length) continue;
        const params = { ids: JSON.stringify(eligible.map((g) => g.id)) };
        const byGame = new Map<number, Decision[]>();
        for (const r of decisions.iterate(params) as Iterable<{ id: number; records: string }>)
          byGame.set(r.id, JSON.parse(r.records));
        if (legacy) {
          const older = eligible.filter((g) => !byGame.has(g.id)).map((g) => g.id);
          if (older.length)
            for (const r of legacy.iterate({ ids: JSON.stringify(older) }) as Iterable<{
              id: number;
              frame: number;
              is_player: number;
              situation: HabitSituation;
              option: string;
              percent: number;
              cornered: number;
              pressured: number;
              punished: number;
            }>) {
              const list = byGame.get(r.id) ?? [];
              list.push(
                habitDecision({
                  playerSlot: r.is_player ? 0 : 1,
                  situation: r.situation,
                  frame: r.frame,
                  option: r.option,
                  percent: r.percent,
                  pressured: !!r.pressured,
                  cornered: !!r.cornered,
                  punished: !!r.punished,
                }),
              );
              byGame.set(r.id, list);
            }
        }
        const group = new Map<number, TapeEvent[]>();
        for (const row of events.iterate(params) as Iterable<{
          id: number;
          frame: number;
          actor: number | null;
          action: string;
          situation: string | null;
        }>) {
          const rows = group.get(row.id) ?? [];
          const action = row.situation ? studyHabitLabel(row.situation, row.action) : row.action;
          rows.push([row.frame, (row.actor == null ? "" : row.actor ? "you: " : "opponent: ") + action]);
          group.set(row.id, rows);
        }
        const movements = new Map(
          (motion.all(params) as { id: number; last_frame: number; dashes_json: string }[]).map((row) => [row.id, row]),
        );
        for (const g of eligible) {
          const log = group.get(g.id) ?? [];
          const m = movements.get(g.id);
          if (m) for (const event of JSON.parse(m.dashes_json) as TapeEvent[]) log.push(event);
          log.sort((a, b) => a[0] - b[0]);
          if (log.length || byGame.get(g.id)?.length)
            yield {
              replayId: g.id,
              label: "Replay #" + g.id,
              date: g.date,
              matchup: g.matchup,
              stage: g.stage,
              player: g.player ?? "",
              opponent: g.opponent ?? "",
              playerName: g.playerName ?? "",
              decisions: byGame.get(g.id) ?? [],
              movement: !!m,
              lastFrame: m?.last_frame ?? log[log.length - 1]?.[0] ?? -Infinity,
              events: log,
            };
        }
      }
    },
  };
}
