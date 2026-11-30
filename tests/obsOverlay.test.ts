import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { ALL_LIVE_STAT_IDS, type CornermanLiveSnapshot, type CornermanLiveStatValue } from "../src/cornermanLiveStats";
import { ObsOverlayServer } from "../src/main/obsOverlayServer";
import {
  DEFAULT_OBS_OVERLAY_PORT,
  OBS_OVERLAY_MODULE_IDS,
  isStragglerSnapshot,
  normalizeObsPort,
  obsOverlaySse,
  obsOverlayStatusText,
  obsOverlayUrl,
  obsSetMatchup,
  obsStatGrid,
  obsStatTiles,
  parseObsOverlayModule,
  parseObsStatIds,
  resolveObsOverlaySettings,
  type ObsOverlayModule,
  type ObsOverlayServerStatus,
} from "../src/obsOverlay";
import { playRecordStreakText, type PlayRecord } from "../src/playRecord";

const stat = (id: CornermanLiveStatValue["id"], value: number | null, count: number, total: number) => ({
  id,
  value,
  count,
  total,
});
function snapshot(over: Partial<CornermanLiveSnapshot> = {}): CornermanLiveSnapshot {
  const stats = ALL_LIVE_STAT_IDS.map((id) => stat(id, 0, 0, 0));
  return {
    gameKey: "game-1.slp",
    phase: "live",
    latestFrame: 600,
    elapsedSeconds: 10,
    baseline: null,
    players: [
      {
        playerIndex: 0,
        tag: "ME",
        character: "Fox",
        isTarget: true,
        stats: stats.map((s) =>
          s.id === "lCancelRate"
            ? stat("lCancelRate", 0.75, 6, 8)
            : s.id === "neutralWins"
              ? stat(s.id, 0.4, 4, 10)
              : s,
        ),
      },
      { playerIndex: 1, tag: "THEM", character: "Marth", isTarget: false, stats },
    ],
    ...over,
  };
}
const record: PlayRecord = {
  wins: 3,
  losses: 1,
  undecided: 0,
  streak: { type: "win", count: 2 },
  since: "2026-11-28T11:00:00.000Z",
  fromReset: false,
  identified: true,
};

describe("OBS overlay settings", () => {
  it("is off and on the default port until the player turns it on", () => {
    expect(resolveObsOverlaySettings({})).toEqual({ enabled: false, port: DEFAULT_OBS_OVERLAY_PORT });
    expect(resolveObsOverlaySettings({ obsOverlayEnabled: null, obsOverlayPort: null }).enabled).toBe(false);
    // Only an explicit true opens a port.
    expect(resolveObsOverlaySettings({ obsOverlayEnabled: "true" }).enabled).toBe(false);
    expect(resolveObsOverlaySettings({ obsOverlayEnabled: true, obsOverlayPort: 5000 })).toEqual({
      enabled: true,
      port: 5000,
    });
  });

  it("accepts whole ports from 1024 to 65535 and falls back for anything else", () => {
    expect(normalizeObsPort(1024, 1)).toBe(1024);
    expect(normalizeObsPort(65535, 1)).toBe(65535);
    expect(normalizeObsPort("4455", 1)).toBe(4455);
    for (const bad of [1023, 65536, 0, -1, 4455.5, NaN, Infinity, "abc", "", null, undefined, {}, true])
      expect(normalizeObsPort(bad, 7777)).toBe(7777);
  });

  it("builds loopback addresses and recognises only its own overlay names", () => {
    expect(obsOverlayUrl(47826, "record")).toBe("http://127.0.0.1:47826/record");
    expect(OBS_OVERLAY_MODULE_IDS).toEqual(["record", "inputs", "set", "stats", "alerts", "left", "right"]);
    for (const id of OBS_OVERLAY_MODULE_IDS) expect(parseObsOverlayModule(id)).toBe(id);
    for (const bad of ["", "Record", "events", "assets", "toString", "__proto__", "constructor", null, undefined, 3])
      expect(parseObsOverlayModule(bad)).toBeNull();
  });

  it("words the server status", () => {
    expect(obsOverlayStatusText({ phase: "off" })).toBe("Off. No port is open.");
    expect(obsOverlayStatusText({ phase: "listening", port: 5000, clients: 0 })).toContain("No browser source");
    expect(obsOverlayStatusText({ phase: "listening", port: 5000, clients: 1 })).toContain(
      "1 browser source connected",
    );
    expect(obsOverlayStatusText({ phase: "listening", port: 5000, clients: 3 })).toContain("3 browser sources");
    expect(obsOverlayStatusText({ phase: "error", port: 5000, message: "in use" })).toBe(
      "Could not serve on port 5000: in use",
    );
  });
});

