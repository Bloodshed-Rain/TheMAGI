import fs from "fs";
import http from "http";
import path from "path";
import type { AddressInfo } from "net";
import {
  OBS_INPUT_MODULES,
  OBS_MOMENT_EVENTS,
  OBS_OVERLAY_EVENT_NAMES,
  OBS_OVERLAY_MODULES,
  OBS_OVERLAY_MODULE_IDS,
  obsOverlaySse,
  parseObsOverlayModule,
  type ObsOverlayEventName,
  type ObsOverlayModule,
  type ObsOverlayPayloads,
  type ObsOverlayServerStatus,
} from "../obsOverlay";

export interface ObsOverlayServerDeps {
  /** Folder holding the built `overlay.html` and its `assets/`. */
  staticDir: string;
  /** The Vite dev server, when there is one: overlay pages are served from it. */
  devServerUrl?: string | null;
  onStatus: (status: ObsOverlayServerStatus) => void;
  /** How many browser sources show each overlay; called whenever that changes. */
  onClients?: (counts: Record<ObsOverlayModule, number>) => void;
  keepAliveMs?: number;
}

interface Client {
  res: http.ServerResponse;
  module: ObsOverlayModule;
}

/** More sources than any scene collection needs; a runaway page cannot pile up connections. */
const MAX_CLIENTS = 32;
const CONTENT_TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

type Latest = { [K in ObsOverlayEventName]?: ObsOverlayPayloads[K] };

/**
 * Serves MAGI's stream overlays to OBS Browser Sources on this computer.
 *
 * It listens on 127.0.0.1 only, answers GET only, and refuses a request whose
 * Host header is not that loopback address, so a web page cannot reach it by
 * pointing a hostname at 127.0.0.1. It sends no CORS header outside
 * development, so a web page cannot read it either. Nothing can be changed
 * through it: it only sends what the overlays draw.
 */
