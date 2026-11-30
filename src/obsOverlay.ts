// OBS browser-source overlays: what MAGI serves on its local port. Pure module
// (types plus the runtime-import-free live-stats registry), so the main process
// and the overlay page can both bundle it.

import {
  LIVE_STAT_DEF_BY_ID,
  formatLiveStatValue,
  isCornermanLiveStatId,
  type CornermanLiveSnapshot,
  type CornermanLiveStatId,
} from "./cornermanLiveStats";
import type { CornermanLiveEvent } from "./cornermanLiveEvents";
import type { CornermanPopupLiveAlertMode } from "./cornermanPopupSettings";
import type { PlayInputSample, PlayInputStatus } from "./playInput";
import type { PlayArrangement, PlayPanel } from "./playMode";
import type { PlayRecentFormView } from "./playRecentForm";
import type { PlayRecord } from "./playRecord";

export const DEFAULT_OBS_OVERLAY_PORT = 47826;
/** Ports below this need elevated rights on some systems and belong to other services. */
export const MIN_OBS_PORT = 1024;
export const MAX_OBS_PORT = 65535;

export interface ObsOverlayModuleDef {
  label: string;
  description: string;
  /** Browser-source size the page is drawn for. Any size works: the page scales to fit. */
  width: number;
  height: number;
  /** True when the overlay stays empty until a live session is reading replays. */
  needsLive: boolean;
}

/** The overlays, in the order Settings lists them. The key is the URL path. */
export const OBS_OVERLAY_MODULES = {
  record: {
    label: "Session record",
    description: "Wins and losses since 6 AM or your last reset, and the streak from two in a row.",
    width: 420,
    height: 220,
    needsLive: false,
  },
  inputs: {
    label: "Input display",
    description: "Your controller as a GameCube wireframe. Needs Melee launched from Play Mode.",
    width: 600,
    height: 400,
    needsLive: false,
  },
  set: {
    label: "Opponent & set",
    description: "Set score, opponent tag and both characters.",
    width: 420,
    height: 220,
    needsLive: true,
  },
  stats: {
    label: "Live stats",
    description: "The stats chosen in Play Mode's Live stats module, read from the game in progress.",
    width: 520,
    height: 220,
    needsLive: true,
  },
  alerts: {
    label: "Alert popups",
    description: "Each live alert slides in as it happens and leaves after 7 seconds. Up to three at once.",
    width: 460,
    height: 330,
    needsLive: true,
  },
  left: {
    label: "Left sidebar",
    description:
      "The modules in Play Mode's left sidebar, in your order. Sized for the bar beside a 4:3 game on a 1080p canvas.",
    width: 240,
    height: 1080,
    needsLive: false,
  },
  right: {
    label: "Right sidebar",
    description:
      "The modules in Play Mode's right sidebar, in your order. Sized for the bar beside a 4:3 game on a 1080p canvas.",
    width: 240,
    height: 1080,
    needsLive: false,
  },
} as const satisfies Record<string, ObsOverlayModuleDef>;
export type ObsOverlayModule = keyof typeof OBS_OVERLAY_MODULES;
export const OBS_OVERLAY_MODULE_IDS = Object.keys(OBS_OVERLAY_MODULES) as ObsOverlayModule[];

export function parseObsOverlayModule(value: unknown): ObsOverlayModule | null {
  return typeof value === "string" && Object.hasOwn(OBS_OVERLAY_MODULES, value) ? (value as ObsOverlayModule) : null;
}

/** A usable TCP port, or `fallback` when the value is not one. */
export function normalizeObsPort(value: unknown, fallback: number): number {
  const port = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof port === "number" && Number.isInteger(port) && port >= MIN_OBS_PORT && port <= MAX_OBS_PORT
    ? port
    : fallback;
}

export interface ObsOverlaySettings {
  enabled: boolean;
  port: number;
}
/** Off until the player turns it on: MAGI opens no port by default. */
export function resolveObsOverlaySettings(config: {
  obsOverlayEnabled?: unknown;
  obsOverlayPort?: unknown;
}): ObsOverlaySettings {
  return {
    enabled: config.obsOverlayEnabled === true,
    port: normalizeObsPort(config.obsOverlayPort, DEFAULT_OBS_OVERLAY_PORT),
  };
}

