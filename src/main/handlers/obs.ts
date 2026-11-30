import path from "path";
import { loadConfig, saveConfig } from "../../config";
import type { CornermanLiveSnapshot } from "../../cornermanLiveStats";
import { resolveCornermanPopupSettings } from "../../cornermanPopupSettings";
import { getPerformanceHub } from "../../db";
import {
  isStragglerSnapshot,
  obsShowsInputs,
  obsSidebars,
  resolveObsOverlaySettings,
  type ObsOverlayModule,
  type ObsOverlayPayloads,
  type ObsSidebars,
} from "../../obsOverlay";
import { resolveObsRemoteSettings, type ObsActionResult, type ObsStatus } from "../../obsRemote";
import { obsSceneSetupText } from "../../obsScene";
import { resolvePlayLayout } from "../../playMode";
import { playRecentFormView } from "../../playRecentForm";
import type { SafeHandleFn } from "../ipc";
import { subscribeLiveFeed } from "../liveFeed";
import { ObsAutomation } from "../obsAutomation";
import { ObsOverlayServer } from "../obsOverlayServer";
import { ObsRemoteClient } from "../obsRemoteClient";
import { refreshObsOverlaySources, setUpObsScene } from "../obsSceneSetup";
import { getMainWindow } from "../state";
import { currentPlayRecord, setOverlayInputWatching } from "./play";

let lastAction: ObsActionResult | null = null;
/** The snapshot the overlays are showing. */
let shownStats: CornermanLiveSnapshot | null = null;
/** The sidebars as last sent, and how many sources show each overlay. */
let shownSidebars: ObsSidebars | null = null;
let clientCounts: Record<ObsOverlayModule, number> | null = null;
/** Settings that change what an overlay shows without changing who the player is. */
const LAYOUT_KEYS = new Set(["playLayout", "playFocus", "cornermanPopupLiveAlerts"]);
/** Settings that change which stored games are the player's. */
const IDENTITY_KEYS = new Set(["connectCode", "targetPlayer"]);

function obsStatus(): ObsStatus {
  return { overlay: overlay.getStatus(), remote: remote.getStatus(), lastAction };
}
function publishStatus(): void {
  const win = getMainWindow();
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  try {
    win.webContents.send("obs:status", obsStatus());
  } catch {
    // The window is closing.
  }
}

/** True while MAGI is both serving overlays and connected to OBS. */
let overlaysReachObs = false;
/**
 * The overlay server or the OBS connection changed. OBS loads a browser source
 * once, so a source opened while MAGI was closed stays blank; the moment both
 * are up, MAGI reloads the sources that point at it.
 */
function statusChanged(): void {
  publishStatus();
  const overlayStatus = overlay.getStatus();
  const ready = overlayStatus.phase === "listening" && remote.isConnected();
  const becameReady = ready && !overlaysReachObs;
  overlaysReachObs = ready;
  if (!becameReady || overlayStatus.phase !== "listening") return;
  void refreshObsOverlaySources((type, data) => remote.request(type, data), overlayStatus.port)
    .then((names) => {
      if (!names.length) return;
      lastAction = {
        ok: true,
        text: `Reloaded ${names.length} MAGI browser ${names.length === 1 ? "source" : "sources"} in OBS.`,
        at: new Date().toISOString(),
      };
      publishStatus();
    })
    .catch((error) => console.warn("[obs] Could not reload the overlay sources:", error));
}

/** The input display reads Dolphin only while a connected source is drawing the controller. */
function syncInputWatching(): void {
  setOverlayInputWatching(clientCounts ? obsShowsInputs(clientCounts, shownSidebars) : false);
}

const overlay: ObsOverlayServer = new ObsOverlayServer({
  // dist/main/main/handlers → dist/renderer. Unused in development, where Vite serves the page.
  staticDir: path.join(__dirname, "../../../renderer"),
  devServerUrl: process.env["VITE_DEV_SERVER_URL"] ?? null,
  onStatus: statusChanged,
  onClients: (counts) => {
    clientCounts = counts;
    syncInputWatching();
    refreshStored();
  },
});
const remote: ObsRemoteClient = new ObsRemoteClient({ onStatus: statusChanged });
const automation = new ObsAutomation({
  settings: () => resolveObsRemoteSettings(loadConfig()),
  connected: () => remote.isConnected(),
  request: (requestType, requestData) => remote.request(requestType, requestData),
  onResult: (result) => {
    lastAction = result;
    publishStatus();
    // A failed save usually means the buffer was stopped; show that in the status.
    if (!result.ok) void remote.refreshReplayBuffer();
  },
});

/** What was last sent for each settings-derived event, so a save that changes nothing sends nothing. */
const sent = new Map<string, string>();
function publishIfChanged<K extends "statIds" | "sidebars" | "focus" | "trends">(
  event: K,
  data: ObsOverlayPayloads[K],
): void {
  const json = JSON.stringify(data);
  if (sent.get(event) === json) return;
  sent.set(event, json);
  overlay.publish(event, data);
}

/** The session record and recent form are database reads, so they are refreshed only while a source is connected. */
function refreshStored(): void {
  if (overlay.getStatus().phase !== "listening" || overlay.clientCount() === 0) return;
  try {
    overlay.publish("record", currentPlayRecord());
    publishIfChanged("trends", playRecentFormView(getPerformanceHub()));
  } catch (error) {
    console.warn("[obs] Could not read the session record or recent form:", error);
  }
}

