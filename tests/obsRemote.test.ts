import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CornermanLiveEvent } from "../src/cornermanLiveEvents";
import type { CornermanLiveSnapshot } from "../src/cornermanLiveStats";
import { publishLiveFeed, subscribeLiveFeed, type LiveFeedEvent } from "../src/main/liveFeed";
import { ObsAutomation } from "../src/main/obsAutomation";
import { ObsRemoteClient, ObsRequestError, obsAuthentication, type ObsSocket } from "../src/main/obsRemoteClient";
import {
  DEFAULT_OBS_REMOTE_HOST,
  DEFAULT_OBS_REMOTE_PORT,
  advanceObsGamePhase,
  normalizeObsHost,
  obsRemoteStatusText,
  obsSceneFor,
  resolveObsRemoteSettings,
  shouldSaveObsReplay,
  type ObsActionResult,
  type ObsRemoteSettings,
  type ObsRemoteStatus,
} from "../src/obsRemote";

const alert = (over: Partial<CornermanLiveEvent> = {}): CornermanLiveEvent => ({
  id: "zero-to-death:0:900:300",
  type: "zero-to-death",
  title: "Zero-to-Death",
  body: "You took THEM from 0% to stock in one opening.",
  timestamp: "0:05",
  frame: 900,
  actorTag: "ME",
  actorCharacter: "Fox",
  actorIsTarget: true,
  victimTag: "THEM",
  victimCharacter: "Marth",
  victimIsTarget: false,
  importance: "high",
  ...over,
});
const settings = (over: Partial<ObsRemoteSettings> = {}): ObsRemoteSettings => ({
  enabled: true,
  host: "127.0.0.1",
  port: 4455,
  password: null,
  replaySave: "mine",
  sceneInGame: "Game",
  sceneBetweenGames: "Break",
  ...over,
});

describe("OBS remote settings", () => {
  it("is off with OBS's own defaults until the player turns it on", () => {
    expect(resolveObsRemoteSettings({})).toEqual({
      enabled: false,
      host: DEFAULT_OBS_REMOTE_HOST,
      port: DEFAULT_OBS_REMOTE_PORT,
      password: null,
      replaySave: "off",
      sceneInGame: null,
      sceneBetweenGames: null,
    });
    expect(DEFAULT_OBS_REMOTE_PORT).toBe(4455);
  });

  it("keeps what the player saved and ignores values of the wrong kind", () => {
    expect(
      resolveObsRemoteSettings({
        obsRemoteEnabled: true,
        obsRemoteHost: " stream-pc.local ",
        obsRemotePort: 4460,
        obsRemotePassword: "pw",
        obsReplaySave: "all",
        obsSceneInGame: " Melee ",
        obsSceneBetweenGames: "   ",
      }),
    ).toEqual({
      enabled: true,
      host: "stream-pc.local",
      port: 4460,
      password: "pw",
      replaySave: "all",
      sceneInGame: "Melee",
      sceneBetweenGames: null,
    });
    // The redacted presence flag is not a password.
    expect(resolveObsRemoteSettings({ obsRemotePassword: true }).password).toBeNull();
    expect(resolveObsRemoteSettings({ obsRemotePassword: "" }).password).toBeNull();
    expect(resolveObsRemoteSettings({ obsReplaySave: "everything" }).replaySave).toBe("off");
    expect(resolveObsRemoteSettings({ obsRemoteEnabled: 1 }).enabled).toBe(false);
  });

  it("accepts hostnames and IPv4 addresses and nothing that could change the address", () => {
    for (const host of ["127.0.0.1", "localhost", "192.168.1.20", "stream-pc", "obs.lan"])
      expect(normalizeObsHost(host)).toBe(host);
    for (const bad of [
      "",
      "  ",
      "host/path",
      "user@host",
      "host:4455",
      "a b",
      "-lead",
      "trail-",
      "h?x=1",
      "h#f",
      null,
      5,
    ])
      expect(normalizeObsHost(bad)).toBe(DEFAULT_OBS_REMOTE_HOST);
  });
});