/** The address to paste into an OBS Browser Source. Loopback only. */
export function obsOverlayUrl(port: number, module: ObsOverlayModule): string {
  return `http://127.0.0.1:${port}/${module}`;
}

export type ObsOverlayServerStatus =
  | { phase: "off" }
  | { phase: "listening"; port: number; clients: number }
  | { phase: "error"; port: number; message: string };

export function obsOverlayStatusText(status: ObsOverlayServerStatus): string {
  switch (status.phase) {
    case "off":
      return "Off. No port is open.";
    case "listening":
      return status.clients === 0
        ? `Serving on port ${status.port}. No browser source is connected.`
        : `Serving on port ${status.port}. ${status.clients} browser ${status.clients === 1 ? "source" : "sources"} connected.`;
    case "error":
      return `Could not serve on port ${status.port}: ${status.message}`;
  }
}

// ── What the page receives ────────────────────────────────────────────

/** The live set, without the opponent's database key. */
export interface ObsOverlaySet {
  active: boolean;
  opponentTag: string | null;
  wins: number;
  losses: number;
  gamesCount: number;
}

/** Cornerman's between-games adjustment, as the window receives it. */
export interface ObsOverlayCard {
  text: string;
  gameNumber: number;
  opponentTag: string;
}

/** One Play Mode sidebar as a stream shows it. */
export interface ObsSidebar {
  /** Modules in order, without the ones a stream never shows. */
  panels: PlayPanel[];
}
/**
 * The width a stream sidebar is drawn for; the page scales it to its source's
 * width. It is fixed, not the sidebar's width in the window: a sidebar dragged
 * wide there would otherwise have its text shrunk to fit a 240-pixel bar.
 */
export const OBS_SIDEBAR_DESIGN_WIDTH = 250;
export interface ObsSidebars {
  left: ObsSidebar;
  right: ObsSidebar;
  /** Which live alerts the Cornerman module lists: the window's own setting. */
  liveAlerts: CornermanPopupLiveAlertMode;
}

/** One server-sent event per key. Every one but the moments (`input`, `alert`)
 *  is also the current state, replayed to a source when it connects. */
export interface ObsOverlayPayloads {
  record: PlayRecord;
  set: ObsOverlaySet;
  stats: CornermanLiveSnapshot | null;
  statIds: CornermanLiveStatId[];
  sidebars: ObsSidebars;
  focus: string;
  trends: PlayRecentFormView | null;
  card: ObsOverlayCard | null;
  inputStatus: PlayInputStatus;
  input: PlayInputSample[];
  alert: CornermanLiveEvent;
}
export type ObsOverlayEventName = keyof ObsOverlayPayloads;
export const OBS_OVERLAY_EVENT_NAMES: readonly ObsOverlayEventName[] = [
  "record",
  "set",
  "stats",
  "statIds",
  "sidebars",
  "focus",
  "trends",
  "card",
  "inputStatus",
  "input",
  "alert",
];
/** Things that happen, not states: never replayed to a source that connects later. */
export const OBS_MOMENT_EVENTS: ReadonlySet<ObsOverlayEventName> = new Set(["input", "alert"]);
/** Overlays that can draw the controller, and so receive its samples. */
export const OBS_INPUT_MODULES: ReadonlySet<ObsOverlayModule> = new Set(["inputs", "left", "right"]);

/** One server-sent event. JSON never contains a raw newline, so one data line is enough. */
export function obsOverlaySse<K extends ObsOverlayEventName>(event: K, data: ObsOverlayPayloads[K]): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * True when `next` is the FINAL snapshot of a game other than the one in
 * progress: the previous game's tracker flushing its end just after a new game
 * started. Showing it would replace the live game's numbers with the last
 * game's. (The window applies the same rule in useCornermanLiveStats.)
 */
export function isStragglerSnapshot(
  current: Pick<CornermanLiveSnapshot, "gameKey" | "phase"> | null,
  next: Pick<CornermanLiveSnapshot, "gameKey" | "phase">,
): boolean {
  return current !== null && current.phase === "live" && next.phase === "ended" && next.gameKey !== current.gameKey;
}

// ── What the page draws ───────────────────────────────────────────────

export interface ObsStatTile {
  id: CornermanLiveStatId;
  label: string;
  /** Formatted exactly as Play Mode's Live stats module formats it; "—" when undefined so far. */
  value: string;
}

