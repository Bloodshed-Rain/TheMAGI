import { nextPlayInputPaint, queuePlayInputSamples, type PlayInputSample } from "../../playInput";
import { fromSlippiPreFrame, type ControllerInput } from "../components/controller/controllerInput";

export const NEUTRAL_INPUT: ControllerInput = {};

export interface PlayInputPainter {
  /** Samples that arrived from the game. */
  push: (samples: readonly PlayInputSample[]) => void;
  /** Forget what is queued and draw a neutral controller: the game or the connection changed. */
  clear: () => void;
  dispose: () => void;
}

/**
 * Draws controller samples once per paint, wherever they come from (the
 * window's IPC feed or an OBS overlay's event stream). When more than one
 * arrived since the last paint, that paint shows every button that was down on
 * any of them, and the following paint shows the newest sample alone, so a
 * one-frame press is never skipped.
 */
export function createPlayInputPainter(draw: (input: ControllerInput) => void): PlayInputPainter {
  let queue: PlayInputSample[] = [];
  let frame = 0;
  const paint = () => {
    frame = 0;
    const next = nextPlayInputPaint(queue);
    queue = next.carry;
    if (!next.draw) return;
    draw(fromSlippiPreFrame(next.draw));
    if (next.carry.length) frame = requestAnimationFrame(paint);
  };
  return {
    push: (samples) => {
      queue = queuePlayInputSamples(queue, samples);
      if (!frame) frame = requestAnimationFrame(paint);
    },
    clear: () => {
      queue = [];
      cancelAnimationFrame(frame);
      frame = 0;
      draw(NEUTRAL_INPUT);
    },
    dispose: () => {
      queue = [];
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