describe("which alerts save the replay buffer", () => {
  it("saves nothing when off, and nothing that is not high importance", () => {
    expect(shouldSaveObsReplay(alert(), "off")).toBe(false);
    expect(shouldSaveObsReplay(alert({ importance: "info" }), "all")).toBe(false);
    expect(shouldSaveObsReplay(alert({ importance: "info" }), "mine")).toBe(false);
  });

  it('"all" saves every high-importance alert, either player', () => {
    expect(shouldSaveObsReplay(alert(), "all")).toBe(true);
    expect(shouldSaveObsReplay(alert({ actorIsTarget: false }), "all")).toBe(true);
    expect(shouldSaveObsReplay(alert({ type: "self-destruct" }), "all")).toBe(true);
  });

  it('"mine" saves what the tracked player landed', () => {
    expect(shouldSaveObsReplay(alert(), "mine")).toBe(true);
    expect(shouldSaveObsReplay(alert({ type: "ken-combo" }), "mine")).toBe(true);
    expect(shouldSaveObsReplay(alert({ type: "stitch-face" }), "mine")).toBe(true);
    // The opponent's highlight on the player is not the player's.
    expect(shouldSaveObsReplay(alert({ actorIsTarget: false }), "mine")).toBe(false);
  });

  it('"mine" leaves out the alerts whose actor is the player it happened to', () => {
    expect(shouldSaveObsReplay(alert({ type: "self-destruct" }), "mine")).toBe(false);
    expect(shouldSaveObsReplay(alert({ type: "shield-break" }), "mine")).toBe(false);
    // The opponent's shield breaking names the opponent as actor; who broke it is not established.
    expect(shouldSaveObsReplay(alert({ type: "shield-break", actorIsTarget: false }), "mine")).toBe(false);
  });
});

describe("game start and end from the live-stats stream", () => {
  const live = (gameKey: string) => ({ gameKey, phase: "live" as const });
  const ended = (gameKey: string) => ({ gameKey, phase: "ended" as const });

  it("reports a start on the first live snapshot and an end when that game finishes", () => {
    const first = advanceObsGamePhase(null, live("a"));
    expect(first).toEqual({ state: live("a"), transition: "started" });
    expect(advanceObsGamePhase(first.state, live("a")).transition).toBeNull();
    const end = advanceObsGamePhase(first.state, ended("a"));
    expect(end).toEqual({ state: ended("a"), transition: "ended" });
    expect(advanceObsGamePhase(end.state, ended("a")).transition).toBeNull();
  });

  it("reports nothing for a game that was already over when the session attached", () => {
    expect(advanceObsGamePhase(null, ended("a"))).toEqual({ state: ended("a"), transition: null });
    // A second finished file (a replay copied into the folder) is not a game ending either.
    expect(advanceObsGamePhase(ended("a"), ended("b"))).toEqual({ state: ended("b"), transition: null });
  });

  it("starts the next game after one ends", () => {
    expect(advanceObsGamePhase(ended("a"), live("b"))).toEqual({ state: live("b"), transition: "started" });
  });

  it("ignores the previous game's FINAL arriving after the next game started", () => {
    const result = advanceObsGamePhase(live("b"), ended("a"));
    expect(result).toEqual({ state: live("b"), transition: null });
    // The live game's own end still counts afterwards.
    expect(advanceObsGamePhase(result.state, ended("b")).transition).toBe("ended");
  });

  it("picks the scene for each transition, or none when the player named none", () => {
    expect(obsSceneFor("started", settings())).toBe("Game");
    expect(obsSceneFor("ended", settings())).toBe("Break");
    expect(obsSceneFor("started", settings({ sceneInGame: null }))).toBeNull();
    expect(obsSceneFor("ended", settings({ sceneBetweenGames: null }))).toBeNull();
  });
});