/** The chosen stats for the player the session is tracking. Empty when there is
 *  no game, or when the snapshot marks no player as the target. */
export function obsStatTiles(
  snapshot: CornermanLiveSnapshot | null,
  statIds: readonly CornermanLiveStatId[],
): ObsStatTile[] {
  const target = snapshot?.players.find((player) => player.isTarget);
  if (!target) return [];
  return statIds.map((id) => {
    const def = LIVE_STAT_DEF_BY_ID[id];
    const value = target.stats.find((stat) => stat.id === id);
    return { id, label: def.label, value: value ? formatLiveStatValue(def, value) : "—" };
  });
}

/**
 * How the stat tiles are laid out in the overlay's fixed box: up to four sit
 * two to a row at full size; more than that use more columns and rows and are
 * drawn smaller (`scale`, 1 = full size) so every chosen stat still fits.
 */
export function obsStatGrid(count: number): { columns: number; scale: number } {
  const columns = count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : 4;
  const rows = Math.max(1, Math.ceil(count / columns));
  return { columns, scale: Math.min(1, 2 / rows, 2 / columns) };
}

/** `?stats=lCancelRate,neutralWins` on the overlay URL: known ids in the order
 *  given, without repeats. Null when the parameter names none, so the page
 *  falls back to the stats chosen in Play Mode. */
export function parseObsStatIds(param: string | null | undefined): CornermanLiveStatId[] | null {
  if (!param) return null;
  const ids = [...new Set(param.split(",").map((id) => id.trim()))].filter(isCornermanLiveStatId);
  return ids.length ? ids : null;
}

export interface ObsSetMatchup {
  you: { tag: string; character: string };
  opponent: { tag: string; character: string };
}

/** Both characters of the game the snapshot describes. Null unless it is a
 *  two-player game with exactly one player marked as the target. */
export function obsSetMatchup(snapshot: CornermanLiveSnapshot | null): ObsSetMatchup | null {
  if (!snapshot || snapshot.players.length !== 2) return null;
  const you = snapshot.players.find((player) => player.isTarget);
  const opponent = snapshot.players.find((player) => !player.isTarget);
  if (!you || !opponent) return null;
  return {
    you: { tag: you.tag, character: you.character },
    opponent: { tag: opponent.tag, character: opponent.character },
  };
}

// ── Stream sidebars ───────────────────────────────────────────────────

/**
 * Modules a stream sidebar never shows, wherever they sit in Play Mode: the
 * Oracle is a conversation you type into, and the notebook is private.
 */
export const OBS_SIDEBAR_HIDDEN_PANELS: readonly PlayPanel[] = ["oracle", "notes"];

/**
 * Play Mode's two sidebars as a stream shows them: the same modules in the
 * same order, minus the hidden ones and the ones folded to their title (a
 * title bar with nothing under it says nothing to a viewer). A sidebar hidden
 * in the window is still served: the browser source is what shows it.
 */
export function obsSidebars(layout: PlayArrangement, liveAlerts: CornermanPopupLiveAlertMode): ObsSidebars {
  const side = (sidebar: PlayArrangement["left"]): ObsSidebar => ({
    panels: sidebar.panels.filter(
      (id) => !OBS_SIDEBAR_HIDDEN_PANELS.includes(id) && !layout.collapsedPanels.includes(id),
    ),
  });
  return { left: side(layout.left), right: side(layout.right), liveAlerts };
}

/** Whether any connected source is drawing the controller, which is what keeps MAGI reading Dolphin. */
export function obsShowsInputs(counts: Record<ObsOverlayModule, number>, sidebars: ObsSidebars | null): boolean {
  if (counts.inputs > 0) return true;
  if (!sidebars) return false;
  return (
    (counts.left > 0 && sidebars.left.panels.includes("inputs")) ||
    (counts.right > 0 && sidebars.right.panels.includes("inputs"))
  );
}

// ── Alerts ────────────────────────────────────────────────────────────

/** How long a popup stays, and how long the Cornerman module lists an alert (the window's own 20 seconds). */
export const OBS_ALERT_POPUP_MS = 7000;
export const OBS_ALERT_SIDEBAR_MS = 20000;
/** The part of an alert's time spent animating out. */
export const OBS_ALERT_LEAVE_MS = 400;
export const MAX_OBS_ALERT_POPUPS = 3;
export const MAX_OBS_SIDEBAR_ALERTS = 4;

