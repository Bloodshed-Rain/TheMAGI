import type { GameSummary, PlayerSlot } from "./types.js";

type Identity = { tag: string; connectCode: string };

// A code identifies an account. A name, even one identical to a code, cannot
// override it. Keep every digit so two different accounts never collapse.
export function matchPlayer<T extends Identity>(players: readonly T[], identifier: string): T | null {
  const id = identifier.trim().toLowerCase();
  if (!id || ["unknown", "no tag", "player"].includes(id)) return null;
  const field = id.includes("#") ? "connectCode" : "tag";
  let match: T | null = null;
  for (const player of players) {
    if (player[field]?.trim().toLowerCase() !== id) continue;
    if (match) return null;
    match = player;
  }
  return match;
}

export function matchPlayerSlot(game: GameSummary, identifier: string): PlayerSlot | null {
  const player = matchPlayer(game.players, identifier);
  if (!player) return null;
  return player === game.players[0] ? 0 : 1;
}

export function findPlayerIdx(game: GameSummary, identifier: string): PlayerSlot {
  const slot = matchPlayerSlot(game, identifier);
  if (slot === null) {
    throw new Error("No unique player match in replay. Check your Slippi connect code or exact tag in Settings.");
  }
  return slot;
}