describe("OBS remote status wording", () => {
  const at = { host: "127.0.0.1", port: 4455 };
  it("says what is wrong and what to do about it", () => {
    expect(obsRemoteStatusText({ phase: "off" })).toBe("Off.");
    expect(obsRemoteStatusText({ phase: "connecting", ...at })).toContain("127.0.0.1:4455");
    expect(obsRemoteStatusText({ phase: "unreachable", ...at })).toContain("WebSocket Server Settings");
    expect(obsRemoteStatusText({ phase: "rejected", ...at, reason: "wrong-password" })).toContain(
      "turned the password down",
    );
    expect(obsRemoteStatusText({ phase: "rejected", ...at, reason: "password-required" })).toContain(
      "asks for a password",
    );
    expect(obsRemoteStatusText({ phase: "rejected", ...at, reason: "unsupported" })).toContain("OBS 28");
    expect(obsRemoteStatusText({ phase: "rejected", ...at, reason: "kicked" })).toContain("Save Settings");
  });
  it("reports the replay buffer's state once OBS has answered", () => {
    const connected = { phase: "connected" as const, ...at, obsVersion: "31.0.2" };
    expect(obsRemoteStatusText({ ...connected, replayBuffer: null })).toBe(
      "Connected to OBS 31.0.2 at 127.0.0.1:4455.",
    );
    expect(obsRemoteStatusText({ ...connected, replayBuffer: "active" })).toContain("Replay buffer is running");
    expect(obsRemoteStatusText({ ...connected, replayBuffer: "stopped" })).toContain("stopped");
    expect(obsRemoteStatusText({ ...connected, replayBuffer: "unavailable" })).toContain("not enabled in OBS");
    expect(obsRemoteStatusText({ ...connected, obsVersion: null, replayBuffer: null })).toBe(
      "Connected to OBS at 127.0.0.1:4455.",
    );
  });
});

// ── The WebSocket client, against a scripted OBS ──────────────────────

class FakeSocket implements ObsSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: { op: number; d: Record<string, any> }[] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.closed = true;
  }
  /** A message from OBS. */
  receive(op: number, d: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify({ op, d }) });
  }
  /** OBS (or the network) closed the connection. */
  drop(code?: number): void {
    this.onclose?.({ ...(code === undefined ? {} : { code }) });
  }
  hello(authentication?: { challenge: string; salt: string }): void {
    this.receive(0, {
      obsStudioVersion: "31.0.2",
      obsWebSocketVersion: "5.5.4",
      rpcVersion: 1,
      ...(authentication ? { authentication } : {}),
    });
  }
  identified(): void {
    this.receive(2, { negotiatedRpcVersion: 1 });
  }
  requests(type: string) {
    return this.sent.filter((message) => message.op === 6 && message.d.requestType === type);
  }
  respond(type: string, responseData?: Record<string, unknown>, status = { result: true, code: 100 } as object): void {
    const request = this.requests(type).at(-1);
    if (!request) throw new Error(`No ${type} request was sent`);
    this.receive(7, { requestType: type, requestId: request.d.requestId, requestStatus: status, responseData });
  }
}

function harness(options: { retryMs?: number; requestTimeoutMs?: number } = {}) {
  const sockets: FakeSocket[] = [];
  const statuses: ObsRemoteStatus[] = [];
  const client = new ObsRemoteClient({
    onStatus: (status) => statuses.push(status),
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    retryMs: 5000,
    requestTimeoutMs: 5000,
    ...options,
  });
  const target = { enabled: true, host: "127.0.0.1", port: 4455, password: null as string | null };
  return { client, sockets, statuses, target, socket: () => sockets.at(-1)! };
}
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("OBS authentication string", () => {
  // Computed independently (Python hashlib) for the Hello example in the obs-websocket protocol reference.
  it("is base64(sha256(base64(sha256(password + salt)) + challenge))", () => {
    expect(
      obsAuthentication(
        "supersecretpassword",
        "lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=",
        "+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=",
      ),
    ).toBe("1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=");
  });
  it("changes with each of its three inputs", () => {
    const base = obsAuthentication("pw", "salt", "challenge");
    expect(obsAuthentication("pw2", "salt", "challenge")).not.toBe(base);
    expect(obsAuthentication("pw", "salt2", "challenge")).not.toBe(base);
    expect(obsAuthentication("pw", "salt", "challenge2")).not.toBe(base);
    // Not the same as hashing in the other order.
    expect(obsAuthentication("pw", "challenge", "salt")).not.toBe(base);
  });
});

