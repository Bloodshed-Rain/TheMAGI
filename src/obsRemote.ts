// OBS remote control over obs-websocket 5.x: settings, the rules that decide
// when MAGI acts, and status wording. Pure module (type-only imports), shared
// by the main process and Settings. The socket itself is main/obsRemoteClient.ts.

import type { CornermanLiveEvent } from "./cornermanLiveEvents";
import type { CornermanLiveSnapshot } from "./cornermanLiveStats";
import { normalizeObsPort } from "./obsOverlay";

/** OBS's own default (Tools → WebSocket Server Settings). */
export const DEFAULT_OBS_REMOTE_PORT = 4455;
export const DEFAULT_OBS_REMOTE_HOST = "127.0.0.1";

/** Which live alerts save the replay buffer. */
export type ObsReplaySaveMode = "off" | "mine" | "all";
export const OBS_REPLAY_SAVE_MODES: Record<ObsReplaySaveMode, string> = {
  off: "Never",
  mine: "My highlights",
  all: "Every highlight",
};

export interface ObsRemoteSettings {
  enabled: boolean;
  host: string;
  port: number;
  /** Null when OBS has authentication turned off. */
  password: string | null;
  replaySave: ObsReplaySaveMode;
  /** Scene to switch to when a game starts; null leaves the scene alone. */
  sceneInGame: string | null;
  /** Scene to switch to when a game ends; null leaves the scene alone. */
  sceneBetweenGames: string | null;
}

/** A hostname or IPv4 address, or the loopback default when the value is not one. */
export function normalizeObsHost(value: unknown): string {
  const host = typeof value === "string" ? value.trim() : "";
  return /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(host) ? host : DEFAULT_OBS_REMOTE_HOST;
}

const sceneName = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** Off until the player turns it on. */
export function resolveObsRemoteSettings(config: {
  obsRemoteEnabled?: unknown;
  obsRemoteHost?: unknown;
  obsRemotePort?: unknown;
  obsRemotePassword?: unknown;
  obsReplaySave?: unknown;
  obsSceneInGame?: unknown;
  obsSceneBetweenGames?: unknown;
}): ObsRemoteSettings {
  return {
    enabled: config.obsRemoteEnabled === true,
    host: normalizeObsHost(config.obsRemoteHost),
    port: normalizeObsPort(config.obsRemotePort, DEFAULT_OBS_REMOTE_PORT),
    password:
      typeof config.obsRemotePassword === "string" && config.obsRemotePassword ? config.obsRemotePassword : null,
    replaySave: config.obsReplaySave === "mine" || config.obsReplaySave === "all" ? config.obsReplaySave : "off",
    sceneInGame: sceneName(config.obsSceneInGame),
    sceneBetweenGames: sceneName(config.obsSceneBetweenGames),
  };
}

// ── Replay buffer ─────────────────────────────────────────────────────

/**
 * How long after a qualifying alert the buffer is saved. The alert fires when
 * the conversion closes or the stock is lost, so saving at once would end the
 * clip on that frame; the wait keeps what follows in it.
 */
export const OBS_REPLAY_SAVE_DELAY_MS = 4000;
/** Alerts that keep arriving push the save back, but never further than this after the first. */
export const OBS_REPLAY_SAVE_MAX_WAIT_MS = 12000;
/** How long the in-game scene stays up after the game ends, so the finish is not cut off. */
export const OBS_SCENE_AFTER_GAME_DELAY_MS = 3000;

/**
 * Whether a live alert saves the replay buffer. Only high-importance alerts
 * qualify. "mine" keeps the ones where the tracked player is the one who did
 * it, and leaves out the two alerts whose actor is the player it happened TO:
 * a self-destruct, and a shield break (the alert names whose shield broke; the
 * replay does not establish who broke it).
 */
export function shouldSaveObsReplay(
  event: Pick<CornermanLiveEvent, "type" | "importance" | "actorIsTarget">,
  mode: ObsReplaySaveMode,
): boolean {
  if (mode === "off" || event.importance !== "high") return false;
  if (mode === "all") return true;
  return event.actorIsTarget && event.type !== "self-destruct" && event.type !== "shield-break";
}

// ── Scene switching ───────────────────────────────────────────────────

export interface ObsGamePhase {
  gameKey: string;
  phase: "live" | "ended";
}
export type ObsGameTransition = "started" | "ended";