describe("OBS overlay view data", () => {
  it("formats the chosen stats for the tracked player exactly as Play Mode does", () => {
    expect(obsStatTiles(snapshot(), ["lCancelRate", "neutralWins", "openingsPerKill"])).toEqual([
      { id: "lCancelRate", label: "L-cancel success", value: "75%" },
      { id: "neutralWins", label: "Neutral wins", value: "4/10" },
      { id: "openingsPerKill", label: "Openings per kill", value: "0.0" },
    ]);
  });

  it("shows a dash for a stat with nothing to divide", () => {
    const base = snapshot();
    const game = snapshot({
      players: [
        {
          ...base.players[0]!,
          stats: base.players[0]!.stats.map((s) => (s.id === "lCancelRate" ? stat("lCancelRate", null, 0, 0) : s)),
        },
        base.players[1]!,
      ],
    });
    expect(obsStatTiles(game, ["lCancelRate"])[0]!.value).toBe("—");
  });

  it("draws no stats without a game or without a tracked player", () => {
    expect(obsStatTiles(null, ["lCancelRate"])).toEqual([]);
    const base = snapshot();
    const nobody = snapshot({ players: base.players.map((p) => ({ ...p, isTarget: false })) });
    // The opponent's numbers are never presented as the player's own.
    expect(obsStatTiles(nobody, ["lCancelRate"])).toEqual([]);
  });

  it("reads stat ids from the address, keeping order and dropping unknowns and repeats", () => {
    expect(parseObsStatIds("neutralWins, lCancelRate,neutralWins,bogus")).toEqual(["neutralWins", "lCancelRate"]);
    expect(parseObsStatIds("bogus,__proto__")).toBeNull();
    expect(parseObsStatIds("")).toBeNull();
    expect(parseObsStatIds(null)).toBeNull();
  });

  it("lays out any number of stats inside the fixed box", () => {
    expect(obsStatGrid(1)).toEqual({ columns: 1, scale: 1 });
    expect(obsStatGrid(2)).toEqual({ columns: 2, scale: 1 });
    expect(obsStatGrid(4)).toEqual({ columns: 2, scale: 1 });
    for (let count = 1; count <= ALL_LIVE_STAT_IDS.length; count++) {
      const { columns, scale } = obsStatGrid(count);
      const rows = Math.ceil(count / columns);
      // Never more than two full-size rows or columns' worth of space.
      expect(rows * scale).toBeLessThanOrEqual(2);
      expect(columns * scale).toBeLessThanOrEqual(2);
      expect(scale).toBeGreaterThan(0);
    }
  });

  it("names both characters only for a two-player game with one tracked player", () => {
    expect(obsSetMatchup(snapshot())).toEqual({
      you: { tag: "ME", character: "Fox" },
      opponent: { tag: "THEM", character: "Marth" },
    });
    const base = snapshot();
    expect(obsSetMatchup(null)).toBeNull();
    expect(obsSetMatchup(snapshot({ players: [base.players[0]!] }))).toBeNull();
    expect(obsSetMatchup(snapshot({ players: base.players.map((p) => ({ ...p, isTarget: false })) }))).toBeNull();
    expect(obsSetMatchup(snapshot({ players: base.players.map((p) => ({ ...p, isTarget: true })) }))).toBeNull();
  });

  it("treats only another game's FINAL during a live game as a straggler", () => {
    const live = { gameKey: "b.slp", phase: "live" as const };
    expect(isStragglerSnapshot(live, { gameKey: "a.slp", phase: "ended" })).toBe(true);
    // The live game's own end, a new live game, and anything after an ended game all show.
    expect(isStragglerSnapshot(live, { gameKey: "b.slp", phase: "ended" })).toBe(false);
    expect(isStragglerSnapshot(live, { gameKey: "c.slp", phase: "live" })).toBe(false);
    expect(isStragglerSnapshot({ gameKey: "a.slp", phase: "ended" }, { gameKey: "b.slp", phase: "ended" })).toBe(false);
    expect(isStragglerSnapshot(null, { gameKey: "a.slp", phase: "ended" })).toBe(false);
  });

  it("shows a streak from two in a row and not before", () => {
    expect(playRecordStreakText({ type: "win", count: 2 })).toBe("2 wins in a row");
    expect(playRecordStreakText({ type: "loss", count: 5 })).toBe("5 losses in a row");
    expect(playRecordStreakText({ type: "win", count: 1 })).toBeNull();
    expect(playRecordStreakText(null)).toBeNull();
  });

  it("frames one event per message on a single data line", () => {
    const message = obsOverlaySse("set", {
      active: true,
      opponentTag: "line\nbreak",
      wins: 1,
      losses: 0,
      gamesCount: 1,
    });
    expect(message.startsWith("event: set\ndata: {")).toBe(true);
    expect(message.endsWith("}\n\n")).toBe(true);
    // A newline inside a value is escaped by JSON, so it cannot end the event early.
    expect(message.split("\n")).toHaveLength(4);
    expect(JSON.parse(message.split("\n")[1]!.slice(6)).opponentTag).toBe("line\nbreak");
  });
});