describe("OBS remote client", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("opens no socket while disabled", () => {
    const { client, sockets, target } = harness();
    client.configure({ ...target, enabled: false });
    expect(sockets).toHaveLength(0);
    expect(client.getStatus()).toEqual({ phase: "off" });
    expect(client.isConnected()).toBe(false);
  });

  it("identifies without a password when OBS asks for none, subscribing only to output events", async () => {
    const { client, socket, target, statuses } = harness();
    client.configure(target);
    expect(socket().url).toBe("ws://127.0.0.1:4455");
    expect(client.getStatus()).toEqual({ phase: "connecting", host: "127.0.0.1", port: 4455 });
    socket().hello();
    expect(socket().sent).toEqual([{ op: 1, d: { rpcVersion: 1, eventSubscriptions: 64 } }]);
    expect(client.isConnected()).toBe(false);
    socket().identified();
    expect(client.isConnected()).toBe(true);
    socket().respond("GetVersion", { obsVersion: "31.0.2" });
    socket().respond("GetReplayBufferStatus", { outputActive: true });
    await flush();
    expect(client.getStatus()).toEqual({
      phase: "connected",
      host: "127.0.0.1",
      port: 4455,
      obsVersion: "31.0.2",
      replayBuffer: "active",
    });
    expect(statuses[0]).toEqual({ phase: "connecting", host: "127.0.0.1", port: 4455 });
  });

  it("answers the challenge with the hash and never sends the password", () => {
    const { client, socket, target } = harness();
    client.configure({ ...target, password: "supersecretpassword" });
    socket().hello({
      salt: "lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=",
      challenge: "+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=",
    });
    expect(socket().sent[0]!.d.authentication).toBe("1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=");
    expect(JSON.stringify(socket().sent)).not.toContain("supersecretpassword");
  });

  it("stops and says so when OBS wants a password and none is saved", () => {
    const { client, sockets, socket, target } = harness();
    client.configure(target);
    socket().hello({ salt: "s", challenge: "c" });
    expect(socket().sent).toHaveLength(0);
    expect(socket().closed).toBe(true);
    expect(client.getStatus()).toMatchObject({ phase: "rejected", reason: "password-required" });
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });

  it.each([
    [4009, "wrong-password"],
    [4010, "unsupported"],
    [4011, "kicked"],
  ] as const)("does not reconnect after close code %i", (code, reason) => {
    const { client, sockets, socket, target } = harness();
    client.configure({ ...target, password: "pw" });
    socket().hello({ salt: "s", challenge: "c" });
    socket().drop(code);
    expect(client.getStatus()).toMatchObject({ phase: "rejected", reason });
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    // Saving the settings again is what tries again.
    client.configure({ ...target, password: "pw" }, true);
    expect(sockets).toHaveLength(2);
  });

  it("keeps trying while OBS is not running, and connects when it appears", () => {
    const { client, sockets, socket, target } = harness();
    client.configure(target);
    socket().drop(1006);
    expect(client.getStatus()).toEqual({ phase: "unreachable", host: "127.0.0.1", port: 4455 });
    vi.advanceTimersByTime(4999);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    // Still "no answer" during the retry, not a flicker back to "connecting".
    expect(client.getStatus().phase).toBe("unreachable");
    socket().drop();
    vi.advanceTimersByTime(5000);
    expect(sockets).toHaveLength(3);
    socket().hello();
    socket().identified();
    expect(client.getStatus().phase).toBe("connected");
  });

  it("reconnects when a working connection drops, and fails what was waiting on it", async () => {
    const { client, sockets, socket, target } = harness();
    client.configure(target);
    socket().hello();
    socket().identified();
    const pending = client.request("SaveReplayBuffer");
    const outcome = pending.catch((error: Error) => error.message);
    socket().drop(1001);
    expect(await outcome).toBe("The connection to OBS closed.");
    expect(client.isConnected()).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(sockets).toHaveLength(2);
  });

  it("keeps the connection when the same settings are saved again, and replaces it when they change", () => {
    const { client, sockets, socket, target } = harness();
    client.configure(target);
    socket().hello();
    socket().identified();
    client.configure({ ...target });
    expect(sockets).toHaveLength(1);
    expect(client.isConnected()).toBe(true);
    const first = socket();
    client.configure({ ...target, port: 4460 });
    expect(first.closed).toBe(true);
    expect(sockets).toHaveLength(2);
    expect(socket().url).toBe("ws://127.0.0.1:4460");
    // Messages from the abandoned socket are ignored.
    first.identified();
    expect(client.isConnected()).toBe(false);
  });

  it("closes the socket and stops retrying when turned off", () => {
    const { client, sockets, socket, target } = harness();
    client.configure(target);
    socket().drop();
    client.configure({ ...target, enabled: false });
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(client.getStatus()).toEqual({ phase: "off" });
  });

  it("resolves a request with its response data and rejects with OBS's status on failure", async () => {
    const { client, socket, target } = harness();
    client.configure(target);
    socket().hello();
    socket().identified();
    const scenes = client.request("GetSceneList");
    socket().respond("GetSceneList", { scenes: [{ sceneName: "Game", sceneIndex: 0 }] });
    expect(await scenes).toEqual({ scenes: [{ sceneName: "Game", sceneIndex: 0 }] });

    const scene = client.request("SetCurrentProgramScene", { sceneName: "Nope" });
    expect(socket().requests("SetCurrentProgramScene")[0]!.d.requestData).toEqual({ sceneName: "Nope" });
    socket().respond("SetCurrentProgramScene", undefined, { result: false, code: 600, comment: "No source was found" });
    const error = await scene.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ObsRequestError);
    expect(error).toMatchObject({ code: 600, requestType: "SetCurrentProgramScene", message: "No source was found" });
  });

  it("rejects a request when not connected, and one OBS never answers", async () => {
    const { client, socket, target } = harness();
    await expect(client.request("SaveReplayBuffer")).rejects.toThrow("OBS is not connected.");
    client.configure(target);
    socket().hello();
    // Hello is not enough: requests wait for Identified.
    await expect(client.request("SaveReplayBuffer")).rejects.toThrow("OBS is not connected.");
    socket().identified();
    const outcome = client.request("SaveReplayBuffer").catch((error: Error) => error.message);
    vi.advanceTimersByTime(5000);
    expect(await outcome).toBe("OBS did not answer SaveReplayBuffer.");
  });

  it("tracks the replay buffer: unavailable, then started and stopped from OBS", async () => {
    const { client, socket, target } = harness();
    client.configure(target);
    socket().hello();
    socket().identified();
    socket().respond("GetReplayBufferStatus", undefined, {
      result: false,
      code: 604,
      comment: "Replay buffer is not available.",
    });
    await flush();
    expect(client.getStatus()).toMatchObject({ phase: "connected", replayBuffer: "unavailable" });
    socket().receive(5, {
      eventType: "ReplayBufferStateChanged",
      eventIntent: 64,
      eventData: { outputActive: true, outputState: "OBS_WEBSOCKET_OUTPUT_STARTED" },
    });
    expect(client.getStatus()).toMatchObject({ replayBuffer: "active" });
    socket().receive(5, {
      eventType: "ReplayBufferStateChanged",
      eventIntent: 64,
      eventData: { outputActive: false, outputState: "OBS_WEBSOCKET_OUTPUT_STOPPED" },
    });
    expect(client.getStatus()).toMatchObject({ replayBuffer: "stopped" });
    // Other events change nothing.
    socket().receive(5, { eventType: "RecordStateChanged", eventIntent: 64, eventData: { outputActive: true } });
    expect(client.getStatus()).toMatchObject({ replayBuffer: "stopped" });
  });

  it("ignores messages that are not JSON", () => {
    const { client, socket, target } = harness();
    client.configure(target);
    socket().onmessage?.({ data: "not json" });
    socket().onmessage?.({ data: "null" });
    expect(client.getStatus().phase).toBe("connecting");
  });
});

