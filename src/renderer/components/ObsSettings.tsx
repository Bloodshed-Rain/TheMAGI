import { useEffect, useState } from "react";
import { Card } from "./ui/Card";
import {
  DEFAULT_OBS_OVERLAY_PORT,
  MAX_OBS_PORT,
  MIN_OBS_PORT,
  OBS_OVERLAY_MODULES,
  OBS_OVERLAY_MODULE_IDS,
  obsOverlayStatusText,
  obsOverlayUrl,
  resolveObsOverlaySettings,
  type ObsOverlayModule,
} from "../../obsOverlay";
import {
  DEFAULT_OBS_REMOTE_HOST,
  DEFAULT_OBS_REMOTE_PORT,
  OBS_REPLAY_SAVE_DELAY_MS,
  OBS_REPLAY_SAVE_MODES,
  OBS_SCENE_AFTER_GAME_DELAY_MS,
  obsRemoteStatusText,
  resolveObsRemoteSettings,
  type ObsReplaySaveMode,
  type ObsStatus,
} from "../../obsRemote";

/** The OBS fields of the config as Settings holds them. */
export interface ObsConfigFields {
  obsOverlayEnabled?: boolean | null;
  obsOverlayPort?: number | null;
  obsRemoteEnabled?: boolean | null;
  obsRemoteHost?: string | null;
  obsRemotePort?: number | null;
  /** Presence flag from the main process; the password itself never reaches the renderer. */
  obsRemotePassword?: true | null;
  obsReplaySave?: ObsReplaySaveMode | null;
  obsSceneInGame?: string | null;
  obsSceneBetweenGames?: string | null;
}

interface ObsSettingsProps {
  config: ObsConfigFields;
  onChange: (patch: ObsConfigFields) => void;
  /** Pending password edit: undefined = untouched, null = remove the saved one, text = replace it. */
  password: string | null | undefined;
  onPassword: (value: string | null | undefined) => void;
}

const REPLAY_SAVE_HELP: Record<ObsReplaySaveMode, string> = {
  off: "MAGI never saves the replay buffer.",
  mine: "High-importance live alerts where you are the one who landed it. Self-destructs and shield breaks are left out.",
  all: "Every high-importance live alert, whichever player it belongs to.",
};

const portValue = (text: string): number | null => (text.trim() ? Number(text) : null);