export type ObsAlertLevel = "all" | "high";
/** `?level=all` on the popup address also shows minor alerts; anything else keeps the highlights. */
export function parseObsAlertLevel(param: string | null | undefined): ObsAlertLevel {
  return param === "all" ? "all" : "high";
}
export function shouldShowObsAlert(event: Pick<CornermanLiveEvent, "importance">, level: ObsAlertLevel): boolean {
  return level === "all" || event.importance === "high";
}

/**
 * An alert worded for viewers. The window addresses the player as "You"; on a
 * stream that reads as the viewer, so it becomes the player's tag (or their
 * character when the replay carries no tag). Nothing else about the alert changes.
 */
export function obsAlertText(
  event: Pick<
    CornermanLiveEvent,
    | "title"
    | "body"
    | "actorTag"
    | "actorCharacter"
    | "actorIsTarget"
    | "victimTag"
    | "victimCharacter"
    | "victimIsTarget"
  >,
): { title: string; body: string } {
  const name = event.actorIsTarget
    ? event.actorTag || event.actorCharacter
    : event.victimIsTarget
      ? event.victimTag || event.victimCharacter
      : null;
  return { title: event.title, body: name ? event.body.replace(/\bYou\b/g, name) : event.body };
}

/**
 * Whether an alert is good or bad news for the player being tracked. An alert
 * belongs to the player who did it, except a self-destruct and a shield break,
 * whose actor is the player it happened to.
 */
export function obsAlertTone(event: Pick<CornermanLiveEvent, "type" | "actorIsTarget">): "good" | "bad" {
  const happenedToActor = event.type === "self-destruct" || event.type === "shield-break";
  return event.actorIsTarget !== happenedToActor ? "good" : "bad";
}

/**
 * Add an alert to the ones on screen. An alert already there (same id) is
 * replaced in place of being shown twice, and the list keeps the `max` newest.
 */
export function addObsAlert<T extends { id: string }>(
  list: readonly T[],
  alert: T,
  max: number,
  order: "newest-first" | "oldest-first",
): T[] {
  const others = list.filter((item) => item.id !== alert.id);
  return order === "newest-first" ? [alert, ...others].slice(0, max) : [...others, alert].slice(-max);
}

// ── What a source holds ───────────────────────────────────────────────

/** Everything a connected source has been told, minus the moments. */
export interface ObsOverlayState {
  record: PlayRecord | null;
  set: ObsOverlaySet | null;
  stats: CornermanLiveSnapshot | null;
  statIds: CornermanLiveStatId[];
  sidebars: ObsSidebars | null;
  focus: string;
  trends: PlayRecentFormView | null;
  card: ObsOverlayCard | null;
  inputStatus: PlayInputStatus;
}
export const EMPTY_OBS_OVERLAY_STATE: ObsOverlayState = {
  record: null,
  set: null,
  stats: null,
  statIds: [],
  sidebars: null,
  focus: "",
  trends: null,
  card: null,
  inputStatus: { phase: "off" },
};

/** Whether the set module has anything to say: a live session with an opponent, or a game in progress. */
export function obsSetHasContent(state: Pick<ObsOverlayState, "set" | "stats">): boolean {
  return Boolean(state.set?.active && (state.set.opponentTag || obsSetMatchup(state.stats)));
}

/**
 * The modules of one sidebar that have something to show right now, in order.
 * A module with nothing to show is left out entirely, so a stream never shows
 * an empty card. `alertCount` is how many alerts the Cornerman module is listing.
 */
export function obsVisibleSidebarPanels(
  side: "left" | "right",
  state: ObsOverlayState,
  alertCount: number,
  statIds: readonly CornermanLiveStatId[] | null = null,
): PlayPanel[] {
  const panels = state.sidebars?.[side].panels ?? [];
  return panels.filter((id) => {
    switch (id) {
      case "record":
        return state.record !== null;
      case "inputs":
        return true;
      case "set":
        return obsSetHasContent(state);
      case "stats":
        return obsStatTiles(state.stats, statIds ?? state.statIds).length > 0;
      case "trends":
        return state.trends !== null;
      case "focus":
        return state.focus !== "";
      case "coaching":
        return alertCount > 0 || state.card !== null;
      default:
        return false;
    }
  });
}