/**
 * Follow the live-stats stream and report when a game starts or ends.
 *
 * A session that attaches to a game already over reports nothing: no game
 * ended while MAGI was watching. A FINAL snapshot for a different game than
 * the one in progress is a straggler from the previous game and is ignored,
 * so it cannot flip the scene back mid-game.
 */
export function advanceObsGamePhase(
  previous: ObsGamePhase | null,
  snapshot: Pick<CornermanLiveSnapshot, "gameKey" | "phase">,
): { state: ObsGamePhase; transition: ObsGameTransition | null } {
  const state: ObsGamePhase = { gameKey: snapshot.gameKey, phase: snapshot.phase };
  if (!previous) return { state, transition: snapshot.phase === "live" ? "started" : null };
  if (previous.gameKey !== snapshot.gameKey) {
    if (snapshot.phase === "live") return { state, transition: "started" };
    return previous.phase === "live" ? { state: previous, transition: null } : { state, transition: null };
  }
  if (previous.phase === snapshot.phase) return { state, transition: null };
  return { state, transition: snapshot.phase === "live" ? "started" : "ended" };
}

export function obsSceneFor(
  transition: ObsGameTransition,
  settings: Pick<ObsRemoteSettings, "sceneInGame" | "sceneBetweenGames">,
): string | null {
  return transition === "started" ? settings.sceneInGame : settings.sceneBetweenGames;
}

// ── Status ────────────────────────────────────────────────────────────

/** "unavailable": OBS has no replay buffer to query (it is not enabled in OBS's Output settings). */
export type ObsReplayBufferState = "active" | "stopped" | "unavailable";

export type ObsRemoteStatus =
  | { phase: "off" }
  | { phase: "connecting"; host: string; port: number }
  | {
      phase: "connected";
      host: string;
      port: number;
      obsVersion: string | null;
      /** Null until OBS has answered. */
      replayBuffer: ObsReplayBufferState | null;
    }
  /** OBS could not be reached; MAGI keeps trying. */
  | { phase: "unreachable"; host: string; port: number }
  /** OBS answered and turned the connection down; MAGI waits for new settings. */
  | { phase: "rejected"; host: string; port: number; reason: ObsRejection };

export type ObsRejection =
  /** OBS asks for a password and none is saved. */
  | "password-required"
  | "wrong-password"
  /** OBS's WebSocket server is older than protocol 5 (OBS before 28). */
  | "unsupported"
  /** Someone ended the session from OBS's connected-clients list. */
  | "kicked";

const OBS_REJECTION_TEXT: Record<ObsRejection, string> = {
  "password-required":
    "OBS asks for a password. Enter the server password from Tools → WebSocket Server Settings and save.",
  "wrong-password":
    "OBS turned the password down. Enter the server password from Tools → WebSocket Server Settings and save.",
  unsupported:
    "This OBS's WebSocket server is too old. MAGI needs obs-websocket 5, which is built into OBS 28 and newer.",
  kicked: "OBS ended the connection. Save Settings to connect again.",
};

export function obsRemoteStatusText(status: ObsRemoteStatus): string {
  switch (status.phase) {
    case "off":
      return "Off.";
    case "connecting":
      return `Connecting to OBS at ${status.host}:${status.port}…`;
    case "unreachable":
      return `No answer from OBS at ${status.host}:${status.port}. Open OBS and enable Tools → WebSocket Server Settings; MAGI keeps trying.`;
    case "rejected":
      return OBS_REJECTION_TEXT[status.reason];
    case "connected": {
      const version = status.obsVersion ? `OBS ${status.obsVersion}` : "OBS";
      const buffer =
        status.replayBuffer === "active"
          ? " Replay buffer is running."
          : status.replayBuffer === "stopped"
            ? " Replay buffer is stopped; start it in OBS for saves to work."
            : status.replayBuffer === "unavailable"
              ? " Replay buffer is not enabled in OBS (Settings → Output → Replay Buffer)."
              : "";
      return `Connected to ${version} at ${status.host}:${status.port}.${buffer}`;
    }
  }
}

/** The last thing MAGI asked OBS to do, for the Settings status line. */
export interface ObsActionResult {
  ok: boolean;
  text: string;
  /** ISO time. */
  at: string;
}

export interface ObsStatus {
  overlay: import("./obsOverlay").ObsOverlayServerStatus;
  remote: ObsRemoteStatus;
  lastAction: ObsActionResult | null;
}