/** Settings → OBS: browser-source overlays and remote control. Changes apply on Save Settings. */
export function ObsSettings({ config, onChange, password, onPassword }: ObsSettingsProps) {
  const [status, setStatus] = useState<ObsStatus | null>(null);
  const [scenes, setScenes] = useState<string[]>([]);
  const [copied, setCopied] = useState<ObsOverlayModule | null>(null);
  const [testing, setTesting] = useState(false);
  const [settingUp, setSettingUp] = useState(false);

  useEffect(() => {
    let alive = true;
    void window.clippi
      .obsStatus()
      .then((current) => {
        if (alive) setStatus(current);
      })
      .catch(() => {});
    const off = window.clippi.onObsStatus(setStatus);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const connected = status?.remote.phase === "connected";
  useEffect(() => {
    if (!connected) {
      setScenes([]);
      return;
    }
    let alive = true;
    void window.clippi
      .obsScenes()
      .then((names) => {
        if (alive) setScenes(names);
      })
      .catch(() => {
        if (alive) setScenes([]);
      });
    return () => {
      alive = false;
    };
  }, [connected]);

  const overlay = resolveObsOverlaySettings(config);
  const remote = resolveObsRemoteSettings(config);
  const portOutOfRange = (value: number | null | undefined) =>
    value != null && !(Number.isInteger(value) && value >= MIN_OBS_PORT && value <= MAX_OBS_PORT);

  const copy = async (module: ObsOverlayModule) => {
    try {
      await navigator.clipboard.writeText(obsOverlayUrl(overlay.port, module));
      setCopied(module);
      setTimeout(() => setCopied((current) => (current === module ? null : current)), 1500);
    } catch {
      setCopied(null);
    }
  };

  const setUpScene = async () => {
    setSettingUp(true);
    try {
      // The result arrives with the next status message.
      await window.clippi.obsSetupScene();
      // The button turns Serve overlays on when it was off; show that, so a later save does not undo it.
      const stored = await window.clippi.loadConfig();
      if (stored?.obsOverlayEnabled === true) onChange({ obsOverlayEnabled: true });
    } catch {
      // Reported through the status line.
    } finally {
      setSettingUp(false);
    }
  };

  const testSave = async () => {
    setTesting(true);
    try {
      // The result arrives with the next status message.
      await window.clippi.obsSaveReplay();
    } catch {
      // Reported through the status line.
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <Card title="Browser-source overlays">
        <div className="obs-settings">
          <p className="settings-help">
            MAGI can serve its stream modules to OBS on this computer. In OBS, add a Browser Source and paste one of the
            addresses below. Each page has a transparent background and scales to fill the source at any size.
          </p>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={overlay.enabled}
              onChange={(e) => onChange({ obsOverlayEnabled: e.target.checked })}
            />
            <span>
              <strong>Serve overlays to OBS</strong>
              <small>
                Opens one port on 127.0.0.1. Only programs on this computer can reach it, and nothing can be changed
                through it.
              </small>
            </span>
          </label>
          <div className="settings-field">
            <label htmlFor="obs-overlay-port">Port</label>
            <input
              id="obs-overlay-port"
              type="number"
              min={MIN_OBS_PORT}
              max={MAX_OBS_PORT}
              value={config.obsOverlayPort ?? ""}
              placeholder={String(DEFAULT_OBS_OVERLAY_PORT)}
              onChange={(e) => onChange({ obsOverlayPort: portValue(e.target.value) })}
            />
            {portOutOfRange(config.obsOverlayPort) && (
              <p className="settings-help" role="alert">
                Use a port from {MIN_OBS_PORT} to {MAX_OBS_PORT}. Until then MAGI uses {DEFAULT_OBS_OVERLAY_PORT}.
              </p>
            )}
          </div>
          <p className="settings-help" role="status">
            {status ? obsOverlayStatusText(status.overlay) : "Checking…"}
          </p>
          <ul className="obs-overlay-list">
            {OBS_OVERLAY_MODULE_IDS.map((id) => {
              const def = OBS_OVERLAY_MODULES[id];
              return (
                <li key={id}>
                  <div>
                    <strong>{def.label}</strong>
                    <small>
                      {def.description} Suggested size {def.width} × {def.height}.
                    </small>
                    <code>{obsOverlayUrl(overlay.port, id)}</code>
                  </div>
                  <button type="button" className="btn" onClick={() => void copy(id)}>
                    {copied === id ? "Copied" : "Copy address"}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="settings-help">
            Add <code>?panel=1</code> to an address for a dark backing, and <code>?align=left</code> or{" "}
            <code>?align=right</code> to move the content to an edge. Live stats shows the stats chosen in Play Mode’s
            Live stats module; <code>?stats=lCancelRate,neutralWins</code> picks them for the stream alone.
          </p>
          <p className="settings-help">
            The two sidebars follow Play Mode’s Customize: move a module there and the stream moves with it. A module
            with nothing to show is left out, and so are folded modules, the Oracle and the notebook. Alert popups show
            high-importance alerts; <code>?level=all</code> adds the minor ones and <code>?valign=bottom</code> stacks
            them from the bottom of the source. On a stream an alert names you by your tag where the app says “You”.
          </p>
          <p className="settings-help">
            Opponent &amp; set, Live stats, alerts and the Cornerman module fill in during a live session (Cornerman
            enabled under Play Mode settings). The input display needs Melee launched from Play Mode. While MAGI is
            closed every overlay is empty.
          </p>
        </div>
      </Card>

      <Card title="OBS remote control">
        <div className="obs-settings">
          <p className="settings-help">
            MAGI can connect to OBS’s WebSocket server to save the replay buffer on a highlight and to switch scenes
            when a game starts or ends. In OBS 28 or newer, open Tools → WebSocket Server Settings and enable the
            server.
          </p>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={remote.enabled}
              onChange={(e) => onChange({ obsRemoteEnabled: e.target.checked })}
            />
            <span>
              <strong>Connect to OBS</strong>
              <small>
                MAGI only does what is set below: it saves the replay buffer, switches to the scenes you name, and
                builds the MAGI scene when you press the button.
              </small>
            </span>
          </label>
          <div className="settings-field">
            <label htmlFor="obs-remote-host">OBS address and port</label>
            <div className="settings-row">
              <input
                id="obs-remote-host"
                value={config.obsRemoteHost ?? ""}
                placeholder={`${DEFAULT_OBS_REMOTE_HOST} (this computer)`}
                onChange={(e) => onChange({ obsRemoteHost: e.target.value || null })}
              />
              <input
                aria-label="OBS WebSocket port"
                type="number"
                min={MIN_OBS_PORT}
                max={MAX_OBS_PORT}
                style={{ maxWidth: 120 }}
                value={config.obsRemotePort ?? ""}
                placeholder={String(DEFAULT_OBS_REMOTE_PORT)}
                onChange={(e) => onChange({ obsRemotePort: portValue(e.target.value) })}
              />
            </div>
            <p className="settings-help">
              Leave the address empty when OBS runs on this computer. For a second streaming PC, enter its name or IP
              address.
            </p>
          </div>
          <div className="settings-field">
            <label htmlFor="obs-remote-password">Server password</label>
            <div className="settings-row">
              <input
                id="obs-remote-password"
                type="password"
                autoComplete="off"
                value={password ?? ""}
                placeholder={
                  password === null
                    ? "Will be removed when you save"
                    : config.obsRemotePassword
                      ? "Saved. Type to replace it."
                      : "Leave empty if OBS has authentication turned off"
                }
                onChange={(e) => onPassword(e.target.value || undefined)}
              />
              {config.obsRemotePassword && password !== null && (
                <button type="button" className="btn" onClick={() => onPassword(null)}>
                  Remove
                </button>
              )}
            </div>
            <p className="settings-help">
              Shown in OBS under Tools → WebSocket Server Settings → Show Connect Info. MAGI stores it in its config
              file on this computer and sends OBS only a hash of it.
            </p>
          </div>
          <p className="settings-help" role="status">
            {status ? obsRemoteStatusText(status.remote) : "Checking…"}
            {status?.lastAction && (
              <>
                <br />
                {new Date(status.lastAction.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} ·{" "}
                {status.lastAction.text}
              </>
            )}
          </p>

          <div className="settings-field">
            <label id="obs-scene-setup-label">Scene setup</label>
            <button
              type="button"
              className="btn btn-primary"
              aria-describedby="obs-scene-setup-help"
              disabled={!connected || settingUp}
              onClick={() => void setUpScene()}
            >
              {settingUp ? "Setting up…" : "Create the MAGI scene in OBS"}
            </button>
            <p className="settings-help" id="obs-scene-setup-help">
              Adds a scene named MAGI to OBS: Dolphin fitted at 4:3 in the middle of your canvas, your two Play Mode
              sidebars in the bars beside it, and alert popups over the game. It turns on Serve overlays to OBS if that
              is off, and reloads the MAGI sources. It only adds its own scene and sources; your other scenes are
              untouched and OBS stays on the scene it is showing. Pressing it again updates the same scene.
              {!connected && " Connect to OBS first."}
            </p>
          </div>

          <div className="settings-field">
            <label htmlFor="obs-replay-save">Save the replay buffer</label>
            <select
              id="obs-replay-save"
              className="model-select"
              value={remote.replaySave}
              onChange={(e) => onChange({ obsReplaySave: e.target.value as ObsReplaySaveMode })}
            >
              {(Object.keys(OBS_REPLAY_SAVE_MODES) as ObsReplaySaveMode[]).map((mode) => (
                <option key={mode} value={mode}>
                  {OBS_REPLAY_SAVE_MODES[mode]}
                </option>
              ))}
            </select>
            <p className="settings-help">
              {REPLAY_SAVE_HELP[remote.replaySave]}
              {remote.replaySave !== "off" &&
                ` The save is sent ${OBS_REPLAY_SAVE_DELAY_MS / 1000} seconds after the alert so the clip keeps what follows; alerts close together share one clip. The replay buffer must be running in OBS, and its length is set there.`}
            </p>
            <button type="button" className="btn" disabled={!connected || testing} onClick={() => void testSave()}>
              {testing ? "Saving…" : "Save the replay buffer now"}
            </button>
          </div>

          <div className="settings-field">
            <label htmlFor="obs-scene-game">When a game starts, switch to scene</label>
            <input
              id="obs-scene-game"
              list="obs-scene-names"
              value={config.obsSceneInGame ?? ""}
              placeholder="Leave empty to keep the current scene"
              onChange={(e) => onChange({ obsSceneInGame: e.target.value || null })}
            />
          </div>
          <div className="settings-field">
            <label htmlFor="obs-scene-between">When a game ends, switch to scene</label>
            <input
              id="obs-scene-between"
              list="obs-scene-names"
              value={config.obsSceneBetweenGames ?? ""}
              placeholder="Leave empty to keep the current scene"
              onChange={(e) => onChange({ obsSceneBetweenGames: e.target.value || null })}
            />
            <datalist id="obs-scene-names">
              {scenes.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <p className="settings-help">
              {connected
                ? "Scene names from OBS are offered as you type."
                : "Type the scene name exactly as OBS shows it. Once OBS is connected its scenes are offered here."}{" "}
              The switch after a game waits {OBS_SCENE_AFTER_GAME_DELAY_MS / 1000} seconds so the finish stays on
              screen.
            </p>
          </div>
          <p className="settings-help">
            Replay saves and scene switches follow the live session: they need Cornerman enabled under Play Mode
            settings and a session running. Save Settings to apply changes.
          </p>
        </div>
      </Card>
    </>
  );
}
