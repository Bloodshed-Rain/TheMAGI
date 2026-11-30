// The scene MAGI can build in OBS: the game at 4:3 in the middle of the canvas,
// the two stream sidebars in the bars beside it, and alert popups over the game.
// Pure module: where everything goes. main/obsSceneSetup.ts asks OBS to make it.

import { OBS_OVERLAY_MODULES, obsOverlayUrl, type ObsOverlayModule } from "./obsOverlay";

export const OBS_SCENE_NAME = "MAGI";
/** Source names are prefixed so they cannot collide with the player's own sources. */
export const OBS_SCENE_SOURCES = {
  game: "MAGI Game",
  left: "MAGI Left sidebar",
  right: "MAGI Right sidebar",
  alerts: "MAGI Alerts",
} as const;
export type ObsSceneSourceKey = keyof typeof OBS_SCENE_SOURCES;

/** A bar narrower than this cannot hold a readable sidebar, so none is added. */
export const MIN_OBS_SIDEBAR_BAR = 120;

export interface ObsSceneBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ObsScenePlan {
  canvas: { width: number; height: number };
  /** The largest 4:3 box that fits the canvas, centered. The capture is fitted inside it. */
  game: ObsSceneBox;
  /** Null when the canvas leaves no usable bar beside the game. */
  left: ObsSceneBox | null;
  right: ObsSceneBox | null;
  alerts: ObsSceneBox;
}

/** Where each source goes on a canvas of this size. */
export function planObsScene(canvas: { width: number; height: number }): ObsScenePlan {
  const width = Math.max(1, Math.round(canvas.width));
  const height = Math.max(1, Math.round(canvas.height));
  const gameWidth = Math.min(width, Math.round((height * 4) / 3));
  const gameHeight = gameWidth === width ? Math.min(height, Math.round((width * 3) / 4)) : height;
  const bar = Math.floor((width - gameWidth) / 2);
  const game = { x: bar, y: Math.floor((height - gameHeight) / 2), width: gameWidth, height: gameHeight };
  const sidebars = bar >= MIN_OBS_SIDEBAR_BAR;
  // The popups keep their designed proportions and grow with the canvas (designed for 1080 lines).
  const scale = height / 1080;
  const margin = Math.round(24 * scale);
  return {
    canvas: { width, height },
    game,
    left: sidebars ? { x: 0, y: 0, width: bar, height } : null,
    right: sidebars ? { x: width - bar, y: 0, width: bar, height } : null,
    alerts: {
      x: game.x + margin,
      y: game.y + margin,
      width: Math.max(1, Math.round(OBS_OVERLAY_MODULES.alerts.width * scale)),
      height: Math.max(1, Math.round(OBS_OVERLAY_MODULES.alerts.height * scale)),
    },
  };
}

/** Settings of one MAGI browser source: the overlay address at the size of its box. */
export function obsBrowserSourceSettings(
  port: number,
  module: ObsOverlayModule,
  box: ObsSceneBox,
): { url: string; width: number; height: number } {
  return { url: obsOverlayUrl(port, module), width: box.width, height: box.height };
}

/** True when an OBS window value (`title:class:executable`) belongs to a Dolphin executable. */
function isDolphinWindow(value: string): boolean {
  return /dolphin\.exe$/i.test(value.slice(value.lastIndexOf(":") + 1));
}

/**
 * How likely a Dolphin window is to be the one showing the game, from its
 * title; higher is likelier, 0 is not a Dolphin window at all. Slippi's
 * Dolphin keeps two windows open during a game: its menu, titled exactly
 * "Dolphin", and the game, titled "Faster Melee - Slippi (version)". With the
 * status line turned on, the game's title also carries " | " separators.
 */
export function dolphinWindowRank(value: unknown): number {
  if (typeof value !== "string" || !isDolphinWindow(value)) return 0;
  const title = value.slice(0, value.indexOf(":"));
  if (title.includes(" | ")) return 4;
  if (/melee|slippi/i.test(title)) return 3;
  return title.trim().toLowerCase() === "dolphin" ? 1 : 2;
}

/**
 * Pick Dolphin's game window from the windows OBS offers for a Window Capture.
 * Each value is OBS's `title:class:executable` (a colon inside a part is
 * written `#3A`), so the executable is whatever follows the last colon. Null
 * when Dolphin is not open.
 */
export function pickDolphinWindow(items: readonly { itemValue?: unknown }[]): string | null {
  let best: string | null = null;
  for (const item of items) {
    if (dolphinWindowRank(item.itemValue) > dolphinWindowRank(best)) best = item.itemValue as string;
  }
  return best;
}

export interface ObsSceneSetupResult {
  sceneName: string;
  canvas: { width: number; height: number };
  /** Source names made by this run, and ones that already existed and were updated. */
  created: string[];
  updated: string[];
  /** What the player still has to do or should know, one sentence each. */
  notes: string[];
}

/** One line for the Settings status. */
export function obsSceneSetupText(result: ObsSceneSetupResult): string {
  const did = result.created.length ? "Set up" : "Updated";
  const summary = `${did} the "${result.sceneName}" scene in OBS (${result.canvas.width} × ${result.canvas.height}). Switch to it in OBS when you are ready.`;
  return [summary, ...result.notes].join(" ");
}