// ── Automation ────────────────────────────────────────────────────────

function automationHarness(over: Partial<ObsRemoteSettings> = {}) {
  const state = { settings: settings(over), connected: true, fail: null as Error | null };
  const requests: { type: string; data?: Record<string, unknown> }[] = [];
  const results: ObsActionResult[] = [];
  const automation = new ObsAutomation({
    settings: () => state.settings,
    connected: () => state.connected,
    request: async (type, data) => {
      requests.push({ type, ...(data ? { data } : {}) });
      if (state.fail) throw state.fail;
      return {};
    },
    onResult: (result) => results.push(result),
  });
  return { automation, state, requests, results };
}
const snap = (gameKey: string, phase: "live" | "ended") => ({ gameKey, phase }) as CornermanLiveSnapshot;

describe("OBS automation: replay buffer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves four seconds after a qualifying alert, not at once", async () => {
    const { automation, requests, results } = automationHarness();
    automation.onAlert(alert());
    await vi.advanceTimersByTimeAsync(3999);
    expect(requests).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toEqual([{ type: "SaveReplayBuffer" }]);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ ok: true, text: "Saved the replay buffer (Zero-to-Death)." });
  });

  it("saves once for alerts close together, waiting for the last one", async () => {
    const { automation, requests } = automationHarness();
    automation.onAlert(alert());
    await vi.advanceTimersByTimeAsync(3000);
    automation.onAlert(alert({ id: "b", title: "Spike Kill" }));
    await vi.advanceTimersByTimeAsync(3999);
    expect(requests).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toEqual([{ type: "SaveReplayBuffer" }]);
    // A later alert is a new clip.
    automation.onAlert(alert({ id: "c" }));
    await vi.advanceTimersByTimeAsync(4000);
    expect(requests).toHaveLength(2);
  });

  it("never waits more than twelve seconds after the first alert of a burst", async () => {
    const { automation, requests } = automationHarness();
    for (let i = 0; i < 5; i++) {
      automation.onAlert(alert({ id: `burst-${i}` }));
      await vi.advanceTimersByTimeAsync(3000);
    }
    // 12s have passed since the first alert: the save went out at the cap.
    expect(requests).toEqual([{ type: "SaveReplayBuffer" }]);
  });

  it("does not save for alerts the setting excludes, when off, disabled, or disconnected", async () => {
    const cases: [Partial<ObsRemoteSettings>, Partial<CornermanLiveEvent>, boolean][] = [
      [{ replaySave: "off" }, {}, true],
      [{ replaySave: "mine" }, { actorIsTarget: false }, true],
      [{ replaySave: "mine" }, { type: "self-destruct" }, true],
      [{ replaySave: "all" }, { importance: "info" }, true],
      [{ replaySave: "all", enabled: false }, {}, true],
      [{ replaySave: "all" }, {}, false],
    ];
    for (const [over, event, connected] of cases) {
      const { automation, state, requests } = automationHarness(over);
      state.connected = connected;
      automation.onAlert(alert(event));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(requests, JSON.stringify([over, event, connected])).toEqual([]);
    }
  });

  it("explains a save OBS refused because the buffer is not running", async () => {
    const { automation, state, results } = automationHarness();
    state.fail = new ObsRequestError("SaveReplayBuffer", 501, "Output is not running.");
    const result = await automation.saveReplay(null);
    expect(result.ok).toBe(false);
    expect(result.text).toBe("OBS did not save: the replay buffer is not running. Start it in OBS.");
    expect(results).toEqual([result]);
    state.fail = new Error("OBS is not connected.");
    expect((await automation.saveReplay(null)).text).toBe("OBS did not save the replay buffer: OBS is not connected.");
    state.fail = null;
    expect(await automation.saveReplay(null)).toMatchObject({ ok: true, text: "Saved the replay buffer." });
  });

  it("drops a pending save when disposed", async () => {
    const { automation, requests } = automationHarness();
    automation.onAlert(alert());
    automation.dispose();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(requests).toEqual([]);
  });
});