export class ObsOverlayServer {
  private server: http.Server | null = null;
  private port = 0;
  private status: ObsOverlayServerStatus = { phase: "off" };
  private readonly clients = new Set<Client>();
  private readonly latest: Latest = {};
  private keepAlive: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: ObsOverlayServerDeps) {}

  getStatus(): ObsOverlayServerStatus {
    return this.status;
  }

  clientCount(module?: ObsOverlayModule): number {
    if (!module) return this.clients.size;
    let count = 0;
    for (const client of this.clients) if (client.module === module) count++;
    return count;
  }

  /** Listen on `port` (0 picks a free one). Resolves once listening or failed; the status says which. */
  async start(port: number): Promise<void> {
    if (this.server && this.status.phase === "listening" && (port === 0 || this.status.port === port)) return;
    await this.stop();
    const server = http.createServer((req, res) => this.handle(req, res));
    this.server = server;
    await new Promise<void>((resolve) => {
      server.on("error", (error: NodeJS.ErrnoException) => {
        if (this.server !== server) return resolve();
        this.server = null;
        this.dropClients();
        this.setStatus({
          phase: "error",
          port,
          message:
            error.code === "EADDRINUSE" ? "another program is using it. Choose a different port." : error.message,
        });
        resolve();
      });
      server.listen(port, "127.0.0.1", () => {
        if (this.server !== server) {
          server.close();
          return resolve();
        }
        this.port = (server.address() as AddressInfo).port;
        this.keepAlive = setInterval(() => {
          // A comment line: keeps an idle connection from being dropped.
          for (const client of this.clients) this.write(client, ": keep-alive\n\n");
        }, this.deps.keepAliveMs ?? 25_000);
        this.keepAlive.unref?.();
        this.setStatus({ phase: "listening", port: this.port, clients: 0 });
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (this.keepAlive) clearInterval(this.keepAlive);
    this.keepAlive = null;
    this.dropClients();
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
    this.setStatus({ phase: "off" });
  }

  /** Send an event to the sources that draw it, and keep it for sources that connect later. */
  publish<K extends ObsOverlayEventName>(event: K, data: ObsOverlayPayloads[K]): void {
    if (!OBS_MOMENT_EVENTS.has(event)) (this.latest as Record<string, unknown>)[event] = data;
    if (!this.clients.size) return;
    const message = obsOverlaySse(event, data);
    for (const client of this.clients) {
      // Controller samples arrive up to 60 times a second; only overlays that can draw them get them.
      if (event === "input" && !OBS_INPUT_MODULES.has(client.module)) continue;
      this.write(client, message);
    }
  }

  private setStatus(status: ObsOverlayServerStatus): void {
    this.status = status;
    this.deps.onStatus(status);
  }

  private clientsChanged(): void {
    if (this.status.phase === "listening") this.setStatus({ ...this.status, clients: this.clients.size });
    const counts = Object.fromEntries(OBS_OVERLAY_MODULE_IDS.map((id) => [id, this.clientCount(id)])) as Record<
      ObsOverlayModule,
      number
    >;
    this.deps.onClients?.(counts);
  }

  private dropClients(): void {
    if (!this.clients.size) return;
    for (const client of this.clients) client.res.end();
    this.clients.clear();
    this.clientsChanged();
  }

  private write(client: Client, message: string): void {
    try {
      client.res.write(message);
    } catch {
      // The source went away; its close event removes it.
    }
  }

  private send(
    res: http.ServerResponse,
    status: number,
    type: string,
    body: string | Buffer,
    headers: Record<string, string> = {},
  ): void {
    res.writeHead(status, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    });
    res.end(body);
  }

  private plain(res: http.ServerResponse, status: number, text: string, headers?: Record<string, string>): void {
    this.send(res, status, "text/plain; charset=utf-8", text, headers);
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    try {
      const host = req.headers.host;
      if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`)
        return this.plain(res, 403, "Forbidden");
      if (req.method !== "GET") return this.plain(res, 405, "Method not allowed", { Allow: "GET" });
      let url: URL;
      try {
        url = new URL(req.url ?? "/", `http://127.0.0.1:${this.port}`);
      } catch {
        return this.plain(res, 400, "Bad request");
      }
      if (url.pathname === "/") return this.index(res);
      if (url.pathname === "/events") return this.events(req, res, url);
      const module = parseObsOverlayModule(url.pathname.slice(1));
      if (module) return this.page(res, module, url);
      if (url.pathname.startsWith("/assets/")) return this.asset(res, url.pathname);
      this.plain(res, 404, "Not found");
    } catch (error) {
      console.warn("[obs] Overlay request failed:", error);
      if (!res.headersSent) this.plain(res, 500, "Internal error");
      else res.end();
    }
  }

  private index(res: http.ServerResponse): void {
    const items = OBS_OVERLAY_MODULE_IDS.map(
      (id) => `<li><a href="/${id}">/${id}</a> — ${OBS_OVERLAY_MODULES[id].label}</li>`,
    ).join("");
    this.send(
      res,
      200,
      "text/html; charset=utf-8",
      `<!doctype html><meta charset="utf-8"><title>MAGI overlays</title><body style="font:15px system-ui;background:#0f172a;color:#e2e8f0;padding:24px"><h1 style="font-size:18px">MAGI overlays</h1><p>Add one of these addresses to OBS as a Browser Source.</p><ul>${items}</ul></body>`,
    );
  }

  private devOrigin(): string | null {
    if (!this.deps.devServerUrl) return null;
    try {
      return new URL(this.deps.devServerUrl).origin;
    } catch {
      return null;
    }
  }

  private page(res: http.ServerResponse, module: ObsOverlayModule, url: URL): void {
    const devOrigin = this.devOrigin();
    if (devOrigin) {
      // Development: Vite serves the page and it reads this server across origins.
      const target = new URL("/overlay.html", devOrigin);
      for (const [key, value] of url.searchParams) target.searchParams.set(key, value);
      target.searchParams.set("module", module);
      target.searchParams.set("api", `http://127.0.0.1:${this.port}`);
      res.writeHead(302, { Location: target.toString(), "Cache-Control": "no-store" });
      res.end();
      return;
    }
    fs.readFile(path.join(this.deps.staticDir, "overlay.html"), (error, html) => {
      if (error) return this.plain(res, 500, "The overlay page is missing from this build.");
      this.send(res, 200, "text/html; charset=utf-8", html);
    });
  }

  private asset(res: http.ServerResponse, pathname: string): void {
    let relative: string;
    try {
      relative = decodeURIComponent(pathname);
    } catch {
      return this.plain(res, 400, "Bad request");
    }
    const assetsDir = path.join(this.deps.staticDir, "assets");
    const file = path.normalize(path.join(this.deps.staticDir, relative));
    const type = CONTENT_TYPES[path.extname(file).toLowerCase()];
    // Only known asset types, and only from inside the assets folder.
    if (!type || relative.includes("\0") || !file.startsWith(assetsDir + path.sep))
      return this.plain(res, 404, "Not found");
    fs.readFile(file, (error, data) => {
      if (error) return this.plain(res, 404, "Not found");
      this.send(res, 200, type, data, { "Cache-Control": "no-cache" });
    });
  }

  private events(req: http.IncomingMessage, res: http.ServerResponse, url: URL): void {
    const module = parseObsOverlayModule(url.searchParams.get("module"));
    if (!module) return this.plain(res, 400, "Unknown overlay");
    if (this.clients.size >= MAX_CLIENTS) return this.plain(res, 503, "Too many overlay connections");
    const devOrigin = this.devOrigin();
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      Connection: "keep-alive",
      ...(devOrigin ? { "Access-Control-Allow-Origin": devOrigin } : {}),
    });
    // How long the page waits before reconnecting after MAGI restarts.
    res.write("retry: 2000\n\n");
    const client: Client = { res, module };
    for (const event of OBS_OVERLAY_EVENT_NAMES) {
      if (OBS_MOMENT_EVENTS.has(event)) continue;
      const data = this.latest[event];
      if (data !== undefined) this.write(client, obsOverlaySse(event, data as never));
    }
    this.clients.add(client);
    req.on("close", () => {
      if (this.clients.delete(client)) this.clientsChanged();
    });
    this.clientsChanged();
  }
}
