import type { CornermanLiveEvent } from "../cornermanLiveEvents";
import type { CornermanLiveSnapshot } from "../cornermanLiveStats";
import {
  OBS_REPLAY_SAVE_DELAY_MS,
  OBS_REPLAY_SAVE_MAX_WAIT_MS,
  OBS_SCENE_AFTER_GAME_DELAY_MS,
  advanceObsGamePhase,
  obsSceneFor,
  shouldSaveObsReplay,
  type ObsActionResult,
  type ObsGamePhase,
  type ObsRemoteSettings,
} from "../obsRemote";
import { ObsRequestError } from "./obsRemoteClient";

/** RequestStatus codes this module words specially (obs-websocket protocol reference). */
const STATUS_OUTPUT_NOT_RUNNING = 501;
const STATUS_RESOURCE_NOT_FOUND = 600;

export interface ObsAutomationDeps {
  /** Read on every alert and game transition, so a saved change applies at once. */
  settings: () => ObsRemoteSettings;
  connected: () => boolean;
  request: (requestType: string, requestData?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /** Every request MAGI made of OBS and how it went. */
  onResult: (result: ObsActionResult) => void;
  saveDelayMs?: number;
  saveMaxWaitMs?: number;
  sceneAfterGameDelayMs?: number;
}

/**
 * What MAGI asks OBS to do during a live session: save the replay buffer after
 * a qualifying alert, and switch scenes when a game starts or ends. It acts
 * only while remote control is enabled and connected, and only on scenes the
 * player named.
 */
export class ObsAutomation {
  private phase: ObsGamePhase | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the pending save was first asked for; later alerts cannot push it past the cap. */
  private saveFirstAt = 0;
  private saveReason: string | null = null;
  private sceneTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: ObsAutomationDeps) {}

  dispose(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    if (this.sceneTimer) clearTimeout(this.sceneTimer);
    this.saveTimer = this.sceneTimer = null;
    this.phase = null;
  }

  /** A live alert fired. */
  onAlert(event: CornermanLiveEvent): void {
    const settings = this.deps.settings();
    if (!settings.enabled || !shouldSaveObsReplay(event, settings.replaySave) || !this.deps.connected()) return;
    const now = Date.now();
    const delay = this.deps.saveDelayMs ?? OBS_REPLAY_SAVE_DELAY_MS;
    let wait = delay;
    if (this.saveTimer) {
      // One clip for a burst of alerts: wait for the latest one's aftermath, within the cap.
      clearTimeout(this.saveTimer);
      const cap = this.saveFirstAt + (this.deps.saveMaxWaitMs ?? OBS_REPLAY_SAVE_MAX_WAIT_MS);
      wait = Math.max(0, Math.min(delay, cap - now));
    } else {
      this.saveFirstAt = now;
      this.saveReason = event.title;
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      const reason = this.saveReason;
      this.saveReason = null;
      void this.saveReplay(reason);
    }, wait);
    this.saveTimer.unref?.();
  }

  /** Ask OBS to save the replay buffer now. Never throws: the result says how it went. */
  async saveReplay(reason: string | null): Promise<ObsActionResult> {
    let result: ObsActionResult;
    try {
      await this.deps.request("SaveReplayBuffer");
      result = this.result(true, reason ? `Saved the replay buffer (${reason}).` : "Saved the replay buffer.");
    } catch (error) {
      result = this.result(
        false,
        error instanceof ObsRequestError && error.code === STATUS_OUTPUT_NOT_RUNNING
          ? "OBS did not save: the replay buffer is not running. Start it in OBS."
          : `OBS did not save the replay buffer: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    this.deps.onResult(result);
    return result;
  }

  /** A running-stats snapshot arrived, or the live session stopped (null). */
  onSnapshot(snapshot: CornermanLiveSnapshot | null): void {
    if (!snapshot) {
      this.phase = null;
      this.cancelSceneTimer();
      return;
    }
    const { state, transition } = advanceObsGamePhase(this.phase, snapshot);
    this.phase = state;
    if (!transition) return;
    // A new game cancels a switch still waiting from the game before it.
    this.cancelSceneTimer();
    if (transition === "started") {
      void this.switchScene("started");
      return;
    }
    this.sceneTimer = setTimeout(() => {
      this.sceneTimer = null;
      void this.switchScene("ended");
    }, this.deps.sceneAfterGameDelayMs ?? OBS_SCENE_AFTER_GAME_DELAY_MS);
    this.sceneTimer.unref?.();
  }

  private cancelSceneTimer(): void {
    if (this.sceneTimer) clearTimeout(this.sceneTimer);
    this.sceneTimer = null;
  }

  private async switchScene(transition: "started" | "ended"): Promise<void> {
    const settings = this.deps.settings();
    const sceneName = settings.enabled ? obsSceneFor(transition, settings) : null;
    if (!sceneName || !this.deps.connected()) return;
    try {
      await this.deps.request("SetCurrentProgramScene", { sceneName });
      this.deps.onResult(this.result(true, `Switched OBS to "${sceneName}".`));
    } catch (error) {
      this.deps.onResult(
        this.result(
          false,
          error instanceof ObsRequestError && error.code === STATUS_RESOURCE_NOT_FOUND
            ? `OBS has no scene named "${sceneName}".`
            : `OBS did not switch to "${sceneName}": ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }

  private result(ok: boolean, text: string): ObsActionResult {
    return { ok, text, at: new Date().toISOString() };
  }
}