describe("OBS automation: scenes", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("switches at once when a game starts and three seconds after it ends", async () => {
    const { automation, requests, results } = automationHarness();
    automation.onSnapshot(snap("a", "live"));
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toEqual([{ type: "SetCurrentProgramScene", data: { sceneName: "Game" } }]);
    automation.onSnapshot(snap("a", "live"));
    automation.onSnapshot(snap("a", "ended"));
    await vi.advanceTimersByTimeAsync(2999);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests[1]).toEqual({ type: "SetCurrentProgramScene", data: { sceneName: "Break" } });
    expect(results.map((r) => r.text)).toEqual(['Switched OBS to "Game".', 'Switched OBS to "Break".']);
  });

  it("stays on the game scene when the next game starts before the switch", async () => {
    const { automation, requests } = automationHarness();
    automation.onSnapshot(snap("a", "live"));
    automation.onSnapshot(snap("a", "ended"));
    await vi.advanceTimersByTimeAsync(1000);
    automation.onSnapshot(snap("b", "live"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requests.map((r) => r.data?.sceneName)).toEqual(["Game", "Game"]);
  });

  it("does not switch for a game already over at attach, or a previous game's late FINAL", async () => {
    const { automation, requests } = automationHarness();
    automation.onSnapshot(snap("old", "ended"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requests).toEqual([]);
    automation.onSnapshot(snap("b", "live"));
    automation.onSnapshot(snap("old", "ended"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requests.map((r) => r.data?.sceneName)).toEqual(["Game"]);
  });

  it("leaves the scene alone when none is named, when disabled, and when disconnected", async () => {
    for (const [over, connected] of [
      [{ sceneInGame: null, sceneBetweenGames: null }, true],
      [{ enabled: false }, true],
      [{}, false],
    ] as [Partial<ObsRemoteSettings>, boolean][]) {
      const { automation, state, requests } = automationHarness(over);
      state.connected = connected;
      automation.onSnapshot(snap("a", "live"));
      automation.onSnapshot(snap("a", "ended"));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(requests, JSON.stringify(over)).toEqual([]);
    }
  });

  it("forgets the game when the session stops, so the next session's game counts as a start", async () => {
    const { automation, requests } = automationHarness();
    automation.onSnapshot(snap("a", "live"));
    automation.onSnapshot(snap("a", "ended"));
    automation.onSnapshot(null);
    await vi.advanceTimersByTimeAsync(10_000);
    // The pending switch was cancelled with the session.
    expect(requests.map((r) => r.data?.sceneName)).toEqual(["Game"]);
    automation.onSnapshot(snap("a", "ended"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requests).toHaveLength(1);
  });

  it("names a scene OBS does not have", async () => {
    const { automation, state, results } = automationHarness();
    state.fail = new ObsRequestError("SetCurrentProgramScene", 600, "No source was found by the name of `Game`.");
    automation.onSnapshot(snap("a", "live"));
    await vi.advanceTimersByTimeAsync(0);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ ok: false, text: 'OBS has no scene named "Game".' });
  });
});

describe("live feed", () => {
  it("delivers to every subscriber, survives one that throws, and stops after unsubscribe", () => {
    const seen: LiveFeedEvent[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const offBroken = subscribeLiveFeed(() => {
      throw new Error("consumer bug");
    });
    const off = subscribeLiveFeed((event) => seen.push(event));
    publishLiveFeed({ type: "recordChanged" });
    expect(seen).toEqual([{ type: "recordChanged" }]);
    expect(warn).toHaveBeenCalledTimes(1);
    off();
    offBroken();
    publishLiveFeed({ type: "recordChanged" });
    expect(seen).toHaveLength(1);
    warn.mockRestore();
  });
});
