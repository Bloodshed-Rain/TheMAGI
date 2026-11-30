import { useEffect, useRef, useState } from "react";
import type { CornermanLiveEvent } from "../../cornermanLiveEvents";
import {
  EMPTY_OBS_OVERLAY_STATE,
  OBS_ALERT_LEAVE_MS,
  addObsAlert,
  type ObsOverlayEventName,
  type ObsOverlayModule,
  type ObsOverlayPayloads,
  type ObsOverlayState,
} from "../../obsOverlay";
import type { ControllerInput } from "../components/controller/controllerInput";
import { NEUTRAL_INPUT, createPlayInputPainter } from "../hooks/playInputPainter";

/** An alert on screen. `leaving` is set for its last moments so it can animate out. */
export interface ObsShownAlert {
  id: string;
  event: CornermanLiveEvent;
  leaving: boolean;
}

/** How an overlay lists alerts; omit for an overlay that shows none. */
export interface ObsAlertOptions {
  lifetimeMs: number;
  max: number;
  order: "newest-first" | "oldest-first";
  /** Whether to show this alert, given what the source currently knows. */
  accept: (event: CornermanLiveEvent, state: ObsOverlayState) => boolean;
}

export interface ObsOverlayFeed extends ObsOverlayState {
  /** False while MAGI is closed or the overlay server is off: the overlay then draws nothing. */
  connected: boolean;
  input: ControllerInput;
  alerts: ObsShownAlert[];
}

/** How long to wait before reconnecting when the browser has given up on its own. */
const RECONNECT_MS = 5000;

/**
 * Everything an overlay draws, read from MAGI's overlay server as server-sent
 * events. The browser reconnects by itself after MAGI restarts; when the
 * connection drops the state is emptied, so a stream never shows numbers from
 * a session that is over.
 */
export function useObsOverlayFeed(
  api: string,
  module: ObsOverlayModule,
  alertOptions?: ObsAlertOptions,
): ObsOverlayFeed {
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState(EMPTY_OBS_OVERLAY_STATE);
  const [input, setInput] = useState<ControllerInput>(NEUTRAL_INPUT);
  const [alerts, setAlerts] = useState<ObsShownAlert[]>([]);
  // Read by the stream's handlers, which outlive any one render.
  const latest = useRef({ state, alertOptions });
  latest.current = { state, alertOptions };

  useEffect(() => {
    const painter = createPlayInputPainter(setInput);
    const timers = new Map<string, ReturnType<typeof setTimeout>[]>();
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const clearAlerts = () => {
      for (const pending of timers.values()) pending.forEach(clearTimeout);
      timers.clear();
      setAlerts([]);
    };
    const showAlert = (event: CornermanLiveEvent) => {
      const options = latest.current.alertOptions;
      if (!options || !options.accept(event, latest.current.state)) return;
      setAlerts((current) => addObsAlert(current, { id: event.id, event, leaving: false }, options.max, options.order));
      timers.get(event.id)?.forEach(clearTimeout);
      timers.set(event.id, [
        setTimeout(
          () =>
            setAlerts((current) => current.map((item) => (item.id === event.id ? { ...item, leaving: true } : item))),
          Math.max(0, options.lifetimeMs - OBS_ALERT_LEAVE_MS),
        ),
        setTimeout(() => {
          timers.delete(event.id);
          setAlerts((current) => current.filter((item) => item.id !== event.id));
        }, options.lifetimeMs),
      ]);
    };

    const on = <K extends ObsOverlayEventName>(name: K, apply: (data: ObsOverlayPayloads[K]) => void) => {
      source?.addEventListener(name, (event) => {
        try {
          apply(JSON.parse((event as MessageEvent<string>).data) as ObsOverlayPayloads[K]);
        } catch {
          // One unreadable message must not stop the ones after it.
        }
      });
    };
    const keep = <K extends keyof ObsOverlayState & ObsOverlayEventName>(name: K) =>
      on(name, (data) => setState((current) => ({ ...current, [name]: data })));

    const connect = () => {
      if (disposed) return;
      source = new EventSource(`${api}/events?module=${module}`);
      source.onopen = () => setConnected(true);
      source.onerror = () => {
        painter.clear();
        clearAlerts();
        setConnected(false);
        setState(EMPTY_OBS_OVERLAY_STATE);
        // CONNECTING means the browser is retrying; CLOSED means it will not.
        if (source?.readyState === EventSource.CLOSED && !retry) {
          source.close();
          retry = setTimeout(() => {
            retry = null;
            connect();
          }, RECONNECT_MS);
        }
      };
      keep("record");
      keep("stats");
      keep("statIds");
      keep("sidebars");
      keep("focus");
      keep("trends");
      keep("card");
      on("set", (set) => {
        // The live session stopped: its alerts go with it.
        if (!set.active) clearAlerts();
        setState((current) => ({ ...current, set }));
      });
      on("inputStatus", (inputStatus) => {
        // Every status message means the game or the connection changed, so
        // whatever was lit belongs to something that is over.
        painter.clear();
        setState((current) => ({ ...current, inputStatus }));
      });
      on("input", painter.push);
      on("alert", showAlert);
    };
    connect();

    return () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      source?.close();
      painter.dispose();
      for (const pending of timers.values()) pending.forEach(clearTimeout);
    };
  }, [api, module]);

  return { ...state, connected, input, alerts };
}
