// In-process feed of what is happening live, for main-process consumers that
// are not the renderer (the OBS overlays and OBS remote control). Publishers
// are the handlers that already send the same facts to the window. No imports
// with side effects: any handler can publish without pulling in a consumer.

import type { CornermanLiveEvent } from "../cornermanLiveEvents";
import type { CornermanLiveSnapshot } from "../cornermanLiveStats";
import type { PlayInputSample, PlayInputStatus } from "../playInput";

export interface LiveFeedSet {
  active: boolean;
  opponentTag: string | null;
  wins: number;
  losses: number;
  gamesCount: number;
}

export type LiveFeedEvent =
  /** The live set changed, or the live session started or stopped. */
  | { type: "set"; set: LiveFeedSet }
  /** Running stats for the game in progress; null when the live session stops. */
  | { type: "stats"; snapshot: CornermanLiveSnapshot | null }
  /** A live alert. */
  | { type: "alert"; event: CornermanLiveEvent }
  /** Cornerman finished a between-games adjustment. */
  | { type: "card"; card: { text: string; gameNumber: number; opponentTag: string } }
  | { type: "input"; samples: PlayInputSample[] }
  | { type: "inputStatus"; status: PlayInputStatus }
  /** A game was imported or the count was reset: the session record may differ. */
  | { type: "recordChanged" }
  /** Settings were saved; `keys` are the config fields in that save. */
  | { type: "configSaved"; keys: string[] };

type Listener = (event: LiveFeedEvent) => void;
const listeners = new Set<Listener>();

export function subscribeLiveFeed(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A failing consumer must never break the handler that published. */
export function publishLiveFeed(event: LiveFeedEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      console.warn(`[live-feed] A consumer failed on "${event.type}":`, error);
    }
  }
}
