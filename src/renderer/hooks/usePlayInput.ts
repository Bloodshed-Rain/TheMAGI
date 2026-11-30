import { useEffect, useState } from "react";
import type { PlayInputStatus } from "../../playInput";
import type { ControllerInput } from "../components/controller/controllerInput";
import { NEUTRAL_INPUT, createPlayInputPainter } from "./playInputPainter";

/**
 * The user's live controller for the input display, plus where the feed stands.
 *
 * Subscribing tells the main process something is showing the display; that is
 * what opens the connection to Dolphin. Samples are drawn once per paint (see
 * `createPlayInputPainter`), so a one-frame press is never skipped.
 */
export function usePlayInput(): { input: ControllerInput; status: PlayInputStatus } {
  const [input, setInput] = useState<ControllerInput>(NEUTRAL_INPUT);
  const [status, setStatus] = useState<PlayInputStatus>({ phase: "off" });
  useEffect(() => {
    let alive = true;
    const painter = createPlayInputPainter(setInput);
    const offInput = window.clippi.onPlayInput(painter.push);
    const offStatus = window.clippi.onPlayInputStatus((next) => {
      // Every status message means the game or the connection changed, so
      // whatever was lit belongs to something that is over.
      painter.clear();
      setStatus(next);
    });
    void window.clippi
      .playInputWatch(true)
      .then((current) => {
        if (alive) setStatus(current);
      })
      .catch(() => {
        if (alive) setStatus({ phase: "off" });
      });
    return () => {
      alive = false;
      painter.dispose();
      offInput();
      offStatus();
      void window.clippi.playInputWatch(false).catch(() => {});
    };
  }, []);
  return { input, status };
}
