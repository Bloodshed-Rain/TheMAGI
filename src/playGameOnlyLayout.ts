import type { GameOnlyPanelMode, PlaySide } from "./playMode";
export const MIN_GAME_ONLY_PANEL_WIDTH = 160;
/** How the unused width beside the game is offered to pinned panels: a bar on
 * each side of a centered game, one bar with the game against the other edge,
 * or nothing wide enough to read. */
export type GameOnlyBars = "both" | "single" | "none";
/** Measure only the unused space around the largest 4:3 game, independently
 * of panel presence. Pinned panels must never steal pixels from the game.
 * When half of that space is too narrow for a panel (16:10 and 3:2 screens),
 * all of it goes to one bar instead of none: the game keeps its size and only
 * moves sideways. */
export function gameOnlyLayout(width: number, height: number, mode: GameOnlyPanelMode) {
  const w = Number.isFinite(width) ? Math.max(0, width) : 0;
  const h = Number.isFinite(height) ? Math.max(0, height) : 0;
  const gameWidth = Math.min(w, (h * 4) / 3);
  const unused = Math.max(0, w - gameWidth);
  const gutter = unused / 2;
  const bars: GameOnlyBars =
    gutter >= MIN_GAME_ONLY_PANEL_WIDTH ? "both" : unused >= MIN_GAME_ONLY_PANEL_WIDTH ? "single" : "none";
  return {
    gameWidth,
    gameHeight: (gameWidth * 3) / 4,
    gutter,
    bars,
    barWidth: bars === "both" ? gutter : bars === "single" ? unused : 0,
    autoHide: mode === "auto-hide" || bars === "none",
  };
}
/** The single bar goes where the player keeps their modules: on the left only
 * when the right sidebar is empty and the left one is not. */
export function gameOnlySingleSide(leftPanels: number, rightPanels: number): PlaySide {
  return rightPanels === 0 && leftPanels > 0 ? "left" : "right";
}
