/** Play Mode's session record: wins and losses over one sitting, read from the
 *  results stored for imported games. Nothing here re-derives a result; a game
 *  counts exactly as the Library shows it. */

/** Local hour at which a new day of play begins. A count that rolled over at
 *  midnight would zero itself in the middle of a late session. */
export const PLAY_RECORD_DAY_START_HOUR = 6;

export interface PlayRecordGame {
  /** `games.played_at`: the replay's own start time. */
  playedAt: string | null;
  result: "win" | "loss" | "draw";
}

export interface PlayRecordStreak {
  type: "win" | "loss";
  count: number;
}

export interface PlayRecordTally {
  wins: number;
  losses: number;
  /** Games in the window stored as neither a win nor a loss (a quit inside 30
   *  seconds, a tie). They are part of neither number. */
  undecided: number;
  /** Consecutive identical results ending at the most recent decided game in
   *  the window. Undecided games neither extend nor end it. */
  streak: PlayRecordStreak | null;
}

export interface PlayRecord extends PlayRecordTally {
  /** ISO time the window opens. A game counts when it STARTED at or after it. */
  since: string;
  /** True when `since` is a reset the player pressed, false when it is the
   *  start of the current day of play. */
  fromReset: boolean;
  /** False when the profile has no tag or connect code: nothing is counted,
   *  because a stored result cannot be attributed to the player. */
  identified: boolean;
}

/** A streak is worth a line from two in a row; one result is not a streak. */
export const PLAY_RECORD_MIN_STREAK = 2;

/** "3 wins in a row", or null when there is no streak to show. */
export function playRecordStreakText(streak: PlayRecordStreak | null): string | null {
  if (!streak || streak.count < PLAY_RECORD_MIN_STREAK) return null;
  return `${streak.count} ${streak.type === "win" ? "wins" : "losses"} in a row`;
}

/** Where the count starts: the latest of the day start and the player's reset.
 *  A reset from a previous day of play, in the future, or unreadable is ignored. */
export function playRecordWindowStart(resetAt: unknown, now: Date): { since: Date; fromReset: boolean } {
  const dayStart = new Date(now.getTime());
  dayStart.setHours(PLAY_RECORD_DAY_START_HOUR, 0, 0, 0);
  if (dayStart.getTime() > now.getTime()) dayStart.setDate(dayStart.getDate() - 1);
  const reset = typeof resetAt === "string" ? Date.parse(resetAt) : NaN;
  if (Number.isFinite(reset) && reset > dayStart.getTime() && reset <= now.getTime())
    return { since: new Date(reset), fromReset: true };
  return { since: dayStart, fromReset: false };
}

/** A `played_at` date prefix no game inside the window can sort below, for a
 *  cheap SQL pre-filter. Two days of slack covers every UTC offset a replay
 *  timestamp can carry; `tallyPlayRecord` does the exact comparison. */
export function playRecordQueryFloor(since: Date): string {
  return new Date(since.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Count the games that started at or after `sinceMs`. A game with no start
 *  time, or one that does not parse, is left out: when it was played cannot be
 *  established. */
export function tallyPlayRecord(games: readonly PlayRecordGame[], sinceMs: number): PlayRecordTally {
  const inWindow: { at: number; result: PlayRecordGame["result"] }[] = [];
  for (const game of games) {
    const at = game.playedAt ? Date.parse(game.playedAt) : NaN;
    if (Number.isFinite(at) && at >= sinceMs) inWindow.push({ at, result: game.result });
  }
  // Newest first by parsed time; text order is not time order across formats.
  // The sort is stable, so games at the same instant keep the caller's order.
  inWindow.sort((a, b) => b.at - a.at);

  const tally: PlayRecordTally = { wins: 0, losses: 0, undecided: 0, streak: null };
  let streakOpen = true;
  for (const { result } of inWindow) {
    if (result === "win") tally.wins += 1;
    else if (result === "loss") tally.losses += 1;
    else {
      tally.undecided += 1;
      continue;
    }
    if (!streakOpen) continue;
    if (!tally.streak) tally.streak = { type: result, count: 1 };
    else if (tally.streak.type === result) tally.streak.count += 1;
    else streakOpen = false;
  }
  return tally;
}