// ── The server, over real loopback HTTP ───────────────────────────────

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}
function request(port: number, pathname: string, options: http.RequestOptions = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: pathname, method: "GET", ...options }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}
/** An open event stream: what it has received so far, and a way to wait for more. */
function openStream(port: number, module: string) {
  let text = "";
  let headers: http.IncomingHttpHeaders = {};
  let status = 0;
  const waiters: (() => void)[] = [];
  const req = http.get({ host: "127.0.0.1", port, path: `/events?module=${module}` }, (res) => {
    status = res.statusCode ?? 0;
    headers = res.headers;
    res.setEncoding("utf8");
    res.on("data", (chunk: string) => {
      text += chunk;
      for (const wake of waiters.splice(0)) wake();
    });
    for (const wake of waiters.splice(0)) wake();
  });
  req.on("error", () => {});
  const until = async (done: () => boolean) => {
    const deadline = Date.now() + 3000;
    while (!done()) {
      if (Date.now() > deadline) throw new Error(`Timed out. Stream so far:\n${text}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 50);
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  };
  return {
    text: () => text,
    status: () => status,
    headers: () => headers,
    until,
    untilText: (needle: string) => until(() => text.includes(needle)),
    close: () => req.destroy(),
  };
}
const until = async (done: () => boolean) => {
  const deadline = Date.now() + 3000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the server");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const NO_SOURCES = { record: 0, inputs: 0, set: 0, stats: 0, alerts: 0, left: 0, right: 0 };

describe("OBS overlay server", () => {
  const cleanup: (() => unknown)[] = [];
  afterEach(async () => {
    for (const step of cleanup.splice(0).reverse()) await step();
  });

  function staticDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "magi-obs-"));
    fs.mkdirSync(path.join(dir, "assets"));
    fs.writeFileSync(path.join(dir, "overlay.html"), "<!doctype html><title>overlay page</title>");
    fs.writeFileSync(path.join(dir, "assets", "overlay-abc.js"), "console.log('overlay')");
    fs.writeFileSync(path.join(dir, "assets", "notes.txt"), "not an asset type");
    fs.writeFileSync(path.join(dir, "secret.js"), "outside the assets folder");
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }
  async function start(deps: { devServerUrl?: string } = {}) {
    const statuses: ObsOverlayServerStatus[] = [];
    const counts: Record<ObsOverlayModule, number>[] = [];
    const server = new ObsOverlayServer({
      staticDir: staticDir(),
      onStatus: (status) => statuses.push(status),
      onClients: (next) => counts.push(next),
      ...deps,
    });
    cleanup.push(() => server.stop());
    await server.start(0);
    const status = server.getStatus();
    if (status.phase !== "listening") throw new Error(`Server did not start: ${JSON.stringify(status)}`);
    return { server, port: status.port, statuses, counts };
  }

  it("serves the overlay page at each overlay's path and the index at the root", async () => {
    const { port } = await start();
    for (const id of OBS_OVERLAY_MODULE_IDS) {
      const reply = await request(port, `/${id}?panel=1`);
      expect(reply.status).toBe(200);
      expect(reply.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(reply.headers["cache-control"]).toBe("no-store");
      expect(reply.body).toContain("overlay page");
    }
    const index = await request(port, "/");
    expect(index.status).toBe(200);
    for (const id of OBS_OVERLAY_MODULE_IDS) expect(index.body).toContain(`href="/${id}"`);
  });

  it("serves built assets and nothing outside the assets folder", async () => {
    const { port } = await start();
    const asset = await request(port, "/assets/overlay-abc.js");
    expect(asset.status).toBe(200);
    expect(asset.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(asset.headers["x-content-type-options"]).toBe("nosniff");
    expect(asset.body).toBe("console.log('overlay')");
    for (const blocked of [
      "/assets/../secret.js",
      "/assets/%2e%2e/secret.js",
      "/assets/..%2fsecret.js",
      "/assets/..%5csecret.js",
      "/assets/notes.txt",
      "/assets/missing.js",
      "/assets/overlay-abc.js%00.png",
      "/secret.js",
      "/overlay.html",
      "/nothing",
    ])
      expect((await request(port, blocked)).status, blocked).toBe(404);
  });

  it("refuses a request that names another host, and every method but GET", async () => {
    const { port } = await start();
    // A page that points its own hostname at 127.0.0.1 sends that hostname here.
    expect((await request(port, "/record", { headers: { Host: "evil.example" } })).status).toBe(403);
    expect((await request(port, "/record", { headers: { Host: `evil.example:${port}` } })).status).toBe(403);
    expect((await request(port, "/record", { headers: { Host: "127.0.0.1:1" } })).status).toBe(403);
    expect((await request(port, "/record", { headers: { Host: `localhost:${port}` } })).status).toBe(200);
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      const reply = await request(port, "/record", { method });
      expect(reply.status, method).toBe(405);
      expect(reply.headers.allow).toBe("GET");
    }
  });

  it("lets no web page read it: no CORS header outside development", async () => {
    const { port } = await start();
    expect((await request(port, "/record")).headers["access-control-allow-origin"]).toBeUndefined();
    const stream = openStream(port, "record");
    cleanup.push(stream.close);
    await stream.until(() => stream.status() === 200);
    expect(stream.headers()["content-type"]).toBe("text/event-stream; charset=utf-8");
    expect(stream.headers()["access-control-allow-origin"]).toBeUndefined();
  });

  it("replays the current state to a source when it connects, then sends changes", async () => {
    const { server, port } = await start();
    server.publish("record", record);
    server.publish("stats", null);
    server.publish("statIds", ["lCancelRate"]);
    const stream = openStream(port, "record");
    cleanup.push(stream.close);
    await stream.untilText("event: statIds");
    expect(stream.text()).toContain("retry: 2000\n\n");
    expect(stream.text()).toContain(`event: record\ndata: ${JSON.stringify(record)}\n\n`);
    expect(stream.text()).toContain("event: stats\ndata: null\n\n");
    // Nothing was published for the set, so nothing is invented for it.
    expect(stream.text()).not.toContain("event: set\n");
    await until(() => server.clientCount() === 1);
    server.publish("record", { ...record, wins: 4 });
    await stream.untilText('"wins":4');
  });

  it("sends controller samples only to input displays and never replays old ones", async () => {
    const { server, port, counts } = await start();
    const sample = {
      frame: 10,
      playerIndex: 0,
      physicalButtons: 256,
      joystickX: 0,
      joystickY: 0,
      cStickX: 0,
      cStickY: 0,
      physicalLTrigger: 0,
      physicalRTrigger: 0,
    };
    server.publish("input", [{ ...sample, frame: 1 }]);
    const inputs = openStream(port, "inputs");
    const recordStream = openStream(port, "record");
    cleanup.push(inputs.close, recordStream.close);
    await until(() => server.clientCount() === 2);
    expect(counts.at(-1)).toEqual({ ...NO_SOURCES, record: 1, inputs: 1 });
    server.publish("input", [sample]);
    server.publish("inputStatus", { phase: "live", playerIndex: 0 });
    await inputs.untilText("event: inputStatus");
    await recordStream.untilText("event: inputStatus");
    expect(inputs.text()).toContain(`event: input\ndata: ${JSON.stringify([sample])}\n\n`);
    expect(inputs.text()).not.toContain('"frame":1,');
    expect(recordStream.text()).not.toContain("event: input\n");
  });

  it("counts sources as they come and go", async () => {
    const { server, port, counts, statuses } = await start();
    const stream = openStream(port, "inputs");
    await until(() => server.clientCount("inputs") === 1);
    expect(statuses.at(-1)).toEqual({ phase: "listening", port, clients: 1 });
    stream.close();
    await until(() => server.clientCount() === 0);
    expect(counts.at(-1)).toEqual(NO_SOURCES);
    expect(statuses.at(-1)).toEqual({ phase: "listening", port, clients: 0 });
  });

  it("rejects an event stream for an unknown overlay", async () => {
    const { port } = await start();
    expect((await request(port, "/events")).status).toBe(400);
    expect((await request(port, "/events?module=bogus")).status).toBe(400);
  });

  it("in development sends the page to Vite and lets only that origin read the stream", async () => {
    const { port } = await start({ devServerUrl: "http://localhost:5173/" });
    const reply = await request(port, "/stats?panel=1&stats=neutralWins");
    expect(reply.status).toBe(302);
    const target = new URL(reply.headers.location!);
    expect(target.origin).toBe("http://localhost:5173");
    expect(target.pathname).toBe("/overlay.html");
    expect(Object.fromEntries(target.searchParams)).toEqual({
      panel: "1",
      stats: "neutralWins",
      module: "stats",
      api: `http://127.0.0.1:${port}`,
    });
    const stream = openStream(port, "stats");
    cleanup.push(stream.close);
    await stream.until(() => stream.status() === 200);
    expect(stream.headers()["access-control-allow-origin"]).toBe("http://localhost:5173");
  });

  it("reports a port that is taken instead of throwing, and can be stopped", async () => {
    const { port } = await start();
    const statuses: ObsOverlayServerStatus[] = [];
    const second = new ObsOverlayServer({ staticDir: staticDir(), onStatus: (status) => statuses.push(status) });
    cleanup.push(() => second.stop());
    await second.start(port);
    expect(second.getStatus()).toEqual({
      phase: "error",
      port,
      message: "another program is using it. Choose a different port.",
    });
    await second.stop();
    expect(second.getStatus()).toEqual({ phase: "off" });
  });

  it("closes its sources and its port when stopped", async () => {
    const { server, port, counts } = await start();
    const stream = openStream(port, "set");
    await until(() => server.clientCount() === 1);
    await server.stop();
    expect(server.getStatus()).toEqual({ phase: "off" });
    expect(counts.at(-1)).toEqual(NO_SOURCES);
    await expect(request(port, "/record")).rejects.toThrow();
    stream.close();
  });
});
