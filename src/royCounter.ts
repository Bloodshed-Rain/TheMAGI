// Slippi records Down B (21) as a move on damage, never just for entering
// the Counter stance. Callers must first select conversions landed by Roy.
interface Hit {
  frame: number;
  moveId: number;
  damage?: number;
  playerIndex?: number;
}

export function isRoyCounterHit(hit: Hit, playerIndex?: number): hit is Hit & { damage: number } {
  return (
    hit.moveId === 21 &&
    Number.isInteger(hit.frame) &&
    Number.isFinite(hit.damage) &&
    (hit.damage ?? 0) > 0 &&
    (playerIndex === undefined || hit.playerIndex === playerIndex)
  );
}

// Saved move lists have no port. Only use those from attacker_is_player = 1.
export function royCounterHits(moves: Hit[], startPercent: number, didKill: boolean, playerIndex?: number) {
  let percent = startPercent;
  return moves.flatMap((hit, index) => {
    const before = percent;
    percent += hit.damage ?? 0;
    if (!isRoyCounterHit(hit, playerIndex)) return [];
    return [
      { frame: hit.frame, damage: hit.damage, startPercent: before, didKill: didKill && index === moves.length - 1 },
    ];
  });
}