/** What the overlays draw from settings: the Play Mode arrangement, the chosen stats and the practice focus. */
function publishLayout(): void {
  const config = loadConfig();
  const layout = resolvePlayLayout(config.playLayout);
  shownSidebars = obsSidebars(layout, resolveCornermanPopupSettings(config).liveAlerts);
  publishIfChanged("statIds", layout.statIds);
  publishIfChanged("sidebars", shownSidebars);
  publishIfChanged("focus", config.playFocus?.trim() ?? "");
  syncInputWatching();
}

async function applyObsSettings(): Promise<void> {
  const config = loadConfig();
  const overlaySettings = resolveObsOverlaySettings(config);
  if (overlaySettings.enabled) await overlay.start(overlaySettings.port);
  else if (overlay.getStatus().phase !== "off") await overlay.stop();
  const { enabled, host, port, password } = resolveObsRemoteSettings(config);
  // A connection OBS turned down is retried when the player saves, even with the same settings.
  remote.configure({ enabled, host, port, password }, remote.getStatus().phase === "rejected");
}

let started = false;
let storedTimer: ReturnType<typeof setInterval> | null = null;
let unsubscribe: (() => void) | null = null;

/** Start the overlay server and the OBS connection if the player enabled them. */
export function startObsIntegration(): void {
  if (started) return;
  started = true;
  // What a source sees before any live session has run.
  overlay.publish("set", { active: false, opponentTag: null, wins: 0, losses: 0, gamesCount: 0 });
  overlay.publish("stats", null);
  overlay.publish("card", null);
  overlay.publish("inputStatus", { phase: "off" });
  unsubscribe = subscribeLiveFeed((event) => {
    switch (event.type) {
      case "set":
        overlay.publish("set", event.set);
        // The adjustment belongs to the session that produced it.
        if (!event.set.active) overlay.publish("card", null);
        break;
      case "stats":
        // Scene switching applies its own straggler rule (advanceObsGamePhase).
        automation.onSnapshot(event.snapshot);
        if (event.snapshot && isStragglerSnapshot(shownStats, event.snapshot)) break;
        shownStats = event.snapshot;
        overlay.publish("stats", event.snapshot);
        break;
      case "alert":
        automation.onAlert(event.event);
        overlay.publish("alert", event.event);
        break;
      case "card":
        overlay.publish("card", event.card);
        break;
      case "input":
        overlay.publish("input", event.samples);
        break;
      case "inputStatus":
        overlay.publish("inputStatus", event.status);
        break;
      case "recordChanged":
        refreshStored();
        break;
      case "configSaved":
        // Saves happen constantly (notes, layout drags); each kind of field does only its own work.
        if (event.keys.some((key) => LAYOUT_KEYS.has(key))) publishLayout();
        if (event.keys.some((key) => IDENTITY_KEYS.has(key))) refreshStored();
        if (event.keys.some((key) => key.startsWith("obs")))
          void applyObsSettings().catch((error) => console.warn("[obs] Could not apply settings:", error));
        break;
    }
  });
  // The record's window opens at 6 AM with no import to announce it.
  storedTimer = setInterval(refreshStored, 60_000);
  storedTimer.unref();
  publishLayout();
  void applyObsSettings().catch((error) => console.warn("[obs] Could not start:", error));
}

export function shutdownObsIntegration(): void {
  if (!started) return;
  started = false;
  unsubscribe?.();
  unsubscribe = null;
  if (storedTimer) clearInterval(storedTimer);
  storedTimer = null;
  automation.dispose();
  remote.dispose();
  void overlay.stop();
}

export function registerObsHandlers(safeHandle: SafeHandleFn): void {
  safeHandle("obs:status", () => obsStatus());
  // Scene names for the Settings pickers, in the order OBS lists them.
  safeHandle("obs:scenes", async () => {
    const data = await remote.request("GetSceneList");
    const scenes = Array.isArray(data.scenes) ? (data.scenes as { sceneName?: unknown; sceneIndex?: unknown }[]) : [];
    return scenes
      .filter((scene): scene is { sceneName: string; sceneIndex?: unknown } => typeof scene.sceneName === "string")
      .sort((a, b) => Number(b.sceneIndex ?? 0) - Number(a.sceneIndex ?? 0))
      .map((scene) => scene.sceneName);
  });
  // The Settings test button: one save, right now.
  safeHandle("obs:saveReplay", () => automation.saveReplay(null));
  // Build or refresh the "MAGI" scene. Adds its own scene and sources only; never switches scene.
  safeHandle("obs:setupScene", async () => {
    let result: ObsActionResult;
    try {
      if (!remote.isConnected())
        throw new Error("MAGI is not connected to OBS. Turn on Connect to OBS and save first.");
      // The scene is useless while the overlays are not being served, so the button turns them on.
      const turnedOn = !resolveObsOverlaySettings(loadConfig()).enabled;
      if (turnedOn) {
        saveConfig({ obsOverlayEnabled: true });
        await applyObsSettings();
      }
      const overlaySettings = resolveObsOverlaySettings(loadConfig());
      const setup = await setUpObsScene((type, data) => remote.request(type, data), overlaySettings.port);
      if (turnedOn) setup.notes.unshift("Turned on Serve overlays to OBS.");
      const serving = overlay.getStatus();
      if (serving.phase === "error")
        setup.notes.push(`The overlays are not being served on port ${serving.port}: ${serving.message}`);
      result = { ok: true, text: obsSceneSetupText(setup), at: new Date().toISOString() };
    } catch (error) {
      result = {
        ok: false,
        text: `Could not set up the scene: ${error instanceof Error ? error.message : String(error)}`,
        at: new Date().toISOString(),
      };
    }
    lastAction = result;
    publishStatus();
    return result;
  });
}
